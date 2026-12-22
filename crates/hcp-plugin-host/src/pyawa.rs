// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Thin calls into the Pyawa C ABI. One plugin owns one instance.
//! Builtins are installed without registering file, network, or process domains.

use std::ffi::{CStr, CString};
use std::mem::size_of;

use pyawa_abi::host::{param_flags, pa_param, pa_sig, PaHostFn};
use pyawa_abi::status::PA_OK;
use pyawa_abi::{
    pa_call, pa_create, pa_destroy, pa_errmsg, pa_exec_string, pa_getfield, pa_getglobal, pa_gettop, pa_host,
    pa_newlist, pa_pushbytes, pa_pushinteger, pa_register, pa_set_memory_limit, pa_settable, pa_settop,
    pa_state, pa_tobytes, pa_tostring, PA_ABI_VERSION,
};

use crate::manifest::HostError;

/// Per-instance Pyawa heap cap. Three decoded writing-sound recordings need more than 256 MiB.
const MEMORY_LIMIT: u64 = 512 * 1024 * 1024;

/// One live Pyawa instance. Dropping it destroys the instance.
pub struct Vm {
    state: *mut pa_state,
}

impl Vm {
    /// Creates an instance with builtins and no capability domains.
    pub fn new() -> Result<Self, HostError> {
        let host = pa_host {
            abi_size: size_of::<pa_host>(),
            abi_version: PA_ABI_VERSION,
            capabilities: std::ptr::null(),
        };
        let mut state = std::ptr::null_mut();
        let code = unsafe { pa_create(&host, &mut state) };
        if state.is_null() || code != PA_OK {
            let message = errmsg(state).unwrap_or_else(|| "无法创建插件运行时".into());
            if !state.is_null() {
                unsafe { pa_destroy(state) };
            }
            return Err(HostError::new(message));
        }
        unsafe {
            pyawa_stdlib::install((*state).instance(), "<plugin>", &[]);
            pa_set_memory_limit(state, MEMORY_LIMIT);
        }
        Ok(Self { state })
    }

    /// Registers one host function in the instance globals.
    pub fn register(&self, name: &str, function: PaHostFn, params: usize) -> Result<(), HostError> {
        let c_name = CString::new(name).map_err(|_| HostError::new("宿主函数名不合法"))?;
        let param_rows: Vec<pa_param> = (0..params)
            .map(|_| pa_param {
                size: size_of::<pa_param>(),
                name: std::ptr::null(),
                type_expr: std::ptr::null(),
                flags: param_flags::PA_PARAM_POSITIONAL,
                default_handle: std::ptr::null_mut(),
            })
            .collect();
        let signature = pa_sig {
            size: size_of::<pa_sig>(),
            flags: 0,
            ret_expr: std::ptr::null(),
            nparams: param_rows.len(),
            params: if param_rows.is_empty() {
                std::ptr::null()
            } else {
                param_rows.as_ptr()
            },
        };
        let code = unsafe { pa_register(self.state, c_name.as_ptr(), function, &signature) };
        if code != PA_OK {
            return Err(HostError::new(self.message()));
        }
        Ok(())
    }

    /// Runs Python source in this instance.
    pub fn exec(&self, source: &str, chunk: &str) -> Result<(), HostError> {
        let chunk_name = CString::new(chunk).unwrap_or_else(|_| CString::new("plugin").unwrap());
        let code = unsafe {
            pa_exec_string(
                self.state,
                source.as_ptr().cast(),
                source.len() as isize,
                chunk_name.as_ptr(),
                b"python\0".as_ptr().cast(),
                std::ptr::null(),
            )
        };
        if code != PA_OK {
            return Err(HostError::new(self.message()));
        }
        Ok(())
    }

    /// Calls a global function with the plugin object already stored as `plugin`.
    pub fn call_global_with_plugin(&self, name: &str) -> Result<(), HostError> {
        self.push_global(name)?;
        self.push_global("plugin")?;
        let code = unsafe { pa_call(self.state, 1, 0) };
        unsafe { pa_settop(self.state, 0) };
        if code != PA_OK {
            return Err(HostError::new(self.message()));
        }
        Ok(())
    }

    /// Constructs `mainClass()`, calls `activate(plugin)`, and keeps the instance as `_hcp_main`.
    pub fn activate_class(&self, class_name: &str) -> Result<(), HostError> {
        self.push_global(class_name)?;
        let constructed = unsafe { pa_call(self.state, 0, 1) };
        if constructed != PA_OK {
            let message = self.message();
            unsafe { pa_settop(self.state, 0) };
            return Err(HostError::new(message));
        }
        let stored = unsafe { pyawa_abi::pa_setglobal(self.state, c"_hcp_main".as_ptr()) };
        if stored != PA_OK {
            unsafe { pa_settop(self.state, 0) };
            return Err(HostError::new(self.message()));
        }
        self.call_main_method("activate")
    }

