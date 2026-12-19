<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
/**
 * Appearance control for the shared impression color. The swatch shows the
 * color in use; picking another replaces the blue in both themes.
 */
import { onBeforeUnmount, onMounted, ref } from "vue";
import {
  getAccentColor,
  getSavedAccentColor,
  resetAccentColor,
  setAccentColor,
} from "./accent-color";

const color = ref("#3d8eff");
const custom = ref(false);

/** Reloads the swatch from the color currently painted on the page. */
function syncFromPage(): void {
  color.value = getAccentColor();
  custom.value = getSavedAccentColor() !== null;
}

/** Saves and paints the color chosen in the swatch. */
function onInput(event: Event): void {
  const next = (event.target as HTMLInputElement).value;
  setAccentColor(next);
  syncFromPage();
}

/** Returns both themes to their default blue impression color. */
function onReset(): void {
  resetAccentColor();
  syncFromPage();
}

onMounted(() => {
  syncFromPage();
  window.addEventListener("hcp-accent", syncFromPage);
});

onBeforeUnmount(() => {
  window.removeEventListener("hcp-accent", syncFromPage);
});
</script>

<template>
  <h3 class="settings-section-title">调整印象色</h3>
  <p class="settings-section-text">
    替换现在的蓝色印象色。深色和浅色共用，选择会记住。
  </p>
  <label class="settings-field accent-settings">
    <span class="settings-field-label">印象色</span>
    <input
      class="accent-settings-swatch"
      type="color"
      :value="color"
      aria-label="调整印象色"
      @input="onInput"
    />
    <button type="button" class="ui-btn" :disabled="!custom" @click="onReset">恢复默认</button>
  </label>
</template>
