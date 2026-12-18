// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! C ABI used by Windows, macOS, Linux, iOS, Android and Harmony shells.
//!
//! Every call takes pointers and lengths and writes into a caller-owned buffer.
//! This crate does not depend on wasm-bindgen, JNI or NAPI. Business rules stay
//! in `hcp-gallery` and `hcp-file`.

mod core;

use std::sync::Mutex;

use serde_json::Value;

static HCPCAN_SHA256: Mutex<String> = Mutex::new(String::new());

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

/// Reads a raw byte span. A null pointer with length 0 is an empty slice.
///
/// # Safety
/// `ptr` must be readable for `len` bytes when non-null.
unsafe fn read_bytes<'a>(ptr: *const u8, len: usize) -> Option<&'a [u8]> {
    if ptr.is_null() {
        return if len == 0 { Some(&[]) } else { None };
    }
    Some(unsafe { std::slice::from_raw_parts(ptr, len) })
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

/// Builds a draft `.hcpcan` zip directly from raw `HCPD` bytes (symmetric with wasm `file_hcpcan_create_draft`).
///
/// # Safety
/// Input spans must be readable. `out` / `needed` follow `write_out`.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn hcp_file_hcpcan_create_draft(
    document_id_ptr: *const u8,
    document_id_len: usize,
    width: u32,
    height: u32,
    background_ptr: *const u8,
    background_len: usize,
    saved_at_ptr: *const u8,
    saved_at_len: usize,
    head: u64,
    doc_ptr: *const u8,
    doc_len: usize,
    out_ptr: *mut u8,
    out_len: usize,
    needed: *mut usize,
) -> i32 {
    let (Some(document_id), Some(background), Some(saved_at), Some(doc)) = (
        unsafe { read_text(document_id_ptr, document_id_len) },
        unsafe { read_text(background_ptr, background_len) },
        unsafe { read_text(saved_at_ptr, saved_at_len) },
        unsafe { read_bytes(doc_ptr, doc_len) },
    ) else {
        return HCP_BAD_INPUT;
    };
    let Ok(zip) = hcp_file::create_draft_zip_bytes(
        &document_id,
        width,
        height,
        &background,
        &saved_at,
        head,
        doc,
    ) else {
        return HCP_BAD_INPUT;
    };
    unsafe { write_out(&zip, out_ptr, out_len, needed) }
}

/// Binary project save: updates `manifest.json` + replaces `document.hcpd` (and optional `ops.jsonl`) without base64.
/// Pass `head < 0` to keep the existing manifest head; pass `ops_len == 0` to preserve existing `ops.jsonl`.
/// Read [`hcp_file_hcpcan_last_sha256`] for the hash.
///
/// # Safety
/// Input spans must be readable. `out` / `needed` follow `write_out`.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn hcp_file_hcpcan_put_document_bytes(
    existing_zip_ptr: *const u8,
    existing_zip_len: usize,
    document_id_ptr: *const u8,
    document_id_len: usize,
    width: u32,
    height: u32,
    background_ptr: *const u8,
    background_len: usize,
    saved_at_ptr: *const u8,
    saved_at_len: usize,
    head: i64,
    ops_ptr: *const u8,
    ops_len: usize,
    doc_ptr: *const u8,
    doc_len: usize,
    out_ptr: *mut u8,
    out_len: usize,
    needed: *mut usize,
) -> i32 {
    let (Some(existing_zip), Some(document_id), Some(background), Some(saved_at), Some(ops), Some(doc)) = (
        unsafe { read_bytes(existing_zip_ptr, existing_zip_len) },
        unsafe { read_text(document_id_ptr, document_id_len) },
        unsafe { read_text(background_ptr, background_len) },
        unsafe { read_text(saved_at_ptr, saved_at_len) },
        unsafe { read_bytes(ops_ptr, ops_len) },
        unsafe { read_bytes(doc_ptr, doc_len) },
    ) else {
        return HCP_BAD_INPUT;
    };
    let head_override = if head >= 0 { Some(head as u64) } else { None };
    let ops_override = if ops.is_empty() { None } else { Some(ops) };
    let Ok((zip, sha256)) = hcp_file::put_document_bytes(
        existing_zip,
        &document_id,
        width,
        height,
        &background,
        &saved_at,
        head_override,
        ops_override,
        doc,
    ) else {
        if let Ok(mut slot) = HCPCAN_SHA256.lock() {
            slot.clear();
        }
        return HCP_BAD_INPUT;
    };
    if let Ok(mut slot) = HCPCAN_SHA256.lock() {
        *slot = sha256;
    }
    unsafe { write_out(&zip, out_ptr, out_len, needed) }
}

