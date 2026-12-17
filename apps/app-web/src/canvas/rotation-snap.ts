// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Cardinal snap for two-finger canvas rotation.
 *
 * Near 0°, 90°, 180°, and 270° a normal twist lands on the cardinal. A very
 * slow turn (on the order of one degree every few seconds) is left alone so
 * the angle can be set precisely. The switch is device-wide.
 */

import { reactive, watch } from "vue";

const STORAGE_KEY = "hcp-rotation-snap-v1";
/** How close a twist must be, in degrees, before it sticks. */
const SNAP_DEG = 3;
/** Fast twist, in degrees, that breaks back out of a stuck cardinal. */
const ESCAPE_DEG = 8;
/**
 * Below this, do not snap. One degree every three seconds is about 0.33°/s;
 * the cutoff sits a little above that so a careful nudge still gets through.
 */
const SLOW_DEG_PER_SEC = 1;
const DEG = Math.PI / 180;

export type RotationSnapState = {
  /** Timestamp of the previous twist sample. 0 before the gesture starts. */
  lastMs: number;
  /** Cardinal degrees currently held, or null when free. */
  held: number | null;
  /** Signed degrees of twist absorbed while held. */
  escape: number;
  /** Cardinal just broken out of, so the next small step does not grab it again. */
  released: number | null;
};

/** Shared on/off switch. Default on; the settings window edits this. */
export const rotationSnapSettings = reactive({ enabled: loadEnabled() });

watch(rotationSnapSettings, () => {
  try {
    window.localStorage.setItem(STORAGE_KEY, rotationSnapSettings.enabled ? "1" : "0");
  } catch {
    // Private mode can reject the write; the switch still works for this visit.
  }
});

/** Reads the saved switch. Missing or unreadable storage stays on. */
function loadEnabled(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) !== "0";
  } catch {
    return true;
  }
}

/** Fresh gesture. Drops a held cardinal so the next twist is judged on its own. */
export function resetRotationSnap(state: RotationSnapState): void {
  state.lastMs = 0;
  state.held = null;
  state.escape = 0;
  state.released = null;
}

/**
 * Returns the rotation delta to apply, in radians.
 * `currentRad` is the angle before this step, including deltas already queued
 * in the same frame. A zero delta is ignored.
 */
export function applyRotationSnap(
  state: RotationSnapState,
  currentRad: number,
  deltaRad: number,
  nowMs: number,
): number {
  if (!Number.isFinite(deltaRad) || deltaRad === 0) return 0;
  const deltaDeg = deltaRad / DEG;
  const speed = angularSpeed(state, deltaDeg, nowMs);
  state.lastMs = nowMs;
  if (!rotationSnapSettings.enabled || speed < SLOW_DEG_PER_SEC) {
    state.held = null;
    state.escape = 0;
    state.released = null;
    return deltaRad;
  }
  if (state.held != null) {
    state.escape += deltaDeg;
    if (Math.abs(state.escape) <= ESCAPE_DEG) return 0;
    state.released = state.held;
    state.held = null;
    state.escape = 0;
    return deltaRad;
  }
  const currentDeg = currentRad / DEG;
  const proposed = currentDeg + deltaDeg;
  const nearest = nearestCardinal(proposed);
  if (state.released != null && angularDistance(proposed, state.released) <= SNAP_DEG) {
    return deltaRad;
  }
  state.released = null;
  if (angularDistance(proposed, nearest) > SNAP_DEG) return deltaRad;
  state.held = nearest;
  state.escape = 0;
  return shortestDelta(currentDeg, nearest) * DEG;
}

/**
 * Degrees per second for this step.
 * Samples that share a timestamp are not a slow crawl; they belong to the
 * same fast twist and keep a speed above the cutoff when they actually move.
 */
function angularSpeed(state: RotationSnapState, deltaDeg: number, nowMs: number): number {
  if (state.lastMs <= 0) return Math.abs(deltaDeg) / 0.05;
  const dt = (nowMs - state.lastMs) / 1000;
  if (dt <= 0) return Math.abs(deltaDeg) > 0 ? 90 : 0;
  return Math.abs(deltaDeg) / dt;
}

/** Wraps degrees into [0, 360). */
function normDeg(value: number): number {
  const wrapped = value % 360;
  return wrapped < 0 ? wrapped + 360 : wrapped;
}

/** Closest of 0, 90, 180, 270 to an absolute degree value. */
function nearestCardinal(deg: number): number {
  const angle = normDeg(deg);
  let best = 0;
  let bestDist = 360;
  for (const card of [0, 90, 180, 270]) {
    const dist = angularDistance(angle, card);
    if (dist < bestDist) {
      bestDist = dist;
      best = card;
    }
  }
  return best;
}

/** Smallest absolute gap between two degree values. */
function angularDistance(a: number, b: number): number {
  const diff = Math.abs(normDeg(a) - normDeg(b));
  return Math.min(diff, 360 - diff);
}

/** Signed shortest turn from `fromDeg` onto `toDeg`, in degrees. */
function shortestDelta(fromDeg: number, toDeg: number): number {
  let diff = normDeg(toDeg) - normDeg(fromDeg);
  if (diff > 180) diff -= 360;
  if (diff < -180) diff += 360;
  return diff;
}
