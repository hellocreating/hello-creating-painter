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
import {
  core_frame,
  core_layer,
  core_load_rgba,
  core_open,
  core_picked,
  core_redo,
  core_stroke,
  core_undo,
  core_undo_label,
  view_command,
} from "../../../../packages/gallery/src/wasm/hcp_wasm.js";

/** One document-pixel sample stored on a stroke line. */
type RecordedSample = { x: number; y: number; pressure: number };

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
 */
export async function createCoreBrushEngine(options: WebBrushEngineOptions): Promise<WebBrushEngine> {
  await initGalleryCore();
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
  private openSamples: RecordedSample[] | null = null;
  private strokeSeed = 0;
  private strokeLayerId = "";
  private finishedStroke: RecordedStroke | null = null;
  private layerRecords: object[] = [];

  /**
   * Binds the host canvas to a new Rust document and paints the blank paper.
   */
  constructor(options: WebBrushEngineOptions) {
    this.canvas = options.canvas;
    const ctx = options.canvas.getContext("2d", { willReadFrequently: true });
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
      tilt: false,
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
    this.beginRecord(sample);
    this.painting = this.send(0, sample);
    if (this.params.tool === "eyedropper") {
      const hex = core_picked();
      if (hex) this.params = { ...this.params, color: hex };
      this.painting = false;
      return;
    }
    if (this.params.tool === "fill") this.painting = false;
    if (this.params.tool === "fill" || this.painting) this.present();
  }

  /** Extends the open stroke and refreshes the frame. */
  addSample(sample: PointerSample): void {
    if (!this.painting) return;
    this.capture(sample);
    this.send(1, sample);
    this.present();
  }

  /** Commits the stroke so undo can remove it, and keeps one history line. */
  endStroke(sample?: PointerSample): void {
    const last = sample ?? { x: 0, y: 0 };
    if (this.painting) {
      this.send(2, last);
      this.painting = false;
      this.present();
    }
    this.finishRecord(last);
  }

  /** Drops the open stroke without an undo step or a history line. */
  cancelStroke(): void {
    this.openSamples = null;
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

  /** Releases nothing beyond the canvas bitmap. The next open replaces the wasm document. */
  destroy(): void {
    this.painting = false;
  }

  /** True when this engine paints the tool. Gradient is deferred. */
  private paints(): boolean {
    return this.params.tool !== "gradient";
  }

  /** Sends one sample. Tool 0 is the round brush; the erase flag selects the eraser. */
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

  /** Asks the core to change the layer stack and remembers structural edits. */
  private command(body: { op: string; [key: string]: unknown }): { ok: boolean; active: string; layers: LayerRow[] } {
    const answer = this.stack(body);
    if (answer.ok && recordedLayerOp(body.op)) {
      const { op, ...rest } = body;
      this.layerRecords.push({ action: op, ...rest });
    }
    return answer;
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
    this.openSamples.push({
      x: sample.x * this.width,
      y: sample.y * this.height,
      pressure: pressureOf(sample),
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

/** Pressure defaults to a full press when the device omits it. */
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
