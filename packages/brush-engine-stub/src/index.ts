/**
 * Minimal brush engine used to prove engine swapping.
 * Supports path stamps plus simple fill / shapes / eyedropper (no ink import).
 */

import type {
  BrushCapabilities,
  BrushEngine,
  BrushEngineOptions,
  BrushParams,
  BrushTool,
  LayerInfo,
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
};

type StubLayer = {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
};

const PATH_TOOLS = new Set<BrushTool>(["brush", "eraser", "glow", "spray"]);
const DRAG_TOOLS = new Set<BrushTool>(["gradient", "line", "rect", "ellipse"]);

/**
 * Creates the stub brush engine bound to a host canvas.
 */
export function createStubBrushEngine(options: BrushEngineOptions): BrushEngine {
  return new StubBrushEngine(options);
}

class StubBrushEngine implements BrushEngine {
  readonly id = "stub";

  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly width: number;
  private readonly height: number;
  private readonly background: string;
  private layers: StubLayer[] = [
    { id: "l_default", name: "图层 1", visible: true, locked: false },
  ];
  private activeLayer = "l_default";
  private strokes: StubStroke[] = [];
  private redoStack: StubStroke[] = [];
  private params: BrushParams = { ...DEFAULT_BRUSH_PARAMS };
  private drawing: StubStroke | null = null;

