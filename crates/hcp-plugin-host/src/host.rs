// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Activates one plugin in its own Pyawa instance and keeps the command list.

use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet};

use pyawa_abi::host::PaHostFn;
use pyawa_abi::pa_state;
use pyawa_abi::status::PA_OK;

use crate::manifest::{inspect_manifest, HostError, Manifest};
use crate::package::read_package;
use crate::pyawa::{push_string, raise, string_arg, Vm};
use crate::shell::call_shell;

const BOOTSTRAP: &str = include_str!("bootstrap.py");

thread_local! {
    static ACTIVE: RefCell<Option<ActiveCall>> = const { RefCell::new(None) };
}

struct ActiveCall {
    granted: BTreeSet<String>,
    commands: Vec<RegisteredCommand>,
    rails: Vec<RegisteredRail>,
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

    /// Loads the package, runs `activate`, and checks the command ids.
    pub fn activate(&mut self, request: ActivateRequest<'_>) -> Result<Manifest, HostError> {
        let package = read_package(request.bytes)?;
        let manifest = inspect_manifest(&package.manifest_json)?;
        let source = package
            .files
            .get(&manifest.entry)
            .ok_or_else(|| HostError::new("找不到插件入口"))?;
        let source = String::from_utf8(source.clone()).map_err(|_| HostError::new("插件入口不是 UTF-8"))?;
        self.deactivate(&manifest.id);
        let vm = Vm::new()?;
        register_host_functions(&vm)?;
        ACTIVE.with(|slot| {
            *slot.borrow_mut() = Some(ActiveCall {
                granted: request.granted.iter().cloned().collect(),
                commands: Vec::new(),
                rails: Vec::new(),
            });
        });
        let outcome = activate_vm(&vm, &manifest, &source);
        let registered = ACTIVE.with(|slot| slot.borrow_mut().take());
        let commands = registered
            .as_ref()
            .map(|call| {
                call.commands
                    .iter()
                    .filter(|item| !item.id.is_empty())
                    .cloned()
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();
        let rails = registered.map(|call| call.rails).unwrap_or_default();
        outcome?;
        check_commands(&manifest, &commands)?;
        check_rails(&manifest, &commands, &rails)?;
        self.live.insert(
            manifest.id.clone(),
            LivePlugin {
                vm,
                main_class: manifest.main_class.is_some(),
                granted: request.granted.iter().cloned().collect(),
                commands,
                rails,
            },
        );
        Ok(manifest)
    }

    /// Stops one plugin and drops its instance. Missing ids are ignored.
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
        self.live
            .get(id)
            .map(|live| live.commands.clone())
            .unwrap_or_default()
    }

    /// Left-rail buttons registered by one running plugin.
    pub fn rails(&self, id: &str) -> Vec<RegisteredRail> {
        self.live
            .get(id)
            .map(|live| live.rails.clone())
            .unwrap_or_default()
    }

    /// True when the command's `enabled` callback allows it to run.
    pub fn command_enabled(&self, plugin_id: &str, command_id: &str) -> bool {
        let Some(live) = self.live.get(plugin_id) else {
            return false;
        };
        with_grant(&live.granted, || {
            let source = format!("assert _hcp_enabled({command_id:?})\n");
            live.vm.exec(&source, "command-enabled").is_ok()
        })
    }

    /// Runs one registered command inside an implicit transaction.
    pub fn run_command(&mut self, plugin_id: &str, command_id: &str) -> Result<(), HostError> {
        let live = self
            .live
            .get(plugin_id)
            .ok_or_else(|| HostError::new("插件未启用"))?;
        with_grant(&live.granted, || {
            let source = format!("_hcp_run({command_id:?})");
            live.vm.exec(&source, "run-command")
        })
    }

    /// Runs a check script inside one live plugin. A raise fails the check.
    pub fn check_script(&self, plugin_id: &str, source: &str) -> Result<(), HostError> {
        let live = self
            .live
            .get(plugin_id)
            .ok_or_else(|| HostError::new("插件未启用"))?;
        with_grant(&live.granted, || live.vm.exec(source, "check"))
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
        "_hcp_make_plugin({:?}, {:?})",
        manifest.id, manifest.version
    );
    vm.exec(&setup, "hcp-plugin")?;
    vm.exec(source, &manifest.entry)?;
    if let Some(class_name) = &manifest.main_class {
        vm.activate_class(class_name)
    } else {
        vm.call_global_with_plugin("activate")
    }
}

fn check_commands(manifest: &Manifest, registered: &[RegisteredCommand]) -> Result<(), HostError> {
    let declared: BTreeSet<&str> = manifest
        .contributes
        .commands
        .iter()
        .map(|item| item.id.as_str())
        .collect();
    let actual: BTreeSet<&str> = registered.iter().map(|item| item.id.as_str()).collect();
    if declared != actual {
        return Err(HostError::new("激活注册的命令和清单不一致"));
    }
    Ok(())
}

fn check_rails(manifest: &Manifest, commands: &[RegisteredCommand], rails: &[RegisteredRail]) -> Result<(), HostError> {
    let declared: BTreeSet<&str> = manifest
        .contributes
        .rail_buttons
        .iter()
        .map(|item| item.id.as_str())
        .collect();
    let actual: BTreeSet<&str> = rails.iter().map(|item| item.id.as_str()).collect();
    if declared != actual {
        return Err(HostError::new("激活注册的左侧栏按钮和清单不一致"));
    }
    let command_ids: BTreeSet<&str> = commands.iter().map(|item| item.id.as_str()).collect();
    if rails.iter().any(|rail| !command_ids.contains(rail.command.as_str())) {
        return Err(HostError::new("左侧栏按钮必须指向本插件的命令"));
    }
    Ok(())
}

/// Runs `body` with the plugin's granted permissions visible to host callbacks.
fn with_grant<T>(granted: &BTreeSet<String>, body: impl FnOnce() -> T) -> T {
    ACTIVE.with(|slot| {
        *slot.borrow_mut() = Some(ActiveCall {
            granted: granted.clone(),
            commands: Vec::new(),
            rails: Vec::new(),
        });
    });
    let result = body();
    ACTIVE.with(|slot| {
        *slot.borrow_mut() = None;
    });
    result
}

fn register_host_functions(vm: &Vm) -> Result<(), HostError> {
    vm.register("_hcp_command_add", host_command_add as PaHostFn, 1)?;
    vm.register("_hcp_rail_add", host_rail_add as PaHostFn, 1)?;
    vm.register("_hcp_shell", host_shell as PaHostFn, 1)?;
    vm.register("_hcp_require", host_require as PaHostFn, 1)?;
    vm.register("_hcp_log", host_log as PaHostFn, 1)?;
    Ok(())
}

unsafe extern "C-unwind" fn host_command_add(state: *mut pa_state) -> i32 {
    let Some(raw) = string_arg(state, -1) else {
        return raise(state, "命令 id 不合法");
    };
    let Ok(value) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return raise(state, "命令 id 不合法");
    };
    let kind = value.get("kind").and_then(|item| item.as_str()).unwrap_or("command");
    if kind != "command" {
        return PA_OK;
    }
    let id = value.get("id").and_then(|item| item.as_str()).unwrap_or("").to_string();
    if id.is_empty() {
        return raise(state, "命令 id 不合法");
    }
    let title = value.get("title").and_then(|item| item.as_str()).unwrap_or("").to_string();
    let group = value
        .get("group")
        .and_then(|item| item.as_str())
        .unwrap_or("plugin")
        .to_string();
    let shortcut = value
        .get("shortcut")
        .and_then(|item| item.as_str())
        .map(str::to_string);
    ACTIVE.with(|slot| {
        if let Some(call) = slot.borrow_mut().as_mut() {
            call.commands.push(RegisteredCommand {
                id,
                title,
                group,
                shortcut,
            });
        }
    });
    PA_OK
}

