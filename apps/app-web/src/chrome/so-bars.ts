// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Which brush values the desktop S/O bar shows.
 * There is no Flow parameter on the brush, so a bar can only bind size or opacity.
 */
export type SoSlot = "size" | "opacity";

/** Persisted shape of the desktop bar. */
type SoBarConfig = { slots: SoSlot[] };

const STORAGE_KEY = "hcp-so-bars";
const DEFAULT_SLOTS: SoSlot[] = ["size", "opacity"];

/** Brush diameter bounds. Power curve keeps small sizes fine without making 1–2px too wide. */
export const SO_MIN_SIZE = 1;
export const SO_MAX_SIZE = 128;
const SO_SIZE_GAMMA = 1.8;

/** Movement below this (CSS px) is a tap, not a virtual-slider drag. */
export const SO_TAP_PX = 8;

/** Vertical travel that sweeps a virtual slider across its full range. */
export const SO_VIRTUAL_TRAVEL_PX = 180;

/** Clamps a finite number into an inclusive range. */
export function clampSo(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Maps a diameter to the 0..1 thumb fraction using a gentle power curve (0 = smallest). */
export function sizeToT(size: number): number {
  const norm =
    (clampSo(size, SO_MIN_SIZE, SO_MAX_SIZE) - SO_MIN_SIZE) / (SO_MAX_SIZE - SO_MIN_SIZE);
  return clampSo(Math.pow(norm, 1 / SO_SIZE_GAMMA), 0, 1);
}

/** Maps a 0..1 thumb fraction back to a whole-pixel diameter via the same power curve. */
export function tToSize(t: number): number {
  const norm = Math.pow(clampSo(t, 0, 1), SO_SIZE_GAMMA);
  return clampSo(
    Math.round(SO_MIN_SIZE + norm * (SO_MAX_SIZE - SO_MIN_SIZE)),
    SO_MIN_SIZE,
    SO_MAX_SIZE,
  );
}

/** True when the value is one of the two bindable bar slots. */
function isSlot(value: unknown): value is SoSlot {
  return value === "size" || value === "opacity";
}

/** Drops duplicates and anything past two slots, keeping first-seen order. */
function normalizeSlots(raw: unknown): SoSlot[] {
  if (!Array.isArray(raw)) return [...DEFAULT_SLOTS];
  const slots: SoSlot[] = [];
  for (const item of raw) {
    if (!isSlot(item) || slots.includes(item)) continue;
    slots.push(item);
    if (slots.length === 2) break;
  }
  return slots;
}

/** Reads the desktop bar. Missing or broken storage falls back to Size then Opacity. */
export function readSoSlots(): SoSlot[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "") as SoBarConfig;
    return normalizeSlots(parsed?.slots);
  } catch {
    return [...DEFAULT_SLOTS];
  }
}

/** Remembers which bars are visible. A failed write keeps the in-memory choice. */
export function writeSoSlots(slots: SoSlot[]): void {
  const next = normalizeSlots(slots);
  try {
    const payload: SoBarConfig = { slots: next };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // The bar still shows `next` until reload.
  }
}

/** Action bound to the Procreate-style square modify button between S and O sliders. */
export type SoModifyAction = "eyedropper" | "eraser" | "brush" | "layers" | "color" | "none";

const MODIFY_STORAGE_KEY = "hcp-so-modify-action-v1";
const VALID_MODIFY_ACTIONS: ReadonlySet<SoModifyAction> = new Set([
  "eyedropper",
  "eraser",
  "brush",
  "layers",
  "color",
  "none",
]);

/** Reads the saved action for the S/O modify button (defaults to eyedropper). */
export function readSoModifyAction(): SoModifyAction {
  try {
    const raw = window.localStorage.getItem(MODIFY_STORAGE_KEY);
    if (raw && VALID_MODIFY_ACTIONS.has(raw as SoModifyAction)) {
      return raw as SoModifyAction;
    }
  } catch {
    // Fall back to default below.
  }
  return "eyedropper";
}

/** Persists the selected action for the S/O modify button. */
export function writeSoModifyAction(action: SoModifyAction): void {
  try {
    window.localStorage.setItem(MODIFY_STORAGE_KEY, action);
  } catch {
    // Keep going even if storage is unavailable.
  }
}
