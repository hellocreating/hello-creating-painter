<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
/**
 * Bottom filter parameter bar. Numeric fields expose `data-hcp-numeric` so a
 * later keypad can attach. Curves, gradient stops, colors, and canvas centers
 * are not keypad fields. Check confirms; the cross cancels.
 */
import { computed, reactive, watch } from "vue";
import { iconHtml } from "../icons";
import { LAYER_DETAIL_SLIDER_CLASS } from "./layer-detail-tw";
import { BOARD_POPOVER_ICON_BTN_CLASS } from "../ui/popover-surface-tw";
import {
  BTN_PRIMARY_CLASS,
  BTN_SEGMENT_ACTIVE_CLASS,
  BTN_SEGMENT_GROUP_CLASS,
  BTN_SEGMENT_ITEM_CLASS,
} from "../ui/button-tw";
import {
  defaultParamState,
  filterEntry,
  filterHasCenter,
  type CurvePoint,
  type FilterId,
  type FilterParamState,
} from "./filter-catalog";

const curveChannels = [
  { id: "rgb" as const, label: "RGB" },
  { id: "red" as const, label: "红" },
  { id: "green" as const, label: "绿" },
  { id: "blue" as const, label: "蓝" },
];

const props = defineProps<{
  filterId: FilterId;
  previewOn: boolean;
  sessionOpen: boolean;
  confirmEnabled: boolean;
  params: FilterParamState;
}>();

const emit = defineEmits<{
  (e: "change", values: FilterParamState): void;
  (e: "preview", on: boolean): void;
  (e: "layers"): void;
  (e: "close"): void;
  (e: "confirm"): void;
}>();

const entry = computed(() => filterEntry(props.filterId));
const state = reactive<FilterParamState>(defaultParamState(props.filterId));

/** Copies host params into the local editor without sharing nested arrays. */
function syncFromProps(): void {
  const next = props.params ?? defaultParamState(props.filterId);
  state.numbers = { ...next.numbers };
  state.flags = { ...next.flags };
  state.choices = { ...next.choices };
  state.curves = {
    rgb: next.curves.rgb.map((point) => ({ ...point })),
    red: next.curves.red.map((point) => ({ ...point })),
    green: next.curves.green.map((point) => ({ ...point })),
    blue: next.curves.blue.map((point) => ({ ...point })),
  };
  state.curveChannel = next.curveChannel;
  state.gradientStart = next.gradientStart;
  state.gradientEnd = next.gradientEnd;
  state.centerX = next.centerX;
  state.centerY = next.centerY;
}

watch(
  () => [props.filterId, props.params] as const,
  () => syncFromProps(),
  { immediate: true, deep: true },
);

/** Snapshot of the editor for the host. */
function emitChange(): void {
  emit("change", {
    numbers: { ...state.numbers },
    flags: { ...state.flags },
    choices: { ...state.choices },
    curves: {
      rgb: state.curves.rgb.map((point) => ({ ...point })),
      red: state.curves.red.map((point) => ({ ...point })),
      green: state.curves.green.map((point) => ({ ...point })),
      blue: state.curves.blue.map((point) => ({ ...point })),
    },
    curveChannel: state.curveChannel,
    gradientStart: state.gradientStart,
    gradientEnd: state.gradientEnd,
    centerX: state.centerX,
    centerY: state.centerY,
  });
}

/** Clamps a typed or dragged number into the catalog range. */
function clampNumber(key: string, raw: number): number {
  const control = entry.value.controls.find((item) => item.kind === "number" && item.key === key);
  if (!control || control.kind !== "number" || !Number.isFinite(raw)) return state.numbers[key] ?? 0;
  const stepped = Math.round(raw / control.step) * control.step;
  const rounded = control.step < 1 ? Math.round(stepped * 10) / 10 : stepped;
  return Math.min(control.max, Math.max(control.min, rounded));
}

/** Slider drag updates the live values. */
function onSlide(key: string, event: Event): void {
  const input = event.target;
  if (!(input instanceof HTMLInputElement)) return;
  state.numbers[key] = clampNumber(key, Number(input.value));
  emitChange();
}

/** Numeric box commit. The field is the keypad attachment point. */
function onNumericCommit(key: string, event: Event): void {
  const input = event.target;
  if (!(input instanceof HTMLInputElement)) return;
  state.numbers[key] = clampNumber(key, Number(input.value));
  input.value = String(state.numbers[key]);
  emitChange();
}

/** Choice buttons write one catalog option. */
function onChoice(key: string, value: string): void {
  state.choices[key] = value;
  emitChange();
}

/** Checkbox writes the toggle from the input, so the label click stays in sync. */
function onToggle(key: string, event: Event): void {
  const input = event.target;
  if (!(input instanceof HTMLInputElement)) return;
  state.flags[key] = input.checked;
  emitChange();
}

