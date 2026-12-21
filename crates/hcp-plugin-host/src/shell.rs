// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Shell callbacks for document edits, dialogs, and plugin storage.
//! Native tests use the in-memory shell. The web shell is installed by `hcp-wasm`.

use std::cell::RefCell;
use std::collections::BTreeMap;

use serde_json::{json, Value};

/// One request from a running plugin. The shell returns a JSON object.
pub type ShellFn = fn(&str) -> String;

thread_local! {
    static SHELL: RefCell<Option<ShellFn>> = const { RefCell::new(None) };
    static MEMORY: RefCell<MemoryShell> = RefCell::new(MemoryShell::new());
}

/// Sends one shell request. Without an installed shell, the memory shell answers.
pub fn call_shell(request: &str) -> String {
    let installed = SHELL.with(|slot| *slot.borrow());
    if let Some(shell) = installed {
        return shell(request);
    }
    MEMORY.with(|shell| shell.borrow_mut().handle(request))
}

/// Installs the shell used by the current thread. `None` restores the memory shell.
pub fn set_shell(shell: Option<ShellFn>) {
    SHELL.with(|slot| *slot.borrow_mut() = shell);
}

/// Clears the memory document. Tests call this before activating a plugin.
pub fn reset_memory_shell() {
    MEMORY.with(|shell| *shell.borrow_mut() = MemoryShell::new());
}

/// Layer count currently held by the memory shell.
pub fn memory_layer_count() -> usize {
    MEMORY.with(|shell| shell.borrow().layers.len())
}

/// Undo steps recorded by the memory shell.
pub fn memory_undo_depth() -> usize {
    MEMORY.with(|shell| shell.borrow().undo.len())
}

struct MemoryShell {
    layers: Vec<String>,
    undo: Vec<Vec<String>>,
    redo: Vec<Vec<String>>,
    txn: Option<Vec<String>>,
    txn_depth: u32,
    preferences: BTreeMap<String, Value>,
    plugin_data: BTreeMap<String, Value>,
    next_id: u32,
    dialog_ok: bool,
}

impl MemoryShell {
    fn new() -> Self {
        Self {
            layers: vec!["layer-1".into()],
            undo: Vec::new(),
            redo: Vec::new(),
            txn: None,
            txn_depth: 0,
            preferences: BTreeMap::new(),
            plugin_data: BTreeMap::new(),
            next_id: 2,
            dialog_ok: true,
        }
    }

    fn handle(&mut self, request: &str) -> String {
        let value: Value = serde_json::from_str(request).unwrap_or(json!({}));
        let op = value.get("op").and_then(Value::as_str).unwrap_or("");
        match op {
            "document.snapshot" => ok(json!({
                "layers": self.layers,
                "active": self.layers.last(),
                "width": 8,
                "height": 8,
            })),
            "transaction.begin" => {
                if self.txn_depth == 0 {
                    self.txn = Some(self.layers.clone());
                }
                self.txn_depth += 1;
                ok(json!({}))
            }
            "transaction.commit" => {
                if self.txn_depth > 0 {
                    self.txn_depth -= 1;
                }
                if self.txn_depth == 0 {
                    if let Some(before) = self.txn.take() {
                        if before != self.layers {
                            self.undo.push(before);
                            self.redo.clear();
                        }
                    }
                }
                ok(json!({}))
            }
            "transaction.rollback" => {
                if let Some(before) = self.txn.take() {
                    self.layers = before;
                }
                self.txn_depth = 0;
                ok(json!({}))
            }
            "layer.new" => {
                let id = format!("layer-{}", self.next_id);
                self.next_id += 1;
                self.layers.push(id.clone());
                ok(json!({ "id": id }))
            }
            "layer.delete" => {
                let id = value.get("id").and_then(Value::as_str).unwrap_or("");
                if self.layers.len() <= 1 {
                    return err("不能删除最后一层");
                }
                self.layers.retain(|layer| layer != id);
                ok(json!({}))
            }
            "layer.duplicate" => {
                let id = format!("layer-{}", self.next_id);
                self.next_id += 1;
                self.layers.push(id.clone());
                ok(json!({ "id": id }))
            }
            "layer.merge_down" => {
                if self.layers.len() > 1 {
                    self.layers.pop();
                }
                ok(json!({}))
            }
            "document.undo" => {
                if let Some(before) = self.undo.pop() {
                    self.redo.push(self.layers.clone());
                    self.layers = before;
                }
                ok(json!({}))
            }
            "document.redo" => {
                if let Some(after) = self.redo.pop() {
                    self.undo.push(self.layers.clone());
                    self.layers = after;
                }
                ok(json!({}))
            }
            "document.save" | "document.export" | "selection.all" | "selection.none" | "selection.invert"
            | "edit.cut" | "edit.copy" | "edit.paste" | "ui.notify" => ok(json!({})),
            "ui.dialog" | "ui.alert" | "ui.confirm" => ok(json!({ "confirmed": self.dialog_ok, "values": {} })),
            "preferences.get" => {
                let plugin = value.get("plugin").and_then(Value::as_str).unwrap_or("");
                let data = self.preferences.get(plugin).cloned().unwrap_or(json!({}));
                ok(json!({ "data": data }))
            }
            "preferences.set" => {
                let plugin = value.get("plugin").and_then(Value::as_str).unwrap_or("").to_string();
                let data = value.get("data").cloned().unwrap_or(json!({}));
                self.preferences.insert(plugin, data);
                ok(json!({}))
            }
            "plugin_data.get" => {
                let plugin = value.get("plugin").and_then(Value::as_str).unwrap_or("");
                let data = self.plugin_data.get(plugin).cloned().unwrap_or(json!({}));
                ok(json!({ "data": data }))
            }
            "plugin_data.set" => {
                let plugin = value.get("plugin").and_then(Value::as_str).unwrap_or("").to_string();
                let data = value.get("data").cloned().unwrap_or(json!({}));
                self.plugin_data.insert(plugin, data);
                ok(json!({}))
            }
            _ => err("宿主不支持这项操作"),
        }
    }
}

fn ok(mut value: Value) -> String {
    value["ok"] = json!(true);
    value.to_string()
}

fn err(message: &str) -> String {
    json!({ "ok": false, "error": message }).to_string()
}
