// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

//! Shell callbacks for document edits, dialogs, and plugin storage.
//! Native tests use the in-memory shell. The web shell is installed by `hcp-wasm`.

use std::cell::RefCell;
use std::collections::BTreeMap;

use serde_json::{json, Value};

use crate::manifest::HOST_API;
use crate::package::check_package_path;

/// One request from a running plugin. The shell returns a JSON object.
pub type ShellFn = fn(&str) -> String;

/// Preferences, document plugin data, and `plugin-data` files share this cap.
pub const STORAGE_QUOTA: usize = 1024 * 1024;
/// One file read cannot return more than this many bytes.
pub const READ_LIMIT: usize = 8 * 1024 * 1024;

thread_local! {
    static SHELL: RefCell<Option<ShellFn>> = const { RefCell::new(None) };
    static MEMORY: RefCell<MemoryShell> = RefCell::new(MemoryShell::new());
    static FORMAT_BYTES: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    static CURRENT: RefCell<CurrentPlugin> = RefCell::new(CurrentPlugin::empty());
}

/// Package bytes and grants for the plugin call currently on this thread.
struct CurrentPlugin {
    files: BTreeMap<String, Vec<u8>>,
}

impl CurrentPlugin {
    fn empty() -> Self {
        Self {
            files: BTreeMap::new(),
        }
    }
}

/// Makes package reads for this plugin visible to `call_shell`.
pub fn set_current_plugin(_id: &str, files: BTreeMap<String, Vec<u8>>) {
    CURRENT.with(|slot| {
        *slot.borrow_mut() = CurrentPlugin { files };
    });
}

/// Drops the package view after a plugin call.
pub fn clear_current_plugin() {
    CURRENT.with(|slot| *slot.borrow_mut() = CurrentPlugin::empty());
}

