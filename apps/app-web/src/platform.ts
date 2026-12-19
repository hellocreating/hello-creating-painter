// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Host detection for the web shell: theme + platform attributes.
 *
 * The design language (docs/web-ui-design-language.md §1.2 / §2.8) says platform
 * differences live in CSS token remapping keyed on `<html data-platform>`, never
 * in `if (isIOS)` branches inside components. So this module's only job is to
 * tag the root element and keep the native `color-scheme` in sync.
 */

import { isStatusDebugEnabled } from "./util/debug";
import { applyShellScale, SHELL_LAYOUT_MIN_WIDTH_PX } from "./shell-scale";
import { applyAccentColor } from "./ui/accent-color";

/** Values written to `<html data-platform>`; matches the token overrides in ui-tokens.css. */
export type ShellPlatform = "ios" | "android" | "harmony" | "desktop";

/** Workspace chrome: floating panels, or side docks on a wide computer window. */
export type ShellChrome = "float" | "dock";

/**
 * Design minimum width of the dock shell. Desktop windows narrower than this
 * keep the docks and scale down uniformly (see shell-scale.ts); they no longer
 * jump to floating chrome. Phones and tablets ignore it and always float.
 */
export const NARROW_CHROME_MAX_PX = SHELL_LAYOUT_MIN_WIDTH_PX;

/**
 * Short edge below this is a phone, even in landscape.
 * Tablets stay on the floating chrome but keep the tool rail.
 */
export const HANDSET_SHORT_EDGE_PX = 600;

const THEME_KEY = "hcp-theme";

/** Stored display-mode choice. Default when unset is dark (not system). */
export type ThemePreference = "dark" | "light" | "system";

/** Concrete skin painted on `<html data-theme>`. */
export type ResolvedTheme = "dark" | "light";

let systemThemeMql: MediaQueryList | null = null;
let systemThemeListener: ((event: MediaQueryListEvent) => void) | null = null;

/** True when the UA looks like an iPad pretending to be a Mac. */
function isIPadOsMasqueradingAsMac(ua: string): boolean {
  return /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
}

/**
 * Detects the host platform from the user agent.
 * Order matters: HarmonyOS phones also carry "Android", so it must be checked
 * before the Android branch or every Harmony device reports as Android.
 */
export function detectPlatform(): ShellPlatform {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || isIPadOsMasqueradingAsMac(ua)) return "ios";
  if (/HarmonyOS|OpenHarmony|ArkWeb/.test(ua)) return "harmony";
  if (/Android/.test(ua)) return "android";
  return "desktop";
}

/**
 * Chooses floating panels or side docks.
 * Phones and tablets always float. A desktop user agent keeps the docks at
 * every window width; a too-narrow window scales the whole shell instead of
 * reflowing it (shell-scale.ts). A desktop user agent whose only pointer is a
 * touch screen (a Windows tablet) is treated as a tablet.
 */
export function detectChrome(): ShellChrome {
  if (detectPlatform() !== "desktop") return "float";
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  const noHover = window.matchMedia("(hover: none)").matches;
  return coarse && noHover ? "float" : "dock";
}

/**
 * Writes chrome and the phone flag onto `<html>`.
 * `data-handset` is set only for floating chrome whose shorter side is under
 * {@link HANDSET_SHORT_EDGE_PX}, so a landscape phone still drops the rail.
 */
function applyChrome(): void {
  const root = document.documentElement;
  const chrome = detectChrome();
  // Avoid redundant DOM attribute writes; MutationObserver fires even when
  // dataset is assigned the same value, which doubled board resize work.
  if (root.dataset.chrome !== chrome) {
    root.dataset.chrome = chrome;
  }
  const shortEdge = Math.min(window.innerWidth, window.innerHeight);
  const wantHandset = chrome === "float" && shortEdge < HANDSET_SHORT_EDGE_PX;
  if (wantHandset) {
    if (root.dataset.handset !== "1") root.dataset.handset = "1";
  } else if ("handset" in root.dataset) {
    delete root.dataset.handset;
  }
  applyShellScale();
}

