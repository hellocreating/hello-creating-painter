// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/// Starts the Tauri v2 mobile application hosting `apps/app-web/dist`.
/// Phase 2 will register native Rust `hcp-ffi` / `Session` commands here.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("error while running HCP Mobile Tauri application");
}
