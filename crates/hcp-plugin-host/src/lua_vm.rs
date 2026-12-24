// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Sandboxed pure-Rust Lua 5.4 VM wrapper built on `piccolo`.
//!
//! One plugin owns one `Lua` instance. `Lua::core()` provides only safe core
//! libraries (no `io`, `os`, `debug`, `package`, `loadfile`, or `dofile`).

use std::cell::RefCell;

use piccolo::{Callback, CallbackReturn, Closure, Context, Error, Executor, Fuel, Lua, String as LuaString, Value};
use serde_json::Value as JsonValue;

use crate::manifest::HostError;

/// Default instruction-fuel budget for one Lua call so infinite loops cannot hang the host.
const DEFAULT_FUEL: i32 = 2_000_000;
const FUEL_PER_GC: i32 = 4096;

/// Host callback taking one UTF-8 string argument and returning either a string or an error.
pub type HostStringFn = fn(&str) -> Result<String, String>;

/// One isolated Lua VM instance. Dropping it discards all plugin state.
pub struct Vm {
    lua: RefCell<Lua>,
}

impl Vm {
    /// Creates a fresh sandboxed Lua VM with safe core libraries only.
    pub fn new() -> Result<Self, HostError> {
        let mut lua = Lua::full();
        lua.try_enter(|ctx| {
            let globals = ctx.globals();
            // Explicitly nil out any dangerous loaders/OS libraries so the VM is strictly sandboxed.
            for forbidden in ["io", "os", "debug", "package", "require", "loadfile", "dofile"] {
                globals.set(ctx, forbidden, Value::Nil)?;
            }
            // Register pure-Rust JSON codec helpers backed by serde_json.
            let decode = Callback::from_fn(&ctx, |ctx, _fuel, mut stack| {
                let raw: LuaString = stack.consume(ctx)?;
                let text = raw.to_str().map_err(|_| {
                    let s = ctx.intern(b"invalid UTF-8");
                    Error::from_value(Value::String(s))
                })?;
                let parsed: JsonValue = serde_json::from_str(text).map_err(|err| {
                    let s = ctx.intern(format!("json decode: {err}").as_bytes());
                    Error::from_value(Value::String(s))
                })?;
                let val = json_to_lua(ctx, &parsed)?;
                stack.replace(ctx, val);
                Ok(CallbackReturn::Return)
            });
            let encode = Callback::from_fn(&ctx, |ctx, _fuel, mut stack| {
                let val: Value = stack.consume(ctx)?;
                let json = lua_to_json(val);
                let text = serde_json::to_string(&json).map_err(|err| {
                    let s = ctx.intern(format!("json encode: {err}").as_bytes());
                    Error::from_value(Value::String(s))
                })?;
                let lua_str = ctx.intern(text.as_bytes());
                stack.replace(ctx, Value::String(lua_str));
                Ok(CallbackReturn::Return)
            });
            globals.set(ctx, "_json_loads", decode)?;
            globals.set(ctx, "_json_dumps", encode)?;
            Ok::<_, Error>(())
        })
        .map_err(|err| HostError::new(format!("无法创建 Lua 运行时：{err}")))?;
        Ok(Self {
            lua: RefCell::new(lua),
        })
    }

    /// Registers one host function taking a single string argument and returning a string.
    pub fn register(&self, name: &str, func: HostStringFn) -> Result<(), HostError> {
        let owned_name = name.to_string();
        self.lua
            .borrow_mut()
            .try_enter(|ctx| {
                let cb = Callback::from_fn(&ctx, move |ctx, _fuel, mut stack| {
                    let arg: Value = if stack.is_empty() {
                        Value::Nil
                    } else {
                        stack.consume(ctx)?
                    };
                    let text = value_to_string(arg);
                    match func(&text) {
                        Ok(out) => {
                            let lua_str = ctx.intern(out.as_bytes());
                            stack.replace(ctx, Value::String(lua_str));
                            Ok(CallbackReturn::Return)
                        }
                        Err(message) => {
                            let lua_str = ctx.intern(message.as_bytes());
                            Err(Error::from_value(Value::String(lua_str)))
                        }
                    }
                });
                let key = ctx.intern(owned_name.as_bytes());
                ctx.globals().set(ctx, key, cb)?;
                Ok::<_, Error>(())
            })
            .map_err(|err| HostError::new(format!("注册宿主函数失败：{err}")))
    }

