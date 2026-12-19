// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Gallery-page mode for moving and scaling the background. Settings starts it;
 * the gallery view finishes it after the user drags or zooms.
 */
import { ref } from "vue";

/** True while the gallery background can be dragged and scaled. */
export const backgroundAdjustActive = ref(false);

/** Starts background placement. Does not change the stored image. */
export function beginBackgroundAdjust(): void {
  backgroundAdjustActive.value = true;
}

/** Leaves background placement. The last preview should already be saved. */
export function endBackgroundAdjust(): void {
  backgroundAdjustActive.value = false;
}