/// Sends one shell request. Without an installed shell, the memory shell answers.
/// Host-owned ops are answered here so both shells report the same limits.
pub fn call_shell(request: &str) -> String {
    if let Ok(value) = serde_json::from_str::<Value>(request) {
        let op = value.get("op").and_then(Value::as_str).unwrap_or("");
        if op == "format.bytes" {
            let bytes = FORMAT_BYTES.with(|slot| slot.borrow().clone());
            return ok(json!({ "bytes": bytes }));
        }
        if op == "app.info" {
            return ok(app_info());
        }
        if op == "fs.package.read" {
            return package_read(&value);
        }
        if op == "fs.package.list" {
            return package_list();
        }
        if matches!(op, "fs.read" | "fs.write" | "fs.list" | "fs.package.read") {
            if let Err(message) = check_fs_path(value.get("path").and_then(Value::as_str).unwrap_or("")) {
                return err(&message);
            }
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
    clear_current_plugin();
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

/// Asks the memory shell to cancel the task at the next item.
pub fn memory_cancel_task() {
    MEMORY.with(|shell| shell.borrow_mut().task_cancel = true);
}

/// Fills one plugin's data file up to the storage quota. The next write must fail.
pub fn memory_fill_quota(plugin: &str) {
    MEMORY.with(|shell| {
        shell
            .borrow_mut()
            .files
            .insert(format!("{plugin}:full.bin"), vec![0; STORAGE_QUOTA]);
    });
}

/// Panel id opened by the memory shell, if a plugin opened one.
pub fn memory_opened_panel() -> String {
    MEMORY.with(|shell| shell.borrow().opened_panel.clone())
}

/// Audio shell ops recorded after `audio.open`, in call order.
pub fn memory_audio_ops() -> Vec<String> {
    MEMORY.with(|shell| shell.borrow().audio_ops.clone())
}

/// Number of timeline markers currently stored in the memory shell.
pub fn memory_marker_count() -> usize {
    MEMORY.with(|shell| shell.borrow().markers.len())
}

/// Number of linked cel mappings currently stored in the memory shell.
pub fn memory_linked_cel_count() -> usize {
    MEMORY.with(|shell| shell.borrow().linked_cels.len())
}

/// Number of frame tags currently stored in the memory shell.
pub fn memory_tag_count() -> usize {
    MEMORY.with(|shell| shell.borrow().tags.len())
}

/// Configures the memory shell's animation metadata for plugin unit tests.
pub fn memory_set_animation(fps: u32, frame_count: u32, audio_offset_ms: i64) {
    MEMORY.with(|shell| {
        let mut s = shell.borrow_mut();
        s.anim_enabled = true;
        s.anim_fps = fps.max(1);
        s.anim_frame_count = frame_count.max(1);
        s.anim_audio_offset_ms = audio_offset_ms;
    });
}

#[derive(Clone)]
struct MarkerRec {
    frame: u32,
    label: String,
    color: Option<String>,
}

#[derive(Clone)]
struct TagRec {
    id: String,
    name: String,
    start: u32,
    end_frame: u32,
    color: Option<String>,
}

#[derive(Clone)]
struct LayerRec {
    id: String,
    name: String,
    visible: bool,
    locked: bool,
    opacity: f32,
    blend: String,
}

struct MemoryShell {
    layers: Vec<LayerRec>,
    undo: Vec<Vec<LayerRec>>,
    redo: Vec<Vec<LayerRec>>,
    txn: Option<Vec<LayerRec>>,
    txn_depth: u32,
    preferences: BTreeMap<String, Value>,
    plugin_data: BTreeMap<String, Value>,
    files: BTreeMap<String, Vec<u8>>,
    next_id: u32,
    dialog_ok: bool,
    selected_tool: String,
    stroke_open: bool,
    stroke_samples: usize,
    created_docs: usize,
    audio_next: u32,
    audio_ops: Vec<String>,
    revision: u64,
    selection: Option<(u32, u32, u32, u32)>,
    opened_panel: String,
    task_cancel: bool,
    task_title: String,
    chosen: Option<(String, Vec<u8>)>,
    anim_enabled: bool,
    anim_fps: u32,
    anim_frame_count: u32,
    anim_current: u32,
    anim_audio_offset_ms: i64,
    markers: BTreeMap<u32, MarkerRec>,
    tags: BTreeMap<String, TagRec>,
    linked_cels: BTreeMap<(usize, u32), u32>,
}

impl MemoryShell {
    fn new() -> Self {
        Self {
            layers: vec![LayerRec {
                id: "layer-1".into(),
                name: "Layer".into(),
                visible: true,
                locked: false,
                opacity: 1.0,
                blend: "normal".into(),
            }],
            undo: Vec::new(),
            redo: Vec::new(),
            txn: None,
            txn_depth: 0,
            preferences: BTreeMap::new(),
            plugin_data: BTreeMap::new(),
            files: BTreeMap::new(),
            next_id: 2,
            dialog_ok: true,
            selected_tool: String::new(),
            stroke_open: false,
            stroke_samples: 0,
            created_docs: 0,
            audio_next: 1,
            audio_ops: Vec::new(),
            revision: 0,
            selection: None,
            opened_panel: String::new(),
            task_cancel: false,
            task_title: String::new(),
            chosen: Some(("picked.txt".into(), b"picked".to_vec())),
            anim_enabled: false,
            anim_fps: 12,
            anim_frame_count: 1,
            anim_current: 0,
            anim_audio_offset_ms: 0,
            markers: BTreeMap::new(),
            tags: BTreeMap::new(),
            linked_cels: BTreeMap::new(),
        }
    }

    fn handle(&mut self, request: &str) -> String {
        let value: Value = serde_json::from_str(request).unwrap_or(json!({}));
        let op = value.get("op").and_then(Value::as_str).unwrap_or("");
        match op {
            "document.snapshot" => ok(self.snapshot()),
            "animation.info" => {
                let markers: Vec<Value> = self
                    .markers
                    .values()
                    .map(|m| json!({ "frame": m.frame, "label": m.label, "color": m.color }))
                    .collect();
                let tags: Vec<Value> = self
                    .tags
                    .values()
                    .map(|t| json!({ "id": t.id, "name": t.name, "start": t.start, "end": t.end_frame, "color": t.color }))
                    .collect();
                ok(json!({
                    "enabled": self.anim_enabled,
                    "fps": self.anim_fps,
                    "frame_count": self.anim_frame_count,
                    "current": self.anim_current,
                    "audio": { "offset_ms": self.anim_audio_offset_ms },
                    "markers": markers,
                    "tags": tags,
                }))
            }
            "animation.marker.set" => {
                let frame = value
                    .get("frame")
                    .and_then(|v| v.as_u64().or_else(|| v.as_f64().map(|f| f.max(0.0).round() as u64)))
                    .unwrap_or(0) as u32;
                let frame = frame.min(self.anim_frame_count.saturating_sub(1));
                let label = value.get("label").and_then(Value::as_str).unwrap_or("").to_string();
                let color = value.get("color").and_then(Value::as_str).map(ToString::to_string);
                self.markers.insert(frame, MarkerRec { frame, label, color });
                ok(json!({ "frame": frame }))
            }
            "animation.marker.delete" => {
                let frame = value
                    .get("frame")
                    .and_then(|v| v.as_u64().or_else(|| v.as_f64().map(|f| f.max(0.0).round() as u64)))
                    .unwrap_or(0) as u32;
                self.markers.remove(&frame);
                ok(json!({}))
            }
            "animation.tag.set" => {
                let id = value
                    .get("id")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                    .map(ToString::to_string)
                    .unwrap_or_else(|| {
                        let next = format!("tag-{}", self.next_id);
                        self.next_id += 1;
                        next
                    });
                let name = value.get("name").and_then(Value::as_str).unwrap_or("").to_string();
                let start = value
                    .get("start")
                    .and_then(|v| v.as_u64().or_else(|| v.as_f64().map(|f| f.max(0.0).round() as u64)))
                    .unwrap_or(0) as u32;
                let end_frame = value
                    .get("end_frame")
                    .and_then(|v| v.as_u64().or_else(|| v.as_f64().map(|f| f.max(0.0).round() as u64)))
                    .unwrap_or(start as u64) as u32;
                let color = value.get("color").and_then(Value::as_str).map(ToString::to_string);
                self.tags.insert(id.clone(), TagRec { id: id.clone(), name, start, end_frame, color });
                ok(json!({ "id": id }))
            }
            "animation.tag.delete" => {
                let id = value.get("id").and_then(Value::as_str).unwrap_or("");
                self.tags.remove(id);
                ok(json!({}))
            }
            "animation.cel.link" => {
                let layer_index = value
                    .get("layer_index")
                    .and_then(|v| v.as_u64().or_else(|| v.as_f64().map(|f| f.max(0.0).round() as u64)))
                    .unwrap_or(0) as usize;
                let source_frame = value
                    .get("source_frame")
                    .and_then(|v| v.as_u64().or_else(|| v.as_f64().map(|f| f.max(0.0).round() as u64)))
                    .unwrap_or(0) as u32;
                let target_frame = value
                    .get("target_frame")
                    .and_then(|v| v.as_u64().or_else(|| v.as_f64().map(|f| f.max(0.0).round() as u64)))
                    .unwrap_or(0) as u32;
                if target_frame >= self.anim_frame_count || source_frame >= self.anim_frame_count {
                    return err("帧索引超出范围");
                }
                self.linked_cels.insert((layer_index, target_frame), source_frame);
                ok(json!({ "layer_index": layer_index, "source_frame": source_frame, "target_frame": target_frame }))
            }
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
                        if !same_layers(&before, &self.layers) {
                            self.undo.push(before);
                            self.redo.clear();
                            self.revision += 1;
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
                let name = value.get("name").and_then(Value::as_str).unwrap_or("").to_string();
                self.layers.push(LayerRec {
                    id: id.clone(),
                    name: if name.is_empty() { id.clone() } else { name },
                    visible: true,
                    locked: false,
                    opacity: 1.0,
                    blend: "normal".into(),
                });
                ok(json!({ "id": id }))
            }
            "layer.delete" => {
                let id = value.get("id").and_then(Value::as_str).unwrap_or("");
                if self.layers.len() <= 1 {
                    return err("不能删除最后一层");
                }
                self.layers.retain(|layer| layer.id != id);
                ok(json!({}))
            }
            "layer.duplicate" => {
                let id = format!("layer-{}", self.next_id);
                self.next_id += 1;
                self.layers.push(LayerRec {
                    id: id.clone(),
                    name: id.clone(),
                    visible: true,
                    locked: false,
                    opacity: 1.0,
                    blend: "normal".into(),
                });
                ok(json!({ "id": id }))
            }
            "layer.merge_down" => {
                if self.layers.len() > 1 {
                    self.layers.pop();
                }
                ok(json!({}))
            }
            "layer.rename" | "layer.visible" | "layer.lock" | "layer.opacity" | "layer.blend" => {
                self.edit_layer(op, &value)
            }
            "selection.bounds" => ok(json!({
                "bounds": self.selection.map(|(x, y, w, h)| json!({ "x": x, "y": y, "width": w, "height": h })),
            })),
            "selection.rect" => {
                let x = value.get("x").and_then(Value::as_u64).unwrap_or(0) as u32;
                let y = value.get("y").and_then(Value::as_u64).unwrap_or(0) as u32;
                let w = value.get("width").and_then(Value::as_u64).unwrap_or(0) as u32;
                let h = value.get("height").and_then(Value::as_u64).unwrap_or(0) as u32;
                self.selection = if w == 0 || h == 0 { None } else { Some((x, y, w, h)) };
                ok(json!({}))
            }
            "document.undo" => {
                if let Some(before) = self.undo.pop() {
                    self.redo.push(self.layers.clone());
                    self.layers = before;
                    self.revision += 1;
                }
                ok(json!({}))
            }
            "document.redo" => {
                if let Some(after) = self.redo.pop() {
                    self.undo.push(self.layers.clone());
                    self.layers = after;
                    self.revision += 1;
                }
                ok(json!({}))
            }
            "document.save" | "document.export" | "document.close" | "documents.open" | "selection.all"
            | "selection.invert" | "edit.cut" | "edit.copy" | "edit.paste" | "ui.notify" => ok(json!({})),
            "selection.none" => {
                self.selection = None;
                ok(json!({}))
            }
            "ui.dialog" | "ui.alert" | "ui.confirm" => ok(json!({ "confirmed": self.dialog_ok, "values": {} })),
            "ui.keypad" => {
                // Headless tests echo the requested value, clamped like the web pad.
                if !self.dialog_ok {
                    return ok(json!({ "value": null }));
                }
                let mut next = value.get("value").and_then(Value::as_f64).unwrap_or(0.0);
                if value.get("integer").and_then(Value::as_bool).unwrap_or(false) {
                    next = next.round();
                }
                if let Some(min) = value.get("min").and_then(Value::as_f64) {
                    next = next.max(min);
                }
                if let Some(max) = value.get("max").and_then(Value::as_f64) {
                    next = next.min(max);
                }
                ok(json!({ "value": next }))
            }
            "ui.choose_file" => self.choose_file(),
            "preferences.get" => {
                let plugin = value.get("plugin").and_then(Value::as_str).unwrap_or("");
                let data = self.preferences.get(plugin).cloned().unwrap_or(json!({}));
                ok(json!({ "data": data }))
            }
            "preferences.set" => {
                let plugin = value.get("plugin").and_then(Value::as_str).unwrap_or("").to_string();
                let data = value.get("data").cloned().unwrap_or(json!({}));
                if let Err(message) = self.check_quota(&plugin, Some(&data), None, None) {
                    return err(&message);
                }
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
                if let Err(message) = self.check_quota(&plugin, None, Some(&data), None) {
                    return err(&message);
                }
                self.plugin_data.insert(plugin, data);
                ok(json!({}))
            }
            "fs.read" => self.fs_read(&value),
            "fs.write" => self.fs_write(&value),
            "fs.list" => self.fs_list(&value),
            "panel.open" | "panel.refresh" => {
                self.opened_panel = value.get("id").and_then(Value::as_str).unwrap_or("").to_string();
                ok(json!({}))
            }
            "panel.close" => {
                let target = value.get("id").and_then(Value::as_str).unwrap_or("");
                if target.is_empty() || self.opened_panel == target {
                    self.opened_panel.clear();
                }
                ok(json!({}))
            }
            "task.begin" => {
                self.task_title = value.get("title").and_then(Value::as_str).unwrap_or("").to_string();
                ok(json!({ "cancelled": self.task_cancel }))
            }
            "task.step" => {
                let cancelled = self.task_cancel;
                ok(json!({ "cancelled": cancelled }))
            }
            "task.end" => {
                self.task_cancel = false;
                self.task_title.clear();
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
                            self.revision += 1;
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
            "tool.get" => {
                if self.selected_tool.is_empty() {
                    ok(json!({
                        "id": "brush",
                        "kind": "paint",
                        "plugin": "",
                        "pluginTool": "",
                        "selectionMode": "replace",
                    }))
                } else {
                    ok(json!({
                        "id": "plugin",
                        "kind": "plugin",
                        "plugin": "",
                        "pluginTool": self.selected_tool,
                        "selectionMode": "replace",
                    }))
                }
            }
            "selection.mode" => ok(json!({ "mode": "replace" })),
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
            "audio.write" | "audio.close" | "audio.loop" | "audio.stop" | "audio.set" | "audio.load_package" => {
                self.audio_ops.push(op.to_string());
                ok(json!({}))
            }
            "panel.patch" => ok(json!({})),
            "audio.read" => ok(json!({ "pcm": [] })),
            _ => err("宿主不支持这项操作"),
        }
    }

    fn snapshot(&self) -> Value {
        let active = self.layers.last().map(|layer| layer.id.clone());
        json!({
            "id": "doc-memory",
            "title": "Memory",
            "layers": self.layers.iter().map(|layer| layer.id.clone()).collect::<Vec<_>>(),
            "layerRows": self.layers.iter().map(layer_json).collect::<Vec<_>>(),
            "active": active,
            "width": 8,
            "height": 8,
            "revision": self.revision,
            "modified": self.revision > 0,
        })
    }

    fn edit_layer(&mut self, op: &str, value: &Value) -> String {
        let id = value.get("id").and_then(Value::as_str).unwrap_or("").to_string();
        let Some(layer) = self.layers.iter_mut().find(|layer| layer.id == id) else {
            return err("InvalidHandle");
        };
        match op {
            "layer.rename" => {
                layer.name = value.get("name").and_then(Value::as_str).unwrap_or("").to_string();
            }
            "layer.visible" => {
                layer.visible = value.get("value").and_then(Value::as_bool).unwrap_or(true);
            }
            "layer.lock" => {
                layer.locked = value.get("value").and_then(Value::as_bool).unwrap_or(false);
            }
            "layer.opacity" => {
                layer.opacity = value.get("value").and_then(Value::as_f64).unwrap_or(1.0) as f32;
            }
            _ => {
                layer.blend = value.get("value").and_then(Value::as_str).unwrap_or("normal").to_string();
            }
        }
        ok(json!({}))
    }

    fn choose_file(&mut self) -> String {
        let Some((name, bytes)) = self.chosen.clone() else {
            return err("Cancelled");
        };
        if bytes.len() > READ_LIMIT {
            return err("文件太大");
        }
        ok(json!({ "handle": "picked", "name": name }))
    }

    fn fs_read(&self, value: &Value) -> String {
        let scope = value.get("scope").and_then(Value::as_str).unwrap_or("");
        let bytes = if scope == "user-selected" {
            self.chosen.as_ref().map(|(_, bytes)| bytes.clone()).unwrap_or_default()
        } else {
            let key = file_key(value);
            self.files.get(&key).cloned().unwrap_or_default()
        };
        if bytes.len() > READ_LIMIT {
            return err("文件太大");
        }
        let text = String::from_utf8(bytes.clone()).unwrap_or_default();
        ok(json!({ "bytes": bytes, "text": text }))
    }

    fn fs_write(&mut self, value: &Value) -> String {
        let scope = value.get("scope").and_then(Value::as_str).unwrap_or("");
        if scope == "package" {
            return err("插件包只读");
        }
        let bytes = bytes_of(value);
        if scope == "user-selected" {
            if let Some((name, _)) = &self.chosen {
                self.chosen = Some((name.clone(), bytes));
            }
            return ok(json!({}));
        }
        let plugin = value.get("plugin").and_then(Value::as_str).unwrap_or("").to_string();
        if let Err(message) = self.check_quota(&plugin, None, None, Some(bytes.len())) {
            return err(&message);
        }
        self.files.insert(file_key(value), bytes);
        ok(json!({}))
    }

    fn fs_list(&self, value: &Value) -> String {
        let prefix = file_key(value);
        let names: Vec<String> = self
            .files
            .keys()
            .filter(|key| key.starts_with(&prefix))
            .cloned()
            .collect();
        ok(json!({ "names": names }))
    }

    fn check_quota(
        &self,
        plugin: &str,
        preferences: Option<&Value>,
        plugin_data: Option<&Value>,
        extra_file: Option<usize>,
    ) -> Result<(), String> {
        let pref = preferences
            .cloned()
            .or_else(|| self.preferences.get(plugin).cloned())
            .unwrap_or(json!({}));
        let data = plugin_data
            .cloned()
            .or_else(|| self.plugin_data.get(plugin).cloned())
            .unwrap_or(json!({}));
        let mut total = pref.to_string().len() + data.to_string().len();
        let prefix = format!("{plugin}:");
        for (key, bytes) in &self.files {
            if key.starts_with(&prefix) {
                total += bytes.len();
            }
        }
        total += extra_file.unwrap_or(0);
        if total > STORAGE_QUOTA {
            return Err("超过存储配额".into());
        }
        Ok(())
    }
}

fn layer_json(layer: &LayerRec) -> Value {
    json!({
        "id": layer.id,
        "name": layer.name,
        "visible": layer.visible,
        "locked": layer.locked,
        "opacity": layer.opacity,
        "blend": layer.blend,
    })
}

fn same_layers(left: &[LayerRec], right: &[LayerRec]) -> bool {
    left.len() == right.len()
        && left.iter().zip(right.iter()).all(|(a, b)| {
            a.id == b.id && a.name == b.name && a.visible == b.visible && a.locked == b.locked && a.opacity == b.opacity && a.blend == b.blend
        })
}

fn file_key(value: &Value) -> String {
    let plugin = value.get("plugin").and_then(Value::as_str).unwrap_or("");
    let path = value.get("path").and_then(Value::as_str).unwrap_or("");
    format!("{plugin}:{path}")
}

fn bytes_of(value: &Value) -> Vec<u8> {
    if let Some(text) = value.get("text").and_then(Value::as_str) {
        return text.as_bytes().to_vec();
    }
    value
        .get("bytes")
        .and_then(Value::as_array)
        .map(|items| items.iter().filter_map(|item| item.as_u64().map(|byte| byte as u8)).collect())
        .unwrap_or_default()
}

/// Rejects `..`, absolute paths, and empty segments.
fn check_fs_path(path: &str) -> Result<(), String> {
    if path.is_empty() {
        return Ok(());
    }
    check_package_path(path).map_err(|_| "路径不合法".to_string())
}

/// Returns one package file for the plugin that is running now.
/// The Python side receives these bytes directly, so a large file is not expanded into a JSON number list.
pub fn package_file_bytes(path: &str) -> Result<Vec<u8>, String> {
    if let Err(message) = check_fs_path(path) {
        return Err(message);
    }
    let bytes = CURRENT.with(|slot| slot.borrow().files.get(path).cloned());
    let Some(bytes) = bytes else {
        return Err("文件不存在".to_string());
    };
    if bytes.len() > READ_LIMIT {
        return Err("文件太大".to_string());
    }
    Ok(bytes)
}

fn package_read(value: &Value) -> String {
    let path = value.get("path").and_then(Value::as_str).unwrap_or("");
    if let Err(message) = check_fs_path(path) {
        return err(&message);
    }
    let bytes = CURRENT.with(|slot| slot.borrow().files.get(path).cloned());
    let Some(bytes) = bytes else {
        return err("文件不存在");
    };
    if bytes.len() > READ_LIMIT {
        return err("文件太大");
    }
    let text = String::from_utf8(bytes.clone()).unwrap_or_default();
    ok(json!({ "bytes": bytes, "text": text }))
}

fn package_list() -> String {
    let names = CURRENT.with(|slot| slot.borrow().files.keys().cloned().collect::<Vec<_>>());
    ok(json!({ "names": names }))
}

/// Host and API versions, plus the capability names this host already implements.
fn app_info() -> Value {
    json!({
        "version": env!("CARGO_PKG_VERSION"),
        "api": HOST_API,
        "platform": "native",
        "locale": "zh-CN",
        "uiAvailable": true,
        "capabilities": [
            "commands",
            "rail",
            "tools",
            "formats",
            "gallery.read",
            "net",
            "audio",
            "audio.loop",
            "stroke.samples",
            "dialogs",
            "plugin_data",
            "panels",
            "ui.fullscreen",
            "ui.page",
            "ui.popup",
            "ui.keypad",
            "fs",
            "tasks",
            "events",
            "brushes",
            "tool"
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
