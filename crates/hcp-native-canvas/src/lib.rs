// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

//! Native mobile canvas controller backed directly by `hcp-brush::Session`.
//!
//! Enforces the zero-WebView-canvas rule on native mobile shells:
//! - Stylus/touch input enters directly from the OS native view (Android `SurfaceView` via JNI,
//!   or iOS `CAMetalLayer` via C ABI) without passing through the WebView event loop or WASM.
//! - Pixel composition and dirty-rect generation stay in native Rust (`hcp-brush` + `hcp-document`).
//! - The WebView overlay only syncs non-canvas UI state (active document dimensions, brush selection,
//!   viewport transforms, undo/redo) through thin shell commands.

use std::sync::atomic::{AtomicBool, AtomicI32, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use hcp_brush::{FeelConfig, Phase, Sample, SelectionMode, Session, Tool};
use hcp_platform_api::{
    InputSource, NormalizedPointerSample, PlatformError, PointerPhase, PointerToolKind,
    RgbaDirtyPatch, SurfacePresenter, ViewportTransform,
};
use serde::{Deserialize, Serialize};

/// Default initial document size before the UI shell opens a specific canvas.
const DEFAULT_DOC_WIDTH: u32 = 1920;
const DEFAULT_DOC_HEIGHT: u32 = 1080;
const DEFAULT_PAPER_RGB: [u8; 3] = [255, 255, 255];

/// Active brush / tool parameters synchronized from the UI overlay.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NativeBrushState {
    pub preset_id: String,
    pub diameter: f32,
    pub color: [u8; 4],
    pub color2: [u8; 4],
    pub tool_code: u32,
    pub erase: bool,
    pub filled: bool,
}

impl Default for NativeBrushState {
    fn default() -> Self {
        Self {
            preset_id: "default".to_string(),
            diameter: 14.0,
            color: [24, 24, 24, 255],
            color2: [255, 255, 255, 255],
            tool_code: 0,
            erase: false,
            filled: false,
        }
    }
}

/// Snapshot of the full composited RGBA8 frame for native surface upload.
#[derive(Debug, Clone)]
pub struct NativeFrameSnapshot {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

/// Combined state snapshot + downsampled RGBA8 thumbnail captured under a single session lock.
#[derive(Debug, Clone)]
pub struct NativeStateAndThumb {
    pub width: u32,
    pub height: u32,
    pub rev: u64,
    pub hcpd: Vec<u8>,
    pub thumb_width: u32,
    pub thumb_height: u32,
    pub thumb_rgba: Vec<u8>,
}

/// Process-global native canvas controller shared between shell UI commands and native JNI/C-ABI.
pub struct NativeCanvasController {
    session: Mutex<Session>,
    viewport: Mutex<ViewportTransform>,
    brush: Mutex<NativeBrushState>,
    input_queue: Mutex<Vec<NormalizedPointerSample>>,
    pending_patches: Mutex<Vec<RgbaDirtyPatch>>,
    active: AtomicBool,
    plugin_tool_active: AtomicBool,
    doc_width: AtomicU32,
    doc_height: AtomicU32,
    doc_epoch: AtomicU64,
    last_picked_color: AtomicI32,
}

static GLOBAL_CANVAS: OnceLock<Arc<NativeCanvasController>> = OnceLock::new();

impl NativeCanvasController {
    /// Returns the process-wide singleton controller, initializing a default white canvas on first use.
    pub fn global() -> Arc<Self> {
        GLOBAL_CANVAS
            .get_or_init(|| {
                let mut session = Session::open(DEFAULT_DOC_WIDTH, DEFAULT_DOC_HEIGHT, DEFAULT_PAPER_RGB)
                    .expect("default native canvas session must open");
                session.set_shape_edit_mode(true);
                Arc::new(Self {
                    session: Mutex::new(session),
                    viewport: Mutex::new(ViewportTransform::default()),
                    brush: Mutex::new(NativeBrushState::default()),
                    input_queue: Mutex::new(Vec::new()),
                    pending_patches: Mutex::new(Vec::new()),
                    active: AtomicBool::new(false),
                    plugin_tool_active: AtomicBool::new(false),
                    doc_width: AtomicU32::new(DEFAULT_DOC_WIDTH),
                    doc_height: AtomicU32::new(DEFAULT_DOC_HEIGHT),
                    doc_epoch: AtomicU64::new(0),
                    last_picked_color: AtomicI32::new(-1),
                })
            })
            .clone()
    }

    /// Creates an isolated controller instance (primarily for unit tests).
    #[cfg(test)]
    pub fn new_for_test(width: u32, height: u32, paper: [u8; 3]) -> Self {
        let session = Session::open(width, height, paper).expect("test session must open");
        Self {
            session: Mutex::new(session),
            viewport: Mutex::new(ViewportTransform::default()),
            brush: Mutex::new(NativeBrushState::default()),
            input_queue: Mutex::new(Vec::new()),
            pending_patches: Mutex::new(Vec::new()),
            active: AtomicBool::new(true),
            plugin_tool_active: AtomicBool::new(false),
            doc_width: AtomicU32::new(width),
            doc_height: AtomicU32::new(height),
            doc_epoch: AtomicU64::new(0),
            last_picked_color: AtomicI32::new(-1),
        }
    }

    /// Marks whether the native canvas surface should currently be visible and receiving strokes.
    pub fn set_active(&self, active: bool) {
        self.active.store(active, Ordering::SeqCst);
    }

    /// Returns `true` when the native canvas is active (board mode).
    pub fn is_active(&self) -> bool {
        self.active.load(Ordering::SeqCst)
    }

    /// Toggles whether a Lua plugin tool currently owns canvas pointer input.
    /// While `true`, `push_pointer_sample` records coordinates without stamping built-in brush dabs.
    pub fn set_plugin_tool_active(&self, active: bool) {
        self.plugin_tool_active.store(active, Ordering::Release);
    }

    /// Returns `true` when a Lua plugin tool currently owns canvas pointer input.
    pub fn is_plugin_tool_active(&self) -> bool {
        self.plugin_tool_active.load(Ordering::Acquire)
    }

    /// Opens a fresh document in the native Rust `Session` and queues a full-frame dirty bounds entry.
    pub fn open_document(&self, width: u32, height: u32, paper: [u8; 3]) -> Result<(), String> {
        let mut new_session = Session::open(width, height, paper).map_err(|e| e.to_string())?;
        new_session.set_shape_edit_mode(true);
        new_session.set_view_rotation(self.viewport().rotation_rad);
        {
            let mut guard = self
                .session
                .lock()
                .map_err(|_| "native session mutex poisoned".to_string())?;
            *guard = new_session;
            self.doc_width.store(width, Ordering::Release);
            self.doc_height.store(height, Ordering::Release);
            self.doc_epoch.fetch_add(1, Ordering::AcqRel);
        }
        let _ = self.set_document_size(width, height);
        self.mark_dirty_rect(0, 0, width, height);
        Ok(())
    }

    /// Returns the monotonic document epoch (bumped on `open_document` and `import_state_bytes`).
    pub fn doc_epoch(&self) -> u64 {
        self.doc_epoch.load(Ordering::Acquire)
    }

    /// Updates the current viewport transform (pan / zoom / rotation).
    pub fn update_viewport(&self, viewport: ViewportTransform) -> Result<(), PlatformError> {
        self.set_viewport(viewport)
    }

    /// Reads the current viewport transform.
    pub fn viewport(&self) -> ViewportTransform {
        self.viewport
            .lock()
            .map(|g| *g)
            .unwrap_or_default()
    }

