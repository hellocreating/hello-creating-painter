//! C ABI for the still-image core. One session per process.
//!
//! The composite frame is the only bulk buffer. Stroke inputs are plain numbers
//! so a shell does not have to build JSON for every dab.

use std::sync::Mutex;

use hcp_brush::{Phase, Sample, Session, Tool};

extern "C" {
    /// One libmypaint sample. The pixels are the open layer's straight RGBA.
    fn hcp_mp_stroke(
        pixels: *mut u8,
        width: i32,
        height: i32,
        phase: i32,
        x: f32,
        y: f32,
        pressure: f32,
        xtilt: f32,
        ytilt: f32,
        red: f32,
        green: f32,
        blue: f32,
        dtime: f64,
        dirty_x: *mut i32,
        dirty_y: *mut i32,
        dirty_w: *mut i32,
        dirty_h: *mut i32,
    ) -> i32;
}

/// Writes the current sample through libmypaint into the open layer.
/// The sample's RGB becomes the brush color for that dab.
fn paint_mypaint(session: &mut Session, phase: Phase, sample: Sample, dtime: f64, xtilt: f32, ytilt: f32) {
    let phase = match phase {
        Phase::Begin => 0,
        Phase::Move => 1,
        Phase::End => 2,
        Phase::Cancel => return,
    };
    let (width, height) = session.size();
    let _ = session.paint_open(|pixels, _, _| {
        let mut dirty_x = 0;
        let mut dirty_y = 0;
        let mut dirty_w = 0;
        let mut dirty_h = 0;
        unsafe {
            hcp_mp_stroke(
                pixels.as_mut_ptr(),
                width as i32,
                height as i32,
                phase,
                sample.x * width as f32,
                sample.y * height as f32,
                sample.pressure,
                xtilt,
                ytilt,
                sample.color[0] as f32 / 255.0,
                sample.color[1] as f32 / 255.0,
                sample.color[2] as f32 / 255.0,
                dtime,
                &mut dirty_x,
                &mut dirty_y,
                &mut dirty_w,
                &mut dirty_h,
            );
        }
    });
}

use super::{read_text, write_out, HCP_BAD_INPUT, HCP_OK, HCP_REJECTED};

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

/// Feeds one sample. Brush and eraser go through `mypaint_brush_stroke_to`.
/// `phase` is 0 begin, 1 move, 2 end, 3 cancel.
/// `dtime` is seconds. `xtilt` and `ytilt` are the library's -1..1 range.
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
        erase: erase != 0,
        tool,
        filled: filled != 0,
    };
    let Some(ok) = with_session(|session| {
        let brush = matches!(tool, Tool::Brush | Tool::Eraser);
        let ok = match phase {
            Phase::Begin => {
                let opened = session.stroke(sample);
                if opened && brush {
                    paint_mypaint(session, phase, sample, dtime, xtilt, ytilt);
                }
                opened
            }
            Phase::Move | Phase::End => {
                if brush {
                    paint_mypaint(session, phase, sample, dtime, xtilt, ytilt);
                }
                session.stroke(sample)
            }
            Phase::Cancel => session.stroke(sample),
        };
        ok
    }) else {
        return HCP_BAD_INPUT;
    };
    if ok { HCP_OK } else { HCP_REJECTED }
}

/// Copies the active layer's straight RGBA. `needed` is `width * height * 4`.
///
/// # Safety
/// `out` and `needed` follow `write_out`.
#[no_mangle]
pub unsafe extern "C" fn hcp_core_layer_rgba(out_ptr: *mut u8, out_len: usize, needed: *mut usize) -> i32 {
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
        if body.contains("rejected") { HCP_REJECTED } else { HCP_BAD_INPUT }
    } else {
        HCP_OK
    }
}
