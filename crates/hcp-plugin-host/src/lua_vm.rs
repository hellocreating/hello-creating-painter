// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

//! Sandboxed Lua 5.4 VM wrapper built on `mlua` with vendored PUC Lua 5.4.
//!
//! One plugin owns one `Lua` instance. Only safe libraries are loaded; `io`,
//! `package`, `loadfile` and `dofile` are removed. `os` exposes only `time`,
//! `clock` and `date`; `debug` exposes only `traceback`; `require` is a
//! package-local loader backed by the plugin ZIP in memory.

use std::cell::{Cell, RefCell};
use std::collections::{HashMap, HashSet};
use std::rc::Rc;
#[cfg(not(target_arch = "wasm32"))]
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use mlua::{Error as LuaError, HookTriggers, Lua, LuaOptions, StdLib, Value, VmState};
use serde_json::Value as JsonValue;

use crate::manifest::HostError;

/// Default instruction budget for one Lua call so infinite loops cannot hang the host.
const DEFAULT_FUEL: i32 = 2_000_000;
/// How many Lua instructions run between hook checks.
const HOOK_STEP: u32 = 1_000;

/// Host callback taking one UTF-8 string argument and returning either a string or an error.
pub type HostStringFn = fn(&str) -> Result<String, String>;

/// One isolated Lua VM instance. Dropping it discards all plugin state.
pub struct Vm {
    lua: Lua,
    fuel_left: Rc<Cell<i32>>,
    over_budget: Rc<Cell<bool>>,
    modules: Rc<RefCell<HashMap<String, String>>>,
}

