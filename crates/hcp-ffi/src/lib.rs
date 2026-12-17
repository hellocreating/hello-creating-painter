// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! C ABI used by Windows, macOS, Linux, iOS, Android and Harmony shells.
//!
//! Every call takes pointers and lengths and writes into a caller-owned buffer.
//! This crate does not depend on wasm-bindgen, JNI or NAPI. Business rules stay
//! in `hcp-gallery` and `hcp-file`.

mod core;

use serde_json::Value;

/// The output fit in the caller buffer.
pub const HCP_OK: i32 = 0;
/// The caller buffer is shorter than the result. `needed` receives the size.
pub const HCP_BUFFER_TOO_SMALL: i32 = 1;
/// The pointers were null or the input was not UTF-8 / a known command.
pub const HCP_BAD_INPUT: i32 = 2;
/// The index rule rejected the command. The JSON body still explains why.
pub const HCP_REJECTED: i32 = 3;

/// Copies `bytes` into `out` when it fits. Always writes the required length.
///
/// # Safety
/// `out` must be writable for `out_len` bytes when non-null. `needed` must be a valid `usize`.
unsafe fn write_out(bytes: &[u8], out: *mut u8, out_len: usize, needed: *mut usize) -> i32 {
    if needed.is_null() {
        return HCP_BAD_INPUT;
    }
    unsafe {
        *needed = bytes.len();
    }
    if out.is_null() || out_len < bytes.len() {
        return HCP_BUFFER_TOO_SMALL;
    }
    unsafe {
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), out, bytes.len());
    }
    HCP_OK
}

/// Reads a byte span as UTF-8. A null pointer with length 0 is an empty string.
///
/// # Safety
/// `ptr` must be readable for `len` bytes when non-null.
unsafe fn read_text(ptr: *const u8, len: usize) -> Option<String> {
    if ptr.is_null() {
        return if len == 0 { Some(String::new()) } else { None };
    }
    let slice = unsafe { std::slice::from_raw_parts(ptr, len) };
    String::from_utf8(slice.to_vec()).ok()
}

fn gallery_status(body: &str, written: i32) -> i32 {
    if written != HCP_OK {
        return written;
    }
    match serde_json::from_str::<Value>(body) {
        Ok(value) => match value.get("error").and_then(Value::as_str) {
            Some("bad_command" | "bad_index") => HCP_BAD_INPUT,
            Some("duplicate_folder_name" | "document_not_found") => HCP_REJECTED,
            Some(_) => HCP_REJECTED,
            None => HCP_OK,
        },
        Err(_) => HCP_BAD_INPUT,
    }
}

fn file_status(body: &str, written: i32) -> i32 {
    if written != HCP_OK {
        return written;
    }
    match serde_json::from_str::<Value>(body) {
        Ok(value) => {
            if value.get("ok").and_then(Value::as_bool) == Some(false) {
                HCP_BAD_INPUT
            } else {
                HCP_OK
            }
        }
        Err(_) => HCP_BAD_INPUT,
    }
}

/// Applies one gallery command. `allow_cross` is 0 or 1.
///
/// # Safety
/// Input spans must be readable. `out` / `needed` follow `write_out`.
#[no_mangle]
pub unsafe extern "C" fn hcp_gallery_apply(
    index_ptr: *const u8,
    index_len: usize,
    command_ptr: *const u8,
    command_len: usize,
    allow_cross: i32,
    out_ptr: *mut u8,
    out_len: usize,
    needed: *mut usize,
) -> i32 {
    let (Some(index), Some(command)) = (unsafe { read_text(index_ptr, index_len) }, unsafe {
        read_text(command_ptr, command_len)
    }) else {
        return HCP_BAD_INPUT;
    };
    let body = hcp_gallery::apply_json(&index, &command, allow_cross != 0);
    let written = unsafe { write_out(body.as_bytes(), out_ptr, out_len, needed) };
    gallery_status(&body, written)
}

