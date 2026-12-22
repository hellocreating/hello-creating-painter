// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Step 5 host checks: tools, formats, gallery, network, audio, and stroke samples.

use std::io::{Cursor, Write};

use hcp_plugin_host::{
    inspect_package_json, memory_audio_ops, memory_created_docs, memory_selected_tool, memory_stroke_samples,
    memory_undo_depth, reset_memory_shell, ActivateRequest, PluginHost,
};
use zip::write::SimpleFileOptions;
use zip::ZipWriter;

fn zip_dir(dir: &str) -> Vec<u8> {
    let manifest = std::fs::read_to_string(format!("{dir}/plugin.json")).unwrap();
    let main = std::fs::read_to_string(format!("{dir}/main.py")).unwrap();
    zip_sources(&manifest, &main)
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
fn stamp_tool_registers_and_draws_one_undo_step() {
    reset_memory_shell();
    let bytes = zip_dir("tests/fixtures/stamp");
    let mut host = PluginHost::new();
    host.activate(ActivateRequest {
        bytes: &bytes,
        granted: &["document.read".into(), "document.write".into()],
    })
    .expect("stamp activates");
    assert_eq!(host.tools("org.example.stamp").len(), 1);
    host.run_command("org.example.stamp", "org.example.stamp.run").unwrap();
    assert_eq!(memory_selected_tool(), "org.example.stamp");
    host.pointer(
        "org.example.stamp",
        "org.example.stamp",
        r#"{"phase":"down","x":1,"y":1,"pressure":0.5}"#,
    )
    .unwrap();
    host.pointer(
        "org.example.stamp",
        "org.example.stamp",
        r#"{"phase":"move","x":4,"y":4,"pressure":0.5}"#,
    )
    .unwrap();
    host.pointer(
        "org.example.stamp",
        "org.example.stamp",
        r#"{"phase":"up","x":6,"y":6,"pressure":0}"#,
    )
    .unwrap();
    assert_eq!(memory_stroke_samples(), 3);
    assert_eq!(memory_undo_depth(), 1);
}

#[test]
fn stroke_without_write_permission_fails() {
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
      "contributes": {
        "commands": [{ "id": "org.example.nowrite.run", "title": "NoWrite" }],
        "tools": [{ "id": "org.example.nowrite", "title": "NoWrite" }]
      }
    }"#;
    let main = r#"
def activate(plugin):
    plugin.commands.add(Command(id="org.example.nowrite.run", title="NoWrite", run=run))
    plugin.tools.add(Tool(id="org.example.nowrite", title="NoWrite", icon="star", on_pointer=on_pointer))

def run():
    app.document.layers.stroke()

def on_pointer(sample):
    app.document.layers.stroke()

def deactivate(plugin):
    pass
"#;
    let bytes = zip_sources(manifest, main);
    let mut host = PluginHost::new();
    host.activate(ActivateRequest {
        bytes: &bytes,
        granted: &["document.read".into()],
    })
    .expect("read-only tool activates");
    let error = host
        .run_command("org.example.nowrite", "org.example.nowrite.run")
        .expect_err("stroke without write must fail");
    assert!(error.message.contains("PermissionDenied"), "{}", error.message);
}

#[test]
fn reserved_format_extension_is_rejected() {
    let manifest = r#"{
      "schemaVersion": 1,
      "id": "org.example.png",
      "name": "Png",
      "version": "1.0.0",
      "api": ">=1.0 <2",
      "runtime": "pyawa",
      "entry": "main.py",
      "permissions": [],
      "contributes": {
        "formats": [{ "id": "org.example.png", "title": "Png", "extensions": ["png"] }]
      }
    }"#;
    let bytes = zip_sources(manifest, "def activate(plugin):\n    pass\n");
    let result = inspect_package_json(&bytes);
    assert!(result.contains("不能覆盖已有格式"), "{result}");
}

#[test]
fn lite_format_imports_and_exports() {
    reset_memory_shell();
    let bytes = zip_dir("tests/fixtures/lite");
    let mut host = PluginHost::new();
    host.activate(ActivateRequest {
        bytes: &bytes,
        granted: &["document.read".into(), "document.write".into()],
    })
    .expect("lite activates");
    assert_eq!(host.formats("org.example.lite").len(), 2);
    let score = host
        .probe(
            "org.example.lite",
            "org.example.lite",
            r#"{"bytes":[76,73,84,69]}"#,
        )
        .unwrap();
    assert_eq!(score, 100);
    host.import_format("org.example.lite", "org.example.lite", "[76,73,84,69]")
        .unwrap();
    assert_eq!(memory_created_docs(), 1);
    let written = host.export_format("org.example.lite", "org.example.lite").unwrap();
    assert!(written.contains("76"), "{written}");
}

