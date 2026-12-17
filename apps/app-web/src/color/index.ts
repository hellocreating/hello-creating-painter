// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Color dock / popup palette modules ported from inkmesh board/color.
 * The interactive surfaces are Vue components now (ColorPickerPanel,
 * ColorPickerSurface, ColorPairSwatches, PopupPalette); what remains here
 * are the shared models and settings the controller still owns.
 */

export { ColorPairState, type ColorPairSnapshot, type ColorSlot } from "./color-pair-state";
export {
  COLOR_PICKER_MODES,
  POPUP_PICKER_SHAPES,
  loadMode,
  loadPopupShape,
  modeLabel,
  popupShapeLabel,
  saveMode,
  savePopupShape,
  type ColorPickerMode,
  type PopupPickerShape,
} from "./color-settings";
export { RecentColors } from "./recent-colors";
