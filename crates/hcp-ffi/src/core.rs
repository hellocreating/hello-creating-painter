// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

//! C ABI for the still-image core. One session per process.
//!
//! The composite frame is the only bulk buffer. Stroke inputs are plain numbers
//! so a shell does not have to build JSON for every dab. Brush pixels come from
//! hokusai inside `Session::stroke`.

use std::sync::Mutex;

use hcp_brush::{FeelConfig, Phase, Sample, Session, Tool};

use super::{read_bytes, read_text, write_out, HCP_BAD_INPUT, HCP_OK, HCP_REJECTED};

static CORE: Mutex<Option<Session>> = Mutex::new(None);

fn with_session<T>(body: impl FnOnce(&mut Session) -> T) -> Option<T> {
    let mut guard = CORE.lock().ok()?;
    let session = guard.as_mut()?;
    Some(body(session))
}

/// Replaces the process session with a blank document. Paper alpha is opaque.
///
/// # Safety
/// No pointers. Width and height must be in 1..=8192 or this returns bad input.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_open(width: u32, height: u32, red: u8, green: u8, blue: u8) -> i32 {
    match Session::open(width, height, [red, green, blue]) {
        Ok(session) => {
            if let Ok(mut guard) = CORE.lock() {
                *guard = Some(session);
                HCP_OK
            } else {
                HCP_BAD_INPUT
            }
        }
        Err(_) => HCP_BAD_INPUT,
    }
}

/// Replaces the process session with a new animation document.
///
/// # Safety
/// No pointers. Width and height must be in 1..=8192 or this returns bad input.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_open_animation(width: u32, height: u32, red: u8, green: u8, blue: u8) -> i32 {
    match Session::open_animation(width, height, [red, green, blue]) {
        Ok(session) => {
            if let Ok(mut guard) = CORE.lock() {
                *guard = Some(session);
                HCP_OK
            } else {
                HCP_BAD_INPUT
            }
        }
        Err(_) => HCP_BAD_INPUT,
    }
}

/// Loads a built-in `.myb` by UTF-8 id. Unknown ids return bad input.
///
/// # Safety
/// `ptr` must be readable for `len` bytes when non-null. Requires `hcp_core_open`.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_set_brush(ptr: *const u8, len: usize) -> i32 {
    let Some(id) = read_text(ptr, len) else {
        return HCP_BAD_INPUT;
    };
    match with_session(|session| session.set_brush(&id)) {
        Some(true) => HCP_OK,
        Some(false) => HCP_BAD_INPUT,
        None => HCP_BAD_INPUT,
    }
}

/// Registers or replaces a seamless 8-bit PNG grain texture by UTF-8 `grain_id`.
///
/// # Safety
/// `id_ptr` and `png_ptr` must be readable for `id_len` / `png_len` bytes when non-null.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_register_grain_png(
    id_ptr: *const u8,
    id_len: usize,
    png_ptr: *const u8,
    png_len: usize,
) -> i32 {
    let Some(id) = read_text(id_ptr, id_len) else {
        return HCP_BAD_INPUT;
    };
    let Some(png) = read_bytes(png_ptr, png_len) else {
        return HCP_BAD_INPUT;
    };
    match with_session(|session| session.register_grain_png(&id, png).is_ok()) {
        Some(true) => HCP_OK,
        _ => HCP_BAD_INPUT,
    }
}

/// Applies session symmetry from a UTF-8 JSON object. Centre is normalized 0..1.
///
/// # Safety
/// Input span must be readable. Requires `hcp_core_open`.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_set_symmetry(ptr: *const u8, len: usize) -> i32 {
    let Some(json) = (unsafe { read_text(ptr, len) }) else {
        return HCP_BAD_INPUT;
    };
    let _ = json;
    HCP_REJECTED
}

/// Updates stroke feel settings (position smoothing, pressure smoothing, taper),
/// each clamped into 0.0..=1.0.
///
/// # Safety
/// No pointers. Requires `hcp_core_open`.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_set_feel(
    pos_smoothing: f32,
    pressure_smoothing: f32,
    start_taper: f32,
    end_taper: f32,
) -> i32 {
    match with_session(|session| {
        session.set_feel(FeelConfig {
            pos_smoothing,
            pressure_smoothing,
            start_taper,
            end_taper,
        });
    }) {
        Some(()) => HCP_OK,
        None => HCP_BAD_INPUT,
    }
}

