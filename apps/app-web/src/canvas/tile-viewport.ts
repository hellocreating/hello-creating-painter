// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * High-zoom tiled viewport renderer for mobile and large canvases.
 *
 * When the canvas is zoomed in heavily, CSS-transforming a full-document
 * `<canvas>` by 16x–32x forces mobile WebKit/Chromium to allocate massive
 * compositor tiles and stalls panning. This renderer switches to a
 * screen-sized viewport canvas that draws only visible `256×256` document
 * tiles plus a 1-tile prefetch ring biased along the user's pan direction.
 */

import type { CanvasViewState } from "./viewport";
import {
  clampDprToBudget,
  pickSmoothing,
  resolveRenderDpr,
  wantsScreenPresenter,
  type CanvasSampling,
} from "./display-quality";

/** Document-pixel edge length of one cached tile. */
export const TILE_PX = 256;

/**
 * Zoom where the pixel grid starts. One document pixel is then 4 CSS px.
 * Krita defaults to 2400%, but this canvas stops at 800%, so the grid has to
 * appear earlier or it would never show.
 */
export const PIXEL_GRID_MIN_SCALE = 4;

/** Upper bound on cached tiles (36 × 256×256×4 ≈ 9 MB). */
const MAX_CACHED_TILES = 36;

/** Maximum edge length of the low-res overview fallback canvas. */
const OVERVIEW_MAX_PX = 512;

/** Maximum tiles requested in one batched worker RPC. */
const MAX_BATCH_TILES = 12;

export type TileCoord = { tx: number; ty: number };

export type TileFetchResult = {
  rects: number[];
  pixels: Uint8Array;
};

export type TilePixelSource = {
  /** Fetches multiple document rectangles in one batched RPC. */
  fetchTiles(rects: number[]): Promise<TileFetchResult>;
  /** Synchronizes `#drawCanvas` from the authoritative Rust document before exiting tiled mode. */
  syncFullCanvas(): Promise<void>;
};

export type TileViewportOptions = {
  stage: HTMLElement;
  surface: HTMLElement;
  sourceCanvas: HTMLCanvasElement;
  tileCanvas: HTMLCanvasElement;
  source: TilePixelSource;
  /** Initial image sampling mode (`auto` when omitted). */
  sampling?: CanvasSampling;
};

export type TileViewportHandle = {
  /** True while the screen-sized tiled canvas owns presentation. */
  isActive(): boolean;
  /** Updates mode + renders visible tiles for the latest view state (synchronous). */
  syncView(view: CanvasViewState): void;
  /**
   * Patches cached tiles from worker/core dirty rectangles.
   * Returns true when tiled mode handled the update (caller skips full `#drawCanvas` blit).
   */
  applyDirtyRects(rects: number[], pixels: Uint8Array): boolean;
  /**
   * Drops cached tiles after a full-document mutation (undo, layer op, import).
   * Returns true when tiled mode will refresh only visible tiles instead of pulling a full frame.
   */
  invalidateAll(): boolean;
  /** Resets cached layout sizes after stage resize or chrome change. */
  invalidateLayout(): void;
  /** Drops caches after document dimensions change. */
  onDocumentResized(): void;
  /** Switches image sampling (auto / smooth / sharp) and repaints immediately. */
  setSampling(mode: CanvasSampling): void;
  /** Restores `#drawCanvas` and releases pooled canvases. */
  destroy(): void;
};

type TileEntry = {
  key: string;
  tx: number;
  ty: number;
  x: number;
  y: number;
  width: number;
  height: number;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  lastUsed: number;
  /** True after `invalidateAll`: keeps displaying sharp pixels while refreshing in background. */
  stale: boolean;
};

/**
 * Pure helper: decides whether the screen-sized presenter should be active (with hysteresis).
 * It takes over whenever one document pixel covers more than one device pixel, so magnified
 * views are drawn at device resolution instead of being stretched by a CSS transform.
 */
export function shouldUseTiledViewport(
  docW: number,
  docH: number,
  scale: number,
  currentlyActive: boolean,
  dpr = 1,
): boolean {
  if (docW < 1 || docH < 1) return false;
  if (wantsScreenPresenter(scale, dpr, currentlyActive)) return true;
  if (docW <= TILE_PX && docH <= TILE_PX) return false;
  const maxScaled = Math.max(docW * scale, docH * scale);
  if (!currentlyActive) {
    return (maxScaled >= 2048 && scale >= 1.5) || scale >= 2.5;
  }
  return maxScaled >= 1792 || scale >= 2.0;
}

/**
 * Pure helper: computes the document-space visible tile range and prefetch
 * queue (1-tile ring around visible + 1-tile lookahead along pan direction).
 */
