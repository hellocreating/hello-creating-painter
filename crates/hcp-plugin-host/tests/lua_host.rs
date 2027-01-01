// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

use std::io::Write;

use hcp_plugin_host::{
    inspect_manifest, inspect_package_json, memory_audio_ops, memory_layer_count, reset_memory_shell, ActivateRequest,
    PluginHost,
};

fn build_zip(files: &[(&str, &[u8])]) -> Vec<u8> {
    let cursor = std::io::Cursor::new(Vec::new());
    let mut zip = zip::ZipWriter::new(cursor);
    let options = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    for (name, data) in files {
        zip.start_file(*name, options).unwrap();
        zip.write_all(data).unwrap();
    }
    zip.finish().unwrap().into_inner()
}

#[test]
fn manifest_accepts_lua_and_rejects_pyawa() {
    let lua_manifest = include_str!("fixtures/hello/plugin.json");
    let parsed = inspect_manifest(lua_manifest).expect("lua manifest should pass");
    assert_eq!(parsed.runtime, "lua");

    let pyawa_manifest = lua_manifest.replace("\"lua\"", "\"pyawa\"");
    let err = inspect_manifest(&pyawa_manifest).expect_err("pyawa manifest should be rejected");
    assert!(err.message.contains("Pyawa"), "unexpected error: {}", err.message);

    let pkg = build_zip(&[("plugin.json", pyawa_manifest.as_bytes()), ("main.lua", b"")]);
    let inspected: serde_json::Value = serde_json::from_str(&inspect_package_json(&pkg)).unwrap();
    assert_eq!(inspected["ok"], false);
}

#[test]
fn hello_lua_plugin_activates_and_runs_command() {
    reset_memory_shell();
    let pkg = build_zip(&[
        ("plugin.json", include_bytes!("fixtures/hello/plugin.json")),
        ("main.lua", include_bytes!("fixtures/hello/main.lua")),
    ]);
    let mut host = PluginHost::new();
    let before = memory_layer_count();
    let manifest = host
        .activate(ActivateRequest {
            bytes: &pkg,
            granted: &["document.read".into(), "document.write".into()],
        })
        .expect("hello lua plugin should activate");
    assert_eq!(host.commands(&manifest.id).len(), 1);
    assert!(host.command_enabled(&manifest.id, "hello.addLayer"));
    host.run_command(&manifest.id, "hello.addLayer")
        .expect("hello command should run");
    assert_eq!(memory_layer_count(), before + 1);
    host.deactivate(&manifest.id);
    assert!(host.commands(&manifest.id).is_empty());
}

#[test]
fn permission_denied_when_write_not_granted() {
    reset_memory_shell();
    let pkg = build_zip(&[
        ("plugin.json", include_bytes!("fixtures/hello/plugin.json")),
        ("main.lua", include_bytes!("fixtures/hello/main.lua")),
    ]);
    let mut host = PluginHost::new();
    let manifest = host
        .activate(ActivateRequest {
            bytes: &pkg,
            granted: &["document.read".into()],
        })
        .unwrap();
    let err = host
        .run_command(&manifest.id, "hello.addLayer")
        .expect_err("write should be denied");
    assert!(err.message.contains("PermissionDenied"), "got: {}", err.message);
}

#[test]
fn sandbox_blocks_dangerous_globals() {
    let manifest = r#"{
      "schemaVersion": 1,
      "id": "org.hellocreate.sandbox",
      "name": "Sandbox",
      "version": "1.0.0",
      "api": ">=1.0 <2",
      "runtime": "lua",
      "entry": "main.lua",
      "permissions": [],
      "contributes": { "commands": [{ "id": "s.check", "title": "Check" }] }
    }"#;
    let script = r#"
      function activate(plugin)
        plugin.commands.register(Command({
          id = "s.check",
          title = "Check",
          run = function()
            assert(io == nil, "io must be nil")
            assert(package == nil, "package must be nil")
            assert(loadfile == nil, "loadfile must be nil")
            assert(dofile == nil, "dofile must be nil")

            -- Safe read-only os helpers are allowed; dangerous ones stay nil.
            assert(type(os.time) == "function", "os.time must exist")
            assert(type(os.clock) == "function", "os.clock must exist")
            assert(type(os.date) == "function", "os.date must exist")
            assert(os.execute == nil, "os.execute must be nil")
            assert(os.remove == nil, "os.remove must be nil")
            assert(os.exit == nil, "os.exit must be nil")
            assert(os.getenv == nil, "os.getenv must be nil")

            -- Safe debug.traceback is allowed; dangerous hooks stay nil.
            assert(type(debug.traceback) == "function", "debug.traceback must exist")
            assert(debug.sethook == nil, "debug.sethook must be nil")
            assert(debug.getupvalue == nil, "debug.getupvalue must be nil")
            assert(string.find(debug.traceback("boom"), "stack traceback") ~= nil)

            -- Package-local require works and rejects traversal.
            local helper = require("util.math")
            assert(helper.double(21) == 42, "require should load package module")
            local ok = pcall(require, "../evil")
            assert(not ok, "require must reject path traversal")
          end,
        }))
      end
    "#;
    let helper = b"return { double = function(x) return x * 2 end }";
    let pkg = build_zip(&[
        ("plugin.json", manifest.as_bytes()),
        ("main.lua", script.as_bytes()),
        ("util/math.lua", helper),
    ]);
    let mut host = PluginHost::new();
    let m = host.activate(ActivateRequest { bytes: &pkg, granted: &[] }).unwrap();
    host.run_command(&m.id, "s.check").expect("sandbox globals should be nil");
}

