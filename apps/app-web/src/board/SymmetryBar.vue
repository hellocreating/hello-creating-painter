<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->
<script setup lang="ts">
import { PAINT_DODGE_CLASS } from "../ui/shell-tw";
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
  resetSymmetryTransform,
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
    :class="PAINT_DODGE_CLASS"
    aria-label="打开对称"
    data-tooltip="打开对称"
    @click="reopen"
  >
    <svg v-if="snap.mode === 'radial'" viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
      <line x1="10" y1="2.5" x2="10" y2="17.5" stroke-dasharray="2 2" />
      <line x1="2.5" y1="10" x2="17.5" y2="10" stroke-dasharray="2 2" />
      <line x1="4.7" y1="4.7" x2="15.3" y2="15.3" stroke-dasharray="2 2" />
      <line x1="15.3" y1="4.7" x2="4.7" y2="15.3" stroke-dasharray="2 2" />
      <circle cx="10" cy="10" r="2.2" fill="currentColor" stroke="none" />
    </svg>
    <svg v-else viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
      <line x1="10" y1="2.5" x2="10" y2="17.5" stroke-dasharray="2.2 2" />
      <path d="M7.5 6L3.5 14h4z" />
      <path d="M12.5 6L16.5 14h-4z" fill="currentColor" />
    </svg>
  </button>
  <div
    v-else-if="visible"
    class="symmetry-bar"
    :class="[PAINT_DODGE_CLASS, { 'has-count': showCount }]"
    role="toolbar"
    aria-label="轴对称"
  >
    <div class="symmetry-count-wrap" :class="{ 'is-open': showCount }">
      <label class="symmetry-count">
        <span class="symmetry-count-value">{{ snap.count }}</span>
        <input
          type="range"
          min="2"
          max="12"
          step="1"
          :value="snap.count"
          :tabindex="showCount ? 0 : -1"
          aria-label="对称线数量"
          @input="onCountInput"
        />
      </label>
    </div>
    <div class="symmetry-bar-row">
      <button
        type="button"
        class="symmetry-bar-btn symmetry-mode-btn"
        :aria-pressed="snap.mode === 'radial'"
        :aria-label="`对称模式：${modeLabel}`"
        :data-tooltip="`对称模式：${modeLabel}`"
        @click="toggleMode"
      >
        <svg v-if="snap.mode === 'radial'" viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
          <line x1="10" y1="2.5" x2="10" y2="17.5" stroke-dasharray="2 2" />
          <line x1="2.5" y1="10" x2="17.5" y2="10" stroke-dasharray="2 2" />
          <line x1="4.7" y1="4.7" x2="15.3" y2="15.3" stroke-dasharray="2 2" />
          <line x1="15.3" y1="4.7" x2="4.7" y2="15.3" stroke-dasharray="2 2" />
          <circle cx="10" cy="10" r="2.2" fill="currentColor" stroke="none" />
        </svg>
        <svg v-else viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
          <line x1="10" y1="2.5" x2="10" y2="17.5" stroke-dasharray="2.2 2" />
          <path d="M7.5 6L3.5 14h4z" />
          <path d="M12.5 6L16.5 14h-4z" fill="currentColor" />
        </svg>
      </button>
      <button
        type="button"
        class="symmetry-bar-btn symmetry-lock-btn"
        :class="{ 'is-active': snap.editing }"
        :aria-pressed="snap.editing"
        :aria-label="snap.editing ? '锁定对称轴（退出编辑模式）' : '解锁对称轴（进入编辑模式）'"
        :data-tooltip="snap.editing ? '锁定对称轴（退出编辑）' : '解锁对称轴（编辑）'"
        @click="toggleEdit"
      >
        <svg v-if="snap.editing" viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
          <rect x="4" y="9" width="12" height="8" rx="2" />
          <path d="M7 9V6.5a3 3 0 0 1 5.6-1.5" />
        </svg>
        <svg v-else viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
          <rect x="4" y="9" width="12" height="8" rx="2" />
          <path d="M7 9V6.5a3 3 0 0 1 6 0V9" />
        </svg>
      </button>
      <button
        type="button"
        class="symmetry-bar-btn symmetry-reset-btn"
        aria-label="重置对称轴位置和角度"
        data-tooltip="重置位置和角度"
        @click="resetSymmetryTransform"
      >
        <svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
          <path d="M16 10a6 6 0 1 1-1.76-4.24" />
          <path d="M16 4v4h-4" />
        </svg>
      </button>
      <button
        type="button"
        class="symmetry-bar-btn symmetry-close-btn"
        aria-label="关闭对称轴"
        data-tooltip="关闭对称轴"
        @click="closeBar"
      >
        <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
          <path d="M5.5 5.5l9 9M14.5 5.5l-9 9" />
        </svg>
      </button>
    </div>
  </div>
</template>