/**
 * Subscribes to chrome changes caused by a resize.
 * Returns a function that removes the subscription.
 */
export function watchChrome(listener: (chrome: ShellChrome) => void): () => void {
  const observer = new MutationObserver(() => {
    listener(document.documentElement.dataset.chrome === "float" ? "float" : "dock");
  });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-chrome"] });
  return () => observer.disconnect();
}

/** Reads the OS light/dark preference; missing matchMedia falls back to dark. */
function systemTheme(): ResolvedTheme {
  try {
    return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
  } catch {
    return "dark";
  }
}

/**
 * Stored display-mode preference.
 * Missing or unknown values resolve to dark so first launch stays dark.
 */
export function getThemePreference(): ThemePreference {
  try {
    const value = window.localStorage.getItem(THEME_KEY);
    if (value === "dark" || value === "light" || value === "system") return value;
  } catch {
    // Private mode: treat as unset.
  }
  return "dark";
}

/**
 * Resolves the skin to paint from a preference.
 * `system` follows `prefers-color-scheme`; unset preference callers should pass dark.
 */
export function resolveTheme(preference: ThemePreference = getThemePreference()): ResolvedTheme {
  return preference === "system" ? systemTheme() : preference;
}

/** Writes resolved theme tokens onto `<html>` without touching storage. */
function applyResolvedTheme(theme: ResolvedTheme): void {
  const root = document.documentElement;
  root.dataset.theme = theme;
  // Native widgets and scrollbars follow color-scheme, not our CSS tokens.
  root.style.colorScheme = theme;
  // Element Plus dark variables key off the `dark` class, not data-theme.
  root.classList.toggle("dark", theme === "dark");
  // Custom impression color overrides both theme blues, and must be recomputed
  // after the theme tokens change.
  applyAccentColor();
}

/** Stops listening for OS theme flips. */
function unwatchSystemTheme(): void {
  if (systemThemeMql && systemThemeListener) {
    systemThemeMql.removeEventListener("change", systemThemeListener);
  }
  systemThemeMql = null;
  systemThemeListener = null;
}

/** When preference is system, keep `data-theme` in sync with OS changes. */
function watchSystemTheme(): void {
  unwatchSystemTheme();
  try {
    systemThemeMql = window.matchMedia("(prefers-color-scheme: light)");
  } catch {
    return;
  }
  systemThemeListener = () => {
    if (getThemePreference() === "system") applyResolvedTheme(systemTheme());
  };
  systemThemeMql.addEventListener("change", systemThemeListener);
}

/**
 * Writes `data-theme`, `data-platform` and `color-scheme` onto <html>.
 * Safe to call once at boot; index.html already declares the same defaults so
 * the first paint cannot flash the wrong surface colour.
 */
export function initShellPlatform(): void {
  const root = document.documentElement;
  const preference = getThemePreference();
  applyResolvedTheme(resolveTheme(preference));
  if (preference === "system") watchSystemTheme();
  root.dataset.platform = detectPlatform();
  applyChrome();
  if (isStatusDebugEnabled()) root.dataset.debug = "1";
  else delete root.dataset.debug;
  // Capture so the attribute is set before the board measures the stage.
  window.addEventListener("resize", applyChrome, true);
  const narrow = window.matchMedia(`(max-width: ${NARROW_CHROME_MAX_PX}px)`);
  narrow.addEventListener("change", applyChrome);
}

/**
 * Persists a display-mode preference and applies the resolved skin.
 * Pass `system` to follow the OS; default when never set remains dark.
 */
export function setThemePreference(preference: ThemePreference): void {
  try {
    window.localStorage.setItem(THEME_KEY, preference);
  } catch {
    // Private mode: apply for this session only.
  }
  applyResolvedTheme(resolveTheme(preference));
  if (preference === "system") watchSystemTheme();
  else unwatchSystemTheme();
}

/** Persists and applies an explicit dark / light skin (not system). */
export function setTheme(theme: ResolvedTheme): void {
  setThemePreference(theme);
}
