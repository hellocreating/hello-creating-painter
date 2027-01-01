// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

//! Thin async Tauri command forwarders to `hcp-native-canvas`.
//!
//! All heavy operations run inside `tauri::async_runtime::spawn_blocking`, keeping
//! Android's single-threaded `Ipc.dispatcher` free while providing zero-byte-crossover
//! native autosave, project save, open metadata, and stored state import paths.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

pub use hcp_native_canvas::{NativeBrushState, NativeCanvasController};
use hcp_platform_api::ViewportTransform;
use serde::Serialize;
use serde_json::Value;
use tauri::State;

use crate::adapter::{bump_epoch_in, current_epoch_in, BinaryInput, MobileAdapterState};

static BRUSH_SEQ: AtomicU64 = AtomicU64::new(0);
static TOLERANCE_SEQ: AtomicU64 = AtomicU64::new(0);
static SAMPLE_ALL_SEQ: AtomicU64 = AtomicU64::new(0);
static WETNESS_SEQ: AtomicU64 = AtomicU64::new(0);
static FEEL_SEQ: AtomicU64 = AtomicU64::new(0);
static QUICK_SHAPE_APPLY_SEQ: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeOpenCanvasResult {
    pub width: u32,
    pub height: u32,
    pub doc_epoch: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeAutosaveDraftResult {
    pub rev: u64,
    pub draft_blob_rev: u64,
    pub view_blob_rev: Option<u64>,
    pub width: u32,
    pub height: u32,
    pub skipped: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeSaveProjectResult {
    pub rev: u64,
    pub doc_sha256: String,
    pub width: u32,
    pub height: u32,
    pub project_blob_rev: u64,
    pub view_blob_rev: Option<u64>,
    pub thumb_blob_rev: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeManifestMeta {
    pub width: u32,
    pub height: u32,
    pub background: String,
    pub saved_at: String,
    pub head: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeOpenMetaResult {
    pub project_meta: Option<NativeManifestMeta>,
    pub project_view_json: Option<String>,
    pub draft_meta: Option<NativeManifestMeta>,
    pub draft_view_json: Option<String>,
    pub max_oplog_rev: u64,
    pub oplog_blob_rev: Option<u64>,
    pub has_audio: bool,
    pub has_legacy_abccan: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeImportStoredResult {
    pub ok: bool,
    pub width: u32,
    pub height: u32,
    pub doc_epoch: u64,
}

fn is_zip_bytes(bytes: &[u8]) -> bool {
    bytes.len() >= 4 && bytes[0] == 0x50 && bytes[1] == 0x4b
}

fn parse_manifest_meta(zip_bytes: &[u8]) -> Option<NativeManifestMeta> {
    if !is_zip_bytes(zip_bytes) {
        return None;
    }
    let raw = hcp_file::read_manifest_json(zip_bytes).ok()?;
    let parsed = serde_json::from_str::<Value>(&raw).ok()?;
    let canvas = parsed.get("canvas");
    let width = canvas
        .and_then(|c| c.get("width"))
        .and_then(Value::as_u64)
        .and_then(|v| u32::try_from(v).ok())
        .unwrap_or(0);
    let height = canvas
        .and_then(|c| c.get("height"))
        .and_then(Value::as_u64)
        .and_then(|v| u32::try_from(v).ok())
        .unwrap_or(0);
    let background = canvas
        .and_then(|c| c.get("background"))
        .and_then(Value::as_str)
        .unwrap_or("#ffffff")
        .to_string();
    let saved_at = parsed
        .get("savedAt")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let head = parsed.get("head").and_then(Value::as_u64);
    Some(NativeManifestMeta {
        width,
        height,
        background,
        saved_at,
        head,
    })
}

fn parse_valid_view_json(bytes: &[u8]) -> Option<String> {
    if bytes.is_empty() {
        return None;
    }
    let text = std::str::from_utf8(bytes).ok()?;
    let parsed = serde_json::from_str::<Value>(text).ok()?;
    let scale = parsed.get("scale").and_then(Value::as_f64)?;
    if !scale.is_finite() {
        return None;
    }
    Some(text.to_string())
}

fn compute_max_oplog_rev(bytes: &[u8]) -> u64 {
    if bytes.is_empty() {
        return 0;
    }
    let text = String::from_utf8_lossy(bytes);
    let mut max_rev = 0u64;
    for raw in text.lines() {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
            if let Some(rev) = val.get("rev").and_then(Value::as_u64) {
                if rev > max_rev {
                    max_rev = rev;
                }
            }
        }
    }
    max_rev
}

/// Returns `true` on mobile native shells to tell the WebView overlay that the native canvas is available.
#[tauri::command]
pub fn hcp_native_canvas_is_available() -> bool {
    true
}

/// Toggles native canvas visibility/input capture (true in board view, false in gallery/dialogs).
#[tauri::command]
pub fn hcp_native_canvas_set_active(
    canvas: State<'_, Arc<NativeCanvasController>>,
    active: bool,
) {
    canvas.set_active(active);
}

/// Opens or resizes the native Rust canvas document.
#[tauri::command]
pub async fn hcp_native_canvas_open(
    canvas: State<'_, Arc<NativeCanvasController>>,
    width: u32,
    height: u32,
    paper: [u8; 3],
) -> Result<NativeOpenCanvasResult, String> {
    let canvas = canvas.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        canvas.open_document(width, height, paper)?;
        let (w, h) = canvas.doc_size();
        Ok(NativeOpenCanvasResult {
            width: w,
            height: h,
            doc_epoch: canvas.doc_epoch(),
        })
    })
    .await
    .map_err(|e| format!("task join error: {e}"))?
}

/// Syncs viewport transform (scale, pan, rotation) to the native surface presenter.
#[tauri::command]
pub fn hcp_native_canvas_set_viewport(
    canvas: State<'_, Arc<NativeCanvasController>>,
    scale: f32,
    pan_x: f32,
    pan_y: f32,
    rotation_rad: f32,
) -> Result<(), String> {
    canvas
        .update_viewport(ViewportTransform {
            scale,
            pan_x,
            pan_y,
            rotation_rad,
        })
        .map_err(|e| e.to_string())
}

/// Syncs active brush settings from the WebView UI overlay to the native Rust session.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn hcp_native_canvas_set_brush(
    canvas: State<'_, Arc<NativeCanvasController>>,
    preset_id: String,
    diameter: f32,
    color: [u8; 4],
    color2: [u8; 4],
    tool_code: u32,
    erase: bool,
    filled: bool,
) -> Result<bool, String> {
    let seq = BRUSH_SEQ.fetch_add(1, Ordering::AcqRel) + 1;
    let canvas = canvas.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        if BRUSH_SEQ.load(Ordering::Acquire) != seq {
            return Ok(false);
        }
        canvas.set_brush_state(NativeBrushState {
            preset_id,
            diameter,
            color,
            color2,
            tool_code,
            erase,
            filled,
        })
    })
    .await
    .map_err(|e| format!("task join error: {e}"))?
}

