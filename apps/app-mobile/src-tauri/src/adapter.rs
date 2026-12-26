// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Single-point mobile platform adapter wiring `hcp-platform-api` into Tauri v2.
//!
//! All storage and lifecycle operations go through [`PlatformHost`] (`FsByteStore` +
//! `SafeAreaInsets`) instead of duplicating filesystem or key-encoding logic in the shell.

use std::sync::Mutex;

use hcp_platform_api::fs_store::FsByteStore;
use hcp_platform_api::{PlatformHost, SafeAreaInsets, StoredBytes, StoredIndex};
use tauri::State;

/// Managed state holding the single [`PlatformHost`] instance for the mobile process.
pub struct MobileAdapterState {
    pub host: PlatformHost,
    pub safe_insets: Mutex<SafeAreaInsets>,
}

impl MobileAdapterState {
    /// Initializes the mobile platform host rooted at `<app_data_dir>/hcp`.
    pub fn open(store_root: std::path::PathBuf) -> Result<Self, String> {
        let fs_store = FsByteStore::open(store_root).map_err(|e| e.to_string())?;
        Ok(Self {
            host: PlatformHost::new(Box::new(fs_store)),
            safe_insets: Mutex::new(SafeAreaInsets::default()),
        })
    }
}

/// Reads the library index JSON via `hcp_platform_api::ByteStore`.
#[tauri::command]
pub fn hcp_store_read_index(state: State<'_, MobileAdapterState>) -> Result<Option<StoredIndex>, String> {
    state.host.store.read_index().map_err(|e| e.to_string())
}

/// Writes the library index JSON via `hcp_platform_api::ByteStore` and returns `rev + 1`.
#[tauri::command]
pub fn hcp_store_write_index(
    state: State<'_, MobileAdapterState>,
    json: String,
    rev: u64,
) -> Result<u64, String> {
    state.host.store.write_index(&json, rev).map_err(|e| e.to_string())
}

/// Reads one blob by logical key via `hcp_platform_api::ByteStore`.
#[tauri::command]
pub fn hcp_store_read(
    state: State<'_, MobileAdapterState>,
    key: String,
) -> Result<Option<StoredBytes>, String> {
    state.host.store.read_blob(&key).map_err(|e| e.to_string())
}

/// Writes one blob by logical key via `hcp_platform_api::ByteStore` and returns `rev + 1`.
#[tauri::command]
pub fn hcp_store_write(
    state: State<'_, MobileAdapterState>,
    key: String,
    bytes: Vec<u8>,
    rev: u64,
) -> Result<u64, String> {
    state
        .host
        .store
        .write_blob(&key, &bytes, rev)
        .map_err(|e| e.to_string())
}

/// Deletes one blob by logical key via `hcp_platform_api::ByteStore`.
#[tauri::command]
pub fn hcp_store_delete(state: State<'_, MobileAdapterState>, key: String) -> Result<(), String> {
    state.host.store.delete_blob(&key).map_err(|e| e.to_string())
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
