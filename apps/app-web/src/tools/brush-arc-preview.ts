// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * S-stroke samples for a brush shown inside a radial-palette sector.
 *
 * The stroke is the same S as the brush library card, turned to sit in the
 * sector. Pressure is light at both ends and heaviest in the middle, and the
 * peak width follows the brush preset.
 */

/** One stroked piece of the arc, or one spray dot. */
export type ArcStrokePiece = {
  d: string;
  width: number;
  opacity: number;
};

export type ArcSprayDot = {
  x: number;
  y: number;
  r: number;
  opacity: number;
};

export type ArcBrushPreview = {
  pieces: ArcStrokePiece[];
  dots: ArcSprayDot[];
  blur: number;
};

type ArcLook = {
  base: number;
  alpha: number;
  blur?: number;
  spray?: number;
};

/** Peak width and opacity for the wheel preview. Unknown presets read as the round pen. */
const ARC_LOOK: Record<string, ArcLook> = {
  "classic/pen": { base: 5.2, alpha: 1 },
  "classic/gpen": { base: 6.2, alpha: 1 },
  "classic/fineliner": { base: 3.2, alpha: 1 },
  "classic/speed": { base: 5.0, alpha: 0.95 },
  "classic/dry-ink": { base: 6.0, alpha: 0.92 },
  "classic/wet-ink": { base: 7.4, alpha: 0.62, blur: 1.4 },
  "classic/airbrush-soft": { base: 11.5, alpha: 0.42, blur: 3.2 },
  "classic/airbrush-flow": { base: 9.5, alpha: 0.62, blur: 2.2 },
  "classic/airbrush-hard": { base: 8.5, alpha: 0.78, blur: 0.8 },
  "classic/airbrush-grain": { base: 10.5, alpha: 0.52, blur: 2.4 },
  "classic/pencil": { base: 3.4, alpha: 0.82 },
  "classic/tilt": { base: 6.4, alpha: 0.74 },
  "classic/chalk": { base: 7.4, alpha: 0.85 },
  "classic/grain-spray": { base: 8.5, alpha: 0.78, spray: 1 },
  "classic/soft-round": { base: 7.5, alpha: 0.86, blur: 1.6 },
  "classic/brush": { base: 7.0, alpha: 0.94 },
  "classic/impasto-flat": { base: 8.2, alpha: 0.95 },
  "classic/canvas-dry": { base: 8.0, alpha: 0.82 },
  "classic/watercolor": { base: 8.8, alpha: 0.54, blur: 1.8 },
  "classic/blender-soft": { base: 9.5, alpha: 0.44, blur: 2.6 },
  "classic/marker": { base: 8.5, alpha: 0.88 },
  "classic/calligraphy": { base: 6.8, alpha: 1 },
  "classic/willow": { base: 6.4, alpha: 0.9 },
  "classic/willow-edge": { base: 6.2, alpha: 1 },
  "classic/willow-fine": { base: 3.6, alpha: 1 },
  "classic/willow-dual": { base: 7.2, alpha: 0.55 },
  "classic/willow-blur": { base: 8.4, alpha: 0.58, blur: 2 },
};

/** Pressure envelope: near zero at the ends, full in the middle. */
function pressureAt(t: number): number {
  return Math.sin(Math.max(0, Math.min(1, t)) * Math.PI);
}

/** Point on the sector S: along the ring tangent, waving across the ring. */
function sPoint(
  cx: number,
  cy: number,
  radius: number,
  mid: number,
  halfLen: number,
  amp: number,
  t: number,
): { x: number; y: number } {
  const along = (t - 0.5) * 2 * halfLen;
  const wave = Math.sin(t * Math.PI * 2) * amp;
  const tx = -Math.sin(mid);
  const ty = Math.cos(mid);
  const rx = Math.cos(mid);
  const ry = Math.sin(mid);
  return {
    x: cx + radius * rx + along * tx + wave * rx,
    y: cy + radius * ry + along * ty + wave * ry,
  };
}

/** Short line between two S samples, used so each piece can carry its own width. */
function linePath(a: { x: number; y: number }, b: { x: number; y: number }): string {
  return `M ${a.x} ${a.y} L ${b.x} ${b.y}`;
}

/**
 * Builds the S stroke that replaces a brush icon inside one wheel sector.
 * `ring` is the radial thickness of the sector, used to keep the stroke inside it.
 */
export function brushArcPreview(
  cx: number,
  cy: number,
  radius: number,
  start: number,
  end: number,
  presetId: string | undefined,
  ring: number,
): ArcBrushPreview {
  const look = ARC_LOOK[presetId ?? ""] ?? ARC_LOOK["classic/pen"]!;
  const span = Math.max(0.08, end - start);
  const mid = (start + end) / 2;
  const peak = Math.min(ring * 0.42, Math.max(4.2, look.base * 1.45));
  const halfLen = Math.min(radius * span * 0.34, ring * 1.15);
  const amp = Math.max(3.2, (ring - peak) * 0.28);
  const pieces: ArcStrokePiece[] = [];
  const dots: ArcSprayDot[] = [];

  if (look.spray) {
    const count = 28;
    for (let i = 0; i <= count; i += 1) {
      const t = i / count;
      const pressure = pressureAt(t);
      const point = sPoint(cx, cy, radius, mid, halfLen, amp, t);
      const scatter = Math.sin(i * 2.3) * peak * 0.28 * pressure;
      dots.push({
        x: point.x + Math.cos(mid) * scatter,
        y: point.y + Math.sin(mid) * scatter,
        r: 0.6 + peak * 0.16 * (0.25 + 0.75 * pressure),
        opacity: look.alpha * (0.2 + 0.8 * pressure),
      });
    }
    return { pieces, dots, blur: 0 };
  }

  const steps = 20;
  for (let i = 0; i < steps; i += 1) {
    const t0 = i / steps;
    const t1 = (i + 1) / steps;
    const pressure = pressureAt((t0 + t1) / 2);
    pieces.push({
      d: linePath(
        sPoint(cx, cy, radius, mid, halfLen, amp, t0),
        sPoint(cx, cy, radius, mid, halfLen, amp, t1),
      ),
      width: Math.max(1.1, peak * (0.22 + 0.78 * pressure)),
      opacity: look.alpha * (0.55 + 0.45 * pressure),
    });
  }
  return { pieces, dots, blur: look.blur ?? 0 };
}
