// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Shared impression color. One saved hex overrides the theme default blue in
 * both dark and light. Derived weak, line, strong, and on-accent values are
 * written as inline variables on <html> so they beat the token blocks.
 */

import { hexToRgb, rgbToHex } from "../color/color-math";

const ACCENT_KEY = "hcp-accent";
const HEX = /^#[0-9a-fA-F]{6}$/;

/** Session copy used when localStorage cannot be read or written. */
let sessionAccent: string | null = null;

const ACCENT_VARS = [
  "--ui-accent",
  "--ui-accent-weak",
  "--ui-accent-line",
  "--ui-accent-strong",
  "--ui-on-accent",
] as const;

/** Returns a normalized #rrggbb, or null when the value is not a 6-digit hex. */
export function normalizeAccentHex(value: string): string | null {
  const hex = value.trim();
  if (!HEX.test(hex)) return null;
  return hex.toLowerCase();
}

/** Reads the saved custom impression color, or null when the theme default is in use. */
export function getSavedAccentColor(): string | null {
  try {
    const raw = window.localStorage.getItem(ACCENT_KEY);
    if (raw) return normalizeAccentHex(raw);
  } catch {
    return sessionAccent;
  }
  return sessionAccent;
}

/** Turns a computed CSS color into #rrggbb when it is hex or rgb(). */
function cssColorToHex(value: string): string | null {
  const hex = normalizeAccentHex(value);
  if (hex) return hex;
  const parts = value.match(
    /^rgba?\(\s*([\d.]+)\s*(?:,|\s)\s*([\d.]+)\s*(?:,|\s)\s*([\d.]+)/i,
  );
  if (!parts) return null;
  return rgbToHex(Number(parts[1]), Number(parts[2]), Number(parts[3]));
}

/** The impression color currently painted, custom or the theme default. */
export function getAccentColor(): string {
  const painted = getComputedStyle(document.documentElement).getPropertyValue("--ui-accent").trim();
  const fallback = document.documentElement.dataset.theme === "light" ? "#0a6ae0" : "#3d8eff";
  return cssColorToHex(painted) ?? getSavedAccentColor() ?? fallback;
}

/** Relative luminance of a #rrggbb color, 0 black to 1 white. */
function luminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const channel = (value: number): number => {
    const unit = value / 255;
    return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** Mixes a color toward white or black. Amount 0 keeps the source, 1 reaches the target. */
function mixToward(hex: string, toward: "white" | "black", amount: number): string {
  const { r, g, b } = hexToRgb(hex);
  const target = toward === "white" ? 255 : 0;
  const mix = (value: number): number => value + (target - value) * amount;
  return rgbToHex(mix(r), mix(g), mix(b));
}

/** Clears inline accent overrides so the active theme's default blue shows again. */
function clearAccentOverrides(root: HTMLElement): void {
  for (const name of ACCENT_VARS) root.style.removeProperty(name);
}

/**
 * Applies the saved impression color on top of the current theme.
 * Call after `data-theme` changes. No saved color restores the theme default.
 */
export function applyAccentColor(): void {
  const root = document.documentElement;
  const saved = getSavedAccentColor();
  if (!saved) {
    clearAccentOverrides(root);
    window.dispatchEvent(new Event("hcp-accent"));
    return;
  }
  paintAccent(saved);
}

/** Saves a custom impression color and paints it immediately. Invalid values are ignored. */
export function setAccentColor(hex: string): void {
  const next = normalizeAccentHex(hex);
  if (!next) return;
  sessionAccent = next;
  try {
    window.localStorage.setItem(ACCENT_KEY, next);
    sessionAccent = null;
  } catch {
    // Private mode cannot persist; the session copy still covers a theme switch.
  }
  applyAccentColor();
}

/** Writes one impression color and its derived tokens onto the document element. */
function paintAccent(hex: string): void {
  const root = document.documentElement;
  const lightTheme = root.dataset.theme === "light";
  const { r, g, b } = hexToRgb(hex);
  root.style.setProperty("--ui-accent", hex);
  root.style.setProperty("--ui-accent-weak", `rgb(${r} ${g} ${b} / ${lightTheme ? 0.12 : 0.16})`);
  root.style.setProperty("--ui-accent-line", `rgb(${r} ${g} ${b} / ${lightTheme ? 0.5 : 0.55})`);
  root.style.setProperty(
    "--ui-accent-strong",
    mixToward(hex, lightTheme ? "black" : "white", lightTheme ? 0.22 : 0.38),
  );
  root.style.setProperty("--ui-on-accent", luminance(hex) > 0.55 ? "#141414" : "#ffffff");
  window.dispatchEvent(new Event("hcp-accent"));
}

/** Drops the custom impression color and returns to the theme default blue. */
export function resetAccentColor(): void {
  sessionAccent = null;
  try {
    window.localStorage.removeItem(ACCENT_KEY);
  } catch {
    // Private mode: clearing the session copy is enough for this session.
  }
  applyAccentColor();
}
