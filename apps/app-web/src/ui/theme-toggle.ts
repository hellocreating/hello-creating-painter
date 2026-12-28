// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Legacy imperative theme flip helper. Prefer ThemeToggle.vue in settings.
 * Explicit dark/light only; system follow lives in platform.setThemePreference.
 */

import { iconHtml, setIcon } from "../icons";
import { WS_BTN_ICON_CLASS } from "./ui-tw";
import { resolveTheme, setTheme } from "../platform";

/** Theme currently painted on the document element. */
function currentTheme(): "dark" | "light" {
  return resolveTheme();
}

/** Topbar button. `bindThemeToggle` fills the label for the theme it will enter. */
export function themeToggleHtml(): string {
  return `<button type="button" class="ws-btn" data-theme-toggle>${iconHtml("light_mode", WS_BTN_ICON_CLASS)}<span data-theme-label>浅色</span></button>`;
}

/**
 * Points every theme button under `root` at the skin it will switch to,
 * and flips `data-theme` on click.
 */
export function bindThemeToggle(root: ParentNode): void {
  const button = root.querySelector<HTMLButtonElement>("[data-theme-toggle]");
  if (!button || button.dataset.bound === "1") return;
  button.dataset.bound = "1";

  /** Shows the destination theme, not the one already on screen. */
  const sync = (): void => {
    const nextLabel = currentTheme() === "dark" ? "浅色" : "深色";
    const icon = currentTheme() === "dark" ? "light_mode" : "dark_mode";
    button.setAttribute("aria-label", `切换到${nextLabel}`);
    button.title = `切换到${nextLabel}`;
    const glyph = button.querySelector(".ws-btn-icon");
    if (glyph instanceof HTMLElement) setIcon(glyph, icon);
    const label = button.querySelector("[data-theme-label]");
    if (label) label.textContent = nextLabel;
  };

  sync();
  button.addEventListener("click", () => {
    setTheme(currentTheme() === "dark" ? "light" : "dark");
    sync();
  });
}
