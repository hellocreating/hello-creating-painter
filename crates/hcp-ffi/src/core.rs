//! C ABI for the still-image core. One session per process.
//!
//! The composite frame is the only bulk buffer. Stroke inputs are plain numbers
//! so a shell does not have to build JSON for every dab.

use std::sync::Mutex;

use hcp_brush::{Phase, Sample, Session};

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

/// Stamps or finishes a stroke. `phase` is 0 begin, 1 move, 2 end, 3 cancel.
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
) -> i32 {
    let phase = match phase {
        0 => Phase::Begin,
        1 => Phase::Move,
        2 => Phase::End,
        3 => Phase::Cancel,
        _ => return HCP_BAD_INPUT,
    };
    let Some(ok) = with_session(|session| {
        session.stroke(Sample {
            phase,
            x,
            y,
            pressure,
            diameter,
            color: [red, green, blue, alpha],
            erase: erase != 0,
            tool: hcp_brush::Tool::from_code(tool, erase != 0),
            filled: filled != 0,
        })
    }) else {
        return HCP_BAD_INPUT;
    };
    if ok { HCP_OK } else { HCP_REJECTED }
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