/// Triggers undo on the native canvas session.
#[tauri::command]
pub async fn hcp_native_canvas_undo(
    canvas: State<'_, Arc<NativeCanvasController>>,
) -> Result<bool, String> {
    let canvas = canvas.inner().clone();
    tauri::async_runtime::spawn_blocking(move || canvas.undo())
        .await
        .map_err(|e| format!("task join error: {e}"))
}

/// Triggers redo on the native canvas session.
#[tauri::command]
pub async fn hcp_native_canvas_redo(
    canvas: State<'_, Arc<NativeCanvasController>>,
) -> Result<bool, String> {
    let canvas = canvas.inner().clone();
    tauri::async_runtime::spawn_blocking(move || canvas.redo())
        .await
        .map_err(|e| format!("task join error: {e}"))
}

/// Exports the current native canvas session as HCPD draft bytes for autosave.
#[tauri::command]
pub async fn hcp_native_canvas_export_draft(
    canvas: State<'_, Arc<NativeCanvasController>>,
) -> Result<tauri::ipc::Response, String> {
    let canvas = canvas.inner().clone();
    let bytes = tauri::async_runtime::spawn_blocking(move || canvas.export_draft_bytes())
        .await
        .map_err(|e| format!("task join error: {e}"))?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// Exports the full native canvas session snapshot (layers + undo history).
#[tauri::command]
pub async fn hcp_native_canvas_export_state(
    canvas: State<'_, Arc<NativeCanvasController>>,
) -> Result<tauri::ipc::Response, String> {
    let canvas = canvas.inner().clone();
    let bytes = tauri::async_runtime::spawn_blocking(move || canvas.export_state_bytes())
        .await
        .map_err(|e| format!("task join error: {e}"))?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// Exports the composited full-resolution canvas as straight-RGBA8 PNG bytes.
#[tauri::command]
pub async fn hcp_native_canvas_export_composite_png(
    canvas: State<'_, Arc<NativeCanvasController>>,
) -> Result<tauri::ipc::Response, String> {
    let canvas = canvas.inner().clone();
    let png = tauri::async_runtime::spawn_blocking(move || {
        let (width, height, rgba) = canvas.export_composite_rgba()?;
        hcp_file::encode_png_rgba(width, height, &rgba)
    })
    .await
    .map_err(|e| format!("task join error: {e}"))??;
    Ok(tauri::ipc::Response::new(png))
}

/// Exports a downsampled composited thumbnail fitting within `max_edge` as PNG bytes.
#[tauri::command]
pub async fn hcp_native_canvas_export_thumb_png(
    canvas: State<'_, Arc<NativeCanvasController>>,
    max_edge: u32,
) -> Result<tauri::ipc::Response, String> {
    let canvas = canvas.inner().clone();
    let png = tauri::async_runtime::spawn_blocking(move || {
        let (width, height, rgba) = canvas.export_thumb_rgba(max_edge)?;
        hcp_file::encode_png_rgba(width, height, &rgba)
    })
    .await
    .map_err(|e| format!("task join error: {e}"))??;
    Ok(tauri::ipc::Response::new(png))
}

/// Imports an HCPD snapshot into the native canvas session and returns `{ ok, width, height, docEpoch }`.
#[tauri::command]
pub async fn hcp_native_canvas_import_state(
    canvas: State<'_, Arc<NativeCanvasController>>,
    bytes: BinaryInput,
) -> Result<NativeImportStoredResult, String> {
    let canvas = canvas.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let decoded = bytes.decode()?;
        let ok = canvas.import_state_bytes(&decoded);
        let (width, height) = canvas.doc_size();
        Ok(NativeImportStoredResult {
            ok,
            width,
            height,
            doc_epoch: canvas.doc_epoch(),
        })
    })
    .await
    .map_err(|e| format!("task join error: {e}"))?
}

