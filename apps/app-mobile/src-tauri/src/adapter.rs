// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

//! Single-point mobile platform adapter wiring `hcp-platform-api` into Tauri v2.
//!
//! All storage and lifecycle operations go through [`PlatformHost`] (`FsByteStore` +
//! `SafeAreaInsets`) instead of duplicating filesystem or key-encoding logic in the shell.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use hcp_platform_api::fs_store::FsByteStore;
use hcp_platform_api::{PlatformHost, SafeAreaInsets, StoredIndex};
use serde::Deserialize;
use tauri::State;

/// Binary input payload accepted by mobile Tauri commands.
///
/// Android's `WebMessageListener` serializes JS payloads as JSON, so passing large
/// `Uint8Array`s via `Array.from(...)` creates millions of boxed JSON integers.
/// Callers can pass compact base64 strings (`Base64("")` -> `vec![]`) while legacy
/// array callers (`Bytes(Vec<u8>)`) remain compatible.
#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
pub enum BinaryInput {
    Base64(String),
    Bytes(Vec<u8>),
}

impl BinaryInput {
    /// Decodes the binary input; should be called inside `spawn_blocking`.
    pub fn decode(self) -> Result<Vec<u8>, String> {
        match self {
            Self::Base64(s) => {
                if s.is_empty() {
                    return Ok(Vec::new());
                }
                STANDARD
                    .decode(s.as_bytes())
                    .map_err(|e| format!("invalid base64 payload: {e}"))
            }
            Self::Bytes(v) => Ok(v),
        }
    }
}

/// Managed state holding the single [`PlatformHost`] instance for the mobile process.
pub struct MobileAdapterState {
    pub host: Arc<PlatformHost>,
    pub safe_insets: Mutex<SafeAreaInsets>,
    pub draft_epochs: Arc<Mutex<HashMap<String, u64>>>,
    pub draft_write_lock: Arc<Mutex<()>>,
}

impl MobileAdapterState {
    /// Initializes the mobile platform host rooted at `<app_data_dir>/hcp`.
    pub fn open(store_root: std::path::PathBuf) -> Result<Self, String> {
        let fs_store = FsByteStore::open(store_root).map_err(|e| e.to_string())?;
        Ok(Self {
            host: Arc::new(PlatformHost::new(Box::new(fs_store))),
            safe_insets: Mutex::new(SafeAreaInsets::default()),
            draft_epochs: Arc::new(Mutex::new(HashMap::new())),
            draft_write_lock: Arc::new(Mutex::new(())),
        })
    }
}

pub fn current_epoch_in(epochs: &Mutex<HashMap<String, u64>>, doc_id: &str) -> u64 {
    epochs
        .lock()
        .ok()
        .and_then(|map| map.get(doc_id).copied())
        .unwrap_or(0)
}

pub fn bump_epoch_in(epochs: &Mutex<HashMap<String, u64>>, doc_id: &str) -> u64 {
    if let Ok(mut map) = epochs.lock() {
        let entry = map.entry(doc_id.to_string()).or_insert(0);
        *entry = entry.wrapping_add(1);
        *entry
    } else {
        0
    }
}

fn draft_doc_id_from_key(key: &str) -> Option<&str> {
    let rest = key.strip_prefix("draft/")?;
    if rest.is_empty() || rest.contains('/') {
        return None;
    }
    Some(rest)
}

/// Reads the library index JSON via `hcp_platform_api::ByteStore`.
#[tauri::command]
pub async fn hcp_store_read_index(
    state: State<'_, MobileAdapterState>,
) -> Result<Option<StoredIndex>, String> {
    let host = state.host.clone();
    tauri::async_runtime::spawn_blocking(move || host.store.read_index().map_err(|e| e.to_string()))
        .await
        .map_err(|e| format!("task join error: {e}"))?
}

/// Writes the library index JSON via `hcp_platform_api::ByteStore` and returns `rev + 1`.
#[tauri::command]
pub async fn hcp_store_write_index(
    state: State<'_, MobileAdapterState>,
    json: String,
    rev: u64,
) -> Result<u64, String> {
    let host = state.host.clone();
    tauri::async_runtime::spawn_blocking(move || {
        host.store.write_index(&json, rev).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("task join error: {e}"))?
}

/// Reads one blob by logical key via `hcp_platform_api::ByteStore`, returning raw bytes
/// via `tauri::ipc::Response`: 0 bytes if `None`, or `[8-byte u64 LE rev][raw bytes]`.
#[tauri::command]
pub async fn hcp_store_read(
    state: State<'_, MobileAdapterState>,
    key: String,
) -> Result<tauri::ipc::Response, String> {
    let host = state.host.clone();
    let payload = tauri::async_runtime::spawn_blocking(move || {
        let Some(stored) = host.store.read_blob(&key).map_err(|e| e.to_string())? else {
            return Ok(Vec::new());
        };
        let mut out = Vec::with_capacity(8 + stored.bytes.len());
        out.extend_from_slice(&stored.rev.to_le_bytes());
        out.extend_from_slice(&stored.bytes);
        Ok::<Vec<u8>, String>(out)
    })
    .await
    .map_err(|e| format!("task join error: {e}"))??;
    Ok(tauri::ipc::Response::new(payload))
}

/// Writes one blob by logical key via `hcp_platform_api::ByteStore` and returns `rev + 1`.
#[tauri::command]
pub async fn hcp_store_write(
    state: State<'_, MobileAdapterState>,
    key: String,
    bytes: BinaryInput,
    rev: u64,
) -> Result<u64, String> {
    let host = state.host.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let decoded = bytes.decode()?;
        host.store
            .write_blob(&key, &decoded, rev)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("task join error: {e}"))?
}

