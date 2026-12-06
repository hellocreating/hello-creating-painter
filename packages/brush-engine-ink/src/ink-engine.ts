/**
 * BrushEngine adapter over inkmesh DrawingBoard (local only, adapter = null).
 * Supports path brushes plus fill / gradient / line / shapes / eyedropper.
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
import { loadInkVendor } from "./load-vendor";

type InkLayer = {
  layer_id: string;
  name: string;
  kind?: string;
  visible?: boolean;
  locked?: boolean;
  opacity?: number;
  order?: number;
  parent_id?: string;
};

type InkStroke = {
  stroke_id: string;
  owner_id: string;
  layer_id: string;
  active?: boolean;
  segments: Record<string, unknown>[];
};

type DrawingBoardLike = {
  logicalWidth: number;
  logicalHeight: number;
  strokes: InkStroke[];
  layersMeta: InkLayer[];
  appendSegment: (
    collection: InkStroke[],
    ownerId: string,
    strokeId: string,
    segment: Record<string, unknown>,
    layerId: string,
    options?: { channel?: string }
  ) => InkStroke;
  redraw: (strokes: InkStroke[], layers: InkLayer[]) => void;
  present?: () => void;
  rebuildLayerCaches?: (strokes: InkStroke[], layers: InkLayer[]) => void;
  bakeStroke?: (stroke: InkStroke) => void;
  undoLatest: (collection: InkStroke[], redoStack: InkStroke[], ownerId: string) => InkStroke | null;
  redoLatest: (redoStack: InkStroke[]) => InkStroke | null;
  fitToStage: (stage: HTMLElement) => void;
  sampleColor?: (x: number, y: number) => string;
  drawSegment?: (segment: Record<string, unknown>, options?: object) => unknown;
};

type LayerModelLike = {
  coerce: (layers: InkLayer[]) => InkLayer[];
  normalize: (layer: InkLayer) => InkLayer;
};

const PATH_TOOLS = new Set<BrushTool>(["brush", "eraser", "glow", "spray"]);
const DRAG_TOOLS = new Set<BrushTool>(["gradient", "line", "rect", "ellipse"]);

/**
 * Creates the ink-backed brush engine after vendor scripts are loaded.
 */
export async function createInkBrushEngine(options: BrushEngineOptions): Promise<BrushEngine> {
  await loadInkVendor();
  return new InkBrushEngine(options);
}

class InkBrushEngine implements BrushEngine {
  readonly id = "ink";

  private readonly board: DrawingBoardLike;
  private readonly layerModel: LayerModelLike;
  private readonly ownerId = "local";
  private strokes: InkStroke[] = [];
  private layers: InkLayer[] = [];
  private redoStack: InkStroke[] = [];
  private activeLayer = "l_default";
  private params: BrushParams = { ...DEFAULT_BRUSH_PARAMS };
  private drawing = false;
  private mode: "path" | "drag" | "none" = "none";
  private strokeId = "";
  private lastPoint: { x: number; y: number; pressure?: number } | null = null;
  private points: { x: number; y: number; pressure?: number }[] = [];
  private dragStart: { x: number; y: number } | null = null;

  /**
   * Wraps a canvas with DrawingBoard and a coerced default layer stack.
   */
  constructor(options: BrushEngineOptions) {
    const w = window as unknown as {
      DrawingBoard: new (canvas: HTMLCanvasElement, opts: object) => DrawingBoardLike;
      LayerModel: LayerModelLike;
    };
    if (!w.DrawingBoard || !w.LayerModel) {
      throw new Error("ink globals missing; call loadInkVendor() first");
    }
    this.layerModel = w.LayerModel;
    this.board = new w.DrawingBoard(options.canvas, {
      width: options.width || 1920,
      height: options.height || 1080,
      background: options.background || "#ffffff",
    });
    this.layers = this.layerModel.coerce([]);
    this.activeLayer = this.layers.find((l) => l.layer_id !== "l_background")?.layer_id || "l_default";
    this.syncBoard();
    this.redraw();
  }

  /** Reports ink engine capabilities for the still UI. */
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

  /** Updates active tool / color / size parameters. */
  setParams(params: Partial<BrushParams>): void {
    this.params = { ...this.params, ...params };
  }

  /** Returns a copy of the current brush parameters. */
  getParams(): BrushParams {
    return { ...this.params };
  }

