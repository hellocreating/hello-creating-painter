// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Main-thread client for the plugin worker.
 * Command runs hand document edits and dialogs back to this thread, then return the result.
 */

import { UI_BTN_CLASS } from "../ui/ui-tw";
import wasmUrl from "../../../../packages/gallery/src/wasm/hcp_wasm_bg.wasm?url";
import { platformHost } from "../platform-host";
import { notify } from "../ui/feedback";
import {
  closeAllPluginAudio,
  closePluginAudio,
  loadPluginAudioBuffer,
  loopPluginAudio,
  openPluginAudio,
  readPluginAudio,
  setPluginAudio,
  stopPluginAudio,
  writePluginAudio,
} from "./plugin-audio";
import { choosePluginFile, pluginStorageFits, readPluginFile, writePluginFile } from "./plugin-files";
import {
  bindPanelEventSender,
  closePluginPanel,
  notePluginPopupAnchor,
  openPluginPanel,
  patchPluginPanelValues,
  refreshPluginPanel,
} from "./plugin-panel";
import { showPluginDialog } from "./plugin-ui";
import type { PluginWorkerRequest, PluginWorkerResponse } from "./plugin-worker";

type PaintRequest = (body: object) => Promise<unknown>;
let paintRequest: PaintRequest | null = null;

/** Brush and colour the open board is using. */
export type PluginBoardStyle = {
  size: number;
  color: [number, number, number, number];
  color2: [number, number, number, number];
  erase: boolean;
  width: number;
  height: number;
  name: string;
  opacity: number;
  tool: string;
  /** Rail or plugin operation the user has selected. Viewport tools use `hand` / `zoom`. */
  selected?: string;
  pluginTool?: { pluginId: string; toolId: string } | null;
  selectionMode?: string;
};

type PluginBoardHooks = {
  style: () => PluginBoardStyle;
  selectTool: (pluginId: string, toolId: string) => void;
  documentMeta?: () => { id: string; title: string; modified: boolean; pluginName?: (pluginId: string) => string };
};

type PluginGalleryHooks = {
  folders: () => { id: string; name: string }[];
  documents: (folder?: string | null) => { id: string; title: string; folder: string }[];
  thumbnail: (documentId: string) => Promise<number[]>;
  create: (width: number, height: number, title: string) => Promise<{ id: string; width: number; height: number; title: string }>;
};

let boardHooks: PluginBoardHooks | null = null;
let galleryHooks: PluginGalleryHooks | null = null;

/** Lets the plugin shell reach the painting worker. */
export function bindPluginPaint(request: PaintRequest | null): void {
  paintRequest = request;
}

/** Lets the plugin shell read the open board and select a plugin tool. */
export function bindPluginBoard(hooks: PluginBoardHooks | null): void {
  boardHooks = hooks;
  if (!hooks) closeAllPluginAudio();
}

