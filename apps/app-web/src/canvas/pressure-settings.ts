/**
 * Pressure sensitivity switch and curve. One device-wide setting persisted in
 * localStorage; the pointer session maps every incoming pressure through it.
 * The curve is a cubic bézier between fixed endpoints (0,0) and (1,1), stored
 * as its two control points and baked into a lookup table for fast mapping.
 */

import { reactive, watch } from "vue";

const STORAGE_KEY = "hcp-pressure-v1";
/** Identity control points: pressure passes through unchanged. */
const IDENTITY_POINTS: [number, number, number, number] = [1 / 3, 1 / 3, 2 / 3, 2 / 3];
const LUT_SIZE = 256;

type PressureState = {
  enabled: boolean;
  /** Bézier control points P1 (x, y) and P2 (x, y), all inside the unit square. */
  points: [number, number, number, number];
};

/** Clamps into the unit square. */
function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** Reads the persisted setting, falling back to enabled + identity curve. */
function load(): PressureState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { enabled: true, points: [...IDENTITY_POINTS] };
    const parsed = JSON.parse(raw) as { enabled?: unknown; points?: unknown };
    const pts = Array.isArray(parsed.points) ? parsed.points.map((n) => clamp01(Number(n) || 0)) : [];
    return {
      enabled: parsed.enabled !== false,
      points: pts.length === 4 ? (pts as [number, number, number, number]) : [...IDENTITY_POINTS],
    };
  } catch {
    return { enabled: true, points: [...IDENTITY_POINTS] };
  }
}

/** Shared reactive setting; the menu editor and the pointer session both use it. */
export const pressureSettings = reactive<PressureState>(load());

/** Cubic bézier at t for one axis between the fixed endpoint values 0 and 1. */
function bezier(c1: number, c2: number, t: number): number {
  const u = 1 - t;
  return 3 * u * u * t * c1 + 3 * u * t * t * c2 + t * t * t;
}

/** Bakes the curve into 256 entries, solving y(x) by walking the parameter. */
function buildLut(points: readonly number[]): number[] {
  const steps = 512;
  // x(t) is monotonic because control x stays inside [0, 1].
  const samples: { x: number; y: number }[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    samples.push({ x: bezier(points[0], points[2], t), y: bezier(points[1], points[3], t) });
  }
  const table: number[] = new Array<number>(LUT_SIZE);
  let cursor = 0;
  for (let i = 0; i < LUT_SIZE; i += 1) {
    const x = i / (LUT_SIZE - 1);
    while (cursor < steps && samples[cursor + 1].x < x) cursor += 1;
    const a = samples[cursor];
    const b = samples[Math.min(steps, cursor + 1)];
    const span = b.x - a.x;
    const mix = span > 1e-9 ? Math.min(1, Math.max(0, (x - a.x) / span)) : 0;
    table[i] = clamp01(a.y + (b.y - a.y) * mix);
  }
  return table;
}

let lut = buildLut(pressureSettings.points);

// Sync flush: a stroke that starts right after an edit must already see the
// new curve, so the LUT rebuild cannot wait for the render queue.
watch(
  pressureSettings,
  () => {
    lut = buildLut(pressureSettings.points);
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ enabled: pressureSettings.enabled, points: pressureSettings.points }),
      );
    } catch {
      // Private mode still gets the curve for the session.
    }
  },
  { deep: true, flush: "sync" },
);

/**
 * Maps device pressure through the curve. With the switch off every press is
 * treated as a full press so strokes stay uniform (mouse-like).
 */
export function mapPressure(pressure: number): number {
  if (!pressureSettings.enabled) return 1;
  const x = clamp01(pressure) * (LUT_SIZE - 1);
  const i = Math.min(LUT_SIZE - 2, Math.floor(x));
  const f = x - i;
  return lut[i] * (1 - f) + lut[i + 1] * f;
}

/** Samples the curve in unit coordinates for the editor's SVG path. */
export function sampleCurve(count: number): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  for (let i = 0; i <= count; i += 1) {
    const t = i / count;
    out.push({
      x: bezier(pressureSettings.points[0], pressureSettings.points[2], t),
      y: bezier(pressureSettings.points[1], pressureSettings.points[3], t),
    });
  }
  return out;
}

/** Restores the identity curve. */
export function resetPressureCurve(): void {
  pressureSettings.points.splice(0, 4, ...IDENTITY_POINTS);
}
