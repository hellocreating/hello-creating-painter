// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Native mobile brush engine adapter (`WebBrushEngine` -> `hcp-native-canvas` Rust `Session`).
 *
 * Uses a `Proxy` over the lightweight stub delegate so every prototype method stays intact
 * while intercepting brush params, tool switches, undo/redo, layer commands, composite/thumb/HCPD
 * exports, and snapshot/hcpcan imports to drive the native Rust `NativeCanvasController`.
 */

import type {
  BrushCapabilities,
  BrushParams,
  BrushTool,
  DocumentSnapshot,
  LayerBlendMode,
  LayerInfo,
  LayerTagColor,
  SelectionLoop,
  SelectionMode,
  WebBrushEngine,
  WebBrushEngineOptions,
} from "@hcp/brush-api";
import { isLayerBlendMode } from "@hcp/brush-api";
import { createStubBrushEngine } from "@hcp/brush-engine-stub";
import { base64ToBytes, readHcpcanDocumentBytesAsync } from "@hcp/gallery";
import type { EngineFeelConfig } from "../canvas/feel-settings";
import { platformHost } from "../platform-host";
import { bindPluginPaint } from "../plugins/plugin-bridge";
import { enginePresetId } from "../tools/tool-set";

export const NATIVE_TOOL_CODE_MAP: Record<BrushTool, number> = {
  brush: 0,
  eraser: 1,
  fill: 2,
  line: 3,
  rect: 4,
  ellipse: 5,
  eyedropper: 6,
  selectRect: 7,
  selectLasso: 8,
  selectWand: 9,
  gradient: 10,
};

type NativeLayerRow = {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
  kind?: string;
  parentId?: string;
  blend?: string;
  maskEnabled?: boolean;
  alphaLock?: boolean;
  clipping?: boolean;
  reference?: boolean;
  tagColor?: number;
  excludeFromExport?: boolean;
};

type LayerAnswer = { ok: boolean; active: string; layers: NativeLayerRow[] };

export type NativeHistoryState = {
  rev: number;
  parent: number;
  nextRev: number;
  undoDepth: number;
  totalUndoDepth: number;
  redoDepth: number;
  undoLabel: string;
};

function parseHexRgba(hex: string, opacity = 1): [number, number, number, number] {
  const clean = (hex || "#181818").replace(/^#/, "").trim();
  let r = 24;
  let g = 24;
  let b = 24;
  if (clean.length === 3) {
    r = Number.parseInt(clean[0] + clean[0], 16) || 0;
    g = Number.parseInt(clean[1] + clean[1], 16) || 0;
    b = Number.parseInt(clean[2] + clean[2], 16) || 0;
  } else if (clean.length >= 6) {
    r = Number.parseInt(clean.slice(0, 2), 16) || 0;
    g = Number.parseInt(clean.slice(2, 4), 16) || 0;
    b = Number.parseInt(clean.slice(4, 6), 16) || 0;
  }
  const a = Math.round(Math.max(0, Math.min(1, opacity)) * 255);
  return [r, g, b, a];
}

function extractCoreHistoryBytes(snapshot: DocumentSnapshot): Uint8Array | null {
  const strokes = (snapshot as { strokes?: unknown[] }).strokes;
  if (!Array.isArray(strokes)) return null;
  for (const row of strokes) {
    if (
      row &&
      typeof row === "object" &&
      (row as { kind?: unknown }).kind === "core-history-v1" &&
      typeof (row as { data?: unknown }).data === "string"
    ) {
      return base64ToBytes((row as { data: string }).data);
    }
  }
  return null;
}

function clampTagColor(value: number | undefined): LayerTagColor {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  const n = Math.round(value);
  if (n < 1 || n > 7) return 0;
  return n as LayerTagColor;
}

function parseLayerAnswer(raw: string): LayerAnswer {
  try {
    const parsed = JSON.parse(raw) as Partial<LayerAnswer>;
    return {
      ok: Boolean(parsed.ok),
      active: typeof parsed.active === "string" ? parsed.active : "",
      layers: Array.isArray(parsed.layers) ? parsed.layers : [],
    };
  } catch {
    return { ok: false, active: "", layers: [] };
  }
}

function parseHistoryState(raw: string): NativeHistoryState {
  try {
    const parsed = JSON.parse(raw) as Partial<NativeHistoryState>;
    const undoDepth = Number(parsed.undoDepth) || 0;
    return {
      rev: Number(parsed.rev) || 0,
      parent: Number(parsed.parent) || 0,
      nextRev: Number(parsed.nextRev) || 1,
      undoDepth,
      totalUndoDepth: Number(parsed.totalUndoDepth) || undoDepth,
      redoDepth: Number(parsed.redoDepth) || 0,
      undoLabel: typeof parsed.undoLabel === "string" ? parsed.undoLabel : "",
    };
  } catch {
    return {
      rev: 0,
      parent: 0,
      nextRev: 1,
      undoDepth: 0,
      totalUndoDepth: 0,
      redoDepth: 0,
      undoLabel: "",
    };
  }
}

function pngBlobFromBytes(bytes: Uint8Array, emptyError: string): Blob {
  if (!bytes.length) throw new Error(emptyError);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy], { type: "image/png" });
}

