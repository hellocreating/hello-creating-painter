// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Brush feel settings shared by the Settings UI, pointer session, and Rust core.
 * Percentages live in `0..=100` for UI sliders and normalize to `0..=1` before
 * crossing into `hcp-wasm`.
 */

import { reactive, watch } from "vue";

const STORAGE_KEY = "hcp-brush-feel-v1";

export type FeelSettingsState = {
  /** Position stabilization strength (0 = raw tracking, 100 = strong inking). */
  posSmoothing: number;
  /** Independent pressure smoothing (0 = raw pressure, 100 = heavy damping). */
  pressureSmoothing: number;
  /** Start-of-stroke tip taper (0 = off). */
  startTaper: number;
  /** End-of-stroke flick taper (0 = off). */
  endTaper: number;
  /** Dry/wet ink medium offset (-100 = very dry flying-white, 0 = preset default, +100 = wet rim). */
  inkWetness: number;
  /** Hold still on canvas to eyedropper; turn off for zero-deadzone sketching. */
  longPressEyedropper: boolean;
  /** Allow pressure-sensitive stylus tips to trigger long-press eyedropper. */
  penLongPressEyedropper: boolean;
  /** After a stroke, hold still to redraw it as a line, ellipse, or rectangle. */
  quickShape: boolean;
  /** Stillness, in milliseconds, before a drawn stroke tries to become a shape. */
  quickShapeHoldMs: number;
  /** Pull a nearly level, upright, or 45° result onto that angle. */
  angleSnap: boolean;
};

/** Normalized feel config sent directly to `core_set_feel`. */
export type EngineFeelConfig = {
  posSmoothing: number;
  pressureSmoothing: number;
  startTaper: number;
  endTaper: number;
  inkWetness?: number;
};

const DEFAULT_FEEL: FeelSettingsState = {
  posSmoothing: 20,
  pressureSmoothing: 12,
  startTaper: 0,
  endTaper: 25,
  inkWetness: 0,
  longPressEyedropper: false,
  penLongPressEyedropper: false,
  quickShape: true,
  quickShapeHoldMs: 750,
  angleSnap: true,
};

/** Keeps the hold delay inside 200–3000ms (default 750ms, aligned with 画世界 Pro). */
function clampHoldMs(value: unknown, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(3000, Math.max(200, Math.round(n)));
}

/** Clamps a slider percentage into `0..=100`. */
function clampPct(value: unknown, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(100, Math.max(0, Math.round(n)));
}

/** Clamps a bipolar percentage into `-100..=100`. */
function clampBipolarPct(value: unknown, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(100, Math.max(-100, Math.round(n)));
}

/** Loads persisted feel knobs, falling back cleanly on corrupt or missing storage. */
function loadFeel(): FeelSettingsState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_FEEL };
    const parsed = JSON.parse(raw) as Partial<Record<keyof FeelSettingsState, unknown>>;
    return {
      posSmoothing: clampPct(parsed.posSmoothing, DEFAULT_FEEL.posSmoothing),
      pressureSmoothing: clampPct(parsed.pressureSmoothing, DEFAULT_FEEL.pressureSmoothing),
      startTaper: clampPct(parsed.startTaper, DEFAULT_FEEL.startTaper),
      endTaper: clampPct(parsed.endTaper, DEFAULT_FEEL.endTaper),
      inkWetness: clampBipolarPct(parsed.inkWetness, DEFAULT_FEEL.inkWetness),
      longPressEyedropper:
        typeof parsed.longPressEyedropper === "boolean"
          ? parsed.longPressEyedropper
          : DEFAULT_FEEL.longPressEyedropper,
      penLongPressEyedropper:
        typeof parsed.penLongPressEyedropper === "boolean"
          ? parsed.penLongPressEyedropper
          : DEFAULT_FEEL.penLongPressEyedropper,
      quickShape: typeof parsed.quickShape === "boolean" ? parsed.quickShape : DEFAULT_FEEL.quickShape,
      // Migrate the previous overly slow 3000ms default down to 750ms automatically.
      quickShapeHoldMs:
        parsed.quickShapeHoldMs === 3000
          ? DEFAULT_FEEL.quickShapeHoldMs
          : clampHoldMs(parsed.quickShapeHoldMs, DEFAULT_FEEL.quickShapeHoldMs),
      angleSnap: typeof parsed.angleSnap === "boolean" ? parsed.angleSnap : DEFAULT_FEEL.angleSnap,
    };
  } catch {
    return { ...DEFAULT_FEEL };
  }
}