/// Recognizes the open freehand stroke. `snap_angle` and `perfect` are 0 or 1.
/// Returns `HCP_OK` when the stroke became a shape, otherwise `HCP_REJECTED`.
///
/// # Safety
/// No pointers. Requires `hcp_core_open`.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_quick_shape_hold(snap_angle: i32, perfect: i32) -> i32 {
    match with_session(|session| session.quick_shape_hold(snap_angle != 0, perfect != 0)) {
        Some(true) => HCP_OK,
        Some(false) => HCP_REJECTED,
        None => HCP_BAD_INPUT,
    }
}

/// Moves a locked quick shape. `x` and `y` are normalized. Flags are 0 or 1.
///
/// # Safety
/// No pointers. Requires `hcp_core_open`.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_quick_shape_drag(
    x: f32,
    y: f32,
    snap_angle: i32,
    magnet_15: i32,
) -> i32 {
    match with_session(|session| {
        session.quick_shape_drag(x, y, snap_angle != 0, magnet_15 != 0)
    }) {
        Some(true) => HCP_OK,
        Some(false) => HCP_REJECTED,
        None => HCP_BAD_INPUT,
    }
}

/// Snaps the locked shape to its regular form.
///
/// # Safety
/// No pointers. Requires `hcp_core_open`.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_quick_shape_perfect() -> i32 {
    match with_session(|session| session.quick_shape_perfect()) {
        Some(true) => HCP_OK,
        Some(false) => HCP_REJECTED,
        None => HCP_BAD_INPUT,
    }
}

/// Writes the locked-shape JSON snapshot into `out`.
///
/// # Safety
/// `out` and `needed` follow `write_out`. Requires `hcp_core_open`.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_quick_shape_snapshot(
    out_ptr: *mut u8,
    out_len: usize,
    needed: *mut usize,
) -> i32 {
    let Some(text) = with_session(|session| session.quick_shape_snapshot().unwrap_or_default())
    else {
        return HCP_BAD_INPUT;
    };
    unsafe { write_out(text.as_bytes(), out_ptr, out_len, needed) }
}

/// Applies a UTF-8 JSON edit command to the locked shape.
///
/// # Safety
/// Input span must be readable. Requires `hcp_core_open`.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_quick_shape_apply(ptr: *const u8, len: usize) -> i32 {
    let Some(command) = (unsafe { read_text(ptr, len) }) else {
        return HCP_BAD_INPUT;
    };
    match with_session(|session| session.quick_shape_apply(&command)) {
        Some(true) => HCP_OK,
        Some(false) => HCP_REJECTED,
        None => HCP_BAD_INPUT,
    }
}

/// Drops a locked quick shape and cancels the open stroke.
///
/// # Safety
/// No pointers. Requires `hcp_core_open`.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_quick_shape_cancel() -> i32 {
    match with_session(|session| session.quick_shape_cancel()) {
        Some(true) => HCP_OK,
        Some(false) => HCP_REJECTED,
        None => HCP_BAD_INPUT,
    }
}

/// Feeds one sample through `Session::stroke` (hokusai for brush/eraser).
/// `phase` is 0 begin, 1 move, 2 end, 3 cancel.
/// `dtime` is seconds. `xtilt` and `ytilt` are the library's -1..1 range.
/// `red2..alpha2` is the gradient end color.
///
/// # Safety
/// No pointers. Requires `hcp_core_open`.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_stroke(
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
    erase: i32,
    tool: u32,
    filled: i32,
    dtime: f64,
    xtilt: f32,
    ytilt: f32,
) -> i32 {
    let phase = match phase {
        0 => Phase::Begin,
        1 => Phase::Move,
        2 => Phase::End,
        3 => Phase::Cancel,
        _ => return HCP_BAD_INPUT,
    };
    let tool = Tool::from_code(tool, erase != 0);
    let sample = Sample {
        phase,
        x,
        y,
        pressure,
        diameter,
        color: [red, green, blue, alpha],
        color2: [red2, green2, blue2, alpha2],
        erase: erase != 0,
        tool,
        filled: filled != 0,
        dtime,
        xtilt,
        ytilt,
    };
    let Some(ok) = with_session(|session| session.stroke(sample)) else {
        return HCP_BAD_INPUT;
    };
    if ok {
        HCP_OK
    } else {
        HCP_REJECTED
    }
}

