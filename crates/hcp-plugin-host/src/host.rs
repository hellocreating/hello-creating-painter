// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

//! Activates one plugin in its own sandboxed Lua instance and keeps its registrations.

use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet};

use crate::lua_vm::Vm;
use crate::manifest::{inspect_manifest, HostError, Manifest};
use crate::package::read_package;
use crate::shell::{call_shell, clear_current_plugin, package_file_bytes, set_current_plugin};

const BOOTSTRAP: &str = include_str!("bootstrap.lua");

/// Command callbacks may run this long before the plugin is closed.
const COMMAND_BUDGET_MS: u128 = 2000;
/// Sample callbacks may run this long before the rest of the stroke is dropped.
const SAMPLE_BUDGET_MS: u128 = 50;

thread_local! {
    static ACTIVE: RefCell<Option<ActiveCall>> = const { RefCell::new(None) };
    static RESULT: RefCell<String> = const { RefCell::new(String::new()) };
}

struct ActiveCall {
    granted: BTreeSet<String>,
    commands: Vec<RegisteredCommand>,
    rails: Vec<RegisteredRail>,
    tools: Vec<RegisteredTool>,
    formats: Vec<RegisteredFormat>,
    panels: Vec<RegisteredPanel>,
}

/// One command the plugin registered during `activate`.
#[derive(Debug, Clone, serde::Serialize)]
pub struct RegisteredCommand {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub group: String,
    #[serde(default)]
    pub shortcut: Option<String>,
}

/// One left-rail button registered during `activate`.
#[derive(Debug, Clone, serde::Serialize)]
pub struct RegisteredRail {
    pub id: String,
    pub title: String,
    pub icon: String,
    pub command: String,
}

/// One tool registered during `activate`.
#[derive(Debug, Clone, serde::Serialize)]
pub struct RegisteredTool {
    pub id: String,
    pub title: String,
    pub icon: String,
}

/// One importer or exporter registered during `activate`.
#[derive(Debug, Clone, serde::Serialize)]
pub struct RegisteredFormat {
    pub id: String,
    pub kind: String,
    pub extensions: Vec<String>,
}

/// One panel registered during `activate`.
#[derive(Debug, Clone, serde::Serialize)]
pub struct RegisteredPanel {
    pub id: String,
    pub title: String,
    pub location: String,
}

/// One brush pack declared by the manifest and found in the package.
#[derive(Debug, Clone, serde::Serialize)]
pub struct RegisteredBrush {
    pub id: String,
    pub path: String,
    pub bytes: Vec<u8>,
}

/// Activation input from the shell. Permissions are the ones the user granted.
pub struct ActivateRequest<'a> {
    pub bytes: &'a [u8],
    pub granted: &'a [String],
}

struct LivePlugin {
    vm: Vm,
    main_class: bool,
    granted: BTreeSet<String>,
    commands: Vec<RegisteredCommand>,
    rails: Vec<RegisteredRail>,
    tools: Vec<RegisteredTool>,
    formats: Vec<RegisteredFormat>,
    panels: Vec<RegisteredPanel>,
    brushes: Vec<RegisteredBrush>,
    files: BTreeMap<String, Vec<u8>>,
    sample_muted: bool,
}

/// In-memory host. Disabled plugins are not kept here.
pub struct PluginHost {
    live: BTreeMap<String, LivePlugin>,
}

impl PluginHost {
    /// Empty host. No plugin is running yet.
    pub fn new() -> Self {
        Self {
            live: BTreeMap::new(),
        }
    }

