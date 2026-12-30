// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

//! Web entry. On `wasm32` this forwards to the domain crates.
//! Host builds stay empty so `cargo test --workspace` does not need a browser.

#![cfg_attr(target_arch = "wasm32", allow(unused_imports))]

#[cfg(target_arch = "wasm32")]
mod bind {
    use wasm_bindgen::prelude::*;

    #[wasm_bindgen(inline_js = "export function hcp_plugin_shell(request) { const hook = globalThis.__hcpPluginShell; return hook ? hook(request) : '{\"ok\":false,\"error\":\"宿主未连接\"}'; }")]
    extern "C" {
        /// Shell hook installed by the plugin worker. Missing hook fails the request.
        fn hcp_plugin_shell(request: &str) -> String;
    }

    /// Applies one gallery command. `allow_cross` is the shell feature flag.
    #[wasm_bindgen]
    pub fn gallery_apply(index_json: &str, command_json: &str, allow_cross: bool) -> String {
        hcp_gallery::apply_json(index_json, command_json, allow_cross)
    }

    /// Runs one gallery query, including cover eligibility.
    #[wasm_bindgen]
    pub fn gallery_query(index_json: &str, query_json: &str, allow_cross: bool) -> String {
        hcp_gallery::query_json(index_json, query_json, allow_cross)
    }

    /// Parses `library.json` text into a canonical index, using the caller's clock.
    #[wasm_bindgen]
    pub fn gallery_load(raw: &str, now: &str) -> String {
        hcp_gallery::load_index_json(raw, now)
    }

    /// Encodes a v0 package envelope.
    #[wasm_bindgen]
    pub fn file_encode_v0(request_json: &str) -> String {
        hcp_file::encode_v0_json(request_json)
    }

    /// Decodes a v0 file table envelope.
    #[wasm_bindgen]
    pub fn file_decode_v0(request_json: &str) -> String {
        hcp_file::decode_v0_json(request_json)
    }

    /// Encodes a v1 package envelope. Document bytes stay opaque.
    #[wasm_bindgen]
    pub fn file_encode_v1(request_json: &str) -> String {
        hcp_file::encode_v1_json(request_json)
    }

    /// Decodes a v1 file table envelope.
    #[wasm_bindgen]
    pub fn file_decode_v1(request_json: &str) -> String {
        hcp_file::decode_v1_json(request_json)
    }

    /// Encodes an `.abcbru` package envelope.
    #[wasm_bindgen]
    pub fn file_encode_abcbru(request_json: &str) -> String {
        hcp_file::encode_abcbru_json(request_json)
    }

    /// Decodes `.abcbru` file text.
    #[wasm_bindgen]
    pub fn file_decode_abcbru(text: &str) -> String {
        hcp_file::decode_abcbru_json(text)
    }

    /// Creates, appends, steps, or reads an `.hcpcan` zip.
    #[wasm_bindgen]
    pub fn file_hcpcan(request_json: &str) -> String {
        hcp_file::hcpcan_json(request_json)
    }

    /// Creates a draft `.hcpcan` zip directly from raw `HCPD` bytes (no base64/JSON).
    #[wasm_bindgen]
    pub fn file_hcpcan_create_draft(
        document_id: &str,
        width: u32,
        height: u32,
        background: &str,
        saved_at: &str,
        head: i64,
        document: &[u8],
    ) -> Vec<u8> {
        let head_u64 = if head > 0 { head as u64 } else { 0 };
        hcp_file::create_draft_zip_bytes(
            document_id,
            width,
            height,
            background,
            saved_at,
            head_u64,
            document,
        )
        .unwrap_or_default()
    }

    /// Binary project save: updates `manifest.json` + replaces `document.hcpd` (and optional `ops.jsonl`) without base64.
    /// Pass `head < 0` to keep the existing manifest head; pass empty `ops_bytes` to preserve existing `ops.jsonl`.
    /// Read [`file_hcpcan_last_sha256`] for the hash.
    #[wasm_bindgen]
    #[allow(clippy::too_many_arguments)]
    pub fn file_hcpcan_put_document_bytes(
        existing_zip: &[u8],
        document_id: &str,
        width: u32,
        height: u32,
        background: &str,
        saved_at: &str,
        head: i64,
        ops_bytes: &[u8],
        document: &[u8],
    ) -> Vec<u8> {
        let head_override = if head >= 0 { Some(head as u64) } else { None };
        let ops_override = if ops_bytes.is_empty() {
            None
        } else {
            Some(ops_bytes)
        };
        match hcp_file::put_document_bytes(
            existing_zip,
            document_id,
            width,
            height,
            background,
            saved_at,
            head_override,
            ops_override,
            document,
        ) {
            Ok((zip, sha256)) => {
                if let Ok(mut slot) = HCPCAN_SHA256.lock() {
                    *slot = sha256;
                }
                zip
            }
            Err(_) => {
                if let Ok(mut slot) = HCPCAN_SHA256.lock() {
                    slot.clear();
                }
                Vec::new()
            }
        }
    }

    /// SHA-256 hex digest of `document.hcpd` from the last [`file_hcpcan_put_document_bytes`].
    #[wasm_bindgen]
    pub fn file_hcpcan_last_sha256() -> String {
        HCPCAN_SHA256.lock().map(|slot| slot.clone()).unwrap_or_default()
    }

    /// Inflates ONLY `document.hcpd` from a `.hcpcan` archive.
    #[wasm_bindgen]
    pub fn file_hcpcan_read_document_bytes(zip: &[u8]) -> Vec<u8> {
        hcp_file::read_document_bytes(zip).unwrap_or_default()
    }

    /// Inflates ONLY `ops.jsonl` from a `.hcpcan` archive.
    #[wasm_bindgen]
    pub fn file_hcpcan_read_ops_bytes(zip: &[u8]) -> Vec<u8> {
        hcp_file::read_ops_bytes(zip).unwrap_or_default()
    }

    /// Inflates ONLY `manifest.json` from a `.hcpcan` archive.
    #[wasm_bindgen]
    pub fn file_hcpcan_read_manifest(zip: &[u8]) -> String {
        hcp_file::read_manifest_json(zip).unwrap_or_default()
    }

