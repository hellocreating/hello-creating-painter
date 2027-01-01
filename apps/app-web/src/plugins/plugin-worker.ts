// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Runs plugin inspect, activation, commands, tools, formats, and samples off the painting thread.
 * Calls that touch the document wait on the main thread for document edits and dialogs.
 */

import init, {
  plugin_activate,
  plugin_brushes,
  plugin_command_enabled,
  plugin_commands,
  plugin_deactivate,
  plugin_event,
  plugin_export,
  plugin_formats,
  plugin_import,
  plugin_inspect,
  plugin_panel_event,
  plugin_panels,
  plugin_pointer,
  plugin_probe,
  plugin_rails,
  plugin_run,
  plugin_samples,
  plugin_task_item,
  plugin_tools,
} from "../../../../packages/gallery/src/wasm/hcp_wasm.js";

export type PluginWorkerRequest =
  | { id: number; op: "init"; wasmUrl: string }
  | { id: number; op: "inspect"; bytes: Uint8Array }
  | { id: number; op: "activate"; bytes: Uint8Array; granted: string[]; sab?: SharedArrayBuffer }
  | { id: number; op: "deactivate"; pluginId: string; sab?: SharedArrayBuffer }
  | { id: number; op: "commands"; pluginId: string }
  | { id: number; op: "rails"; pluginId: string }
  | { id: number; op: "tools"; pluginId: string }
  | { id: number; op: "formats"; pluginId: string }
  | { id: number; op: "enabled"; pluginId: string; commandId: string; sab?: SharedArrayBuffer }
  | { id: number; op: "run"; pluginId: string; commandId: string; sab?: SharedArrayBuffer }
  | { id: number; op: "pointer"; pluginId: string; toolId: string; sample: string; sab?: SharedArrayBuffer }
  | { id: number; op: "probe"; pluginId: string; importerId: string; header: string; sab?: SharedArrayBuffer }
  | { id: number; op: "import"; pluginId: string; importerId: string; data: string; sab?: SharedArrayBuffer }
  | { id: number; op: "export"; pluginId: string; exporterId: string; sab?: SharedArrayBuffer }
  | { id: number; op: "samples"; pluginId: string; batch: string; sab?: SharedArrayBuffer }
  | { id: number; op: "panels"; pluginId: string }
  | { id: number; op: "brushes"; pluginId: string }
  | { id: number; op: "panelEvent"; pluginId: string; panelId: string; event: string; sab?: SharedArrayBuffer }
  | { id: number; op: "event"; pluginId: string; name: string; payload: string; sab?: SharedArrayBuffer }
  | { id: number; op: "taskItem"; pluginId: string; index: number; sab?: SharedArrayBuffer };

export type PluginWorkerResponse = { id: number; ok: true; json: string } | { id: number; ok: false; error: string };

const SAB_HEADER = 16;
let ready: Promise<void> | null = null;
let activeSab: SharedArrayBuffer | null = null;

/** Boots wasm once inside the worker. */
function boot(wasmUrl: string): Promise<void> {
  if (!ready) ready = init(wasmUrl).then(() => undefined);
  return ready;
}

/**
 * Sends one shell request to the main thread and blocks until the reply is written.
 * The main thread owns document edits and dialogs.
 */
function waitForShell(request: string): string {
  const sab = activeSab;
  if (!sab) return "{\"ok\":false,\"error\":\"宿主未连接\"}";
  const control = new Int32Array(sab);
  const bytes = new Uint8Array(sab, SAB_HEADER);
  const encoded = new TextEncoder().encode(request);
  if (encoded.length > bytes.length) return "{\"ok\":false,\"error\":\"请求太大\"}";
  bytes.set(encoded);
  Atomics.store(control, 1, encoded.length);
  Atomics.store(control, 0, 1);
  self.postMessage({ shell: true });
  Atomics.wait(control, 0, 1);
  const length = Atomics.load(control, 2);
  const text = new TextDecoder().decode(bytes.slice(0, length));
  Atomics.store(control, 0, 0);
  return text;
}

(globalThis as { __hcpPluginShell?: (request: string) => string }).__hcpPluginShell = waitForShell;

self.onmessage = (event: MessageEvent<PluginWorkerRequest>) => {
  const msg = event.data;
  void handle(msg).then((res) => {
    self.postMessage(res);
  });
};

/** Dispatches one plugin request after wasm is ready. */
async function handle(msg: PluginWorkerRequest): Promise<PluginWorkerResponse> {
  try {
    if (msg.op === "init") {
      await boot(msg.wasmUrl);
      return { id: msg.id, ok: true, json: "{\"ok\":true}" };
    }
    if (!ready) return { id: msg.id, ok: false, error: "插件运行时还没启动" };
    await ready;
    if (msg.op === "inspect") return { id: msg.id, ok: true, json: plugin_inspect(msg.bytes) };
    if (msg.op === "activate" || msg.op === "deactivate" || msg.op === "enabled") {
      activeSab = msg.sab ?? null;
      let json = "{\"ok\":false}";
      if (msg.op === "activate") json = plugin_activate(msg.bytes, JSON.stringify(msg.granted));
      else if (msg.op === "deactivate") json = plugin_deactivate(msg.pluginId);
      else json = plugin_command_enabled(msg.pluginId, msg.commandId);
      activeSab = null;
      return { id: msg.id, ok: true, json };
    }
    if (msg.op === "commands") return { id: msg.id, ok: true, json: plugin_commands(msg.pluginId) };
    if (msg.op === "rails") return { id: msg.id, ok: true, json: plugin_rails(msg.pluginId) };
    if (msg.op === "tools") return { id: msg.id, ok: true, json: plugin_tools(msg.pluginId) };
    if (msg.op === "formats") return { id: msg.id, ok: true, json: plugin_formats(msg.pluginId) };
    if (msg.op === "panels") return { id: msg.id, ok: true, json: plugin_panels(msg.pluginId) };
    if (msg.op === "brushes") return { id: msg.id, ok: true, json: plugin_brushes(msg.pluginId) };
    if (
      msg.op === "run" ||
      msg.op === "pointer" ||
      msg.op === "probe" ||
      msg.op === "import" ||
      msg.op === "export" ||
      msg.op === "samples" ||
      msg.op === "panelEvent" ||
      msg.op === "event" ||
      msg.op === "taskItem"
    ) {
      activeSab = msg.sab ?? null;
      let json = "{\"ok\":false}";
      if (msg.op === "run") json = plugin_run(msg.pluginId, msg.commandId);
      else if (msg.op === "pointer") json = plugin_pointer(msg.pluginId, msg.toolId, msg.sample);
      else if (msg.op === "probe") json = plugin_probe(msg.pluginId, msg.importerId, msg.header);
      else if (msg.op === "import") json = plugin_import(msg.pluginId, msg.importerId, msg.data);
      else if (msg.op === "export") json = plugin_export(msg.pluginId, msg.exporterId);
      else if (msg.op === "panelEvent") json = plugin_panel_event(msg.pluginId, msg.panelId, msg.event);
      else if (msg.op === "event") json = plugin_event(msg.pluginId, msg.name, msg.payload);
      else if (msg.op === "taskItem") json = plugin_task_item(msg.pluginId, msg.index);
      else json = plugin_samples(msg.pluginId, msg.batch);
      activeSab = null;
      return { id: msg.id, ok: true, json };
    }
    return { id: 0, ok: false, error: "未知的插件请求" };
  } catch (error) {
    activeSab = null;
    return { id: msg.id, ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
