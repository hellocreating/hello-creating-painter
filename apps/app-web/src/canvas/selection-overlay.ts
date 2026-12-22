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
  /** Switches the rail to the lasso. The current selection stays. */
  onLasso(): void;
  /** Sets the next selection gesture to add, switching to lasso when needed. */
  onAdd(): void;
  /** Called after cut or paste so the host can refresh layer pixels and history. */
  onPixelsChanged(): void;
  /** Kept so paint strokes can still report a busy canvas; the overlay no longer samples it. */
  isBusy?: () => boolean;
};

/** One labeled action on the floating selection menu. */
function actionButton(action: string, icon: string, label: string): string {
  return `<button type="button" class="selection-actions-btn" data-sel-action="${action}" title="${label}" aria-label="${label}">${iconHtml(icon)}<span>${label}</span></button>`;
}

/**
 * Mounts the selection overlay on `surface` and returns sync/destroy handles.
 */
export function createSelectionOverlay(deps: SelectionOverlayDeps): SelectionOverlayHandle {
  const { surface, engine, getSize, onChanged, onLasso, onAdd, onPixelsChanged } = deps;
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
  bar.innerHTML = [
    actionButton("lasso", "selection_lasso", "套索"),
    actionButton("add", "selection_add", "增加"),
    actionButton("invert", "invert_colors", "反选"),
    actionButton("copy", "selection_copy", "复制"),
    actionButton("cut", "selection_cut", "剪切"),
    actionButton("clear", "deselect", "取消"),
    actionButton("paste", "selection_paste", "粘贴"),
  ].join("");
  const pasteButton = bar.querySelector<HTMLElement>('[data-sel-action="paste"]');
  if (pasteButton) pasteButton.hidden = true;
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

  /** Maps a document point into the unrotated surface, then into screen space. */
  function toScreen(
    point: { x: number; y: number },
    width: number,
    height: number,
    rotation: number,
  ): { x: number; y: number } {
    const lx = (point.x / docW - 0.5) * width;
    const ly = (point.y / docH - 0.5) * height;
    return {
      x: lx * Math.cos(rotation) - ly * Math.sin(rotation),
      y: lx * Math.sin(rotation) + ly * Math.cos(rotation),
    };
  }

  /** Maps a screen-space offset from the surface center back to document pixels. */
  function fromScreen(
    screen: { x: number; y: number },
    width: number,
    height: number,
    rotation: number,
  ): { x: number; y: number } {
    const lx = screen.x * Math.cos(rotation) + screen.y * Math.sin(rotation);
    const ly = -screen.x * Math.sin(rotation) + screen.y * Math.cos(rotation);
    return {
      x: (lx / width + 0.5) * docW,
      y: (ly / height + 0.5) * docH,
    };
  }

  /**
   * Places the menu under the screen-space center of the selection bounds.
   * The menu stays upright. It flips above the selection when the paper below is too short.
   */
  function placeBar(): void {
    if (!bounds || docW <= 0 || docH <= 0) return;
    const { ratio, rotation } = readSurfaceSpin();
    const width = cachedSurfaceW || surface.clientWidth || 1;
    const height = cachedSurfaceH || surface.clientHeight || 1;
    cachedSurfaceW = width;
    cachedSurfaceH = height;
    const corners = boundsOutline(bounds).map((point) => toScreen(point, width, height, rotation));
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const corner of corners) {
      minX = Math.min(minX, corner.x);
      maxX = Math.max(maxX, corner.x);
      minY = Math.min(minY, corner.y);
      maxY = Math.max(maxY, corner.y);
    }
    const gap = 8 / ratio;
    const barH = (bar.offsetHeight || 52) / ratio;
    const barW = (bar.offsetWidth || 280) / ratio;
    const below = maxY + gap + barH <= height / 2;
    const screen = {
      x: (minX + maxX) / 2,
      y: below ? maxY : minY,
    };
    const half = barW / 2;
    screen.x = Math.min(width / 2 - half, Math.max(-width / 2 + half, screen.x));
    const anchor = fromScreen(screen, width, height, rotation);
    bar.style.left = `${(anchor.x / docW) * 100}%`;
    bar.style.top = `${(anchor.y / docH) * 100}%`;
    const shift = below ? `${gap}px` : `calc(-100% - ${gap}px)`;
    bar.style.transform = `translate(-50%, ${shift}) rotate(${-rotation}rad) scale(${1 / ratio})`;
  }

  /** Shows paste only while the session clipboard can land on this canvas. */
  function syncPaste(): void {
    if (!pasteButton) return;
    pasteButton.hidden = !engine.hasSelectionClipboard?.();
  }

  /** Waits for the engine job, then refreshes the overlay and host chrome. */
  function afterCommand(pixels: boolean): void {
    const idle = (engine as { whenIdle?: () => Promise<void> }).whenIdle?.();
    void Promise.resolve(idle).then(() => {
      sync();
      if (pixels) onPixelsChanged();
      else onChanged();
    });
  }

  bar.addEventListener("click", (event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>("[data-sel-action]");
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();
    const action = target.dataset.selAction;
    if (action === "lasso") {
      onLasso();
      return;
    }
    if (action === "add") {
      onAdd();
      return;
    }
    if (action === "invert") {
      if (!engine.invertSelection?.()) return;
      afterCommand(false);
      return;
    }
    if (action === "clear") {
      if (!engine.clearSelection?.()) return;
      afterCommand(false);
      return;
    }
    if (action === "copy") {
      if (!engine.copySelection?.()) return;
      afterCommand(false);
      return;
    }
    if (action === "cut") {
      if (!engine.cutSelection?.()) return;
      afterCommand(true);
      return;
    }
    if (action === "paste") {
      if (!engine.pasteSelection?.()) return;
      afterCommand(true);
    }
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
    syncPaste();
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
