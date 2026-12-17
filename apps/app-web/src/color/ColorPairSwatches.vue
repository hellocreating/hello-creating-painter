<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<!--
  Vue port of color-pair-control.ts: Krita-style stacked fg/bg swatches with
  a swap arrow. Reads the pair snapshot from the bridge; both the dock and
  the mobile sheet render from the same state, so they cannot drift apart.
-->
<script setup lang="ts">
import { computed } from "vue";
import { iconHtml } from "../icons";
import type { BoardBridge } from "../board/board-ui";
import type { ColorSlot } from "./color-pair-state";

const props = defineProps<{ bridge: BoardBridge }>();

const snap = computed(() => props.bridge.ui.colorPair);
const swapIcon = iconHtml("swap_horiz", "color-pair-swap-icon");

function select(slot: ColorSlot): void {
  props.bridge.actions.color?.selectSlot(slot);
}

function swap(): void {
  props.bridge.actions.color?.swap();
}
</script>

<template>
  <div class="color-pair">
    <button
      type="button"
      class="color-pair-slot is-bg"
      data-slot="bg"
      :class="{ 'is-active': snap.activeSlot === 'bg' }"
      title="背景色"
      aria-label="背景色"
      :aria-pressed="snap.activeSlot === 'bg'"
      @click="select('bg')"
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
      @click="select('fg')"
    >
      <span class="color-pair-fill" :style="{ background: snap.foreground }" aria-hidden="true"></span>
    </button>
    <button
      type="button"
      class="color-pair-swap"
      title="交换前景 / 背景"
      aria-label="交换前景 / 背景"
      @click="swap"
      v-html="swapIcon"
    ></button>
  </div>
</template>