    /// Calls one method on the stored main instance, passing `plugin`.
    pub fn call_main_method(&self, method: &str) -> Result<(), HostError> {
        self.push_global("_hcp_main")?;
        let field = CString::new(method).map_err(|_| HostError::new("方法名不合法"))?;
        let got = unsafe { pa_getfield(self.state, -1, field.as_ptr()) };
        if got != PA_OK {
            let message = self.message();
            unsafe { pa_settop(self.state, 0) };
            return Err(HostError::new(message));
        }
        self.push_global("plugin")?;
        let code = unsafe { pa_call(self.state, 1, 0) };
        unsafe { pa_settop(self.state, 0) };
        if code != PA_OK {
            return Err(HostError::new(self.message()));
        }
        Ok(())
    }

    /// True when a global name exists.
    pub fn has_global(&self, name: &str) -> bool {
        let Ok(c_name) = CString::new(name) else {
            return false;
        };
        let code = unsafe { pa_getglobal(self.state, c_name.as_ptr()) };
        let found = code == PA_OK;
        unsafe { pa_settop(self.state, 0) };
        found
    }

    /// Last VM error text.
    pub fn message(&self) -> String {
        errmsg(self.state).unwrap_or_else(|| "插件运行失败".into())
    }

    fn push_global(&self, name: &str) -> Result<(), HostError> {
        let c_name = CString::new(name).map_err(|_| HostError::new("名称不合法"))?;
        let code = unsafe { pa_getglobal(self.state, c_name.as_ptr()) };
        if code != PA_OK {
            return Err(HostError::new(format!("找不到 {name}")));
        }
        Ok(())
    }
}

impl Drop for Vm {
    fn drop(&mut self) {
        if !self.state.is_null() {
            unsafe { pa_destroy(self.state) };
            self.state = std::ptr::null_mut();
        }
    }
}

/// Reads one string argument from a host callback. Index follows the Pyawa stack.
pub fn string_arg(state: *mut pa_state, index: i32) -> Option<String> {
    let mut len = 0usize;
    let text = unsafe { pa_tostring(state, index, &mut len) };
    if text.is_null() {
        return None;
    }
    let bytes = unsafe { std::slice::from_raw_parts(text.cast::<u8>(), len) };
    String::from_utf8(bytes.to_vec()).ok()
}

/// Reads one bytes argument from a host callback. Index follows the Pyawa stack.
pub fn bytes_arg(state: *mut pa_state, index: i32) -> Option<Vec<u8>> {
    let mut len = 0usize;
    let pointer = unsafe { pa_tobytes(state, index, &mut len) };
    if pointer.is_null() {
        return None;
    }
    let bytes = unsafe { std::slice::from_raw_parts(pointer.cast::<u8>(), len) };
    Some(bytes.to_vec())
}

/// Leaves one bytes object on the callback stack as the host function result.
pub fn push_bytes(state: *mut pa_state, bytes: &[u8]) -> i32 {
    let code = unsafe { pa_pushbytes(state, bytes.as_ptr().cast(), bytes.len() as isize) };
    if code == pyawa_abi::status::PA_OK {
        code
    } else {
        raise(state, "宿主无法返回结果")
    }
}

/// Leaves a list of short bytes chunks. One host write per byte is too slow for a recording.
pub fn push_byte_chunks(state: *mut pa_state, bytes: &[u8]) -> i32 {
    const CHUNK: usize = 256;
    let count = bytes.len().div_ceil(CHUNK);
    let Ok(length) = i32::try_from(count) else {
        return raise(state, "文件太大");
    };
    let created = unsafe { pa_newlist(state, length) };
    if created != PA_OK {
        return raise(state, "宿主无法返回结果");
    }
    for (index, chunk) in bytes.chunks(CHUNK).enumerate() {
        let pushed_key = unsafe { pa_pushinteger(state, index as i64) };
        if pushed_key != PA_OK {
            return raise(state, "宿主无法返回结果");
        }
        let pushed_chunk = push_bytes(state, chunk);
        if pushed_chunk != PA_OK {
            return pushed_chunk;
        }
        let stored = unsafe { pa_settable(state, -3) };
        if stored != PA_OK {
            return raise(state, "宿主无法返回结果");
        }
    }
    PA_OK
}

/// Leaves one string on the callback stack as the host function result.
pub fn push_string(state: *mut pa_state, text: &str) -> i32 {
    let code = unsafe { pyawa_abi::pa_pushstring(state, text.as_ptr().cast(), text.len() as isize) };
    if code == pyawa_abi::status::PA_OK {
        code
    } else {
        raise(state, "宿主无法返回结果")
    }
}

/// Raises a script error from a host callback.
pub fn raise(state: *mut pa_state, message: &str) -> i32 {
    let text = CString::new(message).unwrap_or_else(|_| CString::new("PermissionDenied").unwrap());
    unsafe { pyawa_abi::pa_error(state, text.as_ptr()) }
}

/// Argument count currently on the callback stack.
pub fn arg_count(state: *mut pa_state) -> i32 {
    unsafe { pa_gettop(state) }
}

fn errmsg(state: *mut pa_state) -> Option<String> {
    if state.is_null() {
        return None;
    }
    let raw = unsafe { pa_errmsg(state) };
    if raw.is_null() {
        return None;
    }
    Some(unsafe { CStr::from_ptr(raw) }.to_string_lossy().into_owned())
}
