// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Disables browser chrome that fights a painting shell: page pinch-zoom,
 * Safari double-tap zoom, ctrl/cmd+wheel zoom, text selection callouts, and
 * context menus outside form fields. App-owned canvas pinch/pan stays in
 * touch-gestures.
 */

/** Max gap between two taps that Safari treats as a page-zoom double-tap. */
const DOUBLE_TAP_ZOOM_MS = 350;

/** True when the event target is a field that still needs native editing UX. */
function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const el = target.closest("input, textarea, select, [contenteditable='true']");
  return Boolean(el);
}

/**
 * True for chrome that must keep rapid taps (undo, tools, menus).
 * Double-tap zoom blocking must not swallow their click/pointerup.
 */
function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest(
      "button, a, input, textarea, select, label, summary, option, [role='button'], [role='menuitem'], [contenteditable='true']",
    ),
  );
}

/** Installs one-shot document listeners; safe to call once at boot. */
export function installBrowserGuards(): void {
  const blockZoomGesture = (event: Event): void => {
    event.preventDefault();
  };
  // Safari legacy pinch-zoom on the document (not our canvas gesture layer).
  document.addEventListener("gesturestart", blockZoomGesture, { passive: false });
  document.addEventListener("gesturechange", blockZoomGesture, { passive: false });
  document.addEventListener("gestureend", blockZoomGesture, { passive: false });

  // iOS/iPadOS Safari ignores `user-scalable=no` and can pinch-zoom the visual
  // viewport when two fingers touch chrome or before canvas gestures capture,
  // pushing fixed/right-aligned buttons off the right edge. Block native
  // multi-touch zoom globally while the board is active.
  const blockBoardMultiTouch = (event: TouchEvent): void => {
    if (document.documentElement.dataset.appMode !== "board") return;
    if (event.touches.length < 2) return;
    if (isEditableTarget(event.target)) return;
    event.preventDefault();
  };
  document.addEventListener("touchstart", blockBoardMultiTouch, { passive: false, capture: true });
  document.addEventListener("touchmove", blockBoardMultiTouch, { passive: false, capture: true });

  // iOS Safari still double-tap zooms even with user-scalable=no (a11y override).
  // Only block on non-interactive surfaces so toolbar taps stay 1:1 with presses.
  let lastTouchEndAt = 0;
  document.addEventListener(
    "touchend",
    (event) => {
      if (isEditableTarget(event.target) || isInteractiveTarget(event.target)) return;
      if (event.touches.length > 0) return;
      const now = Date.now();
      if (now - lastTouchEndAt <= DOUBLE_TAP_ZOOM_MS) {
        event.preventDefault();
      }
      lastTouchEndAt = now;
    },
    { passive: false, capture: true },
  );

  document.addEventListener(
    "wheel",
    (event) => {
      if (event.ctrlKey || event.metaKey) event.preventDefault();
    },
    { passive: false, capture: true },
  );

  document.addEventListener(
    "contextmenu",
    (event) => {
      if (isEditableTarget(event.target)) return;
      event.preventDefault();
    },
    { capture: true },
  );

  document.addEventListener(
    "dragstart",
    (event) => {
      if (isEditableTarget(event.target)) return;
      // Keep file inputs working; block image/link ghost drags on chrome.
      if (event.target instanceof HTMLInputElement && event.target.type === "file") return;
      event.preventDefault();
    },
    { capture: true },
  );

  document.addEventListener(
    "selectstart",
    (event) => {
      if (isEditableTarget(event.target)) return;
      event.preventDefault();
    },
    { capture: true },
  );
}