export function computeTilePlan(params: {
  docW: number;
  docH: number;
  stageW: number;
  stageH: number;
  view: CanvasViewState;
  panDx: number;
  panDy: number;
  tileSize?: number;
}): {
  visible: TileCoord[];
  prefetch: TileCoord[];
  docBounds: { minX: number; minY: number; maxX: number; maxY: number };
} {
  const tileSize = params.tileSize ?? TILE_PX;
  const { docW, docH, stageW, stageH, view, panDx, panDy } = params;
  if (docW <= 0 || docH <= 0 || stageW <= 0 || stageH <= 0 || view.scale <= 0) {
    return {
      visible: [],
      prefetch: [],
      docBounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
    };
  }

  const cos = Math.cos(-view.rotation);
  const sin = Math.sin(-view.rotation);
  const halfStageW = stageW * 0.5;
  const halfStageH = stageH * 0.5;
  const invScale = 1 / view.scale;

  // Map the four stage corners into document pixel space.
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const corners: [number, number][] = [
    [-halfStageW, -halfStageH],
    [halfStageW, -halfStageH],
    [halfStageW, halfStageH],
    [-halfStageW, halfStageH],
  ];
  for (const [cx, cy] of corners) {
    const dx = cx - view.panX;
    const dy = cy - view.panY;
    const lx = dx * cos - dy * sin;
    const ly = dx * sin + dy * cos;
    const docX = docW * 0.5 + lx * invScale;
    const docY = docH * 0.5 + ly * invScale;
    if (docX < minX) minX = docX;
    if (docY < minY) minY = docY;
    if (docX > maxX) maxX = docX;
    if (docY > maxY) maxY = docY;
  }

  const docBounds = {
    minX: Math.max(0, minX),
    minY: Math.max(0, minY),
    maxX: Math.min(docW, maxX),
    maxY: Math.min(docH, maxY),
  };

  const cols = Math.ceil(docW / tileSize);
  const rows = Math.ceil(docH / tileSize);
  const tx0 = Math.max(0, Math.floor(minX / tileSize));
  const ty0 = Math.max(0, Math.floor(minY / tileSize));
  const tx1 = Math.min(cols - 1, Math.floor(Math.max(0, maxX - 1e-3) / tileSize));
  const ty1 = Math.min(rows - 1, Math.floor(Math.max(0, maxY - 1e-3) / tileSize));

  if (tx1 < tx0 || ty1 < ty0) {
    return { visible: [], prefetch: [], docBounds };
  }

  const visible: TileCoord[] = [];
  const seen = new Set<string>();
  for (let ty = ty0; ty <= ty1; ty += 1) {
    for (let tx = tx0; tx <= tx1; tx += 1) {
      visible.push({ tx, ty });
      seen.add(`${tx},${ty}`);
    }
  }

  // Panning right (panDx > 0) reveals the LEFT side of the document (negative doc X).
  // Rotate the screen pan delta into document space so velocity prefetch works at any angle.
  const docRevealX = -(panDx * cos - panDy * sin);
  const docRevealY = -(panDx * sin + panDy * cos);
  const leadX = Math.abs(docRevealX) > 2 ? Math.sign(docRevealX) : 0;
  const leadY = Math.abs(docRevealY) > 2 ? Math.sign(docRevealY) : 0;

  const pTx0 = Math.max(0, tx0 - 1 + Math.min(0, leadX));
  const pTy0 = Math.max(0, ty0 - 1 + Math.min(0, leadY));
  const pTx1 = Math.min(cols - 1, tx1 + 1 + Math.max(0, leadX));
  const pTy1 = Math.min(rows - 1, ty1 + 1 + Math.max(0, leadY));

  const prefetch: TileCoord[] = [];
  // Prioritize tiles in the reveal direction first, then the surrounding 1-tile ring.
  const pushPrefetch = (tx: number, ty: number) => {
    const key = `${tx},${ty}`;
    if (seen.has(key)) return;
    seen.add(key);
    prefetch.push({ tx, ty });
  };

  if (leadX !== 0) {
    const edgeTx = leadX > 0 ? Math.min(cols - 1, tx1 + 1) : Math.max(0, tx0 - 1);
    for (let ty = Math.max(0, ty0 - 1); ty <= Math.min(rows - 1, ty1 + 1); ty += 1) {
      pushPrefetch(edgeTx, ty);
    }
  }
  if (leadY !== 0) {
    const edgeTy = leadY > 0 ? Math.min(rows - 1, ty1 + 1) : Math.max(0, ty0 - 1);
    for (let tx = Math.max(0, tx0 - 1); tx <= Math.min(cols - 1, tx1 + 1); tx += 1) {
      pushPrefetch(tx, edgeTy);
    }
  }
  for (let ty = pTy0; ty <= pTy1; ty += 1) {
    for (let tx = pTx0; tx <= pTx1; tx += 1) {
      pushPrefetch(tx, ty);
    }
  }

  return { visible, prefetch, docBounds };
}

