/**
 * Color dock / popup palette modules ported from inkmesh board/color.
 */

export { ColorPairState, type ColorPairSnapshot, type ColorSlot } from "./color-pair-state";
export { createColorPairControl, type ColorPairControlHandle } from "./color-pair-control";
export { createMobilePalette, type MobilePaletteHandle } from "./mobile-palette";
export { ColorPicker } from "./color-picker";
export { ColorPickerSurface } from "./color-picker-surface";
export {
  COLOR_PICKER_MODES,
  loadMode,
  modeLabel,
  saveMode,
  type ColorPickerMode,
} from "./color-settings";
export { PopupPalette } from "./popup-palette";
export { RecentColors } from "./recent-colors";