#[test]
fn infinite_loop_hits_budget_and_disables_plugin() {
    let manifest = r#"{
      "schemaVersion": 1,
      "id": "org.hellocreate.loop",
      "name": "Loop",
      "version": "1.0.0",
      "api": ">=1.0 <2",
      "runtime": "lua",
      "entry": "main.lua",
      "permissions": [],
      "contributes": { "commands": [{ "id": "loop.spin", "title": "Spin" }] }
    }"#;
    let script = r#"
      function activate(plugin)
        plugin.commands.register(Command({
          id = "loop.spin",
          title = "Spin",
          run = function()
            while true do end
          end,
        }))
      end
    "#;
    let pkg = build_zip(&[("plugin.json", manifest.as_bytes()), ("main.lua", script.as_bytes())]);
    let mut host = PluginHost::new();
    let m = host.activate(ActivateRequest { bytes: &pkg, granted: &[] }).unwrap();
    let err = host.run_command(&m.id, "loop.spin").expect_err("loop must hit budget");
    assert_eq!(err.message, "BudgetExceeded");
    assert!(host.commands(&m.id).is_empty(), "plugin should be deactivated after timeout");
}

#[test]
fn events_tools_formats_and_panels_work_in_lua() {
    let manifest = r#"{
      "schemaVersion": 1,
      "id": "org.hellocreate.full",
      "name": "Full",
      "version": "1.0.0",
      "api": ">=1.0 <2",
      "runtime": "lua",
      "entry": "main.lua",
      "permissions": ["ui.panel", "input.stroke"],
      "contributes": {
        "tools": [{ "id": "t.dot", "title": "Dot" }],
        "formats": [{ "id": "f.xyz", "title": "XYZ", "extensions": [".xyz"] }],
        "panels": [{ "id": "p.main", "title": "Main" }]
      }
    }"#;
    let script = r#"
      function activate(plugin)
        plugin.tools.register(Tool({
          id = "t.dot", title = "Dot", icon = "",
          on_pointer = function(sample) _last_x = sample.x end,
        }))
        plugin.formats.register_importer(Importer({
          id = "f.xyz", extensions = { "xyz" },
          probe = function(header) return 80 end,
          load = function(bytes) _loaded = #bytes end,
        }))
        plugin.panels.register({
          id = "p.main", title = "Main", location = "right",
          on_event = function(ev) _panel_ev = ev.kind end,
        })
        plugin.events.on("command.before", function(ev)
          if ev.id == "blocked" then return "cancel" end
        end)
        plugin.on_stroke_samples(function(batch)
          _samples = #batch.samples
        end)
      end
    "#;
    let pkg = build_zip(&[("plugin.json", manifest.as_bytes()), ("main.lua", script.as_bytes())]);
    let mut host = PluginHost::new();
    let m = host
        .activate(ActivateRequest {
            bytes: &pkg,
            granted: &["ui.panel".into(), "input.stroke".into()],
        })
        .unwrap();
    assert_eq!(host.tools(&m.id).len(), 1);
    assert_eq!(host.formats(&m.id).len(), 1);
    assert_eq!(host.panels(&m.id).len(), 1);
    assert_eq!(host.probe(&m.id, "f.xyz", "{}").unwrap(), 80);
    assert_eq!(
        host.deliver_event(&m.id, "command.before", r#"{"id":"blocked"}"#).unwrap(),
        "cancel"
    );
    host.pointer(&m.id, "t.dot", r#"{"phase":"move","x":42,"y":10}"#).unwrap();
    host.panel_event(&m.id, "p.main", r#"{"kind":"click"}"#).unwrap();
    host.deliver_samples(&m.id, r#"{"samples":[{"phase":"move","x":1,"y":2}]}"#).unwrap();
    host.check_script(
        &m.id,
        r#"assert(_last_x == 42 and _panel_ev == "click" and _samples == 1)"#,
    )
    .unwrap();
}

#[test]
fn lua_audio_ops_and_preferences_roundtrip() {
    reset_memory_shell();
    let manifest = r#"{
      "schemaVersion": 1,
      "id": "org.hellocreate.sound-api",
      "name": "Sound API",
      "version": "1.0.0",
      "api": ">=1.0 <2",
      "runtime": "lua",
      "entry": "main.lua",
      "permissions": ["audio.output", "ui.panel", "files.read:package"],
      "contributes": { "commands": [{ "id": "s.run", "title": "Run" }] }
    }"#;
    let script = r#"
      function activate(plugin)
        plugin.commands.register(Command({
          id = "s.run",
          title = "Run",
          run = function()
            local session = app.audio.open({ output = true })
            assert(session.id ~= nil, "audio session id required")
            app.audio.load_package(session.id, "paper.wav", "paper")
            app.audio.loop(session.id, nil, { buffer_key = "paper" })
            app.audio.set(session.id, { gain = 0.6, rate = 1.2, roughness = 0.4, fade_ms = 12 })
            app.audio.stop(session.id, { fade_ms = 20 })
            app.audio.close(session.id)

            plugin.preferences.set({ enabled = true, volume = 65 })
            local prefs = plugin.preferences.get()
            assert(prefs.enabled == true and prefs.volume == 65, "preferences roundtrip failed")
          end,
        }))
      end
    "#;
    let pkg = build_zip(&[
        ("plugin.json", manifest.as_bytes()),
        ("main.lua", script.as_bytes()),
        ("paper.wav", b"RIFF"),
    ]);
    let mut host = PluginHost::new();
    let m = host
        .activate(ActivateRequest {
            bytes: &pkg,
            granted: &["audio.output".into(), "ui.panel".into(), "files.read:package".into()],
        })
        .unwrap();
    host.run_command(&m.id, "s.run").expect("sound api command should run");
    assert_eq!(
        memory_audio_ops(),
        vec!["audio.load_package", "audio.loop", "audio.set", "audio.stop", "audio.close"]
    );
}

#[test]
fn shell_requests_include_plugin_id_and_panel_event_populates_value() {
    reset_memory_shell();
    let manifest = r#"{
      "schemaVersion": 1,
      "id": "org.hellocreate.studio-compat",
      "name": "Studio Compat",
      "version": "1.0.0",
      "api": ">=1.0 <2",
      "runtime": "lua",
      "entry": "main.lua",
      "permissions": ["document.read", "document.write", "ui.panel", "input.stroke"],
      "contributes": {
        "commands": [{ "id": "studio.open", "title": "Open" }],
        "panels": [{ "id": "studio.panel", "title": "Studio", "location": "window" }]
      }
    }"#;
    let script = r#"
      _seen_gain = 0
      _seen_samples = 0
      function activate(plugin)
        plugin.panels.register({
          id = "studio.panel",
          title = "Studio",
          location = "window",
          on_event = function(ev)
            if ev.id == "slider.gain" and type(ev.value) == "number" then
              _seen_gain = ev.value
              plugin.preferences.set({ gain = ev.value })
            end
          end,
        })
        plugin.commands.register(Command({
          id = "studio.open",
          title = "Open",
          run = function()
            app.panels.open("studio.panel", { title = "Studio", location = "window" })
            app.notify("面板已打开", "info")
          end,
        }))
        plugin.on_stroke_samples(function(samples)
          local last = samples[#samples]
          if last then
            _seen_samples = #samples
            app.panels.patch("studio.panel", { ["meter.pressure"] = last.pressure })
          end
        end)
      end
    "#;
    let pkg = build_zip(&[("plugin.json", manifest.as_bytes()), ("main.lua", script.as_bytes())]);
    let mut host = PluginHost::new();
    let m = host
        .activate(ActivateRequest {
            bytes: &pkg,
            granted: &[
                "document.read".into(),
                "document.write".into(),
                "ui.panel".into(),
                "input.stroke".into(),
            ],
        })
        .unwrap();
    host.run_command(&m.id, "studio.open").unwrap();
    host.panel_event(
        &m.id,
        "studio.panel",
        r#"{"id":"slider.gain","values":{"slider.gain":1.45}}"#,
    )
    .unwrap();
    host.deliver_samples(
        &m.id,
        r#"{"samples":[{"phase":"down","x":10,"y":20,"pressure":0.75}]}"#,
    )
    .unwrap();
    host.check_script(
        &m.id,
        r#"
          local prefs = plugin.preferences.get()
          assert(math.abs(_seen_gain - 1.45) < 1e-6, "ev.value must populate from ev.values[ev.id]")
          assert(math.abs(prefs.gain - 1.45) < 1e-6, "preferences must stay isolated by plugin id")
          assert(_seen_samples == 1, "samples[#samples] array indexing must work")
        "#,
    )
    .unwrap();
}

#[test]
fn tools_current_and_panel_refresh_roundtrip_in_lua() {
    reset_memory_shell();
    let manifest = r#"{
      "schemaVersion": 1,
      "id": "org.hellocreate.radial-test",
      "name": "Radial Test",
      "version": "1.2.0",
      "api": ">=1.0 <2",
      "runtime": "lua",
      "entry": "main.lua",
      "permissions": ["ui.panel"],
      "contributes": {
        "commands": [{ "id": "radial.toggle", "title": "Toggle" }],
        "tools": [{ "id": "radial.pen", "title": "Radial Pen" }],
        "panels": [{ "id": "radial.panel", "title": "Radial Settings", "location": "window" }]
      }
    }"#;
    let script = r#"
      local petals = 6
      function activate(plugin)
        plugin.panels.register({
          id = "radial.panel",
          title = "万花筒设置",
          location = "window",
          width = 280,
          height = 220,
          tree = function()
            return { type = "column", children = { { type = "slider", id = "slider.petals", value = petals } } }
          end,
          on_event = function(ev)
            if ev.id == "slider.petals" and type(ev.value) == "number" then
              petals = ev.value
              app.panels.refresh("radial.panel")
            end
          end,
        })
        plugin.tools.register(Tool({ id = "radial.pen", title = "万花筒笔", icon = "flare" }))
        plugin.commands.register(Command({
          id = "radial.toggle",
          title = "Toggle",
          run = function()
            local cur = app.tools.current()
            if cur.kind == "plugin" and cur.plugin == plugin.id and cur.pluginTool == "radial.pen" then
              app.panels.open("radial.panel")
              _toggled_panel = true
            else
              app.tools.select("radial.pen")
              _selected_once = true
            end
          end,
        }))
      end
    "#;
    let pkg = build_zip(&[("plugin.json", manifest.as_bytes()), ("main.lua", script.as_bytes())]);
    let mut host = PluginHost::new();
    let m = host
        .activate(ActivateRequest {
            bytes: &pkg,
            granted: &["ui.panel".into()],
        })
        .unwrap();
    // First run selects the tool; second run detects tool is active and opens settings panel.
    host.run_command(&m.id, "radial.toggle").unwrap();
    assert_eq!(hcp_plugin_host::memory_opened_panel(), "");
    host.run_command(&m.id, "radial.toggle").unwrap();
    assert_eq!(hcp_plugin_host::memory_opened_panel(), "radial.panel");
    host.panel_event(&m.id, "radial.panel", r#"{"id":"slider.petals","value":10}"#).unwrap();
    host.check_script(&m.id, r#"assert(_selected_once and _toggled_panel)"#).unwrap();
}

#[test]
fn studio_demo_fixture_activates_and_persists_slider_gain() {
    reset_memory_shell();
    let pkg = build_zip(&[
        ("plugin.json", include_bytes!("fixtures/studio-demo/plugin.json")),
        ("main.lua", include_bytes!("fixtures/studio-demo/main.lua")),
        ("util/format.lua", include_bytes!("fixtures/studio-demo/util/format.lua")),
    ]);
    let mut host = PluginHost::new();
    let m = host
        .activate(ActivateRequest {
            bytes: &pkg,
            granted: &[
                "document.read".into(),
                "document.write".into(),
                "ui.panel".into(),
                "input.stroke".into(),
            ],
        })
        .unwrap();
    assert_eq!(host.commands(&m.id).len(), 2);
    assert_eq!(host.panels(&m.id).len(), 1);
    host.run_command(&m.id, "studio.open").unwrap();
    host.panel_event(&m.id, "studio.panel", r#"{"id":"slider.gain","value":1.35}"#)
        .unwrap();
    host.check_script(
        &m.id,
        r#"
          local prefs = plugin.preferences.get()
          assert(math.abs(prefs.gain - 1.35) < 1e-6, "studio-demo slider.gain must auto-save preferences")
        "#,
    )
    .unwrap();
}