/// Deletes one blob by logical key via `hcp_platform_api::ByteStore`.
#[tauri::command]
pub async fn hcp_store_delete(
    state: State<'_, MobileAdapterState>,
    key: String,
) -> Result<(), String> {
    let host = state.host.clone();
    let draft_epochs = state.draft_epochs.clone();
    let draft_write_lock = state.draft_write_lock.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(doc_id) = draft_doc_id_from_key(&key) {
            let _guard = draft_write_lock
                .lock()
                .map_err(|_| "draft write lock poisoned".to_string())?;
            bump_epoch_in(&draft_epochs, doc_id);
            return host.store.delete_blob(&key).map_err(|e| e.to_string());
        }
        host.store.delete_blob(&key).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("task join error: {e}"))?
}

/// Returns the latest native safe-area insets recorded by the mobile host.
#[tauri::command]
pub fn hcp_platform_get_safe_insets(state: State<'_, MobileAdapterState>) -> SafeAreaInsets {
    state
        .safe_insets
        .lock()
        .map(|g| *g)
        .unwrap_or_default()
}

/// Applies native OS status-bar visibility on the mobile host window (Procreate-style immersive mode).
#[allow(unused_variables)]
pub fn apply_mobile_status_bar_hidden(app: &tauri::AppHandle, hidden: bool) {
    #[cfg(target_os = "ios")]
    {
        use std::ffi::{c_char, c_void};
        use tauri::Manager;

        extern "C" {
            fn sel_registerName(name: *const c_char) -> *const c_void;
            fn objc_msgSend();
        }

        if let Some(win) = app.get_webview_window("main") {
            let _ = win.with_webview(move |webview| unsafe {
                let vc = webview.view_controller();
                if vc.is_null() {
                    return;
                }
                let set_sel = sel_registerName(c"setPrefersStatusBarHidden:".as_ptr());
                let upd_sel = sel_registerName(c"setNeedsStatusBarAppearanceUpdate".as_ptr());
                let send_bool: unsafe extern "C" fn(*mut c_void, *const c_void, i8) =
                    std::mem::transmute(objc_msgSend as *const ());
                let send_void: unsafe extern "C" fn(*mut c_void, *const c_void) =
                    std::mem::transmute(objc_msgSend as *const ());
                send_bool(vc, set_sel, if hidden { 1 } else { 0 });
                send_void(vc, upd_sel);
            });
        }
    }
}

/// Runtime command allowing UI settings to toggle native status-bar visibility via `AppLifecyclePort`.
#[tauri::command]
pub fn hcp_platform_set_status_bar_hidden(app: tauri::AppHandle, hidden: bool) {
    apply_mobile_status_bar_hidden(&app, hidden);
}

/// Sanitizes an exported file name and picks a non-colliding path inside `dir`.
fn resolve_unique_download_path(dir: &std::path::Path, suggested_name: &str) -> std::path::PathBuf {
    let raw_name = std::path::Path::new(suggested_name)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("export.bin");
    let clean_name: String = raw_name
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '\0' => '_',
            _ => c,
        })
        .collect();
    let base_name = if clean_name.trim().is_empty() {
        "export.bin"
    } else {
        clean_name.trim()
    };

    let candidate = dir.join(base_name);
    if !candidate.exists() {
        return candidate;
    }

    let path_obj = std::path::Path::new(base_name);
    let stem = path_obj
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("export");
    let ext = path_obj.extension().and_then(|s| s.to_str());
    for idx in 1..10_000u32 {
        let numbered = match ext {
            Some(e) if !e.is_empty() => format!("{stem} ({idx}).{e}"),
            _ => format!("{stem} ({idx})"),
        };
        let next = dir.join(numbered);
        if !next.exists() {
            return next;
        }
    }
    dir.join(format!("{stem}-export"))
}

/// Desktop / Tauri fallback `FileDialogPort::save_file` writing exported bytes to the OS Downloads folder.
#[tauri::command]
pub async fn hcp_platform_save_file(
    app: tauri::AppHandle,
    suggested_name: String,
    bytes: BinaryInput,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        use tauri::Manager;
        let decoded = bytes.decode()?;
        let download_dir = app
            .path()
            .download_dir()
            .or_else(|_| app.path().document_dir())
            .or_else(|_| app.path().app_data_dir())
            .map_err(|e| format!("failed to resolve export directory: {e}"))?;
        std::fs::create_dir_all(&download_dir)
            .map_err(|e| format!("failed to create export directory: {e}"))?;
        let dest = resolve_unique_download_path(&download_dir, &suggested_name);
        std::fs::write(&dest, &decoded)
            .map_err(|e| format!("failed to write exported file {}: {e}", dest.display()))?;
        Ok(dest.to_string_lossy().into_owned())
    })
    .await
    .map_err(|e| format!("task join error: {e}"))?
}
