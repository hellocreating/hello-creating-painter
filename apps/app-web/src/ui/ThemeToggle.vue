<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
/**
 * Display-mode picker for settings: dark, light, or follow the OS.
 * Default preference is dark; choosing system listens via platform.ts.
 */
import {
  SETTINGS_FIELD_CLASS,
  SETTINGS_FIELD_LABEL_CLASS,
  THEME_MODE_SELECT_CLASS,
} from "./settings-tw";
import { ref } from "vue";
import {
  getThemePreference,
  setThemePreference,
  type ThemePreference,
} from "../platform";

const PREFERENCES: { value: ThemePreference; label: string }[] = [
  { value: "dark", label: "深色" },
  { value: "light", label: "浅色" },
  { value: "system", label: "跟随系统" },
];

const preference = ref<ThemePreference>(getThemePreference());

/** Persists the chosen display mode and refreshes the painted theme. */
function onChange(event: Event): void {
  const value = (event.target as HTMLSelectElement).value;
  const next: ThemePreference =
    value === "light" || value === "system" || value === "dark" ? value : "dark";
  setThemePreference(next);
  preference.value = next;
}
</script>

<template>
  <label :class="SETTINGS_FIELD_CLASS">
    <span :class="SETTINGS_FIELD_LABEL_CLASS">显示模式</span>
    <select
      class="color-mode-select"
      :class="THEME_MODE_SELECT_CLASS"
      aria-label="显示模式"
      :value="preference"
      @change="onChange"
    >
      <option v-for="item in PREFERENCES" :key="item.value" :value="item.value">
        {{ item.label }}
      </option>
    </select>
  </label>
</template>
