/**
 * Canvas viewport: zoom / pan / rotate the document surface without touching
 * document pixels.
 *
 * The engine keeps the canvas backing store at document resolution and lays the
 * surface out once at "fit" size. This module owns everything after that: it
 * applies a CSS transform to the surface and converts client coordinates back
 * into document-normalized ones. Keeping the transform here means the brush
 * engine never learns about zoom, and exports stay full resolution.
 *
 * Scale convention: `scale` is absolute, in CSS pixels per document pixel.
 * 100% zoom therefore means `scale === 1`, independent of the window size.
 */

export type CanvasViewState = {
  /** CSS pixels per document pixel (1 = 100%). */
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
};

const DEFAULT_MIN_SCALE = 0.02;
const DEFAULT_MAX_SCALE = 8;
const DEFAULT_MIN_VISIBLE = 80;
const FULL_TURN = Math.PI * 2;

/** Clamps a number into a closed interval. */
function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** Normalizes an angle into (-π, π] so pan/rotate math stays stable. */
function normalizeAngle(radians: number): number {
  let angle = radians % FULL_TURN;
  if (angle > Math.PI) angle -= FULL_TURN;
  if (angle <= -Math.PI) angle += FULL_TURN;
  return angle;
}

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

  /** Document width in document pixels. */
  function docWidth(): number {
    return Math.max(1, canvas.width);
  }

  /** Document height in document pixels. */
  function docHeight(): number {
    return Math.max(1, canvas.height);
  }

  /** CSS px per document px at which the surface exactly fills the stage. */
  function fitScale(): number {
    const width = surface.offsetWidth;
    if (width > 0) return width / docWidth();
    const height = surface.offsetHeight;
    if (height > 0) return height / docHeight();
    return 1;
  }

  /** Keeps at least `minVisible` px of the canvas inside the stage. */
  function clampPan(): void {
    const stageW = stage.clientWidth;
    const stageH = stage.clientHeight;
    if (stageW <= 0 || stageH <= 0) return;
    const displayW = docWidth() * view.scale;
    const displayH = docHeight() * view.scale;
    const limitX = Math.max(0, stageW / 2 + displayW / 2 - Math.min(minVisible, displayW));
    const limitY = Math.max(0, stageH / 2 + displayH / 2 - Math.min(minVisible, displayH));
    view.panX = clamp(view.panX, -limitX, limitX);
    view.panY = clamp(view.panY, -limitY, limitY);
  }

  /** Writes the transform and notifies the shell. */
  function apply(): void {
    const base = fitScale();
    lastFitScale = base;
    const ratio = view.scale / base;
    surface.style.transform =
      `translate3d(${view.panX}px, ${view.panY}px, 0) ` +
      `rotate(${view.rotation}rad) scale(${ratio})`;
    options.onChange?.({ ...view });
  }

  /** Centre of the stage in client coordinates. */
  function stageCenter(): { clientX: number; clientY: number } {
    const rect = stage.getBoundingClientRect();
    return { clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 };
  }

  /** Keeps `anchor` over the same document point after a zoom change. */
  function anchorPan(nx: number, ny: number, anchor: { clientX: number; clientY: number }): void {
    const center = stageCenter();
    const localX = (nx - 0.5) * docWidth() * view.scale;
    const localY = (ny - 0.5) * docHeight() * view.scale;
    const cos = Math.cos(view.rotation);
    const sin = Math.sin(view.rotation);
    const rotatedX = localX * cos - localY * sin;
    const rotatedY = localX * sin + localY * cos;
    view.panX = anchor.clientX - center.clientX - rotatedX;
    view.panY = anchor.clientY - center.clientY - rotatedY;
  }

  /**
   * Converts a client point into document-normalized coordinates.
   * Unclamped: the engine and tool handlers decide what to do with overshoot.
   */
  function screenToCanvas(clientX: number, clientY: number): { x: number; y: number } {
    const rect = stage.getBoundingClientRect();
    const dx = clientX - (rect.left + rect.width / 2) - view.panX;
    const dy = clientY - (rect.top + rect.height / 2) - view.panY;
    const cos = Math.cos(-view.rotation);
    const sin = Math.sin(-view.rotation);
    const localX = dx * cos - dy * sin;
    const localY = dx * sin + dy * cos;
    return {
      x: 0.5 + localX / (docWidth() * view.scale),
      y: 0.5 + localY / (docHeight() * view.scale),
    };
  }

  /** Applies a new absolute scale, optionally re-anchoring one client point. */
  function setScale(nextScale: number, anchor?: { clientX: number; clientY: number }): void {
    const target = clamp(nextScale, minScale, maxScale);
    if (target === view.scale) return;
    const anchorPoint = anchor ?? stageCenter();
    const before = screenToCanvas(anchorPoint.clientX, anchorPoint.clientY);
    view.scale = target;
    anchorPan(before.x, before.y, anchorPoint);
    clampPan();
    apply();
  }

  return {
    state(): CanvasViewState {
      return { ...view };
    },

    fit(): void {
      view.scale = fitScale();
      view.panX = 0;
      view.panY = 0;
      view.rotation = 0;
      apply();
    },

    /** Zooms so the given document rectangle fills the stage, then centres it. */
    fitRect(a: { x: number; y: number }, b: { x: number; y: number }): void {
      const fracW = Math.abs(b.x - a.x);
      const fracH = Math.abs(b.y - a.y);
      if (!Number.isFinite(fracW) || !Number.isFinite(fracH) || fracW < 1e-4 || fracH < 1e-4) return;
      const stageW = stage.clientWidth;
      const stageH = stage.clientHeight;
      if (stageW <= 0 || stageH <= 0) return;
      const cos = Math.abs(Math.cos(view.rotation));
      const sin = Math.abs(Math.sin(view.rotation));
      const docW = fracW * docWidth();
      const docH = fracH * docHeight();
      const rotW = docW * cos + docH * sin;
      const rotH = docW * sin + docH * cos;
      if (rotW <= 0 || rotH <= 0) return;
      view.scale = clamp(Math.min(stageW / rotW, stageH / rotH), minScale, maxScale);
      anchorPan((a.x + b.x) / 2, (a.y + b.y) / 2, stageCenter());
      clampPan();
      apply();
    },

    refreshBase(): void {
      const nextFit = fitScale();
      const wasFitted = lastFitScale > 0 && Math.abs(view.scale - lastFitScale) < 1e-6;
      if (wasFitted && nextFit > 0) {
        // Still in fit mode: keep the "fills the stage" contract on resize.
        view.scale = nextFit;
        view.panX = 0;
        view.panY = 0;
      }
      clampPan();
      apply();
    },

    zoomBy(factor: number, anchor?: { clientX: number; clientY: number }): void {
      if (!Number.isFinite(factor) || factor <= 0) return;
      setScale(view.scale * factor, anchor);
    },

    setScale,

    panBy(dx: number, dy: number): void {
      if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
      view.panX += dx;
      view.panY += dy;
      clampPan();
      apply();
    },

    setRotation(radians: number): void {
      if (!Number.isFinite(radians)) return;
      view.rotation = normalizeAngle(radians);
      apply();
    },

    /** Applies a saved view after the surface has a real fit size. */
    restore(state: CanvasViewState): void {
      if (!Number.isFinite(state.scale)) return;
      view.scale = clamp(state.scale, minScale, maxScale);
      view.panX = Number.isFinite(state.panX) ? state.panX : 0;
      view.panY = Number.isFinite(state.panY) ? state.panY : 0;
      view.rotation = Number.isFinite(state.rotation) ? normalizeAngle(state.rotation) : 0;
      clampPan();
      apply();
    },

    screenToCanvas,

    apply,

    destroy(): void {
      surface.style.transform = "";
    },
  };
}
