<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<!--
  Vue port of color-pair-control.ts: Krita-style stacked fg/bg swatches.
  Click the rear swatch to swap it into the front (and select it); click the
  front swatch to switch which of foreground and background the picker edits.
  No separate swap control — both dock and mobile sheet share this component
  so they cannot drift apart.
-->
<script setup lang="ts">
import { COLOR_PAIR_CLASS, COLOR_PAIR_FILL_CLASS, COLOR_PAIR_SLOT_CLASS } from "./color-pair-tw";
import { computed } from "vue";
import type { BoardBridge } from "../board/board-ui";
import type { ColorSlot } from "./color-pair-state";

const props = defineProps<{ bridge: BoardBridge }>();

const snap = computed(() => props.bridge.ui.colorPair);

/**
 * Clicking either swatch swaps foreground and background colours and keeps the
 * active selection on the front (top-left) swatch.
 */
function activate(slot: ColorSlot): void {
  void slot;
  props.bridge.actions.color?.swap();
  props.bridge.actions.color?.selectSlot("fg");
}
</script>

<template>
  <div :class="COLOR_PAIR_CLASS">
    <button
      type="button"
      data-slot="bg"
      :class="[COLOR_PAIR_SLOT_CLASS, 'is-bg', { 'is-active': snap.activeSlot === 'bg' }]"
      title="切换到此色（后景）"
      aria-label="切换到后景色"
      :aria-pressed="snap.activeSlot === 'bg'"
      @click="activate('bg')"
    >
      <span :class="COLOR_PAIR_FILL_CLASS" :style="{ background: snap.background }" aria-hidden="true"></span>
    </button>
    <button
      type="button"
      data-slot="fg"
      :class="[COLOR_PAIR_SLOT_CLASS, 'is-fg', { 'is-active': snap.activeSlot === 'fg' }]"
      title="切换前景和后景"
      aria-label="切换前景和后景"
      :aria-pressed="snap.activeSlot === 'fg'"
      @click="activate('fg')"
    >
      <span :class="COLOR_PAIR_FILL_CLASS" :style="{ background: snap.foreground }" aria-hidden="true"></span>
    </button>
  </div>
</template>
