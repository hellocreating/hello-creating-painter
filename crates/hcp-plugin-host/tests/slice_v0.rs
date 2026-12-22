// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! v0 host checks: panels, files, tasks, events, quotas, and brush packs.

use std::io::{Cursor, Write};
use std::path::Path;

use hcp_plugin_host::{
    inspect_package_json, memory_cancel_task, memory_fill_quota, memory_opened_panel, memory_undo_depth,
    reset_memory_shell,
    ActivateRequest, PluginHost,
};
use zip::write::SimpleFileOptions;
use zip::ZipWriter;

fn zip_tree(dir: &str) -> Vec<u8> {
    let mut cursor = Cursor::new(Vec::new());
    {
        let mut writer = ZipWriter::new(&mut cursor);
        let options = SimpleFileOptions::default();
        add_dir(&mut writer, Path::new(dir), Path::new(dir), options);
        writer.finish().unwrap();
    }
    cursor.into_inner()
}

fn add_dir(writer: &mut ZipWriter<&mut Cursor<Vec<u8>>>, root: &Path, dir: &Path, options: SimpleFileOptions) {
    for entry in std::fs::read_dir(dir).unwrap() {
        let entry = entry.unwrap();
        let path = entry.path();
        if path.is_dir() {
            add_dir(writer, root, &path, options);
            continue;
        }
        let name = path.strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/");
        writer.start_file(name, options).unwrap();
        writer.write_all(&std::fs::read(&path).unwrap()).unwrap();
    }
}

fn zip_sources(manifest: &str, main: &str) -> Vec<u8> {
    zip_with_file(manifest, main, "", &[])
}

fn zip_with_file(manifest: &str, main: &str, name: &str, body: &[u8]) -> Vec<u8> {
    let mut cursor = Cursor::new(Vec::new());
    {
        let mut writer = ZipWriter::new(&mut cursor);
        let options = SimpleFileOptions::default();
        writer.start_file("plugin.json", options).unwrap();
        writer.write_all(manifest.as_bytes()).unwrap();
        writer.start_file("main.py", options).unwrap();
        writer.write_all(main.as_bytes()).unwrap();
        if !name.is_empty() {
            writer.start_file(name, options).unwrap();
            writer.write_all(body).unwrap();
        }
        writer.finish().unwrap();
    }
    cursor.into_inner()
}

fn granted_panel() -> Vec<String> {
    vec![
        "document.read".into(),
        "document.write".into(),
        "ui.panel".into(),
        "files.read:user-selected".into(),
    ]
}

#[test]
fn panel_registers_opens_and_records_a_click() {
    reset_memory_shell();
    let bytes = zip_tree("tests/fixtures/panel");
    let mut host = PluginHost::new();
    host.activate(ActivateRequest {
        bytes: &bytes,
        granted: &granted_panel(),
    })
    .expect("panel activates");
    assert_eq!(host.panels("org.example.panel").len(), 1);
    host.run_command("org.example.panel", "org.example.panel.open").unwrap();
    assert_eq!(memory_opened_panel(), "org.example.panel.main");
    host.panel_event("org.example.panel", "org.example.panel.main", r#"{"id":"ok"}"#)
        .unwrap();
    host.check_script("org.example.panel", "assert plugin.preferences['clicked'] == 1\n")
        .unwrap();
    host.check_script(
        "org.example.panel",
        "plugin.panels.refresh('org.example.panel.main')\n",
    )
    .expect("open panel can refresh");
    assert_eq!(memory_opened_panel(), "org.example.panel.main");
}

#[test]
fn panel_without_permission_fails() {
    reset_memory_shell();
    let manifest = r#"{
      "schemaVersion": 1,
      "id": "org.example.nopanel",
      "name": "NoPanel",
      "version": "1.0.0",
      "api": ">=1.0 <2",
      "runtime": "pyawa",
      "entry": "main.py",
      "permissions": [],
      "contributes": { "panels": [{ "id": "org.example.nopanel.main", "title": "No" }] }
    }"#;
    let main = r#"
def activate(plugin):
    plugin.panels.add(Panel(id="org.example.nopanel.main", title="No", build=build))

def build():
    return {"type": "label", "text": "x"}
"#;
    let bytes = zip_sources(manifest, main);
    let mut host = PluginHost::new();
    let error = host
        .activate(ActivateRequest {
            bytes: &bytes,
            granted: &[],
        })
        .expect_err("panel needs ui.panel");
    assert!(error.message.contains("PermissionDenied") || error.message.contains("ui.panel"), "{}", error.message);
}

#[test]
fn parent_path_is_rejected() {
    reset_memory_shell();
    let manifest = r#"{
      "schemaVersion": 1,
      "id": "org.example.escape",
      "name": "Escape",
      "version": "1.0.0",
      "api": ">=1.0 <2",
      "runtime": "pyawa",
      "entry": "main.py",
      "permissions": ["document.read", "document.write"],
      "contributes": { "commands": [{ "id": "org.example.escape.run", "title": "Escape" }] }
    }"#;
    let main = r#"