/** Shared reactive feel store; read by the Settings dialog, pointer session, and host. */
export const feelSettings = reactive<FeelSettingsState>(loadFeel());

watch(
  feelSettings,
  () => {
    feelSettings.posSmoothing = clampPct(feelSettings.posSmoothing, DEFAULT_FEEL.posSmoothing);
    feelSettings.pressureSmoothing = clampPct(
      feelSettings.pressureSmoothing,
      DEFAULT_FEEL.pressureSmoothing,
    );
    feelSettings.startTaper = clampPct(feelSettings.startTaper, DEFAULT_FEEL.startTaper);
    feelSettings.endTaper = clampPct(feelSettings.endTaper, DEFAULT_FEEL.endTaper);
    feelSettings.inkWetness = clampBipolarPct(feelSettings.inkWetness, DEFAULT_FEEL.inkWetness);
    feelSettings.quickShapeHoldMs = clampHoldMs(feelSettings.quickShapeHoldMs, DEFAULT_FEEL.quickShapeHoldMs);
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          posSmoothing: feelSettings.posSmoothing,
          pressureSmoothing: feelSettings.pressureSmoothing,
          startTaper: feelSettings.startTaper,
          endTaper: feelSettings.endTaper,
          inkWetness: feelSettings.inkWetness,
          longPressEyedropper: feelSettings.longPressEyedropper,
          penLongPressEyedropper: feelSettings.penLongPressEyedropper,
          quickShape: feelSettings.quickShape,
          quickShapeHoldMs: feelSettings.quickShapeHoldMs,
          angleSnap: feelSettings.angleSnap,
        }),
      );
    } catch {
      // Private browsing still keeps in-memory settings for the session.
    }
  },
  { deep: true, flush: "sync" },
);

/** Returns the current normalized 0..1 feel config for the Rust brush core. */
export function currentEngineFeel(): EngineFeelConfig {
  return {
    posSmoothing: feelSettings.posSmoothing / 100,
    pressureSmoothing: feelSettings.pressureSmoothing / 100,
    startTaper: feelSettings.startTaper / 100,
    endTaper: feelSettings.endTaper / 100,
    inkWetness: feelSettings.inkWetness / 100,
  };
}

/** Pushes feel changes immediately into the active engine; returns an unsubscribe handle. */
export function watchEngineFeel(apply: (config: EngineFeelConfig) => void): () => void {
  apply(currentEngineFeel());
  return watch(
    () => [
      feelSettings.posSmoothing,
      feelSettings.pressureSmoothing,
      feelSettings.startTaper,
      feelSettings.endTaper,
      feelSettings.inkWetness,
    ],
    () => {
      apply(currentEngineFeel());
    },
    { flush: "sync" },
  );
}

/** Restores all brush feel knobs to their defaults. */
export function resetFeelSettings(): void {
  feelSettings.posSmoothing = DEFAULT_FEEL.posSmoothing;
  feelSettings.pressureSmoothing = DEFAULT_FEEL.pressureSmoothing;
  feelSettings.startTaper = DEFAULT_FEEL.startTaper;
  feelSettings.endTaper = DEFAULT_FEEL.endTaper;
  feelSettings.inkWetness = DEFAULT_FEEL.inkWetness;
  feelSettings.longPressEyedropper = DEFAULT_FEEL.longPressEyedropper;
  feelSettings.penLongPressEyedropper = DEFAULT_FEEL.penLongPressEyedropper;
  feelSettings.quickShape = DEFAULT_FEEL.quickShape;
  feelSettings.quickShapeHoldMs = DEFAULT_FEEL.quickShapeHoldMs;
  feelSettings.angleSnap = DEFAULT_FEEL.angleSnap;
}
