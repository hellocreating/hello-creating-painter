<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<!--
  Two-state switch. The checkbox holds the value; the track only draws the
  shared pill. Use a span so the switch can sit inside an existing label.
-->
<script setup lang="ts">
import { UI_SWITCH_CLASS, UI_SWITCH_INPUT_CLASS, UI_SWITCH_TRACK_CLASS } from "./ui-tw";
defineProps<{
  modelValue: boolean;
  label: string;
  id?: string;
  disabled?: boolean;
}>();

const emit = defineEmits<{
  "update:modelValue": [value: boolean];
}>();

/** Forwards the checkbox change as the switch value. */
function onChange(event: Event): void {
  emit("update:modelValue", (event.target as HTMLInputElement).checked);
}
</script>

<template>
  <span :class="UI_SWITCH_CLASS">
    <input
      :id="id"
      type="checkbox"
      role="switch"
      :checked="modelValue"
      :aria-label="label"
      :aria-checked="modelValue"
      :disabled="disabled"
      :class="UI_SWITCH_INPUT_CLASS"
      @change="onChange"
    />
    <span :class="UI_SWITCH_TRACK_CLASS" aria-hidden="true"></span>
  </span>
</template>