    /// Writes or replaces the single optional `audio/*` member in a `.hcpcan` archive.
    #[wasm_bindgen]
    pub fn file_hcpcan_put_audio_asset_bytes(existing_zip: &[u8], asset_path: &str, bytes: &[u8]) -> Vec<u8> {
        hcp_file::put_audio_asset_bytes(existing_zip, asset_path, bytes).unwrap_or_default()
    }

    /// Removes all `audio/*` members from a `.hcpcan` archive.
    #[wasm_bindgen]
    pub fn file_hcpcan_remove_audio_asset_bytes(existing_zip: &[u8]) -> Vec<u8> {
        hcp_file::remove_audio_asset_bytes(existing_zip).unwrap_or_default()
    }

    /// Reads an `audio/*` member from a `.hcpcan` archive (empty `asset_path` reads the first entry).
    #[wasm_bindgen]
    pub fn file_hcpcan_read_audio_asset_bytes(zip: &[u8], asset_path: &str) -> Vec<u8> {
        let target = if asset_path.is_empty() { None } else { Some(asset_path) };
        hcp_file::read_audio_asset_bytes(zip, target)
            .ok()
            .flatten()
            .map(|(_, bytes)| bytes)
            .unwrap_or_default()
    }

    /// Encodes or decodes a PSD subset for import/export (not default save).
    #[wasm_bindgen]
    pub fn file_psd(request_json: &str) -> String {
        hcp_file::psd_json(request_json)
    }

    /// Decodes a PSD into an HCPD blob so each layer stays separate.
    /// An empty return means failure; [`file_psd_last_error`] has the reason.
    /// Errors stay in a string instead of `Result`, so the glue has no externref
    /// import that the bundler would drop and fail wasm startup.
    #[wasm_bindgen]
    pub fn file_psd_to_hcpd(bytes: &[u8]) -> Vec<u8> {
        match hcp_file::psd_to_hcpd(bytes) {
            Ok(bytes) => {
                if let Ok(mut slot) = PSD_ERROR.lock() {
                    slot.clear();
                }
                bytes
            }
            Err(err) => {
                if let Ok(mut slot) = PSD_ERROR.lock() {
                    *slot = err;
                }
                Vec::new()
            }
        }
    }

    /// Reason for the last failed [`file_psd_to_hcpd`], or empty after a success.
    #[wasm_bindgen]
    pub fn file_psd_last_error() -> String {
        PSD_ERROR.lock().map(|slot| slot.clone()).unwrap_or_default()
    }

    /// Writes the open document as a PSD. Empty when no document is open.
    #[wasm_bindgen]
    pub fn core_export_psd() -> Vec<u8> {
        let Ok(guard) = CORE.lock() else {
            return Vec::new();
        };
        let Some(session) = guard.as_ref() else {
            return Vec::new();
        };
        hcp_file::hcpd_to_psd(&session.export_draft()).unwrap_or_default()
    }

    use hcp_brush::{FeelConfig, Phase, Sample, Session};
    use std::sync::Mutex;

    static CORE: Mutex<Option<Session>> = Mutex::new(None);
    static PSD_ERROR: Mutex<String> = Mutex::new(String::new());
    static HCPCAN_SHA256: Mutex<String> = Mutex::new(String::new());

    fn phase_of(phase: u32) -> Option<Phase> {
        match phase {
            0 => Some(Phase::Begin),
            1 => Some(Phase::Move),
            2 => Some(Phase::End),
            3 => Some(Phase::Cancel),
            _ => None,
        }
    }

    /// Opens the single document the page paints into.
    #[wasm_bindgen]
    pub fn core_open(width: u32, height: u32, red: u8, green: u8, blue: u8) -> bool {
        store_session(Session::open(width, height, [red, green, blue]))
    }

    /// Opens a new painting: transparent paper, white fill, empty layer selected.
    #[wasm_bindgen]
    pub fn core_open_painting(width: u32, height: u32, red: u8, green: u8, blue: u8) -> bool {
        store_session(Session::open_painting(width, height, [red, green, blue]))
    }

    /// Opens a new animation document.
    #[wasm_bindgen]
    pub fn core_open_animation(width: u32, height: u32, red: u8, green: u8, blue: u8) -> bool {
        store_session(Session::open_animation(width, height, [red, green, blue]))
    }

    /// Paper alpha of the open session. `0` when the canvas substrate is transparent.
    #[wasm_bindgen]
    pub fn core_paper_alpha() -> u8 {
        let Ok(guard) = CORE.lock() else {
            return 255;
        };
        guard.as_ref().map(|session| session.paper()[3]).unwrap_or(255)
    }

    /// Replaces the process session. `false` when the session could not be stored.
    fn store_session(session: Result<Session, &'static str>) -> bool {
        match session {
            Ok(session) => {
                if let Ok(mut guard) = CORE.lock() {
                    *guard = Some(session);
                    return true;
                }
                false
            }
            Err(_) => false,
        }
    }

    /// Loads a built-in `.myb` by id (`classic/pen`, `classic/tilt`, …).
    /// Eraser ids only change hardness. Unknown ids leave the current brush.
    #[wasm_bindgen]
    pub fn core_set_brush(preset_id: &str) -> bool {
        let Ok(mut guard) = CORE.lock() else {
            return false;
        };
        let Some(session) = guard.as_mut() else {
            return false;
        };
        session.set_brush(preset_id)
    }

    /// Registers or replaces an 8-bit PNG grain texture by id (e.g. `"fine-paper"`
    /// or `"preset:classic/pen"`).
    #[wasm_bindgen]
    pub fn core_register_grain_png(grain_id: &str, png_bytes: &[u8]) -> bool {
        let Ok(mut guard) = CORE.lock() else {
            return false;
        };
        let Some(session) = guard.as_mut() else {
            return false;
        };
        session.register_grain_png(grain_id, png_bytes).is_ok()
    }

    /// Updates stroke feel knobs (all normalized 0..=1).
    #[wasm_bindgen]
    pub fn core_set_feel(
        pos_smoothing: f32,
        pressure_smoothing: f32,
        start_taper: f32,
        end_taper: f32,
    ) -> bool {
        let Ok(mut guard) = CORE.lock() else {
            return false;
        };
        let Some(session) = guard.as_mut() else {
            return false;
        };
        session.set_feel(FeelConfig {
            pos_smoothing,
            pressure_smoothing,
            start_taper,
            end_taper,
        });
        true
    }

