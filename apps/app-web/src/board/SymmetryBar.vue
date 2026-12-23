<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->
<script setup lang="ts">
/**
 * Canvas-corner symmetry controls: mode, edit, close, and the radial count slider.
 * Collapsed state keeps one button so the guides can be opened again.
 */
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { iconHtml } from "../icons";
import {
  collapseSymmetry,
  expandSymmetry,
  onSymmetryChange,
  setSymmetryCount,
  setSymmetryEditing,
  setSymmetryMode,
  symmetrySnapshot,
  type SymmetrySnapshot,
} from "../canvas/symmetry-state";

const snap = ref<SymmetrySnapshot>(symmetrySnapshot());
let stop: (() => void) | null = null;

onMounted(() => {
  snap.value = symmetrySnapshot();
  stop = onSymmetryChange((next) => {
    snap.value = next;
  });
});
onBeforeUnmount(() => {
  stop?.();
});

const visible = computed(() => snap.value.enabled);
const collapsed = computed(() => snap.value.collapsed);
const showCount = computed(
  () => snap.value.enabled && !snap.value.collapsed && snap.value.editing && snap.value.mode === "radial",
);
const modeLabel = computed(() => (snap.value.mode === "radial" ? "旋转中心" : "单轴"));

/** Switches between single-axis mirror and rotational copies. */
function toggleMode(): void {
  setSymmetryMode(snap.value.mode === "axis" ? "radial" : "axis");
}

/** Shows or hides the centre and angle handles. */
function toggleEdit(): void {
  setSymmetryEditing(!snap.value.editing);
}

/** Folds the bar and hides the guides without turning copies off. */
function closeBar(): void {
  collapseSymmetry();
}

/** Reopens the folded parameter bar. */
function reopen(): void {
  expandSymmetry();
}

/** Writes the radial line count from the slider. */
function onCountInput(event: Event): void {
  const value = Number((event.target as HTMLInputElement).value);
  setSymmetryCount(value);
}
</script>

<template>
  <button
    v-if="visible && collapsed"
    type="button"
    class="symmetry-fold"
    aria-label="打开对称"
    data-tooltip="打开对称"
    @click="reopen"
  >
    <span v-html="iconHtml('symmetry')"></span>
  </button>
  <div
    v-else-if="visible"
    class="symmetry-bar"
    :class="{ 'has-count': showCount }"
    role="toolbar"
    aria-label="轴对称"
  >
    <button
      type="button"
      class="symmetry-bar-btn"
      :aria-pressed="snap.mode === 'radial'"
      :aria-label="`对称模式：${modeLabel}`"
      :data-tooltip="`对称模式：${modeLabel}`"
      @click="toggleMode"
    >
      <span>对称模式</span>
    </button>
    <button
      type="button"
      class="symmetry-bar-btn"
      :class="{ 'is-active': snap.editing }"
      :aria-pressed="snap.editing"
      aria-label="编辑模式"
      data-tooltip="编辑模式"
      @click="toggleEdit"
    >
      <span>编辑模式</span>
    </button>
    <button
      type="button"
      class="symmetry-bar-btn"
      aria-label="关闭对称轴"
      data-tooltip="关闭对称轴"
      @click="closeBar"
    >
      <span>关闭对称轴</span>
    </button>
    <label v-if="showCount" class="symmetry-count">
      <span class="symmetry-count-value">{{ snap.count }}</span>
      <input
        type="range"
        min="2"
        max="12"
        step="1"
        :value="snap.count"
        aria-label="对称线数量"
        @input="onCountInput"
      />
    </label>
  </div>
</template>
