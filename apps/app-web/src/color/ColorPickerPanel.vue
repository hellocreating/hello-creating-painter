<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<!--
  Vue port of color-picker.ts: hex preview + artistic ColorPickerSurface.
  The color and the mode both come from the color host, so the dock panel,
  the mobile sheet, and a settings swatch stay on the same picker.
-->
<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { ColorPickerHost } from "./color-picker-host";
import ColorPickerSurface from "./ColorPickerSurface.vue";
import { MOBILE_PICKER_PREVIEW_CLASS, MOBILE_PICKER_ROOT_CLASS } from "./mobile-palette-tw";

const props = withDefaults(
  defineProps<{ bridge: ColorPickerHost; compact?: boolean }>(),
  { compact: false },
);

const color = computed(() => props.bridge.ui.colorPair.activeColor);
const mode = computed(() => props.bridge.ui.pickerMode);
/** The artistic square covers HSV plus the RGB/HSL channel variants. */
const isArtistic = computed(
  () => mode.value === "hsv" || mode.value === "rgb" || mode.value === "hsl",
);

/** Hex field mirrors the active color; edits apply on change / Enter. */
const hexText = ref(color.value);
watch(color, (hex) => {
  hexText.value = hex;
});

/** Validates and applies a typed hex; invalid input snaps back. */
function applyHex(): void {
  let hex = hexText.value.trim().toLowerCase();
  if (!hex.startsWith("#")) hex = `#${hex}`;
  if (!/^#[0-9a-f]{6}$/.test(hex)) {
    hexText.value = color.value;
    return;
  }
  props.bridge.actions.color?.pick(hex);
  props.bridge.actions.color?.commit(hex);
}
</script>

<template>
  <div
    :class="[MOBILE_PICKER_ROOT_CLASS, { 'is-artistic': isArtistic }]"
    :data-picker-layout="isArtistic ? 'artistic' : 'plain'"
  >
    <div :class="MOBILE_PICKER_PREVIEW_CLASS">
      <div class="color-swatch-box" :style="{ background: color }"></div>
      <input
        v-model="hexText"
        class="color-hex-input"
        type="text"
        maxlength="7"
        aria-label="颜色 hex"
        @change="applyHex"
        @keydown.enter="applyHex"
      />
    </div>
    <ColorPickerSurface :bridge="bridge" :compact="compact" layout="artistic" />
  </div>
</template>
