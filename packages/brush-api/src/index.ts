// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Replaceable brush-engine contract for the Web MVP.
 * Hosts depend only on this package; concrete engines live elsewhere.
 */

/** Normalized pointer sample in canvas space (0..1) plus device extras. */
export interface PointerSample {
  x: number;
  y: number;
  pressure?: number;
  tiltX?: number;
  tiltY?: number;
  pointerType?: string;
  buttons?: number;
  pointerId?: number;
  /** `PointerEvent.timeStamp`, milliseconds. Engines use it as the dab interval. */
  time?: number;
}

/**
 * Canvas composite operation used to blend a layer onto the stack below.
 * The strings are the Canvas 2D `globalCompositeOperation` values so no
 * translation table is needed in the engine; `source-over` is "normal".
 */
export type LayerBlendMode =
  | "source-over"
  | "multiply"
  | "screen"
  | "overlay"
  | "darken"
  | "lighten"
  | "color-dodge"
  | "color-burn"
  | "hard-light"
  | "soft-light"
  | "difference"
  | "exclusion"
  | "hue"
  | "saturation"
  | "color"
  | "luminosity"
  | "linear-burn"
  | "linear-dodge"
  | "darker-color"
  | "lighter-color";

/** Blend mode category for grouped subpanels. */
export type LayerBlendGroup = "normal" | "darken" | "lighten" | "contrast" | "compare" | "color";

/** Organizational color tag id on a layer (`0` = none, `1..=7` = red..purple). */
export type LayerTagColor = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

/** Blend modes offered by the UI, grouped for easy scanning, with Chinese labels. */
export const LAYER_BLEND_MODES: ReadonlyArray<{
  id: LayerBlendMode;
  label: string;
  group: LayerBlendGroup;
}> = [
  { id: "source-over", label: "正常", group: "normal" },
  { id: "darken", label: "变暗", group: "darken" },
  { id: "multiply", label: "正片叠底", group: "darken" },
  { id: "color-burn", label: "颜色加深", group: "darken" },
  { id: "linear-burn", label: "线性加深", group: "darken" },
  { id: "darker-color", label: "深色", group: "darken" },
  { id: "lighten", label: "变亮", group: "lighten" },
  { id: "screen", label: "滤色", group: "lighten" },
  { id: "color-dodge", label: "颜色减淡", group: "lighten" },
  { id: "linear-dodge", label: "线性减淡 (发光)", group: "lighten" },
  { id: "lighter-color", label: "浅色", group: "lighten" },
  { id: "overlay", label: "叠加", group: "contrast" },
  { id: "soft-light", label: "柔光", group: "contrast" },
  { id: "hard-light", label: "强光", group: "contrast" },
  { id: "difference", label: "差值", group: "compare" },
  { id: "exclusion", label: "排除", group: "compare" },
  { id: "hue", label: "色相", group: "color" },
  { id: "saturation", label: "饱和度", group: "color" },
  { id: "color", label: "颜色", group: "color" },
  { id: "luminosity", label: "明度", group: "color" },
];

/** Narrows an arbitrary string to a supported blend mode. */
export function isLayerBlendMode(value: unknown): value is LayerBlendMode {
  return LAYER_BLEND_MODES.some((mode) => mode.id === value);
}

/** Declared capabilities so the host can degrade UI. */
export interface BrushCapabilities {
  pressure: boolean;
  tilt: boolean;
  eraser: boolean;
  layers: boolean;
  undo: boolean;
  fill: boolean;
  shapes: boolean;
  eyedropper: boolean;
  /** Layer groups (organisational containers with inherited visibility). */
  groups: boolean;
  /** Per-layer blend modes beyond "normal". */
  blend: boolean;
  /** Per-layer masks the user can paint into. */
  masks: boolean;
}

/** Still-board tool ids the core understands. */
export type BrushTool =
  | "brush"
  | "eraser"
  | "fill"
  | "gradient"
  | "line"
  | "rect"
  | "ellipse"
  | "eyedropper"
  | "selectRect"
  | "selectLasso"
  | "selectWand";

/** How the next selection gesture combines with the current document selection. */
export type SelectionMode = "replace" | "add" | "subtract" | "intersect";

/** One closed selection boundary loop in document pixels. */
export type SelectionLoop = { x: number; y: number }[];

/**
 * Serializable brush preset; the minimum field set a `.abcbru` file must carry.
 *
 * `presetId` names the engine-side `.myb` preset (for example `classic/pen`).
 * It is the only thing that changes how a dab is computed: the UI no longer
 * carries per-brush shaping knobs, so a preset switch means a real brush switch.
 */
