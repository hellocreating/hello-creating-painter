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
use crate::pyawa::{arg_count, raise, string_arg, Vm};

const BOOTSTRAP: &str = include_str!("bootstrap.py");

thread_local! {
    static ACTIVE: RefCell<Option<ActiveCall>> = const { RefCell::new(None) };
}

struct ActiveCall {
    granted: BTreeSet<String>,
    commands: Vec<RegisteredCommand>,
}

/// One command the plugin registered during `activate`.
#[derive(Debug, Clone, serde::Serialize)]
pub struct RegisteredCommand {
    pub id: String,
    pub title: String,
}

/// Activation input from the shell. Permissions are the ones the user granted.
pub struct ActivateRequest<'a> {
    pub bytes: &'a [u8],
    pub granted: &'a [String],
}

struct LivePlugin {
    vm: Vm,
    main_class: bool,
    commands: Vec<RegisteredCommand>,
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
            });
        });
        let outcome = activate_vm(&vm, &manifest, &source);
        let registered = ACTIVE.with(|slot| slot.borrow_mut().take());
        let commands = registered.map(|call| call.commands).unwrap_or_default();
        outcome?;
        check_commands(&manifest, &commands)?;
        self.live.insert(
            manifest.id.clone(),
            LivePlugin {
                vm,
                main_class: manifest.main_class.is_some(),
                commands,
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

    /// Runs one registered command. Used by tests to prove instance state.
    pub fn run_command(&mut self, plugin_id: &str, command_id: &str) -> Result<(), HostError> {
        let live = self
            .live
            .get(plugin_id)
            .ok_or_else(|| HostError::new("插件未启用"))?;
        let source = format!("_hcp_run({command_id:?})");
        live.vm.exec(&source, "run-command")
    }

    /// Runs a check script inside one live plugin. A raise fails the check.
    pub fn check_script(&self, plugin_id: &str, source: &str) -> Result<(), HostError> {
        let live = self
            .live
            .get(plugin_id)
            .ok_or_else(|| HostError::new("插件未启用"))?;
        live.vm.exec(source, "check")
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

fn register_host_functions(vm: &Vm) -> Result<(), HostError> {
    vm.register("_hcp_command_add", host_command_add as PaHostFn, 2)?;
    vm.register("_hcp_require", host_require as PaHostFn, 1)?;
    vm.register("_hcp_log", host_log as PaHostFn, 1)?;
    Ok(())
}

unsafe extern "C-unwind" fn host_command_add(state: *mut pa_state) -> i32 {
    let argc = arg_count(state);
    if argc < 2 {
        return raise(state, "命令注册参数不足");
    }
    let Some(id) = string_arg(state, -2) else {
        return raise(state, "命令 id 不合法");
    };
    let title = string_arg(state, -1).unwrap_or_default();
    ACTIVE.with(|slot| {
        if let Some(call) = slot.borrow_mut().as_mut() {
            call.commands.push(RegisteredCommand { id, title });
        }
    });
    PA_OK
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