/// Executes one layer JSON command on the native canvas session.
#[tauri::command]
pub async fn hcp_native_canvas_layer(
    canvas: State<'_, Arc<NativeCanvasController>>,
    command_json: String,
) -> Result<String, String> {
    let canvas = canvas.inner().clone();
    tauri::async_runtime::spawn_blocking(move || canvas.layer_command(&command_json))
        .await
        .map_err(|e| format!("task join error: {e}"))
}

/// Executes one animation JSON command on the native canvas session.
#[tauri::command]
pub async fn hcp_native_canvas_animation(
    canvas: State<'_, Arc<NativeCanvasController>>,
    command_json: String,
) -> Result<String, String> {
    let canvas = canvas.inner().clone();
    tauri::async_runtime::spawn_blocking(move || canvas.animation_command(&command_json))
        .await
        .map_err(|e| format!("task join error: {e}"))
}

/// Returns the current animation state JSON.
#[tauri::command]
pub async fn hcp_native_canvas_animation_json(
    canvas: State<'_, Arc<NativeCanvasController>>,
) -> Result<String, String> {
    let canvas = canvas.inner().clone();
    tauri::async_runtime::spawn_blocking(move || canvas.animation_json())
        .await
        .map_err(|e| format!("task join error: {e}"))
}

/// Returns the current undo/redo history state JSON.
#[tauri::command]
pub async fn hcp_native_canvas_history_state(
    canvas: State<'_, Arc<NativeCanvasController>>,
) -> Result<String, String> {
    let canvas = canvas.inner().clone();
    tauri::async_runtime::spawn_blocking(move || canvas.history_state_json())
        .await
        .map_err(|e| format!("task join error: {e}"))
}