export interface BrushPreset {
  id: string;
  label: string;
  tool: BrushTool;
  /** Engine preset key (`.myb` name). Missing means the core default. */
  presetId?: string;
  /** Material Symbols ligature or Lucide icon key used by the UI. */
  icon?: string;
  previewPath?: string;
}

/** Serializable brush parameter bag (maps toward .abcbru later). */
export interface BrushParams {
  color: string;
  /** Secondary color for gradient (bg). */
  color2: string;
  size: number;
  tool: BrushTool;
  /** Whether rect/ellipse are filled. */
  filled: boolean;
  /** Engine preset key of the active brush; undefined means the core default. */
  presetId?: string;
  /** Stroke alpha in the unit interval applied to every dab (1 = opaque). */
  opacity?: number;
  /**
   * Per-channel colour distance for the fill bucket and the magic wand.
   * 1 matches almost the same colour; 255 matches any colour.
   */
  tolerance: number;
  /**
   * Fill and magic-wand sample source.
   * `false` or omitted reads the current layer. `true` reads every visible layer.
   */
  sampleAllLayers?: boolean;
}

/** Layer row shown in the still UI. */
export interface LayerInfo {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  /** Layer opacity in the unit interval (1 = fully opaque). */
  opacity: number;
  /** Paint layer or organisational group. */
  kind: "paint" | "group";
  /** Owning group id; empty for root layers. */
  parentId: string;
  /** How this layer composites onto the stack below. */
  blend: LayerBlendMode;
  /** Whether a paintable mask is attached (paint layers only). */
  maskEnabled: boolean;
  /** Whether painting/fills preserve existing per-pixel alpha. */
  alphaLock?: boolean;
  /** Whether effective alpha is clipped to the nearest non-clipping layer below. */
  clipping?: boolean;
  /** Whether fill / magic-wand sample this layer as their boundary reference. */
  reference?: boolean;
  /** Organizational color tag (`0` = none, `1..=7` = red..purple). */
  tagColor?: LayerTagColor;
  /** Whether this layer is a guide layer visible on canvas but omitted during export. */
  excludeFromExport?: boolean;
}

/**
 * Serializable layer row inside a document snapshot.
 * Mirrors `LayerInfo` plus the fields the document format has to carry so a
 * reopened file matches what the user left behind.
 */
export interface LayerSnapshot {
  id: string;
  name: string;
  kind: "paint" | "group";
  /** Owning group id; empty for root layers. */
  parentId: string;
  visible: boolean;
  locked: boolean;
  /** Layer opacity in the unit interval (1 = fully opaque). */
  opacity: number;
  /** Paint order, ascending bottom → top. */
  order: number;
  /** How the layer composites onto the stack below (v1 addition). */
  blend?: LayerBlendMode;
  /** Whether a paintable mask is attached (v1 addition). */
  maskEnabled?: boolean;
  /** Optional per-layer pixels (transparent background, layer opacity excluded). */
  png?: string;
}

/**
 * Canvas view stored with the document. The engine never reads it; the host
 * writes it on save and applies it after open. Omitted on older packages.
 */
export interface DocumentView {
  /** CSS pixels per document pixel (1 = 100%). */
  scale: number;
  panX: number;
  panY: number;
  /** Clockwise rotation in radians. */
  rotation: number;
}

/**
 * Whole-document state an engine can round-trip through `.abccan`.
 *
 * `strokes` stays `unknown[]` on purpose: each engine owns its own stroke
 * representation, and the host only has to pass the array back untouched.
 * Engines that cannot re-render from data omit `strokes` and rely on `png`.
 */
export interface DocumentSnapshot {
  version: 1;
  width: number;
  height: number;
  background: string;
  activeLayerId: string;
  layers: LayerSnapshot[];
  /** Engine-private, JSON-safe stroke list. */
  strokes: unknown[];
  /** Last brush parameters, so the rail restores on reopen. */
  params?: BrushParams;
  /** Flattened pixels under the stroke stack (v0 opens); data URL PNG. */
  basePng?: string;
  /** Host-owned viewport. Engines must copy it through unchanged. */
  view?: DocumentView;
}

/**
 * Portable options for an engine. Canvas and stage handles stay on
 * `WebBrushEngineOptions` so this contract can cross a C ABI later.
 */
export interface BrushEngineOptions {
  width?: number;
  height?: number;
  background?: string;
}