/// Writes the UTF-8 hex SHA-256 of `document.hcpd` from the last [`hcp_file_hcpcan_put_document_bytes`].
///
/// # Safety
/// `out` / `needed` follow `write_out`.
#[no_mangle]
pub unsafe extern "C" fn hcp_file_hcpcan_last_sha256(
    out_ptr: *mut u8,
    out_len: usize,
    needed: *mut usize,
) -> i32 {
    let hash = HCPCAN_SHA256.lock().map(|slot| slot.clone()).unwrap_or_default();
    unsafe { write_out(hash.as_bytes(), out_ptr, out_len, needed) }
}

/// Inflates ONLY `document.hcpd` from a `.hcpcan` archive.
///
/// # Safety
/// Input span must be readable. `out` / `needed` follow `write_out`.
#[no_mangle]
pub unsafe extern "C" fn hcp_file_hcpcan_read_document_bytes(
    zip_ptr: *const u8,
    zip_len: usize,
    out_ptr: *mut u8,
    out_len: usize,
    needed: *mut usize,
) -> i32 {
    let Some(zip) = (unsafe { read_bytes(zip_ptr, zip_len) }) else {
        return HCP_BAD_INPUT;
    };
    let Ok(doc) = hcp_file::read_document_bytes(zip) else {
        return HCP_BAD_INPUT;
    };
    unsafe { write_out(&doc, out_ptr, out_len, needed) }
}

/// Inflates ONLY `ops.jsonl` from a `.hcpcan` archive.
///
/// # Safety
/// Input span must be readable. `out` / `needed` follow `write_out`.
#[no_mangle]
pub unsafe extern "C" fn hcp_file_hcpcan_read_ops_bytes(
    zip_ptr: *const u8,
    zip_len: usize,
    out_ptr: *mut u8,
    out_len: usize,
    needed: *mut usize,
) -> i32 {
    let Some(zip) = (unsafe { read_bytes(zip_ptr, zip_len) }) else {
        return HCP_BAD_INPUT;
    };
    let Ok(ops) = hcp_file::read_ops_bytes(zip) else {
        return HCP_BAD_INPUT;
    };
    unsafe { write_out(&ops, out_ptr, out_len, needed) }
}