/// Executes a selection command (`state`, `mode`, `selectAll`, `clear`, `invert`, `copy`, `cut`, `paste`).
#[tauri::command]
pub async fn hcp_native_canvas_selection(
    canvas: State<'_, Arc<NativeCanvasController>>,
    command_json: String,
) -> Result<String, String> {
    let canvas = canvas.inner().clone();
    tauri::async_runtime::spawn_blocking(move || canvas.selection_command(&command_json))
        .await
        .map_err(|e| format!("task join error: {e}"))
}

/// Executes a shape-editing command (`snapshot`, `apply`, `commit`, `cancel`) on the native session.
/// For `apply`, coalesces superseded drag commands and returns `snapshot` inline so the WebView
/// updates handles in a single IPC round-trip instead of two.
#[tauri::command]
pub async fn hcp_native_canvas_quick_shape(
    canvas: State<'_, Arc<NativeCanvasController>>,
    op: String,
    command_json: Option<String>,
) -> Result<String, String> {
    let apply_seq = if op == "apply" {
        Some(QUICK_SHAPE_APPLY_SEQ.fetch_add(1, Ordering::AcqRel) + 1)
    } else {
        // Bumping seq on commit/cancel invalidates any late in-flight apply task.
        if op == "commit" || op == "cancel" {
            QUICK_SHAPE_APPLY_SEQ.fetch_add(1, Ordering::AcqRel);
        }
        None
    };
    let canvas = canvas.inner().clone();
    tauri::async_runtime::spawn_blocking(move || match op.as_str() {
        "snapshot" => canvas.quick_shape_snapshot(),
        "apply" => {
            if let Some(seq) = apply_seq {
                if QUICK_SHAPE_APPLY_SEQ.load(Ordering::Acquire) != seq {
                    return r#"{"ok":false,"skipped":true}"#.to_string();
                }
            }
            let (ok, snap) =
                canvas.quick_shape_apply_with_snapshot(command_json.as_deref().unwrap_or("{}"));
            match snap {
                Some(s) if !s.is_empty() => format!(r#"{{"ok":{ok},"snapshot":{s}}}"#),
                _ => format!(r#"{{"ok":{ok},"snapshot":null}}"#),
            }
        }
        "commit" => {
            let ok = canvas.quick_shape_commit();
            format!(r#"{{"ok":{ok}}}"#)
        }
        "cancel" => {
            let ok = canvas.quick_shape_cancel();
            format!(r#"{{"ok":{ok}}}"#)
        }
        _ => r#"{"ok":false}"#.to_string(),
    })
    .await
    .map_err(|e| format!("task join error: {e}"))
}

/// Toggles whether a Lua plugin tool currently owns canvas pointer input on the native session.
#[tauri::command]
pub fn hcp_native_canvas_set_plugin_tool_active(
    canvas: State<'_, Arc<NativeCanvasController>>,
    active: bool,
) {
    canvas.set_plugin_tool_active(active);
}

/// Executes a plugin document command (`begin`, `commit`, `rollback`, `snapshot`, `dataGet`,
/// `dataSet`, `layer*`, `selectionRect`, `stroke*`, `styleSet`) on the native session.
#[tauri::command]
pub async fn hcp_native_canvas_plugin_doc(
    canvas: State<'_, Arc<NativeCanvasController>>,
    command_json: String,
) -> Result<String, String> {
    let canvas = canvas.inner().clone();
    tauri::async_runtime::spawn_blocking(move || canvas.plugin_doc_command(&command_json))
        .await
        .map_err(|e| format!("task join error: {e}"))
}

/// Updates fill/wand tolerance, sample-all-layers, ink wetness, and stroke feel parameters.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn hcp_native_canvas_set_tool_options(
    canvas: State<'_, Arc<NativeCanvasController>>,
    tolerance: Option<u8>,
    sample_all_layers: Option<bool>,
    ink_wetness: Option<f32>,
    pos_smoothing: Option<f32>,
    pressure_smoothing: Option<f32>,
    start_taper: Option<f32>,
    end_taper: Option<f32>,
) -> Result<(), String> {
    let tol_seq = tolerance.map(|_| TOLERANCE_SEQ.fetch_add(1, Ordering::AcqRel) + 1);
    let sample_seq = sample_all_layers.map(|_| SAMPLE_ALL_SEQ.fetch_add(1, Ordering::AcqRel) + 1);
    let wet_seq = ink_wetness.map(|_| WETNESS_SEQ.fetch_add(1, Ordering::AcqRel) + 1);
    let feel_vals = match (pos_smoothing, pressure_smoothing, start_taper, end_taper) {
        (Some(ps), Some(prs), Some(st), Some(et)) => {
            Some((FEEL_SEQ.fetch_add(1, Ordering::AcqRel) + 1, ps, prs, st, et))
        }
        _ => None,
    };
    let canvas = canvas.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let (Some(t), Some(seq)) = (tolerance, tol_seq) {
            if TOLERANCE_SEQ.load(Ordering::Acquire) == seq {
                canvas.set_tolerance(t);
            }
        }
        if let (Some(all), Some(seq)) = (sample_all_layers, sample_seq) {
            if SAMPLE_ALL_SEQ.load(Ordering::Acquire) == seq {
                canvas.set_sample_all_layers(all);
            }
        }
        if let (Some(w), Some(seq)) = (ink_wetness, wet_seq) {
            if WETNESS_SEQ.load(Ordering::Acquire) == seq {
                canvas.set_ink_wetness(w);
            }
        }
        if let Some((seq, ps, prs, st, et)) = feel_vals {
            if FEEL_SEQ.load(Ordering::Acquire) == seq {
                canvas.set_feel(ps, prs, st, et);
            }
        }
    })
    .await
    .map_err(|e| format!("task join error: {e}"))
}

/// R1 zero-byte native direct autosave:
/// `export HCPD -> create_draft_zip_bytes -> write_blob(draft/{docId})` off the IPC/UI thread.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn hcp_native_canvas_autosave_draft(
    canvas: State<'_, Arc<NativeCanvasController>>,
    adapter: State<'_, MobileAdapterState>,
    doc_id: String,
    background: String,
    saved_at: String,
    draft_blob_rev: Option<u64>,
    view_json: Option<String>,
    view_blob_rev: Option<u64>,
    expected_doc_epoch: Option<u64>,
) -> Result<NativeAutosaveDraftResult, String> {
    if doc_id.trim().is_empty() {
        return Err("missing docId".to_string());
    }
    let canvas = canvas.inner().clone();
    let host = adapter.host.clone();
    let draft_epochs = adapter.draft_epochs.clone();
    let draft_write_lock = adapter.draft_write_lock.clone();

    tauri::async_runtime::spawn_blocking(move || {
        let start_draft_epoch = current_epoch_in(&draft_epochs, &doc_id);
        let (width, height, rev, _epoch, hcpd_bytes) =
            match canvas.export_draft_snapshot(expected_doc_epoch) {
                Ok(v) => v,
                Err(ref e) if e == "shape_edit_in_progress" => {
                    let (w, h) = canvas.doc_size();
                    return Ok(NativeAutosaveDraftResult {
                        rev: 0,
                        draft_blob_rev: draft_blob_rev.unwrap_or(0),
                        view_blob_rev,
                        width: w,
                        height: h,
                        skipped: true,
                    });
                }
                Err(e) => return Err(e),
            };
        let bg = if background.trim().is_empty() {
            canvas.paper_hex()
        } else {
            background
        };
        let zip_bytes = hcp_file::create_draft_zip_bytes(
            &doc_id,
            width,
            height,
            &bg,
            &saved_at,
            rev,
            &hcpd_bytes,
        )?;

        let _write_guard = draft_write_lock
            .lock()
            .map_err(|_| "draft write lock poisoned".to_string())?;
        if current_epoch_in(&draft_epochs, &doc_id) != start_draft_epoch {
            return Ok(NativeAutosaveDraftResult {
                rev,
                draft_blob_rev: draft_blob_rev.unwrap_or(0),
                view_blob_rev,
                width,
                height,
                skipped: true,
            });
        }

        let draft_key = format!("draft/{doc_id}");
        let cur_draft_rev = match draft_blob_rev {
            Some(r) => r,
            None => host
                .store
                .blob_rev(&draft_key)
                .map_err(|e| e.to_string())?
                .unwrap_or(0),
        };
        let next_draft_rev = host
            .store
            .write_blob(&draft_key, &zip_bytes, cur_draft_rev)
            .map_err(|e| e.to_string())?;

        let view_key = format!("draft/{doc_id}/view");
        let next_view_rev = match view_json {
            Some(ref vj) if !vj.trim().is_empty() => {
                let cur_view_rev = match view_blob_rev {
                    Some(r) => r,
                    None => host
                        .store
                        .blob_rev(&view_key)
                        .map_err(|e| e.to_string())?
                        .unwrap_or(0),
                };
                Some(
                    host.store
                        .write_blob(&view_key, vj.as_bytes(), cur_view_rev)
                        .map_err(|e| e.to_string())?,
                )
            }
            _ => {
                let _ = host.store.delete_blob(&view_key);
                None
            }
        };

        Ok(NativeAutosaveDraftResult {
            rev,
            draft_blob_rev: next_draft_rev,
            view_blob_rev: next_view_rev,
            width,
            height,
            skipped: false,
        })
    })
    .await
    .map_err(|e| format!("task join error: {e}"))?
}

