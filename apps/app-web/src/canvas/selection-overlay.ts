/**
 * Marching-ants overlay for the document selection mask.
 * Draws on a canvas above the stage surface and hosts invert / clear actions.
 */

import type { WebBrushEngine } from "@hcp/brush-api";

export type SelectionOverlayHandle = {
  /** Rebuilds the ants layer from the engine mask; hides chrome when empty. */
  sync(): void;
  /** Tears down the overlay DOM and cancels the animation loop. */
  destroy(): void;
};

type SelectionOverlayDeps = {
  stage: HTMLElement;
  engine: WebBrushEngine;
  /** Document pixel size; must match the selection mask length. */
  getSize(): { width: number; height: number };
  /** Called after invert / clear so the host can autosave and refresh history. */
  onChanged(): void;
  /** When true, ants pause painting so strokes keep the main thread. */
  isBusy?: () => boolean;
};

/**
 * Mounts the selection overlay on `stage` and returns sync/destroy handles.
 */
export function createSelectionOverlay(deps: SelectionOverlayDeps): SelectionOverlayHandle {
  const { stage, engine, getSize, onChanged } = deps;
  const root = document.createElement("div");
  root.className = "selection-overlay";
  root.hidden = true;

  const canvas = document.createElement("canvas");
  canvas.className = "selection-overlay-canvas";
  root.appendChild(canvas);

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
  stage.appendChild(root);

  let raf = 0;
  let phase = 0;
  let mask: Uint8Array | null = null;
  let bounds: { x: number; y: number; width: number; height: number } | null = null;
  let docW = 0;
  let docH = 0;
  /** Reused doc-sized scratch so ants do not allocate a canvas every frame. */
  let scratch: HTMLCanvasElement | null = null;
  let scratchCtx: CanvasRenderingContext2D | null = null;
  let dimImage: ImageData | null = null;

  /** Stops the ants animation loop. */
  function stopAnim(): void {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }

  /** Ensures scratch canvas + ImageData match the current document size. */
  function ensureScratch(): boolean {
    if (docW <= 0 || docH <= 0) return false;
    if (!scratch) {
      scratch = document.createElement("canvas");
      scratchCtx = scratch.getContext("2d");
    }
    if (!scratchCtx) return false;
    if (scratch.width !== docW || scratch.height !== docH) {
      scratch.width = docW;
      scratch.height = docH;
      dimImage = null;
    }
    if (!dimImage || dimImage.width !== docW || dimImage.height !== docH) {
      dimImage = scratchCtx.createImageData(docW, docH);
    }
    return true;
  }

  /** Advances the dashed offset and repaints (skipped while drawing). */
  function tick(): void {
    raf = 0;
    if (!mask || !bounds) return;
    if (deps.isBusy?.()) {
      raf = requestAnimationFrame(tick);
      return;
    }
    phase = (phase + 1) % 16;
    paint();
    raf = requestAnimationFrame(tick);
  }

  /** Aligns the overlay canvas with the paint canvas inside the stage. */
  function alignToPaintCanvas(): { scale: number } | null {
    const paintCanvas = stage.querySelector<HTMLCanvasElement>("canvas:not(.selection-overlay-canvas)");
    if (!paintCanvas || paintCanvas.width <= 0) return null;
    const paintRect = paintCanvas.getBoundingClientRect();
    const stageRect = stage.getBoundingClientRect();
    const scale = paintRect.width / paintCanvas.width;
    canvas.style.left = `${paintRect.left - stageRect.left}px`;
    canvas.style.top = `${paintRect.top - stageRect.top}px`;
    return { scale };
  }

  /** Paints the dimmed exterior and marching outline into the overlay canvas. */
  function paint(): void {
    if (!mask || !bounds || docW <= 0 || docH <= 0) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const aligned = alignToPaintCanvas();
    if (!aligned) return;
    if (!ensureScratch() || !scratch || !scratchCtx || !dimImage) return;
    const { scale } = aligned;
    const cssW = docW * scale;
    const cssH = docH * scale;
    const pixelW = Math.max(1, Math.round(cssW));
    const pixelH = Math.max(1, Math.round(cssH));
    if (canvas.width !== pixelW || canvas.height !== pixelH) {
      canvas.width = pixelW;
      canvas.height = pixelH;
    }
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const data = dimImage.data;
    data.fill(0);
    for (let i = 0; i < mask.length; i++) {
      if (mask[i] !== 0) continue;
      data[i * 4 + 3] = 72;
    }
    scratchCtx.putImageData(dimImage, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(scratch, 0, 0, canvas.width, canvas.height);

    ctx.save();
    ctx.scale(canvas.width / docW, canvas.height / docH);
    ctx.lineWidth = Math.max(1, 1 / Math.max(scale, 0.001));
    ctx.setLineDash([4 / Math.max(scale, 0.001), 4 / Math.max(scale, 0.001)]);
    ctx.lineDashOffset = -phase / Math.max(scale, 0.001);
    ctx.strokeStyle = "#ffffff";
    ctx.strokeRect(bounds.x + 0.5, bounds.y + 0.5, Math.max(0, bounds.width - 1), Math.max(0, bounds.height - 1));
    ctx.strokeStyle = "#111111";
    ctx.lineDashOffset = -(phase + 4) / Math.max(scale, 0.001);
    ctx.strokeRect(bounds.x + 0.5, bounds.y + 0.5, Math.max(0, bounds.width - 1), Math.max(0, bounds.height - 1));
    ctx.restore();

    placeBar();
  }

  /** Positions the action bar under the selection bbox in stage coordinates. */
  function placeBar(): void {
    if (!bounds) return;
    const paintCanvas = stage.querySelector<HTMLCanvasElement>("canvas:not(.selection-overlay-canvas)");
    if (!paintCanvas || paintCanvas.width <= 0) return;
    const rect = paintCanvas.getBoundingClientRect();
    const stageRect = stage.getBoundingClientRect();
    const scale = rect.width / paintCanvas.width;
    const left = rect.left - stageRect.left + bounds.x * scale;
    const top = rect.top - stageRect.top + (bounds.y + bounds.height) * scale + 8;
    bar.style.left = `${Math.round(left + (bounds.width * scale) / 2)}px`;
    bar.style.top = `${Math.round(top)}px`;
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
    stopAnim();
    if (!engine.hasSelection?.()) {
      mask = null;
      bounds = null;
      root.hidden = true;
      return;
    }
    const nextBounds = engine.selectionBounds?.() ?? null;
    const nextMask = engine.selectionMask?.() ?? null;
    const size = getSize();
    if (!nextBounds || !nextMask || nextMask.length !== size.width * size.height) {
      mask = null;
      bounds = null;
      root.hidden = true;
      return;
    }
    bounds = nextBounds;
    mask = nextMask;
    docW = size.width;
    docH = size.height;
    root.hidden = false;
    paint();
    raf = requestAnimationFrame(tick);
  }

  return {
    sync,
    destroy() {
      stopAnim();
      scratch = null;
      scratchCtx = null;
      dimImage = null;
      root.remove();
    },
  };
}