    /// Sets the user's dry/wet ink medium offset (`-1.0` = dry flying-white, `0.0` = preset default, `+1.0` = wet rim).
    #[wasm_bindgen]
    pub fn core_set_ink_wetness(wetness: f32) -> bool {
        let Ok(mut guard) = CORE.lock() else {
            return false;
        };
        let Some(session) = guard.as_mut() else {
            return false;
        };
        session.set_ink_wetness(wetness);
        true
    }

    /// Sets the shared fill and magic-wand tolerance (clamped to 1..=255).
    #[wasm_bindgen]
    pub fn core_set_tolerance(value: u8) -> bool {
        let Ok(mut guard) = CORE.lock() else {
            return false;
        };
        let Some(session) = guard.as_mut() else {
            return false;
        };
        session.set_tolerance(value);
        true
    }

    /// Sets whether fill and magic wand sample every visible layer (`true`) or the current layer (`false`).
    #[wasm_bindgen]
    pub fn core_set_sample_all_layers(all_layers: bool) -> bool {
        let Ok(mut guard) = CORE.lock() else {
            return false;
        };
        let Some(session) = guard.as_mut() else {
            return false;
        };
        session.set_sample_all_layers(all_layers);
        true
    }

    /// Recognizes the open freehand stroke and redraws it as a shape.
    /// Returns false when the samples are not a supported quick shape.
    /// `perfect` snaps ellipses, rectangles, and triangles to regular forms.
    #[wasm_bindgen]
    pub fn core_quick_shape_hold(snap_angle: bool, perfect: bool) -> bool {
        let Ok(mut guard) = CORE.lock() else {
            return false;
        };
        let Some(session) = guard.as_mut() else {
            return false;
        };
        session.quick_shape_hold(snap_angle, perfect)
    }

    /// Moves a locked quick shape. `x` and `y` are normalized document coordinates.
    /// `magnet_15` snaps rotation to the nearest 15 degrees.
    #[wasm_bindgen]
    pub fn core_quick_shape_drag(x: f32, y: f32, snap_angle: bool, magnet_15: bool) -> bool {
        let Ok(mut guard) = CORE.lock() else {
            return false;
        };
        let Some(session) = guard.as_mut() else {
            return false;
        };
        session.quick_shape_drag(x, y, snap_angle, magnet_15)
    }

    /// Snaps the locked shape to a circle, square, or equilateral triangle.
    #[wasm_bindgen]
    pub fn core_quick_shape_perfect() -> bool {
        let Ok(mut guard) = CORE.lock() else {
            return false;
        };
        let Some(session) = guard.as_mut() else {
            return false;
        };
        session.quick_shape_perfect()
    }

    /// JSON snapshot of the locked shape, or an empty string when none is locked.
    #[wasm_bindgen]
    pub fn core_quick_shape_snapshot() -> String {
        let Ok(guard) = CORE.lock() else {
            return String::new();
        };
        let Some(session) = guard.as_ref() else {
            return String::new();
        };
        session.quick_shape_snapshot().unwrap_or_default()
    }

    /// Applies a JSON edit command to the locked shape and redraws it.
    #[wasm_bindgen]
    pub fn core_quick_shape_apply(command: &str) -> bool {
        let Ok(mut guard) = CORE.lock() else {
            return false;
        };
        let Some(session) = guard.as_mut() else {
            return false;
        };
        session.quick_shape_apply(command)
    }

    /// Drops a locked quick shape and cancels the open stroke.
    #[wasm_bindgen]
    pub fn core_quick_shape_cancel() -> bool {
        let Ok(mut guard) = CORE.lock() else {
            return false;
        };
        let Some(session) = guard.as_mut() else {
            return false;
        };
        session.quick_shape_cancel()
    }

    /// Paints a willow library thumbnail. Does not read or change the open document.
    ///
    /// `path_xy` is interleaved `x, y` samples. The returned buffer is straight
    /// RGBA, or empty when the preset is not a willow region.
    #[wasm_bindgen]
    pub fn core_willow_preview(
        preset_id: &str,
        width: u32,
        height: u32,
        path_xy: &[f32],
        red: u8,
        green: u8,
        blue: u8,
        alpha: u8,
    ) -> Vec<u8> {
        if path_xy.len() < 4 || path_xy.len() % 2 != 0 {
            return Vec::new();
        }
        let mut path = Vec::with_capacity(path_xy.len() / 2);
        for pair in path_xy.chunks_exact(2) {
            path.push((pair[0], pair[1]));
        }
        hcp_brush::paint_willow_preview(preset_id, width, height, &path, [red, green, blue, alpha])
            .unwrap_or_default()
    }

    /// Feeds one pointer sample. `phase` is 0 begin, 1 move, 2 end, 3 cancel.
    /// `dtime` is seconds; `xtilt` / `ytilt` use libmypaint's -1..1 range.
    /// `red2..alpha2` is the gradient end color (ignored by other tools).
    #[wasm_bindgen]
    pub fn core_stroke(
        phase: u32,
        x: f32,
        y: f32,
        pressure: f32,
        diameter: f32,
        red: u8,
        green: u8,
        blue: u8,
        alpha: u8,
        red2: u8,
        green2: u8,
        blue2: u8,
        alpha2: u8,
        erase: bool,
        tool: u32,
        filled: bool,
        dtime: f64,
        xtilt: f32,
        ytilt: f32,
    ) -> bool {
        let Some(phase) = phase_of(phase) else {
            return false;
        };
        let Ok(mut guard) = CORE.lock() else {
            return false;
        };
        let Some(session) = guard.as_mut() else {
            return false;
        };
        session.stroke(Sample {
            phase,
            x,
            y,
            pressure,
            diameter,
            color: [red, green, blue, alpha],
            color2: [red2, green2, blue2, alpha2],
            erase,
            tool: hcp_brush::Tool::from_code(tool, erase),
            filled,
            dtime,
            xtilt,
            ytilt,
        })
    }

