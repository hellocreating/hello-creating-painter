/**
 * Canvas viewport shell.
 *
 * Zoom, pan and rotation are computed in `hcp-document`. This file only reads
 * the stage size and writes a CSS transform. CSS is the web's way of moving
 * the surface; the numbers themselves are shared with the other platforms.
 *
 * Scale convention: `scale` is absolute, in screen pixels per document pixel.
 * 100% zoom therefore means `scale === 1`, independent of the window size.
 *
 * Hot paths (pointer samples, pinch) avoid per-event wasm/JSON where the math
 * is already mirrored locally or batched into one command.
 */

import { view_command } from "../../../../packages/gallery/src/wasm/hcp_wasm.js";
import { shellScale } from "../shell-scale";

export type CanvasViewState = {
  /** Screen pixels per document pixel (1 = 100%). */
  scale: number;
  /** Surface centre offset from the stage centre, in stage pixels. */
  panX: number;
  panY: number;
  /** Clockwise rotation in radians. */
  rotation: number;
};

export type CanvasViewportOptions = {
  /** Element that fills the editor viewport (the flex centring parent). */
  stage: HTMLElement;
  /** Element that receives the CSS transform (canvas's parent). */
  surface: HTMLElement;
  /** Canvas whose backing-store size defines the document size. */
  canvas: HTMLCanvasElement;
  /** Called after every transform change with a copy of the state. */
  onChange?: (state: CanvasViewState) => void;
  minScale?: number;
  maxScale?: number;
  /** Minimum on-screen extent kept inside the stage when panning (CSS px). */
  minVisible?: number;
};

export type CanvasViewportHandle = {
  /** Current view state (copy). */
  state(): CanvasViewState;
  /** Resets to "fit the stage" with no pan or rotation. */
  fit(): void;
  /**
   * Fits a document-normalized rectangle into the stage.
   * Current rotation is kept; the rectangle's rotated bounds are what get fitted.
   */
  fitRect(a: { x: number; y: number }, b: { x: number; y: number }): void;
  /**
   * Re-reads the fit scale after the shell resized the surface, keeping the
   * absolute zoom level so a window resize does not silently zoom out.
   */
  refreshBase(): void;
  /** Multiplies the zoom, optionally keeping a client point anchored. */
  zoomBy(factor: number, anchor?: { clientX: number; clientY: number }): void;
  /** Sets an absolute zoom, optionally keeping a client point anchored. */
  setScale(scale: number, anchor?: { clientX: number; clientY: number }): void;
  /** Moves the view by a stage-pixel delta. */
  panBy(dx: number, dy: number): void;
  /** Sets the rotation in radians (clamped to a full turn). */
  setRotation(radians: number): void;
  /**
   * One pinch/pan/twist step as a single wasm command (avoids 3× round-trips).
   */
  pinchBy(change: {
    dx: number;
    dy: number;
    scale: number;
    rotation: number;
    clientX: number;
    clientY: number;
  }): void;
  /**
   * Replaces pan, zoom and rotation together (used when reopening a document).
   * Values are clamped the same way interactive changes are.
   */
  restore(state: CanvasViewState): void;
  /** Converts a client point to document-normalized 0..1 coordinates. */
  screenToCanvas(clientX: number, clientY: number): { x: number; y: number };
  /** Re-applies the current transform (after external layout changes). */
  apply(): void;
  /** Drops the transform and the change subscription. */
  destroy(): void;
  /** Clears the cached stage client rect (chrome show/hide, float rail). */
  invalidateLayout(): void;
};

const DEFAULT_MIN_SCALE = 0.02;
const DEFAULT_MAX_SCALE = 8;
const DEFAULT_MIN_VISIBLE = 80;

type RustView = {
  ok?: boolean;
  scale: number;
  panX: number;
  panY: number;
  rotation: number;
  fitScale: number;
  ratio: number;
  x?: number;
  y?: number;
};

/**
 * Creates the viewport controller for one canvas surface.
 */