  /**
   * Owns drawing onto the provided canvas with stamp / shape primitives.
   */
  constructor(options: BrushEngineOptions) {
    this.canvas = options.canvas;
    const ctx = options.canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("stub engine requires a 2d canvas context");
    this.ctx = ctx;
    this.width = options.width || 1920;
    this.height = options.height || 1080;
    this.background = options.background || "#ffffff";
    this.canvas.width = this.width;
    this.canvas.height = this.height;
    this.redraw();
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
      });
      this.redraw();
      return;
    }

    this.redoStack = [];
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

  /** Ends the active stroke. */
  endStroke(sample?: PointerSample): void {
    if (!this.drawing) return;
    if (sample) {
      const point = this.toPoint(sample);
      if (PATH_TOOLS.has(this.drawing.tool)) this.drawing.points.push(point);
      else if (DRAG_TOOLS.has(this.drawing.tool)) {
        this.drawing.points = [this.drawing.points[0], point];
      }
    }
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
    return this.layers.map((l) => ({ ...l }));
  }

  /** Active paint layer id. */
  activeLayerId(): string {
    return this.activeLayer;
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

  /** Clears engine state. */
  destroy(): void {
    this.drawing = null;
    this.strokes = [];
    this.redoStack = [];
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

  /** Clears and paints all visible layer strokes. */
  private redraw(): void {
    this.ctx.save();
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.fillStyle = this.background;
    this.ctx.fillRect(0, 0, this.width, this.height);
    for (const layer of this.layers) {
      if (!layer.visible) continue;
      for (const stroke of this.strokes) {
        if (!stroke.active || stroke.layerId !== layer.id) continue;
        this.paintStroke(stroke);
      }
    }
    this.ctx.restore();
  }

  /** Dispatches painting for one stub stroke. */
  private paintStroke(stroke: StubStroke): void {
    if (stroke.tool === "fill" && stroke.points[0]) {
      this.floodFill(stroke.points[0].x, stroke.points[0].y, stroke.color);
      return;
    }
    if (PATH_TOOLS.has(stroke.tool)) {
      this.paintPath(stroke);
      return;
    }
    if (stroke.points.length < 2) return;
    const a = stroke.points[0];
    const b = stroke.points[stroke.points.length - 1];
    const x1 = a.x * this.width;
    const y1 = a.y * this.height;
    const x2 = b.x * this.width;
    const y2 = b.y * this.height;
    this.ctx.save();
    this.ctx.strokeStyle = stroke.color;
    this.ctx.fillStyle = stroke.color;
    this.ctx.lineWidth = Math.max(1, stroke.size * (this.width / 640));
    this.ctx.lineCap = "round";
    if (stroke.tool === "line") {
      this.ctx.beginPath();
      this.ctx.moveTo(x1, y1);
      this.ctx.lineTo(x2, y2);
      this.ctx.stroke();
    } else if (stroke.tool === "rect") {
      const rx = Math.min(x1, x2);
      const ry = Math.min(y1, y2);
      const rw = Math.abs(x2 - x1);
      const rh = Math.abs(y2 - y1);
      if (stroke.filled) this.ctx.fillRect(rx, ry, rw, rh);
      else this.ctx.strokeRect(rx, ry, rw, rh);
    } else if (stroke.tool === "ellipse") {
      const cx = (x1 + x2) / 2;
      const cy = (y1 + y2) / 2;
      const rx = Math.abs(x2 - x1) / 2;
      const ry = Math.abs(y2 - y1) / 2;
      this.ctx.beginPath();
      this.ctx.ellipse(cx, cy, Math.max(0.5, rx), Math.max(0.5, ry), 0, 0, Math.PI * 2);
      if (stroke.filled) this.ctx.fill();
      else this.ctx.stroke();
    } else if (stroke.tool === "gradient") {
      const grad = this.ctx.createLinearGradient(x1, y1, x2, y2);
      grad.addColorStop(0, stroke.color);
      grad.addColorStop(1, stroke.color2 || "#ffffff");
      this.ctx.fillStyle = grad;
      this.ctx.fillRect(0, 0, this.width, this.height);
    }
    this.ctx.restore();
  }

  /** Stamps circles along a freehand path. */
  private paintPath(stroke: StubStroke): void {
    if (stroke.points.length === 0) return;
    this.ctx.save();
    this.ctx.globalCompositeOperation =
      stroke.tool === "eraser" ? "destination-out" : "source-over";
    this.ctx.fillStyle = stroke.color;
    if (stroke.tool === "glow") this.ctx.globalAlpha = 0.35;
    for (const point of stroke.points) {
      const radius =
        (stroke.size * (this.width / 640) * (0.35 + 0.65 * point.pressure)) / 2;
      const jitter = stroke.tool === "spray" ? (Math.random() - 0.5) * radius : 0;
      const x = point.x * this.width + jitter;
      const y = point.y * this.height + jitter;
      this.ctx.beginPath();
      this.ctx.arc(x, y, Math.max(0.5, radius), 0, Math.PI * 2);
      this.ctx.fill();
    }
    this.ctx.restore();
  }

  /** Simple flood fill on the current bitmap (visible composite). */
  private floodFill(nx: number, ny: number, color: string): void {
    const x0 = Math.min(this.width - 1, Math.max(0, Math.floor(nx * this.width)));
    const y0 = Math.min(this.height - 1, Math.max(0, Math.floor(ny * this.height)));
    const image = this.ctx.getImageData(0, 0, this.width, this.height);
    const data = image.data;
    const idx = (x: number, y: number) => (y * this.width + x) * 4;
    const target = data.slice(idx(x0, y0), idx(x0, y0) + 4);
    const rgb = hexToRgb(color);
    if (
      target[0] === rgb.r &&
      target[1] === rgb.g &&
      target[2] === rgb.b &&
      target[3] === 255
    ) {
      return;
    }
    const match = (x: number, y: number) => {
      const i = idx(x, y);
      return (
        data[i] === target[0] &&
        data[i + 1] === target[1] &&
        data[i + 2] === target[2] &&
        data[i + 3] === target[3]
      );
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

/** Parses #rrggbb into channels. */
function hexToRgb(value: string): { r: number; g: number; b: number } {
  const color = /^#[0-9a-f]{6}$/i.test(value) ? value : "#111827";
  return {
    r: parseInt(color.slice(1, 3), 16),
    g: parseInt(color.slice(3, 5), 16),
    b: parseInt(color.slice(5, 7), 16),
  };
}