    /// Loads the package, runs `activate`, and checks contribution ids against the manifest.
    pub fn activate(&mut self, request: ActivateRequest<'_>) -> Result<Manifest, HostError> {
        let package = read_package(request.bytes)?;
        let manifest = inspect_manifest(&package.manifest_json)?;
        let source = package
            .files
            .get(&manifest.entry)
            .ok_or_else(|| HostError::new("找不到插件入口"))?;
        let source = String::from_utf8(source.clone()).map_err(|_| HostError::new("插件入口不是 UTF-8"))?;
        self.deactivate(&manifest.id);
        let brushes = read_brushes(&manifest, &package.files)?;
        let granted = with_auto_grants(request.granted);
        let vm = Vm::new()?;
        let lua_modules = package
            .files
            .iter()
            .filter(|(name, _)| name.ends_with(".lua"))
            .filter_map(|(name, bytes)| {
                String::from_utf8(bytes.clone())
                    .ok()
                    .map(|src| (name.clone(), src))
            })
            .collect();
        vm.set_modules(lua_modules);
        register_host_functions(&vm)?;
        set_current_plugin(&manifest.id, package.files.clone());
        ACTIVE.with(|slot| {
            *slot.borrow_mut() = Some(ActiveCall {
                granted: granted.clone(),
                commands: Vec::new(),
                rails: Vec::new(),
                tools: Vec::new(),
                formats: Vec::new(),
                panels: Vec::new(),
            });
        });
        let outcome = activate_vm(&vm, &manifest, &source);
        let registered = ACTIVE.with(|slot| slot.borrow_mut().take());
        clear_current_plugin();
        let commands = registered
            .as_ref()
            .map(|call| call.commands.iter().filter(|item| !item.id.is_empty()).cloned().collect::<Vec<_>>())
            .unwrap_or_default();
        let rails = registered.as_ref().map(|call| call.rails.clone()).unwrap_or_default();
        let tools = registered.as_ref().map(|call| call.tools.clone()).unwrap_or_default();
        let panels = registered.as_ref().map(|call| call.panels.clone()).unwrap_or_default();
        let formats = registered.map(|call| call.formats).unwrap_or_default();
        outcome?;
        check_commands(&manifest, &commands)?;
        check_rails(&manifest, &commands, &rails)?;
        check_tools(&manifest, &tools)?;
        check_formats(&manifest, &formats)?;
        check_panels(&manifest, &panels)?;
        self.live.insert(
            manifest.id.clone(),
            LivePlugin {
                vm,
                main_class: manifest.main_class.is_some(),
                granted,
                commands,
                rails,
                tools,
                formats,
                panels,
                brushes,
                files: package.files,
                sample_muted: false,
            },
        );
        Ok(manifest)
    }

    /// Stops one plugin and drops its Lua VM. Missing ids are ignored.
    pub fn deactivate(&mut self, id: &str) {
        if let Some(live) = self.live.remove(id) {
            if live.main_class {
                let _ = live.vm.call_main_method("deactivate");
            } else if live.vm.has_global("deactivate") {
                let _ = live.vm.call_global_with_plugin("deactivate");
            }
        }
    }

    /// Commands registered by one running plugin.
    pub fn commands(&self, id: &str) -> Vec<RegisteredCommand> {
        self.live.get(id).map(|l| l.commands.clone()).unwrap_or_default()
    }

    /// Left-rail buttons registered by one running plugin.
    pub fn rails(&self, id: &str) -> Vec<RegisteredRail> {
        self.live.get(id).map(|l| l.rails.clone()).unwrap_or_default()
    }

    /// Tools registered by one running plugin.
    pub fn tools(&self, id: &str) -> Vec<RegisteredTool> {
        self.live.get(id).map(|l| l.tools.clone()).unwrap_or_default()
    }

    /// Importers and exporters registered by one running plugin.
    pub fn formats(&self, id: &str) -> Vec<RegisteredFormat> {
        self.live.get(id).map(|l| l.formats.clone()).unwrap_or_default()
    }

    /// Panels registered by one running plugin.
    pub fn panels(&self, id: &str) -> Vec<RegisteredPanel> {
        self.live.get(id).map(|l| l.panels.clone()).unwrap_or_default()
    }

