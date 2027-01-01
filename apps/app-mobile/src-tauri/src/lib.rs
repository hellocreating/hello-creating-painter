// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

mod adapter;
mod gallery_file;
mod native_canvas;
mod plugin_host;

use adapter::MobileAdapterState;
use native_canvas::NativeCanvasController;
use plugin_host::NativePluginHostState;
use tauri::Manager;

/// Starts the Tauri v2 mobile application and wires the single-point `hcp-platform-api` host
/// together with the zero-WebView native canvas controller (`hcp-brush::Session`).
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
            let plugin_state = NativePluginHostState::spawn(app.handle().clone())?;
            app.manage(state);
            app.manage(plugin_state);
            app.manage(NativeCanvasController::global());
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
            native_canvas::hcp_native_canvas_is_available,
            native_canvas::hcp_native_canvas_set_active,
            native_canvas::hcp_native_canvas_open,
            native_canvas::hcp_native_canvas_set_viewport,
            native_canvas::hcp_native_canvas_set_brush,
            native_canvas::hcp_native_canvas_undo,
            native_canvas::hcp_native_canvas_redo,
            native_canvas::hcp_native_canvas_export_draft,
            native_canvas::hcp_native_canvas_export_state,
            native_canvas::hcp_native_canvas_export_composite_png,
            native_canvas::hcp_native_canvas_export_thumb_png,
            native_canvas::hcp_native_canvas_import_state,
            native_canvas::hcp_native_canvas_layer,
            native_canvas::hcp_native_canvas_animation,
            native_canvas::hcp_native_canvas_animation_json,
            native_canvas::hcp_native_canvas_history_state,
            native_canvas::hcp_native_canvas_selection,
            native_canvas::hcp_native_canvas_quick_shape,
            native_canvas::hcp_native_canvas_set_plugin_tool_active,
            native_canvas::hcp_native_canvas_plugin_doc,
            native_canvas::hcp_native_canvas_set_tool_options,
            native_canvas::hcp_native_canvas_autosave_draft,
            native_canvas::hcp_native_canvas_save_project,
            native_canvas::hcp_native_canvas_load_open_meta,
            native_canvas::hcp_native_canvas_import_stored,
            native_canvas::hcp_native_canvas_read_stored_audio,
            gallery_file::hcp_gallery_load,
            gallery_file::hcp_gallery_apply,
            gallery_file::hcp_gallery_query,
            gallery_file::hcp_file_encode_v0,
            gallery_file::hcp_file_decode_v0,
            gallery_file::hcp_file_encode_v1,
            gallery_file::hcp_file_decode_v1,
            gallery_file::hcp_file_encode_abcbru,
            gallery_file::hcp_file_decode_abcbru,
            gallery_file::hcp_file_hcpcan,
            gallery_file::hcp_file_hcpcan_create_draft,
            gallery_file::hcp_file_hcpcan_put_document_bytes,
            gallery_file::hcp_file_hcpcan_read_document_bytes,
            gallery_file::hcp_file_hcpcan_read_manifest,
            gallery_file::hcp_file_hcpcan_read_ops_bytes,
            gallery_file::hcp_file_hcpcan_put_audio_asset_bytes,
            gallery_file::hcp_file_hcpcan_remove_audio_asset_bytes,
            gallery_file::hcp_file_hcpcan_read_audio_asset_bytes,
            gallery_file::hcp_file_psd,
            gallery_file::hcp_file_psd_to_hcpd,
            plugin_host::hcp_plugin_call,
            plugin_host::hcp_plugin_shell_reply,
        ])
        .run(tauri::generate_context!())
        .expect("error while running HCP Mobile Tauri application");
}