/// Runs one gallery query. Same buffer rules as `hcp_gallery_apply`.
///
/// # Safety
/// Input spans must be readable. `out` / `needed` follow `write_out`.
#[no_mangle]
pub unsafe extern "C" fn hcp_gallery_query(
    index_ptr: *const u8,
    index_len: usize,
    query_ptr: *const u8,
    query_len: usize,
    allow_cross: i32,
    out_ptr: *mut u8,
    out_len: usize,
    needed: *mut usize,
) -> i32 {
    let (Some(index), Some(query)) = (unsafe { read_text(index_ptr, index_len) }, unsafe {
        read_text(query_ptr, query_len)
    }) else {
        return HCP_BAD_INPUT;
    };
    let body = hcp_gallery::query_json(&index, &query, allow_cross != 0);
    let written = unsafe { write_out(body.as_bytes(), out_ptr, out_len, needed) };
    if written != HCP_OK {
        return written;
    }
    match serde_json::from_str::<Value>(&body) {
        Ok(value) if value.get("ok").and_then(Value::as_bool) == Some(false) => HCP_BAD_INPUT,
        Ok(_) => HCP_OK,
        Err(_) => HCP_BAD_INPUT,
    }
}

/// Encodes a v0 package from a JSON envelope. See `hcp_file::encode_v0_json`.
///
/// # Safety
/// Input span must be readable. `out` / `needed` follow `write_out`.
#[no_mangle]
pub unsafe extern "C" fn hcp_file_encode_v0(
    request_ptr: *const u8,
    request_len: usize,
    out_ptr: *mut u8,
    out_len: usize,
    needed: *mut usize,
) -> i32 {
    forward_file(request_ptr, request_len, out_ptr, out_len, needed, hcp_file::encode_v0_json)
}

/// Decodes a v0 file table from a JSON envelope.
///
/// # Safety
/// Input span must be readable. `out` / `needed` follow `write_out`.
#[no_mangle]
pub unsafe extern "C" fn hcp_file_decode_v0(
    request_ptr: *const u8,
    request_len: usize,
    out_ptr: *mut u8,
    out_len: usize,
    needed: *mut usize,
) -> i32 {
    forward_file(request_ptr, request_len, out_ptr, out_len, needed, hcp_file::decode_v0_json)
}

/// Encodes a v1 package from a JSON envelope. Document bytes are not rewritten.
///
/// # Safety
/// Input span must be readable. `out` / `needed` follow `write_out`.
#[no_mangle]
pub unsafe extern "C" fn hcp_file_encode_v1(
    request_ptr: *const u8,
    request_len: usize,
    out_ptr: *mut u8,
    out_len: usize,
    needed: *mut usize,
) -> i32 {
    forward_file(request_ptr, request_len, out_ptr, out_len, needed, hcp_file::encode_v1_json)
}

/// Decodes a v1 file table. The document field is the original byte sequence.
///
/// # Safety
/// Input span must be readable. `out` / `needed` follow `write_out`.
#[no_mangle]
pub unsafe extern "C" fn hcp_file_decode_v1(
    request_ptr: *const u8,
    request_len: usize,
    out_ptr: *mut u8,
    out_len: usize,
    needed: *mut usize,
) -> i32 {
    forward_file(request_ptr, request_len, out_ptr, out_len, needed, hcp_file::decode_v1_json)
}

/// Encodes an `.abcbru` package from a JSON envelope.
///
/// # Safety
/// Input span must be readable. `out` / `needed` follow `write_out`.
#[no_mangle]
pub unsafe extern "C" fn hcp_file_encode_abcbru(
    request_ptr: *const u8,
    request_len: usize,
    out_ptr: *mut u8,
    out_len: usize,
    needed: *mut usize,
) -> i32 {
    forward_file(request_ptr, request_len, out_ptr, out_len, needed, hcp_file::encode_abcbru_json)
}