/** Switches the curve channel shown in the editor. */
function onCurveChannel(channel: FilterParamState["curveChannel"]): void {
  state.curveChannel = channel;
  emitChange();
}

/** Active curve points for the selected channel. */
const curvePoints = computed(() => state.curves[state.curveChannel]);

/** Adds a curve node from a click on the plot, capped at 16 points. */
function onCurveClick(event: MouseEvent): void {
  const plot = event.currentTarget;
  if (!(plot instanceof HTMLElement)) return;
  const points = state.curves[state.curveChannel];
  if (points.length >= 16) return;
  const rect = plot.getBoundingClientRect();
  const x = Math.round(((event.clientX - rect.left) / rect.width) * 255);
  const y = Math.round((1 - (event.clientY - rect.top) / rect.height) * 255);
  const next: CurvePoint = {
    x: Math.min(255, Math.max(0, x)),
    y: Math.min(255, Math.max(0, y)),
  };
  points.push(next);
  points.sort((a, b) => a.x - b.x);
  emitChange();
}

/** Long-press removes an interior curve node. Endpoints stay. */
function onCurveNodeHold(index: number): void {
  const points = state.curves[state.curveChannel];
  if (index <= 0 || index >= points.length - 1) return;
  points.splice(index, 1);
  emitChange();
}

let curveHoldTimer = 0;

/** Starts the long-press that deletes a curve node. */
function onCurveNodeDown(index: number): void {
  window.clearTimeout(curveHoldTimer);
  curveHoldTimer = window.setTimeout(() => onCurveNodeHold(index), 450);
}

/** Cancels a pending curve-node delete. */
function onCurveNodeUp(): void {
  window.clearTimeout(curveHoldTimer);
}

/** Writes one gradient end color. */
function onGradientColor(which: "start" | "end", event: Event): void {
  const input = event.target;
  if (!(input instanceof HTMLInputElement)) return;
  if (which === "start") state.gradientStart = input.value;
  else state.gradientEnd = input.value;
  emitChange();
}

/** Toggles between the filtered preview and the original pixels. */
function onPreview(): void {
  emit("preview", !props.previewOn);
}

const pendingNote = computed(() => {
  if (props.filterId === "lumaToAlpha") {
    return "锁定透明时可以预览，确认不可用，也不会改 alpha。";
  }
  if (!entry.value.pixelReady) return "本版尚未写入像素。参数可以改，确认不会提交假的效果。";
  if (props.filterId === "hsl") return "对比度的像素改动还没接上。对比度不是 0 时确认不可用。";
  if (props.filterId === "colorBalance") {
    return "本版只预览中间调的红绿蓝。阴影、高光或关闭保留明度时确认不可用。";
  }
  if (props.filterId === "gaussianBlur") {
    return "本版高斯模糊只接到 0 到 40 的整数半径。超出或带小数时确认不可用。";
  }
  return "";
});

const filterHasCenterHint = computed(() => filterHasCenter(props.filterId));
</script>

