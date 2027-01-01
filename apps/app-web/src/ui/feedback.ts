// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Toast notifications (design language §4.4, level L1/L2).
 *
 * Native `window.alert` is banned: it blocks the compositor, can't be styled and
 * pauses drawing. This module is the single non-blocking channel for "something
 * happened" or "this action can't run, here is why".
 *
 * Only the latest toast is shown (no stack). It sits above the screen midline,
 * or at the top of the painting stage when the caller asks for canvas placement.
 *
 * Levels:
 *  - `info` / `success` → L1, auto-dismiss after 2s.
 *  - `warn` / `error`   → L2, includes the reason and stays until dismissed.
 */

import { setIcon } from "../icons";
import { shellScale } from "../shell-scale";
import {
  TOAST_BASE_CLASS,
  TOAST_CANVAS_SHIFT_CLASS,
  TOAST_CLOSE_CLASS,
  TOAST_ENTER_CLASS,
  TOAST_ERROR_CLASS,
  TOAST_HOST_CLASS,
  TOAST_ICON_CLASS,
  TOAST_LEAVE_CLASS,
  TOAST_OK_CLASS,
  TOAST_TEXT_CLASS,
  TOAST_WARN_CLASS,
} from "./ui-chrome-tw";

export type NotifyLevel = "info" | "success" | "warn" | "error";

/** Material glyph per level; text always accompanies it (§4.4 two channels). */
const ICON_BY_LEVEL: Record<NotifyLevel, string> = {
  info: "info",
  success: "check_circle",
  warn: "warning",
  error: "error",
};

const AUTO_DISMISS_MS = 2000;

let host: HTMLElement | null = null;
/** Clears the previous toast's timer when a newer one replaces it. */
let activeDismiss: (() => void) | null = null;

/** Lazily creates the fixed toast host; kept out of index.html so it costs nothing until used. */
function ensureHost(): HTMLElement {
  if (host?.isConnected) return host;
  const element = document.createElement("div");
  element.className = TOAST_HOST_CLASS;
  element.setAttribute("role", "status");
  element.setAttribute("aria-live", "polite");
  document.body.append(element);
  host = element;
  return element;
}

/** Where a toast is anchored. Canvas placement follows the visible painting stage. */
export type NotifyPlace = "screen" | "canvas";

/** Gap between the painting stage's top edge and a stage-anchored toast. */
const STAGE_TIP_GAP_PX = 12;

/** True when two viewport rectangles share any area. */
function rectsOverlap(a: DOMRect, b: DOMRect): boolean {
  return a.bottom > b.top && a.top < b.bottom && a.left < b.right && a.right > b.left;
}

/**
 * Places the toast host on the screen midline, or at the top of `#canvasStage`.
 * The stage is the gray viewport around the paper, not the paper itself.
 * Canvas coordinates come from getBoundingClientRect, so they are divided by
 * the shell scale before they are written as fixed CSS pixels.
 */
function placeHost(parent: HTMLElement, place: NotifyPlace): void {
  const stage = place === "canvas" ? document.getElementById("canvasStage") : null;
  if (!stage) {
    parent.classList.remove("is-canvas", TOAST_CANVAS_SHIFT_CLASS);
    parent.style.left = "";
    parent.style.top = "";
    return;
  }
  const rect = stage.getBoundingClientRect();
  const scale = shellScale();
  parent.classList.add("is-canvas", TOAST_CANVAS_SHIFT_CLASS);
  parent.style.left = `${(rect.left + rect.width / 2) / scale}px`;
  parent.style.top = `${(rect.top + STAGE_TIP_GAP_PX) / scale}px`;
}

/**
 * Drops a stage toast below the corner cluster only when the toast itself
 * would cover it. The cluster can sit on the stage's top-right without
 * touching a centered toast, and that case must stay at the stage top.
 */
function clearStudioCluster(parent: HTMLElement): void {
  if (!parent.classList.contains("is-canvas")) return;
  const cluster = document.getElementById("studioCluster");
  if (!cluster) return;
  const hostRect = parent.getBoundingClientRect();
  const clusterRect = cluster.getBoundingClientRect();
  if (hostRect.width === 0 || !rectsOverlap(hostRect, clusterRect)) return;
  parent.style.top = `${(clusterRect.bottom + STAGE_TIP_GAP_PX) / shellScale()}px`;
}

/** Removes every toast currently in the host (instant, no leave animation). */
export function clearToasts(): void {
  activeDismiss?.();
  activeDismiss = null;
  const parent = host;
  if (!parent) return;
  parent.replaceChildren();
}

/**
 * Shows a short message. Replaces any visible toast so only one tip is on screen.
 * L1 levels self-dismiss; L2 levels stay until the user clicks close.
 * `place` defaults to the screen midline; `"canvas"` anchors at the top of the painting stage.
 */
export function notify(message: string, level: NotifyLevel = "info", place: NotifyPlace = "screen"): void {
  const parent = ensureHost();
  placeHost(parent, place);
  clearToasts();

  const toast = document.createElement("div");
  toast.className = `${TOAST_BASE_CLASS} ${TOAST_ENTER_CLASS} is-${level}`;

  const icon = document.createElement("span");
  const iconTone =
    level === "success" ? TOAST_OK_CLASS : level === "warn" ? TOAST_WARN_CLASS : level === "error" ? TOAST_ERROR_CLASS : "";
  icon.className = [TOAST_ICON_CLASS, iconTone].filter(Boolean).join(" ");
  setIcon(icon, ICON_BY_LEVEL[level]);

  const text = document.createElement("span");
  text.className = TOAST_TEXT_CLASS;
  text.textContent = message;

  toast.append(icon, text);

  const sticky = level === "warn" || level === "error";
  let timer = 0;

  /** Removes the toast and clears any pending auto-dismiss timer. */
  function dismiss(): void {
    window.clearTimeout(timer);
    if (activeDismiss === dismiss) activeDismiss = null;
    if (!toast.isConnected) return;
    toast.classList.remove("[transition:opacity_var(--ui-spring-snug),transform_var(--ui-spring-snug)]");
    toast.classList.add("is-leaving", ...TOAST_LEAVE_CLASS.split(/\s+/).filter(Boolean));
    window.setTimeout(() => toast.remove(), 120);
  }

  activeDismiss = dismiss;

  if (sticky) {
    const close = document.createElement("button");
    close.type = "button";
    close.className = TOAST_CLOSE_CLASS;
    close.setAttribute("aria-label", "关闭提示");
    setIcon(close, "close");
    close.addEventListener("click", () => dismiss());
    toast.append(close);
  }

  parent.append(toast);
  requestAnimationFrame(() => {
    toast.classList.remove("translate-y-[6px]", "opacity-0");
  });
  clearStudioCluster(parent);
  if (!sticky) timer = window.setTimeout(dismiss, AUTO_DISMISS_MS);
}
