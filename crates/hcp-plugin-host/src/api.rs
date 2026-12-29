// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

//! JSON entry points shared by the wasm shell and tests.

use std::cell::RefCell;

use crate::host::{ActivateRequest, PluginHost};
use crate::inspect_package_json;
use crate::manifest::permission_label;

thread_local! {
    static HOST: RefCell<PluginHost> = RefCell::new(PluginHost::new());
}

/// Inspects a package and adds permission sentences for the confirm page.
pub fn inspect_json(bytes: &[u8]) -> String {
    let raw = inspect_package_json(bytes);
    let Ok(mut value) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return raw;
    };
    if value.get("ok").and_then(|flag| flag.as_bool()) != Some(true) {
        return raw;
    }
    let labels: Vec<String> = value
        .pointer("/manifest/permissions")
        .and_then(|item| item.as_array())
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.as_str())
                .map(permission_label)
                .collect()
        })
        .unwrap_or_default();
    value["permissionLabels"] = serde_json::json!(labels);
    value.to_string()
}

/// Activates one package. `granted_json` is a JSON string array.
pub fn activate_json(bytes: &[u8], granted_json: &str) -> String {
    let granted: Vec<String> = serde_json::from_str(granted_json).unwrap_or_default();
    HOST.with(|host| {
        let mut host = host.borrow_mut();
        match host.activate(ActivateRequest {
            bytes,
            granted: &granted,
        }) {
            Ok(manifest) => {
                let commands = host.commands(&manifest.id);
                serde_json::json!({ "ok": true, "id": manifest.id, "commands": commands }).to_string()
            }
            Err(error) => serde_json::json!({ "ok": false, "error": error.message }).to_string(),
        }
    })
}

/// Deactivates one plugin id.
pub fn deactivate_json(id: &str) -> String {
    HOST.with(|host| host.borrow_mut().deactivate(id));
    serde_json::json!({ "ok": true }).to_string()
}

/// Lists commands registered by one active plugin.
pub fn commands_json(id: &str) -> String {
    let commands = HOST.with(|host| host.borrow().commands(id));
    serde_json::json!({ "ok": true, "commands": commands }).to_string()
}

/// Lists left-rail buttons registered by one active plugin.
pub fn rails_json(id: &str) -> String {
    let rails = HOST.with(|host| host.borrow().rails(id));
    serde_json::json!({ "ok": true, "rails": rails }).to_string()
}

/// Runs one registered command and returns whether it succeeded.
pub fn run_json(plugin_id: &str, command_id: &str) -> String {
    HOST.with(|host| match host.borrow_mut().run_command(plugin_id, command_id) {
        Ok(()) => serde_json::json!({ "ok": true }).to_string(),
        Err(error) => serde_json::json!({ "ok": false, "error": error.message }).to_string(),
    })
}

/// Reports whether one command's `enabled` callback currently allows it.
pub fn enabled_json(plugin_id: &str, command_id: &str) -> String {
    let enabled = HOST.with(|host| host.borrow().command_enabled(plugin_id, command_id));
    serde_json::json!({ "ok": true, "enabled": enabled }).to_string()
}

/// Lists tools registered by one active plugin.
pub fn tools_json(id: &str) -> String {
    let tools = HOST.with(|host| host.borrow().tools(id));
    serde_json::json!({ "ok": true, "tools": tools }).to_string()
}

/// Lists importers and exporters registered by one active plugin.
pub fn formats_json(id: &str) -> String {
    let formats = HOST.with(|host| host.borrow().formats(id));
    serde_json::json!({ "ok": true, "formats": formats }).to_string()
}

/// Delivers one pointer sample to a plugin tool.
pub fn pointer_json(plugin_id: &str, tool_id: &str, sample_json: &str) -> String {
    HOST.with(|host| match host.borrow_mut().pointer(plugin_id, tool_id, sample_json) {
        Ok(()) => serde_json::json!({ "ok": true }).to_string(),
        Err(error) => serde_json::json!({ "ok": false, "error": error.message }).to_string(),
    })
}

