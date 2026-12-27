// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Minimal brush engine used to prove engine swapping.
 * Supports path stamps plus simple fill / shapes / eyedropper (no vendor import).
 */

import type {
  BrushCapabilities,
  WebBrushEngine,
  WebBrushEngineOptions,
  BrushParams,
  BrushTool,
  DocumentSnapshot,
  LayerInfo,
  LayerSnapshot,
  PointerSample,
} from "@hcp/brush-api";
import { DEFAULT_BRUSH_PARAMS } from "@hcp/brush-api";

type StubPoint = { x: number; y: number; pressure: number };

type StubStroke = {
  id: string;
  layerId: string;
  tool: BrushTool;
  color: string;
  color2: string;
  size: number;
  filled: boolean;
  points: StubPoint[];
  active: boolean;
  /** Extra stroke alpha folded in when merging a semi-transparent layer. */
  alpha: number;
  /** Stroke opacity the preset asked for; the stub only honours this knob. */
  presetOpacity?: number;
  /** Symmetry captured when the stroke began. */
  symmetry?: StubSymmetry;
};

/** Coordinate copies the stub applies. Texture is not matched to the core. */
type StubSymmetry = {
  enabled: boolean;
  mode: "axis" | "radial";
  cx: number;
  cy: number;
  angle: number;
  count: number;
};

type StubLayer = {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  /** Layer opacity in the unit interval. */
  opacity: number;
  /** Solid fill drawn under this layer's strokes. Used for the new-painting white base. */
  fill?: string;
};

const PATH_TOOLS = new Set<BrushTool>(["brush", "eraser"]);
const DRAG_TOOLS = new Set<BrushTool>(["gradient", "line", "rect", "ellipse"]);

/**
 * Creates the stub brush engine bound to a host canvas.
 */
export function createStubBrushEngine(options: WebBrushEngineOptions): WebBrushEngine {
  return new StubBrushEngine(options);
}

class StubBrushEngine implements WebBrushEngine {
  readonly id = "stub";

  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly width: number;
  private readonly height: number;
  private readonly background: string;
  private layers: StubLayer[] = [
    { id: "l_default", name: "图层 1", visible: true, locked: false, opacity: 1 },
  ];
  private activeLayer = "l_default";
  /** False when this stub opened as a new painting with a transparent substrate. */
  private paperOpaque = true;
  private strokes: StubStroke[] = [];
  private redoStack: StubStroke[] = [];
  private params: BrushParams = { ...DEFAULT_BRUSH_PARAMS };
  private drawing: StubStroke | null = null;
  /** Live symmetry for the next stroke. */
  private symmetry: StubSymmetry = {
    enabled: false,
    mode: "axis",
    cx: 0.5,
    cy: 0.5,
    angle: 0,
    count: 6,
  };
  /** Flattened bitmap under new strokes after v0 open / import. */
  private baseBitmap: ImageBitmap | null = null;

  /**
   * Owns drawing onto the provided canvas with stamp / shape primitives.
   */
  constructor(options: WebBrushEngineOptions) {
    this.canvas = options.canvas;
    const ctx = options.canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("stub engine requires a 2d canvas context");
    this.ctx = ctx;
    this.width = options.width || 1920;
    this.height = options.height || 1080;
    this.background = options.background || "#ffffff";
    this.canvas.width = this.width;
    this.canvas.height = this.height;
    if (options.paintingStack) {
      this.paperOpaque = false;
      this.layers = [
        { id: "l_bg", name: "图层 1", visible: true, locked: false, opacity: 1, fill: "#ffffff" },
        { id: "l_paint", name: "图层 2", visible: true, locked: false, opacity: 1 },
      ];
      this.activeLayer = "l_paint";
    }
    this.redraw();
  }

  /** Paper alpha. `0` when this stub opened on a transparent substrate. */
  async paperAlpha(): Promise<number> {
    return this.paperOpaque ? 255 : 0;
  }