/// Decodes `.abcbru` file text. The input is the file, not an envelope.
///
/// # Safety
/// Input span must be readable. `out` / `needed` follow `write_out`.
#[no_mangle]
pub unsafe extern "C" fn hcp_file_decode_abcbru(
    text_ptr: *const u8,
    text_len: usize,
    out_ptr: *mut u8,
    out_len: usize,
    needed: *mut usize,
) -> i32 {
    forward_file(text_ptr, text_len, out_ptr, out_len, needed, hcp_file::decode_abcbru_json)
}

/// Creates, appends, steps, or reads an `.hcpcan` zip (same JSON as wasm `file_hcpcan`).
///
/// # Safety
/// Input span must be readable. `out` / `needed` follow `write_out`.
#[no_mangle]
pub unsafe extern "C" fn hcp_file_hcpcan(
    request_ptr: *const u8,
    request_len: usize,
    out_ptr: *mut u8,
    out_len: usize,
    needed: *mut usize,
) -> i32 {
    forward_file(request_ptr, request_len, out_ptr, out_len, needed, hcp_file::hcpcan_json)
}

/// Encodes or decodes a PSD subset for import/export (not default save).
///
/// # Safety
/// Input span must be readable. `out` / `needed` follow `write_out`.
#[no_mangle]
pub unsafe extern "C" fn hcp_file_psd(
    request_ptr: *const u8,
    request_len: usize,
    out_ptr: *mut u8,
    out_len: usize,
    needed: *mut usize,
) -> i32 {
    forward_file(request_ptr, request_len, out_ptr, out_len, needed, hcp_file::psd_json)
}

/// Shared path for file codecs: read UTF-8, call the domain function, write the body.
///
/// # Safety
/// Same pointer rules as `write_out` and `read_text`.
unsafe fn forward_file(
    request_ptr: *const u8,
    request_len: usize,
    out_ptr: *mut u8,
    out_len: usize,
    needed: *mut usize,
    call: fn(&str) -> String,
) -> i32 {
    let Some(request) = (unsafe { read_text(request_ptr, request_len) }) else {
        return HCP_BAD_INPUT;
    };
    let body = call(&request);
    let written = unsafe { write_out(body.as_bytes(), out_ptr, out_len, needed) };
    file_status(&body, written)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn apply_reports_too_small_then_ok_and_rejected() {
        let index = hcp_gallery::load_index_json("", "t0");
        let command = r#"{"op":"createFolder","id":"f_a","name":"速写","now":"t1"}"#;
        let mut needed = 0usize;
        let status = unsafe {
            hcp_gallery_apply(
                index.as_ptr(),
                index.len(),
                command.as_ptr(),
                command.len(),
                0,
                std::ptr::null_mut(),
                0,
                &mut needed,
            )
        };
        assert_eq!(status, HCP_BUFFER_TOO_SMALL);
        assert!(needed > 0);
        let mut buffer = vec![0u8; needed];
        let status = unsafe {
            hcp_gallery_apply(
                index.as_ptr(),
                index.len(),
                command.as_ptr(),
                command.len(),
                0,
                buffer.as_mut_ptr(),
                buffer.len(),
                &mut needed,
            )
        };
        assert_eq!(status, HCP_OK);
        let body = std::str::from_utf8(&buffer[..needed]).unwrap();
        let again = r#"{"op":"createFolder","id":"f_b","name":"速写","now":"t2"}"#;
        let mut buffer = vec![0u8; 8192];
        let mut needed = 0usize;
        let created: serde_json::Value = serde_json::from_str(body).unwrap();
        let next = created["index"].to_string();
        let status = unsafe {
            hcp_gallery_apply(
                next.as_ptr(),
                next.len(),
                again.as_ptr(),
                again.len(),
                0,
                buffer.as_mut_ptr(),
                buffer.len(),
                &mut needed,
            )
        };
        assert_eq!(status, HCP_REJECTED);
    }
}