    /// Reads the active brush / tool parameters synchronized from the UI overlay.
    pub fn brush_state(&self) -> NativeBrushState {
        self.brush
            .lock()
            .map(|g| g.clone())
            .unwrap_or_default()
    }

    /// Updates active brush settings from the UI overlay.
    /// Only re-applies the `.myb` preset on `Session` when the effective preset actually changes,
    /// avoiding repeated preset parsing while dragging color/size/opacity sliders.
    pub fn set_brush_state(&self, next: NativeBrushState) -> Result<bool, String> {
        let resolve_preset = |state: &NativeBrushState| -> String {
            if state.erase && (state.preset_id.is_empty() || state.preset_id == "default") {
                "classic/eraser".to_string()
            } else if !state.erase && (state.preset_id.is_empty() || state.preset_id == "default") {
                "classic/pen".to_string()
            } else {
                state.preset_id.clone()
            }
        };
        let next_preset = resolve_preset(&next);
        let preset_changed = {
            let mut brush = self
                .brush
                .lock()
                .map_err(|_| "native brush mutex poisoned".to_string())?;
            let prev_preset = resolve_preset(&brush);
            let changed = prev_preset != next_preset || brush.erase != next.erase;
            *brush = next.clone();
            changed
        };
        let mut dirty_rects = Vec::new();
        if let Ok(mut session) = self.session.lock() {
            if preset_changed && !next_preset.is_empty() {
                let _ = session.set_brush(&next_preset);
            }
            if session.update_open_shape_style(next.diameter, next.color, next.filled) {
                dirty_rects = session.take_dirty_rects();
            }
        }
        if !dirty_rects.is_empty() {
            self.mark_dirty_rects(&dirty_rects);
            return Ok(true);
        }
        Ok(false)
    }

    /// Maps a screen-space coordinate (in physical pixels) into document-space coordinates
    /// using the inverse of the current [`ViewportTransform`].
    pub fn screen_to_doc(&self, screen_x: f32, screen_y: f32) -> (f32, f32) {
        let vp = self.viewport();
        let scale = vp.scale.max(0.001);
        let dx = screen_x - vp.pan_x;
        let dy = screen_y - vp.pan_y;
        let cos_r = (-vp.rotation_rad).cos();
        let sin_r = (-vp.rotation_rad).sin();
        let rx = dx * cos_r - dy * sin_r;
        let ry = dx * sin_r + dy * cos_r;
        (rx / scale, ry / scale)
    }

    /// Ingests one normalized pointer sample directly from native OS input, executes the stroke
    /// in `hcp-brush::Session`, and enqueues dirty RGBA patches for native surface upload.
    ///
    /// Returns `true` if the canvas pixels changed and the native surface should redraw.
    pub fn push_pointer_sample(&self, sample: NormalizedPointerSample) -> bool {
        if let Ok(mut q) = self.input_queue.lock() {
            if q.len() >= 4096 {
                let drop_n = q.len() - 4095;
                q.drain(..drop_n);
            }
            q.push(sample);
        }

        if self.plugin_tool_active.load(Ordering::Acquire) {
            return false;
        }

        let brush = self
            .brush
            .lock()
            .map(|g| g.clone())
            .unwrap_or_default();

        let phase = match sample.phase {
            PointerPhase::Begin => Phase::Begin,
            PointerPhase::Move => Phase::Move,
            PointerPhase::End => Phase::End,
            PointerPhase::Cancel => Phase::Cancel,
        };
        let is_eraser = brush.erase || sample.kind == PointerToolKind::Eraser;
        let tool = Tool::from_code(brush.tool_code, is_eraser);

        let (doc_w, doc_h) = self.doc_size();
        let norm_x = if doc_w > 0 { sample.doc_x / doc_w as f32 } else { 0.0 };
        let norm_y = if doc_h > 0 { sample.doc_y / doc_h as f32 } else { 0.0 };

        let brush_sample = Sample {
            phase,
            x: norm_x,
            y: norm_y,
            pressure: sample.pressure.clamp(0.0, 1.0),
            diameter: brush.diameter.max(1.0),
            color: brush.color,
            color2: brush.color2,
            erase: is_eraser,
            tool,
            filled: brush.filled,
            dtime: sample.dtime_sec.max(0.0001),
            xtilt: sample.xtilt.clamp(-1.0, 1.0),
            ytilt: sample.ytilt.clamp(-1.0, 1.0),
        };

        let mut dirty_rects = Vec::new();
        let vp_rot = self.viewport().rotation_rad;
        let changed = if let Ok(mut session) = self.session.lock() {
            session.set_view_rotation(vp_rot);
            let did_change = session.stroke(brush_sample);
            if matches!(tool, Tool::Eyedropper) {
                if let Some([r, g, b, _a]) = session.picked_color() {
                    let packed = (1 << 24) | ((r as i32) << 16) | ((g as i32) << 8) | (b as i32);
                    self.last_picked_color.store(packed, Ordering::Release);
                }
            }
            dirty_rects = session.take_dirty_rects();
            did_change || !dirty_rects.is_empty()
        } else {
            false
        };

        if !dirty_rects.is_empty() {
            self.mark_dirty_rects(&dirty_rects);
        }
        changed
    }

    /// Consumes the latest color sampled by the eyedropper tool (`0x01RRGGBB`, or `-1` if none).
    pub fn take_picked_color(&self) -> i32 {
        self.last_picked_color.swap(-1, Ordering::AcqRel)
    }

    /// Executes undo on the native `Session` and enqueues a full-frame refresh bounds entry.
    pub fn undo(&self) -> bool {
        let mut guard = match self.session.lock() {
            Ok(g) => g,
            Err(_) => return false,
        };
        if !guard.undo() {
            return false;
        }
        let (w, h) = guard.size();
        drop(guard);
        self.mark_dirty_rect(0, 0, w, h);
        true
    }

    /// Executes redo on the native `Session` and enqueues a full-frame refresh bounds entry.
    pub fn redo(&self) -> bool {
        let mut guard = match self.session.lock() {
            Ok(g) => g,
            Err(_) => return false,
        };
        if !guard.redo() {
            return false;
        }
        let (w, h) = guard.size();
        drop(guard);
        self.mark_dirty_rect(0, 0, w, h);
        true
    }

    /// Returns the current document dimensions `(width, height)` in pixels (lock-free).
    pub fn doc_size(&self) -> (u32, u32) {
        (
            self.doc_width.load(Ordering::Acquire),
            self.doc_height.load(Ordering::Acquire),
        )
    }

    /// Returns the current canvas paper background as `#rrggbb`.
    pub fn paper_hex(&self) -> String {
        let [r, g, b, _] = self
            .session
            .lock()
            .map(|s| s.paper())
            .unwrap_or([255, 255, 255, 255]);
        format!("#{r:02x}{g:02x}{b:02x}")
    }

    /// Returns the full composited straight-RGBA8 frame for initial surface draw or full redraw.
    pub fn snapshot_frame_rgba(&self) -> Option<NativeFrameSnapshot> {
        let guard = self.session.lock().ok()?;
        let (width, height) = guard.size();
        let rgba = guard.frame();
        Some(NativeFrameSnapshot {
            width,
            height,
            rgba,
        })
    }