    /// Feeds many samples in one wasm call. Layout per sample in `coords` is
    /// `[x, y, pressure, diameter, dtime, xtilt, ytilt]` (7 f32s). `colors` is
    /// RGBA bytes per sample; `phases` / `tools` / `flags` are parallel u8 lanes
    /// (`flags` bit0 = erase, bit1 = filled).
    #[wasm_bindgen]
    pub fn core_stroke_batch(
        phases: &[u8],
        coords: &[f32],
        colors: &[u8],
        tools: &[u8],
        flags: &[u8],
    ) -> bool {
        let n = phases.len();
        if coords.len() < n * 7 || colors.len() < n * 4 || tools.len() < n || flags.len() < n {
            return false;
        }
        let Ok(mut guard) = CORE.lock() else {
            return false;
        };
        let Some(session) = guard.as_mut() else {
            return false;
        };
        let mut samples = Vec::with_capacity(n);
        for i in 0..n {
            let Some(phase) = phase_of(u32::from(phases[i])) else {
                return false;
            };
            let base = i * 7;
            let erase = flags[i] & 1 != 0;
            // Batch layout carries one RGBA; color2 mirrors color until the
            // web flush path grows an 8-byte lane (gradients still use core_stroke).
            let color = [
                colors[i * 4],
                colors[i * 4 + 1],
                colors[i * 4 + 2],
                colors[i * 4 + 3],
            ];
            samples.push(Sample {
                phase,
                x: coords[base],
                y: coords[base + 1],
                pressure: coords[base + 2],
                diameter: coords[base + 3],
                color,
                color2: color,
                erase,
                tool: hcp_brush::Tool::from_code(u32::from(tools[i]), erase),
                filled: flags[i] & 2 != 0,
                dtime: f64::from(coords[base + 4]),
                xtilt: coords[base + 5],
                ytilt: coords[base + 6],
            });
        }
        session.stroke_many(&samples)
    }

    /// Last brush dirty rectangle as `[x, y, width, height]`, or empty when none.
    /// Flushes deferred brush tiles into the layer first.
    #[wasm_bindgen]
    pub fn core_last_dirty() -> Vec<u32> {
        let Ok(mut guard) = CORE.lock() else {
            return Vec::new();
        };
        let Some(session) = guard.as_mut() else {
            return Vec::new();
        };
        match session.take_dirty_rect() {
            Some(rect) => vec![rect.x, rect.y, rect.width, rect.height],
            None => Vec::new(),
        }
    }

    /// Every rectangle dirtied since the previous call, flattened as
    /// `[x, y, w, h, x, y, w, h, …]`. Flushes deferred brush tiles first.
    ///
    /// The host presents each rectangle instead of a whole frame, so a thick
    /// stroke costs its bands rather than the document area.
    #[wasm_bindgen]
    pub fn core_dirty_rects() -> Vec<u32> {
        let Ok(mut guard) = CORE.lock() else {
            return Vec::new();
        };
        let Some(session) = guard.as_mut() else {
            return Vec::new();
        };
        let mut out = Vec::new();
        for rect in session.take_dirty_rects() {
            if rect.is_empty() {
                continue;
            }
            out.extend_from_slice(&[rect.x, rect.y, rect.width, rect.height]);
        }
        out
    }

    /// Hex color from the last eyedropper sample, or an empty string.
    #[wasm_bindgen]
    pub fn core_picked() -> String {
        let Ok(guard) = CORE.lock() else {
            return String::new();
        };
        let Some(session) = guard.as_ref() else {
            return String::new();
        };
        match session.picked_color() {
            Some([red, green, blue, _]) => format!("#{red:02x}{green:02x}{blue:02x}"),
            None => String::new(),
        }
    }

    /// Name of the edit the next undo would reverse. Empty when the stack is clear.
    #[wasm_bindgen]
    pub fn core_undo_label() -> String {
        CORE.lock()
            .ok()
            .and_then(|guard| guard.as_ref().and_then(|session| session.undo_label().map(str::to_string)))
            .unwrap_or_default()
    }

    /// JSON `{ rev, nextRev, undoDepth, totalUndoDepth, redoDepth, undoLabel, pendingSpillSteps, spilledChunks, needsSpillLoad }` of the document history cursor.
    #[wasm_bindgen]
    pub fn core_history_state() -> String {
        CORE.lock()
            .ok()
            .and_then(|guard| guard.as_ref().map(|session| session.history_state_json()))
            .unwrap_or_else(|| {
                "{\"rev\":0,\"nextRev\":1,\"undoDepth\":0,\"totalUndoDepth\":0,\"redoDepth\":0,\"undoLabel\":\"\",\"pendingSpillSteps\":0,\"spilledChunks\":0,\"needsSpillLoad\":null}"
                    .to_string()
            })
    }

    /// Encodes up to `max_steps` oldest pending-spill steps as a packed `HCPU` v1 buffer:
    /// `[chunk_id:u32_le][step_count:u32_le][first_rev:u64_le][last_rev:u64_le][hcpu_bytes...]`.
    /// Empty when nothing is waiting to spill.
    #[wasm_bindgen]
    pub fn core_peek_spill_chunk(max_steps: u32) -> Vec<u8> {
        let Ok(guard) = CORE.lock() else {
            return Vec::new();
        };
        let Some(session) = guard.as_ref() else {
            return Vec::new();
        };
        let Some((meta, bytes)) = session.peek_spill_chunk(max_steps as usize) else {
            return Vec::new();
        };
        let mut out = Vec::with_capacity(24 + bytes.len());
        out.extend_from_slice(&meta.chunk_id.to_le_bytes());
        out.extend_from_slice(&meta.step_count.to_le_bytes());
        out.extend_from_slice(&meta.first_rev.to_le_bytes());
        out.extend_from_slice(&meta.last_rev.to_le_bytes());
        out.extend_from_slice(&bytes);
        out
    }

