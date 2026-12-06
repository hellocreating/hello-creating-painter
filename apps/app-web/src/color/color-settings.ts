/**
 * Persists the dock color-picker mode (HSV / wheel / RGB / HSL).
 */

export type ColorPickerMode = "hsv" | "wheel" | "rgb" | "hsl";

export const COLOR_PICKER_MODES: ColorPickerMode[] = ["hsv", "wheel", "rgb", "hsl"];

const MODE_KEY = "hcp-color-picker-mode";

const MODE_LABELS: Record<ColorPickerMode, string> = {
  hsv: "HSV",
  wheel: "色轮",
  rgb: "RGB",
  hsl: "HSL",
};

/** Returns human label for a picker mode. */
export function modeLabel(mode: ColorPickerMode): string {
  return MODE_LABELS[mode];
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
