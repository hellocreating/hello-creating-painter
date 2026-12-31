// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

//! Native Tauri command forwarders for `hcp-gallery` and `hcp-file`.
//!
//! Eliminates the need to load `hcp_wasm` in mobile WebViews by routing all gallery index
//! state-machine operations and `.hcpcan`/`.abcbru`/`.psd` codecs directly to native Rust
//! on Tokio's blocking pool with raw `tauri::ipc::Response` binary outputs.

use crate::adapter::BinaryInput;

#[tauri::command]
pub async fn hcp_gallery_load(raw: String, now: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || hcp_gallery::load_index_json(&raw, &now))
        .await
        .map_err(|e| format!("task join error: {e}"))
}

#[tauri::command]
pub async fn hcp_gallery_apply(
    index_json: String,
    command_json: String,
    allow_cross: bool,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        hcp_gallery::apply_json(&index_json, &command_json, allow_cross)
    })
    .await
    .map_err(|e| format!("task join error: {e}"))
}

#[tauri::command]
pub async fn hcp_gallery_query(
    index_json: String,
    query_json: String,
    allow_cross: bool,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        hcp_gallery::query_json(&index_json, &query_json, allow_cross)
    })
    .await
    .map_err(|e| format!("task join error: {e}"))
}

#[tauri::command]
pub async fn hcp_file_encode_v0(request_json: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || hcp_file::encode_v0_json(&request_json))
        .await
        .map_err(|e| format!("task join error: {e}"))
}

#[tauri::command]
pub async fn hcp_file_decode_v0(request_json: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || hcp_file::decode_v0_json(&request_json))
        .await
        .map_err(|e| format!("task join error: {e}"))
}

#[tauri::command]
pub async fn hcp_file_encode_v1(request_json: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || hcp_file::encode_v1_json(&request_json))
        .await
        .map_err(|e| format!("task join error: {e}"))
}

#[tauri::command]
pub async fn hcp_file_decode_v1(request_json: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || hcp_file::decode_v1_json(&request_json))
        .await
        .map_err(|e| format!("task join error: {e}"))
}

#[tauri::command]
pub async fn hcp_file_encode_abcbru(request_json: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || hcp_file::encode_abcbru_json(&request_json))
        .await
        .map_err(|e| format!("task join error: {e}"))
}

#[tauri::command]
pub async fn hcp_file_decode_abcbru(text: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || hcp_file::decode_abcbru_json(&text))
        .await
        .map_err(|e| format!("task join error: {e}"))
}

#[tauri::command]
pub async fn hcp_file_hcpcan(request_json: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || hcp_file::hcpcan_json(&request_json))
        .await
        .map_err(|e| format!("task join error: {e}"))
}

#[tauri::command]
pub async fn hcp_file_hcpcan_create_draft(
    doc_id: String,
    width: u32,
    height: u32,
    background: String,
    saved_at: String,
    head: u64,
    hcpd_bytes: BinaryInput,
) -> Result<tauri::ipc::Response, String> {
    let zip = tauri::async_runtime::spawn_blocking(move || {
        let hcpd = hcpd_bytes.decode()?;
        hcp_file::create_draft_zip_bytes(
            &doc_id,
            width,
            height,
            &background,
            &saved_at,
            head,
            &hcpd,
        )
    })
    .await
    .map_err(|e| format!("task join error: {e}"))??;
    Ok(tauri::ipc::Response::new(zip))
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn hcp_file_hcpcan_put_document_bytes(
    existing_zip: Option<BinaryInput>,
    doc_id: String,
    width: u32,
    height: u32,
    background: String,
    saved_at: String,
    head: Option<u64>,
    ops_bytes: Option<BinaryInput>,
    hcpd_bytes: BinaryInput,
) -> Result<tauri::ipc::Response, String> {
    let packed = tauri::async_runtime::spawn_blocking(move || {
        let existing = match existing_zip {
            Some(b) => b.decode()?,
            None => Vec::new(),
        };
        let ops = match ops_bytes {
            Some(b) => b.decode()?,
            None => Vec::new(),
        };
        let hcpd = hcpd_bytes.decode()?;
        let ops_slice = (!ops.is_empty()).then_some(ops.as_slice());
        let (zip, doc_sha256) = hcp_file::put_document_bytes(
            &existing,
            &doc_id,
            width,
            height,
            &background,
            &saved_at,
            head,
            ops_slice,
            &hcpd,
        )?;
        let sha_bytes = doc_sha256.as_bytes();
        if sha_bytes.len() != 64 {
            return Err("unexpected doc_sha256 length".to_string());
        }
        let mut out = Vec::with_capacity(64 + zip.len());
        out.extend_from_slice(sha_bytes);
        out.extend_from_slice(&zip);
        Ok::<Vec<u8>, String>(out)
    })
    .await
    .map_err(|e| format!("task join error: {e}"))??;
    Ok(tauri::ipc::Response::new(packed))
}

#[tauri::command]
pub async fn hcp_file_hcpcan_read_document_bytes(
    zip: BinaryInput,
) -> Result<tauri::ipc::Response, String> {
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        let zip_bytes = zip.decode()?;
        hcp_file::read_document_bytes(&zip_bytes)
    })
    .await
    .map_err(|e| format!("task join error: {e}"))??;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