  /** Reports stub capabilities. */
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
      // Deliberately unsupported: the stub only proves engine swapping.
      groups: false,
      blend: false,
      masks: false,
    };
  }

  /** Updates brush / tool parameters. */
  setParams(params: Partial<BrushParams>): void {
    this.params = { ...this.params, ...params };
  }

  /** Returns current brush parameters. */
  getParams(): BrushParams {
    return { ...this.params };
  }

  /** Stores mirror or radial copies for later stub strokes. */
  setSymmetry(settings: StubSymmetry): void {
    this.symmetry = {
      enabled: settings.enabled === true,
      mode: settings.mode === "radial" ? "radial" : "axis",
      cx: settings.cx,
      cy: settings.cy,
      angle: settings.angle,
      count: Math.min(12, Math.max(2, Math.round(settings.count) || 6)),
    };
  }

  /** Starts a stroke or one-shot tool action. */
  beginStroke(sample: PointerSample): void {
    const layer = this.layers.find((l) => l.id === this.activeLayer);
    if (layer?.locked && this.params.tool !== "eyedropper") return;
    const point = this.toPoint(sample);

    if (this.params.tool === "eyedropper") {
      this.params = { ...this.params, color: this.sampleColor(point.x, point.y) };
      return;
    }

    if (this.params.tool === "fill") {
      this.redoStack = [];
      this.strokes.push({
        id: `s_${Date.now().toString(36)}`,
        layerId: this.activeLayer,
        tool: "fill",
        color: this.params.color,
        color2: this.params.color2,
        size: this.params.size,
        filled: true,
        points: [point],
        active: true,
        alpha: 1,
      });
      this.redraw();
      return;
    }

    this.drawing = {
      id: `s_${Date.now().toString(36)}`,
      layerId: this.activeLayer,
      tool: this.params.tool,
      color: this.params.color,
      color2: this.params.color2,
      size: this.params.size,
      filled: this.params.filled,
      points: [point],
      active: true,
      alpha: 1,
      presetOpacity: this.params.opacity ?? 1,
      symmetry: { ...this.symmetry },
    };
    this.strokes.push(this.drawing);
    this.redraw();
  }

  /** Adds a sample and redraws. */
  addSample(sample: PointerSample): void {
    if (!this.drawing) return;
    const point = this.toPoint(sample);
    if (PATH_TOOLS.has(this.drawing.tool)) {
      this.drawing.points.push(point);
    } else if (DRAG_TOOLS.has(this.drawing.tool)) {
      this.drawing.points = [this.drawing.points[0], point];
    }
    this.redraw();
  }

  /** Ends the active stroke and commits it to the undo history. */
  endStroke(sample?: PointerSample): void {
    if (!this.drawing) return;
    if (sample) {
      const point = this.toPoint(sample);
      if (PATH_TOOLS.has(this.drawing.tool)) this.drawing.points.push(point);
      else if (DRAG_TOOLS.has(this.drawing.tool)) {
        this.drawing.points = [this.drawing.points[0], point];
      }
    }
    // Committing invalidates redo; a cancelled stroke keeps the history so a
    // two-finger gesture that begins a stroke does not wipe redo.
    this.redoStack = [];
    this.drawing = null;
    this.redraw();
  }

  /** Drops the in-progress stroke. */
  cancelStroke(): void {
    if (!this.drawing) return;
    this.strokes = this.strokes.filter((s) => s.id !== this.drawing!.id);
    this.drawing = null;
    this.redraw();
  }

  /** Lists layers for the UI. */
  listLayers(): LayerInfo[] {
    // The stub has no groups, blend modes or masks; the host degrades the UI
    // from `capabilities()` and rows report the flat shape.
    return this.layers.map((l) => ({
      id: l.id,
      name: l.name,
      visible: l.visible,
      locked: l.locked,
      opacity: l.opacity,
      kind: "paint" as const,
      parentId: "",
      blend: "source-over" as const,
      maskEnabled: false,
    }));
  }

  /** Active paint layer id. */
  activeLayerId(): string {
    return this.activeLayer;
  }

  /**
   * Small preview of one layer's own pixels for the layer strip.
   * Strokes are painted straight into the thumbnail canvas: the transform
   * scales document coordinates, so no full-size buffer is needed.
   */
  layerThumbnail(id: string, maxSize = 96): string | null {
    if (!this.layers.some((l) => l.id === id)) return null;
    const scale = Math.min(1, maxSize / Math.max(this.width, this.height));
    const width = Math.max(1, Math.round(this.width * scale));
    const height = Math.max(1, Math.round(this.height * scale));
    const out = document.createElement("canvas");
    out.width = width;
    out.height = height;
    const ctx = out.getContext("2d");
    if (!ctx) return null;
    ctx.save();
    ctx.scale(width / this.width, height / this.height);
    const layer = this.layers.find((item) => item.id === id);
    if (layer?.fill) {
      ctx.fillStyle = layer.fill;
      ctx.fillRect(0, 0, this.width, this.height);
    }
    for (const stroke of this.strokes) {
      if (!stroke.active || stroke.layerId !== id) continue;
      this.paintStroke(stroke, ctx, { washFills: true });
    }
    ctx.restore();
    return out.toDataURL("image/png");
  }

  /** Selects the paint target layer. */
  setActiveLayer(id: string): void {
    if (this.layers.some((l) => l.id === id)) this.activeLayer = id;
  }

  /** Creates and selects a new layer. */
  addLayer(name?: string): string {
    const id = `l_${Date.now().toString(36)}`;
    this.layers.push({
      id,
      name: name || `图层 ${this.layers.length + 1}`,
      visible: true,
      locked: false,
      opacity: 1,
    });
    this.activeLayer = id;
    this.redraw();
    return id;
  }

  /** Shows or hides a layer. */
  setLayerVisible(id: string, visible: boolean): void {
    const layer = this.layers.find((l) => l.id === id);
    if (!layer) return;
    layer.visible = visible;
    this.redraw();
  }

  /** Deletes a layer and its strokes; keeps at least one paint layer. */
  deleteLayer(id: string): boolean {
    if (this.layers.length <= 1) return false;
    const index = this.layers.findIndex((l) => l.id === id);
    if (index < 0) return false;
    this.layers.splice(index, 1);
    this.strokes = this.strokes.filter((s) => s.layerId !== id);
    if (this.activeLayer === id) {
      this.activeLayer = this.layers[Math.min(index, this.layers.length - 1)].id;
    }
    this.redraw();
    return true;
  }

  /** Renames a layer; blank names are ignored. */
  renameLayer(id: string, name: string): void {
    const layer = this.layers.find((l) => l.id === id);
    const trimmed = name.trim();
    if (!layer || !trimmed) return;
    layer.name = trimmed;
  }

  /** Sets layer opacity (0..1) and repaints the composite. */
  setLayerOpacity(id: string, opacity: number): void {
    const layer = this.layers.find((l) => l.id === id);
    if (!layer) return;
    layer.opacity = clamp01(opacity);
    this.redraw();
  }

  /** Locks or unlocks a layer against painting. */
  setLayerLocked(id: string, locked: boolean): void {
    const layer = this.layers.find((l) => l.id === id);
    if (!layer) return;
    layer.locked = locked;
  }

  /** Moves a layer one step in paint order; +1 is toward the top. */
  moveLayer(id: string, delta: 1 | -1): boolean {
    const index = this.layers.findIndex((l) => l.id === id);
    const target = index + delta;
    if (index < 0 || target < 0 || target >= this.layers.length) return false;
    const [layer] = this.layers.splice(index, 1);
    this.layers.splice(target, 0, layer);
    this.redraw();
    return true;
  }

  /** Merges a layer into the layer directly below (alpha folded into strokes). */
  mergeLayerDown(id: string): boolean {
    const index = this.layers.findIndex((l) => l.id === id);
    if (index <= 0) return false;
    const upper = this.layers[index];
    const lower = this.layers[index - 1];
    for (const stroke of this.strokes) {
      if (stroke.layerId !== upper.id) continue;
      stroke.layerId = lower.id;
      stroke.alpha *= upper.opacity;
    }
    this.layers.splice(index, 1);
    this.activeLayer = lower.id;
    this.redraw();
    return true;
  }

  /** Removes all strokes on a layer while keeping the row. */
  clearLayer(id: string): boolean {
    if (!this.layers.some((l) => l.id === id)) return false;
    this.strokes = this.strokes.filter((s) => s.layerId !== id);
    this.redraw();
    return true;
  }

  /** Soft-disables the latest active stroke. */
  undo(): boolean {
    if (this.drawing) this.cancelStroke();
    for (let i = this.strokes.length - 1; i >= 0; i -= 1) {
      const stroke = this.strokes[i];
      if (!stroke.active) continue;
      stroke.active = false;
      this.redoStack.push(stroke);
      this.redraw();
      return true;
    }
    return false;
  }

  /** Re-enables the last undone stroke. */
  redo(): boolean {
    const stroke = this.redoStack.pop();
    if (!stroke) return false;
    stroke.active = true;
    this.redraw();
    return true;
  }

  /** Scales canvas CSS size to fit the stage while keeping logical pixels. */
  resizeToStage(stage: HTMLElement): void {
    const stageW = stage.clientWidth;
    const stageH = stage.clientHeight;
    if (stageW <= 0 || stageH <= 0) return;
    const scale = Math.min(stageW / this.width, stageH / this.height);
    this.canvas.style.width = `${Math.max(1, Math.floor(this.width * scale))}px`;
    this.canvas.style.height = `${Math.max(1, Math.floor(this.height * scale))}px`;
  }

  /** Exports the current canvas composite as PNG. The stub has no onion skin. */
  exportComposite(opts?: { maxWidth?: number }): Promise<Blob> {
    const maxWidth = opts?.maxWidth;
    if (maxWidth != null && maxWidth > 0 && maxWidth < this.width) {
      const scale = maxWidth / this.width;
      const w = Math.max(1, Math.round(this.width * scale));
      const h = Math.max(1, Math.round(this.height * scale));
      const out = document.createElement("canvas");
      out.width = w;
      out.height = h;
      const ctx = out.getContext("2d");
      if (!ctx) return Promise.reject(new Error("2d context missing"));
      ctx.drawImage(this.canvas, 0, 0, w, h);
      return new Promise((resolve, reject) => {
        out.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("toBlob failed"))), "image/png");
      });
    }
    return new Promise((resolve, reject) => {
      this.canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("toBlob failed"))),
        "image/png",
      );
    });
  }

  /** Still images have one frame. Other indexes are rejected. */
  exportFrameAt(frame: number): Promise<Blob> {
    if (frame !== 0) return Promise.reject(new Error("帧不存在"));
    return this.exportComposite();
  }

  /** Opens a flattened bitmap as the new document base (clears strokes). */
  async importComposite(blob: Blob): Promise<void> {
    if (this.baseBitmap) {
      this.baseBitmap.close();
      this.baseBitmap = null;
    }
    this.drawing = null;
    this.strokes = [];
    this.redoStack = [];
    this.baseBitmap = await createImageBitmap(blob);
    this.redraw();
  }

  /**
   * Serializes layers, strokes and params for `.abccan` v1.
   * The stub stroke shape is already plain data, so the snapshot is a shallow
   * copy; `png` per layer keeps thumbnails working for other tools.
   */
  async exportSnapshot(opts?: { previews?: boolean }): Promise<DocumentSnapshot> {
    const withPreviews = opts?.previews !== false;
    const layers: LayerSnapshot[] = this.layers.map((layer, index) => {
      const entry: LayerSnapshot = {
        id: layer.id,
        name: layer.name,
        kind: "paint",
        parentId: "",
        visible: layer.visible,
        locked: layer.locked,
        opacity: clamp01(layer.opacity),
        order: index,
      };
      if (withPreviews) {
        const png = this.layerThumbnail(layer.id, 768);
        if (png) entry.png = png;
      }
      return entry;
    });
    const snapshot: DocumentSnapshot = {
      version: 1,
      width: this.width,
      height: this.height,
      background: this.background,
      activeLayerId: this.activeLayer,
      layers,
      strokes: JSON.parse(JSON.stringify(this.strokes)) as unknown[],
      params: { ...this.params },
    };
    if (this.baseBitmap) {
      const canvas = document.createElement("canvas");
      canvas.width = this.baseBitmap.width;
      canvas.height = this.baseBitmap.height;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(this.baseBitmap, 0, 0);
        snapshot.basePng = canvas.toDataURL("image/png");
      }
    }
    return snapshot;
  }

  /** Restores layers, strokes and params from a `.abccan` v1 snapshot. */
  async importSnapshot(snap: DocumentSnapshot): Promise<void> {
    this.drawing = null;
    this.redoStack = [];
    this.paperOpaque = true;
    this.layers = (snap.layers || []).map((layer) => ({
      id: layer.id,
      name: layer.name,
      visible: layer.visible,
      locked: layer.locked,
      opacity: clamp01(layer.opacity),
    }));
    if (!this.layers.length) {
      this.layers = [{ id: "l_default", name: "图层 1", visible: true, locked: false, opacity: 1 }];
    }
    this.strokes = (snap.strokes || []).map((stroke) => stroke as StubStroke);
    if (snap.params) this.params = { ...this.params, ...snap.params };
    this.activeLayer = this.layers.some((layer) => layer.id === snap.activeLayerId)
      ? snap.activeLayerId
      : this.layers[this.layers.length - 1].id;
    if (this.baseBitmap) {
      this.baseBitmap.close();
      this.baseBitmap = null;
    }
    if (snap.basePng) {
      const blob = await (await fetch(snap.basePng)).blob();
      this.baseBitmap = await createImageBitmap(blob);
    }
    this.redraw();
  }

  /** Clears engine state. */
  destroy(): void {
    this.drawing = null;
    this.strokes = [];
    this.redoStack = [];
    if (this.baseBitmap) {
      this.baseBitmap.close();
      this.baseBitmap = null;
    }
  }

  /** Converts a host sample into canvas-normalized stub point. */
  private toPoint(sample: PointerSample): StubPoint {
    return {
      x: clamp01(sample.x),
      y: clamp01(sample.y),
      pressure: sample.pressure != null ? clamp01(sample.pressure) : 0.5,
    };
  }

  /** Samples a canvas pixel as #rrggbb. */
  private sampleColor(nx: number, ny: number): string {
    const x = Math.min(this.width - 1, Math.max(0, Math.floor(nx * this.width)));
    const y = Math.min(this.height - 1, Math.max(0, Math.floor(ny * this.height)));
    const data = this.ctx.getImageData(x, y, 1, 1).data;
    const hex = (n: number) => n.toString(16).padStart(2, "0");
    return `#${hex(data[0])}${hex(data[1])}${hex(data[2])}`;
  }

  /** Clears and paints base bitmap then all visible layer strokes. */
  private redraw(): void {
    this.ctx.save();
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (this.paperOpaque) {
      this.ctx.fillStyle = this.background;
      this.ctx.fillRect(0, 0, this.width, this.height);
    } else {
      this.ctx.clearRect(0, 0, this.width, this.height);
    }
    if (this.baseBitmap) {
      this.ctx.drawImage(this.baseBitmap, 0, 0, this.width, this.height);
    }
    for (const layer of this.layers) {
      if (!layer.visible) continue;
      this.ctx.save();
      // Per-layer opacity; strokes may also carry merged alpha.
      this.ctx.globalAlpha = layer.opacity;
      if (layer.fill) {
        this.ctx.fillStyle = layer.fill;
        this.ctx.fillRect(0, 0, this.width, this.height);
      }
      for (const stroke of this.strokes) {
        if (!stroke.active || stroke.layerId !== layer.id) continue;
        this.paintStroke(stroke);
      }
      this.ctx.restore();
    }
    this.ctx.restore();
  }

  /**
   * Dispatches painting for one stub stroke into `target` (the main canvas by
   * default). `washFills` replaces a flood fill with a flat wash, which is all
   * a layer thumbnail can show without rasterizing the whole document.
   */
  private paintStroke(
    stroke: StubStroke,
    target: CanvasRenderingContext2D = this.ctx,
    options: { washFills?: boolean } = {},
  ): void {
    if (stroke.tool === "fill" && stroke.points[0]) {
      if (options.washFills) {
        target.save();
        target.fillStyle = stroke.color;
        target.fillRect(0, 0, this.width, this.height);
        target.restore();
        return;
      }
      this.floodFill(stroke.points[0].x, stroke.points[0].y, stroke.color);
      return;
    }
    if (PATH_TOOLS.has(stroke.tool)) {
      this.paintPath(stroke, target);
      return;
    }
    if (stroke.points.length < 2) return;
    const a = stroke.points[0];
    const b = stroke.points[stroke.points.length - 1];
    const x1 = a.x * this.width;
    const y1 = a.y * this.height;
    const x2 = b.x * this.width;
    const y2 = b.y * this.height;
    const copies = stubCopyCount(stroke.symmetry);
    for (let index = 0; index < copies; index += 1) {
      const a = mapStubPoint(stroke.symmetry, index, x1, y1, this.width, this.height);
      const b = mapStubPoint(stroke.symmetry, index, x2, y2, this.width, this.height);
      target.save();
      target.strokeStyle = stroke.color;
      target.fillStyle = stroke.color;
      target.globalAlpha *= stroke.alpha;
      target.lineWidth = Math.max(1, stroke.size * (this.width / 640));
      target.lineCap = "round";
      if (stroke.tool === "line") {
        target.beginPath();
        target.moveTo(a.x, a.y);
        target.lineTo(b.x, b.y);
        target.stroke();
      } else if (stroke.tool === "rect") {
        paintStubBox(target, stroke.symmetry, index, x1, y1, x2, y2, this.width, this.height, stroke.filled, false);
      } else if (stroke.tool === "ellipse") {
        paintStubBox(target, stroke.symmetry, index, x1, y1, x2, y2, this.width, this.height, stroke.filled, true);
      } else if (stroke.tool === "gradient" && index === 0) {
        const grad = target.createLinearGradient(x1, y1, x2, y2);
        grad.addColorStop(0, stroke.color);
        grad.addColorStop(1, stroke.color2 || "#ffffff");
        target.fillStyle = grad;
        target.fillRect(0, 0, this.width, this.height);
      }
      target.restore();
    }
  }

  /** Stamps circles along a freehand path into `target`. */
  private paintPath(stroke: StubStroke, target: CanvasRenderingContext2D = this.ctx): void {
    if (stroke.points.length === 0) return;
    target.save();
    target.globalCompositeOperation =
      stroke.tool === "eraser" ? "destination-out" : "source-over";
    target.fillStyle = stroke.color;
    target.globalAlpha *= stroke.alpha * (stroke.presetOpacity ?? 1);
    const copies = stubCopyCount(stroke.symmetry);
    for (let index = 0; index < copies; index += 1) {
      for (const point of stroke.points) {
        const radius =
          (stroke.size * (this.width / 640) * (0.35 + 0.65 * point.pressure)) / 2;
        const mapped = mapStubPoint(
          stroke.symmetry,
          index,
          point.x * this.width,
          point.y * this.height,
          this.width,
          this.height,
        );
        target.beginPath();
        target.arc(mapped.x, mapped.y, Math.max(0.5, radius), 0, Math.PI * 2);
        target.fill();
      }
    }
    target.restore();
  }

  /**
   * Flood-fills the current bitmap from one pixel.
   * A channel may differ from the start colour by at most the fill tolerance.
   */
  private floodFill(nx: number, ny: number, color: string): void {
    const x0 = Math.min(this.width - 1, Math.max(0, Math.floor(nx * this.width)));
    const y0 = Math.min(this.height - 1, Math.max(0, Math.floor(ny * this.height)));
    const image = this.ctx.getImageData(0, 0, this.width, this.height);
    const data = image.data;
    const source = data.slice();
    const seen = new Uint8Array(this.width * this.height);
    const idx = (x: number, y: number) => (y * this.width + x) * 4;
    const start = idx(x0, y0);
    const target = source.slice(start, start + 4);
    const rgb = hexToRgb(color);
    const tolerance = Math.min(255, Math.max(1, Math.round(this.params.tolerance)));
    const match = (x: number, y: number) => {
      const key = y * this.width + x;
      if (seen[key]) return false;
      const i = key * 4;
      for (let channel = 0; channel < 4; channel += 1) {
        if (Math.abs(source[i + channel]! - target[channel]!) > tolerance) return false;
      }
      return true;
    };
    const stack = [x0, y0];
    let ops = 0;
    const maxOps = this.width * this.height * 4;
    while (stack.length && ops < maxOps) {
      const y = stack.pop()!;
      const x = stack.pop()!;
      if (x < 0 || y < 0 || x >= this.width || y >= this.height || !match(x, y)) continue;
      let left = x;
      while (left > 0 && match(left - 1, y)) left -= 1;
      let spanUp = false;
      let spanDown = false;
      for (let scan = left; scan < this.width && match(scan, y); scan += 1) {
        seen[y * this.width + scan] = 1;
        const i = idx(scan, y);
        data[i] = rgb.r;
        data[i + 1] = rgb.g;
        data[i + 2] = rgb.b;
        data[i + 3] = 255;
        ops += 1;
        if (y > 0) {
          const up = match(scan, y - 1);
          if (up && !spanUp) stack.push(scan, y - 1);
          spanUp = up;
        }
        if (y < this.height - 1) {
          const down = match(scan, y + 1);
          if (down && !spanDown) stack.push(scan, y + 1);
          spanDown = down;
        }
      }
    }
    this.ctx.putImageData(image, 0, 0);
  }
}