#[test]
fn gallery_read_requires_permission() {
    reset_memory_shell();
    let manifest = r#"{
      "schemaVersion": 1,
      "id": "org.example.gallery",
      "name": "Gallery",
      "version": "1.0.0",
      "api": ">=1.0 <2",
      "runtime": "pyawa",
      "entry": "main.py",
      "permissions": ["gallery.read"],
      "contributes": { "commands": [{ "id": "org.example.gallery.run", "title": "Gallery" }] }
    }"#;
    let main = r#"
def activate(plugin):
    plugin.commands.add(Command(id="org.example.gallery.run", title="Gallery", run=run))

def run():
    assert len(app.gallery.folders) == 1
    assert len(app.gallery.documents()) == 1
    assert len(app.gallery.thumbnail("doc-1")) > 0

def deactivate(plugin):
    pass
"#;
    let bytes = zip_sources(manifest, main);
    let mut host = PluginHost::new();
    host.activate(ActivateRequest {
        bytes: &bytes,
        granted: &["gallery.read".into()],
    })
    .unwrap();
    host.run_command("org.example.gallery", "org.example.gallery.run")
        .expect("gallery read succeeds");

    let denied_manifest = manifest.replace("\"gallery.read\"", "\"document.read\"");
    let denied = zip_sources(&denied_manifest, main);
    let mut denied_host = PluginHost::new();
    denied_host
        .activate(ActivateRequest {
            bytes: &denied,
            granted: &["document.read".into()],
        })
        .unwrap();
    let error = denied_host
        .run_command("org.example.gallery", "org.example.gallery.run")
        .expect_err("gallery without permission must fail");
    assert!(error.message.contains("PermissionDenied"), "{}", error.message);
}

#[test]
fn network_fetch_stays_on_the_granted_host() {
    reset_memory_shell();
    let manifest = r#"{
      "schemaVersion": 1,
      "id": "org.example.net",
      "name": "Net",
      "version": "1.0.0",
      "api": ">=1.0 <2",
      "runtime": "pyawa",
      "entry": "main.py",
      "permissions": ["network:api.example.com"],
      "contributes": { "commands": [{ "id": "org.example.net.run", "title": "Net" }] }
    }"#;
    let main = r#"
def activate(plugin):
    plugin.commands.add(Command(id="org.example.net.run", title="Net", run=run))

def run():
    result = app.net.fetch("https://api.example.com/v1")
    assert result.status == 200
    app.net.fetch("https://other.example.com/v1")

def deactivate(plugin):
    pass
"#;
    let bytes = zip_sources(manifest, main);
    let mut host = PluginHost::new();
    host.activate(ActivateRequest {
        bytes: &bytes,
        granted: &["network:api.example.com".into()],
    })
    .unwrap();
    let error = host
        .run_command("org.example.net", "org.example.net.run")
        .expect_err("other host must fail");
    assert!(error.message.contains("PermissionDenied"), "{}", error.message);

    let wild = manifest.replace("network:api.example.com", "network:*");
    let wild_bytes = zip_sources(&wild, main);
    let result = inspect_package_json(&wild_bytes);
    assert!(result.contains("主机名"), "{result}");
}

#[test]
fn audio_open_requires_output_permission() {
    reset_memory_shell();
    let manifest = r#"{
      "schemaVersion": 1,
      "id": "org.example.audio",
      "name": "Audio",
      "version": "1.0.0",
      "api": ">=1.0 <2",
      "runtime": "pyawa",
      "entry": "main.py",
      "permissions": ["audio.output"],
      "contributes": { "commands": [{ "id": "org.example.audio.run", "title": "Audio" }] }
    }"#;
    let main = r#"
def activate(plugin):
    plugin.commands.add(Command(id="org.example.audio.run", title="Audio", run=run))

def run():
    session = app.audio.open(output=True, input=False)
    session.write([0.0, 0.1])
    session.close()

def deactivate(plugin):
    pass
"#;
    let bytes = zip_sources(manifest, main);
    let mut host = PluginHost::new();
    host.activate(ActivateRequest {
        bytes: &bytes,
        granted: &["audio.output".into()],
    })
    .unwrap();
    host.run_command("org.example.audio", "org.example.audio.run")
        .expect("audio output opens");

    let loop_main = r#"
def activate(plugin):
    plugin.commands.add(Command(id="org.example.audio.run", title="Audio", run=run))