  /** Starts a stroke or one-shot tool action on the active layer. */
  beginStroke(sample: PointerSample): void {
    if (this.drawing) this.endStroke();
    const layer = this.layers.find((l) => l.layer_id === this.activeLayer);
    if (layer?.locked && this.params.tool !== "eyedropper") return;

    const pt = this.pointFromSample(sample);
    const tool = this.params.tool;

    if (tool === "eyedropper") {
      if (this.board.sampleColor) {
        const color = this.board.sampleColor(pt.x, pt.y);
        if (color) this.params = { ...this.params, color };
      }
      return;
    }

    if (tool === "fill") {
      this.commitInstantSegment({
        tool: "fill",
        x: pt.x,
        y: pt.y,
        color: this.params.color,
      });
      return;
    }

    this.redoStack = [];
    this.drawing = true;
    this.strokeId = `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    this.lastPoint = pt;
    this.points = [pt];

    if (PATH_TOOLS.has(tool)) {
      this.mode = "path";
      this.appendPathSegment("start");
      return;
    }

    if (DRAG_TOOLS.has(tool)) {
      this.mode = "drag";
      this.dragStart = { x: pt.x, y: pt.y };
      return;
    }

    this.drawing = false;
  }

  /** Appends a pointer sample to the active path or drag gesture. */
  addSample(sample: PointerSample): void {
    if (!this.drawing || !this.lastPoint) return;
    const pt = this.pointFromSample(sample);
    if (this.mode === "path") {
      const dx = pt.x - this.lastPoint.x;
      const dy = pt.y - this.lastPoint.y;
      if (dx * dx + dy * dy < 1e-10) return;
      this.points.push(pt);
      this.lastPoint = pt;
      this.appendPathSegment("mid");
      return;
    }
    if (this.mode === "drag") {
      this.lastPoint = pt;
    }
  }

  /** Finishes the active stroke / drag tool and commits into the document. */
  endStroke(sample?: PointerSample): void {
    if (!this.drawing) return;
    if (sample) {
      const pt = this.pointFromSample(sample);
      this.points.push(pt);
      this.lastPoint = pt;
    }

    if (this.mode === "path") {
      this.appendPathSegment("end");
      const stroke = this.strokes.find(
        (s) => s.stroke_id === this.strokeId && s.owner_id === this.ownerId
      );
      if (stroke && this.board.bakeStroke) this.board.bakeStroke(stroke);
      this.clearGesture();
      this.redraw();
      return;
    }

    if (this.mode === "drag" && this.dragStart && this.lastPoint) {
      const segment = this.buildDragSegment(this.dragStart, this.lastPoint);
      if (segment) this.commitInstantSegment(segment, this.strokeId);
      this.clearGesture();
      return;
    }

    this.clearGesture();
  }

  /** Aborts the in-progress stroke without committing. */
  cancelStroke(): void {
    if (!this.drawing) return;
    if (this.mode === "path") {
      this.strokes = this.strokes.filter(
        (s) => !(s.stroke_id === this.strokeId && s.owner_id === this.ownerId)
      );
    }
    this.clearGesture();
    this.redraw();
  }

  /** Lists layers for the still UI panel. */
  listLayers(): LayerInfo[] {
    return this.layers
      .filter((l) => l.layer_id !== "l_background")
      .map((l) => ({
        id: l.layer_id,
        name: l.name,
        visible: l.visible !== false,
        locked: Boolean(l.locked),
      }));
  }

  /** Returns the paint target layer id. */
  activeLayerId(): string {
    return this.activeLayer;
  }

  /** Selects which layer receives new strokes. */
  setActiveLayer(id: string): void {
    if (this.layers.some((l) => l.layer_id === id)) {
      this.activeLayer = id;
    }
  }

  /** Appends a new paint layer above the stack and selects it. */
  addLayer(name?: string): string {
    const order = this.layers.reduce((max, l) => Math.max(max, l.order || 0), 0) + 1;
    const id = `l_${Date.now().toString(36)}`;
    const layer = this.layerModel.normalize({
      layer_id: id,
      name: name || `图层 ${this.listLayers().length + 1}`,
      kind: "paint",
      parent_id: "",
      visible: true,
      opacity: 255,
      locked: false,
      order,
    });
    this.layers.push(layer);
    this.activeLayer = id;
    this.syncBoard();
    this.redraw();
    return id;
  }

  /** Toggles layer visibility and redraws. */
  setLayerVisible(id: string, visible: boolean): void {
    const layer = this.layers.find((l) => l.layer_id === id);
    if (!layer) return;
    layer.visible = visible;
    this.syncBoard();
    this.redraw();
  }

  /** Soft-deletes the latest local stroke (ink undoLatest). */
  undo(): boolean {
    if (this.drawing) this.cancelStroke();
    const stroke = this.board.undoLatest(this.strokes, this.redoStack, this.ownerId);
    if (!stroke) return false;
    this.redraw();
    return true;
  }

  /** Restores the last undone stroke. */
  redo(): boolean {
    const stroke = this.board.redoLatest(this.redoStack);
    if (!stroke) return false;
    this.redraw();
    return true;
  }

  /** Fits the canvas CSS size into a stage element. */
  resizeToStage(stage: HTMLElement): void {
    this.board.fitToStage(stage);
  }

  /** Releases drawing state (canvas element owned by host). */
  destroy(): void {
    this.cancelStroke();
    this.strokes = [];
    this.redoStack = [];
  }

  /** Clears in-progress gesture fields. */
  private clearGesture(): void {
    this.drawing = false;
    this.mode = "none";
    this.strokeId = "";
    this.lastPoint = null;
    this.points = [];
    this.dragStart = null;
  }

  /** Builds a normalized point from a host pointer sample. */
  private pointFromSample(sample: PointerSample): { x: number; y: number; pressure?: number } {
    const point: { x: number; y: number; pressure?: number } = {
      x: clamp01(sample.x),
      y: clamp01(sample.y),
    };
    if (sample.pressure != null && Number.isFinite(sample.pressure)) {
      point.pressure = clamp01(sample.pressure);
    }
    return point;
  }

  /** Commits a one-shot segment (fill / shape) and redraws. */
  private commitInstantSegment(segment: Record<string, unknown>, strokeId?: string): void {
    this.redoStack = [];
    const id = strokeId || `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    this.board.appendSegment(this.strokes, this.ownerId, id, segment, this.activeLayer, {
      channel: "color",
    });
    this.redraw();
  }

