/**
 * Web shell for the Rust still-image core.
 * Pointer samples go to wasm; the canvas only receives the composited RGBA frame.
 */

import type {
  BrushCapabilities,
  BrushDynamics,
  BrushParams,
  BrushTool,
  LayerBlendMode,
  LayerInfo,
  PointerSample,
  WebBrushEngine,
  WebBrushEngineOptions,
} from "@hcp/brush-api";
import { DEFAULT_BRUSH_PARAMS, isLayerBlendMode } from "@hcp/brush-api";
import { initGalleryCore } from "@hcp/gallery";
import { clampMappedPressure } from "../canvas/pressure-settings";
import {
  core_blit,
  core_frame,
  core_frame_rect,
  core_layer,
  core_load_rgba,
  core_open,
  core_open_layer,
  core_picked,
  core_redo,
  core_stroke,
  core_undo,
  core_undo_label,
  view_command,
} from "../../../../packages/gallery/src/wasm/hcp_wasm.js";
import type { MyPaintStroke } from "../brush/mypaint-module";

/** One document-pixel sample stored on a stroke line. */
type RecordedSample = { x: number; y: number; pressure: number };

/** Pixels a brush sample changed, in document space. */
type DirtyRect = { x: number; y: number; width: number; height: number };

/** Stroke handed to the history log when the pen lifts. */
export type RecordedStroke = {
  tool: BrushTool;
  color: string;
  size: number;
  dynamics: BrushDynamics;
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
 * libmypaint loads here, after the gallery has opened its files.
 */
export async function createCoreBrushEngine(options: WebBrushEngineOptions): Promise<WebBrushEngine> {
  await initGalleryCore();
  const { loadMyPaint } = await import("../brush/mypaint-module");
  const mypaint = await loadMyPaint();
  return new CoreBrushEngine(options, mypaint);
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
  private readonly mypaint: MyPaintStroke;
  private layerPtr = 0;
  /** Layer pixels at stroke start, used to fade the stroke by its opacity. */
  private strokeBase: Uint8Array | null = null;
  /** Previous eraser sample, so a fast stroke stays a continuous trail. */
  private eraserFrom: { x: number; y: number } | null = null;
  /** Previous paint sample in document pixels, for gap fill on sparse devices. */
  private brushFrom: { x: number; y: number; pressure: number; tiltX: number; tiltY: number } | null = null;
  private lastMs = 0;
  private usingBrush = false;
  private openSamples: RecordedSample[] | null = null;
  private strokeSeed = 0;
  private strokeLayerId = "";
  private finishedStroke: RecordedStroke | null = null;
  private layerRecords: object[] = [];
  /** One upload per frame. Pointer events only queue the rectangle they dirtied. */
  private presentFrame: number | null = null;
  private strokeDirty: DirtyRect | null = null;
  private needsFullPresent = false;

  /**
   * Binds the host canvas to a new Rust document and paints the blank paper.
   */
  constructor(options: WebBrushEngineOptions, mypaint: MyPaintStroke) {
    this.canvas = options.canvas;
    const ctx = options.canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("core engine requires a 2d canvas context");
    this.ctx = ctx;
    this.mypaint = mypaint;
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

  /** Stores brush color, size, and tool for the next dab. */
  setParams(params: Partial<BrushParams>): void {
    this.params = { ...this.params, ...params };
  }

  /** Current brush settings. */
  getParams(): BrushParams {
    return { ...this.params };
  }

  /** Starts a stroke or a one-shot tool. Gradient is left for a later round. */
  beginStroke(sample: PointerSample): void {
    if (!this.paints()) return;
    this.usingBrush = this.params.tool === "brush" || this.params.tool === "eraser";
    this.lastMs = performance.now();
    this.beginRecord(sample);
    this.painting = this.send(0, sample);
    if (this.painting && this.usingBrush) this.paintBrush(0, sample);
    if (this.params.tool === "eyedropper") {
      const hex = core_picked();
      if (hex) this.params = { ...this.params, color: hex };
      this.painting = false;
      return;
    }
    if (this.params.tool === "fill") {
      this.painting = false;
      this.needsFullPresent = true;
    } else if (this.painting && !this.usingBrush) {
      this.needsFullPresent = true;
    }
    if (this.needsFullPresent || this.strokeDirty) this.schedulePresent();
  }

  /**
   * Extends the open stroke. Brush pixels stay in the libmypaint buffer until
   * the next frame copies the dirty rectangle onto the canvas.
   */
  addSample(sample: PointerSample): void {
    if (!this.painting) return;
    this.capture(sample);
    if (this.usingBrush) this.paintBrush(1, sample);
    else {
      this.send(1, sample);
      this.needsFullPresent = true;
    }
    this.schedulePresent();
  }

  /**
   * Commits the stroke so undo can remove it, and keeps one history line.
   * Brush pixels are copied into the document before the commit reads them.
   */
  endStroke(sample?: PointerSample): void {
    const last = sample ?? { x: 0, y: 0 };
    if (this.painting) {
      if (this.usingBrush) {
        this.paintBrush(2, last);
        const erased = this.params.tool === "eraser" ? this.strokeDirty : null;
        this.flushPresent();
        this.send(2, last);
        // The core stroke still drops a paint dab on pen-up. Put the erase back.
        if (erased) {
          this.strokeDirty = erased;
          this.flushPresent();
        }
      } else {
        this.send(2, last);
        this.needsFullPresent = true;
        this.flushPresent();
      }
      this.painting = false;
    }
    this.finishRecord(last);
    this.strokeBase = null;
  }

  /** Drops the open stroke without an undo step or a history line. */
  cancelStroke(): void {
    this.eraserFrom = null;
    this.brushFrom = null;
    this.strokeBase = null;
    this.openSamples = null;
    this.strokeDirty = null;
    this.needsFullPresent = false;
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

  /** Restores the previous stroke or layer edit and redraws. */
  undo(): boolean {
    const ok = core_undo();
    if (ok) this.present();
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
    if (ok) this.present();
    return ok;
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

  /** Drops a queued frame upload. The next open replaces the wasm document. */
  destroy(): void {
    this.painting = false;
    this.brushFrom = null;
    this.eraserFrom = null;
    this.strokeDirty = null;
    this.needsFullPresent = false;
    this.cancelPresent();
  }

  /** Starts a history line for tools that change the picture. */
  private beginRecord(sample: PointerSample): void {
    if (this.params.tool === "eyedropper" || this.params.tool === "gradient") {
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
      dynamics: { ...(this.params.dynamics ?? {}) },
      seed: this.strokeSeed,
      layerId: this.strokeLayerId,
      samples: this.openSamples,
    };
    this.openSamples = null;
  }

  /** True when this engine paints the tool. Gradient is deferred. */
  private paints(): boolean {
    return this.params.tool !== "gradient";
  }

  /**
   * Paints one sample into the libmypaint layer and remembers its dirty rectangle.
   * The first sample uses a gap above libmypaint's 5s stroke break so the pen
   * teleports instead of drawing from the previous point. Later samples use the
   * pointer timestamp, not the time this function runs. A long jump between
   * samples is split so dab spacing stays even when the browser drops points.
   * Missing pressure is 0.5. The picker color is the brush HSV for this sample.
   * The canvas upload waits until `flushPresent`.
   */
  private paintBrush(phase: number, sample: PointerSample): void {
    if (this.params.tool === "eraser") {
      this.paintEraser(phase, sample);
      return;
    }
    const bytes = this.width * this.height * 4;
    if (this.layerPtr === 0) this.layerPtr = this.mypaint.module._malloc(bytes);
    if (phase === 0) {
      const opened = core_open_layer();
      // Kept so a lower stroke opacity can fade the new dabs against the
      // pixels that were already on the layer, without compounding each frame.
      this.strokeBase = opened.slice();
      this.mypaint.module.HEAPU8.set(opened, this.layerPtr);
      this.brushFrom = null;
    }
    const now = sample.time ?? performance.now();
    // libmypaint (mypaint-brush.c) treats dtime > 5 as a new stroke and does not
    // draw the segment into this sample. Later samples keep the real gap.
    const dtime = phase === 0 ? 5.001 : Math.max(0, (now - this.lastMs) / 1000);
    this.lastMs = now;
    const x = sample.x * this.width;
    const y = sample.y * this.height;
    const pressure = brushPressure(sample);
    const tiltX = tiltUnit(sample.tiltX);
    const tiltY = tiltUnit(sample.tiltY);
    const [red, green, blue] = this.rgba();
    const from = this.brushFrom;
    const travel = from ? Math.hypot(x - from.x, y - from.y) : 0;
    // About half a brush radius keeps dabs dense when a device skips samples.
    const step = Math.max(1.5, this.params.size * 0.25);
    const splits = phase === 0 || !from ? 1 : Math.max(1, Math.ceil(travel / step));
    for (let index = 1; index <= splits; index++) {
      const t = index / splits;
      const px = from ? from.x + (x - from.x) * t : x;
      const py = from ? from.y + (y - from.y) * t : y;
      const pp = from ? from.pressure + (pressure - from.pressure) * t : pressure;
      const ptx = from ? from.tiltX + (tiltX - from.tiltX) * t : tiltX;
      const pty = from ? from.tiltY + (tiltY - from.tiltY) * t : tiltY;
      const slicePhase = phase === 0 ? 0 : phase === 2 && index === splits ? 2 : 1;
      const sliceTime = splits === 1 ? dtime : dtime / splits;
      const dirty = this.mypaint.stroke(
        this.layerPtr,
        this.width,
        this.height,
        slicePhase,
        px,
        py,
        pp,
        ptx,
        pty,
        red / 255,
        green / 255,
        blue / 255,
        sliceTime,
      );
      const clamped = clampDirty(dirty, this.width, this.height);
      if (clamped) this.strokeDirty = unionDirty(this.strokeDirty, clamped);
    }
    this.brushFrom = phase === 2 ? null : { x, y, pressure, tiltX, tiltY };
  }

  /**
   * Erases along the pointer with the brush diameter.
   * Hardness 1 clears every pixel inside the disk. A lower hardness keeps that
   * full clear in the core and fades it out to the rim.
   */
  private paintEraser(phase: number, sample: PointerSample): void {
    const bytes = this.width * this.height * 4;
    if (this.layerPtr === 0) this.layerPtr = this.mypaint.module._malloc(bytes);
    if (phase === 0) {
      const opened = core_open_layer();
      this.strokeBase = opened.slice();
      this.mypaint.module.HEAPU8.set(opened, this.layerPtr);
      this.eraserFrom = null;
    }
    const x = sample.x * this.width;
    const y = sample.y * this.height;
    const radius = Math.max(0.5, this.params.size / 2);
    const hardness = clampUnit(this.params.dynamics?.hardness ?? 1);
    const from = this.eraserFrom ?? { x, y };
    const travel = Math.hypot(x - from.x, y - from.y);
    const step = Math.max(1, radius * 0.35);
    const steps = Math.max(1, Math.ceil(travel / step));
    const start = phase === 0 ? 0 : 1;
    for (let index = start; index <= steps; index++) {
      const t = index / steps;
      this.stampEraser(from.x + (x - from.x) * t, from.y + (y - from.y) * t, radius, hardness);
    }
    this.eraserFrom = phase === 2 ? null : { x, y };
    const pad = Math.ceil(radius) + 1;
    const dirty = clampDirty(
      {
        x: Math.floor(Math.min(from.x, x) - pad),
        y: Math.floor(Math.min(from.y, y) - pad),
        width: Math.ceil(Math.abs(x - from.x) + pad * 2),
        height: Math.ceil(Math.abs(y - from.y) + pad * 2),
      },
      this.width,
      this.height,
    );
    if (dirty) this.strokeDirty = unionDirty(this.strokeDirty, dirty);
  }

  /**
   * Clears one eraser dab in the layer buffer.
   * Full erase zeroes the pixel. A partial erase only lowers straight alpha.
   */
  private stampEraser(cx: number, cy: number, radius: number, hardness: number): void {
    const src = this.mypaint.module.HEAPU8;
    const x0 = Math.max(0, Math.floor(cx - radius));
    const y0 = Math.max(0, Math.floor(cy - radius));
    const x1 = Math.min(this.width - 1, Math.ceil(cx + radius));
    const y1 = Math.min(this.height - 1, Math.ceil(cy + radius));
    const limit = radius * radius;
    const feather = Math.max(1 - hardness, 0.0001);
    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        const dx = px + 0.5 - cx;
        const dy = py + 0.5 - cy;
        const dist2 = dx * dx + dy * dy;
        if (dist2 > limit) continue;
        const reach = Math.sqrt(dist2) / radius;
        const erase = reach > hardness ? (1 - reach) / feather : 1;
        if (erase <= 0) continue;
        const index = this.layerPtr + (py * this.width + px) * 4 + 3;
        const alpha = src[index] ?? 0;
        if (erase >= 0.999 || alpha === 0) {
          src[index] = 0;
          src[index - 3] = 0;
          src[index - 2] = 0;
          src[index - 1] = 0;
          continue;
        }
        src[index] = Math.round(alpha * (1 - erase));
      }
    }
  }

  /** Uploads the queued rectangle on the next frame, once. */
  private schedulePresent(): void {
    if (this.presentFrame != null) return;
    this.presentFrame = requestAnimationFrame(() => {
      this.presentFrame = null;
      this.publish();
    });
  }

  /** Uploads the queued rectangle now. Pen-up needs the document pixels before commit. */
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
   * Copies the brush's dirty rectangle into the document and onto the canvas.
   * A shape or a fill replaces the whole frame instead.
   */
  private publish(): void {
    const dirty = this.strokeDirty;
    this.strokeDirty = null;
    if (dirty) this.blitDirty(dirty);
    if (this.needsFullPresent) {
      this.needsFullPresent = false;
      this.present();
      return;
    }
    if (dirty) this.presentRect(dirty);
  }

  /** Copies one rectangle from the libmypaint layer into the open document layer. */
  private blitDirty(rect: DirtyRect): void {
    const rgba = new Uint8Array(rect.width * rect.height * 4);
    const src = this.mypaint.module.HEAPU8;
    const fade = this.params.dynamics?.opacity;
    const base = this.strokeBase;
    const scale = fade != null && fade < 0.999 && base ? fade : 1;
    for (let row = 0; row < rect.height; row++) {
      const from = this.layerPtr + ((rect.y + row) * this.width + rect.x) * 4;
      if (scale === 1 || !base) {
        rgba.set(src.subarray(from, from + rect.width * 4), row * rect.width * 4);
        continue;
      }
      const origin = ((rect.y + row) * this.width + rect.x) * 4;
      const dest = row * rect.width * 4;
      for (let col = 0; col < rect.width * 4; col++) {
        const before = base[origin + col] ?? src[from + col];
        rgba[dest + col] = Math.round(before + (src[from + col] - before) * scale);
      }
    }
    core_blit(rect.x, rect.y, rect.width, rect.height, rgba);
  }

  /** Sends one sample. Brush pixels are applied by `paintBrush`, not by this call. */
  private send(phase: number, sample: PointerSample): boolean {
    const erase = this.params.tool === "eraser";
    return core_stroke(
      phase,
      sample.x,
      sample.y,
      pressureOf(sample),
      this.params.size,
      ...this.rgba(),
      erase,
      toolCode(this.params.tool),
      this.params.filled,
    );
  }

  /** Current brush color as straight RGBA. */
  private rgba(): [number, number, number, number] {
    const [red, green, blue] = parseHex(this.params.color);
    return [red, green, blue, 255];
  }

  /** Copies the Rust frame onto the host canvas. */
  private present(): void {
    const frame = core_frame();
    if (frame.length !== this.width * this.height * 4) return;
    const copy = new Uint8ClampedArray(frame.length);
    copy.set(frame);
    this.ctx.putImageData(new ImageData(copy, this.width, this.height), 0, 0);
  }

  /** Copies one composited rectangle onto the host canvas. Falls back to the full frame. */
  private presentRect(rect: DirtyRect): void {
    const frame = core_frame_rect(rect.x, rect.y, rect.width, rect.height);
    if (frame.length !== rect.width * rect.height * 4) {
      this.present();
      return;
    }
    const copy = new Uint8ClampedArray(frame.length);
    copy.set(frame);
    this.ctx.putImageData(new ImageData(copy, rect.width, rect.height), rect.x, rect.y);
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
    default:
      return 0;
  }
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

/** Clamps a unit fraction. Missing or broken numbers become 0. */
function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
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
