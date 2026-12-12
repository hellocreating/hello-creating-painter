/**
 * Host detection for the web shell: theme + platform attributes.
 *
 * The design language (docs/web-ui-design-language.md §1.2 / §2.8) says platform
 * differences live in CSS token remapping keyed on `<html data-platform>`, never
 * in `if (isIOS)` branches inside components. So this module's only job is to
 * tag the root element and keep the native `color-scheme` in sync.
 */

/** Values written to `<html data-platform>`; matches the token overrides in ui-tokens.css. */
export type ShellPlatform = "ios" | "android" | "harmony" | "desktop";

/** Workspace chrome: floating panels on phones and tablets, side docks on computers. */
export type ShellChrome = "float" | "dock";

const THEME_KEY = "hcp-theme";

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
 * Chooses floating panels or side docks from the device, not the window width.
 * Phones and tablets float. Computers keep the docks, including a narrow window.
 * A desktop user agent whose only pointer is a touch screen (a Windows tablet)
 * is treated as a tablet.
 */
export function detectChrome(): ShellChrome {
  if (detectPlatform() !== "desktop") return "float";
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  const noHover = window.matchMedia("(hover: none)").matches;
  return coarse && noHover ? "float" : "dock";
}

/** Stored manual choice, or null when the user has not picked one. */
function storedTheme(): "dark" | "light" | null {
  try {
    const value = window.localStorage.getItem(THEME_KEY);
    return value === "dark" || value === "light" ? value : null;
  } catch {
    return null;
  }
}

/**
 * Resolves the theme to apply.
 *
 * Default is dark. A stored `hcp-theme` wins. The OS preference is not
 * followed: the light skin is an explicit toggle, not an automatic flip.
 */
export function resolveTheme(): "dark" | "light" {
  return storedTheme() ?? "dark";
}

/**
 * Writes `data-theme`, `data-platform` and `color-scheme` onto <html>.
 * Safe to call once at boot; index.html already declares the same defaults so
 * the first paint cannot flash the wrong surface colour.
 */
export function initShellPlatform(): void {
  const root = document.documentElement;
  const theme = resolveTheme();
  root.dataset.theme = theme;
  root.dataset.platform = detectPlatform();
  root.dataset.chrome = detectChrome();
  // Native widgets and scrollbars follow color-scheme, not our CSS tokens.
  root.style.colorScheme = theme;
}

/** Persists and applies a theme choice made from the topbar toggle. */
export function setTheme(theme: "dark" | "light"): void {
  try {
    window.localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Private mode: apply for this session only.
  }
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
}