    /// Confirms that a cold undo chunk has been durably written, draining it from RAM.
    #[wasm_bindgen]
    pub fn core_confirm_spill_chunk(
        chunk_id: u32,
        step_count: u32,
        first_rev: f64,
        last_rev: f64,
    ) -> bool {
        if !first_rev.is_finite() || !last_rev.is_finite() || first_rev < 0.0 || last_rev < 0.0 {
            return false;
        }
        let Ok(mut guard) = CORE.lock() else {
            return false;
        };
        let Some(session) = guard.as_mut() else {
            return false;
        };
        session.confirm_spill_chunk(hcp_document::SpillChunkMeta {
            chunk_id,
            step_count,
            first_rev: first_rev.trunc() as u64,
            last_rev: last_rev.trunc() as u64,
        })
    }

    /// Restores a durably stored `HCPU` v1 cold chunk back to the bottom of the hot undo stack.
    #[wasm_bindgen]
    pub fn core_restore_spill_chunk(chunk_id: u32, bytes: &[u8]) -> bool {
        let Ok(mut guard) = CORE.lock() else {
            return false;
        };
        let Some(session) = guard.as_mut() else {
            return false;
        };
        session.restore_spill_chunk(chunk_id, bytes).is_ok()
    }

    /// Ensures future forward edits allocate revisions strictly at or above `min_next`.
    #[wasm_bindgen]
    pub fn core_bump_next_rev(min_next: f64) -> bool {
        if !min_next.is_finite() || min_next < 0.0 {
            return false;
        }
        let Ok(mut guard) = CORE.lock() else {
            return false;
        };
        let Some(session) = guard.as_mut() else {
            return false;
        };
        session.bump_next_rev(min_next.trunc() as u64);
        true
    }

    /// Undoes the last stroke or layer edit.
    #[wasm_bindgen]
    pub fn core_undo() -> bool {
        CORE.lock().ok().and_then(|mut guard| guard.as_mut().map(|session| session.undo())).unwrap_or(false)
    }

    /// Redoes the last undone step.
    #[wasm_bindgen]
    pub fn core_redo() -> bool {
        CORE.lock().ok().and_then(|mut guard| guard.as_mut().map(|session| session.redo())).unwrap_or(false)
    }

    /// Returns the source-over RGBA frame.
    #[wasm_bindgen]
    pub fn core_frame() -> Vec<u8> {
        CORE.lock().ok().and_then(|guard| guard.as_ref().map(|session| session.frame())).unwrap_or_default()
    }

    /// Current-frame composite without onion skin, for PNG and JPG export.
    #[wasm_bindgen]
    pub fn core_export_composite() -> Vec<u8> {
        CORE.lock()
            .ok()
            .and_then(|guard| guard.as_ref().map(|session| session.export_composite()))
            .unwrap_or_default()
    }

    /// One animation frame without onion skin. Empty when the frame is out of range.
    #[wasm_bindgen]
    pub fn core_export_frame_at(frame: u32) -> Vec<u8> {
        CORE.lock()
            .ok()
            .and_then(|guard| guard.as_ref().map(|session| session.export_frame_at(frame)))
            .unwrap_or_default()
    }

    /// One animation frame composited onto a transparent canvas (bottom static background skipped).
    #[wasm_bindgen]
    pub fn core_export_frame_at_transparent(frame: u32) -> Vec<u8> {
        CORE.lock()
            .ok()
            .and_then(|guard| guard.as_ref().map(|session| session.export_frame_at_transparent(frame)))
            .unwrap_or_default()
    }
    /// Returns one source-over rectangle as straight RGBA, clipped to the document.
    #[wasm_bindgen]
    pub fn core_frame_rect(x: u32, y: u32, width: u32, height: u32) -> Vec<u8> {
        CORE.lock()
            .ok()
            .and_then(|guard| guard.as_ref().map(|session| session.frame_rect(x, y, width, height)))
            .unwrap_or_default()
    }

    /// Replaces the picture with a flattened RGBA buffer of `width * height * 4` bytes.
    #[wasm_bindgen]
    pub fn core_load_rgba(bytes: &[u8]) -> bool {
        let Ok(mut guard) = CORE.lock() else {
            return false;
        };
        let Some(session) = guard.as_mut() else {
            return false;
        };
        session.load_rgba(bytes)
    }

    /// Copies a straight-RGBA rectangle into the open layer.
    #[wasm_bindgen]
    pub fn core_blit(x: u32, y: u32, width: u32, height: u32, rgba: &[u8]) -> bool {
        let Ok(mut guard) = CORE.lock() else {
            return false;
        };
        let Some(session) = guard.as_mut() else {
            return false;
        };
        session.blit_rgba(x, y, width, height, rgba)
    }

    /// Copies the open layer's straight RGBA. Empty when no stroke is open.
    #[wasm_bindgen]
    pub fn core_open_layer() -> Vec<u8> {
        let Ok(mut guard) = CORE.lock() else {
            return Vec::new();
        };
        let Some(session) = guard.as_mut() else {
            return Vec::new();
        };
        session.copy_open_layer().unwrap_or_default()
    }

    /// Runs one view command. Both arguments are JSON; the result is the new view.
    #[wasm_bindgen]
    pub fn view_command(state_json: &str, command_json: &str) -> String {
        hcp_brush::view_command(state_json, command_json)
    }

    /// Runs one layer command and returns JSON `{ ok, active, layers }`.
    #[wasm_bindgen]
    pub fn core_layer(command_json: &str) -> String {
        let Ok(mut guard) = CORE.lock() else {
            return "{\"ok\":false,\"error\":\"bad_command\"}".to_string();
        };
        let Some(session) = guard.as_mut() else {
            return "{\"ok\":false,\"error\":\"bad_command\"}".to_string();
        };
        session.layer(command_json)
    }

    /// Runs one animation command and returns the timeline JSON.
    #[wasm_bindgen]
    pub fn core_animation(command_json: &str) -> String {
        let Ok(mut guard) = CORE.lock() else {
            return "{\"ok\":false,\"error\":\"bad_command\"}".to_string();
        };
        let Some(session) = guard.as_mut() else {
            return "{\"ok\":false,\"error\":\"bad_command\"}".to_string();
        };
        session.animation(command_json)
    }