def activate(plugin):
    plugin.commands.add(Command(id="org.example.escape.run", title="Escape", run=run))

def run():
    app.fs.plugin_data.file("../secret.txt").write_text("no")
"#;
    let bytes = zip_sources(manifest, main);
    let mut host = PluginHost::new();
    host.activate(ActivateRequest {
        bytes: &bytes,
        granted: &["document.read".into(), "document.write".into()],
    })
    .unwrap();
    let error = host
        .run_command("org.example.escape", "org.example.escape.run")
        .expect_err("parent path");
    assert!(error.message.contains("路径不合法"), "{}", error.message);
}

#[test]
fn quota_rejects_a_large_preference() {
    reset_memory_shell();
    let manifest = r#"{
      "schemaVersion": 1,
      "id": "org.example.quota",
      "name": "Quota",
      "version": "1.0.0",
      "api": ">=1.0 <2",
      "runtime": "pyawa",
      "entry": "main.py",
      "permissions": ["document.read", "document.write"],
      "contributes": { "commands": [{ "id": "org.example.quota.run", "title": "Quota" }] }
    }"#;
    let main = r#"
def activate(plugin):
    plugin.commands.add(Command(id="org.example.quota.run", title="Quota", run=run))

def run():
    app.fs.plugin_data.file("one.txt").write_text("x")
"#;
    let bytes = zip_sources(manifest, main);
    let mut host = PluginHost::new();
    host.activate(ActivateRequest {
        bytes: &bytes,
        granted: &["document.read".into(), "document.write".into()],
    })
    .unwrap();
    memory_fill_quota("org.example.quota");
    let error = host
        .run_command("org.example.quota", "org.example.quota.run")
        .expect_err("quota");
    assert!(error.message.contains("配额"), "{}", error.message);
    host.check_script("org.example.quota", "assert plugin.id == 'org.example.quota'\n")
        .expect("plugin stays usable");
}

#[test]
fn unknown_event_is_unsupported() {
    reset_memory_shell();
    let manifest = r#"{
      "schemaVersion": 1,
      "id": "org.example.event",
      "name": "Event",
      "version": "1.0.0",
      "api": ">=1.0 <2",
      "runtime": "pyawa",
      "entry": "main.py",
      "permissions": [],
      "contributes": {}
    }"#;
    let main = r#"
def activate(plugin):
    app.events.on("nope", on_nope)

def on_nope(payload):
    pass
"#;
    let bytes = zip_sources(manifest, main);
    let mut host = PluginHost::new();
    let error = host
        .activate(ActivateRequest {
            bytes: &bytes,
            granted: &[],
        })
        .expect_err("unknown event");
    assert!(error.message.contains("Unsupported"), "{}", error.message);
}

#[test]
fn brush_path_cannot_leave_the_package() {
    let manifest = r#"{
      "schemaVersion": 1,
      "id": "org.example.badbrush",
      "name": "Bad",
      "version": "1.0.0",
      "api": ">=1.0 <2",
      "runtime": "pyawa",
      "entry": "main.py",
      "permissions": [],
      "contributes": { "brushes": [{ "id": "org.example.badbrush.pack", "title": "Pack", "path": "../pack.abcbru" }] }
    }"#;
    let bytes = zip_sources(manifest, "def activate(plugin):\n    pass\n");
    let result = inspect_package_json(&bytes);
    assert!(result.contains("\"ok\":false"), "{result}");
}

