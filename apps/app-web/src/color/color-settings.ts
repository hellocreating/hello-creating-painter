// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Persists the dock color-picker mode (HSV / wheel / RGB / HSL) and the
 * right-click popup's central shape (square / circle / triangle).
 */

export type ColorPickerMode = "hsv" | "wheel" | "rgb" | "hsl";

/** Central widget inside the radial popup palette (Krita-style choices). */
export type PopupPickerShape = "square" | "circle" | "triangle";

export const COLOR_PICKER_MODES: ColorPickerMode[] = ["hsv", "wheel", "rgb", "hsl"];

export const POPUP_PICKER_SHAPES: PopupPickerShape[] = ["square", "circle", "triangle"];

const MODE_KEY = "hcp-color-picker-mode";
const POPUP_SHAPE_KEY = "hcp-popup-picker-shape";

const MODE_LABELS: Record<ColorPickerMode, string> = {
  hsv: "HSV",
  wheel: "色轮",
  rgb: "RGB",
  hsl: "HSL",
};

const POPUP_SHAPE_LABELS: Record<PopupPickerShape, string> = {
  square: "方形",
  circle: "圆形",
  triangle: "三角形",
};

/** Returns human label for a picker mode. */
export function modeLabel(mode: ColorPickerMode): string {
  return MODE_LABELS[mode];
}

/** Returns human label for a popup center shape. */
export function popupShapeLabel(shape: PopupPickerShape): string {
  return POPUP_SHAPE_LABELS[shape];
}

/** Loads the last picker mode from localStorage. */
export function loadMode(defaultMode: ColorPickerMode = "hsv"): ColorPickerMode {
  const fallback = COLOR_PICKER_MODES.includes(defaultMode) ? defaultMode : "hsv";
  try {
    const saved = localStorage.getItem(MODE_KEY);
    return COLOR_PICKER_MODES.includes(saved as ColorPickerMode)
      ? (saved as ColorPickerMode)
      : fallback;
  } catch {
    return fallback;
  }
}

/** Saves the picker mode preference. */
export function saveMode(mode: ColorPickerMode): void {
  if (!COLOR_PICKER_MODES.includes(mode)) return;
  try {
    localStorage.setItem(MODE_KEY, mode);
  } catch {
    /* ignore quota / private mode */
  }
}

/** Loads the radial-popup center shape (default square). */
export function loadPopupShape(defaultShape: PopupPickerShape = "square"): PopupPickerShape {
  const fallback = POPUP_PICKER_SHAPES.includes(defaultShape) ? defaultShape : "square";
  try {
    const saved = localStorage.getItem(POPUP_SHAPE_KEY);
    return POPUP_PICKER_SHAPES.includes(saved as PopupPickerShape)
      ? (saved as PopupPickerShape)
      : fallback;
  } catch {
    return fallback;
  }
}

/** Saves the radial-popup center shape preference. */
export function savePopupShape(shape: PopupPickerShape): void {
  if (!POPUP_PICKER_SHAPES.includes(shape)) return;
  try {
    localStorage.setItem(POPUP_SHAPE_KEY, shape);
  } catch {
    /* ignore quota / private mode */
  }
}