    /// Thumbnail of one layer on one animation frame. Other layers are left out.
    #[wasm_bindgen]
    pub fn core_cel_thumb_at(id: &str, frame: u32, max_size: u32) -> Vec<u8> {
        let Ok(guard) = CORE.lock() else {
            return Vec::new();
        };
        let Some(session) = guard.as_ref() else {
            return Vec::new();
        };
        let Some((w, h, rgba)) = session.cel_thumb_at(id, frame, max_size) else {
            return Vec::new();
        };
        let mut out = Vec::with_capacity(8 + rgba.len());
        out.extend_from_slice(&w.to_le_bytes());
        out.extend_from_slice(&h.to_le_bytes());
        out.extend_from_slice(&rgba);
        out
    }

    /// Thumbnail of one animation frame, without onion skin.
    #[wasm_bindgen]
    pub fn core_frame_thumb_at(frame: u32, max_size: u32) -> Vec<u8> {
        let Ok(guard) = CORE.lock() else {
            return Vec::new();
        };
        let Some(session) = guard.as_ref() else {
            return Vec::new();
        };
        let Some((w, h, rgba)) = session.frame_thumb_at(frame, max_size) else {
            return Vec::new();
        };
        let mut out = Vec::with_capacity(8 + rgba.len());
        out.extend_from_slice(&w.to_le_bytes());
        out.extend_from_slice(&h.to_le_bytes());
        out.extend_from_slice(&rgba);
        out
    }

    /// Exports layers and selection with empty undo stacks, for autosave.
    #[wasm_bindgen]
    pub fn core_document_export_draft() -> Vec<u8> {
        CORE.lock()
            .ok()
            .and_then(|guard| guard.as_ref().map(|session| session.export_draft()))
            .unwrap_or_default()
    }

    /// Exports layers plus capped undo/redo as an `HCPD` binary blob.
    #[wasm_bindgen]
    pub fn core_document_export() -> Vec<u8> {
        let Ok(guard) = CORE.lock() else {
            return Vec::new();
        };
        let Some(session) = guard.as_ref() else {
            return Vec::new();
        };
        session.export_state()
    }

    /// Restores an `HCPD` blob from [`core_document_export`]. Returns false on failure.
    #[wasm_bindgen]
    pub fn core_document_import(bytes: &[u8]) -> bool {
        let Ok(mut guard) = CORE.lock() else {
            return false;
        };
        let Some(session) = guard.as_mut() else {
            return false;
        };
        session.import_state(bytes)
    }

    /// Straight RGBA of one paint layer. Empty when missing or a group.
    #[wasm_bindgen]
    pub fn core_layer_rgba(id: &str) -> Vec<u8> {
        let Ok(guard) = CORE.lock() else {
            return Vec::new();
        };
        let Some(session) = guard.as_ref() else {
            return Vec::new();
        };
        session.layer_rgba(id).unwrap_or_default()
    }

    /// Downsampled straight RGBA thumbnail of one paint layer:
    /// `[width_u32_le, height_u32_le, rgba...]`. Empty when missing or a group.
    #[wasm_bindgen]
    pub fn core_layer_thumb(id: &str, max_size: u32) -> Vec<u8> {
        let Ok(guard) = CORE.lock() else {
            return Vec::new();
        };
        let Some(session) = guard.as_ref() else {
            return Vec::new();
        };
        let Some((w, h, rgba)) = session.layer_thumb_rgba(id, max_size) else {
            return Vec::new();
        };
        let mut out = Vec::with_capacity(8 + rgba.len());
        out.extend_from_slice(&w.to_le_bytes());
        out.extend_from_slice(&h.to_le_bytes());
        out.extend_from_slice(&rgba);
        out
    }

    /// Downsampled composited RGBA thumbnail of the whole document:
    /// `[width_u32_le, height_u32_le, rgba...]`. Empty when no session is open.
    #[wasm_bindgen]
    pub fn core_frame_thumb(max_size: u32) -> Vec<u8> {
        let Ok(guard) = CORE.lock() else {
            return Vec::new();
        };
        let Some(session) = guard.as_ref() else {
            return Vec::new();
        };
        let Some((w, h, rgba)) = session.frame_thumb_rgba(max_size) else {
            return Vec::new();
        };
        let mut out = Vec::with_capacity(8 + rgba.len());
        out.extend_from_slice(&w.to_le_bytes());
        out.extend_from_slice(&h.to_le_bytes());
        out.extend_from_slice(&rgba);
        out
    }

    /// Paper color as `#rrggbb`. Empty when no session is open.
    #[wasm_bindgen]
    pub fn core_paper_hex() -> String {
        let Ok(guard) = CORE.lock() else {
            return String::new();
        };
        let Some(session) = guard.as_ref() else {
            return String::new();
        };
        let [r, g, b, _] = session.paper();
        format!("#{r:02x}{g:02x}{b:02x}")
    }

    /// JSON `{ active, x, y, width, height }` for the document selection.
    /// The mask is the truth; display outlines come from `core_selection_outline`.
    #[wasm_bindgen]
    pub fn core_selection_info() -> String {
        let Ok(guard) = CORE.lock() else {
            return "{\"active\":false}".to_string();
        };
        let Some(session) = guard.as_ref() else {
            return "{\"active\":false}".to_string();
        };
        if !session.has_selection() {
            return "{\"active\":false}".to_string();
        }
        match session.selection_bounds() {
            Some((x, y, width, height)) => {
                format!("{{\"active\":true,\"x\":{x},\"y\":{y},\"width\":{width},\"height\":{height}}}")
            }
            None => "{\"active\":false}".to_string(),
        }
    }

    /// JSON `{ "loops": [[x, y, ...], ...] }` of the selection boundary in document pixels.
    /// Empty loops mean the mask is empty or too complex to outline safely.
    #[wasm_bindgen]
    pub fn core_selection_outline() -> String {
        let Ok(guard) = CORE.lock() else {
            return "{\"loops\":[]}".to_string();
        };
        let Some(session) = guard.as_ref() else {
            return "{\"loops\":[]}".to_string();
        };
        session.selection_outline_json()
    }

    /// Sets how the next selection gesture combines with the current selection.
    /// Codes: 0 replace, 1 add, 2 subtract, 3 intersect.
    #[wasm_bindgen]
    pub fn core_set_selection_mode(mode: u32) -> bool {
        let Ok(mut guard) = CORE.lock() else {
            return false;
        };
        let Some(session) = guard.as_mut() else {
            return false;
        };
        session.set_selection_mode(hcp_brush::SelectionMode::from_code(mode));
        true
    }