/** Clamps into 0..1. */
function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/** How many stub copies to paint, including the original. */
function stubCopyCount(symmetry: StubSymmetry | undefined): number {
  if (!symmetry?.enabled) return 1;
  return symmetry.mode === "radial" ? symmetry.count : 2;
}

/** Maps a document-pixel point onto stub copy `index`. */
function mapStubPoint(
  symmetry: StubSymmetry | undefined,
  index: number,
  x: number,
  y: number,
  width: number,
  height: number,
): { x: number; y: number } {
  if (!symmetry?.enabled || index === 0) return { x, y };
  const cx = symmetry.cx * width;
  const cy = symmetry.cy * height;
  if (symmetry.mode === "radial") {
    const turn = (Math.PI * 2 * index) / symmetry.count;
    const cos = Math.cos(turn);
    const sin = Math.sin(turn);
    const vx = x - cx;
    const vy = y - cy;
    return { x: cx + vx * cos - vy * sin, y: cy + vx * sin + vy * cos };
  }
  const dx = Math.sin(symmetry.angle);
  const dy = Math.cos(symmetry.angle);
  const vx = x - cx;
  const vy = y - cy;
  const proj = vx * dx + vy * dy;
  return { x: cx + 2 * proj * dx - vx, y: cy + 2 * proj * dy - vy };
}

