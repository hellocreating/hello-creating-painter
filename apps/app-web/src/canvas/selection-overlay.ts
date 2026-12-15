/**
 * Selection shade and marching ants for the document mask.
 *
 * Lives inside the transformed stage surface, so pan / zoom / rotation move it
 * with the paper. A solid rectangle is four div bands. Any other mask is
 * rasterized once at the canvas layout size. Ants are a CSS animation, not a
 * per-frame canvas redraw.
 */

import type { WebBrushEngine } from "@hcp/brush-api";

export type SelectionOverlayHandle = {
  /** Rebuilds the shade from the engine mask; hides chrome when empty. */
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

  const shade = document.createElement("div");
  shade.className = "selection-shade";
  const sides = ["top", "left", "right", "bottom"].map((side) => {
    const band = document.createElement("span");
    band.dataset.side = side;
    shade.appendChild(band);
    return band;
  });
  const [bandTop, bandLeft, bandRight, bandBottom] = sides;
  root.appendChild(shade);

  const canvas = document.createElement("canvas");
  canvas.className = "selection-overlay-canvas";
  canvas.hidden = true;
  root.appendChild(canvas);

  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "selection-ants");
  const antsDark = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  antsDark.setAttribute("class", "ants-dark");
  const antsLight = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  antsLight.setAttribute("class", "ants-light");
  svg.append(antsDark, antsLight);
  root.appendChild(svg);

  const bar = document.createElement("div");
  bar.className = "selection-actions-bar";
  bar.innerHTML = `
    <button type="button" class="selection-actions-btn" data-sel-action="invert" title="反选" aria-label="反选">
      <span class="material-symbols-outlined" aria-hidden="true">invert_colors</span>
    </button>
    <button type="button" class="selection-actions-btn" data-sel-action="clear" title="取消选区" aria-label="取消选区">
      <span class="material-symbols-outlined" aria-hidden="true">deselect</span>
    </button>
  `;
  root.appendChild(bar);
  surface.appendChild(root);

  let bounds: SelectionBounds | null = null;
  let docW = 0;
  let docH = 0;

  /** Hides the overlay and drops the last bounds. */
  function clear(): void {
    bounds = null;
    root.hidden = true;
    shade.hidden = true;
    canvas.hidden = true;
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

  /** Places one shade band as percentages of the document. */
  function placeBand(band: HTMLElement, left: number, top: number, width: number, height: number): void {
    band.style.left = `${left}%`;
    band.style.top = `${top}%`;
    band.style.width = `${Math.max(0, width)}%`;
    band.style.height = `${Math.max(0, height)}%`;
  }

  /**
   * Dims everything outside a solid rectangle with four bands.
   * A giant box-shadow would inflate the transformed layer on mobile.
   */
  function showBands(box: SelectionBounds): void {
    canvas.hidden = true;
    shade.hidden = false;
    const left = (box.x / docW) * 100;
    const top = (box.y / docH) * 100;
    const right = ((box.x + box.width) / docW) * 100;
    const bottom = ((box.y + box.height) / docH) * 100;
    placeBand(bandTop, 0, 0, 100, top);
    placeBand(bandLeft, 0, top, left, bottom - top);
    placeBand(bandRight, right, top, 100 - right, bottom - top);
    placeBand(bandBottom, 0, bottom, 100, 100 - bottom);
  }

  /** True when every pixel inside the bounds is selected. */
  function isSolidRect(mask: Uint8Array, box: SelectionBounds): boolean {
    const x0 = Math.max(0, Math.floor(box.x));
    const y0 = Math.max(0, Math.floor(box.y));
    const x1 = Math.min(docW, Math.ceil(box.x + box.width));
    const y1 = Math.min(docH, Math.ceil(box.y + box.height));
    if (x1 <= x0 || y1 <= y0) return false;
    for (let y = y0; y < y1; y += 1) {
      const row = y * docW;
      for (let x = x0; x < x1; x += 1) {
        if (mask[row + x] === 0) return false;
      }
    }
    return true;
  }

  /**
   * Paints unselected pixels into a layout-sized canvas.
   * Used for lasso, wand, and invert. Zoom after this is the surface scale.
   */
  function paintRaster(mask: Uint8Array): void {
    const paint = surface.querySelector<HTMLCanvasElement>("canvas:not(.selection-overlay-canvas)");
    const cssW = Math.max(1, Math.round(paint?.clientWidth ?? 0));
    const cssH = Math.max(1, Math.round(paint?.clientHeight ?? 0));
    if (!paint || cssW <= 1 || cssH <= 1) {
      shade.hidden = true;
      canvas.hidden = true;
      return;
    }
    shade.hidden = true;
    canvas.hidden = false;
    if (canvas.width !== cssW || canvas.height !== cssH) {
      canvas.width = cssW;
      canvas.height = cssH;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const image = ctx.createImageData(cssW, cssH);
    const data = image.data;
    for (let y = 0; y < cssH; y += 1) {
      const sy = Math.min(docH - 1, Math.floor(((y + 0.5) * docH) / cssH));
      const row = sy * docW;
      const dest = y * cssW;
      for (let x = 0; x < cssW; x += 1) {
        const sx = Math.min(docW - 1, Math.floor(((x + 0.5) * docW) / cssW));
        if (mask[row + sx] === 0) data[(dest + x) * 4 + 3] = 72;
      }
    }
    ctx.putImageData(image, 0, 0);
  }

  /** Writes the bounding rectangle into both dash strokes. */
  function placeAnts(box: SelectionBounds): void {
    svg.setAttribute("viewBox", `0 0 ${docW} ${docH}`);
    const width = Math.max(0, box.width - 1);
    const height = Math.max(0, box.height - 1);
    for (const rect of [antsDark, antsLight]) {
      rect.setAttribute("x", String(box.x + 0.5));
      rect.setAttribute("y", String(box.y + 0.5));
      rect.setAttribute("width", String(width));
      rect.setAttribute("height", String(height));
    }
  }

  /** Pins the buttons under the selection and cancels the surface spin. */
  function placeBar(): void {
    if (!bounds || docW <= 0 || docH <= 0) return;
    bar.style.left = `${((bounds.x + bounds.width / 2) / docW) * 100}%`;
    bar.style.top = `${((bounds.y + bounds.height) / docH) * 100}%`;
    const { ratio, rotation } = readSurfaceSpin();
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
    const nextMask = engine.selectionMask?.() ?? null;
    const size = getSize();
    if (!nextBounds || !nextMask || nextMask.length !== size.width * size.height) {
      clear();
      return;
    }
    bounds = nextBounds;
    docW = size.width;
    docH = size.height;
    root.hidden = false;
    if (isSolidRect(nextMask, bounds)) showBands(bounds);
    else paintRaster(nextMask);
    placeAnts(bounds);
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