    /// Exports the full-resolution composited straight-RGBA8 image (without onion skin or guide layers).
    pub fn export_composite_rgba(&self) -> Result<(u32, u32, Vec<u8>), String> {
        let guard = self
            .session
            .lock()
            .map_err(|_| "native session mutex poisoned".to_string())?;
        let (width, height) = guard.size();
        if width == 0 || height == 0 {
            return Err("native session has empty dimensions".to_string());
        }
        let rgba = guard.export_composite();
        let expected = (width as usize)
            .checked_mul(height as usize)
            .and_then(|px| px.checked_mul(4))
            .ok_or_else(|| "composite dimensions overflow".to_string())?;
        if rgba.len() != expected {
            return Err(format!(
                "composite byte length mismatch: expected {expected}, got {}",
                rgba.len()
            ));
        }
        Ok((width, height, rgba))
    }

    /// Exports a downsampled straight-RGBA8 thumbnail fitting within `max_edge`.
    pub fn export_thumb_rgba(&self, max_edge: u32) -> Result<(u32, u32, Vec<u8>), String> {
        let guard = self
            .session
            .lock()
            .map_err(|_| "native session mutex poisoned".to_string())?;
        guard
            .frame_thumb_rgba(max_edge)
            .ok_or_else(|| "failed to render thumbnail RGBA".to_string())
    }

    /// Exports the current native `Session` as HCPD draft bytes for autosave,
    /// returning `(width, height, rev, doc_epoch, hcpd)`.
    pub fn export_draft_snapshot(
        &self,
        expected_epoch: Option<u64>,
    ) -> Result<(u32, u32, u64, u64, Vec<u8>), String> {
        if let Some(expected) = expected_epoch {
            if self.doc_epoch.load(Ordering::Acquire) != expected {
                return Err("stale_doc_epoch".to_string());
            }
        }
        let guard = self
            .session
            .lock()
            .map_err(|_| "native session mutex poisoned".to_string())?;
        let epoch = self.doc_epoch.load(Ordering::Acquire);
        if let Some(expected) = expected_epoch {
            if epoch != expected {
                return Err("stale_doc_epoch".to_string());
            }
        }
        if guard.is_shape_editing() {
            return Err("shape_edit_in_progress".to_string());
        }
        let (width, height) = guard.size();
        let rev = guard.current_rev();
        let hcpd = guard.export_draft();
        drop(guard);
        if hcpd.is_empty() {
            return Err("empty draft snapshot".to_string());
        }
        Ok((width, height, rev, epoch, hcpd))
    }

    /// Exports both full state HCPD bytes and a downsampled RGBA thumbnail under a single session lock.
    pub fn export_state_and_thumb_rgba(&self, max_edge: u32) -> Result<NativeStateAndThumb, String> {
        let mut guard = self
            .session
            .lock()
            .map_err(|_| "native session mutex poisoned".to_string())?;
        if guard.is_shape_editing() {
            let _ = guard.commit_open_shape();
        }
        let (width, height) = guard.size();
        let rev = guard.current_rev();
        let hcpd = guard.export_state();
        let (thumb_width, thumb_height, thumb_rgba) = guard
            .frame_thumb_rgba(max_edge)
            .ok_or_else(|| "failed to render thumbnail RGBA".to_string())?;
        drop(guard);
        if hcpd.is_empty() {
            return Err("empty state snapshot".to_string());
        }
        Ok(NativeStateAndThumb {
            width,
            height,
            rev,
            hcpd,
            thumb_width,
            thumb_height,
            thumb_rgba,
        })
    }

    /// Exports the current native `Session` as HCPD draft bytes for autosave.
    pub fn export_draft_bytes(&self) -> Vec<u8> {
        self.session
            .lock()
            .map(|s| s.export_draft())
            .unwrap_or_default()
    }

    /// Exports the full native `Session` snapshot bytes (layers + undo history).
    pub fn export_state_bytes(&self) -> Vec<u8> {
        self.session
            .lock()
            .map(|mut s| {
                if s.is_shape_editing() {
                    let _ = s.commit_open_shape();
                }
                s.export_state()
            })
            .unwrap_or_default()
    }

    /// Imports an HCPD snapshot into the native `Session` and queues a full-frame refresh bounds entry.
    pub fn import_state_bytes(&self, bytes: &[u8]) -> bool {
        let mut guard = match self.session.lock() {
            Ok(g) => g,
            Err(_) => return false,
        };
        if !guard.import_state(bytes) {
            return false;
        }
        let (w, h) = guard.size();
        self.doc_width.store(w, Ordering::Release);
        self.doc_height.store(h, Ordering::Release);
        self.doc_epoch.fetch_add(1, Ordering::AcqRel);
        drop(guard);
        let _ = self.set_document_size(w, h);
        self.mark_dirty_rect(0, 0, w, h);
        true
    }

    /// Executes one layer JSON command on `Session` and queues a full-frame refresh bounds entry
    /// when mutating (skipping recomposite for read-only `"op":"list"` queries).
    pub fn layer_command(&self, command_json: &str) -> String {
        let is_read_only = is_layer_list_command(command_json);
        let mut guard = match self.session.lock() {
            Ok(g) => g,
            Err(_) => return r#"{"ok":false,"error":"session_locked"}"#.to_string(),
        };
        let reply = guard.layer(command_json);
        if is_read_only {
            return reply;
        }
        let (w, h) = guard.size();
        drop(guard);
        self.mark_dirty_rect(0, 0, w, h);
        reply
    }

    /// Executes one animation JSON command on `Session` and queues a full-frame refresh bounds entry.
    pub fn animation_command(&self, command_json: &str) -> String {
        let mut guard = match self.session.lock() {
            Ok(g) => g,
            Err(_) => return r#"{"ok":false,"error":"session_locked"}"#.to_string(),
        };
        let reply = guard.animation(command_json);
        let (w, h) = guard.size();
        drop(guard);
        self.mark_dirty_rect(0, 0, w, h);
        reply
    }

    /// Returns the current animation state JSON.
    pub fn animation_json(&self) -> String {
        self.session
            .lock()
            .map(|s| s.animation_json())
            .unwrap_or_else(|_| "{}".to_string())
    }

