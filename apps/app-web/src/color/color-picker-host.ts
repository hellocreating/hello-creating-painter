// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Narrow color-picker contract. The board bridge satisfies it, and a settings
 * swatch can supply its own host so picking an accent does not change paint color.
 */

import type { ColorPickerMode } from "./color-settings";

/** Live color state and intents a picker surface reads and writes. */
export type ColorPickerHost = {
  ui: {
    pickerMode: ColorPickerMode;
    colorPair: { activeColor: string };
    recentColors: string[];
  };
  actions: {
    color?: {
      pick(hex: string): void;
      commit(hex: string): void;
      pickRecent(hex: string): void;
      clearRecent(): void;
    };
  };
};
