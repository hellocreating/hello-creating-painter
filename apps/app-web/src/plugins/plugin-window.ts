// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Places one plugin window on the screen and lets the user drag and resize it.
 * The box always stays inside the viewport. Fullscreen popups do not use this.
 */

export type WindowBox = {
  x: number;
  y: number;
  w: number;
  h: number;
};

const MIN_W = 220;
const MIN_H = 160;
const MARGIN = 16;

/** Keeps a window box inside the current viewport, including after the window shrinks. */
export function clampWindow(box: WindowBox, viewW = window.innerWidth, viewH = window.innerHeight): WindowBox {
  const width = Math.max(1, viewW);
  const height = Math.max(1, viewH);
  const minW = Math.min(MIN_W, width);
  const minH = Math.min(MIN_H, height);
  const w = Math.min(Math.max(box.w, minW), width);
  const h = Math.min(Math.max(box.h, minH), height);
  const x = Math.min(Math.max(box.x, 0), Math.max(0, width - w));
  const y = Math.min(Math.max(box.y, 0), Math.max(0, height - h));
  return { x, y, w, h };
}

/** Default floating box: near the upper right, fully on screen. */
export function defaultWindowBox(viewW = window.innerWidth, viewH = window.innerHeight): WindowBox {
  const w = Math.min(320, Math.max(MIN_W, viewW - MARGIN * 2));
  const h = Math.min(420, Math.max(MIN_H, viewH - MARGIN * 2));
  return clampWindow({ x: viewW - w - MARGIN, y: 64, w, h }, viewW, viewH);
}

/** Writes a clamped box onto a fixed plugin window. */
export function applyWindowBox(root: HTMLElement, box: WindowBox): WindowBox {
  const next = clampWindow(box);
  root.style.left = `${next.x}px`;
  root.style.top = `${next.y}px`;
  root.style.width = `${next.w}px`;
  root.style.height = `${next.h}px`;
  return next;
}

/** Reads the window box currently applied to the element. */
export function readWindowBox(root: HTMLElement): WindowBox {
  const rect = root.getBoundingClientRect();
  return { x: rect.left, y: rect.top, w: rect.width, h: rect.height };
}

/**
 * Lets the header move the window and the corner handle resize it.
 * Returns a disposer that drops the pointer and viewport listeners.
 */
export function bindFloatingWindow(root: HTMLElement, head: HTMLElement, handle: HTMLElement): () => void {
  let box = applyWindowBox(root, defaultWindowBox());
  let drag: { kind: "move" | "resize"; pointer: number; startX: number; startY: number; origin: WindowBox } | null = null;

  /** Starts a move or resize gesture from one pointer. */
  function begin(kind: "move" | "resize", event: PointerEvent): void {
    if (event.button !== 0) return;
    if (kind === "move" && (event.target as HTMLElement | null)?.closest("button")) return;
    event.preventDefault();
    drag = { kind, pointer: event.pointerId, startX: event.clientX, startY: event.clientY, origin: box };
    root.setPointerCapture(event.pointerId);
  }

  /** Updates the box while the captured pointer moves. */
  function move(event: PointerEvent): void {
    if (!drag || event.pointerId !== drag.pointer) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (drag.kind === "move") {
      box = applyWindowBox(root, { ...drag.origin, x: drag.origin.x + dx, y: drag.origin.y + dy });
      return;
    }
    box = applyWindowBox(root, { ...drag.origin, w: drag.origin.w + dx, h: drag.origin.h + dy });
  }

  /** Ends the gesture and releases the pointer. */
  function end(event: PointerEvent): void {
    if (!drag || event.pointerId !== drag.pointer) return;
    drag = null;
    if (root.hasPointerCapture(event.pointerId)) root.releasePointerCapture(event.pointerId);
  }

  /** Pulls the window back on screen after the viewport changes. */
  function onViewport(): void {
    box = applyWindowBox(root, readWindowBox(root));
  }

  head.addEventListener("pointerdown", (event) => begin("move", event));
  handle.addEventListener("pointerdown", (event) => begin("resize", event));
  root.addEventListener("pointermove", move);
  root.addEventListener("pointerup", end);
  root.addEventListener("pointercancel", end);
  window.addEventListener("resize", onViewport);

  return () => {
    window.removeEventListener("resize", onViewport);
  };
}
