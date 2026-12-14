/**
 * Long-press eyedropper loupe: magnified pixel neighbourhood, split colour
 * ring (new on top / old on bottom), and a centre crosshair. Positioned in
 * fixed CSS px with shell-scale correction, matching zoom-marquee.
 */

import { shellScale } from "../shell-scale";

/** Outer diameter of the loupe in CSS px (pre-scale). */
const LOUPE_SIZE_PX = 128;
/** Ring thickness around the magnifier (new colour on top, old on bottom). */
const RING_WIDTH_PX = 18;
/** Source neighbourhood half-size in canvas bitmap pixels. */
const SAMPLE_RADIUS_PX = 8;
/** Lift the loupe above the finger / pen tip so the hand does not cover it. */
const FINGER_OFFSET_Y_PX = 64;

export type PickLoupeHandle = {
  /** Opens the loupe at the first sample point with the pre-pick colour. */
  show(args: {
    clientX: number;
    clientY: number;
    oldColor: string;
    canvas: HTMLCanvasElement;
    canvasX01: number;
    canvasY01: number;
  }): void;
  /** Moves the loupe and refreshes ring / magnifier for a new sample. */
  update(args: {
    clientX: number;
    clientY: number;
    newColor: string;
    canvas: HTMLCanvasElement;
    canvasX01: number;
    canvasY01: number;
  }): void;
  /** Removes the loupe from the DOM. */
  hide(): void;
};

/**
 * Builds a reusable loupe overlay. Call show/update/hide from the pointer
 * session; only one loupe exists at a time.
 */
export function createPickLoupe(): PickLoupeHandle {
  let root: HTMLElement | null = null;
  let magCanvas: HTMLCanvasElement | null = null;
  let ringNew: HTMLElement | null = null;
  let ringOld: HTMLElement | null = null;
  let oldColor = "#000000";

  /** Creates the DOM tree once and reuses it across holds. */
  function ensureDom(): void {
    if (root) return;
    root = document.createElement("div");
    root.className = "pick-loupe";
    root.setAttribute("aria-hidden", "true");

    const ring = document.createElement("div");
    ring.className = "pick-loupe-ring";
    ringNew = document.createElement("div");
    ringNew.className = "pick-loupe-ring-new";
    ringOld = document.createElement("div");
    ringOld.className = "pick-loupe-ring-old";
    ring.append(ringNew, ringOld);

    const magWrap = document.createElement("div");
    magWrap.className = "pick-loupe-mag";
    magCanvas = document.createElement("canvas");
    const magInner = SAMPLE_RADIUS_PX * 2 + 1;
    magCanvas.width = magInner;
    magCanvas.height = magInner;
    magCanvas.className = "pick-loupe-mag-canvas";
    magWrap.appendChild(magCanvas);

    const cross = document.createElement("div");
    cross.className = "pick-loupe-cross";
    cross.innerHTML = "<span></span><span></span>";

    root.append(ring, magWrap, cross);
    document.body.appendChild(root);
  }

  /**
   * Places the loupe in fixed CSS px. Client coords are visual; body is
   * pre-scale, so divide by shellScale like the zoom marquee.
   */
  function place(clientX: number, clientY: number): void {
    if (!root) return;
    const inv = 1 / shellScale();
    const size = LOUPE_SIZE_PX;
    const left = clientX * inv - size / 2;
    const top = clientY * inv - size / 2 - FINGER_OFFSET_Y_PX;
    root.style.left = `${Math.round(left)}px`;
    root.style.top = `${Math.round(top)}px`;
    root.style.width = `${size}px`;
    root.style.height = `${size}px`;
    root.style.setProperty("--pick-loupe-ring", `${RING_WIDTH_PX}px`);
  }

  /**
   * Copies a neighbourhood of canvas pixels into the magnifier with
   * nearest-neighbour scaling so individual pixels stay crisp.
   */
  function paintMagnifier(
    canvas: HTMLCanvasElement,
    canvasX01: number,
    canvasY01: number,
  ): void {
    if (!magCanvas) return;
    const ctx = magCanvas.getContext("2d");
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    if (w < 1 || h < 1) return;
    const cx = Math.floor(canvasX01 * w);
    const cy = Math.floor(canvasY01 * h);
    const r = SAMPLE_RADIUS_PX;
    const sx = Math.max(0, Math.min(w - 1, cx - r));
    const sy = Math.max(0, Math.min(h - 1, cy - r));
    const sw = Math.min(r * 2 + 1, w - sx);
    const sh = Math.min(r * 2 + 1, h - sy);
    try {
      const src = canvas.getContext("2d");
      if (!src) return;
      const data = src.getImageData(sx, sy, sw, sh);
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, magCanvas.width, magCanvas.height);
      // Centre the sampled block when near edges.
      const dx = r - (cx - sx);
      const dy = r - (cy - sy);
      ctx.putImageData(data, dx, dy);
    } catch {
      // Tainted or lost context — leave the last frame.
    }
  }

  /** Refreshes ring colours and magnifier for one sample. */
  function paintFrame(args: {
    clientX: number;
    clientY: number;
    newColor: string;
    canvas: HTMLCanvasElement;
    canvasX01: number;
    canvasY01: number;
  }): void {
    ensureDom();
    place(args.clientX, args.clientY);
    if (ringNew) ringNew.style.background = args.newColor;
    if (ringOld) ringOld.style.background = oldColor;
    paintMagnifier(args.canvas, args.canvasX01, args.canvasY01);
    root?.classList.add("is-visible");
  }

  return {
    show(args) {
      oldColor = args.oldColor;
      paintFrame({ ...args, newColor: args.oldColor });
      // First frame uses the just-sampled colour once the caller updates.
    },
    update(args) {
      paintFrame(args);
    },
    hide() {
      if (!root) return;
      root.classList.remove("is-visible");
      root.remove();
      root = null;
      magCanvas = null;
      ringNew = null;
      ringOld = null;
    },
  };
}