/// Feeds `count` samples in one call (StrokeRuntime batch).
/// Each sample is 13 little-endian f32 values:
/// `phase, x, y, pressure, diameter, r, g, b, a, tool, flags, dtime, xtilt`
/// followed by one more f32 `ytilt` — 14 floats total per sample:
/// phase, x, y, pressure, diameter, r, g, b, a, tool, flags, dtime, xtilt, ytilt.
/// `flags`: bit0 erase, bit1 filled (encoded as the integer value of those bits).
///
/// # Safety
/// `samples` must point to `count * 14` readable f32 values. Requires `hcp_core_open`.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_stroke_batch(samples: *const f32, count: usize) -> i32 {
    if samples.is_null() && count > 0 {
        return HCP_BAD_INPUT;
    }
    let Some(ok) = with_session(|session| {
        let mut list = Vec::with_capacity(count);
        for i in 0..count {
            let base = unsafe { samples.add(i * 14) };
            let phase = match unsafe { *base } as u32 {
                0 => Phase::Begin,
                1 => Phase::Move,
                2 => Phase::End,
                3 => Phase::Cancel,
                _ => return false,
            };
            let flags = unsafe { *base.add(10) } as u32;
            let erase = flags & 1 != 0;
            let tool = Tool::from_code(unsafe { *base.add(9) } as u32, erase);
            // Batch samples currently ship one RGBA; mirror into color2 so
            // Sample stays complete after gradient support landed.
            let color = [
                unsafe { *base.add(5) } as u8,
                unsafe { *base.add(6) } as u8,
                unsafe { *base.add(7) } as u8,
                unsafe { *base.add(8) } as u8,
            ];
            list.push(Sample {
                phase,
                x: unsafe { *base.add(1) },
                y: unsafe { *base.add(2) },
                pressure: unsafe { *base.add(3) },
                diameter: unsafe { *base.add(4) },
                color,
                color2: color,
                erase,
                tool,
                filled: flags & 2 != 0,
                dtime: f64::from(unsafe { *base.add(11) }),
                xtilt: unsafe { *base.add(12) },
                ytilt: unsafe { *base.add(13) },
            });
        }
        session.stroke_many(&list)
    }) else {
        return HCP_BAD_INPUT;
    };
    if ok {
        HCP_OK
    } else {
        HCP_REJECTED
    }
}

/// Writes the last brush dirty rectangle as four i32s: x, y, width, height.
/// When nothing was dirtied, `needed` is 0 and the call returns OK with empty output.
///
/// # Safety
/// `out` and `needed` follow `write_out`.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_last_dirty(out_ptr: *mut u8, out_len: usize, needed: *mut usize) -> i32 {
    let Some(bytes) = with_session(|session| {
        match session.take_dirty_rect() {
            Some(rect) => {
                let mut raw = [0u8; 16];
                raw[0..4].copy_from_slice(&rect.x.to_le_bytes());
                raw[4..8].copy_from_slice(&rect.y.to_le_bytes());
                raw[8..12].copy_from_slice(&rect.width.to_le_bytes());
                raw[12..16].copy_from_slice(&rect.height.to_le_bytes());
                raw.to_vec()
            }
            None => Vec::new(),
        }
    }) else {
        return HCP_BAD_INPUT;
    };
    unsafe { write_out(&bytes, out_ptr, out_len, needed) }
}

/// Writes every dirty rectangle as packed little-endian u32 quads
/// (x, y, width, height per rectangle). Lets a native shell present bands
/// instead of whole frames.
///
/// # Safety
/// `out` and `needed` follow `write_out`.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_dirty_rects(out_ptr: *mut u8, out_len: usize, needed: *mut usize) -> i32 {
    let Some(bytes) = with_session(|session| {
        let mut raw = Vec::new();
        for rect in session.take_dirty_rects() {
            if rect.is_empty() {
                continue;
            }
            raw.extend_from_slice(&rect.x.to_le_bytes());
            raw.extend_from_slice(&rect.y.to_le_bytes());
            raw.extend_from_slice(&rect.width.to_le_bytes());
            raw.extend_from_slice(&rect.height.to_le_bytes());
        }
        raw
    }) else {
        return HCP_BAD_INPUT;
    };
    unsafe { write_out(&bytes, out_ptr, out_len, needed) }
}

/// Copies one paint layer's straight RGBA by id. Empty when missing or a group.
///
/// # Safety
/// `id` must be readable UTF-8. `out` and `needed` follow `write_out`.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_layer_rgba(
    id_ptr: *const u8,
    id_len: usize,
    out_ptr: *mut u8,
    out_len: usize,
    needed: *mut usize,
) -> i32 {
    let Some(id) = (unsafe { read_text(id_ptr, id_len) }) else {
        return HCP_BAD_INPUT;
    };
    let Some(bytes) = with_session(|session| session.layer_rgba(&id).unwrap_or_default()) else {
        return HCP_BAD_INPUT;
    };
    unsafe { write_out(&bytes, out_ptr, out_len, needed) }
}

