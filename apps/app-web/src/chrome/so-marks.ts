// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Per-brush saved size and opacity tick marks for the Procreate-style S/O rail.
 * Marks are stored locally in `localStorage` so they never pollute canvas files.
 */

import { clampSo, sizeToT, SO_MAX_SIZE, SO_MIN_SIZE, type SoSlot } from "./so-bars";

export type BrushSoMarks = {
  size: number[];
  opacity: number[];
};

type SoMarksStore = Record<string, BrushSoMarks>;

const STORAGE_KEY = "hcp-so-marks-v1";
const MAX_MARKS_PER_SLOT = 6;
const DEFAULT_SNAP_T = 0.03;

let memoryStore: SoMarksStore | null = null;

/** Normalizes a list of mark values: finite, clamped, sorted, deduplicated, capped. */
function normalizeList(raw: unknown, kind: SoSlot): number[] {
  if (!Array.isArray(raw)) return [];
  const min = kind === "size" ? SO_MIN_SIZE : 0;
  const max = kind === "size" ? SO_MAX_SIZE : 1;
  const cleaned: number[] = [];
  for (const item of raw) {
    if (typeof item !== "number" || !Number.isFinite(item)) continue;
    const val = kind === "size" ? Math.round(clampSo(item, min, max)) : Math.round(clampSo(item, min, max) * 100) / 100;
    const dup = cleaned.some((existing) => (kind === "size" ? existing === val : Math.abs(existing - val) < 0.01));
    if (dup) continue;
    cleaned.push(val);
    if (cleaned.length >= MAX_MARKS_PER_SLOT) break;
  }
  return cleaned.sort((a, b) => a - b);
}

/** Loads the full marks map from localStorage, falling back to an in-memory copy. */
function loadStore(): SoMarksStore {
  if (memoryStore) return memoryStore;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      memoryStore = {};
      return memoryStore;
    }
    const parsed = JSON.parse(raw) as Record<string, Partial<BrushSoMarks>>;
    const store: SoMarksStore = {};
    if (parsed && typeof parsed === "object") {
      for (const [id, entry] of Object.entries(parsed)) {
        if (!entry || typeof entry !== "object") continue;
        store[id] = {
          size: normalizeList(entry.size, "size"),
          opacity: normalizeList(entry.opacity, "opacity"),
        };
      }
    }
    memoryStore = store;
    return memoryStore;
  } catch {
    memoryStore = {};
    return memoryStore;
  }
}

/** Persists the current in-memory marks map to localStorage. */
function persistStore(store: SoMarksStore): void {
  memoryStore = store;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Private browsing keeps marks in memory for this session.
  }
}

/** Returns the normalized mark values saved for a given brush and slot. */
export function readMarks(brushId: string, kind: SoSlot): number[] {
  const key = brushId || "__default__";
  const store = loadStore();
  return [...(store[key]?.[kind] ?? [])];
}

/** Adds a mark value for a brush slot if not already present and under the cap. */
export function addMark(brushId: string, kind: SoSlot, value: number): number[] {
  const key = brushId || "__default__";
  const store = loadStore();
  const entry = store[key] ?? { size: [], opacity: [] };
  const next = normalizeList([...entry[kind], value], kind);
  store[key] = { ...entry, [kind]: next };
  persistStore(store);
  return [...next];
}

/** Removes an exact matching mark value for a brush slot. */
export function removeMark(brushId: string, kind: SoSlot, value: number): number[] {
  const key = brushId || "__default__";
  const store = loadStore();
  const entry = store[key];
  if (!entry) return [];
  const next = entry[kind].filter((m) => (kind === "size" ? m !== Math.round(value) : Math.abs(m - value) >= 0.01));
  store[key] = { ...entry, [kind]: next };
  persistStore(store);
  return [...next];
}

/** Checks whether the current slider value matches a saved mark. */
export function findMatchingMark(brushId: string, kind: SoSlot, value: number): number | null {
  const marks = readMarks(brushId, kind);
  for (const m of marks) {
    if (kind === "size" ? m === Math.round(value) : Math.abs(m - value) < 0.01) {
      return m;
    }
  }
  return null;
}

/** Converts a saved mark value into its normalized 0..1 track fraction. */
export function markToT(kind: SoSlot, value: number): number {
  return kind === "size" ? sizeToT(value) : clampSo(value, 0, 1);
}

/** Returns the closest saved mark if its track position is within `thresholdT` of `t`. */
export function findSnappedMark(
  brushId: string,
  kind: SoSlot,
  t: number,
  thresholdT = DEFAULT_SNAP_T,
): number | null {
  const marks = readMarks(brushId, kind);
  let best: number | null = null;
  let bestDist = thresholdT;
  for (const m of marks) {
    const dist = Math.abs(markToT(kind, m) - t);
    if (dist <= bestDist) {
      bestDist = dist;
      best = m;
    }
  }
  return best;
}
