// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Timelapse timing: frame subsample indexes and rate ↔ duration conversion.
 */

export type TimingMode = "rate" | "duration";

export type TimingInput = {
  mode: TimingMode;
  frameCount: number;
  /** Strokes (frames) shown per second when mode is `rate`. */
  rate: number;
  /** Target length in seconds when mode is `duration`. */
  duration: number;
};

export type TimingResolved = {
  rate: number;
  duration: number;
};

/**
 * Resolves rate and duration from the active timing mode.
 * Invalid inputs clamp to safe positives so preview never shows NaN/Infinity.
 */
export function resolveTiming(input: TimingInput): TimingResolved {
  const frames = Math.max(1, Math.floor(input.frameCount));
  if (input.mode === "rate") {
    const rate = Math.max(0.01, input.rate);
    return { rate, duration: frames / rate };
  }
  const duration = Math.max(0.01, input.duration);
  return { rate: frames / duration, duration };
}

/**
 * Evenly spaced indexes into a source list of length `sourceCount`.
 * `frameCount` is clamped to `[1, sourceCount]`. One frame picks the last.
 */
export function sampleFrameIndexes(sourceCount: number, frameCount: number): number[] {
  if (sourceCount <= 0) return [];
  const f = Math.min(Math.max(1, Math.floor(frameCount)), sourceCount);
  if (f === 1) return [sourceCount - 1];
  if (f === sourceCount) {
    return Array.from({ length: sourceCount }, (_, i) => i);
  }
  const out: number[] = [];
  for (let i = 0; i < f; i++) {
    out.push(Math.round((i * (sourceCount - 1)) / (f - 1)));
  }
  return out;
}

/** Formats a duration in seconds as `m:ss.s` for the dialog preview. */
export function formatDurationPreview(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  const total = Math.round(seconds * 10) / 10;
  const mins = Math.floor(total / 60);
  const secs = total - mins * 60;
  const secText = secs.toFixed(1).padStart(4, "0");
  return `${mins}:${secText}`;
}

/** Formats strokes-per-second for the dialog preview. */
export function formatRatePreview(rate: number): string {
  if (!Number.isFinite(rate) || rate <= 0) return "—";
  if (rate >= 10) return rate.toFixed(1);
  return rate.toFixed(2);
}