impl Vm {
    /// Creates a fresh sandboxed Lua VM with safe core libraries only.
    pub fn new() -> Result<Self, HostError> {
        let libs = StdLib::COROUTINE | StdLib::TABLE | StdLib::STRING | StdLib::UTF8 | StdLib::MATH;
        let lua = Lua::new_with(libs, LuaOptions::default())
            .map_err(|err| HostError::new(format!("无法创建 Lua 运行时：{err}")))?;

        let fuel_left = Rc::new(Cell::new(DEFAULT_FUEL));
        let over_budget = Rc::new(Cell::new(false));
        {
            let fuel = Rc::clone(&fuel_left);
            let over = Rc::clone(&over_budget);
            lua.set_global_hook(
                HookTriggers::new().every_nth_instruction(HOOK_STEP),
                move |_lua, _debug| {
                    if over.get() {
                        return Err(LuaError::RuntimeError("BudgetExceeded".into()));
                    }
                    let left = fuel.get();
                    if left <= 0 {
                        over.set(true);
                        return Err(LuaError::RuntimeError("BudgetExceeded".into()));
                    }
                    fuel.set(left.saturating_sub(HOOK_STEP as i32));
                    if fuel.get() <= 0 {
                        over.set(true);
                        return Err(LuaError::RuntimeError("BudgetExceeded".into()));
                    }
                    Ok(VmState::Continue)
                },
            )
            .map_err(|err| HostError::new(format!("无法创建 Lua 运行时：{err}")))?;
        }

        let globals = lua.globals();
        // Pure-Rust read-only os time helpers so StdLib::OS is never loaded into the Lua state.
        let safe_os = lua
            .create_table()
            .map_err(|err| HostError::new(format!("无法创建 Lua 运行时：{err}")))?;
        let os_time = lua
            .create_function(|_lua, ()| Ok(unix_time_secs()))
            .map_err(|err| HostError::new(format!("无法创建 Lua 运行时：{err}")))?;
        #[cfg(not(target_arch = "wasm32"))]
        let started_at = Instant::now();
        #[cfg(target_arch = "wasm32")]
        let started_ms = wasm_now_ms();
        let os_clock = lua
            .create_function(move |_lua, ()| {
                #[cfg(not(target_arch = "wasm32"))]
                {
                    Ok(started_at.elapsed().as_secs_f64())
                }
                #[cfg(target_arch = "wasm32")]
                {
                    Ok(((wasm_now_ms() - started_ms).max(0.0)) / 1000.0)
                }
            })
            .map_err(|err| HostError::new(format!("无法创建 Lua 运行时：{err}")))?;
        let os_date = lua
            .create_function(|_lua, (fmt, ts): (Option<String>, Option<i64>)| {
                let secs = ts.unwrap_or_else(unix_time_secs);
                let pattern = fmt.as_deref().unwrap_or("%Y-%m-%dT%H:%M:%SZ");
                if pattern == "*t" {
                    let secs_in_day = secs.rem_euclid(86_400);
                    let hour = secs_in_day / 3_600;
                    let min = (secs_in_day % 3_600) / 60;
                    let sec = secs_in_day % 60;
                    return Ok(format!(
                        "{{\"hour\":{hour},\"min\":{min},\"sec\":{sec},\"epoch\":{secs}}}"
                    ));
                }
                Ok(secs.to_string())
            })
            .map_err(|err| HostError::new(format!("无法创建 Lua 运行时：{err}")))?;
        safe_os
            .set("time", os_time)
            .map_err(|err| HostError::new(format!("无法创建 Lua 运行时：{err}")))?;
        safe_os
            .set("clock", os_clock)
            .map_err(|err| HostError::new(format!("无法创建 Lua 运行时：{err}")))?;
        safe_os
            .set("date", os_date)
            .map_err(|err| HostError::new(format!("无法创建 Lua 运行时：{err}")))?;
        // Safe debug.traceback without loading the unsafe debug library.
        let safe_debug = lua
            .create_table()
            .map_err(|err| HostError::new(format!("无法创建 Lua 运行时：{err}")))?;
        let traceback_fn = lua
            .create_function(|lua, (msg, level): (Option<Value>, Option<usize>)| {
                let prefix = msg.map(value_to_string).unwrap_or_default();
                let mut frames = Vec::new();
                let start = level.unwrap_or(1);
                for idx in start..start + 32 {
                    let Some(info) = lua.inspect_stack(idx, |debug| {
                        let names = debug.names();
                        let source = debug.source();
                        let line = debug.current_line().unwrap_or(0);
                        let src = source
                            .short_src
                            .map(|s| s.to_string())
                            .unwrap_or_else(|| "?".to_string());
                        let name = names
                            .name
                            .map(|s| format!("in function '{s}'"))
                            .unwrap_or_default();
                        format!("\t{src}:{line}: {name}")
                    }) else {
                        break;
                    };
                    frames.push(info);
                }
                if prefix.is_empty() {
                    Ok(format!("stack traceback:\n{}", frames.join("\n")))
                } else {
                    Ok(format!("{prefix}\nstack traceback:\n{}", frames.join("\n")))
                }
            })
            .map_err(|err| HostError::new(format!("无法创建 Lua 运行时：{err}")))?;
        safe_debug
            .set("traceback", traceback_fn)
            .map_err(|err| HostError::new(format!("无法创建 Lua 运行时：{err}")))?;
        // These libraries are not loaded, and the base-library loaders are removed.
        for forbidden in [
            "io", "os", "debug", "package", "require", "loadfile", "dofile",
        ] {
            globals
                .set(forbidden, Value::Nil)
                .map_err(|err| HostError::new(format!("无法创建 Lua 运行时：{err}")))?;
        }
        globals
            .set("os", safe_os)
            .map_err(|err| HostError::new(format!("无法创建 Lua 运行时：{err}")))?;
        globals
            .set("debug", safe_debug)
            .map_err(|err| HostError::new(format!("无法创建 Lua 运行时：{err}")))?;

        // Package-local require() backed strictly by in-memory .lua entries from the plugin ZIP.
        let modules: Rc<RefCell<HashMap<String, String>>> = Rc::new(RefCell::new(HashMap::new()));
        let loaded: Rc<RefCell<HashMap<String, mlua::RegistryKey>>> =
            Rc::new(RefCell::new(HashMap::new()));
        let loading: Rc<RefCell<HashSet<String>>> = Rc::new(RefCell::new(HashSet::new()));
        let require_modules = Rc::clone(&modules);
        let require_loaded = Rc::clone(&loaded);
        let require_loading = Rc::clone(&loading);
        let safe_require = lua
            .create_function(move |lua, raw: mlua::LuaString| {
                let modname = raw
                    .to_str()
                    .map_err(|_| LuaError::RuntimeError("require: invalid UTF-8 module name".into()))?;
                let (resolved, source) = {
                    let map = require_modules.borrow();
                    resolve_module(&map, &modname)
                        .map_err(LuaError::RuntimeError)?
                };
                if let Some(key) = require_loaded.borrow().get(&resolved) {
                    return lua.registry_value::<Value>(key);
                }
                if !require_loading.borrow_mut().insert(resolved.clone()) {
                    return Err(LuaError::RuntimeError(format!(
                        "require: circular dependency loading '{modname}'"
                    )));
                }
                if source.as_bytes().first() == Some(&0x1b) {
                    require_loading.borrow_mut().remove(&resolved);
                    return Err(LuaError::RuntimeError(format!(
                        "require: binary bytecode not allowed in '{modname}'"
                    )));
                }
                let result = lua
                    .load(&source)
                    .set_name(format!("@{resolved}"))
                    .eval::<Value>();
                require_loading.borrow_mut().remove(&resolved);
                let value = match result? {
                    Value::Nil => Value::Boolean(true),
                    other => other,
                };
                let key = lua.create_registry_value(value.clone())?;
                require_loaded.borrow_mut().insert(resolved, key);
                Ok(value)
            })
            .map_err(|err| HostError::new(format!("无法创建 Lua 运行时：{err}")))?;
        globals
            .set("require", safe_require)
            .map_err(|err| HostError::new(format!("无法创建 Lua 运行时：{err}")))?;

        // Register JSON codec helpers backed by serde_json.
        let decode = lua
            .create_function(|lua, raw: mlua::LuaString| {
                let text = raw
                    .to_str()
                    .map_err(|_| LuaError::RuntimeError("invalid UTF-8".into()))?;
                let parsed: JsonValue = serde_json::from_str(&text)
                    .map_err(|err| LuaError::RuntimeError(format!("json decode: {err}")))?;
                json_to_lua(lua, &parsed)
            })
            .map_err(|err| HostError::new(format!("无法创建 Lua 运行时：{err}")))?;
        let encode = lua
            .create_function(|_lua, value: Value| {
                let json = lua_to_json(&value);
                serde_json::to_string(&json)
                    .map_err(|err| LuaError::RuntimeError(format!("json encode: {err}")))
            })
            .map_err(|err| HostError::new(format!("无法创建 Lua 运行时：{err}")))?;
        globals
            .set("_json_loads", decode)
            .map_err(|err| HostError::new(format!("无法创建 Lua 运行时：{err}")))?;
        globals
            .set("_json_dumps", encode)
            .map_err(|err| HostError::new(format!("无法创建 Lua 运行时：{err}")))?;

        Ok(Self {
            lua,
            fuel_left,
            over_budget,
            modules,
        })
    }

