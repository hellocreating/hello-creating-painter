// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Gallery-page pick mode for the background. Settings starts it; the gallery
 * view finishes it when the user clicks a work, so no second dialog is opened.
 */
import { ref } from "vue";

/** True while the gallery is waiting for a work to become the background. */
export const backgroundPickActive = ref(false);

/** Starts picking a gallery work as the background. */
export function beginBackgroundPick(): void {
  backgroundPickActive.value = true;
}

/** Leaves background picking. Does not change the stored image. */
export function endBackgroundPick(): void {
  backgroundPickActive.value = false;
}
