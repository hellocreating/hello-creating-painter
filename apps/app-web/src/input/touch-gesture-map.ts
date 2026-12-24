// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Customizable multi-finger touch gesture shortcuts for float (mobile/tablet)
 * chrome. Supports 2-finger and 3-finger single tap, double tap, and 4-way
 * swipes (12 gesture keys total across 6 gesture types).
 *
 * Defaults keep existing muscle memory: 2-finger tap undoes, 3-finger tap
 * redoes, and every other slot starts unbound (`none`) so default taps fire
 * immediately with zero double-tap wait delay.
 */
import { reactive } from "vue";

export type TouchSwipeDirection = "up" | "down" | "left" | "right";

export type TouchGestureId =
  | "two-tap"
  | "two-double-tap"
  | "two-swipe-up"
  | "two-swipe-down"
  | "two-swipe-left"
  | "two-swipe-right"
  | "three-tap"
  | "three-double-tap"
  | "three-swipe-up"
  | "three-swipe-down"
  | "three-swipe-left"
  | "three-swipe-right";

export type TouchGestureActionId =
  | "none"
  | "undo"
  | "redo"
  | "toggle-eraser"
  | "eyedropper"
  | "fit-canvas"
  | "toggle-ui"
  | "clear-layer"
  | "toggle-palette"
  | "toggle-layers"
  | "brush-smaller"
  | "brush-larger"
  | "save";

export type TouchGestureActionOption = {
  id: TouchGestureActionId;
  label: string;
};

/** Actions users can bind to any multi-finger gesture slot. */
export const TOUCH_GESTURE_ACTIONS: TouchGestureActionOption[] = [
  { id: "none", label: "空操作" },
  { id: "undo", label: "撤销" },
  { id: "redo", label: "重做" },
  { id: "toggle-eraser", label: "切换橡皮 / 画笔" },
  { id: "eyedropper", label: "吸管" },
  { id: "fit-canvas", label: "适配画布" },
  { id: "toggle-ui", label: "隐藏 / 显示界面" },
  { id: "clear-layer", label: "清空当前图层" },
  { id: "toggle-palette", label: "打开 / 关闭调色板" },
  { id: "toggle-layers", label: "打开 / 关闭图层" },
  { id: "brush-smaller", label: "减小笔刷" },
  { id: "brush-larger", label: "增大笔刷" },
  { id: "save", label: "保存" },
];

export const DEFAULT_TOUCH_GESTURES: Record<TouchGestureId, TouchGestureActionId> = {
  "two-tap": "undo",
  "two-double-tap": "none",
  "two-swipe-up": "none",
  "two-swipe-down": "none",
  "two-swipe-left": "none",
  "two-swipe-right": "none",
  "three-tap": "redo",
  "three-double-tap": "none",
  "three-swipe-up": "none",
  "three-swipe-down": "none",
  "three-swipe-left": "none",
  "three-swipe-right": "none",
};

const STORAGE_KEY = "hcp-touch-gestures-v1";
const VALID_ACTION_IDS = new Set<string>(TOUCH_GESTURE_ACTIONS.map((a) => a.id));
const VALID_GESTURE_IDS = Object.keys(DEFAULT_TOUCH_GESTURES) as TouchGestureId[];

/** True when a raw string names one of the supported gesture actions. */
function isActionId(value: unknown): value is TouchGestureActionId {
  return typeof value === "string" && VALID_ACTION_IDS.has(value);
}

/** Loads persisted gesture bindings merged onto defaults. */
function loadBindings(): Record<TouchGestureId, TouchGestureActionId> {
  const next = { ...DEFAULT_TOUCH_GESTURES };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return next;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return next;
    for (const id of VALID_GESTURE_IDS) {
      const candidate = parsed[id];
      if (isActionId(candidate)) next[id] = candidate;
    }
  } catch {
    // Ignore corrupted storage and keep defaults.
  }
  return next;
}

/** Reactive map read by both touch-gestures host wiring and Settings UI. */
export const touchGestureBindings = reactive<Record<TouchGestureId, TouchGestureActionId>>(
  loadBindings(),
);

/** Writes the current gesture bindings to localStorage. */
function saveBindings(): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...touchGestureBindings }));
  } catch {
    // Private browsing keeps changes in memory only.
  }
}

/** Updates one gesture binding and persists it. */
export function setTouchGestureBinding(id: TouchGestureId, action: TouchGestureActionId): void {
  touchGestureBindings[id] = action;
  saveBindings();
}

/** Restores every gesture slot to defaults and persists. */
export function resetTouchGestures(): void {
  for (const id of VALID_GESTURE_IDS) {
    touchGestureBindings[id] = DEFAULT_TOUCH_GESTURES[id];
  }
  saveBindings();
}

/** True when double-tap for `fingers` has a non-empty action bound. */
export function hasDoubleTapBinding(fingers: 2 | 3): boolean {
  const id: TouchGestureId = fingers === 2 ? "two-double-tap" : "three-double-tap";
  return touchGestureBindings[id] !== "none";
}

/** True when the given swipe gesture has a non-empty action bound. */
export function hasSwipeBinding(fingers: 2 | 3, dir: TouchSwipeDirection): boolean {
  const id: TouchGestureId = `${fingers === 2 ? "two" : "three"}-swipe-${dir}`;
  return touchGestureBindings[id] !== "none";
}