  /** Builds gradient / line / rect / ellipse segment from drag endpoints. */
  private buildDragSegment(
    start: { x: number; y: number },
    end: { x: number; y: number }
  ): Record<string, unknown> | null {
    const tool = this.params.tool;
    if (tool === "gradient") {
      return {
        tool: "gradient",
        x1: start.x,
        y1: start.y,
        x2: end.x,
        y2: end.y,
        color: this.params.color,
        color2: this.params.color2,
      };
    }
    if (tool === "line") {
      return {
        tool: "line",
        x1: start.x,
        y1: start.y,
        x2: end.x,
        y2: end.y,
        color: this.params.color,
        size: this.params.size,
      };
    }
    if (tool === "rect" || tool === "ellipse") {
      return {
        tool,
        x1: start.x,
        y1: start.y,
        x2: end.x,
        y2: end.y,
        color: this.params.color,
        size: this.params.size,
        filled: this.params.filled,
      };
    }
    return null;
  }

  /** Appends one path-tool segment for the live stroke and presents. */
  private appendPathSegment(part: "start" | "mid" | "end"): void {
    if (!this.lastPoint || !this.points.length) return;
    const first = this.points[0];
    const last = this.points[this.points.length - 1];
    const segment = {
      x1: first.x,
      y1: first.y,
      x2: last.x,
      y2: last.y,
      color: this.params.color,
      size: this.params.size,
      tool: this.params.tool,
      strokePart: part,
      simulatePressure: this.points.every((p) => p.pressure == null),
      points: this.points.map((p) => ({ ...p })),
    };
    let stroke = this.strokes.find(
      (s) => s.stroke_id === this.strokeId && s.owner_id === this.ownerId
    );
    if (!stroke) {
      stroke = this.board.appendSegment(
        this.strokes,
        this.ownerId,
        this.strokeId,
        segment,
        this.activeLayer,
        { channel: "color" }
      );
    } else {
      stroke.segments = [segment];
      stroke.layer_id = this.activeLayer;
    }
    this.presentLive();
  }

  /** Pushes stroke/layer arrays onto the board and redraws caches. */
  private syncBoard(): void {
    this.board.strokes = this.strokes;
    this.board.layersMeta = this.layers;
  }

  /** Live present during drawing; full redraw otherwise. */
  private presentLive(): void {
    this.syncBoard();
    if (this.board.rebuildLayerCaches && this.board.present) {
      this.board.rebuildLayerCaches(this.strokes, this.layers);
      this.board.present();
      return;
    }
    this.board.redraw(this.strokes, this.layers);
  }

  /** Full redraw of the document. */
  private redraw(): void {
    this.syncBoard();
    if (this.board.rebuildLayerCaches && this.board.present) {
      this.board.rebuildLayerCaches(this.strokes, this.layers);
      this.board.present();
      return;
    }
    this.board.redraw(this.strokes, this.layers);
  }
}

/** Clamps a number into the unit interval. */
function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}
