// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

//! Sandboxed Lua 5.4 VM wrapper built on `mlua` with vendored PUC Lua 5.4.
//!
//! One plugin owns one `Lua` instance. Only safe libraries are loaded; `io`,
//! `os`, `debug`, `package`, `require`, `loadfile` and `dofile` are removed.

use std::cell::Cell;
use std::rc::Rc;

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
        // These libraries are not loaded, and the base-library loaders are removed.
        for forbidden in [
            "io", "os", "debug", "package", "require", "loadfile", "dofile",
        ] {
            globals
                .set(forbidden, Value::Nil)
                .map_err(|err| HostError::new(format!("无法创建 Lua 运行时：{err}")))?;
        }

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
        })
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