    /// Returns the current undo/redo history state JSON (`undoDepth`, `redoDepth`, etc.).
    pub fn history_state_json(&self) -> String {
        self.session
            .lock()
            .map(|s| s.history_state_json())
            .unwrap_or_else(|_| r#"{"undoDepth":0,"redoDepth":0}"#.to_string())
    }

    /// Executes one plugin document command (`begin`, `commit`, `rollback`, `snapshot`,
    /// `dataGet`, `dataSet`, `layer*`, `selectionRect`, `stroke*`, `styleSet`) on `Session`
    /// and marks dirty bounds whenever visible pixels may have changed.
    pub fn plugin_doc_command(&self, command_json: &str) -> String {
        let op = parse_json_op(command_json);
        let is_read_only = matches!(
            op.as_deref(),
            Some("snapshot" | "dataGet" | "dataSet" | "begin" | "color" | "brush" | "layerRename" | "layerLock")
        );
        let mut dirty_rects = Vec::new();
        let mut full_dims: Option<(u32, u32)> = None;
        let reply = match self.session.lock() {
            Ok(mut guard) => {
                let res = guard.plugin_doc(command_json);
                if !is_read_only {
                    dirty_rects = guard.take_dirty_rects();
                    if dirty_rects.is_empty() {
                        full_dims = Some(guard.size());
                    }
                }
                res
            }
            Err(_) => return r#"{"ok":false,"error":"session_locked"}"#.to_string(),
        };
        if !dirty_rects.is_empty() {
            self.mark_dirty_rects(&dirty_rects);
        } else if let Some((w, h)) = full_dims {
            self.mark_dirty_rect(0, 0, w, h);
        }
        reply
    }

    /// Executes a selection command (`state`, `mode`, `selectAll`, `clear`, `invert`, `copy`, `cut`, `paste`)
    /// and returns the updated selection state JSON (`ok`, `hasSelection`, `bounds`, `outline`, `hasClipboard`).
    pub fn selection_command(&self, command_json: &str) -> String {
        fn extract_json_str<'a>(raw: &'a str, key: &str) -> Option<&'a str> {
            let needle = format!("\"{key}\"");
            let idx = raw.find(&needle)?;
            let rest = &raw[idx + needle.len()..];
            let colon = rest.find(':')?;
            let after_colon = rest[colon + 1..].trim_start();
            let quoted = after_colon.strip_prefix('"')?;
            let end = quoted.find('"')?;
            Some(&quoted[..end])
        }
        let op = extract_json_str(command_json, "op").unwrap_or("state");
        let mode_str = extract_json_str(command_json, "mode").unwrap_or("replace");
        let mut pixels_changed = false;
        let mut full_dims: Option<(u32, u32)> = None;
        let reply = if let Ok(mut session) = self.session.lock() {
            let ok = match op {
                "state" => true,
                "mode" => {
                    let mode = match mode_str {
                        "add" => SelectionMode::Add,
                        "subtract" => SelectionMode::Subtract,
                        "intersect" => SelectionMode::Intersect,
                        _ => SelectionMode::Replace,
                    };
                    session.set_selection_mode(mode);
                    true
                }
                "selectAll" => session.select_all(),
                "clear" => session.clear_selection(),
                "invert" => session.invert_selection(),
                "copy" => session.copy_selection(),
                "cut" => {
                    let did = session.cut_selection();
                    if did {
                        pixels_changed = true;
                    }
                    did
                }
                "paste" => {
                    let did = session.paste_selection();
                    if did {
                        pixels_changed = true;
                    }
                    did
                }
                _ => false,
            };
            if pixels_changed {
                full_dims = Some(session.size());
            }
            let has_selection = session.has_selection();
            let bounds_json = match session.selection_bounds() {
                Some((x, y, w, h)) => format!("[{x},{y},{w},{h}]"),
                None => "null".to_string(),
            };
            let outline_json = session.selection_outline_json();
            let has_clipboard = session.has_selection_clipboard();
            format!(
                r#"{{"ok":{ok},"hasSelection":{has_selection},"bounds":{bounds_json},"outline":{outline_json},"hasClipboard":{has_clipboard}}}"#
            )
        } else {
            r#"{"ok":false,"hasSelection":false,"bounds":null,"outline":{"loops":[]},"hasClipboard":false}"#
                .to_string()
        };
        if let Some((w, h)) = full_dims {
            self.mark_dirty_rect(0, 0, w, h);
        }
        reply
    }

    /// Returns the JSON snapshot of the open editable shape (`kind` + normalized `nodes`), or `""` when none.
    pub fn quick_shape_snapshot(&self) -> String {
        self.session
            .lock()
            .ok()
            .and_then(|s| s.quick_shape_snapshot())
            .unwrap_or_default()
    }

    /// Applies a JSON shape edit command (`node`, `scale`, `convert`, or full snapshot),
    /// records dirty bounds (composited lazily once on GL drain), and returns `(ok, updated_snapshot_json)`.
    pub fn quick_shape_apply_with_snapshot(&self, command_json: &str) -> (bool, Option<String>) {
        let mut dirty_rects = Vec::new();
        let mut snap = None;
        let ok = if let Ok(mut session) = self.session.lock() {
            let did = session.quick_shape_apply(command_json);
            if did {
                dirty_rects = session.take_dirty_rects();
            }
            snap = session.quick_shape_snapshot();
            did
        } else {
            false
        };
        if !dirty_rects.is_empty() {
            self.mark_dirty_rects(&dirty_rects);
        }
        (ok, snap)
    }

    /// Applies a JSON shape edit command (`node`, `scale`, `convert`, or full snapshot) and marks dirty bounds.
    pub fn quick_shape_apply(&self, command_json: &str) -> bool {
        self.quick_shape_apply_with_snapshot(command_json).0
    }

    /// Commits an open editable geometric shape into undo history.
    pub fn quick_shape_commit(&self) -> bool {
        self.session
            .lock()
            .map(|mut s| s.commit_open_shape())
            .unwrap_or(false)
    }

    /// Cancels an open editable geometric shape and restores pre-stroke pixels.
    pub fn quick_shape_cancel(&self) -> bool {
        let mut full_dims = None;
        let ok = if let Ok(mut session) = self.session.lock() {
            let did = session.quick_shape_cancel();
            if did {
                full_dims = Some(session.size());
            }
            did
        } else {
            false
        };
        if let Some((w, h)) = full_dims {
            self.mark_dirty_rect(0, 0, w, h);
        }
        ok
    }

    /// Updates flood-fill / wand tolerance.
    pub fn set_tolerance(&self, value: u8) {
        if let Ok(mut s) = self.session.lock() {
            s.set_tolerance(value);
        }
    }

    /// Updates whether fill / wand samples all visible layers.
    pub fn set_sample_all_layers(&self, all_layers: bool) {
        if let Ok(mut s) = self.session.lock() {
            s.set_sample_all_layers(all_layers);
        }
    }

    /// Updates ink wetness (0..1) on the native session.
    pub fn set_ink_wetness(&self, wetness: f32) {
        if let Ok(mut s) = self.session.lock() {
            s.set_ink_wetness(wetness);
        }
    }

    /// Updates stroke smoothing and start/end taper feel parameters (matching Web `core_set_feel`).
    pub fn set_feel(
        &self,
        pos_smoothing: f32,
        pressure_smoothing: f32,
        start_taper: f32,
        end_taper: f32,
    ) {
        if let Ok(mut s) = self.session.lock() {
            s.set_feel(FeelConfig {
                pos_smoothing,
                pressure_smoothing,
                start_taper,
                end_taper,
            });
        }
    }

    /// Records a single dirty rectangle without allocating or compositing RGBA pixels upfront.
    fn mark_dirty_rect(&self, x: u32, y: u32, width: u32, height: u32) {
        if width == 0 || height == 0 {
            return;
        }
        if let Ok(mut q) = self.pending_patches.lock() {
            q.push(RgbaDirtyPatch {
                x,
                y,
                width,
                height,
                rgba: Vec::new(),
            });
        }
    }

    /// Records multiple dirty rectangles without allocating or compositing RGBA pixels upfront.
    fn mark_dirty_rects(&self, rects: &[hcp_brush::DirtyRect]) {
        if rects.is_empty() {
            return;
        }
        if let Ok(mut q) = self.pending_patches.lock() {
            for r in rects {
                if r.width > 0 && r.height > 0 {
                    q.push(RgbaDirtyPatch {
                        x: r.x,
                        y: r.y,
                        width: r.width,
                        height: r.height,
                        rgba: Vec::new(),
                    });
                }
            }
        }
    }

    /// Drains all pending dirty RGBA patches accumulated since the last native surface present.
    /// Lazily materializes `rgba` bytes for any bounds-only entries so callers receive valid pixels.
    pub fn drain_dirty_patches(&self) -> Vec<RgbaDirtyPatch> {
        let mut patches = self
            .pending_patches
            .lock()
            .map(|mut q| std::mem::take(&mut *q))
            .unwrap_or_default();
        if patches.iter().any(|p| p.rgba.is_empty() && p.width > 0 && p.height > 0) {
            if let Ok(guard) = self.session.lock() {
                for p in &mut patches {
                    if p.rgba.is_empty() && p.width > 0 && p.height > 0 {
                        p.rgba = guard.frame_rect(p.x, p.y, p.width, p.height);
                    }
                }
            }
        }
        patches
    }

