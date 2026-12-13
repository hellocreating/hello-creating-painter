/**
 * Color dock / popup palette modules ported from inkmesh board/color.
 * The interactive surfaces are Vue components now (ColorPickerPanel,
 * ColorPickerSurface, ColorPairSwatches, PopupPalette); what remains here
 * are the shared models and settings the controller still owns.
 */

export { ColorPairState, type ColorPairSnapshot, type ColorSlot } from "./color-pair-state";
export { createMobilePalette, type MobilePaletteHandle } from "./mobile-palette";
export {
  COLOR_PICKER_MODES,
  loadMode,
  modeLabel,
  saveMode,
  type ColorPickerMode,
} from "./color-settings";
export { RecentColors } from "./recent-colors";
