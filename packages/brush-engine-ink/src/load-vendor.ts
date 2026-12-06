/**
 * Loads inkmesh IIFE vendor scripts once so `window.DrawingBoard` is available.
 */

import perfectFreehandUrl from "../vendor/core/perfect-freehand.js?url";
import strokePathUrl from "../vendor/core/stroke-path.js?url";
import segmentUtilsUrl from "../vendor/core/segment-utils.js?url";
import strokeRenderUrl from "../vendor/core/stroke-render.js?url";
import layerCompositorUrl from "../vendor/core/layer-compositor.js?url";
import drawingBoardUrl from "../vendor/core/drawing-board.js?url";
import layerModelUrl from "../vendor/layer/layer-model.js?url";

const VENDOR_ORDER = [
  perfectFreehandUrl,
  strokePathUrl,
  segmentUtilsUrl,
  strokeRenderUrl,
  layerCompositorUrl,
  drawingBoardUrl,
  layerModelUrl,
];

let loadPromise: Promise<void> | null = null;

/**
 * Injects classic script tags in dependency order; no-ops after the first success.
 */
export function loadInkVendor(): Promise<void> {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    for (const src of VENDOR_ORDER) {
      await injectScript(src);
    }
    const w = window as Window & { DrawingBoard?: unknown; LayerModel?: unknown };
    if (!w.DrawingBoard) {
      throw new Error("ink vendor loaded but window.DrawingBoard is missing");
    }
  })();
  return loadPromise;
}

const injected = new Set<string>();

/**
 * Appends one script tag and waits for load or error.
 * Uses an in-memory Set because data: URLs are unsafe in CSS selectors.
 */
function injectScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (injected.has(src)) {
      resolve();
      return;
    }
    const script = document.createElement("script");
    script.src = src;
    script.async = false;
    script.onload = () => {
      injected.add(src);
      resolve();
    };
    script.onerror = () =>
      reject(new Error(`Failed to load ink vendor script: ${src.slice(0, 80)}`));
    document.head.appendChild(script);
  });
}