    /// Drains all pending dirty rects, merges them into one tight bounding box, and composites
    /// `frame_rect` ONCE for `[x: u32le, y: u32le, w: u32le, h: u32le, straight_rgba8...]` GPU `glTexSubImage2D`.
    /// Returns an empty `Vec` when there are no pending dirty rects.
    pub fn drain_merged_dirty_patch_bytes(&self) -> Vec<u8> {
        let mut patches = self
            .pending_patches
            .lock()
            .map(|mut q| std::mem::take(&mut *q))
            .unwrap_or_default();
        if patches.is_empty() {
            return Vec::new();
        }
        if patches.len() == 1 {
            let (doc_w, doc_h) = self.doc_size();
            let expected = (doc_w as usize)
                .checked_mul(doc_h as usize)
                .and_then(|px| px.checked_mul(4));
            let p = &patches[0];
            if doc_w > 0
                && doc_h > 0
                && p.x == 0
                && p.y == 0
                && p.width == doc_w
                && p.height == doc_h
                && Some(p.rgba.len()) == expected
            {
                let p = patches.pop().unwrap();
                let mut out = Vec::with_capacity(16 + p.rgba.len());
                out.extend_from_slice(&0u32.to_le_bytes());
                out.extend_from_slice(&0u32.to_le_bytes());
                out.extend_from_slice(&doc_w.to_le_bytes());
                out.extend_from_slice(&doc_h.to_le_bytes());
                out.extend_from_slice(&p.rgba);
                return out;
            }
        }
        let mut min_x = u32::MAX;
        let mut min_y = u32::MAX;
        let mut max_x = 0u32;
        let mut max_y = 0u32;
        for p in &patches {
            if p.width == 0 || p.height == 0 {
                continue;
            }
            min_x = min_x.min(p.x);
            min_y = min_y.min(p.y);
            max_x = max_x.max(p.x.saturating_add(p.width));
            max_y = max_y.max(p.y.saturating_add(p.height));
        }
        if min_x >= max_x || min_y >= max_y {
            return Vec::new();
        }
        let guard = match self.session.lock() {
            Ok(g) => g,
            Err(_) => return Vec::new(),
        };
        let (doc_w, doc_h) = guard.size();
        let x = min_x.min(doc_w);
        let y = min_y.min(doc_h);
        let x2 = max_x.min(doc_w);
        let y2 = max_y.min(doc_h);
        if x >= x2 || y >= y2 {
            return Vec::new();
        }
        let w = x2 - x;
        let h = y2 - y;
        let rgba = guard.frame_rect(x, y, w, h);
        let mut out = Vec::with_capacity(16 + rgba.len());
        out.extend_from_slice(&x.to_le_bytes());
        out.extend_from_slice(&y.to_le_bytes());
        out.extend_from_slice(&w.to_le_bytes());
        out.extend_from_slice(&h.to_le_bytes());
        out.extend_from_slice(&rgba);
        out
    }
}

impl SurfacePresenter for NativeCanvasController {
    fn set_document_size(&self, _width: u32, _height: u32) -> Result<(), PlatformError> {
        if let Ok(mut q) = self.pending_patches.lock() {
            q.clear();
        }
        Ok(())
    }

    fn set_viewport(&self, viewport: ViewportTransform) -> Result<(), PlatformError> {
        let mut guard = self
            .viewport
            .lock()
            .map_err(|_| PlatformError::Io("viewport mutex poisoned".to_string()))?;
        *guard = viewport;
        Ok(())
    }

    fn present_dirty_rects(&self, patches: &[RgbaDirtyPatch]) -> Result<(), PlatformError> {
        let mut guard = self
            .pending_patches
            .lock()
            .map_err(|_| PlatformError::Io("dirty patch mutex poisoned".to_string()))?;
        guard.extend_from_slice(patches);
        Ok(())
    }
}

impl InputSource for NativeCanvasController {
    fn drain_samples(&self, out: &mut Vec<NormalizedPointerSample>) {
        if let Ok(mut q) = self.input_queue.lock() {
            out.append(&mut *q);
        }
    }
}

fn skip_json_ws(bytes: &[u8], mut i: usize) -> usize {
    while i < bytes.len() && bytes[i].is_ascii_whitespace() {
        i += 1;
    }
    i
}

fn parse_json_str(bytes: &[u8], start: usize) -> Option<(&str, usize)> {
    if *bytes.get(start)? != b'"' {
        return None;
    }
    let mut i = start + 1;
    while i < bytes.len() {
        match bytes[i] {
            b'\\' => i += 2,
            b'"' => {
                let s = std::str::from_utf8(&bytes[start + 1..i]).ok()?;
                return Some((s, i + 1));
            }
            _ => i += 1,
        }
    }
    None
}

fn parse_json_op(command_json: &str) -> Option<&str> {
    let bytes = command_json.as_bytes();
    let mut i = skip_json_ws(bytes, 0);
    if bytes.get(i) != Some(&b'{') {
        return None;
    }
    i = skip_json_ws(bytes, i + 1);
    while i < bytes.len() {
        if bytes[i] == b'}' {
            return None;
        }
        let (key, after_key) = parse_json_str(bytes, i)?;
        i = skip_json_ws(bytes, after_key);
        if bytes.get(i) != Some(&b':') {
            return None;
        }
        i = skip_json_ws(bytes, i + 1);
        if key == "op" {
            return parse_json_str(bytes, i).map(|(v, _)| v);
        }
        match bytes.get(i) {
            Some(&b'"') => {
                i = parse_json_str(bytes, i)?.1;
            }
            Some(&b'{') | Some(&b'[') => {
                let mut depth = 0usize;
                while i < bytes.len() {
                    match bytes[i] {
                        b'"' => {
                            i = parse_json_str(bytes, i)?.1;
                        }
                        b'{' | b'[' => {
                            depth += 1;
                            i += 1;
                        }
                        b'}' | b']' => {
                            depth -= 1;
                            i += 1;
                            if depth == 0 {
                                break;
                            }
                        }
                        _ => i += 1,
                    }
                }
            }
            _ => {
                while i < bytes.len() && bytes[i] != b',' && bytes[i] != b'}' {
                    i += 1;
                }
            }
        }
        i = skip_json_ws(bytes, i);
        if bytes.get(i) == Some(&b',') {
            i = skip_json_ws(bytes, i + 1);
        } else {
            break;
        }
    }
    None
}

fn is_layer_list_command(command_json: &str) -> bool {
    parse_json_op(command_json) == Some("list")
}

fn phase_from_code(code: i32) -> PointerPhase {
    match code {
        0 => PointerPhase::Begin,
        1 => PointerPhase::Move,
        2 => PointerPhase::End,
        _ => PointerPhase::Cancel,
    }
}

fn kind_from_code(code: i32) -> PointerToolKind {
    match code {
        0 => PointerToolKind::Stylus,
        1 => PointerToolKind::Eraser,
        2 => PointerToolKind::Touch,
        _ => PointerToolKind::Mouse,
    }
}

/// Platform-neutral C ABI hooks for iOS (`CAMetalLayer` / Swift), OHOS (`XComponent`), or C callers.
#[no_mangle]
pub extern "C" fn hcp_native_canvas_c_push_pointer(
    phase_code: i32,
    kind_code: i32,
    screen_x: f32,
    screen_y: f32,
    pressure: f32,
    xtilt: f32,
    ytilt: f32,
    dtime_sec: f64,
) -> u8 {
    let controller = NativeCanvasController::global();
    let (doc_x, doc_y) = controller.screen_to_doc(screen_x, screen_y);
    let changed = controller.push_pointer_sample(NormalizedPointerSample {
        phase: phase_from_code(phase_code),
        kind: kind_from_code(kind_code),
        doc_x,
        doc_y,
        pressure,
        xtilt,
        ytilt,
        dtime_sec,
    });
    u8::from(changed)
}