    /// Selects the whole canvas.
    #[wasm_bindgen]
    pub fn core_selection_all() -> bool {
        let Ok(mut guard) = CORE.lock() else {
            return false;
        };
        let Some(session) = guard.as_mut() else {
            return false;
        };
        session.select_all()
    }

    /// Selects a view-aligned rectangle. `points` is `x,y` document pixels, four corners in order.
    #[wasm_bindgen]
    pub fn core_selection_polygon(points: &str) -> bool {
        let mut nums = [0.0f32; 8];
        let mut count = 0usize;
        for part in points.split(',') {
            if count >= 8 {
                break;
            }
            let Ok(value) = part.trim().parse::<f32>() else {
                return false;
            };
            nums[count] = value;
            count += 1;
        }
        if count != 8 {
            return false;
        }
        let Ok(mut guard) = CORE.lock() else {
            return false;
        };
        let Some(session) = guard.as_mut() else {
            return false;
        };
        let quad = [
            (nums[0], nums[1]),
            (nums[2], nums[3]),
            (nums[4], nums[5]),
            (nums[6], nums[7]),
        ];
        session.select_view_rect(quad)
    }

    /// Full A8 selection mask, or empty when none.
    #[wasm_bindgen]
    pub fn core_selection_mask() -> Vec<u8> {
        let Ok(guard) = CORE.lock() else {
            return Vec::new();
        };
        let Some(session) = guard.as_ref() else {
            return Vec::new();
        };
        session.selection_mask()
    }

    /// Inverts the document selection.
    #[wasm_bindgen]
    pub fn core_selection_invert() -> bool {
        let Ok(mut guard) = CORE.lock() else {
            return false;
        };
        let Some(session) = guard.as_mut() else {
            return false;
        };
        session.invert_selection()
    }

    /// Checks a plugin package and returns the manifest JSON. Does not run plugin code.
    #[wasm_bindgen]
    pub fn plugin_inspect(bytes: &[u8]) -> String {
        hcp_plugin_host::inspect_json(bytes)
    }

    /// Activates one plugin package inside this wasm instance.
    #[wasm_bindgen]
    pub fn plugin_activate(bytes: &[u8], granted_json: &str) -> String {
        hcp_plugin_host::set_shell(Some(wasm_plugin_shell));
        hcp_plugin_host::activate_json(bytes, granted_json)
    }

    /// Stops one active plugin.
    #[wasm_bindgen]
    pub fn plugin_deactivate(id: &str) -> String {
        hcp_plugin_host::set_shell(Some(wasm_plugin_shell));
        hcp_plugin_host::deactivate_json(id)
    }

    /// Lists commands registered by one active plugin.
    #[wasm_bindgen]
    pub fn plugin_commands(id: &str) -> String {
        hcp_plugin_host::commands_json(id)
    }

    /// Lists left-rail buttons registered by one active plugin.
    #[wasm_bindgen]
    pub fn plugin_rails(id: &str) -> String {
        hcp_plugin_host::rails_json(id)
    }

    /// Runs one plugin command. Document and dialog requests go back to the shell.
    #[wasm_bindgen]
    pub fn plugin_run(plugin_id: &str, command_id: &str) -> String {
        hcp_plugin_host::set_shell(Some(wasm_plugin_shell));
        hcp_plugin_host::run_json(plugin_id, command_id)
    }

    /// True when the command's enabled callback allows it to run.
    #[wasm_bindgen]
    pub fn plugin_command_enabled(plugin_id: &str, command_id: &str) -> String {
        hcp_plugin_host::set_shell(Some(wasm_plugin_shell));
        hcp_plugin_host::enabled_json(plugin_id, command_id)
    }

    /// Lists tools registered by one active plugin.
    #[wasm_bindgen]
    pub fn plugin_tools(id: &str) -> String {
        hcp_plugin_host::tools_json(id)
    }

    /// Lists importers and exporters registered by one active plugin.
    #[wasm_bindgen]
    pub fn plugin_formats(id: &str) -> String {
        hcp_plugin_host::formats_json(id)
    }

    /// Delivers one pointer sample to a plugin tool.
    #[wasm_bindgen]
    pub fn plugin_pointer(plugin_id: &str, tool_id: &str, sample_json: &str) -> String {
        hcp_plugin_host::set_shell(Some(wasm_plugin_shell));
        hcp_plugin_host::pointer_json(plugin_id, tool_id, sample_json)
    }

    /// Scores one importer against a file header.
    #[wasm_bindgen]
    pub fn plugin_probe(plugin_id: &str, importer_id: &str, header_json: &str) -> String {
        hcp_plugin_host::set_shell(Some(wasm_plugin_shell));
        hcp_plugin_host::probe_json(plugin_id, importer_id, header_json)
    }

    /// Runs one importer. `data_json` is a JSON array of bytes.
    #[wasm_bindgen]
    pub fn plugin_import(plugin_id: &str, importer_id: &str, data_json: &str) -> String {
        hcp_plugin_host::set_shell(Some(wasm_plugin_shell));
        hcp_plugin_host::import_json(plugin_id, importer_id, data_json)
    }

    /// Runs one exporter and returns the written bytes.
    #[wasm_bindgen]
    pub fn plugin_export(plugin_id: &str, exporter_id: &str) -> String {
        hcp_plugin_host::set_shell(Some(wasm_plugin_shell));
        hcp_plugin_host::export_json(plugin_id, exporter_id)
    }

    /// Delivers one stroke-sample batch. The caller does not wait on the painting thread.
    #[wasm_bindgen]
    pub fn plugin_samples(plugin_id: &str, batch_json: &str) -> String {
        hcp_plugin_host::set_shell(Some(wasm_plugin_shell));
        hcp_plugin_host::samples_json(plugin_id, batch_json)
    }

    /// Lists panels registered by one active plugin.
    #[wasm_bindgen]
    pub fn plugin_panels(id: &str) -> String {
        hcp_plugin_host::panels_json(id)
    }