    /// Compiles and executes Lua source code under the default instruction budget.
    pub fn exec(&self, source: &str, chunk: &str) -> Result<(), HostError> {
        self.exec_with_fuel(source, chunk, DEFAULT_FUEL)
    }

    /// Compiles and executes Lua source code under an explicit instruction-fuel cap.
    pub fn exec_with_fuel(&self, source: &str, chunk: &str, fuel_limit: i32) -> Result<(), HostError> {
        let mut lua = self.lua.borrow_mut();
        let executor = lua
            .try_enter(|ctx| {
                let closure = Closure::load_with_env(
                    ctx,
                    Some(chunk),
                    source.as_bytes(),
                    ctx.globals(),
                )?;
                Ok::<_, Error>(ctx.stash(Executor::start(ctx, closure.into(), ())))
            })
            .map_err(|err| HostError::new(format!("{err}")))?;

        let mut remaining = fuel_limit;
        let finished = loop {
            let step = remaining.min(FUEL_PER_GC);
            if step <= 0 {
                break false;
            }
            let mut fuel = Fuel::with(step);
            if lua.enter(|ctx| ctx.fetch(&executor).step(ctx, &mut fuel)) {
                break true;
            }
            remaining = remaining.saturating_sub(step);
        };
        if !finished {
            return Err(HostError::new("BudgetExceeded"));
        }
        lua.try_enter(|ctx| ctx.fetch(&executor).take_result::<()>(ctx)?)
            .map_err(|err| HostError::new(format!("{err}")))
    }

    /// True when a global name exists and is not `nil`.
    pub fn has_global(&self, name: &str) -> bool {
        let owned = name.to_string();
        self.lua.borrow_mut().enter(|ctx| {
            let key = ctx.intern(owned.as_bytes());
            !matches!(ctx.globals().get(ctx, key), Value::Nil)
        })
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
        let script = format!("if _hcp_main and _hcp_main.{method} then _hcp_main:{method}(plugin) end");
        self.exec(&script, method)
    }
}

fn value_to_string(value: Value<'_>) -> String {
    match value {
        Value::Nil => String::new(),
        Value::Boolean(b) => b.to_string(),
        Value::Integer(i) => i.to_string(),
        Value::Number(n) => n.to_string(),
        Value::String(s) => s.to_str().unwrap_or_default().to_string(),
        _ => String::new(),
    }
}

fn json_to_lua<'gc>(ctx: Context<'gc>, value: &JsonValue) -> Result<Value<'gc>, Error<'gc>> {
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
        JsonValue::String(s) => Value::String(ctx.intern(s.as_bytes())),
        JsonValue::Array(items) => {
            let tbl = piccolo::Table::new(&ctx);
            for (idx, item) in items.iter().enumerate() {
                let v = json_to_lua(ctx, item)?;
                tbl.set(ctx, (idx + 1) as i64, v)?;
            }
            Value::Table(tbl)
        }
        JsonValue::Object(map) => {
            let tbl = piccolo::Table::new(&ctx);
            for (k, v) in map {
                let key = ctx.intern(k.as_bytes());
                let lv = json_to_lua(ctx, v)?;
                tbl.set(ctx, key, lv)?;
            }
            Value::Table(tbl)
        }
    })
}

fn lua_to_json(value: Value<'_>) -> JsonValue {
    match value {
        Value::Nil => JsonValue::Null,
        Value::Boolean(b) => JsonValue::Bool(b),
        Value::Integer(i) => JsonValue::Number(i.into()),
        Value::Number(n) => serde_json::Number::from_f64(n)
            .map(JsonValue::Number)
            .unwrap_or(JsonValue::Null),
        Value::String(s) => JsonValue::String(s.to_str().unwrap_or_default().to_string()),
        Value::Table(tbl) => {
            let len = tbl.length();
            if len > 0 {
                let mut arr = Vec::with_capacity(len as usize);
                for i in 1..=len {
                    arr.push(lua_to_json(tbl.get_value(Value::Integer(i))));
                }
                return JsonValue::Array(arr);
            }
            let mut map = serde_json::Map::new();
            for (k, v) in tbl.iter() {
                if let Value::String(ks) = k {
                    if let Ok(key) = ks.to_str() {
                        map.insert(key.to_string(), lua_to_json(v));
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