/// Copies the active layer's straight RGBA (open stroke flushed). Prefer id form for stacks.
///
/// # Safety
/// `out` and `needed` follow `write_out`.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_layer_rgba_active(
    out_ptr: *mut u8,
    out_len: usize,
    needed: *mut usize,
) -> i32 {
    let Some(bytes) = with_session(|session| session.snapshot_active_layer().unwrap_or_default()) else {
        return HCP_BAD_INPUT;
    };
    unsafe { write_out(&bytes, out_ptr, out_len, needed) }
}

/// Writes the last eyedropper color as `#rrggbb`, or an empty buffer when nothing was sampled.
///
/// # Safety
/// `out` and `needed` follow `write_out`.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_picked(out_ptr: *mut u8, out_len: usize, needed: *mut usize) -> i32 {
    let Some(text) = with_session(|session| {
        session
            .picked_color()
            .map(|[red, green, blue, _]| format!("#{red:02x}{green:02x}{blue:02x}"))
            .unwrap_or_default()
    }) else {
        return HCP_BAD_INPUT;
    };
    unsafe { write_out(text.as_bytes(), out_ptr, out_len, needed) }
}

/// Applies one view command. Both inputs are UTF-8 JSON. The output is the new view JSON.
///
/// # Safety
/// Input spans must be readable. `out` and `needed` follow `write_out`.
#[no_mangle]
pub unsafe extern "C" fn hcp_view(
    state_ptr: *const u8,
    state_len: usize,
    command_ptr: *const u8,
    command_len: usize,
    out_ptr: *mut u8,
    out_len: usize,
    needed: *mut usize,
) -> i32 {
    let Some(state) = (unsafe { read_text(state_ptr, state_len) }) else {
        return HCP_BAD_INPUT;
    };
    let Some(command) = (unsafe { read_text(command_ptr, command_len) }) else {
        return HCP_BAD_INPUT;
    };
    let body = hcp_brush::view_command(&state, &command);
    unsafe { write_out(body.as_bytes(), out_ptr, out_len, needed) }
}

/// Undoes one stroke or layer edit.
///
/// # Safety
/// No pointers. Requires an open session.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_undo() -> i32 {
    match with_session(|session| session.undo()) {
        Some(true) => HCP_OK,
        Some(false) => HCP_REJECTED,
        None => HCP_BAD_INPUT,
    }
}

/// Redoes the step undone most recently.
///
/// # Safety
/// No pointers. Requires an open session.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_redo() -> i32 {
    match with_session(|session| session.redo()) {
        Some(true) => HCP_OK,
        Some(false) => HCP_REJECTED,
        None => HCP_BAD_INPUT,
    }
}

/// Copies the source-over frame into `out`. `needed` receives `width * height * 4`.
///
/// # Safety
/// `out` and `needed` follow `write_out`.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_composite(out_ptr: *mut u8, out_len: usize, needed: *mut usize) -> i32 {
    let Some(frame) = with_session(|session| session.frame()) else {
        return HCP_BAD_INPUT;
    };
    unsafe { write_out(&frame, out_ptr, out_len, needed) }
}

/// Runs one layer command. The input is UTF-8 JSON; the output is JSON in `out`.
///
/// # Safety
/// Input span must be readable. `out` and `needed` follow `write_out`.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_layer(
    command_ptr: *const u8,
    command_len: usize,
    out_ptr: *mut u8,
    out_len: usize,
    needed: *mut usize,
) -> i32 {
    let Some(command) = (unsafe { read_text(command_ptr, command_len) }) else {
        return HCP_BAD_INPUT;
    };
    let Some(body) = with_session(|session| session.layer(&command)) else {
        return HCP_BAD_INPUT;
    };
    let written = unsafe { write_out(body.as_bytes(), out_ptr, out_len, needed) };
    if written != HCP_OK {
        return written;
    }
    if body.contains("\"ok\":false") {
        if body.contains("rejected") {
            HCP_REJECTED
        } else {
            HCP_BAD_INPUT
        }
    } else {
        HCP_OK
    }
}