def run():
    session = app.audio.open(output=True, input=False)
    session.loop([0.0, 0.1, 0.0, -0.1])
    session.set(gain=0.4, rate=1.2, roughness=0.5)
    session.stop()
    session.loop()
    session.stop()
    session.close()

def deactivate(plugin):
    pass
"#;
    reset_memory_shell();
    let loop_bytes = zip_sources(manifest, loop_main);
    let mut loop_host = PluginHost::new();
    loop_host
        .activate(ActivateRequest {
            bytes: &loop_bytes,
            granted: &["audio.output".into()],
        })
        .unwrap();
    loop_host
        .run_command("org.example.audio", "org.example.audio.run")
        .expect("loop playback and live params");
    assert_eq!(
        memory_audio_ops(),
        vec![
            "audio.loop".to_string(),
            "audio.set".to_string(),
            "audio.stop".to_string(),
            "audio.loop".to_string(),
            "audio.stop".to_string(),
            "audio.close".to_string(),
        ]
    );

    let denied_manifest = manifest.replace("\"audio.output\"", "\"document.read\"");
    let denied = zip_sources(&denied_manifest, main);
    let mut denied_host = PluginHost::new();
    denied_host
        .activate(ActivateRequest {
            bytes: &denied,
            granted: &["document.read".into()],
        })
        .unwrap();
    let error = denied_host
        .run_command("org.example.audio", "org.example.audio.run")
        .expect_err("audio without permission must fail");
    assert!(error.message.contains("PermissionDenied"), "{}", error.message);
}

#[test]
fn stroke_samples_require_input_stroke() {
    reset_memory_shell();
    let manifest = r#"{
      "schemaVersion": 1,
      "id": "org.example.samples",
      "name": "Samples",
      "version": "1.0.0",
      "api": ">=1.0 <2",
      "runtime": "pyawa",
      "entry": "main.py",
      "permissions": ["document.read", "input.stroke"],
      "contributes": { "commands": [] }
    }"#;
    let main = r#"
seen = []

def on_samples(batch):
    for sample in batch.samples:
        seen.append(sample.pressure)

def activate(plugin):
    # Touching the document only to subscribe must not require plugin_data.
    app.document.events.on("stroke.samples", on_samples)

def deactivate(plugin):
    pass
"#;
    let bytes = zip_sources(manifest, main);
    let mut host = PluginHost::new();
    host.activate(ActivateRequest {
        bytes: &bytes,
        granted: &["document.read".into(), "input.stroke".into()],
    })
    .expect("sample plugin activates");
    host.deliver_samples(
        "org.example.samples",
        r#"{"samples":[{"phase":"down","x":1,"y":2,"pressure":0.7}]}"#,
    )
    .unwrap();
    host.check_script("org.example.samples", "assert seen == [0.7]\n")
        .expect("sample batch reached the plugin");

    let denied_manifest = manifest.replace(", \"input.stroke\"", "");
    let denied = zip_sources(&denied_manifest, main);
    let mut denied_host = PluginHost::new();
    let error = denied_host
        .activate(ActivateRequest {
            bytes: &denied,
            granted: &["document.read".into()],
        })
        .expect_err("subscription without input.stroke must fail");
    assert!(error.message.contains("PermissionDenied"), "{}", error.message);
}

#[test]
fn stroke_sound_example_activates_and_subscribes() {
    reset_memory_shell();
    let manifest = include_str!("../../../docs/plugins/examples/stroke-sound/plugin.json");
    let main = include_str!("../../../docs/plugins/examples/stroke-sound/main.py");
    let bytes = zip_sources(manifest, main);
    let mut host = PluginHost::new();
    host.activate(ActivateRequest {
        bytes: &bytes,
        granted: &[
            "document.read".into(),
            "ui.panel".into(),
            "audio.output".into(),
            "input.stroke".into(),
        ],
    })
    .expect("official stroke-sound example activates");
    host.deliver_samples(
        "org.hellocreating.stroke-sound",
        r#"{"samples":[{"phase":"down","x":1,"y":2,"pressure":0.4,"speed":120,"pointer_type":"mouse"}]}"#,
    )
    .expect("example hears stroke samples");
}

#[test]
fn hello_fixture_still_activates() {
    reset_memory_shell();
    let bytes = zip_dir("tests/fixtures/hello");
    let mut host = PluginHost::new();
    host.activate(ActivateRequest {
        bytes: &bytes,
        granted: &["document.read".into(), "document.write".into()],
    })
    .expect("hello still activates");
}