/// R3 zero-byte native direct manual project save:
/// exports state + 256px thumb under one session lock, packs `.hcpcan` with oplog & audio,
/// writes project/view/thumb blobs, deletes draft/legacy blobs, and bumps `draft_epoch`.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn hcp_native_canvas_save_project(
    canvas: State<'_, Arc<NativeCanvasController>>,
    adapter: State<'_, MobileAdapterState>,
    doc_id: String,
    background: String,
    saved_at: String,
    project_blob_rev: Option<u64>,
    view_json: Option<String>,
    view_blob_rev: Option<u64>,
    thumb_blob_rev: Option<u64>,
    audio_mode: Option<String>,
    audio_asset_path: Option<String>,
    audio_bytes: Option<BinaryInput>,
) -> Result<NativeSaveProjectResult, String> {
    if doc_id.trim().is_empty() {
        return Err("missing docId".to_string());
    }
    let canvas = canvas.inner().clone();
    let host = adapter.host.clone();
    let draft_epochs = adapter.draft_epochs.clone();
    let draft_write_lock = adapter.draft_write_lock.clone();

    tauri::async_runtime::spawn_blocking(move || {
        let decoded_audio = match audio_bytes {
            Some(b) => b.decode()?,
            None => Vec::new(),
        };
        let snap = canvas.export_state_and_thumb_rgba(256)?;
        let bg = if background.trim().is_empty() {
            canvas.paper_hex()
        } else {
            background
        };
        let thumb_png = hcp_file::encode_png_rgba(
            snap.thumb_width,
            snap.thumb_height,
            &snap.thumb_rgba,
        )?;

        let proj_key = format!("doc/{doc_id}/hcpcan");
        let oplog_key = format!("doc/{doc_id}/oplog");
        let view_key = format!("doc/{doc_id}/view");
        let thumb_key = format!("doc/{doc_id}/thumb");

        let existing_proj = host.store.read_blob(&proj_key).map_err(|e| e.to_string())?;
        let ops_blob = host.store.read_blob(&oplog_key).map_err(|e| e.to_string())?;

        let existing_zip_slice: &[u8] = match existing_proj.as_ref() {
            Some(b) if is_zip_bytes(&b.bytes) => &b.bytes,
            _ => &[],
        };
        let ops_slice: Option<&[u8]> = ops_blob
            .as_ref()
            .map(|b| b.bytes.as_slice())
            .filter(|b| !b.is_empty());

        let (mut zip_bytes, doc_sha256) = hcp_file::put_document_bytes(
            existing_zip_slice,
            &doc_id,
            snap.width,
            snap.height,
            &bg,
            &saved_at,
            Some(snap.rev),
            ops_slice,
            &snap.hcpd,
        )?;

        match audio_mode.as_deref() {
            Some("set") => {
                if !decoded_audio.is_empty() {
                    if let Some(ref path) = audio_asset_path {
                        if !path.is_empty() {
                            zip_bytes = hcp_file::put_audio_asset_bytes(
                                &zip_bytes,
                                path,
                                &decoded_audio,
                            )?;
                        }
                    }
                }
            }
            Some("clear") => {
                zip_bytes = hcp_file::remove_audio_asset_bytes(&zip_bytes)?;
            }
            _ => {}
        }

        let _write_guard = draft_write_lock
            .lock()
            .map_err(|_| "draft write lock poisoned".to_string())?;
        bump_epoch_in(&draft_epochs, &doc_id);

        let cur_proj_rev = match project_blob_rev {
            Some(r) => r,
            None => existing_proj.as_ref().map(|b| b.rev).unwrap_or(0),
        };
        let next_proj_rev = host
            .store
            .write_blob(&proj_key, &zip_bytes, cur_proj_rev)
            .map_err(|e| e.to_string())?;

        let next_view_rev = match view_json {
            Some(ref vj) if !vj.trim().is_empty() => {
                let cur_view_rev = match view_blob_rev {
                    Some(r) => r,
                    None => host
                        .store
                        .blob_rev(&view_key)
                        .map_err(|e| e.to_string())?
                        .unwrap_or(0),
                };
                Some(
                    host.store
                        .write_blob(&view_key, vj.as_bytes(), cur_view_rev)
                        .map_err(|e| e.to_string())?,
                )
            }
            _ => {
                let _ = host.store.delete_blob(&view_key);
                None
            }
        };

        let cur_thumb_rev = match thumb_blob_rev {
            Some(r) => r,
            None => host
                .store
                .blob_rev(&thumb_key)
                .map_err(|e| e.to_string())?
                .unwrap_or(0),
        };
        let next_thumb_rev = Some(
            host.store
                .write_blob(&thumb_key, &thumb_png, cur_thumb_rev)
                .map_err(|e| e.to_string())?,
        );

        let _ = host.store.delete_blob(&format!("draft/{doc_id}"));
        let _ = host.store.delete_blob(&format!("draft/{doc_id}/view"));
        let _ = host.store.delete_blob(&format!("doc/{doc_id}/psd"));

        Ok(NativeSaveProjectResult {
            rev: snap.rev,
            doc_sha256,
            width: snap.width,
            height: snap.height,
            project_blob_rev: next_proj_rev,
            view_blob_rev: next_view_rev,
            thumb_blob_rev: next_thumb_rev,
        })
    })
    .await
    .map_err(|e| format!("task join error: {e}"))?
}

