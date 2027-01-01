// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Canvas display quality policy: backing DPR tier and image sampling mode.
 *
 * The DPR tier is decided once per page load and never changes at runtime,
 * so rotating / zooming never trades sharpness for frame time mid-gesture.
 */

export type CanvasSampling = "auto" | "smooth" | "sharp";

export type SmoothingChoice = {
  enabled: boolean;
  quality: ImageSmoothingQuality;
};

export type DeviceProfile = {
  devicePixelRatio: number;
  hardwareConcurrency?: number;
  deviceMemory?: number;
};

/** Hard ceiling for the screen backing DPR. */
export const MAX_RENDER_DPR = 3;
/** DPR used on low-end devices (≤4 cores or ≤4 GB RAM). */
export const LOW_END_RENDER_DPR = 2;
/** Upper bound on screen backing pixels (~2.5K QHD: ~4.2M pixels keeps 60/120fps Canvas 2D blits smooth on 2x/3x Retina displays). */
export const MAX_BACKING_PIXELS = 4_200_000;
/** Document-to-CSS scale where `auto` switches from smooth to nearest-neighbour. */
export const AUTO_SHARP_SCALE = 2;
/** Hysteresis: enter screen renderer when one doc px exceeds this many device px. */
export const PRESENTER_ENTER_RATIO = 1.05;
/** Hysteresis: leave screen renderer once one doc px is at most this many device px. */
export const PRESENTER_EXIT_RATIO = 1;

const SAMPLING_KEY = "hcp-canvas-sampling-v1";
/** Window event fired after the sampling preference changes. */
export const CANVAS_SAMPLING_EVENT = "hcp:canvas-sampling";

/** Picks the DPR tier from device signals (pure; used by tests and the cached getter). */
export function computeRenderDpr(profile: DeviceProfile): number {
  let dpr = Math.min(Math.max(profile.devicePixelRatio || 1, 1), MAX_RENDER_DPR);
  const cores = profile.hardwareConcurrency;
  const memory = profile.deviceMemory;
  const lowEnd = (cores !== undefined && cores <= 4) || (memory !== undefined && memory <= 4);
  if (lowEnd) dpr = Math.min(dpr, LOW_END_RENDER_DPR);
  return dpr;
}

/** Lowers `dpr` until a `cssW × cssH` stage stays within the backing pixel budget. */
export function clampDprToBudget(dpr: number, cssW: number, cssH: number): number {
  const area = Math.max(1, cssW) * Math.max(1, cssH);
  const maxDpr = Math.sqrt(MAX_BACKING_PIXELS / area);
  return Math.max(1, Math.min(dpr, maxDpr));
}

let cachedDpr = 0;

/** Startup DPR tier for this page load (read once, then cached). */
export function resolveRenderDpr(): number {
  if (cachedDpr > 0) return cachedDpr;
  const nav = navigator as Navigator & { deviceMemory?: number };
  cachedDpr = computeRenderDpr({
    devicePixelRatio: window.devicePixelRatio || 1,
    hardwareConcurrency: nav.hardwareConcurrency,
    deviceMemory: nav.deviceMemory,
  });
  return cachedDpr;
}

/** Chooses canvas image smoothing for one frame from mode, doc→CSS scale and backing DPR. */
export function pickSmoothing(mode: CanvasSampling, scale: number, dpr: number): SmoothingChoice {
  const smooth: SmoothingChoice = { enabled: true, quality: "high" };
  const sharp: SmoothingChoice = { enabled: false, quality: "low" };
  if (mode === "smooth") return smooth;
  if (mode === "sharp") return scale * dpr >= 1 ? sharp : smooth;
  return scale >= AUTO_SHARP_SCALE ? sharp : smooth;
}

/** True when the screen-sized presenter should own drawing (doc pixels magnified on screen). */
export function wantsScreenPresenter(scale: number, dpr: number, currentlyActive: boolean): boolean {
  const ratio = scale * dpr;
  return currentlyActive ? ratio > PRESENTER_EXIT_RATIO : ratio > PRESENTER_ENTER_RATIO;
}

/** Reads the saved sampling preference (defaults to `auto`). */
export function loadCanvasSampling(): CanvasSampling {
  try {
    const raw = window.localStorage.getItem(SAMPLING_KEY);
    return raw === "smooth" || raw === "sharp" ? raw : "auto";
  } catch {
    return "auto";
  }
}

/** Persists the sampling preference and notifies open boards. */
export function saveCanvasSampling(mode: CanvasSampling): void {
  try {
    window.localStorage.setItem(SAMPLING_KEY, mode);
  } catch {
    // Private mode: keep the change for this session only.
  }
  window.dispatchEvent(new CustomEvent<CanvasSampling>(CANVAS_SAMPLING_EVENT, { detail: mode }));
}