export function createCanvasViewport(options: CanvasViewportOptions): CanvasViewportHandle {
  const { stage, surface, canvas } = options;
  const minScale = options.minScale ?? DEFAULT_MIN_SCALE;
  const maxScale = options.maxScale ?? DEFAULT_MAX_SCALE;
  const minVisible = options.minVisible ?? DEFAULT_MIN_VISIBLE;

  const view: CanvasViewState = { scale: 1, panX: 0, panY: 0, rotation: 0 };
  /** Fit scale at the last apply, so resizes can tell "fit" from "zoomed". */
  let lastFitScale = 0;
  /** Cached stage box; pan/zoom of the surface does not move the stage. */
  let stageBox: DOMRect | null = null;
  let pendingNotify: CanvasViewState | null = null;
  let notifyRaf = 0;

  /** Drops the cached stage rect (resize / chrome layout). */
  function invalidateStageBox(): void {
    stageBox = null;
  }

  /** Stage client rect; reused across pointer samples until layout changes. */
  function readStageBox(): DOMRect {
    if (!stageBox) stageBox = stage.getBoundingClientRect();
    return stageBox;
  }

  /** Window sizes the Rust view needs. The shell owns these measurements. */
  function metrics(): Record<string, number> {
    return {
      stageW: stage.clientWidth,
      stageH: stage.clientHeight,
      surfaceW: surface.offsetWidth,
      surfaceH: surface.offsetHeight,
      docW: Math.max(1, canvas.width),
      docH: Math.max(1, canvas.height),
      minScale,
      maxScale,
      minVisible,
    };
  }

  /** Asks Rust for the next view. The command carries the latest measurements. */
  function ask(command: Record<string, number | string>): RustView {
    const parsed = JSON.parse(view_command(JSON.stringify(view), JSON.stringify({ ...metrics(), ...command }))) as RustView;
    if (!parsed.ok) throw new Error("视图计算失败");
    return parsed;
  }

  /** Stores the Rust view and writes it as a CSS transform. */
  function adopt(next: RustView): void {
    view.scale = next.scale;
    view.panX = next.panX;
    view.panY = next.panY;
    view.rotation = next.rotation;
    lastFitScale = next.fitScale;
    surface.style.transform =
      `translate3d(${view.panX}px, ${view.panY}px, 0) ` +
      `rotate(${view.rotation}rad) scale(${next.ratio})`;
    // Coalesce chrome updates (zoom badge / brush ring) to one frame.
    pendingNotify = { ...view };
    if (!notifyRaf) {
      notifyRaf = requestAnimationFrame(() => {
        notifyRaf = 0;
        const snap = pendingNotify;
        pendingNotify = null;
        if (snap) options.onChange?.(snap);
      });
    }
  }

  /** Offset of a client point from the stage centre, in stage (layout) pixels. */
  function fromCenter(clientX: number, clientY: number): { x: number; y: number } {
    const rect = readStageBox();
    // Client coordinates and rects are post-shell-scale (visual); the view
    // math works in pre-scale stage pixels, so convert at the boundary.
    const inv = 1 / shellScale();
    return {
      x: (clientX - (rect.left + rect.width / 2)) * inv,
      y: (clientY - (rect.top + rect.height / 2)) * inv,
    };
  }

  /** Centre of the stage in client coordinates. */
  function stageCenter(): { clientX: number; clientY: number } {
    const rect = readStageBox();
    return { clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 };
  }

  window.addEventListener("resize", invalidateStageBox);
  // iOS URL bar / float chrome can move the stage without a window resize.
  window.visualViewport?.addEventListener("resize", invalidateStageBox);
  window.visualViewport?.addEventListener("scroll", invalidateStageBox);

  return {
    state(): CanvasViewState {
      return { ...view };
    },

    fit(): void {
      invalidateStageBox();
      adopt(ask({ op: "fit" }));
    },

    /** Zooms so the given document rectangle fills the stage, then centres it. */
    fitRect(a: { x: number; y: number }, b: { x: number; y: number }): void {
      invalidateStageBox();
      adopt(ask({ op: "fitRect", ax: a.x, ay: a.y, bx: b.x, by: b.y }));
    },

    refreshBase(): void {
      invalidateStageBox();
      adopt(ask({ op: "refresh", lastFit: lastFitScale }));
    },

    zoomBy(factor: number, anchor?: { clientX: number; clientY: number }): void {
      const point = anchor ?? stageCenter();
      const from = fromCenter(point.clientX, point.clientY);
      adopt(ask({ op: "zoomBy", factor, anchorX: from.x, anchorY: from.y }));
    },

    setScale(scale: number, anchor?: { clientX: number; clientY: number }): void {
      const point = anchor ?? stageCenter();
      const from = fromCenter(point.clientX, point.clientY);
      adopt(ask({ op: "setScale", scale, anchorX: from.x, anchorY: from.y }));
    },

    panBy(dx: number, dy: number): void {
      adopt(ask({ op: "panBy", dx, dy }));
    },

    setRotation(radians: number): void {
      adopt(ask({ op: "rotate", radians }));
    },

    pinchBy(change): void {
      const from = fromCenter(change.clientX, change.clientY);
      adopt(
        ask({
          op: "pinch",
          dx: change.dx,
          dy: change.dy,
          factor: change.scale,
          rotation: change.rotation,
          anchorX: from.x,
          anchorY: from.y,
        }),
      );
    },

    /** Applies a saved view after the surface has a real fit size. */
    restore(state: CanvasViewState): void {
      invalidateStageBox();
      adopt(ask({
        op: "restore",
        scale: state.scale,
        panX: state.panX,
        panY: state.panY,
        rotation: state.rotation,
      }));
    },

    /**
     * Local screen→document map (same math as Rust `screen_to_document`).
     * Pointer samples call this many times per frame; wasm JSON would dominate.
     */
    screenToCanvas(clientX: number, clientY: number): { x: number; y: number } {
      const from = fromCenter(clientX, clientY);
      const dx = from.x - view.panX;
      const dy = from.y - view.panY;
      const cos = Math.cos(-view.rotation);
      const sin = Math.sin(-view.rotation);
      const localX = dx * cos - dy * sin;
      const localY = dx * sin + dy * cos;
      const docW = Math.max(1, canvas.width) * view.scale;
      const docH = Math.max(1, canvas.height) * view.scale;
      return { x: 0.5 + localX / docW, y: 0.5 + localY / docH };
    },

    apply(): void {
      invalidateStageBox();
      adopt(ask({ op: "ratio" }));
    },

    destroy(): void {
      window.removeEventListener("resize", invalidateStageBox);
      window.visualViewport?.removeEventListener("resize", invalidateStageBox);
      window.visualViewport?.removeEventListener("scroll", invalidateStageBox);
      if (notifyRaf) cancelAnimationFrame(notifyRaf);
      surface.style.transform = "";
    },

    /** Drops the cached stage rect after chrome layout changes. */
    invalidateLayout: invalidateStageBox,
  };
}
