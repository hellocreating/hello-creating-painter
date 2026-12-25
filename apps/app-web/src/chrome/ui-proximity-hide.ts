// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Gently fades floating UI panels in top-toolbar mode when an active brush stroke
 * gets close to them, preventing chrome from obstructing the drawing area.
 */

const PROXIMITY_MARGIN_PX = 48;
const HIDDEN_CLASS = "is-proximity-hidden";
const TARGET_SELECTORS = [
  "#soRailSliders",
  ".studio-history-group",
  "#mobilePalettePuck",
  ".canvas-corner",
  ".anim-bar",
].join(", ");

/** Returns true when the point lies within `margin` px of the given DOMRect. */
function isNearRect(x: number, y: number, rect: DOMRect, margin: number): boolean {
  if (rect.width === 0 || rect.height === 0) return false;
  return (
    x >= rect.left - margin &&
    x <= rect.right + margin &&
    y >= rect.top - margin &&
    y <= rect.bottom + margin
  );
}

/** Attaches proximity auto-hide listeners to the canvas stage. Returns a cleanup function. */
export function mountUiProximityHide(stage: HTMLElement): () => void {
  let activePointerId: number | null = null;
  let faded = new Set<HTMLElement>();

  /** Restores opacity on all currently faded floating UI elements. */
  const clearAll = (): void => {
    for (const el of faded) {
      el.classList.remove(HIDDEN_CLASS);
    }
    faded.clear();
  };

  /** Updates which floating elements are faded based on the current pointer position. */
  const updateAt = (x: number, y: number): void => {
    const root = document.documentElement;
    if (root.dataset.chrome !== "float" || root.dataset.toolbar !== "top") {
      clearAll();
      return;
    }
    const next = new Set<HTMLElement>();
    document.querySelectorAll<HTMLElement>(TARGET_SELECTORS).forEach((el) => {
      if (el.hidden) return;
      if (isNearRect(x, y, el.getBoundingClientRect(), PROXIMITY_MARGIN_PX)) {
        next.add(el);
      }
    });
    for (const el of faded) {
      if (!next.has(el)) el.classList.remove(HIDDEN_CLASS);
    }
    for (const el of next) {
      if (!faded.has(el)) el.classList.add(HIDDEN_CLASS);
    }
    faded = next;
  };

  const onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    activePointerId = event.pointerId;
    updateAt(event.clientX, event.clientY);
  };

  const onPointerMove = (event: PointerEvent): void => {
    if (activePointerId !== event.pointerId) return;
    updateAt(event.clientX, event.clientY);
  };

  const onPointerEnd = (event: PointerEvent): void => {
    if (activePointerId !== event.pointerId) return;
    activePointerId = null;
    clearAll();
  };

  stage.addEventListener("pointerdown", onPointerDown);
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerEnd);
  window.addEventListener("pointercancel", onPointerEnd);

  return () => {
    clearAll();
    stage.removeEventListener("pointerdown", onPointerDown);
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerEnd);
    window.removeEventListener("pointercancel", onPointerEnd);
  };
}
