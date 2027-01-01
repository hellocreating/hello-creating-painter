// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

//! Dedicated single-thread Lua plugin host (`hcp-plugin-host`) for Tauri Mobile / Desktop shells.
//!
//! `hcp-plugin-host` keeps its active `PluginHost` and `ShellFn` in `thread_local!` storage, so
//! every `inspect`, `activate`, `run`, `pointer`, `samples`, `panel_event`, and `event` call must
//! execute on the exact same OS thread rather than Tokio's multi-threaded blocking pool.
//!
//! Whenever a running Lua plugin invokes a host shell callback (`ui.*`, `panel.*`, `document.*`,
//! `layer.*`, `stroke.*`, `preferences.*`, `fs.*`, `audio.*`, etc.), the dedicated Lua thread
//! registers a oneshot reply channel, evaluates `window.__hcpNativePluginShell(id, request)` on
//! the main WebView window, and waits synchronously for `hcp_plugin_shell_reply` without blocking
//! Tauri's async IPC runtime or the main UI thread.

use std::cell::Cell;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex, OnceLock};
use std::time::Duration;

use hcp_native_canvas::NativeCanvasController;
use serde::Deserialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, State};

use crate::adapter::BinaryInput;

thread_local! {
    static NATIVE_CANVAS_MUTATED: Cell<bool> = const { Cell::new(false) };
}

/// Timeout for synchronous shell callbacks (long enough for modal user dialogs and file pickers,
/// bounded so a WebView reload or crash never wedges the Lua worker thread permanently).
const SHELL_CALLBACK_TIMEOUT: Duration = Duration::from_secs(300);

static NEXT_SHELL_REQ_ID: AtomicU64 = AtomicU64::new(1);
static GLOBAL_APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();
static PENDING_SHELL_REPLIES: OnceLock<Mutex<HashMap<u64, mpsc::SyncSender<String>>>> =
    OnceLock::new();

fn pending_replies() -> &'static Mutex<HashMap<u64, mpsc::SyncSender<String>>> {
    PENDING_SHELL_REPLIES.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Fast-path in-process execution of canvas document, brush, transaction, selection, and layer ops