#[test]
fn files_task_layer_and_events_round_trip() {
    reset_memory_shell();
    let bytes = zip_tree("tests/fixtures/panel");
    let mut host = PluginHost::new();
    host.activate(ActivateRequest {
        bytes: &bytes,
        granted: &granted_panel(),
    })
    .unwrap();
    host.run_command("org.example.panel", "org.example.panel.files").unwrap();
    host.check_script(
        "org.example.panel",
        "assert plugin.preferences['note'] == 'ok'\nassert plugin.preferences['escape'] == 'blocked'\nassert plugin.preferences['picked'] == 'picked.txt'\nassert plugin.preferences['pickedText'] == 'picked'\n",
    )
    .unwrap();
    host.run_command("org.example.panel", "org.example.panel.task").unwrap();
    host.check_script("org.example.panel", "assert plugin.preferences['done'] == 40\n")
        .unwrap();
    host.run_command("org.example.panel", "org.example.panel.layer").unwrap();
    host.check_script(
        "org.example.panel",
        "assert plugin.preferences['size'] == '8x8'\nassert plugin.preferences['sel'] == 2\n",
    )
    .unwrap();
    assert_eq!(memory_undo_depth(), 1);
    let cancelled = host
        .deliver_event("org.example.panel", "command.before", r#"{"id":"document.undo"}"#)
        .unwrap();
    assert_eq!(cancelled, "");
    host.check_script("org.example.panel", "plugin.preferences['cancel'] = 'document.undo'\n")
        .unwrap();
    let cancelled = host
        .deliver_event("org.example.panel", "command.before", r#"{"id":"document.undo"}"#)
        .unwrap();
    assert_eq!(cancelled, "cancel");
    host.deliver_event("org.example.panel", "document.changed", r#"{"id":"doc-memory"}"#)
        .unwrap();
    host.check_script("org.example.panel", "assert plugin.preferences['changes'] == 1\n")
        .unwrap();
}

#[test]
fn cancelled_task_stops_before_the_next_item() {
    reset_memory_shell();
    let bytes = zip_tree("tests/fixtures/panel");
    let mut host = PluginHost::new();
    host.activate(ActivateRequest {
        bytes: &bytes,
        granted: &granted_panel(),
    })
    .unwrap();
    memory_cancel_task();
    let error = host
        .run_command("org.example.panel", "org.example.panel.task")
        .expect_err("cancelled");
    assert!(error.message.contains("Cancelled"), "{}", error.message);
}

#[test]
fn package_bytes_can_be_indexed_without_copying_the_file() {
    reset_memory_shell();
    let manifest = r#"{
      "schemaVersion": 1,
      "id": "org.example.bytes",
      "name": "Bytes",
      "version": "1.0.0",
      "api": ">=1.4 <2",
      "runtime": "pyawa",
      "entry": "main.py",
      "mainClass": "BytesPlugin",
      "permissions": ["ui.panel"],
      "author": "HCP",
      "description": "Indexes one package file.",
      "contributes": {
        "commands": [{ "id": "org.example.bytes.open", "title": "Bytes" }],
        "panels": [{ "id": "org.example.bytes.panel", "title": "Bytes" }]
      }
    }"#;
    let main = r#"
class BytesPlugin:
    def activate(self, plugin):
        self.plugin = plugin
        plugin.commands.add(Command(id="org.example.bytes.open", title="Bytes", run=self.run))
        plugin.panels.add(Panel(id="org.example.bytes.panel", title="Bytes", location="fullscreen", build=self.build))

    def build(self):
        return {"type": "column", "children": [{"type": "label", "text": "ok"}]}

    def run(self):
        raw = app.fs.package.file("clip.bin").read()
        data = bytes(raw)
        if data[0:4] != b"RIFF":
            raise RuntimeError("header")
        if data[0] != 82 or data[len(data) - 1] != 7:
            raise RuntimeError("index")
        self.plugin.panels.open("org.example.bytes.panel")
"#;
    let mut body = b"RIFF".to_vec();
    body.extend(std::iter::repeat(7u8).take(4_000));
    let bytes = zip_with_file(manifest, main, "clip.bin", &body);
    let mut host = PluginHost::new();
    host.activate(ActivateRequest {
        bytes: &bytes,
        granted: &["ui.panel".into()],
    })
    .expect("bytes plugin activates");
    host.run_command("org.example.bytes", "org.example.bytes.open")
        .expect("indexing a package file finishes inside the command budget");
    assert_eq!(memory_opened_panel(), "org.example.bytes.panel");
}

#[test]
fn brush_pack_bytes_are_read_from_the_package() {
    reset_memory_shell();
    let bytes = zip_tree("tests/fixtures/brushes");
    let mut host = PluginHost::new();
    host.activate(ActivateRequest {
        bytes: &bytes,
        granted: &[],
    })
    .expect("brush plugin activates");
    let packs = host.brushes("org.example.brushes");
    assert_eq!(packs.len(), 1);
    let text = String::from_utf8(packs[0].bytes.clone()).unwrap();
    assert!(text.contains("org.example.brushes.pen"), "{text}");
}

#[test]
fn hello_stamp_and_lite_still_activate() {
    reset_memory_shell();
    let mut host = PluginHost::new();
    for (dir, id, grants) in [
        ("tests/fixtures/hello", "org.example.hello", vec!["document.read".into(), "document.write".into()]),
        ("tests/fixtures/stamp", "org.example.stamp", vec!["document.read".into(), "document.write".into()]),
        ("tests/fixtures/lite", "org.example.lite", vec!["document.read".into(), "document.write".into(), "gallery.read".into()]),
    ] {
        let manifest = std::fs::read_to_string(format!("{dir}/plugin.json")).unwrap();
        let main = std::fs::read_to_string(format!("{dir}/main.py")).unwrap();
        let bytes = zip_sources(&manifest, &main);
        host.activate(ActivateRequest {
            bytes: &bytes,
            granted: &grants,
        })
        .unwrap_or_else(|error| panic!("{id}: {}", error.message));
        host.deactivate(id);
    }
}