    /// Registers in-memory `.lua` files from the plugin package for package-local `require`.
    pub fn set_modules(&self, modules: HashMap<String, String>) {
        *self.modules.borrow_mut() = modules;
    }

    /// Registers one host function taking a single string argument and returning a string.
    pub fn register(&self, name: &str, func: HostStringFn) -> Result<(), HostError> {
        let callback = self
            .lua
            .create_function(move |_lua, value: Option<Value>| {
                let text = value.map(value_to_string).unwrap_or_default();
                func(&text).map_err(LuaError::RuntimeError)
            })
            .map_err(|err| HostError::new(format!("注册宿主函数失败：{err}")))?;
        self.lua
            .globals()
            .set(name, callback)
            .map_err(|err| HostError::new(format!("注册宿主函数失败：{err}")))
    }

    /// Compiles and executes Lua source code under the default instruction budget.
    pub fn exec(&self, source: &str, chunk: &str) -> Result<(), HostError> {
        self.exec_with_fuel(source, chunk, DEFAULT_FUEL)
    }

    /// Compiles and executes Lua source code under an explicit instruction budget.
    pub fn exec_with_fuel(
        &self,
        source: &str,
        chunk: &str,
        fuel_limit: i32,
    ) -> Result<(), HostError> {
        self.fuel_left.set(fuel_limit);
        self.over_budget.set(false);
        let result = self.lua.load(source).set_name(chunk).exec();
        let over = self.over_budget.replace(false);
        if over {
            return Err(HostError::new("BudgetExceeded"));
        }
        result.map_err(|err| HostError::new(err.to_string()))
    }

    /// True when a global name exists and is not `nil`.
    pub fn has_global(&self, name: &str) -> bool {
        self.lua
            .globals()
            .get::<Value>(name)
            .map(|value| !value.is_nil())
            .unwrap_or(false)
    }

    /// Calls a global function `name(plugin)`.
    pub fn call_global_with_plugin(&self, name: &str) -> Result<(), HostError> {
        let call = format!("{name}(plugin)");
        self.exec(&call, name)
    }

    /// Constructs `mainClass()` (a Lua table/function) and invokes `activate(plugin)`.
    pub fn activate_class(&self, class_name: &str) -> Result<(), HostError> {
        let script = format!("_hcp_main = {class_name}()\n_hcp_main:activate(plugin)");
        self.exec(&script, class_name)
    }

    /// Calls `_hcp_main:<method>(plugin)` if present.
    pub fn call_main_method(&self, method: &str) -> Result<(), HostError> {
        let script =
            format!("if _hcp_main and _hcp_main.{method} then _hcp_main:{method}(plugin) end");
        self.exec(&script, method)
    }
}