    /// Brush packs this plugin contributes.
    pub fn brushes(&self, id: &str) -> Vec<RegisteredBrush> {
        self.live.get(id).map(|l| l.brushes.clone()).unwrap_or_default()
    }

    /// True when the command's `enabled` callback allows it to run.
    pub fn command_enabled(&self, plugin_id: &str, command_id: &str) -> bool {
        let Some(live) = self.live.get(plugin_id) else {
            return false;
        };
        bind_plugin(plugin_id, live);
        let cmd_lit = lua_string_literal(command_id);
        let enabled = with_grant(&live.granted, || {
            let source = format!("assert(_hcp_enabled({cmd_lit}))");
            live.vm.exec(&source, "command-enabled").is_ok()
        });
        clear_current_plugin();
        enabled
    }

    /// Runs one registered command under time and instruction budgets.
    pub fn run_command(&mut self, plugin_id: &str, command_id: &str) -> Result<(), HostError> {
        let started = now_ms();
        let result = {
            let live = self
                .live
                .get(plugin_id)
                .ok_or_else(|| HostError::new("插件未启用"))?;
            bind_plugin(plugin_id, live);
            let cmd_lit = lua_string_literal(command_id);
            let ran = with_grant(&live.granted, || {
                let source = format!("_hcp_run({cmd_lit})");
                live.vm.exec(&source, "run-command")
            });
            clear_current_plugin();
            ran
        };
        if elapsed_ms(started) > COMMAND_BUDGET_MS || matches!(&result, Err(e) if e.message == "BudgetExceeded") {
            self.deactivate(plugin_id);
            return Err(HostError::new("BudgetExceeded"));
        }
        result
    }

    /// Delivers one pointer sample to a plugin tool.
    pub fn pointer(&mut self, plugin_id: &str, tool_id: &str, sample_json: &str) -> Result<(), HostError> {
        let phase = sample_phase(sample_json);
        let live = self
            .live
            .get_mut(plugin_id)
            .ok_or_else(|| HostError::new("插件未启用"))?;
        if phase == "down" {
            live.sample_muted = false;
        }
        let granted = live.granted.clone();
        bind_plugin(plugin_id, live);
        let source = format!(
            "_hcp_pointer({}, {})",
            lua_string_literal(tool_id),
            lua_string_literal(sample_json)
        );
        let result = with_grant(&granted, || live.vm.exec(&source, "pointer"));
        clear_current_plugin();
        if phase == "cancel" || phase == "up" {
            live.sample_muted = false;
        }
        result
    }

    /// Scores one importer against a file header.
    pub fn probe(&self, plugin_id: &str, importer_id: &str, header_json: &str) -> Result<i32, HostError> {
        let live = self
            .live
            .get(plugin_id)
            .ok_or_else(|| HostError::new("插件未启用"))?;
        RESULT.with(|slot| slot.borrow_mut().clear());
        bind_plugin(plugin_id, live);
        let source = format!(
            "_hcp_probe({}, {})",
            lua_string_literal(importer_id),
            lua_string_literal(header_json)
        );
        let probed = with_grant(&live.granted, || live.vm.exec(&source, "probe"));
        clear_current_plugin();
        probed?;
        Ok(RESULT.with(|slot| slot.borrow().clone()).parse().unwrap_or(0))
    }

    /// Runs one importer on the file bytes.
    pub fn import_format(&mut self, plugin_id: &str, importer_id: &str, data_json: &str) -> Result<(), HostError> {
        let live = self
            .live
            .get(plugin_id)
            .ok_or_else(|| HostError::new("插件未启用"))?;
        bind_plugin(plugin_id, live);
        let imported = with_grant(&live.granted, || {
            crate::shell::set_format_bytes_json(data_json);
            let source = format!("_hcp_import({})", lua_string_literal(importer_id));
            live.vm.exec(&source, "import")
        });
        clear_current_plugin();
        imported
    }

