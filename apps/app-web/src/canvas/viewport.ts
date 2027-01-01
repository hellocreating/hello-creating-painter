// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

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
import { platformHost } from "../platform-host";
import { shellScale } from "../shell-scale";
import {
  applyRotationSnap,
  resetRotationSnap,
  type RotationSnapState,
} from "./rotation-snap";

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
  /** Called synchronously right after writing the surface transform (same frame). */
  onTransform?: (state: CanvasViewState) => void;
  /** Called after every transform change with a copy of the state (coalesced to rAF). */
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
  /**
   * After dock / chrome reflow: keep absolute zoom and hold the paper on the
   * same screen pixels (pan compensates for the stage-centre move).
   */
  relayoutPreservingScreen(beforeStage: DOMRect): void;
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
  /**
   * Starts a pan / pinch / wheel gesture: reads layout once and drops the
   * surface clip so rotation stays on the compositor.
   */
  beginGesture(): void;
  /** Flushes the pending view step and restores the paper's rounded clip. */
  endGesture(): void;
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
  /** Cardinal magnet for the pinch that is in progress. */
  const rotationSnap: RotationSnapState = { lastMs: 0, held: null, escape: 0, released: null };
  /** Fit scale at the last apply, so resizes can tell "fit" from "zoomed". */
  let lastFitScale = 0;
  /** Cached stage box; pan/zoom of the surface does not move the stage. */
  let stageBox: DOMRect | null = null;
  let pendingNotify: CanvasViewState | null = null;
  let notifyRaf = 0;
  /** Layout snapshot for the open gesture. Null means "read the DOM now". */
  let gestureMetrics: Record<string, number> | null = null;
  let gesturing = false;
  /** One wasm view step per frame. Deltas inside the frame are combined. */
  let pendingView: Record<string, number | string> | null = null;
  let viewRaf = 0;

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

  /**
   * Asks Rust for the next view. An open gesture reuses the snapshot from
   * `beginGesture` so a transform write is not followed by a layout read.
   */
  function ask(command: Record<string, number | string>): RustView {
    const measured = gestureMetrics ?? metrics();
    if (platformHost.isNativeShell()) {
      // Match Rust `CanvasView::fit_scale`: `fitScale = surfaceW / docW` so `ratio = scale / fitScale`
      // makes `surfaceW * ratio === docW * scale` (exact alignment with native GL quad).
      const fitScale =
        measured.surfaceW > 0
          ? measured.surfaceW / measured.docW
          : measured.surfaceH > 0
            ? measured.surfaceH / measured.docH
            : Math.max(
                measured.minScale,
                Math.min(
                  measured.maxScale,
                  Math.min(measured.stageW / measured.docW, measured.stageH / measured.docH) * 0.92,
                ),
              );
      const makeView = (scale: number, panX: number, panY: number, rotation: number): RustView => ({
        ok: true,
        scale,
        panX,
        panY,
        rotation,
        fitScale,
        ratio: fitScale > 0 ? scale / fitScale : 1,
      });
      const op = command.op;
      if (op === "fit") {
        const initialScale = Math.max(
          measured.minScale,
          Math.min(
            measured.maxScale,
            Math.min(measured.stageW / measured.docW, measured.stageH / measured.docH) * 0.92,
          ),
        );
        return makeView(initialScale, 0, 0, 0);
      }
      if (op === "set" || op === "restore") {
        const nextScale = Math.max(
          measured.minScale,
          Math.min(measured.maxScale, Number(command.scale ?? view.scale)),
        );
        return makeView(
          nextScale,
          Number(command.panX ?? view.panX),
          Number(command.panY ?? view.panY),
          Number(command.rotation ?? view.rotation),
        );
      }
      if (op === "setScale") {
        const nextScale = Math.max(
          measured.minScale,
          Math.min(measured.maxScale, Number(command.scale ?? view.scale)),
        );
        return makeView(nextScale, view.panX, view.panY, view.rotation);
      }
      if (op === "zoomBy") {
        const nextScale = Math.max(
          measured.minScale,
          Math.min(measured.maxScale, view.scale * Number(command.factor ?? 1)),
        );
        return makeView(nextScale, view.panX, view.panY, view.rotation);
      }
      if (op === "rotate") {
        return makeView(view.scale, view.panX, view.panY, Number(command.radians ?? view.rotation));
      }
      if (op === "pan" || op === "panBy") {
        return makeView(
          view.scale,
          view.panX + Number(command.dx ?? 0),
          view.panY + Number(command.dy ?? 0),
          view.rotation,
        );
      }
      return makeView(view.scale, view.panX, view.panY, view.rotation);
    }
    const parsed = JSON.parse(view_command(JSON.stringify(view), JSON.stringify({ ...measured, ...command }))) as RustView;
    if (!parsed.ok) throw new Error("视图计算失败");
    return parsed;
  }

  /** Applies the combined step for this frame, if one is waiting. */
  function flushViewNow(): void {
    if (viewRaf) {
      cancelAnimationFrame(viewRaf);
      viewRaf = 0;
    }
    const command = pendingView;
    pendingView = null;
    if (!command) return;
    adopt(ask(command));
  }

  /** Keeps at most one view command in flight for the current frame. */
  function scheduleView(): void {
    if (viewRaf) return;
    viewRaf = requestAnimationFrame(() => {
      viewRaf = 0;
      flushViewNow();
    });
  }

  /**
   * Merges a gesture step into the frame's single command.
   * Pinch scale multiplies, pan and rotation add, and the latest finger
   * midpoint wins. Rust turns and zooms around that midpoint.
   */
  function queueView(command: Record<string, number | string>): void {
    beginGesture();
    const op = String(command.op);
    if (pendingView && pendingView.op !== op) flushViewNow();
    if (!pendingView) {
      pendingView = { ...command };
    } else if (op === "pinch") {
      pendingView.dx = Number(pendingView.dx) + Number(command.dx);
      pendingView.dy = Number(pendingView.dy) + Number(command.dy);
      pendingView.factor = Number(pendingView.factor) * Number(command.factor);
      pendingView.rotation = Number(pendingView.rotation) + Number(command.rotation);
      pendingView.anchorX = command.anchorX;
      pendingView.anchorY = command.anchorY;
    } else if (op === "panBy") {
      pendingView.dx = Number(pendingView.dx) + Number(command.dx);
      pendingView.dy = Number(pendingView.dy) + Number(command.dy);
    } else if (op === "zoomBy") {
      pendingView.factor = Number(pendingView.factor) * Number(command.factor);
      pendingView.anchorX = command.anchorX;
      pendingView.anchorY = command.anchorY;
    } else {
      pendingView = { ...command };
    }
    scheduleView();
  }

  /**
   * True while a rounded clip would resample the CSS-scaled canvas.
   * Putting that clip back at gesture end made the next stroke pay for the
   * resample, so a zoomed or rotated paper stays unclipped until it is fitted.
   */
  function viewNeedsUnclipped(): boolean {
    if (gesturing) return true;
    if (Math.abs(view.rotation) > 1e-4) return true;
    if (lastFitScale <= 0) return false;
    return Math.abs(view.scale / lastFitScale - 1) > 0.01;
  }

  /** Drops the rounded clip while a gesture, zoom, or rotation would resample it. */
  function syncClip(): void {
    surface.classList.toggle("is-view-gesturing", viewNeedsUnclipped());
  }

  /** Reads layout once and lifts the clip that forces a CPU resample while rotating. */
  function beginGesture(): void {
    if (gesturing) return;
    resetRotationSnap(rotationSnap);
    gesturing = true;
    invalidateStageBox();
    gestureMetrics = metrics();
    syncClip();
  }

  /** Writes the last step with the cached sizes, then keeps the clip off if still zoomed. */
  function endGesture(): void {
    flushViewNow();
    gesturing = false;
    gestureMetrics = null;
    syncClip();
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
    syncClip();
    options.onTransform?.(view);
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
      endGesture();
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

    /**
     * Dock folds change stage size asymmetrically. Skip the "was fitted →
     * re-centre" refresh branch, then shift pan by the stage-centre delta so
     * the paper stays put on screen (e.g. 100% zoom, 0° rotation).
     */
    relayoutPreservingScreen(beforeStage: DOMRect): void {
      endGesture();
      invalidateStageBox();
      // lastFit 0 → never treat as fitted, so absolute zoom/pan are kept.
      adopt(ask({ op: "refresh", lastFit: 0 }));
      invalidateStageBox();
      const after = readStageBox();
      const inv = 1 / shellScale();
      const dx =
        (after.left + after.width / 2 - (beforeStage.left + beforeStage.width / 2)) * inv;
      const dy =
        (after.top + after.height / 2 - (beforeStage.top + beforeStage.height / 2)) * inv;
      if (dx === 0 && dy === 0) return;
      adopt(ask({ op: "panBy", dx: -dx, dy: -dy }));
    },

    zoomBy(factor: number, anchor?: { clientX: number; clientY: number }): void {
      const point = anchor ?? stageCenter();
      const from = fromCenter(point.clientX, point.clientY);
      if (gesturing || viewRaf) {
        queueView({ op: "zoomBy", factor, anchorX: from.x, anchorY: from.y });
        return;
      }
      adopt(ask({ op: "zoomBy", factor, anchorX: from.x, anchorY: from.y }));
    },

    setScale(scale: number, anchor?: { clientX: number; clientY: number }): void {
      const point = anchor ?? stageCenter();
      const from = fromCenter(point.clientX, point.clientY);
      adopt(ask({ op: "setScale", scale, anchorX: from.x, anchorY: from.y }));
    },

    panBy(dx: number, dy: number): void {
      queueView({ op: "panBy", dx, dy });
    },

    setRotation(radians: number): void {
      adopt(ask({ op: "rotate", radians }));
    },

    pinchBy(change): void {
      if (!gesturing) beginGesture();
      const queued = pendingView?.op === "pinch" ? Number(pendingView.rotation) : 0;
      const rotation = applyRotationSnap(
        rotationSnap,
        view.rotation + queued,
        change.rotation,
        performance.now(),
      );
      const from = fromCenter(change.clientX, change.clientY);
      queueView({
        op: "pinch",
        dx: change.dx,
        dy: change.dy,
        factor: change.scale,
        rotation,
        anchorX: from.x,
        anchorY: from.y,
      });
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
      if (viewRaf) cancelAnimationFrame(viewRaf);
      surface.classList.remove("is-view-gesturing");
      surface.style.transform = "";
    },

    /** Drops the cached stage rect after chrome layout changes. */
    invalidateLayout: invalidateStageBox,

    beginGesture,

    endGesture,
  };
}
