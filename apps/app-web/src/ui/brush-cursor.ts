// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Canvas brush cursor: a diameter ring that follows the pointer so the brush
 * size reads from the canvas itself instead of the dock slider.
 *
 * The ring is a plain element inside the stage, never inside the document, so
 * it cannot leak into exports, layer thumbnails or the composite. It is hidden
 * for touch input (the finger covers it) and for tools without a diameter
 * (fill, gradient, eyedropper, line, shapes).
 *
 * Diameter is applied with CSS `scale` on a fixed box so size changes and moves
 * stay on the compositor (width/height thrash was costly after dragging S).
 */

import type { BrushTool } from "@hcp/brush-api";
import { shellScale } from "../shell-scale";

/** Tools whose footprint is a circle the ring can honestly represent. */
const SIZED_TOOLS: ReadonlySet<BrushTool> = new Set<BrushTool>([
  "brush",
  "eraser",
]);

/** Base ring box; visual diameter = BASE * scaleFactor. */
const BASE_PX = 32;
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
  ring.style.width = `${BASE_PX}px`;
  ring.style.height = `${BASE_PX}px`;
  stage.appendChild(ring);

  let tool: BrushTool = "brush";
  let size = 8;
  let scale = 1;
  let visible = false;
  let posX = 0;
  let posY = 0;
  let ringScale = 1;
  let stageBox: DOMRect | null = null;

  /** Drops the cached stage box after layout changes. */
  function invalidateStageBox(): void {
    stageBox = null;
  }

  /** Writes transform from last position + diameter scale. */
  function paintTransform(): void {
    ring.style.transform =
      `translate3d(${posX}px, ${posY}px, 0) translate(-50%, -50%) scale(${ringScale})`;
  }

  /** Repaints diameter from size, scale and tool. */
  function refresh(): void {
    const sized = SIZED_TOOLS.has(tool);
    if (!sized) {
      ring.style.display = "none";
      return;
    }
    ring.style.display = "";
    const diameter = Math.min(MAX_DIAMETER, Math.max(MIN_DIAMETER, size * scale));
    ringScale = diameter / BASE_PX;
    ring.classList.toggle("is-eraser", tool === "eraser");
    // Tiny dashed rings lose circularity; force a solid stroke so the tip stays round.
    ring.classList.toggle("is-solid-small", diameter < SOLID_BELOW_PX);
    paintTransform();
  }

  /** Applies visibility plus the canvas cursor suppression class. */
  function paintVisibility(): void {
    const show = visible && SIZED_TOOLS.has(tool);
    ring.classList.toggle("is-visible", show);
    stage.classList.toggle("has-brush-cursor", show);
  }

  window.addEventListener("resize", invalidateStageBox);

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
      if (!stageBox) stageBox = stage.getBoundingClientRect();
      // Client coords and the rect are visual; the ring lives in pre-scale stage px.
      const inv = 1 / shellScale();
      posX = (clientX - stageBox.left) * inv;
      posY = (clientY - stageBox.top) * inv;
      paintTransform();
    },

    setVisible(nextVisible: boolean): void {
      if (visible === nextVisible) return;
      visible = nextVisible;
      if (visible) invalidateStageBox();
      paintVisibility();
    },

    destroy(): void {
      window.removeEventListener("resize", invalidateStageBox);
      ring.remove();
      stage.classList.remove("has-brush-cursor");
    },
  };
}