/** Web shell options. `canvas` is the only place a DOM node enters construction. */
export interface WebBrushEngineOptions extends BrushEngineOptions {
  canvas: HTMLCanvasElement;
  /** Skip presenting the initial blank paper frame when an existing project will be imported immediately. */
  deferInitialFrame?: boolean;
  /**
   * New painting stack: transparent paper, white fill layer, empty layer selected.
   * Omitted keeps the legacy opaque-paper blank used by history replay of older works.
   */
  paintingStack?: boolean;
  /** New animation document: static background, animated layer, one frame. */
  animationStack?: boolean;
}

/**
 * Host-facing brush engine. Implementations must not import each other.
 */
export interface BrushEngine {
  readonly id: string;
  capabilities(): BrushCapabilities;
  setParams(params: Partial<BrushParams>): void;
  getParams(): BrushParams;
  beginStroke(sample: PointerSample): void;
  addSample(sample: PointerSample): void;
  endStroke(sample?: PointerSample): void;
  cancelStroke(): void;
  /**
   * Optional: mirror or rotate later paint copies around a session axis.
   * Centre is normalized 0..1. Angle 0 is a vertical axis, in radians.
   */
  setSymmetry?(settings: {
    enabled: boolean;
    mode: "axis" | "radial";
    cx: number;
    cy: number;
    angle: number;
    count: number;
  }): void;
  /**
   * Optional: after a freehand brush/eraser stroke pauses, ask the core to
   * redraw it as a recognized shape. The shell does not classify.
   * `perfect` snaps ellipses, rectangles, and triangles. Holds leave it false
   * so the drawn proportions stay until a second finger or Shift asks.
   */
  quickShapeHold?(snapAngle: boolean, perfect?: boolean): Promise<boolean> | boolean;
  /** Optional: drag a shape that `quickShapeHold` already locked. */
  quickShapeDrag?(sample: PointerSample, snapAngle: boolean, magnet15?: boolean): void;
  /** Optional: drop a locked shape and the open stroke. */
  quickShapeCancel?(): void;
  /** Optional: snap the locked shape to a circle, square, or equilateral triangle. */
  quickShapePerfect?(): void;
  /** Optional: JSON snapshot of the locked shape, nodes in normalized coordinates. */
  quickShapeSnapshot?(): Promise<string> | string;
  /** Optional: apply a JSON edit command and redraw the locked shape. */
  quickShapeApply?(command: string): Promise<boolean> | boolean;
  listLayers(): LayerInfo[];
  activeLayerId(): string;
  setActiveLayer(id: string): void;
  addLayer(name?: string): string;
  setLayerVisible(id: string, visible: boolean): void;
  /** Removes a paint layer and its content; refuses to remove the last layer. */
  deleteLayer(id: string): boolean;
  /** Renames a paint layer (blank names are ignored). */
  renameLayer(id: string, name: string): void;
  /** Sets layer opacity in the unit interval (0..1). */
  setLayerOpacity(id: string, opacity: number): void;
  /** Locks or unlocks a layer against painting. */
  setLayerLocked(id: string, locked: boolean): void;
  /** Moves a layer one step in paint order; delta +1 is toward the top. */
  moveLayer(id: string, delta: 1 | -1): boolean;
  /** Merges a layer into the paint layer directly below it. */
  mergeLayerDown(id: string): boolean;
  /**
   * Optional: merges a contiguous set of selected paint layers into the lowest
   * one, in a single undo step. Returns false when the ids are not mergeable.
   */
  mergeSelectedLayers?(ids: string[]): boolean;
  /** Erases all content on a layer while keeping the layer row. */
  clearLayer(id: string): boolean;
  /**
   * Optional: small PNG data URL previewing one layer's own pixels (no layer
   * opacity, transparent background) for the layer strip.
   * Returns null when the layer has no rendered pixels to show.
   */
  layerThumbnail?(id: string, maxSize?: number): string | null;

  // ── Layer structure (optional; hosts hide the UI when absent) ──

