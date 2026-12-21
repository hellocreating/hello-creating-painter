// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Main-thread client for the plugin worker.
 * Package bytes go to the worker; the page only receives JSON results.
 */

import wasmUrl from "../../../../packages/gallery/src/wasm/hcp_wasm_bg.wasm?url";
import type { PluginWorkerRequest, PluginWorkerResponse } from "./plugin-worker";

type Pending = {
  resolve: (json: string) => void;
  reject: (error: Error) => void;
};

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, Pending>();
let starting: Promise<void> | null = null;

/** Starts the plugin worker once. */
export function startPluginWorker(): Promise<void> {
  if (starting) return starting;
  starting = new Promise((resolve, reject) => {
    worker = new Worker(new URL("./plugin-worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (event: MessageEvent<PluginWorkerResponse>) => {
      const msg = event.data;
      const waiter = pending.get(msg.id);
      if (!waiter) return;
      pending.delete(msg.id);
      if (msg.ok) waiter.resolve(msg.json);
      else waiter.reject(new Error(msg.error));
    };
    worker.onerror = () => reject(new Error("插件运行时启动失败"));
    void call({ id: 0, op: "init", wasmUrl }).then(() => resolve(), reject);
  });
  return starting;
}

/** Sends one request and waits for the worker JSON. */
export async function pluginCall(
  request: PluginWorkerRequest extends infer Req ? (Req extends { id: number } ? Omit<Req, "id"> : never) : never,
): Promise<string> {
  await startPluginWorker();
  const id = nextId++;
  return call({ ...request, id } as PluginWorkerRequest);
}

function call(request: PluginWorkerRequest): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!worker) {
      reject(new Error("插件运行时还没启动"));
      return;
    }
    pending.set(request.id, { resolve, reject });
    worker.postMessage(request);
  });
}
