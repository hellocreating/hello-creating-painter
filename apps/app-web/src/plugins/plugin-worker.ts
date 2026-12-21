// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Runs plugin inspect and activation off the painting thread.
 * The same hcp-wasm module hosts Pyawa. JIT is not installed.
 */

import init, {
  plugin_activate,
  plugin_commands,
  plugin_deactivate,
  plugin_inspect,
} from "../../../../packages/gallery/src/wasm/hcp_wasm.js";

export type PluginWorkerRequest =
  | { id: number; op: "init"; wasmUrl: string }
  | { id: number; op: "inspect"; bytes: Uint8Array }
  | { id: number; op: "activate"; bytes: Uint8Array; granted: string[] }
  | { id: number; op: "deactivate"; pluginId: string }
  | { id: number; op: "commands"; pluginId: string };

export type PluginWorkerResponse = { id: number; ok: true; json: string } | { id: number; ok: false; error: string };

let ready: Promise<void> | null = null;

/** Boots wasm once inside the worker. */
function boot(wasmUrl: string): Promise<void> {
  if (!ready) ready = init(wasmUrl).then(() => undefined);
  return ready;
}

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
    return { id: msg.id, ok: true, json: plugin_commands(msg.pluginId) };
  } catch (error) {
    return { id: msg.id, ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