type NativeBrushEngine = WebBrushEngine & {
  readonly nativeDirectPersist: boolean;
  readonly background: string;
  docEpoch(): number | null;
  importStoredKey(key: string): Promise<void>;
  whenIdle(): Promise<void>;
  syncFullCanvas(): Promise<void>;
  setFeel(config: EngineFeelConfig): void;
  exportThumbBlob(maxEdge?: number): Promise<Blob>;
  exportProjectBytes(): Promise<{
    width: number;
    height: number;
    background: string;
    bytes: Uint8Array;
    head: number;
  }>;
  exportDraftBytes(): Promise<{
    width: number;
    height: number;
    background: string;
    bytes: Uint8Array;
    head: number;
  }>;
  historyState(): Promise<NativeHistoryState>;
  runHistory(delta: number): Promise<number>;
  importHcpcanBytes(zipBytes: Uint8Array): Promise<void>;
  applyLayer(body: { op: string; [key: string]: unknown }): Promise<LayerAnswer>;
  previewLayerOpacity(id: string, opacity: number): void;
  setLayerAlphaLock(id: string, enabled: boolean): void;
  setLayerClipping(id: string, enabled: boolean): void;
  setLayerReference(id: string, enabled: boolean): void;
  setLayerExcludeFromExport(id: string, enabled: boolean): void;
  setLayerTagColor(id: string, tagColor: LayerTagColor): void;
  duplicateLayer(id: string): boolean;
  fillLayer(id: string, hexColor: string): boolean;
  flipLayer(id: string, axis: "horizontal" | "vertical"): boolean;
  invertLayer(id: string): boolean;
  stampVisibleLayers(): boolean;
  deleteHiddenLayers(): boolean;
  beginLayerFilter(id: string): Promise<boolean>;
  previewLayerFilter(payload: Record<string, unknown>): void;
  commitLayerFilter(label: string): void;
  cancelLayerFilter(): void;
  pluginDoc(command: object): Promise<string>;
  refreshAfterPlugin(): Promise<void>;
  pullLivePluginFrame(): Promise<void>;
  takeQuickShapeInlineSnapshot?(): { kind: string; nodes: Array<[number, number]> } | null;
};