/// Runs one animation command. The input is UTF-8 JSON; the output is timeline JSON.
///
/// # Safety
/// Input span must be readable. `out` and `needed` follow `write_out`.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_animation(
    command_ptr: *const u8,
    command_len: usize,
    out_ptr: *mut u8,
    out_len: usize,
    needed: *mut usize,
) -> i32 {
    let Some(command) = (unsafe { read_text(command_ptr, command_len) }) else {
        return HCP_BAD_INPUT;
    };
    let Some(body) = with_session(|session| session.animation(&command)) else {
        return HCP_BAD_INPUT;
    };
    let written = unsafe { write_out(body.as_bytes(), out_ptr, out_len, needed) };
    if written != HCP_OK {
        return written;
    }
    if body.contains("\"ok\":false") {
        HCP_BAD_INPUT
    } else {
        HCP_OK
    }
}

/// Copies one source-over rectangle. Empty when the rect misses the document.
///
/// # Safety
/// `out` and `needed` follow `write_out`.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_frame_rect(
    x: u32,
    y: u32,
    width: u32,
    height: u32,
    out_ptr: *mut u8,
    out_len: usize,
    needed: *mut usize,
) -> i32 {
    let Some(bytes) = with_session(|session| session.frame_rect(x, y, width, height)) else {
        return HCP_BAD_INPUT;
    };
    unsafe { write_out(&bytes, out_ptr, out_len, needed) }
}

/// Current-frame composite without onion skin. Matches wasm `core_export_composite`.
///
/// # Safety
/// `out` and `needed` follow `write_out`.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_export_composite(
    out_ptr: *mut u8,
    out_len: usize,
    needed: *mut usize,
) -> i32 {
    let Some(bytes) = with_session(|session| session.frame()) else {
        return HCP_BAD_INPUT;
    };
    unsafe { write_out(&bytes, out_ptr, out_len, needed) }
}

/// One animation frame without onion skin. Matches wasm `core_export_frame_at`.
///
/// # Safety
/// `out` and `needed` follow `write_out`.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_export_frame_at(
    frame: u32,
    out_ptr: *mut u8,
    out_len: usize,
    needed: *mut usize,
) -> i32 {
    let _ = (frame, out_ptr, out_len, needed);
    HCP_BAD_INPUT
}

/// One animation frame composited onto a transparent canvas. Matches wasm `core_export_frame_at_transparent`.
///
/// # Safety
/// `out` and `needed` follow `write_out`.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_export_frame_at_transparent(
    frame: u32,
    out_ptr: *mut u8,
    out_len: usize,
    needed: *mut usize,
) -> i32 {
    let Some(bytes) = with_session(|session| session.export_frame_at_transparent(frame)) else {
        return HCP_BAD_INPUT;
    };
    unsafe { write_out(&bytes, out_ptr, out_len, needed) }
}

/// Writes a downsampled composited RGBA thumbnail fitting within `max_size`:
/// `[width_u32_le, height_u32_le, rgba...]`. Matches wasm `core_frame_thumb`.
///
/// # Safety
/// `out` and `needed` follow `write_out`.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_frame_thumb(
    max_size: u32,
    out_ptr: *mut u8,
    out_len: usize,
    needed: *mut usize,
) -> i32 {
    let Some(bytes) = with_session(|session| {
        let Some((w, h, rgba)) = session.frame_thumb_rgba(max_size) else {
            return Vec::new();
        };
        let mut out = Vec::with_capacity(8 + rgba.len());
        out.extend_from_slice(&w.to_le_bytes());
        out.extend_from_slice(&h.to_le_bytes());
        out.extend_from_slice(&rgba);
        out
    }) else {
        return HCP_BAD_INPUT;
    };
    if bytes.is_empty() {
        return HCP_BAD_INPUT;
    }
    unsafe { write_out(&bytes, out_ptr, out_len, needed) }
}

/// Writes the undo label for the next undo, or empty when the stack is empty.
///
/// # Safety
/// `out` and `needed` follow `write_out`.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_undo_label(
    out_ptr: *mut u8,
    out_len: usize,
    needed: *mut usize,
) -> i32 {
    let Some(text) = with_session(|session| session.undo_label().unwrap_or("").to_string()) else {
        return HCP_BAD_INPUT;
    };
    unsafe { write_out(text.as_bytes(), out_ptr, out_len, needed) }
}

/// Writes JSON `{ rev, nextRev, undoDepth, redoDepth, undoLabel }` of the history cursor.
///
/// # Safety
/// `out` and `needed` follow `write_out`.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_history_state(
    out_ptr: *mut u8,
    out_len: usize,
    needed: *mut usize,
) -> i32 {
    let Some(text) = with_session(|session| session.history_state_json()) else {
        return HCP_BAD_INPUT;
    };
    unsafe { write_out(text.as_bytes(), out_ptr, out_len, needed) }
}