/// directly against `NativeCanvasController::global()` while the native canvas is active.
/// Eliminates multi-millisecond `webview.eval` <-> `hcp_plugin_shell_reply` round-trips during strokes!
fn try_fast_native_canvas_shell(request: &str) -> Option<String> {
    let canvas = NativeCanvasController::global();
    if !canvas.is_active() {
        return None;
    }
    let val: Value = serde_json::from_str(request).ok()?;
    let op = val.get("op").and_then(Value::as_str)?;
    match op {
        "transaction.begin" => {
            let title = val.get("title").and_then(Value::as_str).unwrap_or("插件");
            Some(canvas.plugin_doc_command(&json!({ "op": "begin", "title": title }).to_string()))
        }
        "transaction.commit" => {
            NATIVE_CANVAS_MUTATED.with(|flag| flag.set(true));
            Some(canvas.plugin_doc_command(r#"{"op":"commit"}"#))
        }
        "transaction.rollback" => {
            NATIVE_CANVAS_MUTATED.with(|flag| flag.set(true));
            Some(canvas.plugin_doc_command(r#"{"op":"rollback"}"#))
        }
        "stroke.begin" => {
            let brush = canvas.brush_state();
            NATIVE_CANVAS_MUTATED.with(|flag| flag.set(true));
            Some(
                canvas.plugin_doc_command(
                    &json!({
                        "op": "strokeBegin",
                        "size": brush.diameter,
                        "color": brush.color,
                        "color2": brush.color2,
                        "erase": brush.erase,
                    })
                    .to_string(),
                ),
            )
        }
        "stroke.add" => {
            let sample = val.get("sample").cloned().unwrap_or_else(|| json!({}));
            NATIVE_CANVAS_MUTATED.with(|flag| flag.set(true));
            Some(
                canvas.plugin_doc_command(
                    &json!({
                        "op": "strokeAdd",
                        "sample": sample,
                    })
                    .to_string(),
                ),
            )
        }
        "stroke.end" => {
            NATIVE_CANVAS_MUTATED.with(|flag| flag.set(true));
            Some(canvas.plugin_doc_command(r#"{"op":"strokeEnd"}"#))
        }
        "stroke.cancel" => {
            NATIVE_CANVAS_MUTATED.with(|flag| flag.set(true));
            Some(canvas.plugin_doc_command(r#"{"op":"strokeCancel"}"#))
        }
        "stroke.lines" => {
            let brush = canvas.brush_state();
            let lines = val.get("lines").cloned().unwrap_or_else(|| json!([]));
            NATIVE_CANVAS_MUTATED.with(|flag| flag.set(true));
            Some(
                canvas.plugin_doc_command(
                    &json!({
                        "op": "strokeLines",
                        "size": brush.diameter,
                        "color": brush.color,
                        "color2": brush.color2,
                        "erase": brush.erase,
                        "lines": lines,
                    })
                    .to_string(),
                ),
            )
        }
        "selection.bounds" => {
            let raw = canvas.plugin_doc_command(r#"{"op":"snapshot"}"#);
            let snap: Value = serde_json::from_str(&raw).unwrap_or_else(|_| json!({}));
            Some(
                json!({
                    "ok": true,
                    "bounds": snap.get("selection").cloned().unwrap_or(Value::Null),
                })
                .to_string(),
            )
        }
        "selection.rect" => {
            let x = val.get("x").and_then(Value::as_i64).unwrap_or(0);
            let y = val.get("y").and_then(Value::as_i64).unwrap_or(0);
            let w = val.get("width").and_then(Value::as_i64).unwrap_or(0);
            let h = val.get("height").and_then(Value::as_i64).unwrap_or(0);
            NATIVE_CANVAS_MUTATED.with(|flag| flag.set(true));
            Some(
                canvas.plugin_doc_command(
                    &json!({
                        "op": "selectionRect",
                        "x": x,
                        "y": y,
                        "width": w,
                        "height": h,
                    })
                    .to_string(),
                ),
            )
        }
        "selection.all" => {
            NATIVE_CANVAS_MUTATED.with(|flag| flag.set(true));
            let _ = canvas.selection_command(r#"{"op":"selectAll"}"#);
            Some(r#"{"ok":true}"#.to_string())
        }
        "selection.none" => {
            NATIVE_CANVAS_MUTATED.with(|flag| flag.set(true));
            let _ = canvas.selection_command(r#"{"op":"clear"}"#);
            Some(r#"{"ok":true}"#.to_string())
        }
        "selection.invert" => {
            NATIVE_CANVAS_MUTATED.with(|flag| flag.set(true));
            let _ = canvas.selection_command(r#"{"op":"invert"}"#);
            Some(r#"{"ok":true}"#.to_string())
        }
        "document.undo" => {
            NATIVE_CANVAS_MUTATED.with(|flag| flag.set(true));
            let _ = canvas.undo();
            Some(r#"{"ok":true}"#.to_string())
        }
        "document.redo" => {
            NATIVE_CANVAS_MUTATED.with(|flag| flag.set(true));
            let _ = canvas.redo();
            Some(r#"{"ok":true}"#.to_string())
        }
        "color.get" => {
            let brush = canvas.brush_state();
            Some(
                json!({
                    "ok": true,
                    "foreground": brush.color,
                    "background": brush.color2,
                })
                .to_string(),
            )
        }
        "brush.get" => {
            let brush = canvas.brush_state();
            Some(
                json!({
                    "ok": true,
                    "name": brush.preset_id,
                    "size": brush.diameter,
                    "opacity": f32::from(brush.color[3]) / 255.0,
                    "tool": if brush.erase { "eraser" } else { "brush" },
                })
                .to_string(),
            )
        }
        "layer.new" | "layer.delete" | "layer.duplicate" | "layer.merge_down" => {
            let mapped = match op {
                "layer.new" => json!({ "op": "add", "name": val.get("name").and_then(Value::as_str).unwrap_or("") }),
                "layer.delete" => json!({ "op": "delete", "id": val.get("id").and_then(Value::as_str).unwrap_or("") }),
                "layer.duplicate" => json!({ "op": "duplicate", "id": val.get("id").and_then(Value::as_str).unwrap_or("") }),
                _ => json!({ "op": "mergeDown", "id": val.get("id").and_then(Value::as_str).unwrap_or("") }),
            };
            NATIVE_CANVAS_MUTATED.with(|flag| flag.set(true));
            let raw = canvas.layer_command(&mapped.to_string());
            let parsed: Value = serde_json::from_str(&raw).unwrap_or_else(|_| json!({}));
            if parsed.get("ok").and_then(Value::as_bool) == Some(true) {
                Some(
                    json!({
                        "ok": true,
                        "id": parsed.get("active").and_then(Value::as_str).unwrap_or(""),
                    })
                    .to_string(),
                )
            } else {
                Some(r#"{"ok":false,"error":"图层命令失败"}"#.to_string())
            }
        }
        "layer.rename" | "layer.visible" | "layer.lock" | "layer.opacity" | "layer.blend" => {
            let mapped_op = match op {
                "layer.rename" => "layerRename",
                "layer.visible" => "layerVisible",
                "layer.lock" => "layerLock",
                "layer.opacity" => "layerOpacity",
                _ => "layerBlend",
            };
            NATIVE_CANVAS_MUTATED.with(|flag| flag.set(true));
            let cmd = json!({
                "op": mapped_op,
                "id": val.get("id").and_then(Value::as_str).unwrap_or(""),
                "name": val.get("name").and_then(Value::as_str).unwrap_or(""),
                "value": val.get("value").cloned().unwrap_or(Value::Null),
            });
            let raw = canvas.plugin_doc_command(&cmd.to_string());
            let parsed: Value = serde_json::from_str(&raw).unwrap_or_else(|_| json!({}));
            if parsed.get("ok").and_then(Value::as_bool) == Some(true) {
                Some(r#"{"ok":true}"#.to_string())
            } else {
                Some(r#"{"ok":false,"error":"图层命令失败"}"#.to_string())
            }
        }
        _ => None,
    }
}

/// Synchronous `ShellFn` installed onto the dedicated `"hcp-plugin-lua"` thread.
fn mobile_plugin_shell(request: &str) -> String {
    if let Some(fast_reply) = try_fast_native_canvas_shell(request) {
        return fast_reply;
    }
    let Some(app) = GLOBAL_APP_HANDLE.get() else {
        return r#"{"ok":false,"error":"插件宿主未连接窗口"}"#.to_string();
    };
    let Some(webview) = app
        .get_webview_window("main")
        .or_else(|| app.webview_windows().into_values().next())
    else {
        return r#"{"ok":false,"error":"找不到主视图窗口"}"#.to_string();
    };

    let req_id = NEXT_SHELL_REQ_ID.fetch_add(1, Ordering::Relaxed);
    let (tx, rx) = mpsc::sync_channel::<String>(1);
    if let Ok(mut map) = pending_replies().lock() {
        map.insert(req_id, tx);
    } else {
        return r#"{"ok":false,"error":"插件回调通道锁异常"}"#.to_string();
    }

    let payload_literal =
        serde_json::to_string(request).unwrap_or_else(|_| "\"{}\"".to_string());
    let script = format!(
        "if(typeof window.__hcpNativePluginShell==='function'){{window.__hcpNativePluginShell({req_id},{payload_literal});}}else if(window.__TAURI_INTERNALS__&&typeof window.__TAURI_INTERNALS__.invoke==='function'){{window.__TAURI_INTERNALS__.invoke('hcp_plugin_shell_reply',{{id:{req_id},response:'{{\"ok\":false,\"error\":\"插件前端桥接未就绪\"}}'}});}}"
    );

    if let Err(err) = webview.eval(&script) {
        if let Ok(mut map) = pending_replies().lock() {
            map.remove(&req_id);
        }
        return serde_json::json!({
            "ok": false,
            "error": format!("无法派发宿主请求: {err}")
        })
        .to_string();
    }

    match rx.recv_timeout(SHELL_CALLBACK_TIMEOUT) {
        Ok(reply) => reply,
        Err(_) => {
            if let Ok(mut map) = pending_replies().lock() {
                map.remove(&req_id);
            }
            r#"{"ok":false,"error":"宿主响应超时"}"#.to_string()
        }
    }
}

/// Request envelope dispatched from the frontend `plugin-bridge.ts` to the dedicated Lua thread.
#[derive(Debug, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum NativePluginRequest {
    Inspect {
        bytes: BinaryInput,
    },
    Activate {
        bytes: BinaryInput,
        granted: Vec<String>,
    },
    Deactivate {
        #[serde(rename = "pluginId")]
        plugin_id: String,
    },
    Commands {
        #[serde(rename = "pluginId")]
        plugin_id: String,
    },
    Rails {
        #[serde(rename = "pluginId")]
        plugin_id: String,
    },
    Tools {
        #[serde(rename = "pluginId")]
        plugin_id: String,
    },
    Formats {
        #[serde(rename = "pluginId")]
        plugin_id: String,
    },
    Panels {
        #[serde(rename = "pluginId")]
        plugin_id: String,
    },
    Brushes {
        #[serde(rename = "pluginId")]
        plugin_id: String,
    },
    Enabled {
        #[serde(rename = "pluginId")]
        plugin_id: String,
        #[serde(rename = "commandId")]
        command_id: String,
    },
    Run {
        #[serde(rename = "pluginId")]
        plugin_id: String,
        #[serde(rename = "commandId")]
        command_id: String,
    },
    Pointer {
        #[serde(rename = "pluginId")]
        plugin_id: String,
        #[serde(rename = "toolId")]
        tool_id: String,
        sample: String,
    },
    Probe {
        #[serde(rename = "pluginId")]
        plugin_id: String,
        #[serde(rename = "importerId")]
        importer_id: String,
        header: String,
    },
    Import {
        #[serde(rename = "pluginId")]
        plugin_id: String,
        #[serde(rename = "importerId")]
        importer_id: String,
        data: String,
    },
    Export {
        #[serde(rename = "pluginId")]
        plugin_id: String,
        #[serde(rename = "exporterId")]
        exporter_id: String,
    },
    Samples {
        #[serde(rename = "pluginId")]
        plugin_id: String,
        batch: String,
    },
    PanelEvent {
        #[serde(rename = "pluginId")]
        plugin_id: String,
        #[serde(rename = "panelId")]
        panel_id: String,
        event: String,
    },
    Event {
        #[serde(rename = "pluginId")]
        plugin_id: String,
        name: String,
        payload: String,
    },
    TaskItem {
        #[serde(rename = "pluginId")]
        plugin_id: String,
        index: u32,
    },
}

enum LuaJob {
    Call {
        req: ResolvedPluginJob,
        reply: mpsc::SyncSender<String>,
    },
}

enum ResolvedPluginJob {
    Inspect(Vec<u8>),
    Activate(Vec<u8>, String),
    Deactivate(String),
    Commands(String),
    Rails(String),
    Tools(String),
    Formats(String),
    Panels(String),
    Brushes(String),
    Enabled(String, String),
    Run(String, String),
    Pointer(String, String, String),
    Probe(String, String, String),
    Import(String, String, String),
    Export(String, String),
    Samples(String, String),
    PanelEvent(String, String, String),
    Event(String, String, String),
    TaskItem(String, u32),
}

impl ResolvedPluginJob {
    fn execute(self) -> String {
        match self {
            Self::Inspect(bytes) => hcp_plugin_host::inspect_json(&bytes),
            Self::Activate(bytes, granted_json) => {
                hcp_plugin_host::activate_json(&bytes, &granted_json)
            }
            Self::Deactivate(plugin_id) => hcp_plugin_host::deactivate_json(&plugin_id),
            Self::Commands(plugin_id) => hcp_plugin_host::commands_json(&plugin_id),
            Self::Rails(plugin_id) => hcp_plugin_host::rails_json(&plugin_id),
            Self::Tools(plugin_id) => hcp_plugin_host::tools_json(&plugin_id),
            Self::Formats(plugin_id) => hcp_plugin_host::formats_json(&plugin_id),
            Self::Panels(plugin_id) => hcp_plugin_host::panels_json(&plugin_id),
            Self::Brushes(plugin_id) => hcp_plugin_host::brushes_json(&plugin_id),
            Self::Enabled(plugin_id, command_id) => {
                hcp_plugin_host::enabled_json(&plugin_id, &command_id)
            }
            Self::Run(plugin_id, command_id) => hcp_plugin_host::run_json(&plugin_id, &command_id),
            Self::Pointer(plugin_id, tool_id, sample) => {
                hcp_plugin_host::pointer_json(&plugin_id, &tool_id, &sample)
            }
            Self::Probe(plugin_id, importer_id, header) => {
                hcp_plugin_host::probe_json(&plugin_id, &importer_id, &header)
            }
            Self::Import(plugin_id, importer_id, data) => {
                hcp_plugin_host::import_json(&plugin_id, &importer_id, &data)
            }
            Self::Export(plugin_id, exporter_id) => {
                hcp_plugin_host::export_json(&plugin_id, &exporter_id)
            }
            Self::Samples(plugin_id, batch) => {
                hcp_plugin_host::samples_json(&plugin_id, &batch)
            }
            Self::PanelEvent(plugin_id, panel_id, event) => {
                hcp_plugin_host::panel_event_json(&plugin_id, &panel_id, &event)
            }
            Self::Event(plugin_id, name, payload) => {
                hcp_plugin_host::event_json(&plugin_id, &name, &payload)
            }
            Self::TaskItem(plugin_id, index) => hcp_plugin_host::task_item_json(&plugin_id, index),
        }
    }
}

/// Managed Tauri state owning the channel to the dedicated `"hcp-plugin-lua"` OS thread.
#[derive(Clone)]
pub struct NativePluginHostState {
    tx: Arc<Mutex<mpsc::Sender<LuaJob>>>,
}

impl NativePluginHostState {
    /// Spawns the dedicated `"hcp-plugin-lua"` worker thread and binds the global [`AppHandle`]
    /// for synchronous shell callbacks.
    pub fn spawn(app: AppHandle) -> Result<Self, String> {
        let _ = GLOBAL_APP_HANDLE.set(app);
        let (tx, rx) = mpsc::channel::<LuaJob>();
        std::thread::Builder::new()
            .name("hcp-plugin-lua".to_string())
            .spawn(move || {
                hcp_plugin_host::set_shell(Some(mobile_plugin_shell));
                while let Ok(LuaJob::Call { req, reply }) = rx.recv() {
                    NATIVE_CANVAS_MUTATED.with(|flag| flag.set(false));
                    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                        req.execute()
                    }))
                    .unwrap_or_else(|_| {
                        r#"{"ok":false,"error":"插件运行时内部异常"}"#.to_string()
                    });
                    if NATIVE_CANVAS_MUTATED.with(Cell::get) {
                        if let Some(app) = GLOBAL_APP_HANDLE.get() {
                            if let Some(webview) = app
                                .get_webview_window("main")
                                .or_else(|| app.webview_windows().into_values().next())
                            {
                                let _ = webview.eval(
                                    "window.HcpNative&&window.HcpNative.requestNativeCanvasRedraw&&window.HcpNative.requestNativeCanvasRedraw();",
                                );
                            }
                        }
                    }
                    let _ = reply.send(result);
                }
            })
            .map_err(|e| format!("failed to spawn hcp-plugin-lua thread: {e}"))?;
        Ok(Self {
            tx: Arc::new(Mutex::new(tx)),
        })
    }

    fn dispatch(&self, req: ResolvedPluginJob) -> Result<String, String> {
        let (reply_tx, reply_rx) = mpsc::sync_channel::<String>(1);
        {
            let guard = self
                .tx
                .lock()
                .map_err(|_| "plugin lua channel lock poisoned".to_string())?;
            guard
                .send(LuaJob::Call {
                    req,
                    reply: reply_tx,
                })
                .map_err(|_| "plugin lua worker thread exited".to_string())?;
        }
        reply_rx
            .recv()
            .map_err(|_| "plugin lua worker dropped reply".to_string())
    }
}

fn resolve_request(request: NativePluginRequest) -> Result<ResolvedPluginJob, String> {
    Ok(match request {
        NativePluginRequest::Inspect { bytes } => ResolvedPluginJob::Inspect(bytes.decode()?),
        NativePluginRequest::Activate { bytes, granted } => {
            let decoded = bytes.decode()?;
            let granted_json =
                serde_json::to_string(&granted).unwrap_or_else(|_| "[]".to_string());
            ResolvedPluginJob::Activate(decoded, granted_json)
        }
        NativePluginRequest::Deactivate { plugin_id } => ResolvedPluginJob::Deactivate(plugin_id),
        NativePluginRequest::Commands { plugin_id } => ResolvedPluginJob::Commands(plugin_id),
        NativePluginRequest::Rails { plugin_id } => ResolvedPluginJob::Rails(plugin_id),
        NativePluginRequest::Tools { plugin_id } => ResolvedPluginJob::Tools(plugin_id),
        NativePluginRequest::Formats { plugin_id } => ResolvedPluginJob::Formats(plugin_id),
        NativePluginRequest::Panels { plugin_id } => ResolvedPluginJob::Panels(plugin_id),
        NativePluginRequest::Brushes { plugin_id } => ResolvedPluginJob::Brushes(plugin_id),
        NativePluginRequest::Enabled {
            plugin_id,
            command_id,
        } => ResolvedPluginJob::Enabled(plugin_id, command_id),
        NativePluginRequest::Run {
            plugin_id,
            command_id,
        } => ResolvedPluginJob::Run(plugin_id, command_id),
        NativePluginRequest::Pointer {
            plugin_id,
            tool_id,
            sample,
        } => ResolvedPluginJob::Pointer(plugin_id, tool_id, sample),
        NativePluginRequest::Probe {
            plugin_id,
            importer_id,
            header,
        } => ResolvedPluginJob::Probe(plugin_id, importer_id, header),
        NativePluginRequest::Import {
            plugin_id,
            importer_id,
            data,
        } => ResolvedPluginJob::Import(plugin_id, importer_id, data),
        NativePluginRequest::Export {
            plugin_id,
            exporter_id,
        } => ResolvedPluginJob::Export(plugin_id, exporter_id),
        NativePluginRequest::Samples { plugin_id, batch } => {
            ResolvedPluginJob::Samples(plugin_id, batch)
        }
        NativePluginRequest::PanelEvent {
            plugin_id,
            panel_id,
            event,
        } => ResolvedPluginJob::PanelEvent(plugin_id, panel_id, event),
        NativePluginRequest::Event {
            plugin_id,
            name,
            payload,
        } => ResolvedPluginJob::Event(plugin_id, name, payload),
        NativePluginRequest::TaskItem { plugin_id, index } => {
            ResolvedPluginJob::TaskItem(plugin_id, index)
        }
    })
}

/// Dispatches one plugin host call onto the dedicated `"hcp-plugin-lua"` thread and returns its JSON reply.
#[tauri::command]
pub async fn hcp_plugin_call(
    state: State<'_, NativePluginHostState>,
    request: NativePluginRequest,
) -> Result<String, String> {
    let host = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let resolved = resolve_request(request)?;
        host.dispatch(resolved)
    })
    .await
    .map_err(|e| format!("task join error: {e}"))?
}

/// Delivers the WebView's async `serveShell` JSON reply back to the waiting `"hcp-plugin-lua"` thread.
#[tauri::command]
pub fn hcp_plugin_shell_reply(id: u64, response: String) -> bool {
    let sender = pending_replies()
        .lock()
        .ok()
        .and_then(|mut map| map.remove(&id));
    if let Some(tx) = sender {
        tx.send(response).is_ok()
    } else {
        false
    }
}
