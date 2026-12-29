<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
/**
 * Mobile / tablet multi-finger gesture shortcut settings.
 * Groups 2-finger and 3-finger gestures into two clean cards: single tap,
 * double tap, and a compact 2x2 grid for the four swipe directions.
 */
import { UI_BTN_CLASS } from "./ui-tw";
import {
  SETTINGS_SECTION_TEXT_CLASS,
  SETTINGS_SECTION_TITLE_CLASS,
} from "./settings-tw";
import { iconHtml } from "../icons";
import {
  TOUCH_GESTURE_ACTIONS,
  resetTouchGestures,
  setTouchGestureBinding,
  touchGestureBindings,
  type TouchGestureActionId,
  type TouchGestureId,
} from "../input/touch-gesture-map";

type GestureRow = { id: TouchGestureId; label: string; icon: string };

type GestureGroup = {
  key: "two" | "three";
  title: string;
  subtitle: string;
  taps: GestureRow[];
  swipes: GestureRow[];
};

const GROUPS: GestureGroup[] = [
  {
    key: "two",
    title: "双指手势",
    subtitle: "默认单击撤销；未绑定双击时单击无延迟。",
    taps: [
      { id: "two-tap", label: "单击", icon: "touch_app" },
      { id: "two-double-tap", label: "双击", icon: "double_arrow" },
    ],
    swipes: [
      { id: "two-swipe-up", label: "上滑", icon: "arrow_upward" },
      { id: "two-swipe-down", label: "下滑", icon: "arrow_downward" },
      { id: "two-swipe-left", label: "左滑", icon: "arrow_back" },
      { id: "two-swipe-right", label: "右滑", icon: "arrow_forward" },
    ],
  },
  {
    key: "three",
    title: "三指手势",
    subtitle: "默认单击重做；快速直线轻扫触发滑动。",
    taps: [
      { id: "three-tap", label: "单击", icon: "touch_app" },
      { id: "three-double-tap", label: "双击", icon: "double_arrow" },
    ],
    swipes: [
      { id: "three-swipe-up", label: "上滑", icon: "arrow_upward" },
      { id: "three-swipe-down", label: "下滑", icon: "arrow_downward" },
      { id: "three-swipe-left", label: "左滑", icon: "arrow_back" },
      { id: "three-swipe-right", label: "右滑", icon: "arrow_forward" },
    ],
  },
];

/** Persists a newly chosen action for one gesture key. */
function onChange(id: TouchGestureId, event: Event): void {
  const value = (event.target as HTMLSelectElement).value as TouchGestureActionId;
  setTouchGestureBinding(id, value);
}

/** True when a gesture has an active (non-empty) action bound. */
function isBound(id: TouchGestureId): boolean {
  return touchGestureBindings[id] !== "none";
}
</script>