/// Ensures future forward edits allocate revisions strictly at or above `min_next`.
///
/// # Safety
/// No pointers. Requires an open session.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_bump_next_rev(min_next: u64) -> i32 {
    match with_session(|session| session.bump_next_rev(min_next)) {
        Some(()) => HCP_OK,
        None => HCP_BAD_INPUT,
    }
}

/// Encodes up to `max_steps` oldest pending-spill steps as a packed `HCPU` v1 buffer:
/// `[chunk_id:u32_le][step_count:u32_le][first_rev:u64_le][last_rev:u64_le][hcpu_bytes...]`.
///
/// # Safety
/// `out` and `needed` follow `write_out`.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_peek_spill_chunk(
    max_steps: u32,
    out_ptr: *mut u8,
    out_len: usize,
    needed: *mut usize,
) -> i32 {
    let Some(bytes) = with_session(|session| {
        let Some((meta, raw)) = session.peek_spill_chunk(max_steps as usize) else {
            return Vec::new();
        };
        let mut out = Vec::with_capacity(24 + raw.len());
        out.extend_from_slice(&meta.chunk_id.to_le_bytes());
        out.extend_from_slice(&meta.step_count.to_le_bytes());
        out.extend_from_slice(&meta.first_rev.to_le_bytes());
        out.extend_from_slice(&meta.last_rev.to_le_bytes());
        out.extend_from_slice(&raw);
        out
    }) else {
        return HCP_BAD_INPUT;
    };
    unsafe { write_out(&bytes, out_ptr, out_len, needed) }
}

/// Confirms that a cold undo chunk has been durably stored, freeing its steps from RAM.
///
/// # Safety
/// No pointers. Requires an open session.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_confirm_spill_chunk(
    chunk_id: u32,
    step_count: u32,
    first_rev: u64,
    last_rev: u64,
) -> i32 {
    match with_session(|session| {
        session.confirm_spill_chunk(hcp_document::SpillChunkMeta {
            chunk_id,
            step_count,
            first_rev,
            last_rev,
        })
    }) {
        Some(true) => HCP_OK,
        Some(false) => HCP_REJECTED,
        None => HCP_BAD_INPUT,
    }
}

/// Restores a durably stored `HCPU` v1 cold chunk back to the bottom of the hot undo stack.
///
/// # Safety
/// `bytes` must be readable for `bytes_len`. Requires an open session.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_restore_spill_chunk(
    chunk_id: u32,
    bytes_ptr: *const u8,
    bytes_len: usize,
) -> i32 {
    if bytes_ptr.is_null() && bytes_len != 0 {
        return HCP_BAD_INPUT;
    }
    let slice = if bytes_len == 0 {
        &[][..]
    } else {
        unsafe { std::slice::from_raw_parts(bytes_ptr, bytes_len) }
    };
    match with_session(|session| session.restore_spill_chunk(chunk_id, slice)) {
        Some(Ok(())) => HCP_OK,
        Some(Err(_)) => HCP_REJECTED,
        None => HCP_BAD_INPUT,
    }
}

/// Exports layers plus capped undo/redo as an `HCPD` blob.
///
/// # Safety
/// `out` and `needed` follow `write_out`.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_document_export(
    out_ptr: *mut u8,
    out_len: usize,
    needed: *mut usize,
) -> i32 {
    let Some(bytes) = with_session(|session| session.export_state()) else {
        return HCP_BAD_INPUT;
    };
    unsafe { write_out(&bytes, out_ptr, out_len, needed) }
}

/// Restores an `HCPD` blob. Returns rejected when decode fails.
///
/// # Safety
/// `bytes` must be readable for `bytes_len`.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_document_import(bytes_ptr: *const u8, bytes_len: usize) -> i32 {
    if bytes_ptr.is_null() && bytes_len != 0 {
        return HCP_BAD_INPUT;
    }
    let slice = if bytes_len == 0 {
        &[][..]
    } else {
        unsafe { std::slice::from_raw_parts(bytes_ptr, bytes_len) }
    };
    match with_session(|session| session.import_state(slice)) {
        Some(true) => HCP_OK,
        Some(false) => HCP_REJECTED,
        None => HCP_BAD_INPUT,
    }
}

