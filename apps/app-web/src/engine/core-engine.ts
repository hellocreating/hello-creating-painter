/**
 * Web shell for the Rust still-image core.
 * Pointer samples go to wasm; the canvas only receives the composited RGBA frame.
 */

import type {
  BrushCapabilities,
  BrushParams,
  BrushTool,
  DocumentSnapshot,
  LayerBlendMode,
  LayerInfo,
  LayerSnapshot,
  PointerSample,
  WebBrushEngine,
  WebBrushEngineOptions,
} from "@hcp/brush-api";
import { DEFAULT_BRUSH_PARAMS, isLayerBlendMode } from "@hcp/brush-api";
import { initGalleryCore } from "@hcp/gallery";
import { clampMappedPressure } from "../canvas/pressure-settings";
import { enginePresetId } from "../tools/tool-set";
import {
  core_document_export,
  core_export_psd,
  core_document_export_draft,
  core_document_import,
  core_dirty_rects,
  core_frame,
  core_frame_rect,
  core_layer,
  core_layer_rgba,
  core_load_rgba,
  core_open,
  core_paper_hex,
  core_set_brush,
  core_picked,
  core_redo,
  core_selection_clear,
  core_selection_info,
  core_selection_invert,
  core_selection_mask,
  core_stroke,
  core_stroke_batch,
  core_undo,
  core_undo_label,
  view_command,
} from "../../../../packages/gallery/src/wasm/hcp_wasm.js";
import { PaintBridge } from "./paint-bridge";

/** Move samples one batch can carry before it flushes mid-frame. */
const MOVE_CAPACITY = 256;

/** Engine-private stroke entry that carries the `HCPD` undo blob. */
type CoreHistoryStroke = { kind: "core-history-v1"; data: string };

/** One document-pixel sample stored on a stroke line. */
type RecordedSample = { x: number; y: number; pressure: number };

/** Pixels a brush sample changed, in document space. */
type DirtyRect = { x: number; y: number; width: number; height: number };

/** Stroke handed to the history log when the pen lifts. */
export type RecordedStroke = {
  tool: BrushTool;
  color: string;
  size: number;
  /** Engine preset key active for this stroke (`.myb` name). */
  presetId?: string;
  seed: number;
  layerId: string;
  samples: RecordedSample[];
};

type LayerRow = {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
  kind?: string;
  parentId?: string;
  blend?: string;
  maskEnabled?: boolean;
};

/**
 * Creates the default engine. Ink vendor is not imported on this path.
 * Brush dabs land in the Rust core via hokusai; the canvas only presents frames.
 */
export async function createCoreBrushEngine(options: WebBrushEngineOptions): Promise<WebBrushEngine> {
  await initGalleryCore();
  // Warm the paint worker so mobile builds prove Dedicated Worker + wasm load.
  // Dab authority stays on the main Session this round; the worker hosts a
  // parallel init for StrokeRuntime cutover (see portable-core StrokeRuntime).
  try {
    const bridge = await PaintBridge.create();
    bridge.destroy();
  } catch {
    // Worker may fail without module workers; main-thread Session still paints.
  }
  // Class body is hoisted for `new`; ESLint still flags the factory line — not a let TDZ risk.
  // eslint-disable-next-line @typescript-eslint/no-use-before-define -- see above
  return new CoreBrushEngine(options);
}

class CoreBrushEngine implements WebBrushEngine {
  readonly id = "core";

  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly width: number;
  private readonly height: number;
  private params: BrushParams = { ...DEFAULT_BRUSH_PARAMS };
  private painting = false;
  private maskEditing = false;
  /** Previous paint sample in document pixels, for gap fill on sparse devices. */
  private brushFrom: { x: number; y: number; pressure: number; tiltX: number; tiltY: number; time: number } | null =
    null;
  private lastMs = 0;
  private usingBrush = false;
  private openSamples: RecordedSample[] | null = null;
  private strokeSeed = 0;
  private strokeLayerId = "";
  private finishedStroke: RecordedStroke | null = null;
  private layerRecords: object[] = [];
  /** One upload per frame. Pointer events only queue the rectangle they dirtied. */
  private presentFrame: number | null = null;
  /**
   * Rectangles the core reported since the last present. The core hands back
   * bands (one per dirty tile row), so a stroke presents exactly what it
   * touched instead of a whole frame. Edits that can repaint anywhere (undo,
   * layer ops) call `present()` directly instead of queueing rects.
   */
  private pendingRects: DirtyRect[] = [];
  /** Reused host buffers so thick strokes do not allocate a full frame every tick. */
  private frameScratch: Uint8ClampedArray | null = null;
  private frameImage: ImageData | null = null;
  private rectScratch: Uint8ClampedArray | null = null;
  private rectImage: ImageData | null = null;
  /** Capacity of `rectImage`. Grows to the largest dirty rect and never shrinks. */
  private rectCapW = 0;
  private rectCapH = 0;
  private thumbCanvas: HTMLCanvasElement | null = null;
  /**
   * Move samples buffered for the next `core_stroke_batch`. These live in
   * preallocated lanes and are appended, not replaced: a single pointer event
   * carries many coalesced points, and keeping only the newest turned fast
   * strokes into chords.
   */
  private moveCoords = new Float32Array(MOVE_CAPACITY * 7);
  private movePhases = new Uint8Array(MOVE_CAPACITY);
  private moveColors = new Uint8Array(MOVE_CAPACITY * 4);
  private moveTools = new Uint8Array(MOVE_CAPACITY);
  private moveFlags = new Uint8Array(MOVE_CAPACITY);
  private moveCount = 0;
  /** Last queued sample, so a duplicate point costs no wasm work. */
  private lastQueued: { x: number; y: number; time: number } | null = null;
  /** Preset id last accepted by `core_set_brush`, so a repeat selection is free. */
  private appliedPreset = "";