unsafe extern "C-unwind" fn host_rail_add(state: *mut pa_state) -> i32 {
    let Some(raw) = string_arg(state, -1) else {
        return raise(state, "左侧栏按钮不合法");
    };
    let Ok(value) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return raise(state, "左侧栏按钮不合法");
    };
    ACTIVE.with(|slot| {
        if let Some(call) = slot.borrow_mut().as_mut() {
            call.rails.push(RegisteredRail {
                id: value.get("id").and_then(|item| item.as_str()).unwrap_or("").to_string(),
                title: value.get("title").and_then(|item| item.as_str()).unwrap_or("").to_string(),
                icon: value.get("icon").and_then(|item| item.as_str()).unwrap_or("").to_string(),
                command: value.get("command").and_then(|item| item.as_str()).unwrap_or("").to_string(),
            });
        }
    });
    PA_OK
}

unsafe extern "C-unwind" fn host_shell(state: *mut pa_state) -> i32 {
    let Some(request) = string_arg(state, -1) else {
        return raise(state, "宿主请求不合法");
    };
    let response = call_shell(&request);
    push_string(state, &response)
}

unsafe extern "C-unwind" fn host_require(state: *mut pa_state) -> i32 {
    let Some(permission) = string_arg(state, -1) else {
        return raise(state, "PermissionDenied");
    };
    let allowed = ACTIVE.with(|slot| {
        slot.borrow()
            .as_ref()
            .map(|call| call.granted.contains(&permission))
            .unwrap_or(false)
    });
    if allowed {
        PA_OK
    } else {
        raise(state, &format!("PermissionDenied: {permission}"))
    }
}

unsafe extern "C-unwind" fn host_log(_state: *mut pa_state) -> i32 {
    PA_OK
}
