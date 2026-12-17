// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Debug switches that must never leak into a release build.
 *
 * `import.meta.env.DEV` is a compile-time constant, so every branch below is
 * folded away by `vite build`; a production bundle cannot show debug chrome
 * even if someone passes `?debug=1`.
 */

/** localStorage key remembering the opt-in across dev reloads. */
const STATUS_DEBUG_KEY = "hcp-status-debug";

/**
 * Whether the floating status toast may render.
 *
 * Release builds: always false (the whole check compiles out).
 * Dev server: opt-in only, via `?debug=1` (remembered) or `?debug=0` to clear,
 * so a plain `npm run dev` still looks exactly like the shipped UI.
 */
export function isStatusDebugEnabled(): boolean {
  if (!import.meta.env.DEV) return false;

  const param = new URLSearchParams(window.location.search).get("debug");
  if (param === "1") {
    try {
      window.localStorage.setItem(STATUS_DEBUG_KEY, "1");
    } catch {
      /* private mode: the URL flag still applies for this page load */
    }
    return true;
  }
  if (param === "0") {
    try {
      window.localStorage.removeItem(STATUS_DEBUG_KEY);
    } catch {
      /* nothing to clear */
    }
    return false;
  }

  try {
    return window.localStorage.getItem(STATUS_DEBUG_KEY) === "1";
  } catch {
    return false;
  }
}
