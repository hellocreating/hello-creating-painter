// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Shell callbacks for document edits, dialogs, and plugin storage.
//! Native tests use the in-memory shell. The web shell is installed by `hcp-wasm`.

use std::cell::RefCell;
use std::collections::BTreeMap;

use serde_json::{json, Value};

use crate::manifest::HOST_API;

/// One request from a running plugin. The shell returns a JSON object.
pub type ShellFn = fn(&str) -> String;

thread_local! {
    static SHELL: RefCell<Option<ShellFn>> = const { RefCell::new(None) };
    static MEMORY: RefCell<MemoryShell> = RefCell::new(MemoryShell::new());
    static FORMAT_BYTES: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

/// Sends one shell request. Without an installed shell, the memory shell answers.
/// `format.bytes` and `app.info` are answered here so both shells report the same host.
pub fn call_shell(request: &str) -> String {
    if let Ok(value) = serde_json::from_str::<Value>(request) {
        if value.get("op").and_then(Value::as_str) == Some("format.bytes") {
            let bytes = FORMAT_BYTES.with(|slot| slot.borrow().clone());
            return ok(json!({ "bytes": bytes }));
        }
        if value.get("op").and_then(Value::as_str) == Some("app.info") {
            return ok(app_info());
        }
    }
    let installed = SHELL.with(|slot| *slot.borrow());
    if let Some(shell) = installed {
        return shell(request);
    }
    MEMORY.with(|shell| shell.borrow_mut().handle(request))
}

/// Stores the bytes the next importer will read.
pub fn set_format_bytes_json(data_json: &str) {
    let bytes: Vec<u8> = serde_json::from_str(data_json).unwrap_or_default();
    FORMAT_BYTES.with(|slot| *slot.borrow_mut() = bytes);
}

/// Installs the shell used by the current thread. `None` restores the memory shell.
pub fn set_shell(shell: Option<ShellFn>) {
    SHELL.with(|slot| *slot.borrow_mut() = shell);
}

/// Clears the memory document. Tests call this before activating a plugin.
pub fn reset_memory_shell() {
    MEMORY.with(|shell| *shell.borrow_mut() = MemoryShell::new());
    FORMAT_BYTES.with(|slot| slot.borrow_mut().clear());
}

/// Layer count currently held by the memory shell.
pub fn memory_layer_count() -> usize {
    MEMORY.with(|shell| shell.borrow().layers.len())
}

/// Undo steps recorded by the memory shell.
pub fn memory_undo_depth() -> usize {
    MEMORY.with(|shell| shell.borrow().undo.len())
}

/// Tool id selected by the memory shell, if any.
pub fn memory_selected_tool() -> String {
    MEMORY.with(|shell| shell.borrow().selected_tool.clone())
}

/// Samples accepted by the open or last plugin stroke.
pub fn memory_stroke_samples() -> usize {
    MEMORY.with(|shell| shell.borrow().stroke_samples)
}

/// Documents created by importers in the memory shell.
pub fn memory_created_docs() -> usize {
    MEMORY.with(|shell| shell.borrow().created_docs)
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
    selected_tool: String,
    stroke_open: bool,
    stroke_samples: usize,
    created_docs: usize,
    audio_next: u32,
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
            selected_tool: String::new(),
            stroke_open: false,
            stroke_samples: 0,
            created_docs: 0,
            audio_next: 1,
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
            "tool.select" => {
                self.selected_tool = value.get("id").and_then(Value::as_str).unwrap_or("").to_string();
                ok(json!({}))
            }
            "stroke.begin" => {
                self.stroke_open = true;
                self.stroke_samples = 0;
                if self.txn_depth == 0 {
                    self.txn = Some(self.layers.clone());
                    self.txn_depth = 1;
                }
                ok(json!({}))
            }
            "stroke.add" => {
                if !self.stroke_open {
                    return err("没有打开的笔画");
                }
                self.stroke_samples += 1;
                ok(json!({}))
            }
            "stroke.end" => {
                if self.stroke_open {
                    self.stroke_open = false;
                    if self.txn_depth > 0 {
                        self.txn_depth = 0;
                        if let Some(before) = self.txn.take() {
                            self.undo.push(before);
                            self.redo.clear();
                        }
                    }
                }
                ok(json!({}))
            }
            "stroke.cancel" => {
                self.stroke_open = false;
                self.stroke_samples = 0;
                if let Some(before) = self.txn.take() {
                    self.layers = before;
                }
                self.txn_depth = 0;
                ok(json!({}))
            }
            "color.get" => ok(json!({
                "foreground": [0, 0, 0, 255],
                "background": [255, 255, 255, 255],
            })),
            "brush.get" => ok(json!({
                "name": "pencil",
                "size": 4,
                "opacity": 1,
                "tool": "brush",
            })),
            "documents.create" => {
                self.created_docs += 1;
                ok(json!({
                    "id": format!("doc-{}", self.created_docs),
                    "width": value.get("width").cloned().unwrap_or(json!(8)),
                    "height": value.get("height").cloned().unwrap_or(json!(8)),
                    "title": value.get("title").cloned().unwrap_or(json!("")),
                }))
            }
            "gallery.folders" => ok(json!({
                "folders": [{ "id": "folder-1", "name": "Works" }],
            })),
            "gallery.documents" => ok(json!({
                "documents": [{ "id": "doc-1", "title": "Sketch", "folder": "folder-1" }],
            })),
            "gallery.thumbnail" => ok(json!({ "bytes": [137, 80, 78, 71] })),
            "net.fetch" => {
                let url = value.get("url").and_then(Value::as_str).unwrap_or("");
                if !url.starts_with("https://") {
                    return ok(json!({ "unsupported": true }));
                }
                ok(json!({ "status": 200, "body": [111, 107], "text": "ok" }))
            }
            "audio.open" => {
                let id = format!("audio-{}", self.audio_next);
                self.audio_next += 1;
                ok(json!({ "id": id, "sampleRate": 48000, "channels": 1 }))
            }
            "audio.write" | "audio.close" => ok(json!({})),
            "audio.read" => ok(json!({ "pcm": [] })),
            _ => err("宿主不支持这项操作"),
        }
    }
}

/// Host and API versions, plus the capability names this host already implements.
fn app_info() -> Value {
    json!({
        "version": env!("CARGO_PKG_VERSION"),
        "api": HOST_API,
        "capabilities": [
            "commands",
            "rail",
            "tools",
            "formats",
            "gallery.read",
            "net",
            "audio",
            "stroke.samples",
            "dialogs",
            "plugin_data"
        ]
    })
}

fn ok(mut value: Value) -> String {
    value["ok"] = json!(true);
    value.to_string()
}

fn err(message: &str) -> String {
    json!({ "ok": false, "error": message }).to_string()
}
