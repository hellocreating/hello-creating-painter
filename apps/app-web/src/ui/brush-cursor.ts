/**
 * Canvas brush cursor: a diameter ring that follows the pointer so the brush
 * size reads from the canvas itself instead of the dock slider.
 *
 * The ring is a plain element inside the stage, never inside the document, so
 * it cannot leak into exports, layer thumbnails or the composite. It is hidden
 * for touch input (the finger covers it) and for tools without a diameter
 * (fill, gradient, eyedropper, line, shapes).
 */

import type { BrushTool } from "@hcp/brush-api";
import { shellScale } from "../shell-scale";

/** Tools whose footprint is a circle the ring can honestly represent. */
const SIZED_TOOLS: ReadonlySet<BrushTool> = new Set<BrushTool>([
  "brush",
  "eraser",
  "glow",
  "spray",
]);

const MIN_DIAMETER = 4;
const MAX_DIAMETER = 640;
/** Below this on-screen diameter, dashed eraser rings look like four arcs. */
const SOLID_BELOW_PX = 18;

export type BrushCursorHandle = {
  /** Switches glyph style and hides the ring for non-diameter tools. */
  setTool(tool: BrushTool): void;
  /** Resizes the ring for a doc-pixel size at the given viewport scale. */
  setScale(scale: number): void;
  /** Sets the brush size in document pixels (kept for later scale changes). */
  setSize(size: number): void;
  /** Moves the ring to a client point; callers decide visibility. */
  moveTo(clientX: number, clientY: number): void;
  /** Shows or hides the ring; also toggles the native cursor on the canvas. */
  setVisible(visible: boolean): void;
  /** Removes the ring and the stage state class. */
  destroy(): void;
};

/**
 * Creates the brush-size ring hosted by the canvas stage.
 */
export function createBrushCursor(stage: HTMLElement): BrushCursorHandle {
  const ring = document.createElement("div");
  ring.className = "canvas-brush-cursor";
  ring.setAttribute("aria-hidden", "true");
  stage.appendChild(ring);

  let tool: BrushTool = "brush";
  let size = 8;
  let scale = 1;
  let visible = false;

  /** Repaints diameter from size, scale and tool. */
  function refresh(): void {
    const sized = SIZED_TOOLS.has(tool);
    if (!sized) {
      ring.style.display = "none";
      return;
    }
    ring.style.display = "";
    const diameter = Math.min(MAX_DIAMETER, Math.max(MIN_DIAMETER, size * scale));
    ring.style.width = `${diameter}px`;
    ring.style.height = `${diameter}px`;
    ring.classList.toggle("is-eraser", tool === "eraser");
    // Tiny dashed rings lose circularity; force a solid stroke so the tip stays round.
    ring.classList.toggle("is-solid-small", diameter < SOLID_BELOW_PX);
  }

  /** Applies visibility plus the canvas cursor suppression class. */
  function paintVisibility(): void {
    const show = visible && SIZED_TOOLS.has(tool);
    ring.classList.toggle("is-visible", show);
    stage.classList.toggle("has-brush-cursor", show);
  }

  return {
    setTool(nextTool: BrushTool): void {
      tool = nextTool;
      refresh();
      paintVisibility();
    },

    setScale(nextScale: number): void {
      if (!Number.isFinite(nextScale) || nextScale <= 0) return;
      scale = nextScale;
      refresh();
    },

    setSize(nextSize: number): void {
      if (!Number.isFinite(nextSize)) return;
      size = nextSize;
      refresh();
    },

    moveTo(clientX: number, clientY: number): void {
      const rect = stage.getBoundingClientRect();
      // Client coords and the rect are visual; the ring lives in pre-scale stage px.
      const inv = 1 / shellScale();
      const x = (clientX - rect.left) * inv;
      const y = (clientY - rect.top) * inv;
      ring.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%)`;
    },

    setVisible(nextVisible: boolean): void {
      if (visible === nextVisible) return;
      visible = nextVisible;
      paintVisibility();
    },

    destroy(): void {
      ring.remove();
      stage.classList.remove("has-brush-cursor");
    },
  };
}
