// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Browser fullscreen with the prefixes still required by older Safari, Edge,
 * and Chromium shells such as Huawei Browser. The request asks the browser to
 * hide its tabs and toolbar so the page can fill the screen. iPhone Safari has
 * no element fullscreen, so callers leave the windowed layout unchanged when
 * this returns false.
 */

type FullscreenDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitFullscreenEnabled?: boolean;
  mozFullScreenElement?: Element | null;
  msFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => void;
  webkitCancelFullScreen?: () => void;
  mozCancelFullScreen?: () => void;
  msExitFullscreen?: () => void;
};

type FullscreenElement = HTMLElement & {
  webkitRequestFullscreen?: () => void;
  webkitRequestFullScreen?: () => void;
  mozRequestFullScreen?: () => void;
  msRequestFullscreen?: () => void;
};

const CHANGE_EVENTS = [
  "fullscreenchange",
  "webkitfullscreenchange",
  "mozfullscreenchange",
  "MSFullscreenChange",
] as const;

/** Element the browser is currently showing fullscreen, across prefixed APIs. */
export function browserFullscreenElement(): Element | null {
  const doc = document as FullscreenDocument;
  return (
    doc.fullscreenElement ??
    doc.webkitFullscreenElement ??
    doc.mozFullScreenElement ??
    doc.msFullscreenElement ??
    null
  );
}

/**
 * Asks the browser to fullscreen `target` and hide its navigation UI.
 * Must run inside the click that requested it. Returns false when the API
 * is missing or the browser refuses. Engines that reject the options object
 * get a second request with no options.
 */
export async function enterBrowserFullscreen(
  target: HTMLElement = document.documentElement,
): Promise<boolean> {
  const el = target as FullscreenElement;
  try {
    if (typeof el.requestFullscreen === "function") {
      try {
        await el.requestFullscreen({ navigationUI: "hide" });
      } catch {
        // A refused options dictionary is not the same as a refused fullscreen.
        if (!browserFullscreenElement()) await el.requestFullscreen();
      }
      return Boolean(browserFullscreenElement());
    }
    const legacy =
      el.webkitRequestFullscreen ??
      el.webkitRequestFullScreen ??
      el.mozRequestFullScreen ??
      el.msRequestFullscreen;
    if (!legacy) return false;
    legacy.call(el);
    return true;
  } catch {
    return false;
  }
}

/** Leaves browser fullscreen when this document is the one showing it. */
export async function exitBrowserFullscreen(): Promise<void> {
  if (!browserFullscreenElement()) return;
  const doc = document as FullscreenDocument;
  try {
    if (typeof doc.exitFullscreen === "function") {
      await doc.exitFullscreen();
      return;
    }
    const legacy =
      doc.webkitExitFullscreen ??
      doc.webkitCancelFullScreen ??
      doc.mozCancelFullScreen ??
      doc.msExitFullscreen;
    legacy?.call(doc);
  } catch {
    // Escape or the browser chrome may already have left fullscreen.
  }
}

/** Subscribes to fullscreen enter and exit, including prefixed event names. */
export function onBrowserFullscreenChange(handler: () => void): () => void {
  for (const name of CHANGE_EVENTS) document.addEventListener(name, handler);
  return () => {
    for (const name of CHANGE_EVENTS) document.removeEventListener(name, handler);
  };
}
