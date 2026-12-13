/**
 * Disables browser chrome that fights a painting shell: page pinch-zoom,
 * ctrl/cmd+wheel zoom, text selection callouts, and context menus outside
 * form fields. App-owned canvas pinch/pan stays in touch-gestures.
 */

/** True when the event target is a field that still needs native editing UX. */
function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const el = target.closest("input, textarea, select, [contenteditable='true']");
  return Boolean(el);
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