#[no_mangle]
pub extern "C" fn hcp_native_canvas_c_set_viewport(
    scale: f32,
    pan_x: f32,
    pan_y: f32,
    rotation_rad: f32,
) {
    let controller = NativeCanvasController::global();
    let _ = controller.update_viewport(ViewportTransform {
        scale,
        pan_x,
        pan_y,
        rotation_rad,
    });
}

#[no_mangle]
pub extern "C" fn hcp_native_canvas_c_set_plugin_tool_active(active: u8) {
    NativeCanvasController::global().set_plugin_tool_active(active != 0);
}

#[no_mangle]
pub unsafe extern "C" fn hcp_native_canvas_c_get_doc_size(out_w: *mut u32, out_h: *mut u32) {
    let (w, h) = NativeCanvasController::global().doc_size();
    if !out_w.is_null() {
        *out_w = w;
    }
    if !out_h.is_null() {
        *out_h = h;
    }
}

#[no_mangle]
pub unsafe extern "C" fn hcp_native_canvas_c_copy_rgba(dst: *mut u8, capacity: usize) -> usize {
    let Some(snap) = NativeCanvasController::global().snapshot_frame_rgba() else {
        return 0;
    };
    let len = snap.rgba.len();
    if !dst.is_null() && capacity >= len {
        std::ptr::copy_nonoverlapping(snap.rgba.as_ptr(), dst, len);
    }
    len
}

/// Zero-dependency raw JNI C-ABI exports for Android `NativeCanvasBridge`.
///
/// Uses the standard JNI `JNINativeInterface` vtable offsets (JNI 1.1+):
/// - 176: `NewByteArray`
/// - 179: `NewIntArray`
/// - 208: `SetByteArrayRegion`
/// - 211: `SetIntArrayRegion`
#[cfg(target_os = "android")]
mod android_jni {
    use std::ffi::c_void;

    use super::*;

    type JniEnvPtr = *mut *const *const c_void;
    type JClass = *mut c_void;
    type JIntArray = *mut c_void;
    type JByteArray = *mut c_void;
    type JBoolean = u8;
    type JInt = i32;
    type JSize = i32;
    type JByte = i8;
    type JFloat = f32;
    type JDouble = f64;

    const JNI_FALSE: JBoolean = 0;
    const JNI_TRUE: JBoolean = 1;

    const VTABLE_NEW_BYTE_ARRAY: usize = 176;
    const VTABLE_NEW_INT_ARRAY: usize = 179;
    const VTABLE_SET_BYTE_ARRAY_REGION: usize = 208;
    const VTABLE_SET_INT_ARRAY_REGION: usize = 211;

    type NewByteArrayFn = unsafe extern "system" fn(JniEnvPtr, JSize) -> JByteArray;
    type NewIntArrayFn = unsafe extern "system" fn(JniEnvPtr, JSize) -> JIntArray;
    type SetByteArrayRegionFn =
        unsafe extern "system" fn(JniEnvPtr, JByteArray, JSize, JSize, *const JByte);
    type SetIntArrayRegionFn =
        unsafe extern "system" fn(JniEnvPtr, JIntArray, JSize, JSize, *const JInt);

    #[no_mangle]
    pub extern "system" fn Java_top_potatoblock_hcp_mobile_NativeCanvasBridge_nativePushPointer(
        _env: JniEnvPtr,
        _class: JClass,
        phase_code: JInt,
        kind_code: JInt,
        screen_x: JFloat,
        screen_y: JFloat,
        pressure: JFloat,
        xtilt: JFloat,
        ytilt: JFloat,
        dtime_sec: JDouble,
    ) -> JBoolean {
        if hcp_native_canvas_c_push_pointer(
            phase_code,
            kind_code,
            screen_x,
            screen_y,
            pressure,
            xtilt,
            ytilt,
            dtime_sec,
        ) != 0
        {
            JNI_TRUE
        } else {
            JNI_FALSE
        }
    }

    #[no_mangle]
    pub extern "system" fn Java_top_potatoblock_hcp_mobile_NativeCanvasBridge_nativeSetViewport(
        _env: JniEnvPtr,
        _class: JClass,
        scale: JFloat,
        pan_x: JFloat,
        pan_y: JFloat,
        rotation_rad: JFloat,
    ) {
        hcp_native_canvas_c_set_viewport(scale, pan_x, pan_y, rotation_rad);
    }

    #[no_mangle]
    pub unsafe extern "system" fn Java_top_potatoblock_hcp_mobile_NativeCanvasBridge_nativeGetDocSize(
        env: JniEnvPtr,
        _class: JClass,
    ) -> JIntArray {
        if env.is_null() || (*env).is_null() {
            return std::ptr::null_mut();
        }
        let (w, h) = NativeCanvasController::global().doc_size();
        let vtable = *env;
        let new_int_array: NewIntArrayFn = std::mem::transmute(*vtable.add(VTABLE_NEW_INT_ARRAY));
        let set_int_array_region: SetIntArrayRegionFn =
            std::mem::transmute(*vtable.add(VTABLE_SET_INT_ARRAY_REGION));
        let arr = new_int_array(env, 2);
        if !arr.is_null() {
            let dims = [w as JInt, h as JInt];
            set_int_array_region(env, arr, 0, 2, dims.as_ptr());
        }
        arr
    }

    #[no_mangle]
    pub unsafe extern "system" fn Java_top_potatoblock_hcp_mobile_NativeCanvasBridge_nativeSnapshotRgba(
        env: JniEnvPtr,
        _class: JClass,
    ) -> JByteArray {
        if env.is_null() || (*env).is_null() {
            return std::ptr::null_mut();
        }
        let bytes = NativeCanvasController::global()
            .snapshot_frame_rgba()
            .map(|s| s.rgba)
            .unwrap_or_default();
        let len = match JSize::try_from(bytes.len()) {
            Ok(n) => n,
            Err(_) => return std::ptr::null_mut(),
        };
        let vtable = *env;
        let new_byte_array: NewByteArrayFn =
            std::mem::transmute(*vtable.add(VTABLE_NEW_BYTE_ARRAY));
        let set_byte_array_region: SetByteArrayRegionFn =
            std::mem::transmute(*vtable.add(VTABLE_SET_BYTE_ARRAY_REGION));
        let arr = new_byte_array(env, len);
        if !arr.is_null() && len > 0 {
            set_byte_array_region(env, arr, 0, len, bytes.as_ptr() as *const JByte);
        }
        arr
    }

    #[no_mangle]
    pub unsafe extern "system" fn Java_top_potatoblock_hcp_mobile_NativeCanvasBridge_nativeDrainDirtyPatch(
        env: JniEnvPtr,
        _class: JClass,
    ) -> JByteArray {
        if env.is_null() || (*env).is_null() {
            return std::ptr::null_mut();
        }
        let bytes = NativeCanvasController::global().drain_merged_dirty_patch_bytes();
        let len = match JSize::try_from(bytes.len()) {
            Ok(n) => n,
            Err(_) => return std::ptr::null_mut(),
        };
        let vtable = *env;
        let new_byte_array: NewByteArrayFn =
            std::mem::transmute(*vtable.add(VTABLE_NEW_BYTE_ARRAY));
        let set_byte_array_region: SetByteArrayRegionFn =
            std::mem::transmute(*vtable.add(VTABLE_SET_BYTE_ARRAY_REGION));
        let arr = new_byte_array(env, len);
        if !arr.is_null() && len > 0 {
            set_byte_array_region(env, arr, 0, len, bytes.as_ptr() as *const JByte);
        }
        arr
    }