/** Creates the native mobile brush engine wired directly to `hcp-native-canvas`. */
export function createNativeBrushEngine(options: WebBrushEngineOptions): WebBrushEngine {
  const base = createStubBrushEngine(options);
  let width = options.width || 1920;
  let height = options.height || 1080;
  const background = options.background || "#ffffff";
  let localDocEpoch: number | null = null;
  let destroyed = false;
  let maskEditing = false;
  let layerCache: LayerAnswer = { ok: true, active: "", layers: [] };
  let historyCache: NativeHistoryState = parseHistoryState("{}");
  let selectionCache: {
    hasSelection: boolean;
    bounds: { x: number; y: number; width: number; height: number } | null;
    outline: SelectionLoop[] | null;
    hasClipboard: boolean;
  } = { hasSelection: false, bounds: null, outline: null, hasClipboard: false };
  let queue: Promise<void> = Promise.resolve();
  let lastQuickShapeInlineSnapshot: { kind?: string; nodes?: Array<[number, number]> } | null = null;

  const applySelectionReply = (raw: string): boolean => {
    try {
      const parsed = JSON.parse(raw) as {
        ok?: boolean;
        hasSelection?: boolean;
        bounds?: [number, number, number, number] | null;
        outline?: { loops?: number[][] };
        hasClipboard?: boolean;
      };
      if (!destroyed) {
        const loops: SelectionLoop[] = Array.isArray(parsed.outline?.loops)
          ? parsed.outline!.loops.map((flat) => {
              const pts: SelectionLoop = [];
              for (let i = 0; i + 1 < flat.length; i += 2) {
                pts.push({ x: flat[i], y: flat[i + 1] });
              }
              return pts;
            })
          : [];
        selectionCache = {
          hasSelection: Boolean(parsed.hasSelection),
          bounds:
            Array.isArray(parsed.bounds) && parsed.bounds.length === 4
              ? {
                  x: parsed.bounds[0],
                  y: parsed.bounds[1],
                  width: parsed.bounds[2],
                  height: parsed.bounds[3],
                }
              : null,
          outline: loops.length > 0 ? loops : null,
          hasClipboard: Boolean(parsed.hasClipboard),
        };
      }
      return Boolean(parsed.ok);
    } catch {
      return false;
    }
  };

  const enqueue = <T>(work: () => Promise<T>): Promise<T> => {
    const run = queue.then(work, work);
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  const runSelectionCommand = (command: Record<string, unknown>): Promise<boolean> =>
    enqueue(async () => {
      const raw = await platformHost.nativeCanvasSelectionCommand(command);
      return applySelectionReply(raw);
    });

  const applyLayerReply = (raw: string): LayerAnswer => {
    const parsed = parseLayerAnswer(raw);
    if (!destroyed && (parsed.ok || parsed.layers.length > 0)) {
      layerCache = parsed;
    }
    return parsed;
  };

  const syncLayersFromNative = async (): Promise<LayerAnswer> => {
    const raw = await platformHost.nativeCanvasLayerCommand({ op: "list" });
    return applyLayerReply(raw);
  };

  const syncHistoryFromNative = async (): Promise<NativeHistoryState> => {
    const raw = await platformHost.nativeCanvasHistoryState();
    const state = parseHistoryState(raw);
    if (!destroyed) {
      historyCache = state;
    }
    return state;
  };

  const runLayerCommand = (command: Record<string, unknown>): Promise<LayerAnswer> =>
    enqueue(async () => {
      const raw = await platformHost.nativeCanvasLayerCommand(command);
      const reply = applyLayerReply(raw);
      await syncHistoryFromNative();
      return reply;
    });

  let lastBrushPayloadKey = "";
  let pendingBrushPayload: {
    presetId: string;
    diameter: number;
    color: [number, number, number, number];
    color2: [number, number, number, number];
    toolCode: number;
    erase: boolean;
    filled: boolean;
  } | null = null;
  let brushSyncInFlight = false;

  const flushBrushToNative = async (): Promise<void> => {
    if (brushSyncInFlight) return;
    brushSyncInFlight = true;
    try {
      while (pendingBrushPayload && !destroyed) {
        const payload = pendingBrushPayload;
        pendingBrushPayload = null;
        await platformHost.syncNativeCanvasBrush(payload);
      }
    } finally {
      brushSyncInFlight = false;
      if (pendingBrushPayload && !destroyed) {
        void flushBrushToNative();
      }
    }
  };

  let lastToleranceSent: number | undefined;
  let lastSampleAllSent: boolean | undefined;

  const pushBrushToNative = (next: BrushParams) => {
    const toolCode = NATIVE_TOOL_CODE_MAP[next.tool] ?? 0;
    const erase = next.tool === "eraser";
    const opacity = typeof next.opacity === "number" ? next.opacity : 1;
    const resolvedPreset = enginePresetId(next.presetId) || next.presetId || "default";
    const diameter = Math.max(1, next.size || 8);
    const color = parseHexRgba(next.color, opacity);
    const color2 = parseHexRgba(next.color2 || "#ffffff", 1);
    const filled = Boolean(next.filled);
    const brushKey = `${resolvedPreset}|${diameter}|${color.join(",")}|${color2.join(",")}|${toolCode}|${erase ? 1 : 0}|${filled ? 1 : 0}`;
    if (brushKey !== lastBrushPayloadKey) {
      lastBrushPayloadKey = brushKey;
      pendingBrushPayload = {
        presetId: resolvedPreset,
        diameter,
        color,
        color2,
        toolCode,
        erase,
        filled,
      };
      void flushBrushToNative();
    }
    const nextTolerance = typeof next.tolerance === "number" ? Math.round(next.tolerance) : undefined;
    const nextSampleAll = typeof next.sampleAllLayers === "boolean" ? next.sampleAllLayers : undefined;
    if (nextTolerance !== lastToleranceSent || nextSampleAll !== lastSampleAllSent) {
      const tolPatch = nextTolerance !== lastToleranceSent ? nextTolerance : undefined;
      const samplePatch = nextSampleAll !== lastSampleAllSent ? nextSampleAll : undefined;
      lastToleranceSent = nextTolerance;
      lastSampleAllSent = nextSampleAll;
      void platformHost.nativeCanvasSetToolOptions({
        tolerance: tolPatch,
        sampleAllLayers: samplePatch,
      });
    }
  };

  pushBrushToNative(base.getParams());
  if (!options.deferInitialFrame) {
    void enqueue(async () => {
      await syncLayersFromNative();
      await syncHistoryFromNative();
    });
  }

  bindPluginPaint((body) => {
    const req = body as { op?: string; command?: string };
    const op = req.op ?? "";
    if (op === "pluginDoc") {
      return enqueue(() => platformHost.nativeCanvasPluginDoc(String(req.command ?? "{}")));
    }
    if (op === "layer") {
      let parsedCmd: Record<string, unknown> = { op: "list" };
      try {
        parsedCmd = JSON.parse(String(req.command ?? "{}")) as Record<string, unknown>;
      } catch {
        parsedCmd = { op: "list" };
      }
      return enqueue(async () => {
        const raw = await platformHost.nativeCanvasLayerCommand(parsedCmd);
        applyLayerReply(raw);
        if (parsedCmd.op !== "list") {
          await syncHistoryFromNative();
        }
        return raw;
      });
    }
    if (op === "undo") {
      return enqueue(async () => {
        const ok = await platformHost.nativeCanvasUndo();
        if (ok) {
          await syncLayersFromNative();
          await syncHistoryFromNative();
        }
        return ok;
      });
    }
    if (op === "redo") {
      return enqueue(async () => {
        const ok = await platformHost.nativeCanvasRedo();
        if (ok) {
          await syncLayersFromNative();
          await syncHistoryFromNative();
        }
        return ok;
      });
    }
    if (op === "selectionAll") {
      return runSelectionCommand({ op: "selectAll" });
    }
    if (op === "selectionClear") {
      return runSelectionCommand({ op: "clear" });
    }
    if (op === "selectionInvert") {
      return runSelectionCommand({ op: "invert" });
    }
    return Promise.resolve('{"ok":false,"error":"unsupported_native_plugin_op"}');
  });

  const runHistory = (delta: number): Promise<number> => {
    if (!delta) return Promise.resolve(0);
    return enqueue(async () => {
      let moved = 0;
      if (delta < 0) {
        while (moved > delta) {
          const ok = await platformHost.nativeCanvasUndo();
          if (!ok) break;
          moved -= 1;
        }
      } else {
        while (moved < delta) {
          const ok = await platformHost.nativeCanvasRedo();
          if (!ok) break;
          moved += 1;
        }
      }
      if (moved !== 0) {
        await syncLayersFromNative();
        await syncHistoryFromNative();
      }
      return moved;
    });
  };

  const overrides: Partial<NativeBrushEngine> = {
    nativeDirectPersist: true,
    background,

    docEpoch(): number | null {
      return localDocEpoch ?? platformHost.getNativeDocEpoch();
    },

    capabilities(): BrushCapabilities {
      return {
        pressure: true,
        tilt: true,
        eraser: true,
        layers: true,
        undo: true,
        fill: true,
        shapes: true,
        eyedropper: true,
        groups: true,
        blend: true,
        masks: true,
      };
    },

    setParams(patch: Partial<BrushParams>): void {
      base.setParams(patch);
      pushBrushToNative(base.getParams());
    },

    setFeel(config: EngineFeelConfig): void {
      void platformHost.nativeCanvasSetToolOptions({
        inkWetness: typeof config.inkWetness === "number" ? config.inkWetness : undefined,
        posSmoothing: config.posSmoothing,
        pressureSmoothing: config.pressureSmoothing,
        startTaper: config.startTaper,
        endTaper: config.endTaper,
      });
    },

    whenIdle(): Promise<void> {
      return queue;
    },

    syncFullCanvas(): Promise<void> {
      return enqueue(async () => {
        await syncLayersFromNative();
        await syncHistoryFromNative();
        const rawSel = await platformHost.nativeCanvasSelectionCommand({ op: "state" });
        applySelectionReply(rawSel);
      });
    },

    pluginDoc(command: object): Promise<string> {
      const payload = JSON.stringify(command);
      return enqueue(() => platformHost.nativeCanvasPluginDoc(payload));
    },

    refreshAfterPlugin(): Promise<void> {
      return enqueue(async () => {
        await syncLayersFromNative();
        await syncHistoryFromNative();
        const rawSel = await platformHost.nativeCanvasSelectionCommand({ op: "state" });
        applySelectionReply(rawSel);
        platformHost.requestNativeCanvasRedraw();
      });
    },

    pullLivePluginFrame(): Promise<void> {
      platformHost.requestNativeCanvasRedraw();
      return Promise.resolve();
    },

    hasSelection(): boolean {
      return selectionCache.hasSelection;
    },

    selectionBounds(): { x: number; y: number; width: number; height: number } | null {
      return selectionCache.bounds;
    },

    selectionOutline(): SelectionLoop[] | null {
      return selectionCache.outline;
    },

    hasSelectionClipboard(): boolean {
      return selectionCache.hasClipboard;
    },

    setSelectionMode(mode: SelectionMode): void {
      void runSelectionCommand({ op: "mode", mode });
    },

    selectAll(): boolean {
      void runSelectionCommand({ op: "selectAll" });
      return true;
    },

    clearSelection(): boolean {
      selectionCache = {
        ...selectionCache,
        hasSelection: false,
        bounds: null,
        outline: null,
      };
      void runSelectionCommand({ op: "clear" });
      return true;
    },

    invertSelection(): boolean {
      void runSelectionCommand({ op: "invert" });
      return true;
    },

    copySelection(): boolean {
      void runSelectionCommand({ op: "copy" });
      return true;
    },

    cutSelection(): boolean {
      void runSelectionCommand({ op: "cut" });
      return true;
    },

    pasteSelection(): boolean {
      void runSelectionCommand({ op: "paste" });
      return true;
    },

    quickShapeSnapshot(): Promise<string> {
      return platformHost.nativeCanvasQuickShapeCommand("snapshot");
    },

    async quickShapeApply(command: string): Promise<boolean> {
      const raw = await platformHost.nativeCanvasQuickShapeCommand("apply", command);
      try {
        const parsed = JSON.parse(raw) as {
          ok?: boolean;
          snapshot?: { kind?: string; nodes?: Array<[number, number]> } | null;
        };
        if (parsed.snapshot && parsed.snapshot.kind && Array.isArray(parsed.snapshot.nodes)) {
          lastQuickShapeInlineSnapshot = parsed.snapshot;
        }
        return Boolean(parsed.ok);
      } catch {
        return false;
      }
    },

    takeQuickShapeInlineSnapshot(): { kind: string; nodes: Array<[number, number]> } | null {
      const snap = lastQuickShapeInlineSnapshot;
      lastQuickShapeInlineSnapshot = null;
      return snap && snap.kind && Array.isArray(snap.nodes)
        ? { kind: snap.kind, nodes: snap.nodes }
        : null;
    },

    quickShapeCancel(): void {
      void enqueue(() => platformHost.nativeCanvasQuickShapeCommand("cancel"));
    },

    endStroke(): void {
      void enqueue(async () => {
        await platformHost.nativeCanvasQuickShapeCommand("commit");
        await syncHistoryFromNative();
      });
    },

    resizeToStage(stage: HTMLElement): void {
      const stageW = stage.clientWidth;
      const stageH = stage.clientHeight;
      if (options.canvas.width !== width) options.canvas.width = width;
      if (options.canvas.height !== height) options.canvas.height = height;
      if (stageW <= 0 || stageH <= 0) return;
      const scale = Math.min(stageW / Math.max(1, width), stageH / Math.max(1, height));
      const cssW = `${Math.max(1, Math.round(width * scale))}px`;
      const cssH = `${Math.max(1, Math.round(height * scale))}px`;
      if (options.canvas.style.width !== cssW) options.canvas.style.width = cssW;
      if (options.canvas.style.height !== cssH) options.canvas.style.height = cssH;
      const surface = options.canvas.parentElement;
      if (surface) {
        if (surface.style.width !== cssW) surface.style.width = cssW;
        if (surface.style.height !== cssH) surface.style.height = cssH;
      }
    },

    runHistory,

    undo(): boolean {
      void runHistory(-1);
      return true;
    },

    redo(): boolean {
      void runHistory(1);
      return true;
    },

    peekUndoLabel(): string | null {
      return historyCache.undoLabel || null;
    },

    historyState(): Promise<NativeHistoryState> {
      return enqueue(syncHistoryFromNative);
    },

    listLayers(): LayerInfo[] {
      return layerCache.layers.map((layer) => ({
        id: layer.id,
        name: layer.name,
        visible: layer.visible,
        locked: layer.locked,
        opacity: layer.opacity,
        kind: layer.kind === "group" ? "group" : "paint",
        parentId: layer.parentId || "",
        blend: isLayerBlendMode(layer.blend) ? layer.blend : "source-over",
        maskEnabled: Boolean(layer.maskEnabled),
        alphaLock: Boolean(layer.alphaLock),
        clipping: Boolean(layer.clipping),
        reference: Boolean(layer.reference),
        tagColor: clampTagColor(layer.tagColor),
        excludeFromExport: Boolean(layer.excludeFromExport),
      }));
    },

    activeLayerId(): string {
      return layerCache.active;
    },

    layerThumbnail(): string | null {
      return null;
    },

    setActiveLayer(id: string): void {
      void runLayerCommand({ op: "active", id });
    },

    addLayer(name?: string): string {
      void runLayerCommand({ op: "add", name: name ?? "" });
      return layerCache.active;
    },

    deleteLayer(id: string): boolean {
      void runLayerCommand({ op: "delete", id });
      return true;
    },

    setLayerVisible(id: string, visible: boolean): void {
      void runLayerCommand({ op: "visible", id, value: visible });
    },

    setLayerLocked(id: string, locked: boolean): void {
      void runLayerCommand({ op: "lock", id, value: locked });
    },

    setLayerOpacity(id: string, opacity: number): void {
      void runLayerCommand({ op: "opacity", id, value: opacity });
    },

    previewLayerOpacity(id: string, opacity: number): void {
      void runLayerCommand({ op: "opacityPreview", id, value: opacity });
    },

    setLayerAlphaLock(id: string, enabled: boolean): void {
      void runLayerCommand({ op: "alphaLock", id, value: enabled });
    },

    setLayerClipping(id: string, enabled: boolean): void {
      void runLayerCommand({ op: "clipping", id, value: enabled });
    },

    setLayerReference(id: string, enabled: boolean): void {
      void runLayerCommand({ op: "reference", id, value: enabled });
    },

    setLayerExcludeFromExport(id: string, enabled: boolean): void {
      void runLayerCommand({ op: "excludeFromExport", id, value: enabled });
    },

    setLayerTagColor(id: string, tagColor: LayerTagColor): void {
      void runLayerCommand({ op: "tagColor", id, value: tagColor });
    },

    duplicateLayer(id: string): boolean {
      void runLayerCommand({ op: "duplicate", id });
      return true;
    },

    fillLayer(id: string, hexColor: string): boolean {
      const rgba = parseHexRgba(hexColor, 1);
      void runLayerCommand({ op: "fill", id, rgba });
      return true;
    },

    flipLayer(id: string, axis: "horizontal" | "vertical"): boolean {
      void runLayerCommand({ op: axis === "horizontal" ? "flipH" : "flipV", id });
      return true;
    },

    invertLayer(id: string): boolean {
      void runLayerCommand({ op: "invert", id });
      return true;
    },

    stampVisibleLayers(): boolean {
      void runLayerCommand({ op: "stampVisible" });
      return true;
    },

    deleteHiddenLayers(): boolean {
      void runLayerCommand({ op: "deleteHidden" });
      return true;
    },

    beginLayerFilter(id: string): Promise<boolean> {
      return runLayerCommand({ op: "filterBegin", id }).then((res) => res.ok);
    },

    previewLayerFilter(payload: Record<string, unknown>): void {
      void runLayerCommand({ op: "filterPreview", ...payload });
    },

    commitLayerFilter(label: string): void {
      void runLayerCommand({ op: "filterCommit", label });
    },

    cancelLayerFilter(): void {
      void runLayerCommand({ op: "filterCancel" });
    },

    renameLayer(id: string, name: string): void {
      void runLayerCommand({ op: "rename", id, name });
    },

    moveLayer(id: string, delta: 1 | -1): boolean {
      void runLayerCommand({ op: "move", id, delta });
      return true;
    },

    mergeLayerDown(id: string): boolean {
      void runLayerCommand({ op: "mergeDown", id });
      return true;
    },

    mergeSelectedLayers(ids: string[]): boolean {
      void runLayerCommand({ op: "mergeSelected", ids });
      return true;
    },

    clearLayer(id: string): boolean {
      void runLayerCommand({ op: "clear", id });
      return true;
    },

    createGroup(name?: string): string | null {
      void runLayerCommand({ op: "group", name: name ?? "" });
      return layerCache.active || null;
    },

    setLayerParent(id: string, parentId: string): boolean {
      void runLayerCommand({ op: "parent", id, parentId });
      return true;
    },

    insertLayer(id: string, parentId: string, index: number): boolean {
      void runLayerCommand({ op: "insert", id, parentId, index });
      return true;
    },

    moveLayers(ids: string[], parentId: string, index: number): boolean {
      void runLayerCommand({ op: "moveLayers", ids, parentId, index });
      return true;
    },

    setLayerBlend(id: string, blend: LayerBlendMode): void {
      void runLayerCommand({ op: "blend", id, blend });
    },

    setLayerMaskEnabled(id: string, enabled: boolean): void {
      void runLayerCommand({ op: "mask", id, value: enabled });
      if (!enabled && maskEditing) {
        maskEditing = false;
        void runLayerCommand({ op: "maskEditing", value: false });
      }
    },

    setMaskEditing(enabled: boolean): void {
      maskEditing = enabled;
      void runLayerCommand({ op: "maskEditing", value: enabled });
    },

    isMaskEditing(): boolean {
      return maskEditing;
    },

    applyLayer(body: { op: string; [key: string]: unknown }): Promise<LayerAnswer> {
      return runLayerCommand(body);
    },

    exportComposite(): Promise<Blob> {
      return enqueue(async () => {
        const pngBytes = await platformHost.nativeCanvasExportCompositePng();
        return pngBlobFromBytes(pngBytes, "导出合成图失败");
      });
    },

    exportThumbBlob(maxEdge = 256): Promise<Blob> {
      return enqueue(async () => {
        const pngBytes = await platformHost.nativeCanvasExportThumbPng(maxEdge);
        return pngBlobFromBytes(pngBytes, "缩略图生成失败");
      });
    },

    exportProjectBytes(): Promise<{
      width: number;
      height: number;
      background: string;
      bytes: Uint8Array;
      head: number;
    }> {
      return enqueue(async () => {
        const [bytes, history] = await Promise.all([
          platformHost.nativeCanvasExportState(),
          syncHistoryFromNative(),
        ]);
        if (!bytes.length) {
          throw new Error("原生画布导出为空");
        }
        return { width, height, background, bytes, head: history.rev };
      });
    },

    exportDraftBytes(): Promise<{
      width: number;
      height: number;
      background: string;
      bytes: Uint8Array;
      head: number;
    }> {
      return enqueue(async () => {
        const [bytes, history] = await Promise.all([
          platformHost.nativeCanvasExportDraft(),
          syncHistoryFromNative(),
        ]);
        if (!bytes.length) {
          throw new Error("原生画布草稿导出为空");
        }
        return { width, height, background, bytes, head: history.rev };
      });
    },

    async importSnapshot(snapshot: DocumentSnapshot): Promise<void> {
      await base.importSnapshot?.(snapshot);
      if (snapshot.width > 0 && snapshot.height > 0) {
        width = snapshot.width;
        height = snapshot.height;
      }
      const hcpd = extractCoreHistoryBytes(snapshot);
      if (hcpd && hcpd.length > 0) {
        await enqueue(async () => {
          const ok = await platformHost.nativeCanvasImportState(hcpd);
          if (!ok) throw new Error("无法恢复文档快照");
          localDocEpoch = platformHost.getNativeDocEpoch();
          await syncLayersFromNative();
          await syncHistoryFromNative();
        });
        pushBrushToNative(base.getParams());
      }
    },

    async importStoredKey(key: string): Promise<void> {
      await enqueue(async () => {
        const res = await platformHost.nativeCanvasImportStored(key);
        if (!res.ok) throw new Error("无法恢复文档快照");
        if (res.width > 0 && res.height > 0) {
          width = res.width;
          height = res.height;
        }
        localDocEpoch = res.docEpoch;
        await syncLayersFromNative();
        await syncHistoryFromNative();
      });
      pushBrushToNative(base.getParams());
    },

    async importHcpcanBytes(zipBytes: Uint8Array): Promise<void> {
      const hcpd = await readHcpcanDocumentBytesAsync(zipBytes);
      if (!hcpd.length) throw new Error("工程包缺少文档快照");
      if (
        hcpd.byteLength >= 13 &&
        hcpd[0] === 0x48 &&
        hcpd[1] === 0x43 &&
        hcpd[2] === 0x50 &&
        hcpd[3] === 0x44
      ) {
        const view = new DataView(hcpd.buffer, hcpd.byteOffset, hcpd.byteLength);
        const w = view.getUint32(5, true);
        const h = view.getUint32(9, true);
        if (w > 0 && h > 0) {
          width = w;
          height = h;
        }
      }
      await enqueue(async () => {
        const ok = await platformHost.nativeCanvasImportState(hcpd);
        if (!ok) throw new Error("无法恢复文档快照");
        localDocEpoch = platformHost.getNativeDocEpoch();
        await syncLayersFromNative();
        await syncHistoryFromNative();
      });
      pushBrushToNative(base.getParams());
    },

    destroy(): void {
      destroyed = true;
      base.destroy();
    },
  };

  return new Proxy(base, {
    get(target, prop, receiver) {
      if (prop === "id") return "core";
      if (prop in overrides) {
        return (overrides as Record<PropertyKey, unknown>)[prop];
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