/// R3 zero-byte open metadata loader: reads project/draft manifests & views, hydrates
/// `doc/{docId}/oplog` from stored zips when empty, and detects legacy `.abccan`.
#[tauri::command]
pub async fn hcp_native_canvas_load_open_meta(
    adapter: State<'_, MobileAdapterState>,
    doc_id: String,
) -> Result<NativeOpenMetaResult, String> {
    if doc_id.trim().is_empty() {
        return Err("missing docId".to_string());
    }
    let host = adapter.host.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let proj_key = format!("doc/{doc_id}/hcpcan");
        let proj_view_key = format!("doc/{doc_id}/view");
        let draft_key = format!("draft/{doc_id}");
        let draft_view_key = format!("draft/{doc_id}/view");
        let oplog_key = format!("doc/{doc_id}/oplog");
        let legacy_key = format!("doc/{doc_id}/psd");

        let proj_blob = host.store.read_blob(&proj_key).map_err(|e| e.to_string())?;
        let proj_view_blob = host
            .store
            .read_blob(&proj_view_key)
            .map_err(|e| e.to_string())?;
        let draft_blob = host.store.read_blob(&draft_key).map_err(|e| e.to_string())?;
        let draft_view_blob = host
            .store
            .read_blob(&draft_view_key)
            .map_err(|e| e.to_string())?;
        let oplog_blob = host
            .store
            .read_blob(&oplog_key)
            .map_err(|e| e.to_string())?;
        let has_legacy_abccan = host
            .store
            .blob_rev(&legacy_key)
            .map_err(|e| e.to_string())?
            .is_some();

        let project_meta = proj_blob
            .as_ref()
            .and_then(|b| parse_manifest_meta(&b.bytes));
        let draft_meta = draft_blob
            .as_ref()
            .and_then(|b| parse_manifest_meta(&b.bytes));
        let project_view_json = proj_view_blob
            .as_ref()
            .and_then(|b| parse_valid_view_json(&b.bytes));
        let draft_view_json = draft_view_blob
            .as_ref()
            .and_then(|b| parse_valid_view_json(&b.bytes));

        let mut oplog_blob_rev = oplog_blob.as_ref().map(|b| b.rev);
        let mut oplog_bytes = oplog_blob.map(|b| b.bytes).unwrap_or_default();
        if oplog_bytes.is_empty() {
            let source_zip = draft_blob
                .as_ref()
                .filter(|b| draft_meta.is_some() && is_zip_bytes(&b.bytes))
                .or_else(|| {
                    proj_blob
                        .as_ref()
                        .filter(|b| project_meta.is_some() && is_zip_bytes(&b.bytes))
                });
            if let Some(src) = source_zip {
                if let Ok(ops) = hcp_file::read_ops_bytes(&src.bytes) {
                    if !ops.is_empty() {
                        let next_rev = host
                            .store
                            .write_blob(&oplog_key, &ops, oplog_blob_rev.unwrap_or(0))
                            .map_err(|e| e.to_string())?;
                        oplog_blob_rev = Some(next_rev);
                        oplog_bytes = ops;
                    }
                }
            }
        }
        let max_oplog_rev = compute_max_oplog_rev(&oplog_bytes);

        let has_audio = [draft_blob.as_ref(), proj_blob.as_ref()]
            .into_iter()
            .flatten()
            .filter(|b| is_zip_bytes(&b.bytes))
            .any(|b| {
                hcp_file::read_audio_asset_bytes(&b.bytes, None)
                    .ok()
                    .flatten()
                    .is_some()
            });

        Ok(NativeOpenMetaResult {
            project_meta,
            project_view_json,
            draft_meta,
            draft_view_json,
            max_oplog_rev,
            oplog_blob_rev,
            has_audio,
            has_legacy_abccan,
        })
    })
    .await
    .map_err(|e| format!("task join error: {e}"))?
}