<template>
  <Teleport to="body">
    <div class="filter-param-bar" role="dialog" :aria-label="entry.label" data-filter-param-bar @pointerdown.stop>
      <div class="filter-param-head">
        <span class="filter-param-title">{{ entry.label }}</span>
        <div class="filter-param-actions flex items-center gap-1">
          <button
            type="button"
            class="filter-param-icon-btn"
            :class="[BOARD_POPOVER_ICON_BTN_CLASS, { 'is-active': previewOn }]"
            data-filter-preview
            :aria-pressed="previewOn"
            :disabled="!sessionOpen"
            aria-label="预览"
            title="预览"
            @click="onPreview"
          >
            <span v-html="iconHtml(previewOn ? 'visibility' : 'visibility_off', 'filter-param-icon')"></span>
          </button>
          <button
            type="button"
            class="filter-param-icon-btn"
            :class="BOARD_POPOVER_ICON_BTN_CLASS"
            data-filter-layers
            aria-label="图层"
            title="图层"
            @click="emit('layers')"
          >
            <span v-html="iconHtml('layers', 'filter-param-icon')"></span>
          </button>
          <button
            type="button"
            class="filter-param-icon-btn"
            :class="BOARD_POPOVER_ICON_BTN_CLASS"
            data-filter-close
            aria-label="取消"
            title="取消"
            @click="emit('close')"
          >
            <span v-html="iconHtml('close', 'filter-param-icon')"></span>
          </button>
          <button
            type="button"
            class="filter-param-icon-btn is-primary"
            :class="[BTN_PRIMARY_CLASS, 'h-7 w-7 !rounded-[8px] p-0']"
            data-filter-confirm
            aria-label="确认"
            title="确认"
            :disabled="!confirmEnabled"
            @click="emit('confirm')"
          >
            <span v-html="iconHtml('check', 'filter-param-icon')"></span>
          </button>
        </div>
      </div>

      <p v-if="pendingNote" class="filter-param-note">{{ pendingNote }}</p>
      <p v-if="filterId === 'invert' || filterId === 'lumaToAlpha'" class="filter-param-note">
        这个滤镜没有可调数值。预览可在效果和原图之间切换。
      </p>
      <p v-if="filterHasCenterHint" class="filter-param-note">可在画布上拖动中心。缩放和挪动画布仍然可用。</p>

      <div v-if="entry.controls.length" class="filter-param-controls">
        <template v-for="(control, index) in entry.controls" :key="index">
          <div v-if="control.kind === 'choice'" class="filter-param-control">
            <span class="filter-param-label-row">{{ control.label }}</span>
            <div class="filter-param-choices" :class="BTN_SEGMENT_GROUP_CLASS">
              <button
                v-for="option in control.options"
                :key="option.value"
                type="button"
                class="filter-param-choice"
                :class="[BTN_SEGMENT_ITEM_CLASS, state.choices[control.key] === option.value ? ['is-active', BTN_SEGMENT_ACTIVE_CLASS] : '']"
                @click="onChoice(control.key, option.value)"
              >
                {{ option.label }}
              </button>
            </div>
          </div>

          <label v-else-if="control.kind === 'toggle'" class="filter-param-control filter-param-toggle">
            <input
              type="checkbox"
              :checked="state.flags[control.key]"
              @change="onToggle(control.key, $event)"
            />
            <span>{{ control.label }}</span>
          </label>

          <label v-else-if="control.kind === 'number'" class="filter-param-control">
            <span class="filter-param-label-row">
              <span>{{ control.label }}</span>
              <input
                class="filter-param-number"
                type="text"
                inputmode="decimal"
                data-hcp-numeric="1"
                :data-hcp-numeric-min="control.min"
                :data-hcp-numeric-max="control.max"
                :data-hcp-numeric-step="control.step"
                :aria-label="control.label"
                :value="state.numbers[control.key]"
                @change="onNumericCommit(control.key, $event)"
              />
            </span>
            <input
              :class="LAYER_DETAIL_SLIDER_CLASS"
              type="range"
              :min="control.min"
              :max="control.max"
              :step="control.step"
              :value="state.numbers[control.key]"
              :aria-label="control.label"
              @input="onSlide(control.key, $event)"
            />
          </label>

          <div v-else-if="control.kind === 'curves'" class="filter-param-control filter-param-curves">
            <div class="filter-param-choices" :class="BTN_SEGMENT_GROUP_CLASS">
              <button
                v-for="channel in curveChannels"
                :key="channel.id"
                type="button"
                class="filter-param-choice"
                :class="[BTN_SEGMENT_ITEM_CLASS, state.curveChannel === channel.id ? ['is-active', BTN_SEGMENT_ACTIVE_CLASS] : '']"
                @click="onCurveChannel(channel.id)"
              >
                {{ channel.label }}
              </button>
            </div>
            <div class="filter-curve-plot" data-filter-curve @click="onCurveClick">
              <button
                v-for="(point, pointIndex) in curvePoints"
                :key="`${point.x}-${point.y}-${pointIndex}`"
                type="button"
                class="filter-curve-node"
                :style="{ left: `${(point.x / 255) * 100}%`, bottom: `${(point.y / 255) * 100}%` }"
                :aria-label="`曲线节点 ${point.x}, ${point.y}`"
                @pointerdown.stop="onCurveNodeDown(pointIndex)"
                @pointerup.stop="onCurveNodeUp"
                @pointerleave="onCurveNodeUp"
                @click.stop
              />
            </div>
          </div>

          <div v-else-if="control.kind === 'gradient'" class="filter-param-control">
            <span class="filter-param-label-row">渐变</span>
            <div
              class="filter-gradient-bar"
              :style="{ background: `linear-gradient(90deg, ${state.gradientStart}, ${state.gradientEnd})` }"
            />
            <div class="filter-param-choices">
              <label>
                起点
                <input type="color" :value="state.gradientStart" @input="onGradientColor('start', $event)" />
              </label>
              <label>
                终点
                <input type="color" :value="state.gradientEnd" @input="onGradientColor('end', $event)" />
              </label>
            </div>
          </div>

          <div v-else-if="control.kind === 'center'" class="filter-param-control">
            <span class="filter-param-label-row">{{ control.label }}</span>
            <span class="filter-param-range">
              {{ Math.round(state.centerX * 100) }}% , {{ Math.round(state.centerY * 100) }}%
            </span>
          </div>
        </template>
      </div>
    </div>
  </Teleport>
</template>
