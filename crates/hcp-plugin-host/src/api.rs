// SPDX-FileCopyrightText: 2026 baitang_bt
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
