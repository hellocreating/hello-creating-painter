// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Runs plugin inspect, activation, and commands off the painting thread.
 * A command waits on the main thread for document edits and dialogs.
 */

import init, {
  plugin_activate,
  plugin_command_enabled,
  plugin_commands,
  plugin_deactivate,
  plugin_inspect,
  plugin_rails,
  plugin_run,
} from "../../../../packages/gallery/src/wasm/hcp_wasm.js";

export type PluginWorkerRequest =
  | { id: number; op: "init"; wasmUrl: string }
  | { id: number; op: "inspect"; bytes: Uint8Array }
  | { id: number; op: "activate"; bytes: Uint8Array; granted: string[] }
  | { id: number; op: "deactivate"; pluginId: string }
  | { id: number; op: "commands"; pluginId: string }
  | { id: number; op: "rails"; pluginId: string }
  | { id: number; op: "enabled"; pluginId: string; commandId: string }
  | { id: number; op: "run"; pluginId: string; commandId: string; sab: SharedArrayBuffer };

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
    if (msg.op === "activate") {
      return { id: msg.id, ok: true, json: plugin_activate(msg.bytes, JSON.stringify(msg.granted)) };
    }
    if (msg.op === "deactivate") return { id: msg.id, ok: true, json: plugin_deactivate(msg.pluginId) };
    if (msg.op === "commands") return { id: msg.id, ok: true, json: plugin_commands(msg.pluginId) };
    if (msg.op === "rails") return { id: msg.id, ok: true, json: plugin_rails(msg.pluginId) };
    if (msg.op === "enabled") {
      return { id: msg.id, ok: true, json: plugin_command_enabled(msg.pluginId, msg.commandId) };
    }
    activeSab = msg.sab;
    const json = plugin_run(msg.pluginId, msg.commandId);
    activeSab = null;
    return { id: msg.id, ok: true, json };
  } catch (error) {
    activeSab = null;
    return { id: msg.id, ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