  /** Optional: adds an empty group above the stack and returns its id. */
  createGroup?(name?: string): string | null;
  /**
   * Optional: moves a layer under `parentId` ("" = root) and puts it on top of
   * that parent's children. Returns false for cycles or unknown ids.
   */
  setLayerParent?(id: string, parentId: string): boolean;
  /**
   * Optional: absolute placement for drag-and-drop. Puts `id` under `parentId`
   * at `index` among that parent's children (0 = bottom, length = top).
   * Returns false for cycles, unknown ids and the background layer.
   */
  insertLayer?(id: string, parentId: string, index: number): boolean;
  /**
   * Optional: moves several layers in one undo step. `ids` keep their relative
   * order and land as a contiguous block under `parentId` at `index`
   * (0 = bottom among the siblings that are not being moved).
   */
  moveLayers?(ids: string[], parentId: string, index: number): boolean;
  /** Optional: sets the composite operation used to blend this layer. */
  setLayerBlend?(id: string, blend: LayerBlendMode): void;
  /** Optional: attaches or removes a paintable mask on a paint layer. */
  setLayerMaskEnabled?(id: string, enabled: boolean): void;
  /**
   * Optional: routes new strokes into the active layer's mask instead of its
   * pixels. Dark paint hides, the eraser reveals (canvas alpha semantics).
   */
  setMaskEditing?(enabled: boolean): void;
  /** Optional: whether new strokes currently target the mask channel. */
  isMaskEditing?(): boolean;

  undo(): boolean;
  redo(): boolean;
  /** Name of the edit the next undo would reverse, or null when the stack is empty. */
  peekUndoLabel?(): string | null;
  /** Optional: whether a document selection mask is active. */
  hasSelection?(): boolean;
  /** Optional: axis-aligned selection bounds in document pixels. */
  selectionBounds?(): { x: number; y: number; width: number; height: number } | null;
  /** Optional: closed boundary loops derived from the selection mask. */
  selectionOutline?(): SelectionLoop[] | null;
  /** Optional: A8 selection mask copy, or null when none. */
  selectionMask?(): Uint8Array | null;
  /** Optional: choose how the next selection gesture combines with the current one. */
  setSelectionMode?(mode: SelectionMode): void;
  /** Optional: select the whole canvas. */
  selectAll?(): boolean;
  /** Optional: invert the document selection. */
  invertSelection?(): boolean;
  /** Optional: clear the document selection. */
  clearSelection?(): boolean;
  /** Optional: copy the active layer's selected pixels into the session clipboard. */
  copySelection?(): boolean;
  /** Optional: copy the selection, then clear those pixels. The selection stays. */
  cutSelection?(): boolean;
  /** Optional: paste the session clipboard onto the active layer at the copied position. */
  pasteSelection?(): boolean;
  /** Optional: true when a copied selection can be pasted onto the current canvas. */
  hasSelectionClipboard?(): boolean;
  /**
   * Optional: select a screen-aligned rectangle.
   * `corners` are document fractions (0–1), four corners in order.
   */
  selectViewRect?(corners: { x: number; y: number }[]): boolean;
  /**
   * Optional: full document state for `.abccan` v1. Engines that only own a
   * bitmap leave this undefined and the host saves the composite instead.
   * `previews: false` skips per-layer PNGs, which autosave drafts never use.
   */
  exportSnapshot?(opts?: { previews?: boolean }): Promise<DocumentSnapshot>;
  /** Optional counterpart of `exportSnapshot`; must rebuild layers and strokes. */
  importSnapshot?(snap: DocumentSnapshot): Promise<void>;
  destroy(): void;
}

/**
 * Web-only surface. Stage resize and bitmap import/export stay in the browser;
 * the portable `BrushEngine` methods do not mention DOM types.
 */
export interface WebBrushEngine extends BrushEngine {
  /** Sizes the backing store to the stage element. */
  resizeToStage(stage: HTMLElement): void;
  /** Exports the current frame as PNG. Onion skin is preview-only and is left out. */
  exportComposite(opts?: { maxWidth?: number }): Promise<Blob>;
  /** Exports one animation frame as PNG without changing the current frame. Onion skin is left out. */
  exportFrameAt?(frame: number): Promise<Blob>;
  /** Replaces the document with a flattened bitmap (v0 open); strokes/layers are not restored. */
  importComposite(blob: Blob): Promise<void>;
  /** Writes the open layer stack as a PSD. Absent when the engine has no document. */
  exportPsd?(): Promise<Uint8Array>;
}

/** Factory signature used by the web shell to swap engines. */
export type CreateBrushEngine = (
  options: WebBrushEngineOptions,
) => WebBrushEngine | Promise<WebBrushEngine>;

/** Known engine ids. `core` is the Rust document and the only shipped path. */
export type BrushEngineId = "core" | "stub";

/** Default brush params for new engines / hosts. */
export const DEFAULT_BRUSH_PARAMS: BrushParams = {
  color: "#111827",
  color2: "#ffffff",
  size: 8,
  tool: "brush",
  filled: true,
  tolerance: 32,
  sampleAllLayers: false,
};
