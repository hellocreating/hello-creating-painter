// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Brush-diameter preview strip shown beside the size slider.
 *
 * Ported from inkmesh `BrushSizeDockPreview`: a small paper chip whose ring
 * grows with the brush size, so "8 px" is something you see rather than a
 * number you have to trust. The strip is paper-white because the document is,
 * which keeps the preview honest in both UI themes.
 */

import type { BrushTool } from "@hcp/brush-api";

/** Tools that actually paint a diameter; fill / gradient / eyedropper ignore it. */
const SIZED_TOOLS: ReadonlySet<BrushTool> = new Set<BrushTool>([
  "brush",
  "eraser",
  "line",
  "rect",
  "ellipse",
]);

const MIN_DIAMETER = 4;
const MAX_DIAMETER = 32;
const MAX_SIZE = 128;
/** Matches canvas cursor: dashed rings below this look like four arcs. */
const SOLID_BELOW_PX = 18;

export type BrushSizePreviewHandle = {
  /** Resizes the ring for `size` and switches to the eraser outline when needed. */
  update(size: number, tool: BrushTool): void;
  /** Removes the ring and its host classes. */
  destroy(): void;
};

/**
 * Turns a `[data-size-preview]` strip into a live diameter preview.
 * The strip itself is static markup; only the ring is created here so the
 * preview has a single owner.
 */
export function createBrushSizePreview(strip: HTMLElement): BrushSizePreviewHandle {
  const ring = document.createElement("span");
  ring.className = "brush-size-preview-ring";
  ring.setAttribute("aria-hidden", "true");
  strip.appendChild(ring);

  /** Maps 1–128 px onto the 4–32 px the strip can show (sqrt keeps small sizes apart). */
  function ringDiameter(size: number): number {
    const clamped = Math.min(MAX_SIZE, Math.max(1, Number(size) || 1));
    const t = Math.sqrt((clamped - 1) / (MAX_SIZE - 1));
    return MIN_DIAMETER + t * (MAX_DIAMETER - MIN_DIAMETER);
  }

  return {
    update(size: number, tool: BrushTool): void {
      const sized = SIZED_TOOLS.has(tool);
      strip.classList.toggle("hidden", !sized);
      if (!sized) return;
      const diameter = ringDiameter(size);
      ring.style.width = `${diameter}px`;
      ring.style.height = `${diameter}px`;
      ring.classList.toggle("is-eraser", tool === "eraser");
      ring.classList.toggle("is-solid-small", diameter < SOLID_BELOW_PX);
    },
    destroy(): void {
      ring.remove();
    },
  };
}