/// R3 zero-byte native state import: reads stored `.hcpcan` archive at `key`, inflates
/// `document.hcpd`, imports into `NativeCanvasController`, and returns dimensions + `docEpoch`.
#[tauri::command]
pub async fn hcp_native_canvas_import_stored(
    canvas: State<'_, Arc<NativeCanvasController>>,
    adapter: State<'_, MobileAdapterState>,
    key: String,
) -> Result<NativeImportStoredResult, String> {
    if key.trim().is_empty() {
        return Err("missing stored key".to_string());
    }
    let canvas = canvas.inner().clone();
    let host = adapter.host.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let Some(stored) = host.store.read_blob(&key).map_err(|e| e.to_string())? else {
            return Err(format!("stored archive not found: {key}"));
        };
        let hcpd = hcp_file::read_document_bytes(&stored.bytes)?;
        let ok = canvas.import_state_bytes(&hcpd);
        let (width, height) = canvas.doc_size();
        Ok(NativeImportStoredResult {
            ok,
            width,
            height,
            doc_epoch: canvas.doc_epoch(),
        })
    })
    .await
    .map_err(|e| format!("task join error: {e}"))?
}

/// R3 binary audio reader: reads embedded `audio/*` bytes directly from a stored `.hcpcan` key.
#[tauri::command]
pub async fn hcp_native_canvas_read_stored_audio(
    adapter: State<'_, MobileAdapterState>,
    key: String,
    asset_path: Option<String>,
) -> Result<tauri::ipc::Response, String> {
    let host = adapter.host.clone();
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        let Some(stored) = host.store.read_blob(&key).map_err(|e| e.to_string())? else {
            return Ok(Vec::new());
        };
        let path_opt = asset_path.as_deref().filter(|s| !s.is_empty());
        hcp_file::read_audio_asset_bytes(&stored.bytes, path_opt)
            .map(|opt| opt.map(|(_, bytes)| bytes).unwrap_or_default())
    })
    .await
    .map_err(|e| format!("task join error: {e}"))??;
    Ok(tauri::ipc::Response::new(bytes))
}
