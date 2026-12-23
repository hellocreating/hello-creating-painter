// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Hello activation registers the declared command. Denied calls fail closed.

use std::io::{Cursor, Write};

use hcp_plugin_host::{memory_layer_count, memory_undo_depth, reset_memory_shell, ActivateRequest, PluginHost};
use zip::write::SimpleFileOptions;
use zip::ZipWriter;

fn zip_dir(dir: &str) -> Vec<u8> {
    let manifest = std::fs::read_to_string(format!("{dir}/plugin.json")).unwrap();
    let main = std::fs::read_to_string(format!("{dir}/main.py")).unwrap();
    let mut cursor = Cursor::new(Vec::new());
    {
        let mut writer = ZipWriter::new(&mut cursor);
        let options = SimpleFileOptions::default();
        writer.start_file("plugin.json", options).unwrap();
        writer.write_all(manifest.as_bytes()).unwrap();
        writer.start_file("main.py", options).unwrap();
        writer.write_all(main.as_bytes()).unwrap();
        writer.finish().unwrap();
    }
    cursor.into_inner()
}

#[test]
fn hello_class_registers_command_and_keeps_instance_state() {
    reset_memory_shell();
    let bytes = zip_dir("tests/fixtures/hello");
    let mut host = PluginHost::new();
    host.activate(ActivateRequest {
        bytes: &bytes,
        granted: &["document.read".into(), "document.write".into()],
    })
    .expect("hello class activates");
    let commands = host.commands("org.example.hello");
    assert_eq!(commands.len(), 1);
    assert_eq!(commands[0].id, "org.example.hello.run");
    host.run_command("org.example.hello", "org.example.hello.run")
        .unwrap();
    host.run_command("org.example.hello", "org.example.hello.run")
        .unwrap();
    host.check_script(
        "org.example.hello",
        "assert plugin.preferences['count'] == 2\n",
    )
    .expect("command methods share the main instance");
    assert_eq!(memory_layer_count(), 3);
    assert_eq!(memory_undo_depth(), 2);
    assert_eq!(host.rails("org.example.hello").len(), 1);
}

#[test]
fn hello_command_rolls_back_when_it_fails() {
    reset_memory_shell();
    let manifest = r#"{
      "schemaVersion": 1,
      "id": "org.example.roll",
      "name": "Roll",
      "version": "1.0.0",
      "api": ">=1.0 <2",
      "runtime": "pyawa",
      "entry": "main.py",
      "permissions": ["document.read", "document.write"],
      "contributes": { "commands": [{ "id": "org.example.roll.run", "title": "Roll" }] }
    }"#;
    let main = r#"
def activate(plugin):
    plugin.commands.add(Command(id="org.example.roll.run", title="Roll", run=run))

def run():
    app.document.layers.add("Temp")
    raise RuntimeError("stop")

def deactivate(plugin):
    pass
"#;
    let bytes = zip_sources(manifest, main);
    let mut host = PluginHost::new();
    host.activate(ActivateRequest {
        bytes: &bytes,
        granted: &["document.read".into(), "document.write".into()],
    })
    .expect("roll plugin activates");
    let error = host
        .run_command("org.example.roll", "org.example.roll.run")
        .expect_err("failed command must roll back");
    assert!(error.message.contains("stop"), "{}", error.message);
    assert_eq!(memory_layer_count(), 1);
    assert_eq!(memory_undo_depth(), 0);
}

#[test]
fn layer_write_without_permission_fails() {
    reset_memory_shell();
    let manifest = r#"{
      "schemaVersion": 1,
      "id": "org.example.nowrite",
      "name": "NoWrite",
      "version": "1.0.0",
      "api": ">=1.0 <2",
      "runtime": "pyawa",
      "entry": "main.py",
      "permissions": ["document.read"],
      "contributes": { "commands": [{ "id": "org.example.nowrite.run", "title": "NoWrite" }] }
    }"#;
    let main = r#"
def activate(plugin):
    plugin.commands.add(Command(id="org.example.nowrite.run", title="NoWrite", run=run))

def run():
    app.document.layers.add("Nope")

def deactivate(plugin):
    pass
"#;
    let bytes = zip_sources(manifest, main);
    let mut host = PluginHost::new();
    host.activate(ActivateRequest {
        bytes: &bytes,
        granted: &["document.read".into()],
    })
    .expect("read-only plugin activates");
    let error = host
        .run_command("org.example.nowrite", "org.example.nowrite.run")
        .expect_err("write without permission must fail");
    assert!(error.message.contains("PermissionDenied"), "{}", error.message);
    assert_eq!(memory_layer_count(), 1);
}

#[test]
fn preferences_survive_reactivation() {
    reset_memory_shell();
    let bytes = zip_dir("tests/fixtures/hello");
    let granted = ["document.read".to_string(), "document.write".to_string()];
    let mut host = PluginHost::new();
    host.activate(ActivateRequest {
        bytes: &bytes,
        granted: &granted,
    })
    .unwrap();
    host.run_command("org.example.hello", "org.example.hello.run").unwrap();
    host.deactivate("org.example.hello");
    host.activate(ActivateRequest {
        bytes: &bytes,
        granted: &granted,
    })
    .unwrap();
    host.check_script("org.example.hello", "assert plugin.preferences['count'] == 1\n")
        .expect("preferences reload");
}

