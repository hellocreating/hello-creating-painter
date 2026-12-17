<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<!--
  Vue port of color-pair-control.ts: Krita-style stacked fg/bg swatches.
  Click the rear swatch to swap it into the front (and select it); click the
  front to select it. No separate swap control — both dock and mobile sheet
  share this component so they cannot drift apart.
-->
<script setup lang="ts">
import { computed } from "vue";
import type { BoardBridge } from "../board/board-ui";
import type { ColorSlot } from "./color-pair-state";

const props = defineProps<{ bridge: BoardBridge }>();

const snap = computed(() => props.bridge.ui.colorPair);

/**
 * Brings the clicked colour to the front and makes it the edit target.
 * Clicking the rear swatch swaps colours first; clicking the front only
 * selects it (so an in-place bg edit from another surface can return to fg).
 */
function activate(slot: ColorSlot): void {
  if (slot === "bg") {
    props.bridge.actions.color?.swap();
  }
  props.bridge.actions.color?.selectSlot("fg");
}
</script>

<template>
  <div class="color-pair">
    <button
      type="button"
      class="color-pair-slot is-bg"
      data-slot="bg"
      :class="{ 'is-active': snap.activeSlot === 'bg' }"
      title="切换到此色（后景）"
      aria-label="切换到后景色"
      :aria-pressed="snap.activeSlot === 'bg'"
      @click="activate('bg')"
    >
      <span class="color-pair-fill" :style="{ background: snap.background }" aria-hidden="true"></span>
    </button>
    <button
      type="button"
      class="color-pair-slot is-fg"
      data-slot="fg"
      :class="{ 'is-active': snap.activeSlot === 'fg' }"
      title="前景色"
      aria-label="前景色"
      :aria-pressed="snap.activeSlot === 'fg'"
      @click="activate('fg')"
    >
      <span class="color-pair-fill" :style="{ background: snap.foreground }" aria-hidden="true"></span>
    </button>
  </div>
</template>