    /// Runs one exporter and returns the written bytes as a JSON array.
    pub fn export_format(&mut self, plugin_id: &str, exporter_id: &str) -> Result<String, HostError> {
        let live = self
            .live
            .get(plugin_id)
            .ok_or_else(|| HostError::new("插件未启用"))?;
        RESULT.with(|slot| slot.borrow_mut().clear());
        bind_plugin(plugin_id, live);
        let source = format!("_hcp_export({})", lua_string_literal(exporter_id));
        let exported = with_grant(&live.granted, || live.vm.exec(&source, "export"));
        clear_current_plugin();
        exported?;
        Ok(RESULT.with(|slot| slot.borrow().clone()))
    }

    /// Delivers one stroke-sample batch. A slow callback mutes the rest of this stroke.
    pub fn deliver_samples(&mut self, plugin_id: &str, batch_json: &str) -> Result<(), HostError> {
        let phase = batch_phase(batch_json);
        let live = self
            .live
            .get_mut(plugin_id)
            .ok_or_else(|| HostError::new("插件未启用"))?;
        if phase == "down" {
            live.sample_muted = false;
        }
        if live.sample_muted && phase != "up" && phase != "cancel" && phase != "down" {
            return Ok(());
        }
        let started = now_ms();
        let granted = live.granted.clone();
        bind_plugin(plugin_id, live);
        let source = format!("_hcp_samples({})", lua_string_literal(batch_json));
        let result = with_grant(&granted, || live.vm.exec(&source, "samples"));
        clear_current_plugin();
        if elapsed_ms(started) > SAMPLE_BUDGET_MS {
            live.sample_muted = true;
        }
        if phase == "up" || phase == "cancel" {
            live.sample_muted = false;
        }
        result
    }

    /// Runs a check script inside one live plugin.
    pub fn check_script(&self, plugin_id: &str, source: &str) -> Result<(), HostError> {
        let live = self
            .live
            .get(plugin_id)
            .ok_or_else(|| HostError::new("插件未启用"))?;
        bind_plugin(plugin_id, live);
        let checked = with_grant(&live.granted, || live.vm.exec(source, "check"));
        clear_current_plugin();
        checked
    }

    /// Delivers one panel control event to the plugin's `on_event`.
    pub fn panel_event(&mut self, plugin_id: &str, panel_id: &str, event_json: &str) -> Result<(), HostError> {
        let live = self
            .live
            .get(plugin_id)
            .ok_or_else(|| HostError::new("插件未启用"))?;
        bind_plugin(plugin_id, live);
        let source = format!(
            "_hcp_panel_event({}, {})",
            lua_string_literal(panel_id),
            lua_string_literal(event_json)
        );
        let result = with_grant(&live.granted, || live.vm.exec(&source, "panel-event"));
        clear_current_plugin();
        result
    }

    /// Delivers one subscribed event. `command.before` returns `cancel` when a handler cancels.
    pub fn deliver_event(&mut self, plugin_id: &str, name: &str, payload_json: &str) -> Result<String, HostError> {
        let live = self
            .live
            .get(plugin_id)
            .ok_or_else(|| HostError::new("插件未启用"))?;
        RESULT.with(|slot| slot.borrow_mut().clear());
        bind_plugin(plugin_id, live);
        let source = format!(
            "_hcp_event({}, {})",
            lua_string_literal(name),
            lua_string_literal(payload_json)
        );
        let result = with_grant(&live.granted, || live.vm.exec(&source, "event"));
        clear_current_plugin();
        result?;
        Ok(RESULT.with(|slot| slot.borrow().clone()))
    }

    /// Runs one task item callback.
    pub fn task_item(&mut self, plugin_id: &str, index: u32) -> Result<(), HostError> {
        let live = self
            .live
            .get(plugin_id)
            .ok_or_else(|| HostError::new("插件未启用"))?;
        bind_plugin(plugin_id, live);
        let source = format!("_hcp_task_item({index})");
        let result = with_grant(&live.granted, || live.vm.exec(&source, "task-item"));
        clear_current_plugin();
        result
    }
}

