// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Places plugin floating windows and button-anchored popups in the scaled shell coordinate space.
 * Floating windows stay inside the viewport, remember their bounds per plugin panel, and support
 * header drag plus corner resize. Fullscreen page windows do not use this module.
 */

import { shellScale } from "../shell-scale";

export type WindowBox = {
  x: number;
  y: number;
  w: number;
  h: number;
};

export type FloatingWindowOptions = {
  storageKey?: string;
  defaultWidth?: number;
  defaultHeight?: number;
  minWidth?: number;
  minHeight?: number;
  resizable?: boolean;
  onBoundsChange?: (box: WindowBox) => void;
};

export type PopupPlacement = {
  left: number;
  top: number;
  side: "right" | "left" | "bottom" | "top";
};

const DEFAULT_MIN_W = 240;
const DEFAULT_MIN_H = 160;
const DEFAULT_W = 320;
const DEFAULT_H = 420;
const MARGIN = 16;
const POPUP_MARGIN = 12;
const POPUP_GAP = 8;
const BOUNDS_PREFIX = "hcp-plugin-window:";

/** Returns viewport dimensions converted into the scaled shell coordinate space. */
function viewportSize(scale = shellScale()): { width: number; height: number } {
  const inv = 1 / Math.max(0.01, scale);
  return {
    width: Math.max(1, window.innerWidth * inv),
    height: Math.max(1, window.innerHeight * inv),
  };
}

/** Keeps a window box inside the given viewport, clamping size first and then origin. */
export function clampWindow(
  box: WindowBox,
  viewW?: number,
  viewH?: number,
  minWidth = DEFAULT_MIN_W,
  minHeight = DEFAULT_MIN_H,
): WindowBox {
  const viewport = viewW != null && viewH != null ? { width: viewW, height: viewH } : viewportSize();
  const width = Math.max(1, viewport.width);
  const height = Math.max(1, viewport.height);
  const minW = Math.min(Math.max(120, minWidth), width);
  const minH = Math.min(Math.max(100, minHeight), height);
  const w = Math.min(Math.max(box.w, minW), width);
  const h = Math.min(Math.max(box.h, minH), height);
  const x = Math.min(Math.max(box.x, 0), Math.max(0, width - w));
  const y = Math.min(Math.max(box.y, 0), Math.max(0, height - h));
  return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
}

/** Reads the minimum safe top offset so floating windows clear the top bar and mobile palette puck. */
function defaultTopOffset(scale = shellScale()): number {
  if (typeof document === "undefined") return 64;
  const inv = 1 / Math.max(0.01, scale);
  let minY = 64;
  const puck = document.getElementById("mobilePalettePuck");
  if (puck) {
    const style = window.getComputedStyle(puck);
    if (style.display !== "none" && style.visibility !== "hidden") {
      const rect = puck.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        minY = Math.max(minY, Math.ceil(rect.bottom * inv + 10));
      }
    }
  }
  const topBar = document.querySelector<HTMLElement>("#studioCluster, #dockTop");
  if (topBar) {
    const rect = topBar.getBoundingClientRect();
    if (rect.height > 0 && rect.top < 120) {
      minY = Math.max(minY, Math.ceil(rect.bottom * inv + 10));
    }
  }
  return minY;
}

/** True when a persisted window header collides directly with the visible `#mobilePalettePuck`. */
function headerCollidesWithPalettePuck(box: WindowBox, scale = shellScale()): boolean {
  if (typeof document === "undefined") return false;
  const puck = document.getElementById("mobilePalettePuck");
  if (!puck) return false;
  const style = window.getComputedStyle(puck);
  if (style.display === "none" || style.visibility === "hidden") return false;
  const rect = puck.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  const inv = 1 / Math.max(0.01, scale);
  const px0 = rect.left * inv;
  const py0 = rect.top * inv;
  const px1 = rect.right * inv;
  const py1 = rect.bottom * inv;
  const hx0 = box.x;
  const hy0 = box.y;
  const hx1 = box.x + box.w;
  const hy1 = box.y + 44;
  return hx0 < px1 && hx1 > px0 && hy0 < py1 && hy1 > py0;
}

/** Computes the default floating box near the upper right of the scaled viewport, below any top-right chrome puck. */
export function defaultWindowBox(
  viewW?: number,
  viewH?: number,
  preferred?: { width?: number; height?: number; minWidth?: number; minHeight?: number },
): WindowBox {
  const viewport = viewW != null && viewH != null ? { width: viewW, height: viewH } : viewportSize();
  const minW = preferred?.minWidth ?? DEFAULT_MIN_W;
  const minH = preferred?.minHeight ?? DEFAULT_MIN_H;
  const w = Math.min(preferred?.width ?? DEFAULT_W, Math.max(minW, viewport.width - MARGIN * 2));
  const h = Math.min(preferred?.height ?? DEFAULT_H, Math.max(minH, viewport.height - MARGIN * 2));
  const startY = viewW == null && viewH == null ? defaultTopOffset() : 64;
  return clampWindow({ x: viewport.width - w - MARGIN, y: startY, w, h }, viewport.width, viewport.height, minW, minH);
}