/// Scores one importer. `header_json` is the probe payload.
pub fn probe_json(plugin_id: &str, importer_id: &str, header_json: &str) -> String {
    HOST.with(|host| match host.borrow().probe(plugin_id, importer_id, header_json) {
        Ok(score) => serde_json::json!({ "ok": true, "score": score }).to_string(),
        Err(error) => serde_json::json!({ "ok": false, "error": error.message }).to_string(),
    })
}

/// Runs one importer. `data_json` is a JSON array of bytes.
pub fn import_json(plugin_id: &str, importer_id: &str, data_json: &str) -> String {
    HOST.with(|host| match host.borrow_mut().import_format(plugin_id, importer_id, data_json) {
        Ok(()) => serde_json::json!({ "ok": true }).to_string(),
        Err(error) => serde_json::json!({ "ok": false, "error": error.message }).to_string(),
    })
}

/// Runs one exporter and returns the written bytes.
pub fn export_json(plugin_id: &str, exporter_id: &str) -> String {
    HOST.with(|host| match host.borrow_mut().export_format(plugin_id, exporter_id) {
        Ok(bytes) => serde_json::json!({ "ok": true, "bytes": serde_json::from_str::<serde_json::Value>(&bytes).unwrap_or(serde_json::json!([])) }).to_string(),
        Err(error) => serde_json::json!({ "ok": false, "error": error.message }).to_string(),
    })
}

/// Delivers one stroke-sample batch to a subscribed plugin.
pub fn samples_json(plugin_id: &str, batch_json: &str) -> String {
    HOST.with(|host| match host.borrow_mut().deliver_samples(plugin_id, batch_json) {
        Ok(()) => serde_json::json!({ "ok": true }).to_string(),
        Err(error) => serde_json::json!({ "ok": false, "error": error.message }).to_string(),
    })
}

/// Lists panels registered by one active plugin.
pub fn panels_json(id: &str) -> String {
    let panels = HOST.with(|host| host.borrow().panels(id));
    serde_json::json!({ "ok": true, "panels": panels }).to_string()
}

/// Delivers one panel control event.
pub fn panel_event_json(plugin_id: &str, panel_id: &str, event_json: &str) -> String {
    HOST.with(|host| match host.borrow_mut().panel_event(plugin_id, panel_id, event_json) {
        Ok(()) => serde_json::json!({ "ok": true }).to_string(),
        Err(error) => serde_json::json!({ "ok": false, "error": error.message }).to_string(),
    })
}

/// Delivers one subscribed event. `result` is `cancel` when `command.before` cancels.
pub fn event_json(plugin_id: &str, name: &str, payload_json: &str) -> String {
    HOST.with(|host| match host.borrow_mut().deliver_event(plugin_id, name, payload_json) {
        Ok(result) => serde_json::json!({ "ok": true, "result": result }).to_string(),
        Err(error) => serde_json::json!({ "ok": false, "error": error.message }).to_string(),
    })
}

/// Runs one stored task item.
pub fn task_item_json(plugin_id: &str, index: u32) -> String {
    HOST.with(|host| match host.borrow_mut().task_item(plugin_id, index) {
        Ok(()) => serde_json::json!({ "ok": true }).to_string(),
        Err(error) => serde_json::json!({ "ok": false, "error": error.message }).to_string(),
    })
}

/// Returns brush packs contributed by one active plugin.
pub fn brushes_json(id: &str) -> String {
    let brushes = HOST.with(|host| host.borrow().brushes(id));
    let packs: Vec<serde_json::Value> = brushes
        .into_iter()
        .map(|brush| {
            serde_json::json!({
                "id": brush.id,
                "path": brush.path,
                "bytes": brush.bytes,
            })
        })
        .collect();
    serde_json::json!({ "ok": true, "brushes": packs }).to_string()
}