impl Default for PluginHost {
    fn default() -> Self {
        Self::new()
    }
}

fn activate_vm(vm: &Vm, manifest: &Manifest, source: &str) -> Result<(), HostError> {
    vm.exec(BOOTSTRAP, "hcp-bootstrap")?;
    let setup = format!(
        "_hcp_make_plugin({}, {})",
        lua_string_literal(&manifest.id),
        lua_string_literal(&manifest.version)
    );
    vm.exec(&setup, "hcp-plugin")?;
    vm.exec(source, &manifest.entry)?;
    if let Some(class_name) = &manifest.main_class {
        vm.activate_class(class_name)
    } else {
        vm.call_global_with_plugin("activate")
    }
}

fn register_host_functions(vm: &Vm) -> Result<(), HostError> {
    vm.register("_hcp_command_add", host_command_add)?;
    vm.register("_hcp_rail_add", host_rail_add)?;
    vm.register("_hcp_tool_add", host_tool_add)?;
    vm.register("_hcp_format_add", host_format_add)?;
    vm.register("_hcp_panel_add", host_panel_add)?;
    vm.register("_hcp_store", host_store)?;
    vm.register("_hcp_shell", host_shell)?;
    vm.register("_hcp_package_read", host_package_read)?;
    vm.register("_hcp_require", host_require)?;
    vm.register("_hcp_log", host_log)?;
    Ok(())
}

fn host_command_add(raw: &str) -> Result<String, String> {
    let val: serde_json::Value = serde_json::from_str(raw).map_err(|_| "命令不合法".to_string())?;
    let cmd = RegisteredCommand {
        id: val.get("id").and_then(|v| v.as_str()).unwrap_or_default().to_string(),
        title: val.get("title").and_then(|v| v.as_str()).unwrap_or_default().to_string(),
        group: val.get("group").and_then(|v| v.as_str()).unwrap_or("plugin").to_string(),
        shortcut: val.get("shortcut").and_then(|v| v.as_str()).map(str::to_string),
    };
    ACTIVE.with(|slot| {
        if let Some(active) = slot.borrow_mut().as_mut() {
            active.commands.push(cmd);
        }
    });
    Ok(String::new())
}

fn host_rail_add(raw: &str) -> Result<String, String> {
    let val: serde_json::Value = serde_json::from_str(raw).map_err(|_| "左侧栏按钮不合法".to_string())?;
    let btn = RegisteredRail {
        id: val.get("id").and_then(|v| v.as_str()).unwrap_or_default().to_string(),
        title: val.get("title").and_then(|v| v.as_str()).unwrap_or_default().to_string(),
        icon: val.get("icon").and_then(|v| v.as_str()).unwrap_or_default().to_string(),
        command: val.get("command").and_then(|v| v.as_str()).unwrap_or_default().to_string(),
    };
    ACTIVE.with(|slot| {
        if let Some(active) = slot.borrow_mut().as_mut() {
            active.rails.push(btn);
        }
    });
    Ok(String::new())
}

fn host_tool_add(raw: &str) -> Result<String, String> {
    let val: serde_json::Value = serde_json::from_str(raw).map_err(|_| "工具不合法".to_string())?;
    let tool = RegisteredTool {
        id: val.get("id").and_then(|v| v.as_str()).unwrap_or_default().to_string(),
        title: val.get("title").and_then(|v| v.as_str()).unwrap_or_default().to_string(),
        icon: val.get("icon").and_then(|v| v.as_str()).unwrap_or_default().to_string(),
    };
    ACTIVE.with(|slot| {
        if let Some(active) = slot.borrow_mut().as_mut() {
            active.tools.push(tool);
        }
    });
    Ok(String::new())
}