/** Loads persisted window bounds from localStorage, returning null if missing or invalid. */
function loadSavedBox(storageKey: string | undefined): WindowBox | null {
  if (!storageKey) return null;
  try {
    const raw = window.localStorage.getItem(`${BOUNDS_PREFIX}${storageKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<WindowBox>;
    if (
      typeof parsed.x !== "number" ||
      typeof parsed.y !== "number" ||
      typeof parsed.w !== "number" ||
      typeof parsed.h !== "number"
    ) {
      return null;
    }
    return { x: parsed.x, y: parsed.y, w: parsed.w, h: parsed.h };
  } catch {
    return null;
  }
}

/** Saves window bounds to localStorage so reopened panels keep their position and size. */
function saveBox(storageKey: string | undefined, box: WindowBox): void {
  if (!storageKey) return;
  try {
    window.localStorage.setItem(`${BOUNDS_PREFIX}${storageKey}`, JSON.stringify(box));
  } catch {
    // Ignore quota or private-browsing storage errors.
  }
}

/** Writes a clamped box onto a fixed plugin window element. */
export function applyWindowBox(
  root: HTMLElement,
  box: WindowBox,
  minWidth = DEFAULT_MIN_W,
  minHeight = DEFAULT_MIN_H,
): WindowBox {
  const next = clampWindow(box, undefined, undefined, minWidth, minHeight);
  root.style.left = `${next.x}px`;
  root.style.top = `${next.y}px`;
  root.style.width = `${next.w}px`;
  root.style.height = `${next.h}px`;
  return next;
}

/** Reads the window box currently applied to the element in scaled shell coordinates. */
export function readWindowBox(root: HTMLElement): WindowBox {
  const inv = 1 / Math.max(0.01, shellScale());
  const rect = root.getBoundingClientRect();
  return {
    x: rect.left * inv,
    y: rect.top * inv,
    w: rect.width * inv,
    h: rect.height * inv,
  };
}

/**
 * Computes smart popup placement next to an anchor rect (right -> left -> bottom -> top),
 * keeping the panel fully inside the scaled viewport.
 */
export function computePopupPlacement(
  panelW: number,
  panelH: number,
  anchor: DOMRect | null,
  viewW?: number,
  viewH?: number,
  scale = shellScale(),
): PopupPlacement {
  const inv = 1 / Math.max(0.01, scale);
  const viewport = viewW != null && viewH != null ? { width: viewW, height: viewH } : viewportSize(scale);
  if (!anchor) {
    const left = Math.max(POPUP_MARGIN, viewport.width - panelW - POPUP_MARGIN);
    const top = Math.max(POPUP_MARGIN, Math.min(viewport.height - panelH - POPUP_MARGIN, POPUP_MARGIN + 48));
    return { left: Math.round(left), top: Math.round(top), side: "left" };
  }

  const aLeft = anchor.left * inv;
  const aRight = anchor.right * inv;
  const aTop = anchor.top * inv;
  const aBottom = anchor.bottom * inv;

  const fitsRight = aRight + POPUP_GAP + panelW <= viewport.width - POPUP_MARGIN;
  const fitsLeft = aLeft - POPUP_GAP - panelW >= POPUP_MARGIN;
  const fitsBottom = aBottom + POPUP_GAP + panelH <= viewport.height - POPUP_MARGIN;
  const fitsTop = aTop - POPUP_GAP - panelH >= POPUP_MARGIN;

  let side: PopupPlacement["side"] = "right";
  let left = aRight + POPUP_GAP;
  let top = aTop;

  if (fitsRight) {
    side = "right";
    left = aRight + POPUP_GAP;
    top = aTop;
  } else if (fitsLeft) {
    side = "left";
    left = aLeft - panelW - POPUP_GAP;
    top = aTop;
  } else if (fitsBottom) {
    side = "bottom";
    left = aLeft;
    top = aBottom + POPUP_GAP;
  } else if (fitsTop) {
    side = "top";
    left = aLeft;
    top = aTop - panelH - POPUP_GAP;
  } else {
    side = aLeft > viewport.width / 2 ? "left" : "right";
    left = side === "left" ? aLeft - panelW - POPUP_GAP : aRight + POPUP_GAP;
    top = aTop;
  }

  left = Math.max(POPUP_MARGIN, Math.min(viewport.width - panelW - POPUP_MARGIN, left));
  top = Math.max(POPUP_MARGIN, Math.min(viewport.height - panelH - POPUP_MARGIN, top));
  return { left: Math.round(left), top: Math.round(top), side };
}

/** Places a popup element next to its anchor button and writes `data-side` for motion tuning. */
export function placeAnchoredPopup(panel: HTMLElement, anchor: DOMRect | null): PopupPlacement {
  const width = panel.offsetWidth || 240;
  const height = panel.offsetHeight || 140;
  const placed = computePopupPlacement(width, height, anchor);
  panel.style.left = `${placed.left}px`;
  panel.style.top = `${placed.top}px`;
  panel.dataset.side = placed.side;
  return placed;
}

/**
 * Lets the header move the window and the corner handle resize it.
 * Returns a disposer that removes pointer and viewport listeners.
 */
export function bindFloatingWindow(
  root: HTMLElement,
  head: HTMLElement,
  handle: HTMLElement | null,
  options: FloatingWindowOptions = {},
): () => void {
  const minW = options.minWidth ?? DEFAULT_MIN_W;
  const minH = options.minHeight ?? DEFAULT_MIN_H;
  const resizable = options.resizable !== false && handle != null;
  const saved = loadSavedBox(options.storageKey);
  const adjustedSaved =
    saved && headerCollidesWithPalettePuck(saved)
      ? { ...saved, y: Math.max(saved.y, defaultTopOffset()) }
      : saved;
  const initial =
    adjustedSaved ??
    defaultWindowBox(undefined, undefined, {
      width: options.defaultWidth,
      height: options.defaultHeight,
      minWidth: minW,
      minHeight: minH,
    });
  let box = applyWindowBox(root, initial, minW, minH);
  let drag: { kind: "move" | "resize"; pointer: number; startX: number; startY: number; origin: WindowBox } | null =
    null;

  /** Starts a move or resize gesture from one primary pointer. */
  function begin(kind: "move" | "resize", event: PointerEvent): void {
    if (event.button !== 0) return;
    if (kind === "move" && (event.target as HTMLElement | null)?.closest("button, input, select, textarea, a")) {
      return;
    }
    event.preventDefault();
    drag = { kind, pointer: event.pointerId, startX: event.clientX, startY: event.clientY, origin: box };
    try {
      root.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointer events may not support capture.
    }
  }

  /** Updates the window box in scaled shell coordinates while dragging. */
  function move(event: PointerEvent): void {
    if (!drag || event.pointerId !== drag.pointer) return;
    const inv = 1 / Math.max(0.01, shellScale());
    const dx = (event.clientX - drag.startX) * inv;
    const dy = (event.clientY - drag.startY) * inv;
    if (drag.kind === "move") {
      box = applyWindowBox(root, { ...drag.origin, x: drag.origin.x + dx, y: drag.origin.y + dy }, minW, minH);
      options.onBoundsChange?.(box);
      return;
    }
    box = applyWindowBox(root, { ...drag.origin, w: drag.origin.w + dx, h: drag.origin.h + dy }, minW, minH);
    options.onBoundsChange?.(box);
  }

  /** Finishes the gesture, releases pointer capture, and persists bounds. */
  function end(event: PointerEvent): void {
    if (!drag || event.pointerId !== drag.pointer) return;
    drag = null;
    try {
      if (root.hasPointerCapture(event.pointerId)) root.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore release errors when capture was lost.
    }
    saveBox(options.storageKey, box);
    options.onBoundsChange?.(box);
  }

  /** Clamps the floating window back inside the viewport when the window resizes. */
  function onViewport(): void {
    box = applyWindowBox(root, readWindowBox(root), minW, minH);
  }

  const onHeadDown = (event: PointerEvent) => begin("move", event);
  const onHandleDown = (event: PointerEvent) => begin("resize", event);

  head.addEventListener("pointerdown", onHeadDown);
  if (resizable && handle) handle.addEventListener("pointerdown", onHandleDown);
  root.addEventListener("pointermove", move);
  root.addEventListener("pointerup", end);
  root.addEventListener("pointercancel", end);
  window.addEventListener("resize", onViewport);

  return () => {
    head.removeEventListener("pointerdown", onHeadDown);
    if (resizable && handle) handle.removeEventListener("pointerdown", onHandleDown);
    root.removeEventListener("pointermove", move);
    root.removeEventListener("pointerup", end);
    root.removeEventListener("pointercancel", end);
    window.removeEventListener("resize", onViewport);
  };
}
