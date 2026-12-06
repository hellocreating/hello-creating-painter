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
}

/** Still-board tool ids aligned with inkmesh DrawingBoard segment tools. */
export type BrushTool =
  | "brush"
  | "eraser"
  | "glow"
  | "spray"
  | "fill"
  | "gradient"
  | "line"
  | "rect"
  | "ellipse"
  | "eyedropper";

/** Serializable brush parameter bag (maps toward .abcbru later). */
export interface BrushParams {
  color: string;
  /** Secondary color for gradient (bg). */
  color2: string;
  size: number;
  tool: BrushTool;
  /** Whether rect/ellipse are filled. */
  filled: boolean;
}

/** Layer row shown in the still UI. */
export interface LayerInfo {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
}

/** Options passed when creating an engine instance. */
export interface BrushEngineOptions {
  canvas: HTMLCanvasElement;
  width?: number;
  height?: number;
  background?: string;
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
  listLayers(): LayerInfo[];
  activeLayerId(): string;
  setActiveLayer(id: string): void;
  addLayer(name?: string): string;
  setLayerVisible(id: string, visible: boolean): void;
  undo(): boolean;
  redo(): boolean;
  resizeToStage(stage: HTMLElement): void;
  destroy(): void;
}

/** Factory signature used by the shell to swap engines. */
export type CreateBrushEngine = (options: BrushEngineOptions) => BrushEngine | Promise<BrushEngine>;

/** Known engine ids for the MVP switcher. */
export type BrushEngineId = "ink" | "stub";

/** Default brush params for new engines / hosts. */
export const DEFAULT_BRUSH_PARAMS: BrushParams = {
  color: "#111827",
  color2: "#ffffff",
  size: 8,
  tool: "brush",
  filled: true,
};