/// Paper color as `#rrggbb`.
///
/// # Safety
/// `out` and `needed` follow `write_out`.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_paper_hex(
    out_ptr: *mut u8,
    out_len: usize,
    needed: *mut usize,
) -> i32 {
    let Some(text) = with_session(|session| {
        let [r, g, b, _] = session.paper();
        format!("#{r:02x}{g:02x}{b:02x}")
    }) else {
        return HCP_BAD_INPUT;
    };
    unsafe { write_out(text.as_bytes(), out_ptr, out_len, needed) }
}

/// Selection bounds JSON `{ active, x, y, width, height }`.
///
/// # Safety
/// `out` and `needed` follow `write_out`.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_selection_info(
    out_ptr: *mut u8,
    out_len: usize,
    needed: *mut usize,
) -> i32 {
    let Some(text) = with_session(|session| {
        if !session.has_selection() {
            return "{\"active\":false}".to_string();
        }
        match session.selection_bounds() {
            Some((x, y, width, height)) => {
                format!("{{\"active\":true,\"x\":{x},\"y\":{y},\"width\":{width},\"height\":{height}}}")
            }
            None => "{\"active\":false}".to_string(),
        }
    }) else {
        return HCP_BAD_INPUT;
    };
    unsafe { write_out(text.as_bytes(), out_ptr, out_len, needed) }
}

/// Selection boundary JSON `{ "loops": [[x, y, ...], ...] }` derived from the mask.
///
/// # Safety
/// `out` and `needed` follow `write_out`.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_selection_outline(
    out_ptr: *mut u8,
    out_len: usize,
    needed: *mut usize,
) -> i32 {
    let Some(text) = with_session(|session| session.selection_outline_json()) else {
        return HCP_BAD_INPUT;
    };
    unsafe { write_out(text.as_bytes(), out_ptr, out_len, needed) }
}

/// Sets how the next selection gesture combines with the current selection.
/// Codes: 0 replace, 1 add, 2 subtract, 3 intersect.
///
/// # Safety
/// No pointers. Requires an open session.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_set_selection_mode(mode: u32) -> i32 {
    match with_session(|session| {
        session.set_selection_mode(hcp_brush::SelectionMode::from_code(mode));
        true
    }) {
        Some(true) => HCP_OK,
        Some(false) => HCP_REJECTED,
        None => HCP_BAD_INPUT,
    }
}

/// Selects the whole canvas.
///
/// # Safety
/// No pointers. Requires an open session.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_selection_all() -> i32 {
    match with_session(|session| session.select_all()) {
        Some(true) => HCP_OK,
        Some(false) => HCP_REJECTED,
        None => HCP_BAD_INPUT,
    }
}

/// Selects a view-aligned rectangle. `points` is eight `x,y` document-pixel values.
///
/// # Safety
/// `points` must be readable for `points_len` bytes.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_selection_quad(points_ptr: *const u8, points_len: usize) -> i32 {
    let Some(points) = (unsafe { read_text(points_ptr, points_len) }) else {
        return HCP_BAD_INPUT;
    };
    let mut nums = [0.0f32; 8];
    let mut count = 0usize;
    for part in points.split(',') {
        if count >= 8 {
            break;
        }
        let Ok(value) = part.trim().parse::<f32>() else {
            return HCP_BAD_INPUT;
        };
        nums[count] = value;
        count += 1;
    }
    if count != 8 {
        return HCP_BAD_INPUT;
    }
    let quad = [
        (nums[0], nums[1]),
        (nums[2], nums[3]),
        (nums[4], nums[5]),
        (nums[6], nums[7]),
    ];
    match with_session(|session| session.select_view_rect(quad)) {
        Some(true) => HCP_OK,
        Some(false) => HCP_REJECTED,
        None => HCP_BAD_INPUT,
    }
}

/// Full A8 selection mask, or empty when none.
///
/// # Safety
/// `out` and `needed` follow `write_out`.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_selection_mask(
    out_ptr: *mut u8,
    out_len: usize,
    needed: *mut usize,
) -> i32 {
    let Some(bytes) = with_session(|session| session.selection_mask()) else {
        return HCP_BAD_INPUT;
    };
    unsafe { write_out(&bytes, out_ptr, out_len, needed) }
}

/// Inverts the document selection.
///
/// # Safety
/// No pointers. Requires an open session.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_selection_invert() -> i32 {
    match with_session(|session| session.invert_selection()) {
        Some(true) => HCP_OK,
        Some(false) => HCP_REJECTED,
        None => HCP_BAD_INPUT,
    }
}

/// Clears the document selection.
///
/// # Safety
/// No pointers. Requires an open session.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_selection_clear() -> i32 {
    match with_session(|session| session.clear_selection()) {
        Some(true) => HCP_OK,
        Some(false) => HCP_REJECTED,
        None => HCP_BAD_INPUT,
    }
}