    #[no_mangle]
    pub extern "system" fn Java_top_potatoblock_hcp_mobile_NativeCanvasBridge_nativeTakePickedColor(
        _env: JniEnvPtr,
        _class: JClass,
    ) -> JInt {
        NativeCanvasController::global().take_picked_color()
    }

    #[no_mangle]
    pub extern "system" fn Java_top_potatoblock_hcp_mobile_NativeCanvasBridge_nativeSetPluginToolActive(
        _env: JniEnvPtr,
        _class: JClass,
        active: JBoolean,
    ) {
        NativeCanvasController::global().set_plugin_tool_active(active != 0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_stroke_produces_dirty_patch_and_supports_undo() {
        let ctrl = NativeCanvasController::new_for_test(128, 128, [255, 255, 255]);
        let before = ctrl.snapshot_frame_rgba().unwrap().rgba;

        let changed_begin = ctrl.push_pointer_sample(NormalizedPointerSample {
            phase: PointerPhase::Begin,
            kind: PointerToolKind::Stylus,
            doc_x: 32.0,
            doc_y: 32.0,
            pressure: 0.8,
            xtilt: 0.0,
            ytilt: 0.0,
            dtime_sec: 0.1,
        });
        let changed_move = ctrl.push_pointer_sample(NormalizedPointerSample {
            phase: PointerPhase::Move,
            kind: PointerToolKind::Stylus,
            doc_x: 64.0,
            doc_y: 64.0,
            pressure: 0.8,
            xtilt: 0.0,
            ytilt: 0.0,
            dtime_sec: 0.016,
        });
        let _ = ctrl.push_pointer_sample(NormalizedPointerSample {
            phase: PointerPhase::End,
            kind: PointerToolKind::Stylus,
            doc_x: 64.0,
            doc_y: 64.0,
            pressure: 0.0,
            xtilt: 0.0,
            ytilt: 0.0,
            dtime_sec: 0.016,
        });

        assert!(changed_begin || changed_move);
        let patches = ctrl.drain_dirty_patches();
        assert!(!patches.is_empty(), "stroke should enqueue dirty patches");

        let after = ctrl.snapshot_frame_rgba().unwrap().rgba;
        assert_ne!(before, after, "stroke should modify native RGBA buffer");

        assert!(ctrl.undo(), "undo should succeed after stroke");
        let after_undo = ctrl.snapshot_frame_rgba().unwrap().rgba;
        assert_eq!(before, after_undo, "undo should restore original pixels");

        assert!(ctrl.redo(), "redo should restore painted stroke");
        let after_redo = ctrl.snapshot_frame_rgba().unwrap().rgba;
        assert_eq!(after, after_redo, "redo should match post-stroke pixels");
    }

    #[test]
    fn screen_to_doc_inverts_pan_scale_and_rotation() {
        let ctrl = NativeCanvasController::new_for_test(256, 256, [255, 255, 255]);
        ctrl.update_viewport(ViewportTransform {
            scale: 2.0,
            pan_x: 100.0,
            pan_y: 50.0,
            rotation_rad: 0.0,
        })
        .unwrap();
        let (dx, dy) = ctrl.screen_to_doc(140.0, 90.0);
        assert!((dx - 20.0).abs() < 1e-4);
        assert!((dy - 20.0).abs() < 1e-4);

        ctrl.update_viewport(ViewportTransform {
            scale: 1.0,
            pan_x: 0.0,
            pan_y: 0.0,
            rotation_rad: std::f32::consts::FRAC_PI_2,
        })
        .unwrap();
        let (rx, ry) = ctrl.screen_to_doc(0.0, 10.0);
        assert!((rx - 10.0).abs() < 1e-4);
        assert!(ry.abs() < 1e-4);
    }

    #[test]
    fn open_document_resizes_and_queues_full_frame_patch() {
        let ctrl = NativeCanvasController::new_for_test(64, 64, [255, 255, 255]);
        ctrl.open_document(96, 48, [12, 34, 56]).unwrap();
        assert_eq!(ctrl.doc_size(), (96, 48));
        let patches = ctrl.drain_dirty_patches();
        assert_eq!(patches.len(), 1);
        assert_eq!(patches[0].width, 96);
        assert_eq!(patches[0].height, 48);
        assert_eq!(patches[0].rgba.len(), 96 * 48 * 4);
        assert_eq!(&patches[0].rgba[0..4], &[12, 34, 56, 255]);
    }

    #[test]
    fn input_source_drains_pushed_samples() {
        let ctrl = NativeCanvasController::new_for_test(64, 64, [255, 255, 255]);
        let sample = NormalizedPointerSample {
            phase: PointerPhase::Begin,
            kind: PointerToolKind::Stylus,
            doc_x: 10.0,
            doc_y: 12.0,
            pressure: 0.6,
            xtilt: 0.1,
            ytilt: -0.1,
            dtime_sec: 0.016,
        };
        ctrl.push_pointer_sample(sample);
        let mut drained = Vec::new();
        ctrl.drain_samples(&mut drained);
        assert_eq!(drained, vec![sample]);
    }

    #[test]
    fn export_composite_and_thumb_capture_stroke_pixels() {
        let ctrl = NativeCanvasController::new_for_test(640, 480, [255, 255, 255]);
        ctrl.set_brush_state(NativeBrushState {
            preset_id: "default".to_string(),
            diameter: 24.0,
            color: [220, 30, 40, 255],
            color2: [255, 255, 255, 255],
            tool_code: 0,
            erase: false,
            filled: false,
        })
        .unwrap();

        ctrl.push_pointer_sample(NormalizedPointerSample {
            phase: PointerPhase::Begin,
            kind: PointerToolKind::Touch,
            doc_x: 160.0,
            doc_y: 120.0,
            pressure: 1.0,
            xtilt: 0.0,
            ytilt: 0.0,
            dtime_sec: 0.016,
        });
        ctrl.push_pointer_sample(NormalizedPointerSample {
            phase: PointerPhase::Move,
            kind: PointerToolKind::Touch,
            doc_x: 480.0,
            doc_y: 360.0,
            pressure: 1.0,
            xtilt: 0.0,
            ytilt: 0.0,
            dtime_sec: 0.016,
        });
        ctrl.push_pointer_sample(NormalizedPointerSample {
            phase: PointerPhase::End,
            kind: PointerToolKind::Touch,
            doc_x: 480.0,
            doc_y: 360.0,
            pressure: 0.0,
            xtilt: 0.0,
            ytilt: 0.0,
            dtime_sec: 0.016,
        });

        let (cw, ch, comp_rgba) = ctrl.export_composite_rgba().unwrap();
        assert_eq!((cw, ch), (640, 480));
        assert_eq!(comp_rgba.len(), 640 * 480 * 4);
        assert!(
            comp_rgba
                .chunks_exact(4)
                .any(|px| px[0] > px[1] && px[0] > px[2] && px[1] < 240 && px[2] < 240 && px[3] == 255),
            "composite should contain non-white red stroke pixels"
        );

        let (tw, th, thumb_rgba) = ctrl.export_thumb_rgba(320).unwrap();
        assert_eq!((tw, th), (320, 240));
        assert_eq!(thumb_rgba.len(), 320 * 240 * 4);
        assert!(
            thumb_rgba
                .chunks_exact(4)
                .any(|px| px[0] > px[1] && px[0] > px[2] && px[1] < 250 && px[2] < 250 && px[3] == 255),
            "downsampled thumbnail should retain non-white red stroke pixels"
        );
    }

    #[test]
    fn shape_tool_follows_view_rotation_and_supports_post_lift_node_edit() {
        let ctrl = NativeCanvasController::new_for_test(200, 200, [255, 255, 255]);
        ctrl.open_document(200, 200, [255, 255, 255]).unwrap();
        // Rotate canvas by 45 degrees clockwise
        ctrl.update_viewport(ViewportTransform {
            scale: 1.0,
            pan_x: 100.0,
            pan_y: 100.0,
            rotation_rad: std::f32::consts::FRAC_PI_4,
        })
        .unwrap();
        ctrl.set_brush_state(NativeBrushState {
            preset_id: "default".to_string(),
            diameter: 4.0,
            color: [20, 40, 200, 255],
            color2: [255, 255, 255, 255],
            tool_code: 4, // Tool::Rect
            erase: false,
            filled: true,
        })
        .unwrap();

        ctrl.push_pointer_sample(NormalizedPointerSample {
            phase: PointerPhase::Begin,
            kind: PointerToolKind::Touch,
            doc_x: 50.0,
            doc_y: 100.0,
            pressure: 0.5,
            xtilt: 0.0,
            ytilt: 0.0,
            dtime_sec: 0.016,
        });
        ctrl.push_pointer_sample(NormalizedPointerSample {
            phase: PointerPhase::Move,
            kind: PointerToolKind::Touch,
            doc_x: 150.0,
            doc_y: 100.0,
            pressure: 0.5,
            xtilt: 0.0,
            ytilt: 0.0,
            dtime_sec: 0.016,
        });
        ctrl.push_pointer_sample(NormalizedPointerSample {
            phase: PointerPhase::End,
            kind: PointerToolKind::Touch,
            doc_x: 150.0,
            doc_y: 100.0,
            pressure: 0.0,
            xtilt: 0.0,
            ytilt: 0.0,
            dtime_sec: 0.016,
        });

        // Shape must remain open for post-lift node editing
        let snap = ctrl.quick_shape_snapshot();
        assert!(snap.contains("\"kind\":"), "expected editable shape snapshot, got {snap}");
        // Because canvas is rotated 45 deg, a horizontal drag in doc space produces a 45-deg rotated square
        // whose top corner reaches (100, 50) in doc space.
        let frame = ctrl.snapshot_frame_rgba().unwrap().rgba;
        let top_idx = (55 * 200 + 100) * 4;
        assert_eq!(frame[top_idx + 2], 200, "rotated rect should cover (100, 55)");

        // Dragging node 0 or converting to ellipse works while open
        assert!(ctrl.quick_shape_apply(r#"{"op":"convert","kind":"ellipse"}"#));
        assert!(ctrl.quick_shape_snapshot().contains("ellipse") || ctrl.quick_shape_snapshot().contains("circle"));

        // Commit finalizes undo step
        assert!(ctrl.quick_shape_commit());
        assert!(ctrl.quick_shape_snapshot().is_empty());
        assert!(ctrl.undo());
    }

    #[test]
    fn plugin_doc_command_handles_snapshot_data_and_plugin_strokes_with_dirty_rects() {
        let ctrl = NativeCanvasController::new_for_test(120, 80, [255, 255, 255]);
        ctrl.open_document(120, 80, [255, 255, 255]).unwrap();
        let _ = ctrl.drain_dirty_patches();

        // Read-only snapshot must not queue dirty rects
        let snap = ctrl.plugin_doc_command(r#"{"op":"snapshot"}"#);
        assert!(snap.contains(r#""ok":true"#));
        assert!(snap.contains(r#""width":120"#));
        assert!(ctrl.drain_dirty_patches().is_empty());

        // Plugin data round-trip must not queue dirty rects
        let set_res = ctrl.plugin_doc_command(r#"{"op":"dataSet","data":"{\"demo\":{\"count\":3}}"}"#);
        assert!(set_res.contains(r#""ok":true"#));
        let get_res = ctrl.plugin_doc_command(r#"{"op":"dataGet"}"#);
        assert!(get_res.contains("count"));
        assert!(ctrl.drain_dirty_patches().is_empty());

        // Plugin stroke must paint pixels, mark dirty patches, and commit as one undo step
        assert!(
            ctrl.plugin_doc_command(r#"{"op":"strokeBegin","size":12,"color":[220,30,40,255],"color2":[255,255,255,255],"erase":false}"#)
                .contains(r#""ok":true"#)
        );
        assert!(
            ctrl.plugin_doc_command(r#"{"op":"strokeAdd","sample":{"x":30,"y":40,"pressure":0.8,"time":10}}"#)
                .contains(r#""ok":true"#)
        );
        assert!(
            ctrl.plugin_doc_command(r#"{"op":"strokeAdd","sample":{"x":80,"y":40,"pressure":0.8,"time":26}}"#)
                .contains(r#""ok":true"#)
        );
        assert!(ctrl.plugin_doc_command(r#"{"op":"strokeEnd"}"#).contains(r#""ok":true"#));

        let patches = ctrl.drain_dirty_patches();
        assert!(!patches.is_empty(), "plugin stroke must produce dirty patches");
        let frame = ctrl.snapshot_frame_rgba().unwrap().rgba;
        let mid_idx = (40 * 120 + 55) * 4;
        assert!(
            frame[mid_idx] > 180 && frame[mid_idx + 1] < 100,
            "expected red plugin stroke pixel near (55, 40), got {:?}",
            &frame[mid_idx..mid_idx + 4]
        );
        assert!(ctrl.undo(), "plugin stroke must undo as a single transaction");

        // Multi-line batch inside an outer transaction must paint all lines and undo in 1 step
        assert!(ctrl.plugin_doc_command(r#"{"op":"begin","title":"万花筒笔画"}"#).contains(r#""ok":true"#));
        assert!(
            ctrl.plugin_doc_command(
                r#"{"op":"strokeLines","size":10,"color":[20,180,60,255],"color2":[255,255,255,255],"erase":false,"lines":[[{"x":20,"y":20,"pressure":0.7,"time":10},{"x":100,"y":20,"pressure":0.7,"time":26}],[{"x":20,"y":60,"pressure":0.7,"time":10},{"x":100,"y":60,"pressure":0.7,"time":26}]]}"#
            )
            .contains(r#""ok":true"#)
        );
        assert!(ctrl.plugin_doc_command(r#"{"op":"commit"}"#).contains(r#""ok":true"#));
        let frame2 = ctrl.snapshot_frame_rgba().unwrap().rgba;
        let top_line_idx = (20 * 120 + 60) * 4;
        let bot_line_idx = (60 * 120 + 60) * 4;
        assert!(frame2[top_line_idx + 1] > 140 && frame2[top_line_idx] < 100);
        assert!(frame2[bot_line_idx + 1] > 140 && frame2[bot_line_idx] < 100);
        assert!(ctrl.undo(), "single undo must revert entire multi-line outer transaction");
        let reverted = ctrl.snapshot_frame_rgba().unwrap().rgba;
        assert_eq!(&reverted[top_line_idx..top_line_idx + 3], &[255, 255, 255]);
        assert_eq!(&reverted[bot_line_idx..bot_line_idx + 3], &[255, 255, 255]);
    }
}