#[cfg(target_arch = "wasm32")]
#[link(wasm_import_module = "wasi_snapshot_preview1")]
extern "C" {
    fn clock_time_get(clock_id: u32, precision: u64, time_ptr: *mut u64) -> u16;
}

#[cfg(target_arch = "wasm32")]
fn wasm_now_ms() -> f64 {
    let mut ns: u64 = 0;
    // Calls the host's existing WASI clock_time_get shim (backed by Date.now()).
    let err = unsafe { clock_time_get(0, 0, &mut ns as *mut u64) };
    if err == 0 {
        (ns as f64) / 1_000_000.0
    } else {
        0.0
    }
}

fn unix_time_secs() -> i64 {
    #[cfg(not(target_arch = "wasm32"))]
    {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0)
    }
    #[cfg(target_arch = "wasm32")]
    {
        (wasm_now_ms() / 1000.0) as i64
    }
}

fn resolve_module(modules: &HashMap<String, String>, modname: &str) -> Result<(String, String), String> {
    let trimmed = modname.trim();
    if trimmed.is_empty()
        || trimmed.starts_with('/')
        || trimmed.contains('\\')
        || trimmed.split('/').any(|part| part == "..")
        || trimmed.contains("..")
    {
        return Err(format!("require: invalid module name '{modname}'"));
    }
    let rel = trimmed.strip_suffix(".lua").unwrap_or(trimmed).replace('.', "/");
    let candidates = [
        trimmed.to_string(),
        format!("{rel}.lua"),
        format!("{rel}/init.lua"),
    ];
    for candidate in candidates {
        if let Some(src) = modules.get(&candidate) {
            return Ok((candidate, src.clone()));
        }
    }
    Err(format!("require: module '{modname}' not found in plugin package"))
}

fn value_to_string(value: Value) -> String {
    match value {
        Value::Nil => String::new(),
        Value::Boolean(b) => b.to_string(),
        Value::Integer(i) => i.to_string(),
        Value::Number(n) => n.to_string(),
        Value::String(s) => s.to_str().map(|text| text.to_string()).unwrap_or_default(),
        _ => String::new(),
    }
}

fn json_to_lua(lua: &Lua, value: &JsonValue) -> mlua::Result<Value> {
    Ok(match value {
        JsonValue::Null => Value::Nil,
        JsonValue::Bool(b) => Value::Boolean(*b),
        JsonValue::Number(n) => {
            if let Some(i) = n.as_i64() {
                Value::Integer(i)
            } else {
                Value::Number(n.as_f64().unwrap_or(0.0))
            }
        }
        JsonValue::String(s) => Value::String(lua.create_string(s.as_bytes())?),
        JsonValue::Array(items) => {
            let tbl = lua.create_table()?;
            for (idx, item) in items.iter().enumerate() {
                tbl.set(idx + 1, json_to_lua(lua, item)?)?;
            }
            Value::Table(tbl)
        }
        JsonValue::Object(map) => {
            let tbl = lua.create_table()?;
            for (k, v) in map {
                tbl.set(k.as_str(), json_to_lua(lua, v)?)?;
            }
            Value::Table(tbl)
        }
    })
}

fn lua_to_json(value: &Value) -> JsonValue {
    match value {
        Value::Nil => JsonValue::Null,
        Value::Boolean(b) => JsonValue::Bool(*b),
        Value::Integer(i) => JsonValue::Number((*i).into()),
        Value::Number(n) => serde_json::Number::from_f64(*n)
            .map(JsonValue::Number)
            .unwrap_or(JsonValue::Null),
        Value::String(s) => {
            JsonValue::String(s.to_str().map(|text| text.to_string()).unwrap_or_default())
        }
        Value::Table(tbl) => {
            let len = tbl.raw_len();
            if len > 0 {
                let mut arr = Vec::with_capacity(len);
                for i in 1..=len as i64 {
                    let item = tbl.raw_get::<Value>(i).unwrap_or(Value::Nil);
                    arr.push(lua_to_json(&item));
                }
                return JsonValue::Array(arr);
            }
            let mut map = serde_json::Map::new();
            for pair in tbl.pairs::<Value, Value>() {
                if let Ok((k, v)) = pair {
                    if let Value::String(ks) = k {
                        if let Ok(key) = ks.to_str() {
                            map.insert(key.to_string(), lua_to_json(&v));
                        }
                    }
                }
            }
            if map.is_empty() {
                JsonValue::Array(Vec::new())
            } else {
                JsonValue::Object(map)
            }
        }
        _ => JsonValue::Null,
    }
}
