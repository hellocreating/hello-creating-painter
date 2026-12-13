/**
 * BrushEngine adapter over inkmesh DrawingBoard (local only, adapter = null).
 * Supports path brushes plus fill / gradient / line / shapes / eyedropper.
 */

import type {
  BrushCapabilities,
  BrushDynamics,
  WebBrushEngine,
  WebBrushEngineOptions,
  BrushParams,
  BrushTool,
  DocumentSnapshot,
  LayerBlendMode,
  LayerInfo,
  LayerSnapshot,
  PointerSample,
} from "@hcp/brush-api";
import { DEFAULT_BRUSH_PARAMS, isLayerBlendMode } from "@hcp/brush-api";
import { installLayerBlend } from "./layer-blend";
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
  /** Canvas composite operation for this layer; missing means normal. */
  blend?: string;
  mask_enabled?: boolean;
  mask_inverted?: boolean;
};

type InkStroke = {
  stroke_id: string;
  owner_id: string;
  layer_id: string;
  active?: boolean;
  segments: Record<string, unknown>[];
};

/**
 * Restorable document state for structural undo steps.
 *
 * `strokes` is a shallow copy: committed stroke objects are treated as
 * immutable (merge copies instead of mutating), so only the `active` flag can
 * differ between two snapshots. Flags are stored as a parallel boolean array —
 * one byte per stroke instead of a Set entry — because a long session can hold
 * a lot of these snapshots.
 */
type StructuralSnapshot = {
  layers: InkLayer[];
  strokes: InkStroke[];
  activeFlags: boolean[];
  activeLayer: string;
  maskEditing: boolean;
};

/** One undoable edit; strokes and layer edits share one ordered history. */
type HistoryEntry =
  | { kind: "stroke"; stroke: InkStroke; label: string }
  | { kind: "structure"; snapshot: StructuralSnapshot; label: string };

type DrawingBoardLike = {
  logicalWidth: number;
  logicalHeight: number;
  strokes: InkStroke[];
  layersMeta: InkLayer[];
  canvas?: HTMLCanvasElement;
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
  exportBlob?: (maxWidth?: number, mimeType?: string, quality?: number) => Promise<Blob>;
  _getLayerCache?: (layerId: string) => { canvas: HTMLCanvasElement };
  /** Public facade over the layer cache, used for thumbnails. */
  getLayerCacheCanvas?: (layerId: string) => HTMLCanvasElement | null;
  _clearLayerCache?: (layerId: string) => unknown;
  /** Creates the all-white mask buffer for a layer. */
  ensureMaskInitialized?: (layerId: string) => unknown;
};

type LayerModelLike = {
  coerce: (layers: InkLayer[]) => InkLayer[];
  normalize: (layer: InkLayer) => InkLayer;
  isGroupLayer: (layer: InkLayer | undefined) => boolean;
  isLayerLocked: (layers: InkLayer[], layerId: string) => boolean;
  resolveNewLayerParentId: (layers: InkLayer[], activeLayerId: string) => string;
  reparentChildren: (layers: InkLayer[], removedLayerId: string, newParentId: string) => void;
  /** Paintable target for a selection, resolving groups to their top child. */
  drawLayerId: (layers: InkLayer[], activeLayerId: string) => string;
};

const PATH_TOOLS = new Set<BrushTool>(["brush", "eraser", "glow", "spray"]);
const DRAG_TOOLS = new Set<BrushTool>(["gradient", "line", "rect", "ellipse"]);

/**
 * Flattens preset dynamics into segment fields the vendor renderer reads.
 * Taper flags are stored as 1/0 because the renderer does Number() on them.
 * Returns an empty object for presets without dynamics so segments stay lean.
 */
function dynamicsFields(dynamics: BrushDynamics | undefined): Record<string, unknown> {
  if (!dynamics) return {};
  const fields: Record<string, unknown> = {};
  if (dynamics.thinning != null) fields.thinning = dynamics.thinning;
  if (dynamics.smoothing != null) fields.smoothing = dynamics.smoothing;
  if (dynamics.streamline != null) fields.streamline = dynamics.streamline;
  if (dynamics.opacity != null) fields.opacity = dynamics.opacity;
  if (dynamics.hardness != null) fields.hardness = dynamics.hardness;
  if (dynamics.flow != null) fields.flow = dynamics.flow;
  if (dynamics.spacing != null) fields.spacing = dynamics.spacing;
  if (dynamics.randomJitter != null) fields.randomJitter = dynamics.randomJitter;
  if (dynamics.taperStart != null) fields.taperStart = dynamics.taperStart ? 1 : 0;
  if (dynamics.taperEnd != null) fields.taperEnd = dynamics.taperEnd ? 1 : 0;
  return fields;
}

/**
 * Creates the ink-backed brush engine after vendor scripts are loaded.
 */
export async function createInkBrushEngine(options: WebBrushEngineOptions): Promise<WebBrushEngine> {
  await loadInkVendor();
  return new InkBrushEngine(options);
}