fn host_format_add(raw: &str) -> Result<String, String> {
    let val: serde_json::Value = serde_json::from_str(raw).map_err(|_| "格式不合法".to_string())?;
    let fmt = RegisteredFormat {
        id: val.get("id").and_then(|v| v.as_str()).unwrap_or_default().to_string(),
        kind: val.get("kind").and_then(|v| v.as_str()).unwrap_or_default().to_string(),
        extensions: val
            .get("extensions")
            .and_then(|v| v.as_array())
            .map(|a| a.iter().filter_map(|x| x.as_str()).map(str::to_string).collect())
            .unwrap_or_default(),
    };
    ACTIVE.with(|slot| {
        if let Some(active) = slot.borrow_mut().as_mut() {
            active.formats.push(fmt);
        }
    });
    Ok(String::new())
}

fn host_panel_add(raw: &str) -> Result<String, String> {
    let val: serde_json::Value = serde_json::from_str(raw).map_err(|_| "面板不合法".to_string())?;
    let panel = RegisteredPanel {
        id: val.get("id").and_then(|v| v.as_str()).unwrap_or_default().to_string(),
        title: val.get("title").and_then(|v| v.as_str()).unwrap_or_default().to_string(),
        location: val.get("location").and_then(|v| v.as_str()).unwrap_or("right").to_string(),
    };
    ACTIVE.with(|slot| {
        if let Some(active) = slot.borrow_mut().as_mut() {
            active.panels.push(panel);
        }
    });
    Ok(String::new())
}

fn host_store(text: &str) -> Result<String, String> {
    RESULT.with(|slot| *slot.borrow_mut() = text.to_string());
    Ok(String::new())
}

fn host_shell(raw: &str) -> Result<String, String> {
    Ok(call_shell(raw))
}

fn host_package_read(path: &str) -> Result<String, String> {
    let bytes = package_file_bytes(path)?;
    String::from_utf8(bytes).map_err(|_| "包内文件不是 UTF-8".to_string())
}

fn host_require(permission: &str) -> Result<String, String> {
    let allowed = ACTIVE.with(|slot| {
        slot.borrow()
            .as_ref()
            .map(|a| a.granted.contains(permission))
            .unwrap_or(false)
    });
    if allowed {
        Ok(String::new())
    } else {
        Err(format!("PermissionDenied: {permission}"))
    }
}

fn host_log(_message: &str) -> Result<String, String> {
    Ok(String::new())
}

fn check_commands(manifest: &Manifest, registered: &[RegisteredCommand]) -> Result<(), HostError> {
    let declared: BTreeSet<&str> = manifest.contributes.commands.iter().map(|i| i.id.as_str()).collect();
    let actual: BTreeSet<&str> = registered.iter().map(|i| i.id.as_str()).collect();
    if declared != actual {
        return Err(HostError::new("激活注册的命令和清单不一致"));
    }
    Ok(())
}

fn check_tools(manifest: &Manifest, tools: &[RegisteredTool]) -> Result<(), HostError> {
    let declared: BTreeSet<&str> = manifest.contributes.tools.iter().map(|i| i.id.as_str()).collect();
    let actual: BTreeSet<&str> = tools.iter().map(|i| i.id.as_str()).collect();
    if declared != actual {
        return Err(HostError::new("激活注册的工具和清单不一致"));
    }
    Ok(())
}

fn check_formats(manifest: &Manifest, formats: &[RegisteredFormat]) -> Result<(), HostError> {
    let declared: BTreeSet<&str> = manifest.contributes.formats.iter().map(|i| i.id.as_str()).collect();
    let actual: BTreeSet<&str> = formats.iter().map(|i| i.id.as_str()).collect();
    if declared != actual {
        return Err(HostError::new("激活注册的格式和清单不一致"));
    }
    for format in formats {
        let Some(declared) = manifest.contributes.formats.iter().find(|i| i.id == format.id) else {
            return Err(HostError::new("激活注册的格式和清单不一致"));
        };
        let mut wanted = declared.extensions.clone();
        let mut got = format.extensions.clone();
        wanted.sort();
        got.sort();
        if wanted != got {
            return Err(HostError::new("格式扩展名和清单不一致"));
        }
    }
    Ok(())
}