/** Creates the high-zoom tiled viewport renderer for one board session. */
export function createTileViewport(options: TileViewportOptions): TileViewportHandle {
  const { stage, sourceCanvas, tileCanvas, source } = options;
  const tileCtx =
    (tileCanvas.getContext("2d", { colorSpace: "srgb", alpha: false }) as CanvasRenderingContext2D | null) ??
    tileCanvas.getContext("2d", { colorSpace: "srgb" });
  if (!tileCtx) {
    throw new Error("tile viewport requires a 2d canvas context");
  }

  let stageBgTheme = "";
  let stageBgColor = "";
  function readStageBgColor(): string {
    const theme = document.documentElement.dataset.theme ?? "";
    if (stageBgColor && stageBgTheme === theme) return stageBgColor;
    stageBgTheme = theme;
    const style = getComputedStyle(stage);
    const bg = style.backgroundColor;
    if (bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") {
      stageBgColor = bg;
      return stageBgColor;
    }
    stageBgColor = style.getPropertyValue("--ui-bg").trim() || (theme === "light" ? "#e5e5ea" : "#181818");
    return stageBgColor;
  }

  let active = false;
  let fullCanvasStale = false;
  let exitSyncing = false;
  let stageW = 0;
  let stageH = 0;
  let lastView: CanvasViewState = { scale: 1, panX: 0, panY: 0, rotation: 0 };
  let sampling: CanvasSampling = options.sampling ?? "auto";
  let panDx = 0;
  let panDy = 0;
  let useTick = 0;
  let generation = 0;
  let fetchInFlight = false;
  let renderRaf = 0;
  let prefetchSliceRaf = 0;

  const cache = new Map<string, TileEntry>();
  const freePool: HTMLCanvasElement[] = [];
  const inFlightKeys = new Set<string>();
  const keepKeysScratch = new Set<string>();
  let pendingFetchCoords: TileCoord[] = [];
  let pendingPrefetchSlices: TileCoord[] = [];

  /** Low-res overview bitmap drawn underneath tiles to eliminate blank flashes and rotated seams. */
  let overviewCanvas: HTMLCanvasElement | null = null;
  let overviewCtx: CanvasRenderingContext2D | null = null;
  let overviewReady = false;

  /** Reusable upload buffer for tile RGBA patching (max 256×256). */
  let patchImage: ImageData | null = null;
  let patchScratch: Uint8ClampedArray | null = null;
  let patchCapW = 0;
  let patchCapH = 0;

  function tileKey(tx: number, ty: number): string {
    return `${tx},${ty}`;
  }

  function ensureStageSize(): void {
    const nextW = stage.clientWidth;
    const nextH = stage.clientHeight;
    if (nextW < 1 || nextH < 1) return;
    const dpr = clampDprToBudget(resolveRenderDpr(), nextW, nextH);
    const backingW = Math.max(1, Math.round(nextW * dpr));
    const backingH = Math.max(1, Math.round(nextH * dpr));
    stageW = nextW;
    stageH = nextH;
    if (tileCanvas.width !== backingW) tileCanvas.width = backingW;
    if (tileCanvas.height !== backingH) tileCanvas.height = backingH;
  }

  function ensurePatchBuffer(w: number, h: number): void {
    const capW = Math.min(TILE_PX, Math.max(patchCapW, w));
    const capH = Math.min(TILE_PX, Math.max(patchCapH, h));
    if (patchImage && patchCapW === capW && patchCapH === capH) return;
    patchImage = new ImageData(capW, capH);
    patchScratch = patchImage.data;
    patchCapW = capW;
    patchCapH = capH;
  }

  function allocTileCanvas(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
    const canvas = freePool.pop() ?? document.createElement("canvas");
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const ctx = canvas.getContext("2d", { colorSpace: "srgb" });
    if (!ctx) throw new Error("tile cache requires 2d context");
    return { canvas, ctx };
  }

  function releaseEntry(entry: TileEntry): void {
    if (freePool.length < MAX_CACHED_TILES) {
      freePool.push(entry.canvas);
    }
  }

  function clearCache(): void {
    if (prefetchSliceRaf) {
      cancelAnimationFrame(prefetchSliceRaf);
      prefetchSliceRaf = 0;
    }
    pendingPrefetchSlices = [];
    for (const entry of cache.values()) releaseEntry(entry);
    cache.clear();
    inFlightKeys.clear();
    pendingFetchCoords = [];
  }

  /** Captures a lightweight ≤512px overview from `#drawCanvas` once on entry. */
  function captureOverviewFromSource(): void {
    const docW = sourceCanvas.width;
    const docH = sourceCanvas.height;
    if (docW < 1 || docH < 1) return;
    const ratio = Math.min(1, OVERVIEW_MAX_PX / Math.max(docW, docH));
    const ovW = Math.max(1, Math.round(docW * ratio));
    const ovH = Math.max(1, Math.round(docH * ratio));
    if (!overviewCanvas) overviewCanvas = document.createElement("canvas");
    if (overviewCanvas.width !== ovW) overviewCanvas.width = ovW;
    if (overviewCanvas.height !== ovH) overviewCanvas.height = ovH;
    overviewCtx = overviewCanvas.getContext("2d", { colorSpace: "srgb" });
    if (!overviewCtx) return;
    overviewCtx.clearRect(0, 0, ovW, ovH);
    overviewCtx.drawImage(sourceCanvas, 0, 0, ovW, ovH);
    overviewReady = true;
  }

  /** Mirrors one updated tile onto the low-res overview so panning stays coherent. */
  function syncOverviewTile(entry: TileEntry): void {
    if (!overviewReady || !overviewCanvas || !overviewCtx) return;
    const docW = sourceCanvas.width;
    const docH = sourceCanvas.height;
    if (docW < 1 || docH < 1) return;
    const sx = overviewCanvas.width / docW;
    const sy = overviewCanvas.height / docH;
    const dx = entry.x * sx;
    const dy = entry.y * sy;
    const dw = entry.width * sx;
    const dh = entry.height * sy;
    // Transparent tile pixels must replace the previous overview, not sit on top of it.
    overviewCtx.clearRect(dx, dy, dw, dh);
    overviewCtx.drawImage(entry.canvas, 0, 0, entry.width, entry.height, dx, dy, dw, dh);
  }

  /**
   * Slices one tile synchronously from `#drawCanvas` when `#drawCanvas` is still
   * authoritative (no strokes/edits have occurred yet while in tiled mode).
   */
  function sliceFromSourceCanvas(tx: number, ty: number): TileEntry | null {
    const docW = sourceCanvas.width;
    const docH = sourceCanvas.height;
    const x = tx * TILE_PX;
    const y = ty * TILE_PX;
    const w = Math.min(TILE_PX, docW - x);
    const h = Math.min(TILE_PX, docH - y);
    if (w <= 0 || h <= 0) return null;
    const key = tileKey(tx, ty);
    const { canvas, ctx } = allocTileCanvas(w, h);
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(sourceCanvas, x, y, w, h, 0, 0, w, h);
    const entry: TileEntry = {
      key,
      tx,
      ty,
      x,
      y,
      width: w,
      height: h,
      canvas,
      ctx,
      lastUsed: ++useTick,
      stale: false,
    };
    cache.set(key, entry);
    return entry;
  }

  /** Writes one fetched tile RGBA buffer into cache. */
  function storeFetchedTile(x: number, y: number, w: number, h: number, rgba: Uint8Array): void {
    const tx = Math.floor(x / TILE_PX);
    const ty = Math.floor(y / TILE_PX);
    const key = tileKey(tx, ty);
    let entry = cache.get(key);
    if (!entry) {
      const alloc = allocTileCanvas(w, h);
      entry = {
        key,
        tx,
        ty,
        x,
        y,
        width: w,
        height: h,
        canvas: alloc.canvas,
        ctx: alloc.ctx,
        lastUsed: ++useTick,
        stale: false,
      };
      cache.set(key, entry);
    } else {
      entry.lastUsed = ++useTick;
      entry.stale = false;
    }
    ensurePatchBuffer(w, h);
    const stride = patchCapW * 4;
    const rowBytes = w * 4;
    const scratch = patchScratch!;
    for (let row = 0; row < h; row += 1) {
      scratch.set(rgba.subarray(row * rowBytes, (row + 1) * rowBytes), row * stride);
    }
    entry.ctx.putImageData(patchImage!, 0, 0, 0, 0, w, h);
    syncOverviewTile(entry);
  }

  /** Evicts least-recently-used off-screen tiles once cache exceeds the active budget. */
  function evictExcess(protectedKeys: Set<string>): void {
    const limit = Math.max(MAX_CACHED_TILES, protectedKeys.size + 12);
    if (cache.size <= limit) return;
    const candidates: TileEntry[] = [];
    for (const entry of cache.values()) {
      if (!protectedKeys.has(entry.key)) candidates.push(entry);
    }
    candidates.sort((a, b) => a.lastUsed - b.lastUsed);
    let over = cache.size - limit;
    for (const victim of candidates) {
      if (over <= 0) break;
      cache.delete(victim.key);
      releaseEntry(victim);
      over -= 1;
    }
  }

  /** Drains pending missing tiles in batches from the worker (latest view wins). */
  function drainFetchQueue(): void {
    if (!active || fetchInFlight || pendingFetchCoords.length === 0) return;
    const docW = sourceCanvas.width;
    const docH = sourceCanvas.height;
    const batchRects: number[] = [];
    const batchKeys: string[] = [];
    while (pendingFetchCoords.length > 0 && batchKeys.length < MAX_BATCH_TILES) {
      const coord = pendingFetchCoords.shift()!;
      const key = tileKey(coord.tx, coord.ty);
      const existing = cache.get(key);
      if ((existing && !existing.stale) || inFlightKeys.has(key)) continue;
      const x = coord.tx * TILE_PX;
      const y = coord.ty * TILE_PX;
      const w = Math.min(TILE_PX, docW - x);
      const h = Math.min(TILE_PX, docH - y);
      if (w <= 0 || h <= 0) continue;
      inFlightKeys.add(key);
      batchKeys.push(key);
      batchRects.push(x, y, w, h);
    }
    if (batchRects.length === 0) return;

    const myGen = generation;
    fetchInFlight = true;
    void source
      .fetchTiles(batchRects)
      .then((result) => {
        for (const key of batchKeys) inFlightKeys.delete(key);
        fetchInFlight = false;
        if (!active || myGen !== generation) {
          drainFetchQueue();
          return;
        }
        const rects = result.rects;
        const pixels = result.pixels;
        let offset = 0;
        let paintedAny = false;
        for (let i = 0; i + 3 < rects.length; i += 4) {
          const rx = rects[i]!;
          const ry = rects[i + 1]!;
          const rw = rects[i + 2]!;
          const rh = rects[i + 3]!;
          const area = rw * rh * 4;
          if (area <= 0 || offset + area > pixels.length) break;
          storeFetchedTile(rx, ry, rw, rh, pixels.subarray(offset, offset + area));
          offset += area;
          paintedAny = true;
        }
        if (paintedAny) scheduleRender();
        drainFetchQueue();
      })
      .catch(() => {
        for (const key of batchKeys) inFlightKeys.delete(key);
        fetchInFlight = false;
      });
  }

  /**
   * Strokes one-screen-pixel dividers on document pixel edges.
   * `scale` is already applied by the caller, so line width is `1 / scale`.
   */
  let checkerTheme = "";
  let checkerPattern: CanvasPattern | null = null;
  let checkerFallback = "";

  /**
   * Returns a cached 16×16 document-space checkerboard pattern (8px squares),
   * refreshing CSS tokens only when `data-theme` changes.
   */
  function getCheckerFill(
    ctx: CanvasRenderingContext2D,
    host: HTMLCanvasElement,
  ): CanvasPattern | string {
    const theme = document.documentElement.dataset.theme ?? "";
    if (checkerPattern && checkerTheme === theme) return checkerPattern;
    const style = getComputedStyle(host);
    const light = style.getPropertyValue("--ui-checker-bg").trim() || style.backgroundColor || "#ffffff";
    const dark = style.getPropertyValue("--ui-checker").trim() || light;
    checkerTheme = theme;
    checkerFallback = light;
    const tile = document.createElement("canvas");
    tile.width = 16;
    tile.height = 16;
    const tctx = tile.getContext("2d");
    if (!tctx) {
      checkerPattern = null;
      return light;
    }
    tctx.fillStyle = light;
    tctx.fillRect(0, 0, 16, 16);
    tctx.fillStyle = dark;
    tctx.fillRect(8, 0, 8, 8);
    tctx.fillRect(0, 8, 8, 8);
    checkerPattern = ctx.createPattern(tile, "repeat");
    return checkerPattern ?? checkerFallback;
  }

  /**
   * Paints the transparency checker in document space, under the composited tiles.
   * Uses a cached 16×16 CanvasPattern instead of per-cell fillRect loops.
   */
  function paintCheckerboard(
    ctx: CanvasRenderingContext2D,
    host: HTMLCanvasElement,
    x: number,
    y: number,
    w: number,
    h: number,
  ): void {
    ctx.fillStyle = getCheckerFill(ctx, host);
    ctx.fillRect(x, y, w, h);
  }

  /** Draws a subtle 1-device-pixel neutral gray pixel grid at ≥400% zoom. */
  function drawPixelGrid(
    ctx: CanvasRenderingContext2D,
    docW: number,
    docH: number,
    scale: number,
    dpr: number,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
  ): void {
    if (scale < PIXEL_GRID_MIN_SCALE) return;
    const left = Math.max(0, Math.floor(x0));
    const top = Math.max(0, Math.floor(y0));
    const right = Math.min(docW, Math.ceil(x1));
    const bottom = Math.min(docH, Math.ceil(y1));
    if (right <= left || bottom <= top) return;
    ctx.save();
    ctx.beginPath();
    ctx.strokeStyle = "rgba(128, 128, 128, 0.25)";
    ctx.lineWidth = 1 / (scale * Math.max(1, dpr));
    ctx.lineCap = "butt";
    for (let x = left; x <= right; x += 1) {
      ctx.moveTo(x, top);
      ctx.lineTo(x, bottom);
    }
    for (let y = top; y <= bottom; y += 1) {
      ctx.moveTo(left, y);
      ctx.lineTo(right, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  function scheduleRender(): void {
    if (renderRaf || !active) return;
    renderRaf = requestAnimationFrame(() => {
      renderRaf = 0;
      if (active) renderNow();
    });
  }

  function schedulePrefetchSlice(): void {
    if (prefetchSliceRaf || !active || fullCanvasStale || pendingPrefetchSlices.length === 0) return;
    prefetchSliceRaf = requestAnimationFrame(() => {
      prefetchSliceRaf = 0;
      if (!active || fullCanvasStale || pendingPrefetchSlices.length === 0) return;
      let sliced = 0;
      while (pendingPrefetchSlices.length > 0 && sliced < 3) {
        const coord = pendingPrefetchSlices.shift()!;
        const key = tileKey(coord.tx, coord.ty);
        if (cache.has(key)) continue;
        sliceFromSourceCanvas(coord.tx, coord.ty);
        sliced += 1;
      }
      if (pendingPrefetchSlices.length > 0) schedulePrefetchSlice();
    });
  }

  /** Paints the screen-sized viewport canvas from cached visible tiles (+ overview backdrop when missing). */
  function renderNow(): void {
    if (!active) return;
    if (stageW < 1 || stageH < 1) ensureStageSize();
    if (stageW < 1 || stageH < 1) return;
    const docW = sourceCanvas.width;
    const docH = sourceCanvas.height;
    if (docW < 1 || docH < 1) return;

    const dpr = tileCanvas.width / stageW;
    const view = lastView;

    const { visible, prefetch, docBounds } = computeTilePlan({
      docW,
      docH,
      stageW,
      stageH,
      view,
      panDx,
      panDy,
    });

    const missingVisible: TileCoord[] = [];
    const missingPrefetch: TileCoord[] = [];
    const nextPrefetchSlices: TileCoord[] = [];
    keepKeysScratch.clear();

    for (const coord of visible) {
      const key = tileKey(coord.tx, coord.ty);
      keepKeysScratch.add(key);
      let entry = cache.get(key);
      if (!entry && !fullCanvasStale) {
        entry = sliceFromSourceCanvas(coord.tx, coord.ty) ?? undefined;
      }
      if (entry) {
        entry.lastUsed = ++useTick;
        if (entry.stale) missingVisible.push(coord);
      } else {
        missingVisible.push(coord);
      }
    }

    for (const coord of prefetch) {
      const key = tileKey(coord.tx, coord.ty);
      keepKeysScratch.add(key);
      const entry = cache.get(key);
      if (entry) {
        entry.lastUsed = ++useTick;
        if (entry.stale) missingPrefetch.push(coord);
      } else if (!fullCanvasStale) {
        nextPrefetchSlices.push(coord);
      } else {
        missingPrefetch.push(coord);
      }
    }

    evictExcess(keepKeysScratch);

    // Draw stage frame: exact inverse of `viewport.screenToCanvas`.
    tileCtx!.setTransform(dpr, 0, 0, dpr, 0, 0);
    tileCtx!.fillStyle = readStageBgColor();
    tileCtx!.fillRect(0, 0, stageW, stageH);

    if (visible.length > 0) {
      const clipX0 = docBounds.minX;
      const clipY0 = docBounds.minY;
      const clipX1 = docBounds.maxX;
      const clipY1 = docBounds.maxY;
      const clipW = clipX1 - clipX0;
      const clipH = clipY1 - clipY0;

      let presentVisibleCount = 0;
      for (const coord of visible) {
        if (cache.has(tileKey(coord.tx, coord.ty))) {
          presentVisibleCount += 1;
        }
      }
      const allVisibleCached = presentVisibleCount === visible.length;

      tileCtx!.save();
      tileCtx!.translate(stageW * 0.5 + view.panX, stageH * 0.5 + view.panY);
      tileCtx!.rotate(view.rotation);
      tileCtx!.scale(view.scale, view.scale);
      tileCtx!.translate(-docW * 0.5, -docH * 0.5);

      const smoothing = pickSmoothing(sampling, view.scale, dpr);
      tileCtx!.imageSmoothingEnabled = smoothing.enabled;
      tileCtx!.imageSmoothingQuality = smoothing.quality;

      if (clipW > 0 && clipH > 0) {
        // Paint the transparency checkerboard once over the exact screen-visible document clip.
        paintCheckerboard(tileCtx!, tileCanvas, clipX0, clipY0, clipW, clipH);
      }

      if (allVisibleCached) {
        // Fast path (99% of zoom, pan, and brush frames): every visible tile is already in cache,
        // so skip the expensive full-screen bicubic `overviewCanvas` upscale and per-tile checker overdraw.
        const isRotated = Math.abs(view.rotation) > 1e-4;
        const seamPad = isRotated ? 0.5 / Math.max(1, view.scale * dpr) : 0;
        for (const coord of visible) {
          const entry = cache.get(tileKey(coord.tx, coord.ty))!;
          if (seamPad > 0) {
            const padR = entry.x + entry.width < docW ? seamPad : 0;
            const padB = entry.y + entry.height < docH ? seamPad : 0;
            tileCtx!.drawImage(
              entry.canvas,
              0,
              0,
              entry.width,
              entry.height,
              entry.x,
              entry.y,
              entry.width + padR,
              entry.height + padB,
            );
          } else {
            tileCtx!.drawImage(entry.canvas, entry.x, entry.y, entry.width, entry.height);
          }
        }
      } else {
        // Fallback while panning faster than worker tile fetches: fill missing regions from overview,
        // then stamp already-cached sharp tiles on top with their own clean checker background.
        if (clipW > 0 && clipH > 0 && overviewReady && overviewCanvas) {
          const sx = overviewCanvas.width / docW;
          const sy = overviewCanvas.height / docH;
          const prevQuality = tileCtx!.imageSmoothingQuality;
          tileCtx!.imageSmoothingQuality = "low";
          tileCtx!.drawImage(
            overviewCanvas,
            clipX0 * sx,
            clipY0 * sy,
            clipW * sx,
            clipH * sy,
            clipX0,
            clipY0,
            clipW,
            clipH,
          );
          tileCtx!.imageSmoothingQuality = prevQuality;
        }
        for (const coord of visible) {
          const entry = cache.get(tileKey(coord.tx, coord.ty));
          if (!entry) continue;
          paintCheckerboard(tileCtx!, tileCanvas, entry.x, entry.y, entry.width, entry.height);
          tileCtx!.drawImage(entry.canvas, entry.x, entry.y, entry.width, entry.height);
        }
      }

      if (clipW > 0 && clipH > 0) {
        drawPixelGrid(tileCtx!, docW, docH, view.scale, dpr, clipX0, clipY0, clipX1, clipY1);
      }

      tileCtx!.restore();
    }

    // Queue missing visible tiles ahead of prefetch tiles; discard obsolete queue from prior pan.
    if (fullCanvasStale) {
      pendingFetchCoords = [...missingVisible, ...missingPrefetch];
      drainFetchQueue();
    } else if (nextPrefetchSlices.length > 0) {
      pendingPrefetchSlices = nextPrefetchSlices;
      schedulePrefetchSlice();
    }
  }

  function enterTiledMode(): void {
    if (active) return;
    ensureStageSize();
    // Always discard any leftover cache from a prior tiled session before slicing fresh tiles.
    clearCache();
    overviewReady = false;
    if (!fullCanvasStale) captureOverviewFromSource();
    active = true;
    exitSyncing = false;
    tileCanvas.hidden = false;
    renderNow();
    stage.classList.add("is-tiled-viewport");
  }

  function finishExitTiledMode(): void {
    active = false;
    exitSyncing = false;
    generation += 1;
    clearCache();
    overviewReady = false;
    fullCanvasStale = false;
    tileCanvas.hidden = true;
    stage.classList.remove("is-tiled-viewport");
  }

  function exitTiledMode(): void {
    if (!active || exitSyncing) return;
    if (!fullCanvasStale) {
      finishExitTiledMode();
      return;
    }
    exitSyncing = true;
    const myExitGen = generation;
    void source
      .syncFullCanvas()
      .then(() => {
        if (exitSyncing && myExitGen === generation) {
          fullCanvasStale = false;
          finishExitTiledMode();
        }
      })
      .catch(() => {
        if (exitSyncing && myExitGen === generation) finishExitTiledMode();
      });
  }

  return {
    isActive(): boolean {
      return active;
    },

    setSampling(mode: CanvasSampling): void {
      if (sampling === mode) return;
      sampling = mode;
      if (active) renderNow();
    },

    syncView(view: CanvasViewState): void {
      panDx = view.panX - lastView.panX;
      panDy = view.panY - lastView.panY;
      lastView = { ...view };

      const docW = sourceCanvas.width;
      const docH = sourceCanvas.height;
      if (stageW < 1 || stageH < 1) ensureStageSize();
      const wantTiled = shouldUseTiledViewport(
        docW,
        docH,
        view.scale,
        active,
        clampDprToBudget(resolveRenderDpr(), stageW, stageH),
      );

      if (wantTiled && !active) {
        enterTiledMode();
        return;
      }
      if (!wantTiled && active) {
        exitTiledMode();
        // Keep rendering the tiled canvas until the exit sync lands so nothing flickers.
        if (active) renderNow();
        return;
      }
      if (active) {
        if (exitSyncing) exitSyncing = false;
        renderNow();
      }
    },

    applyDirtyRects(rects: number[], pixels: Uint8Array): boolean {
      if (!active) return false;
      fullCanvasStale = true;
      let offset = 0;
      let touchedAny = false;
      for (let i = 0; i + 3 < rects.length; i += 4) {
        const rx = rects[i]!;
        const ry = rects[i + 1]!;
        const rw = rects[i + 2]!;
        const rh = rects[i + 3]!;
        const area = rw * rh * 4;
        if (area <= 0 || offset + area > pixels.length) break;
        const rectBytes = pixels.subarray(offset, offset + area);
        offset += area;
        touchedAny = true;

        const tx0 = Math.floor(rx / TILE_PX);
        const ty0 = Math.floor(ry / TILE_PX);
        const tx1 = Math.floor((rx + rw - 1) / TILE_PX);
        const ty1 = Math.floor((ry + rh - 1) / TILE_PX);

        for (let ty = ty0; ty <= ty1; ty += 1) {
          for (let tx = tx0; tx <= tx1; tx += 1) {
            const entry = cache.get(tileKey(tx, ty));
            if (!entry) continue;
            const ix0 = Math.max(rx, entry.x);
            const iy0 = Math.max(ry, entry.y);
            const ix1 = Math.min(rx + rw, entry.x + entry.width);
            const iy1 = Math.min(ry + rh, entry.y + entry.height);
            const iw = ix1 - ix0;
            const ih = iy1 - iy0;
            if (iw <= 0 || ih <= 0) continue;

            ensurePatchBuffer(iw, ih);
            const dstStride = patchCapW * 4;
            const srcStride = rw * 4;
            const copyBytes = iw * 4;
            const scratch = patchScratch!;
            for (let row = 0; row < ih; row += 1) {
              const srcStart = (iy0 - ry + row) * srcStride + (ix0 - rx) * 4;
              scratch.set(rectBytes.subarray(srcStart, srcStart + copyBytes), row * dstStride);
            }
            entry.ctx.putImageData(patchImage!, ix0 - entry.x, iy0 - entry.y, 0, 0, iw, ih);
            entry.lastUsed = ++useTick;
            syncOverviewTile(entry);
          }
        }
      }
      if (touchedAny) scheduleRender();
      return true;
    },

    invalidateAll(): boolean {
      generation += 1;
      inFlightKeys.clear();
      pendingFetchCoords = [];
      if (!active) {
        clearCache();
        overviewReady = false;
        fullCanvasStale = false;
        return false;
      }
      // Stale-while-revalidate: keep crisp cached tiles on screen while
      // re-fetching updated pixels in place so the canvas never flashes the
      // 512px overview fallback during undo, layer edits, or frame switches.
      for (const entry of cache.values()) {
        entry.stale = true;
      }
      fullCanvasStale = true;
      renderNow();
      return true;
    },

    invalidateLayout(): void {
      stageW = 0;
      stageH = 0;
      if (active) {
        ensureStageSize();
        renderNow();
      }
    },

    onDocumentResized(): void {
      generation += 1;
      clearCache();
      overviewReady = false;
      fullCanvasStale = false;
      if (active) finishExitTiledMode();
    },

    destroy(): void {
      if (renderRaf) cancelAnimationFrame(renderRaf);
      renderRaf = 0;
      if (prefetchSliceRaf) cancelAnimationFrame(prefetchSliceRaf);
      prefetchSliceRaf = 0;
      generation += 1;
      clearCache();
      freePool.length = 0;
      overviewCanvas = null;
      overviewCtx = null;
      overviewReady = false;
      finishExitTiledMode();
    },
  };
}
