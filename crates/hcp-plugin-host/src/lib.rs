// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

//! Plugin package inspection and the sandboxed Lua host.
//! Manifest checks never execute plugin code. Activation is a separate step.

mod api;
mod host;
mod lua_vm;
mod manifest;
mod package;
mod shell;

pub use api::{
    activate_json, brushes_json, commands_json, deactivate_json, enabled_json, event_json, export_json, formats_json,
    import_json, inspect_json, panel_event_json, panels_json, pointer_json, probe_json, rails_json, run_json,
    samples_json, task_item_json, tools_json,
};
pub use host::{
    ActivateRequest, PluginHost, RegisteredBrush, RegisteredCommand, RegisteredFormat, RegisteredPanel, RegisteredRail,
    RegisteredTool,
};
pub use manifest::{inspect_manifest, permission_label, HostError, Manifest, HOST_API};
pub use shell::{
    memory_audio_ops, memory_cancel_task, memory_created_docs, memory_fill_quota, memory_layer_count,
    memory_linked_cel_count, memory_marker_count, memory_opened_panel, memory_selected_tool, memory_set_animation,
    memory_stroke_samples, memory_tag_count, memory_undo_depth, package_file_bytes, reset_memory_shell, set_shell,
};

/// Reads one `.hcp-plugin` or `.zip` and returns the checked manifest as JSON.
/// Does not run `main.lua`.
pub fn inspect_package_json(bytes: &[u8]) -> String {
    match package::read_package(bytes).and_then(|pkg| inspect_manifest(&pkg.manifest_json).map(|manifest| (pkg, manifest))) {
        Ok((_, manifest)) => serde_json::json!({ "ok": true, "manifest": manifest }).to_string(),
        Err(error) => serde_json::json!({ "ok": false, "error": error.message }).to_string(),
    }
}
