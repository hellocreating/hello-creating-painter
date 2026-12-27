// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

mod adapter;

use adapter::MobileAdapterState;
use tauri::Manager;

/// Starts the Tauri v2 mobile application and wires the single-point `hcp-platform-api` host.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let root = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("failed to resolve app_data_dir: {e}"))?
                .join("hcp");
            let state = MobileAdapterState::open(root)?;
            app.manage(state);
            adapter::apply_mobile_status_bar_hidden(app.handle(), true);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            adapter::hcp_store_read_index,
            adapter::hcp_store_write_index,
            adapter::hcp_store_read,
            adapter::hcp_store_write,
            adapter::hcp_store_delete,
            adapter::hcp_platform_get_safe_insets,
            adapter::hcp_platform_set_status_bar_hidden,
            adapter::hcp_platform_save_file,
        ])
        .run(tauri::generate_context!())
        .expect("error while running HCP Mobile Tauri application");
}