  /**
   * Binds the host canvas to a new Rust document and paints the blank paper.
   */
  constructor(options: WebBrushEngineOptions) {
    this.canvas = options.canvas;
    // Prefer GPU-friendly default alpha. willReadFrequently was dropped because
    // it forces a CPU surface and stalls mobile; alpha:false broke some tablet
    // Safari putImageData presentations, so leave alpha at the browser default.
    const ctx = options.canvas.getContext("2d");
    if (!ctx) throw new Error("core engine requires a 2d canvas context");
    this.ctx = ctx;
    this.width = options.width || 1920;
    this.height = options.height || 1080;
    const [red, green, blue] = parseHex(options.background || "#ffffff");
    this.canvas.width = this.width;
    this.canvas.height = this.height;
    if (!core_open(this.width, this.height, red, green, blue)) {
      throw new Error("无法打开 Rust 画布");
    }
    this.present();
  }

  /** Round brush, eraser, fill, shapes, eyedropper, groups, masks, and blend. Gradient stays off. */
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
  }

  /** Stores brush color, size, tool, and preset for the next dab. */
  setParams(params: Partial<BrushParams>): void {
    const resolved = enginePresetId(params.presetId);
    this.params = {
      ...this.params,
      ...params,
      ...(params.presetId ? { presetId: resolved ?? params.presetId } : {}),
    };
    if (resolved && resolved !== this.appliedPreset && core_set_brush(resolved)) {
      this.appliedPreset = resolved;
    }
  }

  /** Current brush settings. */
  getParams(): BrushParams {
    return { ...this.params };
  }

  /** Starts a stroke or a one-shot tool. */
  beginStroke(sample: PointerSample): void {
    this.usingBrush = this.params.tool === "brush" || this.params.tool === "eraser";
    this.lastMs = sample.time ?? performance.now();
    this.brushFrom = null;
    this.beginRecord(sample);
    this.painting = this.send(0, sample);
    if (this.painting && this.usingBrush) {
      this.brushFrom = {
        x: sample.x * this.width,
        y: sample.y * this.height,
        pressure: brushPressure(sample),
        tiltX: tiltUnit(sample.tiltX),
        tiltY: tiltUnit(sample.tiltY),
        time: this.lastMs,
      };
    }
    if (this.params.tool === "eyedropper") {
      const hex = core_picked();
      if (hex) this.params = { ...this.params, color: hex };
      this.painting = false;
      return;
    }
    if (this.params.tool === "fill" || this.params.tool === "selectWand") {
      this.painting = false;
    }
    this.schedulePresent();
  }

  /**
   * Extends the open stroke. Brush samples go through the Rust core; the next
   * frame uploads only the dirtied rectangle onto the canvas.
   */
  addSample(sample: PointerSample): void {
    if (!this.painting) return;
    this.capture(sample);
    if (this.usingBrush) this.queueBrushMove(sample);
    else {
      this.flushBrushMoves();
      this.send(1, sample);
    }
    this.schedulePresent();
  }

  /**
   * Commits the stroke so undo can remove it, and keeps one history line.
   */
  endStroke(sample?: PointerSample): void {
    const last = sample ?? { x: 0, y: 0 };
    if (this.painting) {
      if (this.usingBrush) {
        this.queueBrushMove(last);
        this.flushBrushMoves();
        this.sendCore(
          2,
          last.x,
          last.y,
          brushPressure(last),
          tiltUnit(last.tiltX),
          tiltUnit(last.tiltY),
          0.0001,
        );
        this.flushPresent();
      } else {
        this.flushBrushMoves();
        this.send(2, last);
        this.flushPresent();
      }
      this.painting = false;
    }
    this.finishRecord(last);
    this.brushFrom = null;
  }

  /** Drops the open stroke without an undo step or a history line. */
  cancelStroke(): void {
    this.brushFrom = null;
    this.moveCount = 0;
    this.lastQueued = null;
    this.openSamples = null;
    this.pendingRects = [];
    this.cancelPresent();
    if (!this.painting) return;
    this.send(3, { x: 0, y: 0 });
    this.painting = false;
    this.present();
  }

  /** Returns the stroke finished by the last pen-up, then clears it. */
  takeStrokeRecord(): RecordedStroke | null {
    const stroke = this.finishedStroke;
    this.finishedStroke = null;
    return stroke;
  }

  /** Returns layer edits since the last take, oldest first. */
  takeLayerRecords(): object[] {
    const records = this.layerRecords;
    this.layerRecords = [];
    return records;
  }

  /**
   * Small preview of one paint layer for the layer strip.
   * Nearest-neighbor sample of `core_layer_rgba`; callers must stay off the stroke path.
   */
  layerThumbnail(id: string, maxSize = 96): string | null {
    const rgba = core_layer_rgba(id);
    const expected = this.width * this.height * 4;
    if (rgba.length !== expected || this.width === 0 || this.height === 0) return null;
    const scale = Math.min(1, maxSize / Math.max(this.width, this.height));
    const tw = Math.max(1, Math.round(this.width * scale));
    const th = Math.max(1, Math.round(this.height * scale));
    const out = new Uint8ClampedArray(tw * th * 4);
    for (let y = 0; y < th; y += 1) {
      const sy = Math.min(this.height - 1, Math.floor((y * this.height) / th));
      for (let x = 0; x < tw; x += 1) {
        const sx = Math.min(this.width - 1, Math.floor((x * this.width) / tw));
        const src = (sy * this.width + sx) * 4;
        const dst = (y * tw + x) * 4;
        out[dst] = rgba[src]!;
        out[dst + 1] = rgba[src + 1]!;
        out[dst + 2] = rgba[src + 2]!;
        out[dst + 3] = rgba[src + 3]!;
      }
    }
    if (!this.thumbCanvas) this.thumbCanvas = document.createElement("canvas");
    this.thumbCanvas.width = tw;
    this.thumbCanvas.height = th;
    const ctx = this.thumbCanvas.getContext("2d");
    if (!ctx) return null;
    ctx.putImageData(new ImageData(out, tw, th), 0, 0);
    return this.thumbCanvas.toDataURL("image/png");
  }

  /** Bottom-to-top layer rows for the still panel. */
  listLayers(): LayerInfo[] {
    return this.rows().map((layer) => ({
      id: layer.id,
      name: layer.name,
      visible: layer.visible,
      locked: layer.locked,
      opacity: layer.opacity,
      kind: layer.kind === "group" ? "group" : "paint",
      parentId: layer.parentId || "",
      blend: isLayerBlendMode(layer.blend) ? layer.blend : "source-over",
      maskEnabled: Boolean(layer.maskEnabled),
    }));
  }

  /** Id of the layer that receives dabs. */
  activeLayerId(): string {
    return this.stack().active;
  }

  /** Selects the paint target. */
  setActiveLayer(id: string): void {
    this.command({ op: "active", id });
  }

  /** Adds a layer on top and returns its id. */
  addLayer(name?: string): string {
    const answer = this.command({ op: "add", name: name ?? "" });
    this.present();
    const rows = answer.layers ?? [];
    return rows[rows.length - 1]?.id ?? "";
  }

  /** Shows or hides a layer and refreshes the frame. */
  setLayerVisible(id: string, visible: boolean): void {
    this.command({ op: "visible", id, value: visible });
    this.present();
  }

  /** Removes a layer. The last layer stays. */
  deleteLayer(id: string): boolean {
    const ok = this.command({ op: "delete", id }).ok;
    this.present();
    return ok;
  }

  /** Renames a layer. Blank names are ignored by the core. */
  renameLayer(id: string, name: string): void {
    this.command({ op: "rename", id, name });
  }

  /** Sets layer opacity in 0..1. */
  setLayerOpacity(id: string, opacity: number): void {
    this.command({ op: "opacity", id, value: opacity });
    this.present();
  }

  /** Locks a layer against new dabs. */
  setLayerLocked(id: string, locked: boolean): void {
    this.command({ op: "lock", id, value: locked });
  }

  /** Moves a layer one step. Positive delta goes toward the top. */
  moveLayer(id: string, delta: 1 | -1): boolean {
    const ok = this.command({ op: "move", id, delta }).ok;
    this.present();
    return ok;
  }

  /** Merges a layer into the paint layer directly below it. */
  mergeLayerDown(id: string): boolean {
    const ok = this.command({ op: "mergeDown", id }).ok;
    this.present();
    return ok;
  }

  /** Adds an empty group and returns its id. */
  createGroup(name?: string): string | null {
    const answer = this.command({ op: "group", name: name ?? "" });
    this.present();
    return answer.ok ? answer.active : null;
  }

  /** Moves a layer under a group. An empty parent id returns it to the root. */
  setLayerParent(id: string, parentId: string): boolean {
    const ok = this.command({ op: "parent", id, parentId }).ok;
    this.present();
    return ok;
  }

  /** Places one layer among a parent's children. Index 0 is the bottom. */
  insertLayer(id: string, parentId: string, index: number): boolean {
    const ok = this.command({ op: "insert", id, parentId, index }).ok;
    this.present();
    return ok;
  }

  /** Moves several layers as one block. */
  moveLayers(ids: string[], parentId: string, index: number): boolean {
    const ok = this.command({ op: "moveLayers", ids, parentId, index }).ok;
    this.present();
    return ok;
  }

  /** Sets the blend used when this layer is composited in Rust. */
  setLayerBlend(id: string, blend: LayerBlendMode): void {
    this.command({ op: "blend", id, blend });
    this.present();
  }

  /** Attaches or removes a paintable mask. */
  setLayerMaskEnabled(id: string, enabled: boolean): void {
    this.command({ op: "mask", id, value: enabled });
    if (!enabled && this.maskEditing) this.setMaskEditing(false);
    this.present();
  }

  /** Routes later dabs into the active layer's mask. */
  setMaskEditing(enabled: boolean): void {
    this.maskEditing = enabled;
    this.command({ op: "maskEditing", value: enabled });
  }

  /** Whether dabs currently target a mask. */
  isMaskEditing(): boolean {
    return this.maskEditing;
  }

  /** Clears a layer's pixels and keeps the row. */
  clearLayer(id: string): boolean {
    const ok = this.command({ op: "clear", id }).ok;
    this.present();
    return ok;
  }

  /** When false, undo/redo skip the canvas upload so a burst can present once. */
  private presentHistory = true;

  /** Restores the previous stroke or layer edit and redraws. */
  undo(): boolean {
    const ok = core_undo();
    if (ok && this.presentHistory) this.present();
    return ok;
  }

  /** Name of the edit the next undo would reverse. */
  peekUndoLabel(): string | null {
    const label = core_undo_label();
    return label || null;
  }

  /** Replays the last undone step and redraws. */
  redo(): boolean {
    const ok = core_redo();
    if (ok && this.presentHistory) this.present();
    return ok;
  }

  /**
   * Applies a net undo/redo count with a single canvas present.
   * Negative `delta` undoes; positive redoes. Returns how many steps moved.
   */
  runHistory(delta: number): number {
    if (!delta) return 0;
    this.presentHistory = false;
    let moved = 0;
    try {
      if (delta < 0) {
        while (moved > delta && this.undo()) moved -= 1;
      } else {
        while (moved < delta && this.redo()) moved += 1;
      }
    } finally {
      this.presentHistory = true;
    }
    if (moved !== 0) this.present();
    return moved;
  }

  /** True when a document selection mask is active. */
  hasSelection(): boolean {
    return selectionInfo().active;
  }

  /** Axis-aligned selection bounds in document pixels. */
  selectionBounds(): { x: number; y: number; width: number; height: number } | null {
    const info = selectionInfo();
    if (!info.active || info.x == null || info.y == null || info.width == null || info.height == null) {
      return null;
    }
    return { x: info.x, y: info.y, width: info.width, height: info.height };
  }

  /** A8 selection mask copy, or null when none. */
  selectionMask(): Uint8Array | null {
    const mask = core_selection_mask();
    if (!mask.length || mask.length !== this.width * this.height) return null;
    return new Uint8Array(mask);
  }

  /** Inverts the document selection. */
  invertSelection(): boolean {
    return core_selection_invert();
  }

  /** Clears the document selection. */
  clearSelection(): boolean {
    return core_selection_clear();
  }

  /**
   * Keeps the bitmap at document resolution and writes the CSS box from Rust.
   * The viewport then scales that box; this method does not resample pixels.
   */
  resizeToStage(stage: HTMLElement): void {
    if (this.canvas.width !== this.width) this.canvas.width = this.width;
    if (this.canvas.height !== this.height) this.canvas.height = this.height;
    const parsed = JSON.parse(view_command("{}", JSON.stringify({
      op: "layout",
      stageW: stage.clientWidth,
      stageH: stage.clientHeight,
      docW: this.width,
      docH: this.height,
    }))) as { ok?: boolean; layoutW?: number; layoutH?: number };
    if (parsed.ok && parsed.layoutW && parsed.layoutH) {
      this.canvas.style.width = `${parsed.layoutW}px`;
      this.canvas.style.height = `${parsed.layoutH}px`;
    }
    this.present();
  }

  /** Writes the open layer stack as a PSD. Empty output is a failed encode. */
  exportPsd(): Promise<Uint8Array> {
    const bytes = core_export_psd();
    if (!bytes.length) return Promise.reject(new Error("导出 PSD 失败"));
    return Promise.resolve(bytes);
  }

  /** Exports the composited frame as a PNG blob. */
  exportComposite(): Promise<Blob> {
    this.present();
    return new Promise((resolve, reject) => {
      this.canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("toBlob failed"))), "image/png");
    });
  }

  /** Opens a flattened image as the single layer. Strokes are not restored. */
  async importComposite(blob: Blob): Promise<void> {
    const bitmap = await createImageBitmap(blob);
    const scratch = document.createElement("canvas");
    scratch.width = this.width;
    scratch.height = this.height;
    const ctx = scratch.getContext("2d");
    if (!ctx) {
      bitmap.close();
      throw new Error("2d context unavailable");
    }
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, this.width, this.height);
    ctx.drawImage(bitmap, 0, 0, this.width, this.height);
    bitmap.close();
    const pixels = ctx.getImageData(0, 0, this.width, this.height).data;
    core_load_rgba(new Uint8Array(pixels));
    this.present();
  }

  /**
   * Serializes layers and capped undo/redo for package / draft saves.
   * History rides in `strokes` as `core-history-v1` so board-host needs no fork.
   */
  async exportSnapshot(opts?: { previews?: boolean }): Promise<DocumentSnapshot> {
    this.flushPresent();
    // Yield so a pending S/O drag or pointer frame can run before the sync export.
    await yieldToUi();
    const withPreviews = opts?.previews !== false;
    const rows = this.rows();
    const layers: LayerSnapshot[] = rows.map((layer, order) => {
      const kind = layer.kind === "group" ? "group" : "paint";
      const entry: LayerSnapshot = {
        id: layer.id,
        name: layer.name,
        kind,
        parentId: layer.parentId || "",
        visible: layer.visible,
        locked: layer.locked,
        opacity: layer.opacity,
        order,
        blend: isLayerBlendMode(layer.blend) ? layer.blend : "source-over",
        maskEnabled: Boolean(layer.maskEnabled),
      };
      if (kind === "paint" && withPreviews) {
        const png = this.layerPngDataUrl(layer.id);
        if (png) entry.png = png;
      }
      return entry;
    });
    await yieldToUi();
    // Autosave (`previews: false`) skips the undo stack. A manual snapshot keeps it.
    const bytes = withPreviews ? core_document_export() : core_document_export_draft();
    await yieldToUi();
    const strokes: unknown[] = [{ kind: "core-history-v1", data: bytesToBase64(bytes) } satisfies CoreHistoryStroke];
    return {
      version: 1,
      width: this.width,
      height: this.height,
      background: core_paper_hex() || "#ffffff",
      activeLayerId: this.activeLayerId(),
      layers,
      strokes,
      params: { ...this.params },
    };
  }

  /**
   * Restores a prior exportSnapshot. Prefers the `core-history-v1` blob so undo
   * returns; without it, flattens layer PNG previews into one layer (no history).
   */
  async importSnapshot(snap: DocumentSnapshot): Promise<void> {
    this.cancelStroke();
    const history = (snap.strokes || []).find(isCoreHistoryStroke);
    if (history) {
      if (!core_document_import(base64ToBytes(history.data))) {
        throw new Error("无法恢复文档快照");
      }
      this.present();
      return;
    }
    const fallback = await flattenLayerPngs(snap, this.width, this.height);
    if (fallback) {
      core_load_rgba(fallback);
      this.present();
      return;
    }
    throw new Error("快照缺少可恢复的图层数据");
  }

  /** Encodes one paint layer as a PNG data URL for gallery / package previews. */
  private layerPngDataUrl(id: string): string | null {
    const rgba = core_layer_rgba(id);
    const expected = this.width * this.height * 4;
    if (rgba.length !== expected) return null;
    const scratch = document.createElement("canvas");
    scratch.width = this.width;
    scratch.height = this.height;
    const ctx = scratch.getContext("2d");
    if (!ctx) return null;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), this.width, this.height), 0, 0);
    return scratch.toDataURL("image/png");
  }

  /** Drops a queued frame upload. The next open replaces the wasm document. */
  destroy(): void {
    this.painting = false;
    this.brushFrom = null;
    this.pendingRects = [];
    this.cancelPresent();
  }

  /** Starts a history line for tools that change the picture. */
  private beginRecord(sample: PointerSample): void {
    if (
      this.params.tool === "eyedropper" ||
      this.params.tool === "selectRect" ||
      this.params.tool === "selectLasso" ||
      this.params.tool === "selectWand"
    ) {
      this.openSamples = null;
      return;
    }
    this.openSamples = [];
    this.strokeSeed = Math.floor(Math.random() * 0x100000000);
    this.strokeLayerId = this.activeLayerId();
    this.capture(sample);
  }

  /** Adds one document-pixel sample to the open line. */
  private capture(sample: PointerSample): void {
    if (!this.openSamples) return;
    const pressure = this.usingBrush ? brushPressure(sample) : pressureOf(sample);
    this.openSamples.push({
      x: sample.x * this.width,
      y: sample.y * this.height,
      pressure,
    });
  }

  /** Closes the open line so the shell can append it. */
  private finishRecord(sample: PointerSample): void {
    if (!this.openSamples) return;
    this.capture(sample);
    this.finishedStroke = {
      tool: this.params.tool,
      color: this.params.color,
      size: this.params.size,
      presetId: this.params.presetId,
      seed: this.strokeSeed,
      layerId: this.strokeLayerId,
      samples: this.openSamples,
    };
    this.openSamples = null;
  }

  /**
   * Feeds one brush/eraser sample into the Rust core. Dab spacing along the
   * segment lives in hokusai; tile flush waits for `publish` / pen-up.
   */
  private feedBrush(phase: number, sample: PointerSample): void {
    this.flushBrushMoves();
    const now = sample.time ?? performance.now();
    const pressure = brushPressure(sample);
    const tiltX = tiltUnit(sample.tiltX);
    const tiltY = tiltUnit(sample.tiltY);
    const from = this.brushFrom;
    const totalDt = phase === 0 ? 5.001 : Math.max(0, (now - (from?.time ?? this.lastMs)) / 1000);
    this.sendCore(phase, sample.x, sample.y, pressure, tiltX, tiltY, totalDt);
    this.lastMs = now;
    this.brushFrom =
      phase === 2
        ? null
        : {
            x: sample.x * this.width,
            y: sample.y * this.height,
            pressure,
            tiltX,
            tiltY,
            time: now,
          };
  }

  /**
   * Appends one move sample to the batch lanes.
   *
   * Samples are appended, never replaced: `getCoalescedEvents` hands us every
   * point the browser captured between frames, and dropping all but the last
   * made a fast stroke a straight chord between frames.
   */
  private queueBrushMove(sample: PointerSample): void {
    const now = sample.time ?? performance.now();
    const from = this.brushFrom?.time ?? this.lastMs;
    if (this.lastQueued && this.lastQueued.x === sample.x && this.lastQueued.y === sample.y) {
      return;
    }
    if (this.moveCount >= MOVE_CAPACITY) this.flushBrushMoves();
    const i = this.moveCount;
    const o = i * 7;
    this.moveCoords[o] = sample.x;
    this.moveCoords[o + 1] = sample.y;
    this.moveCoords[o + 2] = brushPressure(sample);
    this.moveCoords[o + 3] = this.params.size;
    this.moveCoords[o + 4] = Math.max(0, (now - from) / 1000) || 0.0001;
    this.moveCoords[o + 5] = tiltUnit(sample.tiltX);
    this.moveCoords[o + 6] = tiltUnit(sample.tiltY);
    this.movePhases[i] = 1;
    const [red, green, blue, alpha] = this.rgba();
    this.moveColors[i * 4] = red;
    this.moveColors[i * 4 + 1] = green;
    this.moveColors[i * 4 + 2] = blue;
    this.moveColors[i * 4 + 3] = alpha;
    this.moveTools[i] = toolCode(this.params.tool);
    const erase = this.params.tool === "eraser";
    this.moveFlags[i] = (erase ? 1 : 0) | (this.params.filled ? 2 : 0);
    this.moveCount = i + 1;
    this.lastQueued = { x: sample.x, y: sample.y, time: now };
    this.lastMs = now;
    this.brushFrom = {
      x: sample.x * this.width,
      y: sample.y * this.height,
      pressure: brushPressure(sample),
      tiltX: tiltUnit(sample.tiltX),
      tiltY: tiltUnit(sample.tiltY),
      time: now,
    };
  }

  /** Sends buffered moves as one `core_stroke_batch` before present or pen-up. */
  private flushBrushMoves(): void {
    const count = this.moveCount;
    if (count === 0) return;
    this.moveCount = 0;
    this.lastQueued = null;
    // Subarrays cost a view, not a copy, so a batch never allocates per frame.
    core_stroke_batch(
      this.movePhases.subarray(0, count),
      this.moveCoords.subarray(0, count * 7),
      this.moveColors.subarray(0, count * 4),
      this.moveTools.subarray(0, count),
      this.moveFlags.subarray(0, count),
    );
  }

  /** Uploads the queued rectangle on the next frame, once. */
  private schedulePresent(): void {
    if (this.presentFrame != null) return;
    this.presentFrame = requestAnimationFrame(() => {
      this.presentFrame = null;
      this.publish();
    });
  }

  /** Uploads the queued rectangle now. Pen-up needs the canvas current before history. */
  private flushPresent(): void {
    this.cancelPresent();
    this.publish();
  }

  /** Drops a queued upload without writing it. Used when a stroke is cancelled. */
  private cancelPresent(): void {
    if (this.presentFrame == null) return;
    cancelAnimationFrame(this.presentFrame);
    this.presentFrame = null;
  }

  /**
   * Flushes deferred brush tiles once per frame, then presents every rectangle
   * the core reported. Fill and gradient commit a document-sized rect, so they
   * still repaint fully — but because the core said so, not because the shell
   * guesses from a dirty area.
   */
  private publish(): void {
    this.flushBrushMoves();
    this.collectDirty();
    const rects = this.pendingRects;
    this.pendingRects = [];
    for (const rect of rects) this.presentRect(rect);
  }

  /** Sends one sample with default pressure/tilt/dtime for shapes and one-shots. */
  private send(phase: number, sample: PointerSample): boolean {
    const now = sample.time ?? performance.now();
    const dtime = phase === 0 ? 5.001 : Math.max(0, (now - this.lastMs) / 1000);
    this.lastMs = now;
    return this.sendCore(
      phase,
      sample.x,
      sample.y,
      this.usingBrush ? brushPressure(sample) : pressureOf(sample),
      tiltUnit(sample.tiltX),
      tiltUnit(sample.tiltY),
      dtime,
    );
  }

  /** Forwards one sample to wasm and unions any brush dirty rectangle. */
  private sendCore(
    phase: number,
    x: number,
    y: number,
    pressure: number,
    xtilt: number,
    ytilt: number,
    dtime: number,
  ): boolean {
    const erase = this.params.tool === "eraser";
    return core_stroke(
      phase,
      x,
      y,
      pressure,
      this.params.size,
      ...this.rgba(),
      ...this.rgba2(),
      erase,
      toolCode(this.params.tool),
      this.params.filled,
      dtime,
      xtilt,
      ytilt,
    );
  }

  /**
   * Pulls every rectangle the core dirtied since the last present.
   * `core_dirty_rects` flushes deferred tiles first, so this is also the point
   * where a frame's dabs reach the layer.
   */
  private collectDirty(): void {
    const flat = core_dirty_rects();
    for (let i = 0; i + 3 < flat.length; i += 4) {
      const clamped = clampDirty(
        { x: flat[i]!, y: flat[i + 1]!, width: flat[i + 2]!, height: flat[i + 3]! },
        this.width,
        this.height,
      );
      if (clamped) this.pendingRects.push(clamped);
    }
  }

  /** Current brush color as straight RGBA; `opacity` scales the alpha lane. */
  private rgba(): [number, number, number, number] {
    const [red, green, blue] = parseHex(this.params.color);
    return [red, green, blue, this.alphaByte()];
  }

  /** Secondary color (gradient end) as straight RGBA; shares the stroke alpha. */
  private rgba2(): [number, number, number, number] {
    const [red, green, blue] = parseHex(this.params.color2);
    return [red, green, blue, this.alphaByte()];
  }

  /** Stroke alpha as an 8-bit lane, clamped so a 0 opacity still paints nothing. */
  private alphaByte(): number {
    const raw = this.params.opacity;
    if (raw == null) return 255;
    return Math.max(0, Math.min(255, Math.round(raw * 255)));
  }

  /** Copies the whole Rust frame onto the host canvas. */
  private present(): void {
    // Commit any deferred brush tiles before compositing the full frame.
    this.collectDirty();
    this.pendingRects = [];
    const frame = core_frame();
    const need = this.width * this.height * 4;
    if (frame.length !== need) return;
    if (!this.frameImage || this.frameImage.width !== this.width || this.frameImage.height !== this.height) {
      this.frameImage = new ImageData(this.width, this.height);
      this.frameScratch = this.frameImage.data;
    }
    this.frameScratch!.set(frame);
    this.ctx.putImageData(this.frameImage, 0, 0);
  }

  /**
   * Copies one composited rectangle onto the host canvas.
   *
   * No size threshold and no fallback: the core already merged its dirty tiles
   * into bands, so a thick stroke costs its bands and a full-canvas rect (paper
   * swap, gradient commit) is a legitimate whole-frame present.
   */
  private presentRect(rect: DirtyRect): void {
    const area = rect.width * rect.height;
    if (area <= 0) return;
    const frame = core_frame_rect(rect.x, rect.y, rect.width, rect.height);
    if (frame.length !== area * 4) return;
    this.ensureRectPool(rect.width, rect.height);
    const stride = this.rectCapW * 4;
    const rowBytes = rect.width * 4;
    const scratch = this.rectScratch!;
    for (let y = 0; y < rect.height; y += 1) {
      scratch.set(frame.subarray(y * rowBytes, (y + 1) * rowBytes), y * stride);
    }
    this.ctx.putImageData(this.rectImage!, rect.x, rect.y, 0, 0, rect.width, rect.height);
  }

  /**
   * Grows the dirty-rect upload buffer up to the canvas size.
   * Smaller rects reuse it; the buffer is not shrunk.
   */
  private ensureRectPool(width: number, height: number): void {
    const capW = Math.min(this.width, Math.max(this.rectCapW, width));
    const capH = Math.min(this.height, Math.max(this.rectCapH, height));
    if (this.rectImage && this.rectCapW === capW && this.rectCapH === capH) return;
    this.rectImage = new ImageData(capW, capH);
    this.rectScratch = this.rectImage.data;
    this.rectCapW = capW;
    this.rectCapH = capH;
  }

  /** Asks the core to change the layer stack and remembers structural edits. */
  private command(body: { op: string; [key: string]: unknown }): { ok: boolean; active: string; layers: LayerRow[] } {
    const answer = this.stack(body);
    if (answer.ok && recordedLayerOp(body.op)) {
      const { op, ...rest } = body;
      this.layerRecords.push({ action: op, ...rest });
    }
    return answer;
  }

  /** Latest layer rows, bottom to top, plus the active id. */
  private rows(): LayerRow[] {
    return this.stack().layers;
  }

  /** Reads the layer stack. `body` defaults to a list query. */
  private stack(body: object = { op: "list" }): { ok: boolean; active: string; layers: LayerRow[] } {
    const parsed = JSON.parse(core_layer(JSON.stringify(body))) as {
      ok?: boolean;
      active?: string;
      layers?: LayerRow[];
    };
    return { ok: Boolean(parsed.ok), active: parsed.active ?? "", layers: parsed.layers ?? [] };
  }
}

