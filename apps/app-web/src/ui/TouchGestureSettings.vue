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
    <div class="gesture-head">
      <div>
        <h3 class="settings-section-title">多指手势</h3>
        <p class="settings-section-text">
          自定义画布上的双指 / 三指快捷操作。四指单击固定为隐藏 / 显示界面。
        </p>
      </div>
      <button type="button" class="ui-btn is-sm" @click="resetTouchGestures">恢复默认</button>
    </div>

    <div class="gesture-group-grid">
      <article v-for="group in GROUPS" :key="group.key" class="gesture-card">
        <header class="gesture-card-head">
          <h4 class="gesture-card-title">{{ group.title }}</h4>
          <p class="gesture-card-sub">{{ group.subtitle }}</p>
        </header>

        <div class="gesture-tap-list">
          <label
            v-for="row in group.taps"
            :key="row.id"
            class="gesture-row"
            :class="{ 'is-bound': isBound(row.id) }"
          >
            <span class="gesture-row-meta">
              <span class="gesture-icon" v-html="iconHtml(row.icon)"></span>
              <span class="gesture-label">{{ row.label }}</span>
            </span>
            <select
              class="gesture-select"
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

        <div class="gesture-swipe-grid">
          <label
            v-for="row in group.swipes"
            :key="row.id"
            class="gesture-swipe-cell"
            :class="{ 'is-bound': isBound(row.id) }"
          >
            <span class="gesture-row-meta">
              <span class="gesture-icon" v-html="iconHtml(row.icon)"></span>
              <span class="gesture-label">{{ row.label }}</span>
            </span>
            <select
              class="gesture-select"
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
