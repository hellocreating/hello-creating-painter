// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Main-thread client for the plugin worker.
 * Command runs hand document edits and dialogs back to this thread, then return the result.
 */

import wasmUrl from "../../../../packages/gallery/src/wasm/hcp_wasm_bg.wasm?url";
import { notify } from "../ui/feedback";
import { showPluginDialog } from "./plugin-ui";
import type { PluginWorkerRequest, PluginWorkerResponse } from "./plugin-worker";

type PaintRequest = (body: object) => Promise<unknown>;
let paintRequest: PaintRequest | null = null;

/** Lets the plugin shell reach the painting worker. */
export function bindPluginPaint(request: PaintRequest | null): void {
  paintRequest = request;
}

/** Sends one painting-worker request for a plugin document operation. */
async function pluginPaint(body: object): Promise<unknown> {
  if (!paintRequest) throw new Error("画板还没打开");
  return paintRequest(body);
}

type Pending = {
  resolve: (json: string) => void;
  reject: (error: Error) => void;
};

const SAB_HEADER = 16;
const SAB_BYTES = 1_000_000;

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, Pending>();
let starting: Promise<void> | null = null;
let commandSab: SharedArrayBuffer | null = null;

/** Starts the plugin worker once. */
export function startPluginWorker(): Promise<void> {
  if (starting) return starting;
  starting = new Promise((resolve, reject) => {
    worker = new Worker(new URL("./plugin-worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (event: MessageEvent<PluginWorkerResponse | { shell: true }>) => {
      const msg = event.data;
      if ("shell" in msg && msg.shell) {
        void answerShell();
        return;
      }
      const response = msg as PluginWorkerResponse;
      const waiter = pending.get(response.id);
      if (!waiter) return;
      pending.delete(response.id);
      if (response.ok) waiter.resolve(response.json);
      else waiter.reject(new Error(response.error));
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
  if (request.op === "run") {
    commandSab = new SharedArrayBuffer(SAB_HEADER + SAB_BYTES);
    return call({ ...request, id, sab: commandSab } as PluginWorkerRequest);
  }
  return call({ ...request, id } as PluginWorkerRequest);
}

/** Runs one enabled plugin command and tells the board to redraw. */
export async function runPluginCommand(pluginId: string, commandId: string): Promise<void> {
  const json = await pluginCall({ op: "run", pluginId, commandId, sab: new SharedArrayBuffer(8) });
  const parsed = JSON.parse(json) as { ok?: boolean; error?: string };
  window.dispatchEvent(new Event("hcp-plugin-document"));
  if (!parsed.ok) throw new Error(parsed.error || "命令失败");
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

/** Reads the waiting shell request, serves it, and wakes the plugin worker. */
async function answerShell(): Promise<void> {
  const sab = commandSab;
  if (!sab || !worker) return;
  const control = new Int32Array(sab);
  const bytes = new Uint8Array(sab, SAB_HEADER);
  const length = Atomics.load(control, 1);
  const request = new TextDecoder().decode(bytes.slice(0, length));
  let response = "{\"ok\":false,\"error\":\"宿主调用失败\"}";
  try {
    response = await serveShell(request);
  } catch (error) {
    response = JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) });
  }
  const encoded = new TextEncoder().encode(response);
  bytes.set(encoded.subarray(0, bytes.length));
  Atomics.store(control, 2, Math.min(encoded.length, bytes.length));
  Atomics.store(control, 0, 2);
  Atomics.notify(control, 0);
}

/** Applies one plugin shell request on the main thread. */
async function serveShell(raw: string): Promise<string> {
  const request = JSON.parse(raw) as {
    op?: string;
    plugin?: string;
    data?: unknown;
    title?: string;
    name?: string;
    id?: string;
    tree?: unknown;
    text?: string;
  };
  const op = request.op ?? "";
  if (op === "preferences.get") {
    return JSON.stringify({ ok: true, data: readPrefs(request.plugin ?? "") });
  }
  if (op === "preferences.set") {
    writePrefs(request.plugin ?? "", request.data ?? {});
    return JSON.stringify({ ok: true });
  }
  if (op === "ui.dialog") {
    const result = await showPluginDialog(request.tree);
    return JSON.stringify({ ok: true, confirmed: result.confirmed, values: result.values });
  }
  if (op === "ui.alert" || op === "ui.confirm") {
    const result = await showPluginDialog({
      type: "column",
      children: [{ type: "label", text: request.text ?? "" }],
    });
    return JSON.stringify({ ok: true, confirmed: result.confirmed, values: result.values });
  }
  if (op === "ui.notify") {
    notify(request.text ?? "");
    return JSON.stringify({ ok: true });
  }
  if (op === "document.save") {
    document.querySelector<HTMLButtonElement>("#saveBtn")?.click();
    return JSON.stringify({ ok: true });
  }
  if (op === "document.export") {
    document.querySelector<HTMLButtonElement>("#exportBtn")?.click();
    return JSON.stringify({ ok: true });
  }
  if (op === "edit.cut" || op === "edit.copy" || op === "edit.paste") {
    return JSON.stringify({ ok: true });
  }
  return serveDocument(op, request);
}

/** Forwards a document operation to the painting worker. */
async function serveDocument(
  op: string,
  request: { plugin?: string; data?: unknown; title?: string; name?: string; id?: string },
): Promise<string> {
  if (op === "transaction.begin") {
    await pluginPaint({ op: "pluginDoc", command: JSON.stringify({ op: "begin", title: request.title ?? "插件" }) });
    return JSON.stringify({ ok: true });
  }
  if (op === "transaction.commit") {
    await pluginPaint({ op: "pluginDoc", command: JSON.stringify({ op: "commit" }) });
    return JSON.stringify({ ok: true });
  }
  if (op === "transaction.rollback") {
    await pluginPaint({ op: "pluginDoc", command: JSON.stringify({ op: "rollback" }) });
    return JSON.stringify({ ok: true });
  }
  if (op === "document.snapshot") {
    const listed = JSON.parse(String(await pluginPaint({ op: "layer", command: JSON.stringify({ op: "list" }) }))) as {
      layers?: { id: string }[];
      active?: string;
    };
    const snap = JSON.parse(String(await pluginPaint({ op: "pluginDoc", command: JSON.stringify({ op: "snapshot" }) }))) as {
      width?: number;
      height?: number;
      active?: string;
    };
    return JSON.stringify({
      ok: true,
      layers: (listed.layers ?? []).map((layer) => layer.id),
      active: snap.active ?? listed.active,
      width: snap.width ?? 0,
      height: snap.height ?? 0,
    });
  }
  if (op === "plugin_data.get" || op === "plugin_data.set") {
    const current = JSON.parse(
      String(
        (
          JSON.parse(String(await pluginPaint({ op: "pluginDoc", command: JSON.stringify({ op: "dataGet" }) }))) as {
            data?: string;
          }
        ).data ?? "{}",
      ),
    ) as Record<string, unknown>;
    if (op === "plugin_data.get") {
      return JSON.stringify({ ok: true, data: current[request.plugin ?? ""] ?? {} });
    }
    current[request.plugin ?? ""] = request.data ?? {};
    await pluginPaint({
      op: "pluginDoc",
      command: JSON.stringify({ op: "dataSet", data: JSON.stringify(current) }),
    });
    return JSON.stringify({ ok: true });
  }
  const layerOp = layerCommand(op, request);
  if (layerOp) {
    const result = JSON.parse(String(await pluginPaint({ op: "layer", command: JSON.stringify(layerOp) }))) as {
      ok?: boolean;
      active?: string;
    };
    if (!result.ok) return JSON.stringify({ ok: false, error: "图层命令失败" });
    return JSON.stringify({ ok: true, id: result.active });
  }
  if (op === "document.undo") {
    await pluginPaint({ op: "undo" });
    return JSON.stringify({ ok: true });
  }
  if (op === "document.redo") {
    await pluginPaint({ op: "redo" });
    return JSON.stringify({ ok: true });
  }
  if (op === "selection.all") {
    await pluginPaint({ op: "selectionAll" });
    return JSON.stringify({ ok: true });
  }
  if (op === "selection.none") {
    await pluginPaint({ op: "selectionClear" });
    return JSON.stringify({ ok: true });
  }
  if (op === "selection.invert") {
    await pluginPaint({ op: "selectionInvert" });
    return JSON.stringify({ ok: true });
  }
  return JSON.stringify({ ok: false, error: "宿主不支持这项操作" });
}

/** Maps a plugin layer operation onto the existing layer command. */
function layerCommand(
  op: string,
  request: { name?: string; id?: string },
): { op: string; name?: string; id?: string } | null {
  if (op === "layer.new") return { op: "add", name: request.name ?? "" };
  if (op === "layer.delete") return { op: "delete", id: request.id ?? "" };
  if (op === "layer.duplicate") return { op: "duplicate", id: request.id ?? "" };
  if (op === "layer.merge_down") return { op: "mergeDown", id: request.id ?? "" };
  return null;
}

/** Reads one plugin's saved preferences. */
function readPrefs(plugin: string): Record<string, unknown> {
  try {
    const raw = localStorage.getItem(`hcp-plugin-pref:${plugin}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/** Saves one plugin's preferences for the next launch. */
function writePrefs(plugin: string, data: unknown): void {
  try {
    localStorage.setItem(`hcp-plugin-pref:${plugin}`, JSON.stringify(data ?? {}));
  } catch {
    // Preferences stay in this session when storage is blocked.
  }
}