/** Layer commands that belong in the operation log. Selection and mask-edit mode do not. */
function recordedLayerOp(op: string): boolean {
  return op !== "list" && op !== "active" && op !== "maskEditing";
}

/** Integer tool code shared with `hcp_core_stroke`. */
function toolCode(tool: BrushTool): number {
  switch (tool) {
    case "fill":
      return 2;
    case "line":
      return 3;
    case "rect":
      return 4;
    case "ellipse":
      return 5;
    case "eyedropper":
      return 6;
    case "selectRect":
      return 7;
    case "selectLasso":
      return 8;
    case "selectWand":
      return 9;
    case "gradient":
      return 10;
    default:
      return 0;
  }
}

/** Parses `core_selection_info` JSON into a typed row. */
function selectionInfo(): {
  active: boolean;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
} {
  try {
    return JSON.parse(core_selection_info()) as {
      active: boolean;
      x?: number;
      y?: number;
      width?: number;
      height?: number;
    };
  } catch {
    return { active: false };
  }
}

/** Lets the browser paint / handle input before the next sync wasm chunk. */
function yieldToUi(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/** True for document-selection tools that do not write layer pixels. */
function isSelectTool(tool: BrushTool): boolean {
  return tool === "selectRect" || tool === "selectLasso" || tool === "selectWand";
}

/** Unions two document rectangles. An empty side is dropped. */
function unionDirty(current: DirtyRect | null, next: DirtyRect): DirtyRect {
  if (!current) return next;
  const x0 = Math.min(current.x, next.x);
  const y0 = Math.min(current.y, next.y);
  const x1 = Math.max(current.x + current.width, next.x + next.width);
  const y1 = Math.max(current.y + current.height, next.y + next.height);
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** Clips a brush rectangle to the document. Returns null when nothing remains. */
function clampDirty(rect: DirtyRect, width: number, height: number): DirtyRect | null {
  const x0 = Math.max(0, rect.x);
  const y0 = Math.max(0, rect.y);
  const x1 = Math.min(width, rect.x + rect.width);
  const y1 = Math.min(height, rect.y + rect.height);
  if (x1 <= x0 || y1 <= y0) return null;
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** Missing pressure is a constant half press. Speed is not turned into pressure. */
function brushPressure(sample: PointerSample): number {
  return clampMappedPressure(sample.pressure ?? 0, 0.5);
}

/** Pointer Events tilt is degrees. libmypaint wants -1..1. */
function tiltUnit(degrees: number | undefined): number {
  if (degrees == null || !Number.isFinite(degrees)) return 0;
  return Math.max(-1, Math.min(1, degrees / 90));
}

/** Pressure defaults to a full press when a shape tool omits it. */
function pressureOf(sample: PointerSample | undefined): number {
  const pressure = sample?.pressure;
  return pressure != null && pressure > 0 ? pressure : 1;
}

/** Parses a #rgb or #rrggbb color. Unknown text becomes black. */
function parseHex(hex: string): [number, number, number] {
  const text = hex.trim().replace("#", "");
  const full = text.length === 3 ? text.split("").map((ch) => ch + ch).join("") : text;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return [0, 0, 0];
  return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)];
}

/** Narrows snapshot stroke entries that hold the core undo blob. */
function isCoreHistoryStroke(value: unknown): value is CoreHistoryStroke {
  if (!value || typeof value !== "object") return false;
  const row = value as { kind?: unknown; data?: unknown };
  return row.kind === "core-history-v1" && typeof row.data === "string";
}

/** Encodes wasm bytes for JSON-safe storage inside DocumentSnapshot.strokes. */
function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    const slice = bytes.subarray(offset, offset + chunk);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/** Decodes a `core-history-v1` payload back into wasm import bytes. */
function base64ToBytes(data: string): Uint8Array {
  const binary = atob(data);
  const out = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) {
    out[index] = binary.charCodeAt(index);
  }
  return out;
}

/**
 * Draws visible paint-layer PNG previews bottom-to-top onto one RGBA buffer.
 * Used only when a snapshot lacks `core-history-v1` (no undo restore).
 */
async function flattenLayerPngs(
  snap: DocumentSnapshot,
  width: number,
  height: number,
): Promise<Uint8Array | null> {
  const layers = (snap.layers || []).filter((layer) => layer.kind !== "group" && layer.png);
  if (!layers.length) return null;
  const scratch = document.createElement("canvas");
  scratch.width = width;
  scratch.height = height;
  const ctx = scratch.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = snap.background || "#ffffff";
  ctx.fillRect(0, 0, width, height);
  const ordered = [...layers].sort((a, b) => a.order - b.order);
  for (const layer of ordered) {
    if (layer.visible === false || !layer.png) continue;
    const bitmap = await createImageBitmap(await (await fetch(layer.png)).blob());
    ctx.globalAlpha = Number.isFinite(layer.opacity) ? Math.min(1, Math.max(0, layer.opacity)) : 1;
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
  }
  ctx.globalAlpha = 1;
  return new Uint8Array(ctx.getImageData(0, 0, width, height).data.buffer);
}