#[test]
fn hello_functions_still_activate() {
    let bytes = zip_dir("tests/fixtures/hello-fn");
    let mut host = PluginHost::new();
    host.activate(ActivateRequest {
        bytes: &bytes,
        granted: &[],
    })
    .expect("function plugin activates");
    let commands = host.commands("org.example.hellofn");
    assert_eq!(commands[0].id, "org.example.hellofn.run");
}

fn zip_sources(manifest: &str, main: &str) -> Vec<u8> {
    let mut cursor = Cursor::new(Vec::new());
    {
        let mut writer = ZipWriter::new(&mut cursor);
        let options = SimpleFileOptions::default();
        writer.start_file("plugin.json", options).unwrap();
        writer.write_all(manifest.as_bytes()).unwrap();
        writer.start_file("main.py", options).unwrap();
        writer.write_all(main.as_bytes()).unwrap();
        writer.finish().unwrap();
    }
    cursor.into_inner()
}

#[test]
fn denied_call_returns_permission_denied() {
    let manifest = r#"{
      "schemaVersion": 1,
      "id": "org.example.denied",
      "name": "Denied",
      "version": "1.0.0",
      "api": ">=1.0 <2",
      "runtime": "pyawa",
      "entry": "main.py",
      "mainClass": "DeniedPlugin",
      "permissions": [],
      "contributes": { "commands": [] }
    }"#;
    let main = r#"
class DeniedPlugin:
    def activate(self, plugin):
        app.document

    def deactivate(self, plugin):
        pass
"#;
    let mut cursor = Cursor::new(Vec::new());
    {
        let mut writer = ZipWriter::new(&mut cursor);
        let options = SimpleFileOptions::default();
        writer.start_file("plugin.json", options).unwrap();
        writer.write_all(manifest.as_bytes()).unwrap();
        writer.start_file("main.py", options).unwrap();
        writer.write_all(main.as_bytes()).unwrap();
        writer.finish().unwrap();
    }
    let bytes = cursor.into_inner();
    let mut host = PluginHost::new();
    let error = host
        .activate(ActivateRequest {
            bytes: &bytes,
            granted: &[],
        })
        .expect_err("denied document read must fail");
    assert!(
        error.message.contains("PermissionDenied"),
        "{}",
        error.message
    );
}

#[test]
fn plugin_reads_api_version_and_capabilities() {
    reset_memory_shell();
    let manifest = r#"{
      "schemaVersion": 1,
      "id": "org.example.info",
      "name": "Info",
      "version": "1.0.0",
      "api": ">=1.0 <2",
      "runtime": "pyawa",
      "entry": "main.py",
      "permissions": ["document.read", "document.write"],
      "contributes": { "commands": [{ "id": "org.example.info.run", "title": "Info" }] }
    }"#;
    let main = r#"
def activate(plugin):
    plugin.commands.add(Command(id="org.example.info.run", title="Info", run=run))

def run():
    if app.api_version != "1.5.0":
        raise RuntimeError("api")
    if "tools" not in app.capabilities or "audio.loop" not in app.capabilities or "tool" not in app.capabilities or "ui.fullscreen" not in app.capabilities or "ui.page" not in app.capabilities or "ui.popup" not in app.capabilities or "ui.keypad" not in app.capabilities or "pixels" in app.capabilities:
        raise RuntimeError("capabilities")
    if app.ui.keypad(value=3, min=1, max=8, integer=True) != 3:
        raise RuntimeError("keypad")
    if app.tool.id != "brush" or app.tool.kind != "paint":
        raise RuntimeError("tool")
    if app.tool.selection_mode != "replace" or app.document.selection.mode != "replace":
        raise RuntimeError("mode")
    if not app.document.layers.active.id:
        raise RuntimeError("layer")
    app.document.layers.add(app.api_version)

def deactivate(plugin):
    pass
"#;
    let mut cursor = Cursor::new(Vec::new());
    {
        let mut writer = ZipWriter::new(&mut cursor);
        let options = SimpleFileOptions::default();
        writer.start_file("plugin.json", options).unwrap();
        writer.write_all(manifest.as_bytes()).unwrap();
        writer.start_file("main.py", options).unwrap();
        writer.write_all(main.as_bytes()).unwrap();
        writer.finish().unwrap();
    }
    let bytes = cursor.into_inner();
    let mut host = PluginHost::new();
    host.activate(ActivateRequest {
        bytes: &bytes,
        granted: &["document.read".into(), "document.write".into()],
    })
    .expect("info plugin activates");
    host.run_command("org.example.info", "org.example.info.run")
        .expect("plugin can read the host API version");
    assert_eq!(memory_layer_count(), 2);
}