    /// Delivers one panel control event.
    #[wasm_bindgen]
    pub fn plugin_panel_event(plugin_id: &str, panel_id: &str, event_json: &str) -> String {
        hcp_plugin_host::set_shell(Some(wasm_plugin_shell));
        hcp_plugin_host::panel_event_json(plugin_id, panel_id, event_json)
    }

    /// Delivers one subscribed event. The reply says whether `command.before` cancelled.
    #[wasm_bindgen]
    pub fn plugin_event(plugin_id: &str, name: &str, payload_json: &str) -> String {
        hcp_plugin_host::set_shell(Some(wasm_plugin_shell));
        hcp_plugin_host::event_json(plugin_id, name, payload_json)
    }

    /// Runs one stored task item.
    #[wasm_bindgen]
    pub fn plugin_task_item(plugin_id: &str, index: u32) -> String {
        hcp_plugin_host::set_shell(Some(wasm_plugin_shell));
        hcp_plugin_host::task_item_json(plugin_id, index)
    }

    /// Returns brush packs contributed by one active plugin.
    #[wasm_bindgen]
    pub fn plugin_brushes(id: &str) -> String {
        hcp_plugin_host::brushes_json(id)
    }

    /// Forwards one shell request to the worker script that installed `__hcpPluginShell`.
    fn wasm_plugin_shell(request: &str) -> String {
        hcp_plugin_shell(request)
    }

    /// Runs one plugin document request against the painting session.
    #[wasm_bindgen]
    pub fn core_plugin_doc(command_json: &str) -> String {
        let Ok(mut guard) = CORE.lock() else {
            return "{\"ok\":false,\"error\":\"bad_command\"}".to_string();
        };
        let Some(session) = guard.as_mut() else {
            return "{\"ok\":false,\"error\":\"bad_command\"}".to_string();
        };
        session.plugin_doc(command_json)
    }

    /// Clears the document selection.
    #[wasm_bindgen]
    pub fn core_selection_clear() -> bool {
        let Ok(mut guard) = CORE.lock() else {
            return false;
        };
        let Some(session) = guard.as_mut() else {
            return false;
        };
        session.clear_selection()
    }

    /// Copies the active layer's selected pixels into the session clipboard.
    #[wasm_bindgen]
    pub fn core_selection_copy() -> bool {
        let Ok(mut guard) = CORE.lock() else {
            return false;
        };
        let Some(session) = guard.as_mut() else {
            return false;
        };
        session.copy_selection()
    }

    /// Copies the selection, then clears those pixels on the active layer.
    #[wasm_bindgen]
    pub fn core_selection_cut() -> bool {
        let Ok(mut guard) = CORE.lock() else {
            return false;
        };
        let Some(session) = guard.as_mut() else {
            return false;
        };
        session.cut_selection()
    }

    /// Pastes the session clipboard onto the active layer.
    #[wasm_bindgen]
    pub fn core_selection_paste() -> bool {
        let Ok(mut guard) = CORE.lock() else {
            return false;
        };
        let Some(session) = guard.as_mut() else {
            return false;
        };
        session.paste_selection()
    }

    /// True when a copied selection can be pasted onto the current canvas.
    #[wasm_bindgen]
    pub fn core_selection_clipboard() -> bool {
        let Ok(guard) = CORE.lock() else {
            return false;
        };
        let Some(session) = guard.as_ref() else {
            return false;
        };
        session.has_selection_clipboard()
    }

    /// Sets the local collab peer ID (`0` exits collab / offline mode).
    #[wasm_bindgen]
    pub fn core_collab_set_local_peer(peer_id: u32) -> bool {
        let Ok(mut guard) = CORE.lock() else {
            return false;
        };
        let Some(session) = guard.as_mut() else {
            return false;
        };
        session.collab_set_local_peer(peer_id);
        true
    }

    /// Assigns or clears (`0`) runtime collab ownership of `layer_id`.
    #[wasm_bindgen]
    pub fn core_collab_set_layer_owner(layer_id: &str, owner_peer_id: u32) -> bool {
        let Ok(mut guard) = CORE.lock() else {
            return false;
        };
        let Some(session) = guard.as_mut() else {
            return false;
        };
        session.collab_set_layer_owner(layer_id, owner_peer_id)
    }

    /// Returns the runtime collab owner of `layer_id` (`0` = unowned).
    #[wasm_bindgen]
    pub fn core_collab_layer_owner(layer_id: &str) -> u32 {
        let Ok(guard) = CORE.lock() else {
            return 0;
        };
        let Some(session) = guard.as_ref() else {
            return 0;
        };
        session.collab_layer_owner(layer_id)
    }

    /// Returns true when the local peer is allowed to edit the active layer.
    #[wasm_bindgen]
    pub fn core_collab_can_edit_active() -> bool {
        let Ok(guard) = CORE.lock() else {
            return true;
        };
        let Some(session) = guard.as_ref() else {
            return true;
        };
        session.collab_can_edit_active()
    }

    /// Extracts dirty 64×64 tiles on the active layer into a binary `TilePatch`.
    #[wasm_bindgen]
    pub fn core_collab_extract_active_patch(
        x: u32,
        y: u32,
        w: u32,
        h: u32,
        op_seq: f64,
    ) -> Vec<u8> {
        let Ok(guard) = CORE.lock() else {
            return Vec::new();
        };
        let Some(session) = guard.as_ref() else {
            return Vec::new();
        };
        let seq = if op_seq.is_finite() && op_seq >= 0.0 {
            op_seq as u64
        } else {
            0
        };
        session
            .collab_extract_active_patch((x, y, w, h), seq)
            .unwrap_or_default()
    }

    /// Applies a remote binary `TilePatch` without polluting local undo; returns `[x, y, w, h]`.
    #[wasm_bindgen]
    pub fn core_collab_apply_remote_patch(bytes: &[u8]) -> Vec<u32> {
        let Ok(mut guard) = CORE.lock() else {
            return Vec::new();
        };
        let Some(session) = guard.as_mut() else {
            return Vec::new();
        };
        match session.collab_apply_remote_patch(bytes) {
            Ok((x, y, w, h)) if w > 0 && h > 0 => vec![x, y, w, h],
            _ => Vec::new(),
        }
    }
}