/**
 * Draws one rectangle or ellipse copy.
 * Index 0 stays axis-aligned; later copies transform the same box.
 */
function paintStubBox(
  target: CanvasRenderingContext2D,
  symmetry: StubSymmetry | undefined,
  index: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  width: number,
  height: number,
  filled: boolean,
  ellipse: boolean,
): void {
  target.save();
  if (symmetry?.enabled && index > 0) {
    const cx = symmetry.cx * width;
    const cy = symmetry.cy * height;
    target.translate(cx, cy);
    if (symmetry.mode === "radial") {
      target.rotate((Math.PI * 2 * index) / symmetry.count);
    } else {
      target.rotate(symmetry.angle);
      target.scale(-1, 1);
      target.rotate(-symmetry.angle);
    }
    target.translate(-cx, -cy);
  }
  if (ellipse) {
    const cx = (x1 + x2) / 2;
    const cy = (y1 + y2) / 2;
    const rx = Math.abs(x2 - x1) / 2;
    const ry = Math.abs(y2 - y1) / 2;
    target.beginPath();
    target.ellipse(cx, cy, Math.max(0.5, rx), Math.max(0.5, ry), 0, 0, Math.PI * 2);
    if (filled) target.fill();
    else target.stroke();
  } else {
    const rx = Math.min(x1, x2);
    const ry = Math.min(y1, y2);
    const rw = Math.abs(x2 - x1);
    const rh = Math.abs(y2 - y1);
    if (filled) target.fillRect(rx, ry, rw, rh);
    else target.strokeRect(rx, ry, rw, rh);
  }
  target.restore();
}

/** Parses #rrggbb into channels. */
function hexToRgb(value: string): { r: number; g: number; b: number } {
  const color = /^#[0-9a-f]{6}$/i.test(value) ? value : "#111827";
  return {
    r: parseInt(color.slice(1, 3), 16),
    g: parseInt(color.slice(3, 5), 16),
    b: parseInt(color.slice(5, 7), 16),
  };
}