fn check_rails(manifest: &Manifest, commands: &[RegisteredCommand], rails: &[RegisteredRail]) -> Result<(), HostError> {
    let declared: BTreeSet<&str> = manifest.contributes.rail_buttons.iter().map(|i| i.id.as_str()).collect();
    let actual: BTreeSet<&str> = rails.iter().map(|i| i.id.as_str()).collect();
    if declared != actual {
        return Err(HostError::new("激活注册的左侧栏按钮和清单不一致"));
    }
    let command_ids: BTreeSet<&str> = commands.iter().map(|i| i.id.as_str()).collect();
    if rails.iter().any(|r| !command_ids.contains(r.command.as_str())) {
        return Err(HostError::new("左侧栏按钮必须指向本插件的命令"));
    }
    Ok(())
}

fn check_panels(manifest: &Manifest, panels: &[RegisteredPanel]) -> Result<(), HostError> {
    let declared: BTreeSet<&str> = manifest.contributes.panels.iter().map(|i| i.id.as_str()).collect();
    let actual: BTreeSet<&str> = panels.iter().map(|i| i.id.as_str()).collect();
    if declared != actual {
        return Err(HostError::new("激活注册的面板和清单不一致"));
    }
    Ok(())
}

fn with_grant<T>(granted: &BTreeSet<String>, body: impl FnOnce() -> T) -> T {
    ACTIVE.with(|slot| {
        *slot.borrow_mut() = Some(ActiveCall {
            granted: granted.clone(),
            commands: Vec::new(),
            rails: Vec::new(),
            tools: Vec::new(),
            formats: Vec::new(),
            panels: Vec::new(),
        });
    });
    let result = body();
    ACTIVE.with(|slot| {
        *slot.borrow_mut() = None;
    });
    result
}

fn bind_plugin(id: &str, live: &LivePlugin) {
    set_current_plugin(id, live.files.clone());
}

fn with_auto_grants(granted: &[String]) -> BTreeSet<String> {
    let mut set: BTreeSet<String> = granted.iter().cloned().collect();
    set.insert("files.read:package".into());
    set.insert("files.read:plugin-data".into());
    set.insert("files.write:plugin-data".into());
    set
}

fn read_brushes(manifest: &Manifest, files: &BTreeMap<String, Vec<u8>>) -> Result<Vec<RegisteredBrush>, HostError> {
    let mut brushes = Vec::new();
    for brush in &manifest.contributes.brushes {
        let bytes = files
            .get(&brush.path)
            .ok_or_else(|| HostError::new("找不到笔刷包"))?
            .clone();
        brushes.push(RegisteredBrush {
            id: brush.id.clone(),
            path: brush.path.clone(),
            bytes,
        });
    }
    Ok(brushes)
}

fn lua_string_literal(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for ch in s.chars() {
        match ch {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\0' => out.push_str("\\0"),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn sample_phase(sample_json: &str) -> String {
    serde_json::from_str::<serde_json::Value>(sample_json)
        .ok()
        .and_then(|v| v.get("phase").and_then(|p| p.as_str()).map(str::to_string))
        .unwrap_or_default()
}

fn batch_phase(batch_json: &str) -> String {
    serde_json::from_str::<serde_json::Value>(batch_json)
        .ok()
        .and_then(|v| {
            v.get("samples")
                .and_then(|s| s.as_array())
                .and_then(|a| a.first())
                .and_then(|f| f.get("phase"))
                .and_then(|p| p.as_str())
                .map(str::to_string)
        })
        .unwrap_or_default()
}

#[cfg(not(target_arch = "wasm32"))]
fn now_ms() -> u128 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

#[cfg(target_arch = "wasm32")]
fn now_ms() -> u128 {
    0
}

fn elapsed_ms(started: u128) -> u128 {
    now_ms().saturating_sub(started)
}
