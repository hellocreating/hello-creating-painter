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