/// Inflates ONLY `manifest.json` from a `.hcpcan` archive.
///
/// # Safety
/// Input span must be readable. `out` / `needed` follow `write_out`.
#[no_mangle]
pub unsafe extern "C" fn hcp_file_hcpcan_read_manifest(
    zip_ptr: *const u8,
    zip_len: usize,
    out_ptr: *mut u8,
    out_len: usize,
    needed: *mut usize,
) -> i32 {
    let Some(zip) = (unsafe { read_bytes(zip_ptr, zip_len) }) else {
        return HCP_BAD_INPUT;
    };
    let Ok(manifest) = hcp_file::read_manifest_json(zip) else {
        return HCP_BAD_INPUT;
    };
    unsafe { write_out(manifest.as_bytes(), out_ptr, out_len, needed) }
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

    #[test]
    fn binary_hcpcan_and_frame_thumb_c_abi_round_trip() {
        let doc_id = "ffi-doc";
        let bg = "#ffffff";
        let saved_at = "2026-12-17T14:00:00.000Z";
        let payload = b"HCPD-ffi-payload";
        let ops_jsonl = b"{\"rev\":7,\"parent\":0,\"kind\":\"stroke\",\"timelapse\":true,\"payload\":{}}\n";

        let mut needed = 0usize;
        let st = unsafe {
            hcp_file_hcpcan_put_document_bytes(
                std::ptr::null(),
                0,
                doc_id.as_ptr(),
                doc_id.len(),
                100,
                50,
                bg.as_ptr(),
                bg.len(),
                saved_at.as_ptr(),
                saved_at.len(),
                7,
                ops_jsonl.as_ptr(),
                ops_jsonl.len(),
                payload.as_ptr(),
                payload.len(),
                std::ptr::null_mut(),
                0,
                &mut needed,
            )
        };
        assert_eq!(st, HCP_BUFFER_TOO_SMALL);
        let mut zip = vec![0u8; needed];
        let st = unsafe {
            hcp_file_hcpcan_put_document_bytes(
                std::ptr::null(),
                0,
                doc_id.as_ptr(),
                doc_id.len(),
                100,
                50,
                bg.as_ptr(),
                bg.len(),
                saved_at.as_ptr(),
                saved_at.len(),
                7,
                ops_jsonl.as_ptr(),
                ops_jsonl.len(),
                payload.as_ptr(),
                payload.len(),
                zip.as_mut_ptr(),
                zip.len(),
                &mut needed,
            )
        };
        assert_eq!(st, HCP_OK);

        let mut sha = vec![0u8; 64];
        let mut sha_len = 0usize;
        assert_eq!(
            unsafe { hcp_file_hcpcan_last_sha256(sha.as_mut_ptr(), sha.len(), &mut sha_len) },
            HCP_OK
        );
        assert_eq!(sha_len, 64);

        let mut out_doc = vec![0u8; 64];
        let mut out_doc_len = 0usize;
        assert_eq!(
            unsafe {
                hcp_file_hcpcan_read_document_bytes(
                    zip.as_ptr(),
                    zip.len(),
                    out_doc.as_mut_ptr(),
                    out_doc.len(),
                    &mut out_doc_len,
                )
            },
            HCP_OK
        );
        assert_eq!(&out_doc[..out_doc_len], payload);

        let mut manifest_buf = vec![0u8; 512];
        let mut manifest_len = 0usize;
        assert_eq!(
            unsafe {
                hcp_file_hcpcan_read_manifest(
                    zip.as_ptr(),
                    zip.len(),
                    manifest_buf.as_mut_ptr(),
                    manifest_buf.len(),
                    &mut manifest_len,
                )
            },
            HCP_OK
        );
        let manifest: Value = serde_json::from_slice(&manifest_buf[..manifest_len]).unwrap();
        assert_eq!(manifest["savedAt"], saved_at);
        assert_eq!(manifest["head"], 7);

        let mut out_ops = vec![0u8; 128];
        let mut out_ops_len = 0usize;
        assert_eq!(
            unsafe {
                hcp_file_hcpcan_read_ops_bytes(
                    zip.as_ptr(),
                    zip.len(),
                    out_ops.as_mut_ptr(),
                    out_ops.len(),
                    &mut out_ops_len,
                )
            },
            HCP_OK
        );
        assert_eq!(&out_ops[..out_ops_len], ops_jsonl);

        let mut draft_needed = 0usize;
        assert_eq!(
            unsafe {
                hcp_file_hcpcan_create_draft(
                    doc_id.as_ptr(),
                    doc_id.len(),
                    100,
                    50,
                    bg.as_ptr(),
                    bg.len(),
                    saved_at.as_ptr(),
                    saved_at.len(),
                    7,
                    payload.as_ptr(),
                    payload.len(),
                    std::ptr::null_mut(),
                    0,
                    &mut draft_needed,
                )
            },
            HCP_BUFFER_TOO_SMALL
        );
        assert!(draft_needed > 0);

        // Verify frame thumb C ABI.
        assert_eq!(unsafe { core::hcp_core_open(64, 32, 255, 255, 255) }, HCP_OK);
        let mut thumb_needed = 0usize;
        assert_eq!(
            unsafe { core::hcp_core_frame_thumb(16, std::ptr::null_mut(), 0, &mut thumb_needed) },
            HCP_BUFFER_TOO_SMALL
        );
        assert_eq!(thumb_needed, 8 + 16 * 8 * 4);
        let mut thumb = vec![0u8; thumb_needed];
        assert_eq!(
            unsafe { core::hcp_core_frame_thumb(16, thumb.as_mut_ptr(), thumb.len(), &mut thumb_needed) },
            HCP_OK
        );
        assert_eq!(u32::from_le_bytes(thumb[0..4].try_into().unwrap()), 16);
        assert_eq!(u32::from_le_bytes(thumb[4..8].try_into().unwrap()), 8);
        assert_eq!(&thumb[8..12], &[255, 255, 255, 255]);
    }
}
