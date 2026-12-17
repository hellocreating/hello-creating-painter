// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Desktop "app" scaling: dock chrome keeps its fixed design layout and the
 * whole shell scales down uniformly when the window is narrower than the
 * design width, instead of reflowing toolbars or jumping to floating chrome.
 * Float (phone/tablet) chrome never scales.
 *
 * The scale is applied in CSS as `transform: scale(var(--shell-scale))` on
 * <body> (see styles.css). Any JS that mixes viewport coordinates (clientX,
 * getBoundingClientRect) with in-page CSS pixels must convert through
 * {@link shellScale}.
 */

/** Design minimum width of the dock shell; below this the shell scales down. */
export const SHELL_LAYOUT_MIN_WIDTH_PX = 900;

/** Current shell scale factor in (0, 1]; 1 when unscaled or in float chrome. */
export function shellScale(): number {
  const raw = document.documentElement.style.getPropertyValue("--shell-scale");
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : 1;
}

/**
 * Recomputes `--shell-scale` from the chrome mode and window width.
 * Called from `applyChrome()` in platform.ts so it tracks resize and
 * chrome switches with no extra listener.
 */
export function applyShellScale(): void {
  const root = document.documentElement;
  if (root.dataset.chrome !== "dock") {
    root.style.removeProperty("--shell-scale");
    return;
  }
  const scale = Math.min(1, window.innerWidth / SHELL_LAYOUT_MIN_WIDTH_PX);
  if (scale >= 1) root.style.removeProperty("--shell-scale");
  else root.style.setProperty("--shell-scale", scale.toFixed(4));
}

/**
 * Replaces the native HTML5 drag image with a clone corrected for the shell
 * scale. Chromium snapshots the dragged element at its UNSCALED layout size,
 * ignoring the body's transform, so under `--shell-scale` the ghost looms
 * ~1/scale larger than the source and hides the drop targets. A clone sized
 * in layout px with its own `transform: scale(s)` is snapshotted at the
 * on-screen size instead. The cursor offset stays where the grab happened.
 */
export function setScaledDragImage(event: DragEvent, source: HTMLElement): void {
  const dt = event.dataTransfer;
  if (!dt) return;
  const rect = source.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const scale = shellScale();

  const ghost = source.cloneNode(true) as HTMLElement;
  ghost.style.position = "fixed";
  ghost.style.left = "-10000px";
  ghost.style.top = "0";
  ghost.style.margin = "0";
  // Clone is detached from its layout context (flex/grid), so pin the size.
  ghost.style.width = `${rect.width / scale}px`;
  ghost.style.height = `${rect.height / scale}px`;
  ghost.style.boxSizing = "border-box";
  if (scale !== 1) {
    ghost.style.transform = `scale(${scale})`;
    ghost.style.transformOrigin = "top left";
  }
  document.body.append(ghost);
  // Grab point in visual px; the snapshot is at visual size, so it maps 1:1.
  dt.setDragImage(ghost, event.clientX - rect.left, event.clientY - rect.top);
  requestAnimationFrame(() => ghost.remove());
}
