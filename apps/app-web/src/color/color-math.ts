// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Color conversion helpers ported from inkmesh ColorMath (HSV / HSL / hex).
 */

export type Rgb = { r: number; g: number; b: number };
export type Hsv = { h: number; s: number; v: number };
export type Hsl = { h: number; s: number; l: number };

/** Clamps a number into [lo, hi]. */
export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** Snaps a 0–1 unit toward edges so full-channel picks are reachable. */
export function snapUnit(t: number): number {
  const n = clamp(t, 0, 1);
  if (n >= 0.998) return 1;
  if (n <= 0.002) return 0;
  return n;
}

/** Snaps a 0–1 unit to a 0–100 percent with edge snap. */
export function snapPercent(t: number): number {
  return snapUnit(t) * 100;
}

/** Packs RGB channels into a #rrggbb string. */
export function rgbToHex(r: number, g: number, b: number): string {
  const ch = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, "0");
  return `#${ch(r)}${ch(g)}${ch(b)}`;
}

/** Parses #rrggbb into RGB 0–255; invalid input yields black. */
export function hexToRgb(hex: string): Rgb {
  const h = String(hex || "#000000").replace("#", "");
  if (h.length !== 6) return { r: 0, g: 0, b: 0 };
  return {
    r: parseInt(h.slice(0, 2), 16),
    g: parseInt(h.slice(2, 4), 16),
    b: parseInt(h.slice(4, 6), 16),
  };
}

/** Converts RGB 0–255 to HSV (h 0–360, s/v 0–100). */
export function rgbToHsv(r: number, g: number, b: number): Hsv {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
    else if (max === gn) h = ((bn - rn) / d + 2) * 60;
    else h = ((rn - gn) / d + 4) * 60;
  }
  const s = max === 0 ? 0 : (d / max) * 100;
  return { h, s, v: max * 100 };
}

/** Converts HSV to #rrggbb; full sat/value uses integer sectors. */
export function hsvToRgb(h: number, s: number, v: number): string {
  let sat = s / 100;
  let val = v / 100;
  if (sat >= 0.999 && val >= 0.999) return hsvToRgbFull(h);
  const c = val * sat;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = val - c;
  let rp = 0;
  let gp = 0;
  let bp = 0;
  if (h < 60) {
    rp = c;
    gp = x;
  } else if (h < 120) {
    rp = x;
    gp = c;
  } else if (h < 180) {
    gp = c;
    bp = x;
  } else if (h < 240) {
    gp = x;
    bp = c;
  } else if (h < 300) {
    rp = x;
    bp = c;
  } else {
    rp = c;
    bp = x;
  }
  return rgbToHex((rp + m) * 255, (gp + m) * 255, (bp + m) * 255);
}

/** Exact RGB for full-saturation, full-value hue sectors. */
function hsvToRgbFull(h: number): string {
  const hue = ((h % 360) + 360) % 360;
  const sector = Math.floor(hue / 60);
  const f = (hue % 60) / 60;
  switch (sector) {
    case 0:
      return rgbToHex(255, Math.round(f * 255), 0);
    case 1:
      return rgbToHex(Math.round((1 - f) * 255), 255, 0);
    case 2:
      return rgbToHex(0, 255, Math.round(f * 255));
    case 3:
      return rgbToHex(0, Math.round((1 - f) * 255), 255);
    case 4:
      return rgbToHex(Math.round(f * 255), 0, 255);
    default:
      return rgbToHex(255, 0, Math.round((1 - f) * 255));
  }
}

/** Converts RGB 0–255 to HSL (h 0–360, s/l 0–100). */
export function rgbToHsl(r: number, g: number, b: number): Hsl {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
    else if (max === gn) h = ((bn - rn) / d + 2) / 6;
    else h = ((rn - gn) / d + 4) / 6;
  }
  return { h: h * 360, s: s * 100, l: l * 100 };
}

/** Converts HSL to #rrggbb. */
export function hslToRgb(h: number, s: number, l: number): string {
  const hn = h / 360;
  const sn = s / 100;
  const ln = l / 100;
  if (sn === 0) {
    const v = ln * 255;
    return rgbToHex(v, v, v);
  }
  const q = ln < 0.5 ? ln * (1 + sn) : ln + sn - ln * sn;
  const p = 2 * ln - q;
  const hue2rgb = (t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * ((2 / 3) - tt) * 6;
    return p;
  };
  return rgbToHex(hue2rgb(hn + 1 / 3) * 255, hue2rgb(hn) * 255, hue2rgb(hn - 1 / 3) * 255);
}

/**
 * RGB hues of the six spectrum corners, paired with the same corners on the
 * traditional RYB painter's wheel. Yellow sits at 60° in RGB and at 120° on
 * that wheel, so blue (240°) lands opposite orange.
 */
const RGB_HUE_ANCHORS = [0, 60, 120, 180, 240, 300, 360];
const RYB_HUE_ANCHORS = [0, 120, 180, 210, 240, 300, 360];

/** Piecewise-linear hue remap between two anchor tables. */
function mapHue(h: number, from: number[], to: number[]): number {
  const hue = ((h % 360) + 360) % 360;
  for (let i = 0; i < from.length - 1; i++) {
    if (hue <= from[i + 1]) {
      const span = from[i + 1] - from[i];
      const t = span === 0 ? 0 : (hue - from[i]) / span;
      return to[i] + t * (to[i + 1] - to[i]);
    }
  }
  return to[to.length - 1];
}

/**
 * Complementary colour on the traditional RYB painter's wheel.
 * Red pairs with green, yellow with violet, blue with orange.
 * Saturation and value stay put; greys have no hue and stay unchanged.
 * Used by the mobile palette's complement chip.
 */
export function complementHex(hex: string): string {
  const { r, g, b } = hexToRgb(hex);
  const hsv = rgbToHsv(r, g, b);
  if (hsv.s === 0) return rgbToHex(r, g, b);
  const ryb = mapHue(hsv.h, RGB_HUE_ANCHORS, RYB_HUE_ANCHORS);
  const rgbHue = mapHue((ryb + 180) % 360, RYB_HUE_ANCHORS, RGB_HUE_ANCHORS);
  return hsvToRgb(((rgbHue % 360) + 360) % 360, hsv.s, hsv.v);
}

/** True when value is a normalized #rrggbb hex. */
export function isHexColor(value: string): boolean {
  return /^#[0-9a-f]{6}$/.test(String(value || "").toLowerCase());
}