/// Replaces the picture with a flattened RGBA buffer of `width * height * 4` bytes.
///
/// # Safety
/// `bytes` must be readable for `bytes_len`.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_load_rgba(bytes_ptr: *const u8, bytes_len: usize) -> i32 {
    if bytes_ptr.is_null() && bytes_len != 0 {
        return HCP_BAD_INPUT;
    }
    let slice = if bytes_len == 0 {
        &[][..]
    } else {
        unsafe { std::slice::from_raw_parts(bytes_ptr, bytes_len) }
    };
    match with_session(|session| session.load_rgba(slice)) {
        Some(true) => HCP_OK,
        Some(false) => HCP_REJECTED,
        None => HCP_BAD_INPUT,
    }
}

/// Copies a straight-RGBA rectangle into the open layer.
///
/// # Safety
/// `rgba` must be readable for `rgba_len`.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_blit(
    x: u32,
    y: u32,
    width: u32,
    height: u32,
    rgba_ptr: *const u8,
    rgba_len: usize,
) -> i32 {
    if rgba_ptr.is_null() && rgba_len != 0 {
        return HCP_BAD_INPUT;
    }
    let slice = if rgba_len == 0 {
        &[][..]
    } else {
        unsafe { std::slice::from_raw_parts(rgba_ptr, rgba_len) }
    };
    match with_session(|session| session.blit_rgba(x, y, width, height, slice)) {
        Some(true) => HCP_OK,
        Some(false) => HCP_REJECTED,
        None => HCP_BAD_INPUT,
    }
}

/// Sets the local collab peer ID (`0` disables collab ownership checks).
///
/// # Safety
/// No pointers. Requires an open session.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_collab_set_local_peer(peer_id: u32) -> i32 {
    match with_session(|session| {
        session.collab_set_local_peer(peer_id);
        true
    }) {
        Some(true) => HCP_OK,
        _ => HCP_BAD_INPUT,
    }
}

/// Assigns or clears (`0`) the runtime collab owner of `layer_id`.
///
/// # Safety
/// `layer_id_ptr` must be valid UTF-8 for `layer_id_len` bytes.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_collab_set_layer_owner(
    layer_id_ptr: *const u8,
    layer_id_len: usize,
    owner_peer_id: u32,
) -> i32 {
    if layer_id_ptr.is_null() || layer_id_len == 0 {
        return HCP_BAD_INPUT;
    }
    let slice = unsafe { std::slice::from_raw_parts(layer_id_ptr, layer_id_len) };
    let Ok(layer_id) = std::str::from_utf8(slice) else {
        return HCP_BAD_INPUT;
    };
    match with_session(|session| session.collab_set_layer_owner(layer_id, owner_peer_id)) {
        Some(true) => HCP_OK,
        Some(false) => HCP_REJECTED,
        None => HCP_BAD_INPUT,
    }
}

/// Returns `HCP_OK` when the local peer may edit the active layer, `HCP_REJECTED` otherwise.
///
/// # Safety
/// No pointers. Requires an open session.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_collab_can_edit_active() -> i32 {
    match with_session(|session| session.collab_can_edit_active()) {
        Some(true) => HCP_OK,
        Some(false) => HCP_REJECTED,
        None => HCP_BAD_INPUT,
    }
}

/// Applies a remote binary `TilePatch` and writes `[x, y, w, h]` into `out_rect_ptr` when non-null.
///
/// # Safety
/// `bytes_ptr` must be readable for `bytes_len`; if non-null, `out_rect_ptr` must hold 4 `u32`s.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_collab_apply_remote_patch(
    bytes_ptr: *const u8,
    bytes_len: usize,
    out_rect_ptr: *mut u32,
) -> i32 {
    if bytes_ptr.is_null() || bytes_len == 0 {
        return HCP_BAD_INPUT;
    }
    let slice = unsafe { std::slice::from_raw_parts(bytes_ptr, bytes_len) };
    match with_session(|session| session.collab_apply_remote_patch(slice)) {
        Some(Ok((x, y, w, h))) => {
            if !out_rect_ptr.is_null() {
                let out = unsafe { std::slice::from_raw_parts_mut(out_rect_ptr, 4) };
                out[0] = x;
                out[1] = y;
                out[2] = w;
                out[3] = h;
            }
            HCP_OK
        }
        Some(Err(_)) => HCP_REJECTED,
        None => HCP_BAD_INPUT,
    }
}