/** Lets the plugin shell read the gallery and create imported documents. */
export function bindPluginGallery(hooks: PluginGalleryHooks | null): void {
  galleryHooks = hooks;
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
const SAB_BYTES = 8_000_000;

const SHELL_OPS = new Set([
  "activate",
  "deactivate",
  "enabled",
  "run",
  "pointer",
  "probe",
  "import",
  "export",
  "samples",
  "panelEvent",
  "event",
  "taskItem",
]);

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, Pending>();
let starting: Promise<void> | null = null;
let nativeShellBound = false;
let commandSab: SharedArrayBuffer | null = null;
/** One shell call at a time so a later call cannot replace the waiting buffer. */
let shellChain: Promise<void> = Promise.resolve();

/** Starts the plugin worker once (or binds the native Tauri Lua plugin host bridge). */
export function startPluginWorker(): Promise<void> {
  if (platformHost.isNativeShell()) {
    if (!nativeShellBound) {
      nativeShellBound = true;
      platformHost.bindNativePluginShellHandler((raw) => serveShell(raw));
    }
    return Promise.resolve();
  }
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

/** Sends one request and waits for the worker JSON. Shell calls stay ordered. */
export async function pluginCall(
  request: PluginWorkerRequest extends infer Req ? (Req extends { id: number } ? Omit<Req, "id"> : never) : never,
): Promise<string> {
  await startPluginWorker();
  if (platformHost.isNativeShell()) {
    if (!SHELL_OPS.has(request.op)) {
      return platformHost.nativePluginCall(request as unknown as Record<string, unknown>);
    }
    const run = shellChain.then(() =>
      platformHost.nativePluginCall(request as unknown as Record<string, unknown>),
    );
    shellChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
  const id = nextId++;
  if (!SHELL_OPS.has(request.op)) {
    return call({ ...request, id } as PluginWorkerRequest);
  }
  const run = shellChain.then(() => {
    if (typeof SharedArrayBuffer === "undefined") {
      throw new Error("当前浏览器环境未开启 SharedArrayBuffer，无法执行同步插件回调");
    }
    if (!commandSab) {
      commandSab = new SharedArrayBuffer(SAB_HEADER + SAB_BYTES);
    }
    return call({ ...request, id, sab: commandSab } as PluginWorkerRequest);
  });
  shellChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/** Sends stroke samples and returns without waiting for the plugin. */
export function pluginSamplesSoon(pluginId: string, batch: string): void {
  void pluginCall({ op: "samples", pluginId, batch }).catch(() => undefined);
}

let taskCancelled = false;

/** Marks the running plugin task cancelled. The next item sees Cancelled. */
export function cancelPluginTask(): void {
  taskCancelled = true;
}

/**
 * Asks every enabled plugin whether `command.before` cancels this command.
 * The caller must wait. Later document events must not use this path.
 */
export async function pluginCommandBefore(commandId: string, pluginIds: string[]): Promise<boolean> {
  if (pluginIds.length === 0) return false;
  for (const pluginId of pluginIds) {
    const json = await pluginCall({
      op: "event",
      pluginId,
      name: "command.before",
      payload: JSON.stringify({ id: commandId }),
    });
    const parsed = JSON.parse(json) as { result?: string };
    if (parsed.result === "cancel") return true;
  }
  return false;
}

/** Delivers one event without waiting, so a stroke is not held up. */
export function pluginEventSoon(pluginIds: string[], name: string, payload: object): void {
  for (const pluginId of pluginIds) {
    void pluginCall({
      op: "event",
      pluginId,
      name,
      payload: JSON.stringify(payload),
    }).catch(() => undefined);
  }
}

let commandGate: ((commandId: string) => Promise<boolean>) | null = null;
/** Enabled plugin ids used when a command finishes. Gallery pages leave this empty. */
let pluginEventIds: () => string[] = () => [];

/** Board installs the `command.before` check. Gallery pages leave it empty. */
export function bindPluginCommandGate(gate: ((commandId: string) => Promise<boolean>) | null): void {
  commandGate = gate;
}

/** Board supplies the plugins that should hear `command.after`. */
export function bindPluginEventIds(read: (() => string[]) | null): void {
  pluginEventIds = read ?? (() => []);
}

/** Tells plugins a command finished. Delivery does not wait, so painting stays free. */
export function pluginCommandAfter(commandId: string): void {
  pluginEventSoon(pluginEventIds(), "command.after", { id: commandId });
}

/** Tells the board a plugin changed the document. `undo` marks a plugin undo. */
function notePluginDocument(undo = false): void {
  window.dispatchEvent(new CustomEvent("hcp-plugin-document", { detail: { undo } }));
}

/** Runs one enabled plugin command and tells the board to redraw. */
export async function runPluginCommand(pluginId: string, commandId: string): Promise<void> {
  try {
    if (commandGate && (await commandGate(commandId))) return;
    const json = await pluginCall({ op: "run", pluginId, commandId });
    const parsed = JSON.parse(json) as { ok?: boolean; error?: string };
    notePluginDocument();
    if (!parsed.ok) throw new Error(parsed.error || "命令失败");
    pluginCommandAfter(commandId);
  } finally {
    notePluginPopupAnchor(null);
  }
}

bindPanelEventSender(async (pluginId, panelId, event) => {
  await pluginCall({ op: "panelEvent", pluginId, panelId, event });
});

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
    location?: string;
    extensions?: string[];
    scope?: string;
    path?: string;
    handle?: string;
    bytes?: number[];
    x?: number;
    y?: number;
    value?: unknown;
    format?: string;
    tree?: unknown;
    text?: string;
    message?: string;
    level?: string;
    sample?: Record<string, unknown>;
    lines?: unknown[];
    width?: number;
    height?: number;
    minWidth?: number;
    minHeight?: number;
    resizable?: boolean;
    rememberBounds?: boolean;
    folder?: string | null;
    maxSize?: number;
    url?: string;
    output?: boolean;
    input?: boolean;
    pcm?: number[];
    gain?: number;
    rate?: number;
    roughness?: number;
    fadeMs?: number;
    bufferKey?: string;
    values?: Record<string, unknown>;
  };
  const op = request.op ?? "";
  if (op === "preferences.get") {
    return JSON.stringify({ ok: true, data: readPrefs(request.plugin ?? "") });
  }
  if (op === "preferences.set") {
    const encoded = JSON.stringify(request.data ?? {});
    if (!pluginStorageFits(request.plugin ?? "", encoded.length)) {
      return JSON.stringify({ ok: false, error: "超过存储配额" });
    }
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
    const level =
      request.level === "error" || request.level === "warn" || request.level === "success"
        ? request.level
        : "info";
    notify(request.text ?? request.message ?? "", level);
    return JSON.stringify({ ok: true });
  }
  if (op === "ui.choose_file") {
    const picked = await choosePluginFile(request.plugin ?? "", request.extensions ?? []);
    if (!picked) return JSON.stringify({ ok: false, error: "Cancelled" });
    return JSON.stringify({ ok: true, handle: picked.handle, name: picked.name });
  }
  if (op === "panel.open" || op === "panel.refresh") {
    const meta = boardHooks?.documentMeta?.();
    const panel = {
      plugin: request.plugin ?? "",
      pluginName: meta?.pluginName?.(request.plugin ?? "") || request.plugin || "插件",
      id: request.id ?? "",
      title: request.title ?? "",
      location: request.location ?? "window",
      tree: request.tree,
      width: request.width,
      height: request.height,
      minWidth: request.minWidth,
      minHeight: request.minHeight,
      resizable: request.resizable,
      rememberBounds: request.rememberBounds,
    };
    if (op === "panel.refresh") refreshPluginPanel(panel);
    else openPluginPanel(panel);
    return JSON.stringify({ ok: true });
  }
  if (op === "panel.close") {
    closePluginPanel(request.plugin ?? "");
    return JSON.stringify({ ok: true });
  }
  if (op === "panel.patch") {
    patchPluginPanelValues(request.plugin ?? "", request.id ?? "", request.values ?? {});
    return JSON.stringify({ ok: true });
  }
  if (op === "fs.read" || op === "fs.write") {
    return servePluginFile(op, request);
  }
  if (op === "task.begin") {
    taskCancelled = false;
    showTaskBar(request.title ?? "任务");
    return JSON.stringify({ ok: true, cancelled: false });
  }
  if (op === "task.step") {
    return JSON.stringify({ ok: true, cancelled: taskCancelled });
  }
  if (op === "task.end") {
    hideTaskBar();
    taskCancelled = false;
    return JSON.stringify({ ok: true });
  }
  if (op === "document.close") {
    document.querySelector<HTMLButtonElement>("#backGalleryBtn")?.click();
    return JSON.stringify({ ok: true });
  }
  if (op === "documents.open") {
    const id = request.id ?? "";
    const current = boardHooks?.documentMeta?.().id ?? "";
    if (id && id !== current) {
      const url = new URL(window.location.href);
      url.searchParams.set("doc", id);
      window.location.assign(url.toString());
    }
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
  if (op === "tool.select") {
    boardHooks?.selectTool(request.plugin ?? "", request.id ?? "");
    return JSON.stringify({ ok: true });
  }
  if (op === "color.get") {
    const style = boardHooks?.style();
    return JSON.stringify({
      ok: true,
      foreground: style?.color ?? [0, 0, 0, 255],
      background: style?.color2 ?? [255, 255, 255, 255],
    });
  }
  if (op === "brush.get") {
    const style = boardHooks?.style();
    return JSON.stringify({
      ok: true,
      name: style?.name ?? "",
      size: style?.size ?? 4,
      opacity: style?.opacity ?? 1,
      tool: style?.tool ?? "brush",
    });
  }
  if (op === "tool.get") {
    if (!boardHooks) return JSON.stringify({ ok: false, error: "画板还没打开" });
    return JSON.stringify({ ok: true, ...pluginToolSnapshot(boardHooks.style()) });
  }
  if (op === "selection.mode") {
    if (!boardHooks) return JSON.stringify({ ok: false, error: "画板还没打开" });
    return JSON.stringify({ ok: true, mode: boardHooks.style().selectionMode || "replace" });
  }
  if (op === "gallery.folders") {
    if (!galleryHooks) return JSON.stringify({ ok: false, error: "图库还没打开" });
    return JSON.stringify({ ok: true, folders: galleryHooks.folders() });
  }
  if (op === "gallery.documents") {
    if (!galleryHooks) return JSON.stringify({ ok: false, error: "图库还没打开" });
    return JSON.stringify({ ok: true, documents: galleryHooks.documents(request.folder) });
  }
  if (op === "gallery.thumbnail") {
    if (!galleryHooks) return JSON.stringify({ ok: false, error: "图库还没打开" });
    const bytes = await galleryHooks.thumbnail(request.id ?? "");
    return JSON.stringify({ ok: true, bytes });
  }
  if (op === "documents.create") {
    if (!galleryHooks) return JSON.stringify({ ok: false, error: "图库还没打开" });
    const created = await galleryHooks.create(request.width ?? 8, request.height ?? 8, request.title ?? "");
    return JSON.stringify({ ok: true, ...created });
  }
  if (op === "net.fetch") {
    return fetchPluginUrl(request.url ?? "");
  }
  if (op === "audio.open") {
    return JSON.stringify(await openPluginAudio(request.output !== false, Boolean(request.input)));
  }
  if (op === "audio.load_package") {
    return JSON.stringify(
      await loadPluginAudioBuffer(request.id ?? "", request.bufferKey ?? request.path ?? "", request.bytes ?? []),
    );
  }
  if (op === "audio.write") {
    return JSON.stringify(writePluginAudio(request.id ?? "", request.pcm ?? [], request.bufferKey));
  }
  if (op === "audio.loop") {
    const pcm = Array.isArray(request.pcm) ? request.pcm : null;
    return JSON.stringify(loopPluginAudio(request.id ?? "", pcm, request.bufferKey));
  }
  if (op === "audio.stop") {
    return JSON.stringify(stopPluginAudio(request.id ?? "", request.fadeMs));
  }
  if (op === "audio.set") {
    return JSON.stringify(
      setPluginAudio(request.id ?? "", {
        gain: request.gain,
        rate: request.rate,
        roughness: request.roughness,
        fadeMs: request.fadeMs,
      }),
    );
  }
  if (op === "audio.read") {
    return JSON.stringify(readPluginAudio(request.id ?? ""));
  }
  if (op === "audio.close") {
    return JSON.stringify(closePluginAudio(request.id ?? ""));
  }
  return serveDocument(op, request);
}

/** Fetches one HTTPS URL. A browser block becomes Unsupported. */
async function fetchPluginUrl(url: string): Promise<string> {
  if (!url.startsWith("https://")) return JSON.stringify({ ok: true, unsupported: true });
  try {
    const response = await fetch(url);
    const buffer = new Uint8Array(await response.arrayBuffer());
    return JSON.stringify({
      ok: true,
      status: response.status,
      body: Array.from(buffer),
      text: new TextDecoder().decode(buffer),
    });
  } catch {
    return JSON.stringify({ ok: true, unsupported: true });
  }
}

/** Forwards a document operation to the painting worker. */
async function serveDocument(
  op: string,
  request: {
    plugin?: string;
    data?: unknown;
    title?: string;
    name?: string;
    id?: string;
    sample?: Record<string, unknown>;
    lines?: unknown[];
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    value?: unknown;
  },
): Promise<string> {
  if (op === "transaction.begin") {
    await pluginPaint({ op: "pluginDoc", command: JSON.stringify({ op: "begin", title: request.title ?? "插件" }) });
    return JSON.stringify({ ok: true });
  }
  if (op === "transaction.commit") {
    await pluginPaint({ op: "pluginDoc", command: JSON.stringify({ op: "commit" }) });
    notePluginDocument();
    return JSON.stringify({ ok: true });
  }
  if (op === "transaction.rollback") {
    await pluginPaint({ op: "pluginDoc", command: JSON.stringify({ op: "rollback" }) });
    notePluginDocument();
    return JSON.stringify({ ok: true });
  }
  if (op === "document.snapshot") {
    const snap = JSON.parse(String(await pluginPaint({ op: "pluginDoc", command: JSON.stringify({ op: "snapshot" }) }))) as {
      width?: number;
      height?: number;
      active?: string;
      revision?: number;
      modified?: boolean;
      layerRows?: { id?: string }[];
      selection?: unknown;
    };
    const rows = Array.isArray(snap.layerRows) ? snap.layerRows : [];
    const meta = boardHooks?.documentMeta?.();
    return JSON.stringify({
      ok: true,
      id: meta?.id ?? "",
      title: meta?.title ?? "",
      layers: rows.map((layer) => String(layer.id ?? "")).filter(Boolean),
      layerRows: rows,
      active: snap.active ?? "",
      width: snap.width ?? 0,
      height: snap.height ?? 0,
      revision: snap.revision ?? 0,
      modified: meta?.modified ?? snap.modified ?? false,
      selection: snap.selection ?? null,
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
    if (!pluginStorageFits(request.plugin ?? "", JSON.stringify(request.data ?? {}).length)) {
      return JSON.stringify({ ok: false, error: "超过存储配额" });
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
    notePluginDocument();
    return JSON.stringify({ ok: true, id: result.active });
  }
  if (op === "document.undo") {
    await pluginPaint({ op: "undo" });
    notePluginDocument(true);
    return JSON.stringify({ ok: true });
  }
  if (op === "document.redo") {
    await pluginPaint({ op: "redo" });
    notePluginDocument();
    return JSON.stringify({ ok: true });
  }
  if (op === "selection.all") {
    await pluginPaint({ op: "selectionAll" });
    notePluginDocument();
    return JSON.stringify({ ok: true });
  }
  if (op === "selection.none") {
    await pluginPaint({ op: "selectionClear" });
    notePluginDocument();
    return JSON.stringify({ ok: true });
  }
  if (op === "selection.invert") {
    await pluginPaint({ op: "selectionInvert" });
    notePluginDocument();
    return JSON.stringify({ ok: true });
  }
  if (op === "selection.bounds") {
    const snap = JSON.parse(String(await pluginPaint({ op: "pluginDoc", command: JSON.stringify({ op: "snapshot" }) }))) as {
      selection?: unknown;
    };
    return JSON.stringify({ ok: true, bounds: snap.selection ?? null });
  }
  if (op === "selection.rect") {
    await pluginPaint({
      op: "pluginDoc",
      command: JSON.stringify({ op: "selectionRect", x: request.x ?? 0, y: request.y ?? 0, width: request.width ?? 0, height: request.height ?? 0 }),
    });
    notePluginDocument();
    return JSON.stringify({ ok: true });
  }
  const layerWrite = layerWriteCommand(op, request);
  if (layerWrite) {
    const result = JSON.parse(String(await pluginPaint({ op: "pluginDoc", command: JSON.stringify(layerWrite) }))) as { ok?: boolean };
    if (!result.ok) return JSON.stringify({ ok: false, error: "图层命令失败" });
    notePluginDocument();
    return JSON.stringify({ ok: true });
  }
  if (op === "stroke.begin" || op === "stroke.add" || op === "stroke.end" || op === "stroke.cancel" || op === "stroke.lines") {
    const style = boardHooks?.style();
    if (op === "stroke.begin" && style) {
      await pluginPaint({
        op: "pluginDoc",
        command: JSON.stringify({
          op: "strokeBegin",
          size: style.size,
          color: style.color,
          color2: style.color2,
          erase: style.erase,
        }),
      });
    } else if (op === "stroke.add") {
      await pluginPaint({ op: "pluginDoc", command: JSON.stringify({ op: "strokeAdd", sample: request.sample ?? {} }) });
    } else if (op === "stroke.end") {
      await pluginPaint({ op: "pluginDoc", command: JSON.stringify({ op: "strokeEnd" }) });
    } else if (op === "stroke.cancel") {
      await pluginPaint({ op: "pluginDoc", command: JSON.stringify({ op: "strokeCancel" }) });
    } else if (op === "stroke.lines") {
      await pluginPaint({
        op: "pluginDoc",
        command: JSON.stringify({
          op: "strokeLines",
          size: style?.size ?? 8,
          color: style?.color ?? [24, 24, 24, 255],
          color2: style?.color2 ?? [255, 255, 255, 255],
          erase: Boolean(style?.erase),
          lines: Array.isArray(request.lines) ? request.lines : [],
        }),
      });
    }
    if (op === "stroke.end" || op === "stroke.cancel") {
      notePluginDocument();
    }
    return JSON.stringify({ ok: true });
  }
  return JSON.stringify({ ok: false, error: "宿主不支持这项操作" });
}

/** Maps a plugin layer property write onto the painting session. */
function layerWriteCommand(
  op: string,
  request: { id?: string; name?: string; value?: unknown },
): { op: string; id?: string; name?: string; value?: unknown } | null {
  if (op === "layer.rename") return { op: "layerRename", id: request.id ?? "", name: request.name ?? "" };
  if (op === "layer.visible") return { op: "layerVisible", id: request.id ?? "", value: request.value };
  if (op === "layer.lock") return { op: "layerLock", id: request.id ?? "", value: request.value };
  if (op === "layer.opacity") return { op: "layerOpacity", id: request.id ?? "", value: request.value };
  if (op === "layer.blend") return { op: "layerBlend", id: request.id ?? "", value: request.value };
  return null;
}

/** Reads or writes one authorized plugin file. */
function servePluginFile(
  op: string,
  request: { plugin?: string; scope?: string; path?: string; handle?: string; text?: string; bytes?: number[] },
): string {
  const plugin = request.plugin ?? "";
  const scope = request.scope ?? "";
  const path = request.path ?? "";
  const handle = request.handle ?? "";
  if (op === "fs.read") {
    const file = readPluginFile(plugin, scope, path, handle);
    if (!file) return JSON.stringify({ ok: false, error: "路径不合法" });
    return JSON.stringify({ ok: true, bytes: file.bytes, text: file.text });
  }
  const bytes = request.text != null ? new TextEncoder().encode(request.text) : Uint8Array.from(request.bytes ?? []);
  const error = writePluginFile(plugin, scope, path, handle, bytes);
  if (error) return JSON.stringify({ ok: false, error });
  return JSON.stringify({ ok: true });
}

/** Shows a cancel control while a plugin task runs. */
function showTaskBar(title: string): void {
  hideTaskBar();
  const bar = document.createElement("div");
  bar.id = "pluginTaskBar";
  bar.className =
    "plugin-task-bar fixed bottom-3 right-3 z-[6] flex items-center gap-2 border border-[var(--ui-line)] bg-[var(--ui-panel)] px-2.5 py-2 text-[var(--ui-text)]";
  bar.textContent = title;
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = UI_BTN_CLASS;
  cancel.textContent = "取消";
  cancel.addEventListener("click", () => cancelPluginTask());
  bar.append(cancel);
  document.body.append(bar);
}

/** Removes the task cancel control. */
function hideTaskBar(): void {
  document.getElementById("pluginTaskBar")?.remove();
}

/** Builds the current canvas operation a plugin can read. */
export function pluginToolSnapshot(style: PluginBoardStyle): {
  id: string;
  kind: string;
  plugin: string;
  pluginTool: string;
  selectionMode: string;
} {
  const plugin = style.pluginTool;
  if (plugin) {
    return {
      id: "plugin",
      kind: "plugin",
      plugin: plugin.pluginId,
      pluginTool: plugin.toolId,
      selectionMode: style.selectionMode || "replace",
    };
  }
  const id = style.selected || style.tool || "brush";
  return {
    id,
    kind: toolKind(id),
    plugin: "",
    pluginTool: "",
    selectionMode: style.selectionMode || "replace",
  };
}

/** Maps a host tool id onto the coarse kind plugins switch on. */
function toolKind(id: string): string {
  if (id === "eraser") return "erase";
  if (id === "fill" || id === "gradient") return "fill";
  if (id === "eyedropper") return "pick";
  if (id === "line" || id === "rect" || id === "ellipse") return "shape";
  if (id === "selectRect" || id === "selectLasso" || id === "selectWand") return "select";
  if (id === "hand" || id === "zoom") return "view";
  return "paint";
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