class InkBrushEngine implements WebBrushEngine {
  readonly id = "ink";

  private readonly board: DrawingBoardLike;
  private readonly layerModel: LayerModelLike;
  private readonly ownerId = "local";
  private strokes: InkStroke[] = [];
  private layers: InkLayer[] = [];
  /** Undo history: committed strokes and layer edits, in chronological order. */
  private history: HistoryEntry[] = [];
  /** Redo side of the same history; any new edit empties it. */
  private future: HistoryEntry[] = [];
  private activeLayer = "l_default";
  private params: BrushParams = { ...DEFAULT_BRUSH_PARAMS };
  private drawing = false;
  private mode: "path" | "drag" | "none" = "none";
  /** When true, new strokes are written into the active layer's mask. */
  private maskEditing = false;
  private strokeId = "";
  private lastPoint: { x: number; y: number; pressure?: number } | null = null;
  private points: { x: number; y: number; pressure?: number }[] = [];
  private dragStart: { x: number; y: number } | null = null;
  /** Flattened bitmap under strokes after v0 open / import. */
  private baseBitmap: ImageBitmap | null = null;
  private readonly hostCanvas: HTMLCanvasElement;
  /** Document paper colour; the compositor fills it behind every layer. */
  private readonly background: string;

  /**
   * Wraps a canvas with DrawingBoard and a coerced default layer stack.
   */
  constructor(options: WebBrushEngineOptions) {
    this.hostCanvas = options.canvas;
    const w = window as unknown as {
      DrawingBoard: new (canvas: HTMLCanvasElement, opts: object) => DrawingBoardLike;
      LayerModel: LayerModelLike;
    };
    if (!w.DrawingBoard || !w.LayerModel) {
      throw new Error("ink globals missing; call loadInkVendor() first");
    }
    installLayerBlend();
    this.layerModel = w.LayerModel;
    this.background = options.background || "#ffffff";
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
      groups: true,
      blend: true,
      masks: true,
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
    const target = this.drawTargetLayer();
    if (this.layerModel.isLayerLocked(this.layers, target) && this.params.tool !== "eyedropper") {
      return;
    }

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
      // A finished stroke invalidates redo; a cancelled one must not, so the
      // redo history survives multi-finger gesture taps that begin a stroke.
      if (stroke) this.pushStrokeHistory(stroke);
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

  /**
   * Lists layers for the still UI, bottom → top, including groups.
   * Groups are containers only: they carry visibility/lock for their children
   * and are never a paint target themselves.
   */
  listLayers(): LayerInfo[] {
    return this.userLayers().map((l) => ({
      id: l.layer_id,
      name: l.name,
      visible: l.visible !== false,
      locked: Boolean(l.locked),
      opacity: clamp01(Number(l.opacity != null ? l.opacity : 255) / 255),
      kind: l.kind === "group" ? "group" : "paint",
      parentId: l.parent_id || "",
      blend: isLayerBlendMode(l.blend) ? l.blend : "source-over",
      maskEnabled: l.kind !== "group" && Boolean(l.mask_enabled),
    }));
  }

  /** Returns the paint target layer id. */
  activeLayerId(): string {
    return this.activeLayer;
  }

  /**
   * Small preview of one layer's own pixels for the layer strip.
   * Reuses the drawing board's per-layer cache, which is rebuilt on every
   * commit, so the thumbnail costs one downscale and no re-rendering.
   */
  layerThumbnail(id: string, maxSize = 96): string | null {
    if (!this.paintLayers().some((l) => l.layer_id === id)) return null;
    const source = this.board.getLayerCacheCanvas?.(id);
    if (!source || source.width === 0 || source.height === 0) return null;
    const scale = Math.min(1, maxSize / Math.max(source.width, source.height));
    const width = Math.max(1, Math.round(source.width * scale));
    const height = Math.max(1, Math.round(source.height * scale));
    const out = document.createElement("canvas");
    out.width = width;
    out.height = height;
    const ctx = out.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(source, 0, 0, width, height);
    return out.toDataURL("image/png");
  }

  /**
   * Selects which layer receives new strokes. Groups are selectable too: the
   * panel needs a selected group for its folder commands, and painting on a
   * group resolves to its top paint child in `drawTargetLayer()`.
   */
  setActiveLayer(id: string): void {
    if (this.layers.some((l) => l.layer_id === id && l.layer_id !== "l_background")) {
      this.activeLayer = id;
    }
  }

  /**
   * Appends a new paint layer above its siblings and selects it.
   * A selected group receives the layer as its top child, which is what the
   * layer panel's selected row implies.
   */
  addLayer(name?: string): string {
    this.recordStructure("新建图层");
    const id = `l_${Date.now().toString(36)}`;
    const parentId = this.layerModel.resolveNewLayerParentId(this.layers, this.activeLayer);
    const layer = this.layerModel.normalize({
      layer_id: id,
      name: name || `图层 ${this.paintLayers().length + 1}`,
      kind: "paint",
      parent_id: parentId,
      visible: true,
      opacity: 255,
      locked: false,
      order: this.nextOrder(parentId),
    });
    this.layers.push(layer);
    this.activeLayer = id;
    this.normalizeOrders();
    this.syncBoard();
    this.redraw();
    return id;
  }

  /** Adds an empty group above the root stack and selects it. */
  createGroup(name?: string): string {
    this.recordStructure("新建组");
    const id = `g_${Date.now().toString(36)}`;
    const groups = this.layers.filter((l) => l.kind === "group").length;
    this.layers.push(
      this.layerModel.normalize({
        layer_id: id,
        name: name || `组 ${groups + 1}`,
        kind: "group",
        parent_id: "",
        visible: true,
        opacity: 255,
        locked: false,
        order: this.nextOrder(""),
      }),
    );
    this.activeLayer = id;
    this.normalizeOrders();
    this.redraw();
    return id;
  }

  /**
   * Moves a layer under another parent ("" = root) and puts it on top of that
   * parent's children. Rejects unknown ids and cycles.
   */
  setLayerParent(id: string, parentId: string): boolean {
    const layer = this.layers.find((l) => l.layer_id === id);
    const parent = parentId ? this.layers.find((l) => l.layer_id === parentId) : null;
    if (!layer || (parentId && (!parent || parent.kind !== "group"))) return false;
    if (parentId && (parentId === id || this.isDescendant(parentId, id))) return false;
    if ((layer.parent_id || "") === (parentId || "")) return false;
    this.recordStructure("移动图层");
    layer.parent_id = parentId || "";
    this.normalizeOrders();
    this.redraw();
    return true;
  }

  /**
   * Absolute placement used by layer drag-and-drop: puts the layer under
   * `parentId` at `index` among that parent's children (0 = bottom).
   * Composing "reparent + nudge" would need several calls and could overshoot,
   * so one call sets both coordinates and renumbers once.
   */
  insertLayer(id: string, parentId: string, index: number): boolean {
    const layer = this.layers.find((l) => l.layer_id === id);
    const parent = parentId ? this.layers.find((l) => l.layer_id === parentId) : null;
    if (!layer || id === "l_background") return false;
    if (parentId && (!parent || parent.kind !== "group")) return false;
    if (parentId && (parentId === id || this.isDescendant(parentId, id))) return false;
    // A group can never land inside itself; the check above already covers the
    // direct case, this guards "drop into my own descendant" through the parent.
    this.recordStructure("移动图层");
    layer.parent_id = parentId || "";
    const siblings = this.childrenOf(layer.parent_id || "").filter(
      (item) => item.layer_id !== id,
    );
    const at = Math.max(0, Math.min(Math.round(index) || 0, siblings.length));
    siblings.splice(at, 0, layer);
    // Temporary indexes decide the order `normalizeOrders` renumbers from.
    siblings.forEach((item, position) => {
      item.order = position;
    });
    this.normalizeOrders();
    this.redraw();
    return true;
  }

  /**
   * Moves several layers in one undo step, keeping their relative order.
   * `index` counts siblings under `parentId` after the moved layers are
   * removed (0 = bottom). Background layers, cycles, and children of a group
   * that is also moving are skipped. Already sitting in that slot, or nothing
   * left to move, does not record history.
   */
  moveLayers(ids: string[], parentId: string, index: number): boolean {
    const parent = parentId ? this.layers.find((l) => l.layer_id === parentId) : null;
    if (parentId && (!parent || parent.kind !== "group")) return false;
    const idSet = new Set(ids);
    const candidates = this.userLayers()
      .filter((layer) => idSet.has(layer.layer_id) && layer.layer_id !== "l_background")
      .filter((layer) => !parentId || (parentId !== layer.layer_id && !this.isDescendant(parentId, layer.layer_id)));
    const candidateIds = new Set(candidates.map((layer) => layer.layer_id));
    // A selected child of a selected group stays inside that group.
    const moving = candidates
      .filter((layer) => {
        let cursor = layer.parent_id || "";
        while (cursor) {
          if (candidateIds.has(cursor)) return false;
          cursor = this.layers.find((item) => item.layer_id === cursor)?.parent_id || "";
        }
        return true;
      })
      .sort((a, b) => (a.order || 0) - (b.order || 0));
    if (!moving.length) return false;
    const movingIds = new Set(moving.map((layer) => layer.layer_id));
    const siblings = this.childrenOf(parentId || "").filter((item) => !movingIds.has(item.layer_id));
    const at = Math.max(0, Math.min(Math.round(index) || 0, siblings.length));
    const sameParent = moving.every((layer) => (layer.parent_id || "") === (parentId || ""));
    if (sameParent) {
      const positions = this.childrenOf(parentId || "")
        .map((item, position) => (movingIds.has(item.layer_id) ? position : -1))
        .filter((position) => position >= 0);
      let alreadyThere = positions.length === moving.length && positions[0] === at;
      for (let i = 1; alreadyThere && i < positions.length; i += 1) {
        if (positions[i] !== positions[0] + i) alreadyThere = false;
      }
      // Same parent, same contiguous slot: don't push an empty undo step.
      if (alreadyThere) return true;
    }
    this.recordStructure("移动图层");
    for (const layer of moving) layer.parent_id = parentId || "";
    siblings.splice(at, 0, ...moving);
    siblings.forEach((item, position) => {
      item.order = position;
    });
    this.normalizeOrders();
    this.redraw();
    return true;
  }

  /** Sets the layer's composite operation; unknown modes fall back to normal. */
  setLayerBlend(id: string, blend: LayerBlendMode): void {
    const layer = this.layers.find((l) => l.layer_id === id);
    if (!layer || layer.kind === "group") return;
    const next = isLayerBlendMode(blend) ? blend : "source-over";
    if (layer.blend === next) return;
    this.recordStructure("混合模式");
    layer.blend = next;
    this.redraw();
  }

  /**
   * Attaches or removes the layer mask. Attaching creates an all-white mask
   * (everything visible); removing leaves the layer pixels untouched.
   */
  setLayerMaskEnabled(id: string, enabled: boolean): void {
    const layer = this.layers.find((l) => l.layer_id === id);
    if (!layer || layer.kind === "group") return;
    if (Boolean(layer.mask_enabled) === enabled) return;
    this.recordStructure("蒙版");
    layer.mask_enabled = enabled;
    if (enabled) this.board.ensureMaskInitialized?.(id);
    if (!enabled && this.activeLayer === id) this.maskEditing = false;
    this.redraw();
  }

  /**
   * Routes new strokes into the active layer's mask. Enabling also attaches a
   * mask when the active layer has none, so the toggle never appears to do
   * nothing; the mask is painted black-to-hide / eraser-to-reveal.
   */
  setMaskEditing(enabled: boolean): void {
    const layer = this.layers.find((l) => l.layer_id === this.drawTargetLayer());
    if (enabled && (!layer || layer.kind === "group")) return;
    if (enabled && layer && !layer.mask_enabled) this.setLayerMaskEnabled(layer.layer_id, true);
    this.maskEditing = enabled;
  }

  /** Whether new strokes currently target the mask channel. */
  isMaskEditing(): boolean {
    return this.maskEditing;
  }

  /** Toggles layer visibility and redraws. */
  setLayerVisible(id: string, visible: boolean): void {
    const layer = this.layers.find((l) => l.layer_id === id);
    if (!layer) return;
    if ((layer.visible !== false) === visible) return;
    this.recordStructure("图层显隐");
    layer.visible = visible;
    this.syncBoard();
    this.redraw();
  }

  /**
   * Deletes a layer or group.
   * A group is dissolved: its children move up to the group's own parent and
   * keep their strokes. Paint layers are removed with their strokes, and the
   * document always keeps at least one paint layer.
   */
  deleteLayer(id: string): boolean {
    const layer = this.layers.find((l) => l.layer_id === id);
    if (!layer || id === "l_background") return false;
    if (layer.kind === "group") {
      this.recordStructure("删除图层");
      this.layerModel.reparentChildren(this.layers, id, layer.parent_id || "");
      this.layers = this.layers.filter((l) => l.layer_id !== id);
      if (this.activeLayer === id) this.activeLayer = this.resolveActiveLayer("");
      this.normalizeOrders();
      this.redraw();
      return true;
    }
    if (this.paintLayers().length <= 1) return false;
    this.recordStructure("删除图层");
    this.layers = this.layers.filter((l) => l.layer_id !== id);
    this.strokes = this.strokes.filter((s) => s.layer_id !== id);
    if (this.activeLayer === id) {
      const remaining = this.paintLayers();
      this.activeLayer = remaining[remaining.length - 1]?.layer_id || "l_default";
    }
    this.activeLayer = this.resolveActiveLayer(this.activeLayer);
    this.normalizeOrders();
    this.redraw();
    return true;
  }

  /** Renames a layer; blank names are ignored. */
  renameLayer(id: string, name: string): void {
    const layer = this.layers.find((l) => l.layer_id === id);
    const trimmed = name.trim();
    if (!layer || !trimmed || layer.name === trimmed) return;
    this.recordStructure("重命名图层");
    layer.name = trimmed;
  }

  /** Sets layer opacity (0..1) and repaints. */
  setLayerOpacity(id: string, opacity: number): void {
    const layer = this.layers.find((l) => l.layer_id === id);
    if (!layer) return;
    const next = Math.round(clamp01(opacity) * 255);
    if (layer.opacity === next) return;
    this.recordStructure("不透明度");
    layer.opacity = next;
    this.redraw();
  }

  /** Locks or unlocks a layer against painting. */
  setLayerLocked(id: string, locked: boolean): void {
    const layer = this.layers.find((l) => l.layer_id === id);
    if (!layer) return;
    if (layer.locked === locked) return;
    this.recordStructure("锁定图层");
    layer.locked = locked;
  }

  /**
   * Moves a layer one step among its siblings; +1 is toward the top.
   * Groups move like paint layers, and moving below/above never changes the
   * parent — use `setLayerParent` for that.
   */
  moveLayer(id: string, delta: 1 | -1): boolean {
    const layer = this.layers.find((l) => l.layer_id === id);
    if (!layer) return false;
    const siblings = this.siblings(id);
    const index = siblings.findIndex((l) => l.layer_id === id);
    const target = index + delta;
    if (index < 0 || target < 0 || target >= siblings.length) return false;
    this.recordStructure("移动图层");
    const currentOrder = siblings[index].order || index;
    siblings[index].order = siblings[target].order || target;
    siblings[target].order = currentOrder;
    this.normalizeOrders();
    this.redraw();
    return true;
  }

  /**
   * Merges a paint layer into the paint layer directly below it in the same
   * group. Strokes move onto the lower layer and the upper layer's opacity is
   * folded into each segment so the visual result stays stable.
   *
   * Merged strokes are rebuilt as copies rather than mutated in place: undo
   * restores the pre-merge snapshot by reference, so the originals must keep
   * their old layer id and opacity.
   */
  mergeLayerDown(id: string): boolean {
    const upper = this.layers.find((l) => l.layer_id === id);
    if (!upper || upper.kind === "group") return false;
    const siblings = this.siblings(id);
    const index = siblings.findIndex((l) => l.layer_id === id);
    if (index <= 0) return false;
    const lower = siblings[index - 1];
    if (lower.kind === "group") return false;
    this.recordStructure("向下合并");
    const alpha = clamp01(Number(upper.opacity != null ? upper.opacity : 255) / 255);
    const upperStrokes = this.strokes.filter((s) => s.layer_id === upper.layer_id);
    const lowerStrokes = this.strokes.filter((s) => s.layer_id === lower.layer_id);
    const others = this.strokes.filter(
      (s) => s.layer_id !== upper.layer_id && s.layer_id !== lower.layer_id,
    );
    const mergedStrokes = upperStrokes.map((stroke) => ({
      ...stroke,
      layer_id: lower.layer_id,
      segments:
        alpha >= 1
          ? stroke.segments
          : stroke.segments.map((segment) => {
              const prev = Number(segment.opacity);
              return { ...segment, opacity: (Number.isFinite(prev) ? prev : 1) * alpha };
            }),
    }));

    // Keep merged strokes above the lower layer's existing ones.
    this.strokes = [...others, ...lowerStrokes, ...mergedStrokes];
    this.layers = this.layers.filter((l) => l.layer_id !== upper.layer_id);
    this.activeLayer = lower.layer_id;
    this.redraw();
    return true;
  }

  /**
   * Erases all content on a paint layer while keeping the layer row.
   * For a group this clears every descendant paint layer, which is what "clear"
   * on a folder means in other still apps.
   */
  clearLayer(id: string): boolean {
    const layer = this.layers.find((l) => l.layer_id === id);
    if (!layer) return false;
    const targets =
      layer.kind === "group" ? this.descendantPaintIds(id) : [id];
    if (!targets.length) return false;
    if (!this.strokes.some((s) => targets.includes(s.layer_id))) return false;
    this.recordStructure("清空图层");
    this.strokes = this.strokes.filter((s) => !targets.includes(s.layer_id));
    for (const target of targets) this.board._clearLayerCache?.(target);
    this.redraw();
    return true;
  }

  /**
   * Undoes the newest edit — a stroke or a layer-structure change — in the
   * order they happened. Structure entries restore a whole captured state, so
   * a deleted layer comes back with its strokes instead of being re-created.
   */
  undo(): boolean {
    if (this.drawing) this.cancelStroke();
    const entry = this.history.pop();
    if (!entry) return false;
    if (entry.kind === "stroke") {
      // Already inactive: nothing to undo, put it back rather than losing it.
      if (entry.stroke.active === false) {
        this.history.push(entry);
        return false;
      }
      entry.stroke.active = false;
      this.future.push(entry);
      this.redraw();
      return true;
    }
    this.future.push({ kind: "structure", snapshot: this.captureStructure(), label: entry.label });
    this.restoreStructure(entry.snapshot);
    return true;
  }

  /** Redoes the newest undone edit, stroke or structure alike. */
  redo(): boolean {
    const entry = this.future.pop();
    if (!entry) return false;
    if (entry.kind === "stroke") {
      entry.stroke.active = true;
      this.history.push(entry);
      this.redraw();
      return true;
    }
    this.history.push({ kind: "structure", snapshot: this.captureStructure(), label: entry.label });
    this.restoreStructure(entry.snapshot);
    return true;
  }

  /** Fits the canvas CSS size into a stage element. */
  resizeToStage(stage: HTMLElement): void {
    this.board.fitToStage(stage);
  }

  /** Exports the visible composite via DrawingBoard.exportBlob or canvas toBlob. */
  async exportComposite(opts?: { maxWidth?: number }): Promise<Blob> {
    this.redraw();
    if (this.board.exportBlob) {
      return this.board.exportBlob(opts?.maxWidth, "image/png");
    }
    return new Promise((resolve, reject) => {
      this.hostCanvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("toBlob failed"))),
        "image/png",
      );
    });
  }

  /** Opens a flattened bitmap under future strokes (clears stroke stacks). */
  async importComposite(blob: Blob): Promise<void> {
    this.cancelStroke();
    this.strokes = [];
    this.history = [];
    this.future = [];
    if (this.baseBitmap) {
      this.baseBitmap.close();
      this.baseBitmap = null;
    }
    this.baseBitmap = await createImageBitmap(blob);
    this.redraw();
  }

  /**
   * Serializes the whole document for `.abccan` v1.
   * Strokes stay in the vendor's own segment shape; the host only has to pass
   * the array back, which keeps the format engine-private but replayable.
   */
  async exportSnapshot(opts?: { previews?: boolean }): Promise<DocumentSnapshot> {
    const withPreviews = opts?.previews !== false;
    const layers: LayerSnapshot[] = this.layers.map((layer) => {
      const kind = layer.kind === "group" ? "group" : "paint";
      const entry: LayerSnapshot = {
        id: layer.layer_id,
        name: layer.name,
        kind,
        parentId: layer.parent_id || "",
        visible: layer.visible !== false,
        locked: Boolean(layer.locked),
        opacity: clamp01(Number(layer.opacity != null ? layer.opacity : 255) / 255),
        order: layer.order || 0,
        blend: isLayerBlendMode(layer.blend) ? layer.blend : "source-over",
        maskEnabled: kind !== "group" && Boolean(layer.mask_enabled),
      };
      if (kind === "paint" && withPreviews) {
        const png = this.layerPreviewPng(layer.layer_id);
        if (png) entry.png = png;
      }
      return entry;
    });
    const snapshot: DocumentSnapshot = {
      version: 1,
      width: this.board.logicalWidth,
      height: this.board.logicalHeight,
      background: this.background,
      activeLayerId: this.activeLayer,
      layers,
      // Round-trip through JSON so the caller can never hand back a live reference.
      strokes: JSON.parse(JSON.stringify(this.strokes)) as unknown[],
      params: { ...this.params },
    };
    if (this.baseBitmap) snapshot.basePng = bitmapToDataUrl(this.baseBitmap);
    return snapshot;
  }

  /** Restores layers, strokes and params from a `.abccan` v1 snapshot. */
  async importSnapshot(snap: DocumentSnapshot): Promise<void> {
    this.cancelStroke();
    this.layers = this.layerModel.coerce(
      snap.layers.map((layer) => ({
        layer_id: layer.id,
        name: layer.name,
        kind: layer.kind,
        parent_id: layer.parentId || "",
        visible: layer.visible,
        locked: layer.locked,
        opacity: Math.round(clamp01(layer.opacity) * 255),
        order: layer.order,
        blend: isLayerBlendMode(layer.blend) ? layer.blend : "source-over",
        mask_enabled: Boolean(layer.maskEnabled) && layer.kind !== "group",
      })),
    );
    this.strokes = (snap.strokes || []).map((stroke) => stroke as InkStroke);
    // Rebuild undo from active strokes so reopen can still step back through them.
    this.history = this.strokes
      .filter((stroke) => stroke.active !== false)
      .map((stroke) => ({ kind: "stroke" as const, stroke, label: "笔画" }));
    this.future = [];
    this.maskEditing = false;
    this.normalizeOrders();
    if (snap.params) this.params = { ...this.params, ...snap.params };
    this.activeLayer = this.resolveActiveLayer(
      this.layerModel.drawLayerId?.(this.layers, snap.activeLayerId) || snap.activeLayerId,
    );
    if (this.baseBitmap) {
      this.baseBitmap.close();
      this.baseBitmap = null;
    }
    if (snap.basePng) {
      const blob = await (await fetch(snap.basePng)).blob();
      this.baseBitmap = await createImageBitmap(blob);
    }
    this.syncBoard();
    this.redraw();
  }

  /**
   * Layer pixels at a reduced size, for `.abccan` layer files.
   * Downscaled on purpose: strokes already rebuild the document, this PNG is a
   * preview/fallback and should not double the package size.
   */
  private layerPreviewPng(layerId: string, maxEdge = 768): string | null {
    const source = this.board.getLayerCacheCanvas?.(layerId);
    if (!source || source.width === 0 || source.height === 0) return null;
    const scale = Math.min(1, maxEdge / Math.max(source.width, source.height));
    const out = document.createElement("canvas");
    out.width = Math.max(1, Math.round(source.width * scale));
    out.height = Math.max(1, Math.round(source.height * scale));
    const ctx = out.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(source, 0, 0, out.width, out.height);
    return out.toDataURL("image/png");
  }

  /** Releases drawing state (canvas element owned by host). */
  destroy(): void {
    this.cancelStroke();
    this.strokes = [];
    this.history = [];
    this.future = [];
    if (this.baseBitmap) {
      this.baseBitmap.close();
      this.baseBitmap = null;
    }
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

  /**
   * Records a committed stroke as one undo step.
   * Repeated commits of the same stroke (drag tools appending a second segment
   * to an existing stroke id) must not stack duplicate history entries.
   */
  private pushStrokeHistory(stroke: InkStroke): void {
    const last = this.history[this.history.length - 1];
    if (last?.kind === "stroke" && last.stroke === stroke) return;
    this.history.push({ kind: "stroke", stroke, label: "笔画" });
    this.future = [];
  }

  /** Captures the pre-edit document so one structural change is one undo step. */
  private recordStructure(label: string): void {
    this.history.push({ kind: "structure", snapshot: this.captureStructure(), label });
    this.future = [];
  }

  /** Name of the edit the next undo would reverse. */
  peekUndoLabel(): string | null {
    return this.history[this.history.length - 1]?.label ?? null;
  }

  /**
   * Snapshots layers (deep), stroke identity (shallow) and the active flags.
   * Stroke objects are immutable once committed, so the array copy is enough to
   * put a deleted or merged layer's strokes back exactly as they were.
   */
  private captureStructure(): StructuralSnapshot {
    return {
      layers: this.layers.map((layer) => ({ ...layer })),
      strokes: this.strokes.slice(),
      activeFlags: this.strokes.map((stroke) => stroke.active !== false),
      activeLayer: this.activeLayer,
      maskEditing: this.maskEditing,
    };
  }

  /** Restores a captured state and repaints; mask buffers are re-seeded. */
  private restoreStructure(snapshot: StructuralSnapshot): void {
    this.layers = snapshot.layers.map((layer) => ({ ...layer }));
    this.strokes = snapshot.strokes.slice();
    this.strokes.forEach((stroke, index) => {
      stroke.active = snapshot.activeFlags[index] !== false;
    });
    this.activeLayer = snapshot.activeLayer;
    this.maskEditing = snapshot.maskEditing;
    for (const layer of this.layers) {
      if (layer.kind !== "group" && layer.mask_enabled) {
        this.board.ensureMaskInitialized?.(layer.layer_id);
      }
    }
    this.syncBoard();
    this.redraw();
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
    const id = strokeId || `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const stroke = this.board.appendSegment(
      this.strokes,
      this.ownerId,
      id,
      segment,
      this.drawTargetLayer(),
      { channel: this.strokeChannel() },
    );
    this.pushStrokeHistory(stroke);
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
    const channel = this.strokeChannel();
    const target = this.drawTargetLayer();
    const segment = {
      x1: first.x,
      y1: first.y,
      x2: last.x,
      y2: last.y,
      // Mask paint is black-to-hide; the eraser still reveals via the channel.
      color: channel === "mask" ? "#000000" : this.params.color,
      size: this.params.size,
      tool: this.params.tool,
      strokePart: part,
      // Missing pressure stays a constant. Speed must not fill in pressure;
      // a brush preset can map speed itself.
      simulatePressure: false,
      points: this.points.map((p) => ({ ...p })),
      ...dynamicsFields(this.params.dynamics),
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
        target,
        { channel }
      );
    } else {
      stroke.segments = [segment];
      stroke.layer_id = target;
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
      this.paintBaseIntoLayerCache();
      this.board.present();
      return;
    }
    this.board.redraw(this.strokes, this.layers);
    this.paintBaseOntoHost();
  }

  /** Full redraw of the document. */
  private redraw(): void {
    this.syncBoard();
    if (this.board.rebuildLayerCaches && this.board.present) {
      this.board.rebuildLayerCaches(this.strokes, this.layers);
      this.paintBaseIntoLayerCache();
      this.board.present();
      return;
    }
    this.board.redraw(this.strokes, this.layers);
    this.paintBaseOntoHost();
  }

  /**
   * Draws the imported base bitmap behind baked layer pixels so present() keeps it.
   */
  private paintBaseIntoLayerCache(): void {
    if (!this.baseBitmap || !this.board._getLayerCache) return;
    const entry = this.board._getLayerCache(this.activeLayer);
    if (!entry?.canvas) return;
    const ctx = entry.canvas.getContext("2d");
    if (!ctx) return;
    ctx.save();
    ctx.globalCompositeOperation = "destination-over";
    ctx.drawImage(this.baseBitmap, 0, 0, this.board.logicalWidth, this.board.logicalHeight);
    ctx.restore();
  }

  /** Fallback when layer caches are unavailable: stamp base under current canvas. */
  private paintBaseOntoHost(): void {
    if (!this.baseBitmap) return;
    const ctx = this.hostCanvas.getContext("2d");
    if (!ctx) return;
    ctx.save();
    ctx.globalCompositeOperation = "destination-over";
    ctx.drawImage(this.baseBitmap, 0, 0, this.board.logicalWidth, this.board.logicalHeight);
    ctx.restore();
  }

  /** Returns paint layers sorted bottom → top by paint order. */
  private paintLayers(): InkLayer[] {
    return this.layers
      .filter((l) => l.layer_id !== "l_background" && l.kind !== "group")
      .sort((a, b) => (a.order || 0) - (b.order || 0));
  }

  /** Every layer the panel shows (groups included), bottom → top by order. */
  private userLayers(): InkLayer[] {
    return this.layers
      .filter((l) => l.layer_id !== "l_background")
      .slice()
      .sort((a, b) => (a.order || 0) - (b.order || 0));
  }

  /** Layers sharing `id`'s parent, bottom → top; the set `moveLayer` swaps in. */
  private siblings(id: string): InkLayer[] {
    const layer = this.layers.find((l) => l.layer_id === id);
    const parentId = layer?.parent_id || "";
    return this.userLayers().filter((l) => (l.parent_id || "") === parentId);
  }

  /** Order value that puts a new child on top of its parent's children. */
  private nextOrder(parentId: string): number {
    return (
      this.layers
        .filter((l) => (l.parent_id || "") === (parentId || ""))
        .reduce((max, l) => Math.max(max, l.order || 0), 0) + 1
    );
  }

  /** True when `candidateId` sits anywhere below `ancestorId` in the tree. */
  private isDescendant(candidateId: string, ancestorId: string): boolean {
    let current = this.layers.find((l) => l.layer_id === candidateId);
    while (current && current.parent_id) {
      if (current.parent_id === ancestorId) return true;
      const parentId: string = current.parent_id;
      current = this.layers.find((l) => l.layer_id === parentId);
    }
    return false;
  }

  /** Ids of every paint layer inside a group, at any depth. */
  private descendantPaintIds(groupId: string): string[] {
    return this.layers
      .filter((l) => l.kind !== "group" && this.isDescendant(l.layer_id, groupId))
      .map((l) => l.layer_id);
  }

  /** Paint target for the selection; a selected group resolves to its top child. */
  private drawTargetLayer(): string {
    return this.layerModel.drawLayerId(this.layers, this.activeLayer);
  }

  /** Channel for new strokes: the mask only when editing one that exists. */
  private strokeChannel(): "color" | "mask" {
    if (!this.maskEditing) return "color";
    const layer = this.layers.find((l) => l.layer_id === this.drawTargetLayer());
    return layer?.mask_enabled && layer.kind !== "group" ? "mask" : "color";
  }

  /** Rewrites the layer array so it mirrors tree order (parents before children). */
  private rebuildLayerArrayOrder(): void {
    const background = this.layers.filter((l) => l.layer_id === "l_background");
    const rest = this.userLayers().sort((a, b) => {
      const depth = this.layerDepth(a) - this.layerDepth(b);
      return depth !== 0 ? depth : (a.order || 0) - (b.order || 0);
    });
    this.layers = [...background, ...rest];
  }

  /**
   * Assigns globally increasing `order` values in tree order: a group's
   * children get lower orders than the group row itself, so the panel (parent
   * row above its children) and the vendor compositor (sorts by `order` and
   * ignores the group boundary) agree on stacking.
   */
  private normalizeOrders(): void {
    let next = 1;
    const assign = (layer: InkLayer): void => {
      if (layer.kind === "group") {
        this.childrenOf(layer.layer_id).forEach(assign);
      }
      layer.order = next;
      next += 1;
    };
    this.rootLayers().forEach(assign);
    this.rebuildLayerArrayOrder();
  }

  /** Direct children of a group, bottom → top. */
  private childrenOf(groupId: string): InkLayer[] {
    return this.userLayers().filter((l) => (l.parent_id || "") === groupId);
  }

  /** Root-level layers (no parent), bottom → top. */
  private rootLayers(): InkLayer[] {
    return this.userLayers().filter((l) => !l.parent_id);
  }

  /** Nesting depth of a layer (0 = root), used for stable ordering. */
  private layerDepth(layer: InkLayer): number {
    let depth = 0;
    let current: InkLayer | undefined = layer;
    while (current?.parent_id) {
      depth += 1;
      const parentId: string = current.parent_id;
      current = this.layers.find((l) => l.layer_id === parentId);
    }
    return depth;
  }

  /** Keeps the active layer pointing at an existing paint layer. */
  private resolveActiveLayer(id: string): string {
    const paints = this.paintLayers();
    if (paints.some((l) => l.layer_id === id)) return id;
    return paints[paints.length - 1]?.layer_id || "l_default";
  }
}

/** Clamps a number into the unit interval. */
function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/**
 * Encodes a bitmap as a PNG data URL, capped at `maxEdge` so a snapshot does
 * not carry a full-resolution copy of a flattened import.
 */
function bitmapToDataUrl(bitmap: ImageBitmap, maxEdge = 1920): string {
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";
  ctx.drawImage(bitmap, 0, 0, width, height);
  return canvas.toDataURL("image/png");
}