pub async fn hcp_file_hcpcan_read_manifest(zip: BinaryInput) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let zip_bytes = zip.decode()?;
        hcp_file::read_manifest_json(&zip_bytes)
    })
    .await
    .map_err(|e| format!("task join error: {e}"))?
}

#[tauri::command]
pub async fn hcp_file_hcpcan_read_ops_bytes(
    zip: BinaryInput,
) -> Result<tauri::ipc::Response, String> {
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        let zip_bytes = zip.decode()?;
        hcp_file::read_ops_bytes(&zip_bytes)
    })
    .await
    .map_err(|e| format!("task join error: {e}"))??;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
pub async fn hcp_file_hcpcan_put_audio_asset_bytes(
    existing_zip: BinaryInput,
    asset_path: String,
    bytes: BinaryInput,
) -> Result<tauri::ipc::Response, String> {
    let updated = tauri::async_runtime::spawn_blocking(move || {
        let zip_bytes = existing_zip.decode()?;
        let audio = bytes.decode()?;
        hcp_file::put_audio_asset_bytes(&zip_bytes, &asset_path, &audio)
    })
    .await
    .map_err(|e| format!("task join error: {e}"))??;
    Ok(tauri::ipc::Response::new(updated))
}

#[tauri::command]
pub async fn hcp_file_hcpcan_remove_audio_asset_bytes(
    existing_zip: BinaryInput,
) -> Result<tauri::ipc::Response, String> {
    let updated = tauri::async_runtime::spawn_blocking(move || {
        let zip_bytes = existing_zip.decode()?;
        hcp_file::remove_audio_asset_bytes(&zip_bytes)
    })
    .await
    .map_err(|e| format!("task join error: {e}"))??;
    Ok(tauri::ipc::Response::new(updated))
}

#[tauri::command]
pub async fn hcp_file_hcpcan_read_audio_asset_bytes(
    zip: BinaryInput,
    asset_path: Option<String>,
) -> Result<tauri::ipc::Response, String> {
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        let zip_bytes = zip.decode()?;
        let path_opt = asset_path.as_deref().filter(|s| !s.is_empty());
        hcp_file::read_audio_asset_bytes(&zip_bytes, path_opt)
            .map(|opt| opt.map(|(_, bytes)| bytes).unwrap_or_default())
    })
    .await
    .map_err(|e| format!("task join error: {e}"))??;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
pub async fn hcp_file_psd(request_json: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || hcp_file::psd_json(&request_json))
        .await
        .map_err(|e| format!("task join error: {e}"))
}

#[tauri::command]
pub async fn hcp_file_psd_to_hcpd(bytes: BinaryInput) -> Result<tauri::ipc::Response, String> {
    let hcpd = tauri::async_runtime::spawn_blocking(move || {
        let psd_bytes = bytes.decode()?;
        hcp_file::psd_to_hcpd(&psd_bytes)
    })
    .await
    .map_err(|e| format!("task join error: {e}"))??;
    Ok(tauri::ipc::Response::new(hcpd))
}
