// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Marching ants for the document selection.
 *
 * Lives inside the transformed stage surface, so pan / zoom / rotation move it
 * with the paper. The outline comes from the selection mask in Rust, so lasso,
 * magic wand, invert, and combined selections all show their real shape.
 * There is no dimming mask.
 */

import type { SelectionLoop, WebBrushEngine } from "@hcp/brush-api";
import { iconHtml } from "../icons";

export type SelectionOverlayHandle = {
  /** Rebuilds the marching ants from the engine; hides them when the selection is empty. */
  sync(): void;
  /** Keeps the action buttons upright after a view change. Does not read the mask. */
  followView(): void;
  /** Tears down the overlay DOM. */
  destroy(): void;
};

type SelectionBounds = { x: number; y: number; width: number; height: number };

type SelectionOverlayDeps = {
  /** Transformed paper. The overlay inherits its pan, zoom, and rotation. */
  surface: HTMLElement;
  engine: WebBrushEngine;
  /** Document pixel size; must match the selection mask length. */
  getSize(): { width: number; height: number };
  /** Called after invert / clear so the host can autosave and refresh history. */
  onChanged(): void;
  /** Kept so paint strokes can still report a busy canvas; the overlay no longer samples it. */
  isBusy?: () => boolean;
};

/**
 * Mounts the selection overlay on `surface` and returns sync/destroy handles.
 */
export function createSelectionOverlay(deps: SelectionOverlayDeps): SelectionOverlayHandle {
  const { surface, engine, getSize, onChanged } = deps;
  const root = document.createElement("div");
  root.className = "selection-overlay";
  root.hidden = true;

  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "selection-ants");
  const antsDark = document.createElementNS("http://www.w3.org/2000/svg", "path");
  antsDark.setAttribute("class", "ants-dark");
  const antsLight = document.createElementNS("http://www.w3.org/2000/svg", "path");
  antsLight.setAttribute("class", "ants-light");
  svg.append(antsDark, antsLight);
  root.appendChild(svg);

  const bar = document.createElement("div");
  bar.className = "selection-actions-bar";
  bar.innerHTML = `
    <button type="button" class="selection-actions-btn" data-sel-action="invert" title="反选" aria-label="反选">
      ${iconHtml("invert_colors")}
    </button>
    <button type="button" class="selection-actions-btn" data-sel-action="clear" title="取消选区" aria-label="取消选区">
      ${iconHtml("deselect")}
    </button>
  `;
  root.appendChild(bar);
  surface.appendChild(root);

  let bounds: SelectionBounds | null = null;
  let outline: SelectionLoop[] | null = null;
  let docW = 0;
  let docH = 0;
  let cachedSurfaceW = 0;
  let cachedSurfaceH = 0;

  /** Hides the overlay and drops the last bounds. */
  function clear(): void {
    bounds = null;
    outline = null;
    root.hidden = true;
  }

  /** Reads the surface transform the viewport just wrote. No layout. */
  function readSurfaceSpin(): { ratio: number; rotation: number } {
    const transform = surface.style.transform;
    const scale = /scale\(([-\d.eE]+)\)/.exec(transform);
    const rotate = /rotate\(([-\d.eE]+)rad\)/.exec(transform);
    const ratio = scale ? Number(scale[1]) : 1;
    const rotation = rotate ? Number(rotate[1]) : 0;
    return {
      ratio: ratio > 0 && Number.isFinite(ratio) ? ratio : 1,
      rotation: Number.isFinite(rotation) ? rotation : 0,
    };
  }

  /** Builds one SVG path from every closed outline loop. */
  function outlinePath(loops: SelectionLoop[]): string {
    return loops
      .map((points) => {
        const head = points[0];
        if (!head) return "";
        return `M${head.x},${head.y}${points
          .slice(1)
          .map((point) => `L${point.x},${point.y}`)
          .join("")}Z`;
      })
      .filter(Boolean)
      .join(" ");
  }

  /** Writes the selection outline into both dash strokes. */
  function placeAnts(loops: SelectionLoop[]): void {
    svg.setAttribute("viewBox", `0 0 ${docW} ${docH}`);
    const spec = outlinePath(loops);
    for (const shape of [antsDark, antsLight]) {
      shape.setAttribute("d", spec);
    }
  }

  /** Four corners of an axis-aligned box, clockwise from the top left. */
  function boundsOutline(box: SelectionBounds): { x: number; y: number }[] {
    return [
      { x: box.x, y: box.y },
      { x: box.x + box.width, y: box.y },
      { x: box.x + box.width, y: box.y + box.height },
      { x: box.x, y: box.y + box.height },
    ];
  }

  /**
   * Pins the buttons on the screen-lowest corner and cancels the surface spin.
   * The corner is chosen in the current view so the buttons stay under the box
   * after the canvas turns.
   */
  function placeBar(): void {
    if (!outline || outline.length === 0 || docW <= 0 || docH <= 0) return;
    const { ratio, rotation } = readSurfaceSpin();
    const width = cachedSurfaceW || surface.clientWidth || 1;
    const height = cachedSurfaceH || surface.clientHeight || 1;
    cachedSurfaceW = width;
    cachedSurfaceH = height;
    const first = outline[0]?.[0];
    if (!first) return;
    let anchor = first;
    let best = -Infinity;
    for (const loop of outline) {
      for (const point of loop) {
        const lx = (point.x / docW - 0.5) * width;
        const ly = (point.y / docH - 0.5) * height;
        const screenY = lx * Math.sin(rotation) + ly * Math.cos(rotation);
        if (screenY > best) {
          best = screenY;
          anchor = point;
        }
      }
    }
    bar.style.left = `${(anchor.x / docW) * 100}%`;
    bar.style.top = `${(anchor.y / docH) * 100}%`;
    bar.style.transform =
      `translate(-50%, ${8 / ratio}px) rotate(${-rotation}rad) scale(${1 / ratio})`;
  }

  bar.addEventListener("click", (event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>("[data-sel-action]");
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();
    const action = target.dataset.selAction;
    if (action === "invert") {
      if (!engine.invertSelection?.()) return;
    } else if (action === "clear") {
      if (!engine.clearSelection?.()) return;
    } else {
      return;
    }
    const idle = (engine as { whenIdle?: () => Promise<void> }).whenIdle?.();
    void Promise.resolve(idle).then(() => {
      sync();
      onChanged();
    });
  });

  /** Rebuilds mask state from the engine and shows or hides the overlay. */
  function sync(): void {
    if (!engine.hasSelection?.()) {
      clear();
      return;
    }
    const nextBounds = engine.selectionBounds?.() ?? null;
    const size = getSize();
    if (!nextBounds || size.width < 1 || size.height < 1) {
      clear();
      return;
    }
    bounds = nextBounds;
    docW = size.width;
    docH = size.height;
    cachedSurfaceW = surface.clientWidth || 0;
    cachedSurfaceH = surface.clientHeight || 0;
    outline = engine.selectionOutline?.() ?? [boundsOutline(bounds)];
    root.hidden = false;
    placeAnts(outline);
    placeBar();
  }

  /** Repositions the buttons after pan, zoom, or rotation. */
  function followView(): void {
    if (root.hidden || !bounds) return;
    placeBar();
  }

  return {
    sync,
    followView,
    destroy() {
      root.remove();
    },
  };
}
