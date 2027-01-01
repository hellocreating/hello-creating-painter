// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Disposable zero-latency wet ink overlay ("Wet/Dry" split).
 *
 * Paints lightweight temporary ink on the main thread on the exact frame of
 * `pointerdown` / `pointermove`, then clears as soon as authoritative Rust
 * pixels blit onto the dry canvas. Never touches `hcp-document` or sync state.
 */

import type { BrushParams, PointerSample } from "@hcp/brush-api";

export type WetOverlayHandle = {
  /** Starts a wet preview dot at normalized document coordinates. */
  begin(sample: PointerSample, params: BrushParams): void;
  /** Extends the wet preview path to the latest normalized coordinate. */
  move(sample: PointerSample, params: BrushParams): void;
  /** Ends the active wet stroke; keeps the ink visible until authoritative blit clears it. */
  end(): void;
  /** Clears all temporary wet ink once authoritative pixels have landed. */
  clear(): void;
  /** Resizes the overlay backing store to match the document canvas. */
  syncSize(): void;
  /** Removes the overlay element from the DOM. */
  destroy(): void;
};

/**
 * Disabled by default so fast strokes never show a flat 2D preview line that
 * disagrees with authoritative Rust brush texture, grain, wet-edge, and blend.
 */
const WET_OVERLAY_ENABLED = false;

/** Maximum brush diameter that uses lightweight wet preview (larger soft brushes stay dry-only). */
const MAX_WET_SIZE = 64;

/** Creates a disposable wet overlay canvas aligned directly over `drawCanvas`. */
export function createWetOverlay(drawCanvas: HTMLCanvasElement): WetOverlayHandle {
  if (!WET_OVERLAY_ENABLED) {
    // Avoid allocating a full-document GPU canvas (up to 64 MB) and extra compositor
    // layer while the wet overlay is disabled.
    return {
      begin() {},
      move() {},
      end() {},
      clear() {},
      syncSize() {},
      destroy() {},
    };
  }
  const overlay = document.createElement("canvas");
  overlay.className = "hcp-wet-overlay";
  overlay.style.position = "absolute";
  overlay.style.left = "0";
  overlay.style.top = "0";
  overlay.style.width = "100%";
  overlay.style.height = "100%";
  overlay.style.pointerEvents = "none";
  overlay.style.zIndex = "2";
  overlay.width = drawCanvas.width || 1;
  overlay.height = drawCanvas.height || 1;

  const parent = drawCanvas.parentElement;
  if (parent) {
    if (getComputedStyle(parent).position === "static") {
      parent.style.position = "relative";
    }
    parent.insertBefore(overlay, drawCanvas.nextSibling);
  }

  // Request low-latency desynchronized backing store when supported by the browser.
  const ctx =
    (overlay.getContext("2d", { desynchronized: true }) as CanvasRenderingContext2D | null) ??
    overlay.getContext("2d");

  let active = false;
  let dirty = false;
  let lastX = 0;
  let lastY = 0;

  /** Syncs the overlay pixel buffer dimensions with the authoritative canvas. */
  function syncSize(): void {
    const w = drawCanvas.width || 1;
    const h = drawCanvas.height || 1;
    if (overlay.width !== w || overlay.height !== h) {
      overlay.width = w;
      overlay.height = h;
      dirty = false;
      active = false;
    }
  }

  /** True when the active brush parameters are eligible for lightweight wet preview. */
  function canPreview(params: BrushParams): boolean {
    if (!WET_OVERLAY_ENABLED) return false;
    if (!ctx) return false;
    if (params.tool !== "brush") return false;
    if (params.size > MAX_WET_SIZE) return false;
    const op = params.opacity ?? 1;
    return op > 0.01;
  }

  /** Computes a visual wet stroke width from dock diameter and normalized pressure. */
  function strokeWidth(size: number, pressure?: number): number {
    const p = pressure != null && Number.isFinite(pressure) && pressure > 0 ? Math.min(1, pressure) : 0.5;
    return Math.max(1, size * (0.25 + 0.75 * p));
  }

  return {
    begin(sample, params) {
      if (!canPreview(params) || !ctx) {
        active = false;
        return;
      }
      syncSize();
      const x = sample.x * overlay.width;
      const y = sample.y * overlay.height;
      const r = strokeWidth(params.size, sample.pressure) * 0.5;
      ctx.save();
      ctx.globalAlpha = Math.min(0.88, (params.opacity ?? 1) * 0.9);
      ctx.fillStyle = params.color;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      lastX = x;
      lastY = y;
      active = true;
      dirty = true;
    },

    move(sample, params) {
      if (!active || !ctx) return;
      const x = sample.x * overlay.width;
      const y = sample.y * overlay.height;
      if (Math.hypot(x - lastX, y - lastY) < 0.35) return;
      ctx.save();
      ctx.globalAlpha = Math.min(0.88, (params.opacity ?? 1) * 0.9);
      ctx.strokeStyle = params.color;
      ctx.lineWidth = strokeWidth(params.size, sample.pressure);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(lastX, lastY);
      ctx.lineTo(x, y);
      ctx.stroke();
      ctx.restore();
      lastX = x;
      lastY = y;
      dirty = true;
    },

    end() {
      active = false;
    },

    clear() {
      if (!dirty || !ctx) return;
      ctx.clearRect(0, 0, overlay.width, overlay.height);
      dirty = false;
    },

    syncSize,

    destroy() {
      active = false;
      dirty = false;
      overlay.remove();
    },
  };
}