<template>
  <section class="settings-section gesture-settings">
    <div class="gesture-head flex items-start justify-between gap-[var(--ui-space-3)] border-b border-[var(--ui-line)] pb-[var(--ui-space-3)]">
      <div>
        <h3 :class="SETTINGS_SECTION_TITLE_CLASS">多指手势</h3>
        <p :class="[SETTINGS_SECTION_TEXT_CLASS, '!mb-0']">
          自定义画布上的双指 / 三指快捷操作。四指单击固定为隐藏 / 显示界面。
        </p>
      </div>
      <button type="button" :class="[UI_BTN_CLASS, 'is-sm']" @click="resetTouchGestures">恢复默认</button>
    </div>

    <div class="gesture-group-grid grid grid-cols-2 gap-0 max-[560px]:grid-cols-1">
      <article
        v-for="group in GROUPS"
        :key="group.key"
        class="gesture-card flex flex-col gap-0 border-0 rounded-none bg-transparent"
        :class="
          group.key === 'two'
            ? 'pb-[var(--ui-space-2)] pl-0 pr-[var(--ui-space-3)] pt-[var(--ui-space-3)] max-[560px]:px-0 max-[560px]:py-[var(--ui-space-3)]'
            : 'border-l border-[var(--ui-line)] pb-[var(--ui-space-2)] pl-[var(--ui-space-3)] pr-0 pt-[var(--ui-space-3)] max-[560px]:!border-l-0 max-[560px]:border-t max-[560px]:border-[var(--ui-line)] max-[560px]:px-0 max-[560px]:py-[var(--ui-space-3)]'
        "
      >
        <header class="gesture-card-head flex flex-col gap-0.5 border-b border-[var(--ui-line)] pb-[var(--ui-space-2)]">
          <h4 class="gesture-card-title m-0 text-[length:var(--ui-font-sm)] font-bold text-[var(--ui-text)]">{{ group.title }}</h4>
          <p class="gesture-card-sub m-0 text-[length:var(--ui-font-xs)] text-[var(--ui-muted)]">{{ group.subtitle }}</p>
        </header>

        <div class="gesture-tap-list flex flex-col gap-0 border-b border-[var(--ui-line)]">
          <label
            v-for="row in group.taps"
            :key="row.id"
            class="gesture-row flex items-center justify-between gap-[var(--ui-space-2)] border-0 rounded-none bg-transparent py-2 [&+.gesture-row]:border-t [&+.gesture-row]:border-[var(--ui-line)]"
            :class="{ 'is-bound': isBound(row.id) }"
          >
            <span
              class="gesture-row-meta inline-flex min-w-0 items-center gap-1.5 text-[length:var(--ui-font-xs)] font-semibold text-[var(--ui-muted)]"
              :class="isBound(row.id) ? '!text-[var(--ui-text)]' : ''"
            >
              <span class="gesture-icon inline-flex items-center text-[15px]" v-html="iconHtml(row.icon)"></span>
              <span class="gesture-label whitespace-nowrap">{{ row.label }}</span>
            </span>
            <select
              class="gesture-select h-7 w-full min-w-0 max-w-[148px] rounded-[var(--ui-radius-card)] border border-[var(--ui-line-strong)] bg-[var(--ui-panel-2)] px-1.5 text-[length:var(--ui-font-xs)] text-[var(--ui-muted)] font-[inherit]"
              :class="isBound(row.id) ? '!border-[var(--ui-accent)] !bg-[var(--ui-accent-weak)] !text-[var(--ui-text)]' : ''"
              :value="touchGestureBindings[row.id]"
              :aria-label="`${group.title}${row.label}`"
              @change="onChange(row.id, $event)"
            >
              <option v-for="opt in TOUCH_GESTURE_ACTIONS" :key="opt.id" :value="opt.id">
                {{ opt.label }}
              </option>
            </select>
          </label>
        </div>

        <div class="gesture-swipe-grid grid grid-cols-2 gap-x-[var(--ui-space-3)] gap-y-0 pt-[var(--ui-space-2)]">
          <label
            v-for="row in group.swipes"
            :key="row.id"
            class="gesture-swipe-cell flex flex-col items-stretch justify-between gap-1 border-0 rounded-none bg-transparent px-0 py-1.5"
            :class="{ 'is-bound': isBound(row.id) }"
          >
            <span
              class="gesture-row-meta inline-flex min-w-0 items-center gap-1.5 text-[length:var(--ui-font-xs)] font-semibold text-[var(--ui-muted)]"
              :class="isBound(row.id) ? '!text-[var(--ui-text)]' : ''"
            >
              <span class="gesture-icon inline-flex items-center text-[15px]" v-html="iconHtml(row.icon)"></span>
              <span class="gesture-label whitespace-nowrap">{{ row.label }}</span>
            </span>
            <select
              class="gesture-select h-7 w-full max-w-none min-w-0 rounded-[var(--ui-radius-card)] border border-[var(--ui-line-strong)] bg-[var(--ui-panel-2)] px-1.5 text-[length:var(--ui-font-xs)] text-[var(--ui-muted)] font-[inherit]"
              :class="isBound(row.id) ? '!border-[var(--ui-accent)] !bg-[var(--ui-accent-weak)] !text-[var(--ui-text)]' : ''"
              :value="touchGestureBindings[row.id]"
              :aria-label="`${group.title}${row.label}`"
              @change="onChange(row.id, $event)"
            >
              <option v-for="opt in TOUCH_GESTURE_ACTIONS" :key="opt.id" :value="opt.id">
                {{ opt.label }}
              </option>
            </select>
          </label>
        </div>
      </article>
    </div>
  </section>
</template>
