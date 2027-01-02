<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
/**
 * 压感 switch, curve editor, sensitivity gain, live meters, and a scratch pad
 * for testing strokes inside the settings window without touching the board.
 */
import { UI_BTN_CLASS, WS_BTN_ICON_CLASS } from "../ui/ui-tw";
import { computed, onBeforeUnmount, reactive, ref } from "vue";
import { iconHtml } from "../icons";
import UiSwitch from "../ui/UiSwitch.vue";
import {
  PC_ARM_CLASS,
  PC_GRID_CLASS,
  PC_HANDLE_CLASS,
  PC_IDENTITY_CLASS,
  PC_LIVE_CLASS,
  PC_PATH_CLASS,
  PRESSURE_AXIS_CLASS,
  PRESSURE_CURVE_CLASS,
  PRESSURE_CURVE_SVG_CLASS,
  PRESSURE_FOOTER_CLASS,
  PRESSURE_GAIN_CLASS,
  PRESSURE_GAIN_ENDS_CLASS,
  PRESSURE_GAIN_LABEL_CLASS,
  PRESSURE_GAIN_RANGE_CLASS,
  PRESSURE_LABEL_CLASS,
  PRESSURE_METER_FILL_CLASS,
  PRESSURE_METER_HEAD_CLASS,
  PRESSURE_METER_HINT_CLASS,
  PRESSURE_METER_TRACK_CLASS,
  PRESSURE_METER_VALUE_CLASS,
  PRESSURE_METERS_CLASS,
  PRESSURE_PAD_ACTIONS_CLASS,
  PRESSURE_PAD_CLASS,
  PRESSURE_PAD_HINT_CLASS,
  PRESSURE_PAD_WRAP_CLASS,
  PRESSURE_ROW_CLASS,
  PRESSURE_SETTINGS_CLASS,
  PRESSURE_WORK_CLASS,
} from "./pressure-tw";
import { feelSettings, resetFeelSettings } from "./feel-settings";
import {
  PRESSURE_GAIN_MAX,
  PRESSURE_GAIN_MIN,
  mapPressure,
  pressureSettings,
  resetPressureCurve,
  sampleCurve,
} from "./pressure-settings";

const s = pressureSettings;
const feel = feelSettings;

/** Live sample from the scratch pad (device → mapped). */
const live = reactive({
  active: false,
  raw: 0,
  mapped: 0,
});

const padCanvas = ref<HTMLCanvasElement | null>(null);
let drawing = false;
let lastX = 0;
let lastY = 0;
let smoothP = 0.5;
let lastPadTime = 0;
let idleClearTimer = 0;
/** Wipe the pad after this much idle time with no pointer input. */
const IDLE_CLEAR_MS = 500;

/** Polyline of the baked curve in SVG coordinates (y grows downward). */
const path = computed(() =>
  sampleCurve(48)
    .map((p, i) => `${i === 0 ? "M" : "L"}${(p.x * 100).toFixed(2)},${(100 - p.y * 100).toFixed(2)}`)
    .join(""),
);

const handle1 = computed(() => ({ x: s.points[0] * 100, y: 100 - s.points[1] * 100 }));
const handle2 = computed(() => ({ x: s.points[2] * 100, y: 100 - s.points[3] * 100 }));

/** Dot on the curve for the current raw input (unit-square Y before gain). */
const liveDot = computed(() => {
  if (!live.active) return null;
  const unit = s.enabled ? live.mapped / Math.max(s.gain, 1e-6) : 1;
  return {
    x: Math.min(1, Math.max(0, live.raw)) * 100,
    y: 100 - Math.min(1, Math.max(0, unit)) * 100,
  };
});

const rawPct = computed(() => `${Math.round(live.raw * 100)}%`);
const mappedLabel = computed(() => live.mapped.toFixed(2));
const mappedBar = computed(() => `${Math.min(100, (live.mapped / PRESSURE_GAIN_MAX) * 100)}%`);
const gainLabel = computed(() => `${s.gain.toFixed(2)}×`);

/** Drags one control handle with the pointer, clamped into the unit square. */
function onHandleDown(which: 0 | 1, event: PointerEvent): void {
  if (!s.enabled) return;
  event.preventDefault();
  event.stopPropagation();
  const svg = (event.currentTarget as SVGElement).ownerSVGElement;
  if (!svg) return;
  /** Follows the pointer, writing the handle's new unit-square position. */
  const onMove = (move: PointerEvent): void => {
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    s.points[which * 2] = Math.min(1, Math.max(0, (move.clientX - rect.left) / rect.width));
    s.points[which * 2 + 1] = Math.min(1, Math.max(0, 1 - (move.clientY - rect.top) / rect.height));
  };
  /** Drops the window listeners when the drag ends. */
  const onUp = (): void => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onUp);
  };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onUp);
}

/** Writes the gain slider into the shared store. */
function onGainInput(event: Event): void {
  const value = Number((event.target as HTMLInputElement).value);
  s.gain = value;
}

/** Device pressure for the pad; mouse buttons report a mid press when pressure is 0. */
function devicePressure(event: PointerEvent): number {
  if (event.pointerType === "mouse") return event.buttons ? 0.5 : 0;
  return event.pressure > 0 ? event.pressure : 0;
}

/** Updates live meters from a pointer sample. */
function reportLive(raw: number): void {
  live.active = true;
  live.raw = raw;
  live.mapped = mapPressure(raw);
}

/** Resolves the accent color for canvas strokes (CSS vars do not paint on canvas). */
function padInkColor(canvas: HTMLCanvasElement): string {
  const accent = getComputedStyle(canvas).getPropertyValue("--ui-accent").trim();
  if (accent) return accent;
  return getComputedStyle(document.documentElement).getPropertyValue("--ui-accent").trim();
}

/** Draws one dab on the scratch pad using the mapped pressure as stroke width. */
function strokeTo(x: number, y: number, mapped: number): void {
  const canvas = padCanvas.value;
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const width = Math.max(1.2, 2 + mapped * 14);
  ctx.strokeStyle = padInkColor(canvas);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(lastX, lastY);
  ctx.lineTo(x, y);
  ctx.stroke();
  lastX = x;
  lastY = y;
}

/** Cancels a pending idle wipe so a new stroke is not erased mid-draw. */
function cancelIdleClear(): void {
  if (!idleClearTimer) return;
  window.clearTimeout(idleClearTimer);
  idleClearTimer = 0;
}

/** Schedules an instant wipe once the user has stopped drawing for IDLE_CLEAR_MS. */
function scheduleIdleClear(): void {
  cancelIdleClear();
  idleClearTimer = window.setTimeout(() => {
    idleClearTimer = 0;
    clearPadInk();
  }, IDLE_CLEAR_MS);
}

/** Wipes the pad ink without touching the live meters. */
function clearPadInk(): void {
  const canvas = padCanvas.value;
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
}

/** Maps a pointer event into canvas-local coordinates. */
function padLocal(event: PointerEvent): { x: number; y: number } | null {
  const canvas = padCanvas.value;
  if (!canvas) return null;
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  return {
    x: ((event.clientX - rect.left) / rect.width) * canvas.width,
    y: ((event.clientY - rect.top) / rect.height) * canvas.height,
  };
}

/** Starts a temporary stroke on the scratch pad. */
function onPadDown(event: PointerEvent): void {
  const canvas = padCanvas.value;
  if (!canvas) return;
  event.preventDefault();
  event.stopPropagation();
  cancelIdleClear();
  try {
    canvas.setPointerCapture(event.pointerId);
  } catch {
    // Synthetic or already-released pointers cannot be captured.
  }
  const local = padLocal(event);
  if (!local) return;
  lastX = local.x;
  lastY = local.y;
  lastPadTime = event.timeStamp || performance.now();
  drawing = true;
  const raw = devicePressure(event);
  reportLive(raw || 0.5);
  const mapped = mapPressure(raw || 0.5);
  smoothP = mapped;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.fillStyle = padInkColor(canvas);
  ctx.beginPath();
  ctx.arc(lastX, lastY, Math.max(0.8, (2 + mapped * 14) / 2), 0, Math.PI * 2);
  ctx.fill();
}

/** Continues the scratch stroke and refreshes the meters. */
function onPadMove(event: PointerEvent): void {
  if (!drawing) return;
  event.preventDefault();
  const local = padLocal(event);
  if (!local) return;
  const now = event.timeStamp || performance.now();
  const dt = Math.max(0.002, Math.min(0.05, (now - lastPadTime) / 1000));
  lastPadTime = now;
  const raw = devicePressure(event);
  reportLive(raw || 0.5);
  const mapped = mapPressure(raw || 0.5);
  const posS = feel.posSmoothing / 100;
  const alphaPos = posS > 0.001 ? 1 - Math.exp(-dt / (0.004 + 0.075 * posS * posS)) : 1;
  const nx = lastX + (local.x - lastX) * alphaPos;
  const ny = lastY + (local.y - lastY) * alphaPos;
  const pS = feel.pressureSmoothing / 100;
  const alphaP = pS > 0.001 ? 1 - Math.exp(-dt / (0.004 + 0.055 * pS * pS)) : 1;
  smoothP += (mapped - smoothP) * alphaP;
  strokeTo(nx, ny, smoothP);
}

/** Updates one integer percentage feel slider. */
function onFeelRange(
  key: "posSmoothing" | "pressureSmoothing" | "startTaper" | "endTaper",
  event: Event,
): void {
  feel[key] = Number((event.target as HTMLInputElement).value);
}

/** Updates the quick-shape hold delay from the settings slider. */
function onQuickHoldRange(event: Event): void {
  feel.quickShapeHoldMs = Number((event.target as HTMLInputElement).value);
}

/** Ends the scratch stroke and starts the 0.5s idle wipe timer. */
function onPadUp(event: PointerEvent): void {
  if (!drawing) return;
  drawing = false;
  try {
    padCanvas.value?.releasePointerCapture(event.pointerId);
  } catch {
    // Capture may already be cleared.
  }
  scheduleIdleClear();
}

/** Clears the scratch pad ink and resets the meters. */
function clearPad(): void {
  cancelIdleClear();
  clearPadInk();
  live.active = false;
  live.raw = 0;
  live.mapped = 0;
}

onBeforeUnmount(() => {
  drawing = false;
  cancelIdleClear();
});
</script>

<template>
  <div :class="PRESSURE_SETTINGS_CLASS">
    <div :class="PRESSURE_ROW_CLASS">
      <span :class="WS_BTN_ICON_CLASS" v-html="iconHtml('gesture')"></span>
      <span :class="PRESSURE_LABEL_CLASS">压感</span>
      <UiSwitch
        :model-value="s.enabled"
        label="压感开关"
        @update:model-value="(value) => (s.enabled = value)"
      />
    </div>

    <div :class="[PRESSURE_GAIN_CLASS, { 'is-disabled': !s.enabled }]">
      <label :class="PRESSURE_GAIN_LABEL_CLASS" for="pressure-gain">灵敏度 {{ gainLabel }}</label>
      <input
        id="pressure-gain"
        :class="PRESSURE_GAIN_RANGE_CLASS"
        type="range"
        :min="PRESSURE_GAIN_MIN"
        :max="PRESSURE_GAIN_MAX"
        step="0.01"
        :value="s.gain"
        :disabled="!s.enabled"
        aria-valuemin="0.33"
        :aria-valuemax="PRESSURE_GAIN_MAX"
        :aria-valuenow="s.gain"
        @input="onGainInput"
      />
      <div :class="PRESSURE_GAIN_ENDS_CLASS">
        <span>{{ PRESSURE_GAIN_MIN.toFixed(2) }}×</span>
        <span>{{ PRESSURE_GAIN_MAX.toFixed(0) }}×</span>
      </div>
    </div>

    <div :class="[PRESSURE_WORK_CLASS, { 'is-disabled': !s.enabled }]">
      <div :class="PRESSURE_CURVE_CLASS">
        <svg :class="PRESSURE_CURVE_SVG_CLASS" viewBox="0 0 100 100" role="img" aria-label="压感曲线">
          <line :class="PC_GRID_CLASS" x1="50" y1="0" x2="50" y2="100" />
          <line :class="PC_GRID_CLASS" x1="0" y1="50" x2="100" y2="50" />
          <line :class="PC_IDENTITY_CLASS" x1="0" y1="100" x2="100" y2="0" />
          <line :class="PC_ARM_CLASS" x1="0" y1="100" :x2="handle1.x" :y2="handle1.y" />
          <line :class="PC_ARM_CLASS" x1="100" y1="0" :x2="handle2.x" :y2="handle2.y" />
          <path :class="PC_PATH_CLASS" :d="path" fill="none" />
          <circle
            v-if="liveDot"
            :class="PC_LIVE_CLASS"
            :cx="liveDot.x"
            :cy="liveDot.y"
            r="3.5"
          />
          <circle :class="PC_HANDLE_CLASS" :cx="handle1.x" :cy="handle1.y" r="5" @pointerdown="onHandleDown(0, $event)" />
          <circle :class="PC_HANDLE_CLASS" :cx="handle2.x" :cy="handle2.y" r="5" @pointerdown="onHandleDown(1, $event)" />
        </svg>
        <div :class="PRESSURE_AXIS_CLASS">
          <span>轻</span>
          <span>输入 →</span>
          <span>重</span>
        </div>
      </div>

      <div :class="PRESSURE_METERS_CLASS" aria-live="polite">
        <div class="pressure-meter">
          <div :class="PRESSURE_METER_HEAD_CLASS">
            <span>输入</span>
            <span :class="PRESSURE_METER_VALUE_CLASS">{{ live.active ? rawPct : "—" }}</span>
          </div>
          <div :class="PRESSURE_METER_TRACK_CLASS">
            <div :class="[PRESSURE_METER_FILL_CLASS, 'is-raw']" :style="{ width: live.active ? rawPct : '0%' }" />
          </div>
        </div>
        <div class="pressure-meter">
          <div :class="PRESSURE_METER_HEAD_CLASS">
            <span>输出</span>
            <span :class="PRESSURE_METER_VALUE_CLASS">{{ live.active ? mappedLabel : "—" }}</span>
          </div>
          <div :class="PRESSURE_METER_TRACK_CLASS">
            <div :class="[PRESSURE_METER_FILL_CLASS, 'is-mapped']" :style="{ width: live.active ? mappedBar : '0%' }" />
          </div>
          <div :class="PRESSURE_METER_HINT_CLASS">满刻度 {{ PRESSURE_GAIN_MAX.toFixed(0) }}（1 = 原来的满压）</div>
        </div>
      </div>

      <div :class="PRESSURE_PAD_WRAP_CLASS">
        <canvas
          ref="padCanvas"
          :class="PRESSURE_PAD_CLASS"
          width="180"
          height="148"
          aria-label="压感试笔"
          @pointerdown="onPadDown"
          @pointermove="onPadMove"
          @pointerup="onPadUp"
          @pointercancel="onPadUp"
        />
        <div :class="PRESSURE_PAD_ACTIONS_CLASS">
          <span :class="PRESSURE_PAD_HINT_CLASS">试笔区 · 停笔 0.5s 清空</span>
          <button type="button" :class="[UI_BTN_CLASS, 'is-sm is-quiet']" @click="clearPad">清空</button>
        </div>
      </div>
    </div>

    <div class="mt-1 flex flex-col gap-2.5 border-t border-[var(--ui-line)] pt-3">
      <div class="flex items-baseline justify-between gap-2">
        <span :class="PRESSURE_LABEL_CLASS">笔触手感</span>
        <span class="text-[11px] text-[var(--ui-muted)]">全笔刷生效 · 与压感独立</span>
      </div>

      <div class="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-x-3.5 gap-y-2.5">
        <div class="flex flex-col gap-1">
          <div class="flex items-center justify-between text-xs text-[var(--ui-text)]">
            <label for="feel-pos-smoothing">位置防抖</label>
            <span class="tabular-nums text-[var(--ui-muted)]">{{ feel.posSmoothing }}%</span>
          </div>
          <input
            id="feel-pos-smoothing"
            :class="PRESSURE_GAIN_RANGE_CLASS"
            type="range"
            min="0"
            max="100"
            step="1"
            :value="feel.posSmoothing"
            aria-label="位置防抖"
            @input="onFeelRange('posSmoothing', $event)"
          />
          <span class="text-[11px] leading-[1.35] text-[var(--ui-muted)]">0% 原始跟随；提高可滤除抖动并保留急转角</span>
        </div>

        <div class="flex flex-col gap-1">
          <div class="flex items-center justify-between text-xs text-[var(--ui-text)]">
            <label for="feel-pressure-smoothing">压感平滑</label>
            <span class="tabular-nums text-[var(--ui-muted)]">{{ feel.pressureSmoothing }}%</span>
          </div>
          <input
            id="feel-pressure-smoothing"
            :class="PRESSURE_GAIN_RANGE_CLASS"
            type="range"
            min="0"
            max="100"
            step="1"
            :value="feel.pressureSmoothing"
            aria-label="压感平滑"
            @input="onFeelRange('pressureSmoothing', $event)"
          />
          <span class="text-[11px] leading-[1.35] text-[var(--ui-muted)]">仅平滑力度波动，不拖慢轨迹、不削弱抬笔收尖</span>
        </div>

        <div class="flex flex-col gap-1">
          <div class="flex items-center justify-between text-xs text-[var(--ui-text)]">
            <label for="feel-start-taper">起笔尖灭</label>
            <span class="tabular-nums text-[var(--ui-muted)]">{{ feel.startTaper }}%</span>
          </div>
          <input
            id="feel-start-taper"
            :class="PRESSURE_GAIN_RANGE_CLASS"
            type="range"
            min="0"
            max="100"
            step="1"
            :value="feel.startTaper"
            aria-label="起笔尖灭"
            @input="onFeelRange('startTaper', $event)"
          />
          <span class="text-[11px] leading-[1.35] text-[var(--ui-muted)]">起笔渐入出锋（原地轻点仍保持完整落点）</span>
        </div>

        <div class="flex flex-col gap-1">
          <div class="flex items-center justify-between text-xs text-[var(--ui-text)]">
            <label for="feel-end-taper">收笔笔锋</label>
            <span class="tabular-nums text-[var(--ui-muted)]">{{ feel.endTaper }}%</span>
          </div>
          <input
            id="feel-end-taper"
            :class="PRESSURE_GAIN_RANGE_CLASS"
            type="range"
            min="0"
            max="100"
            step="1"
            :value="feel.endTaper"
            aria-label="收笔笔锋"
            @input="onFeelRange('endTaper', $event)"
          />
          <span class="text-[11px] leading-[1.35] text-[var(--ui-muted)]">快速甩笔抬笔时自然收尖；停稳抬笔不生尾巴</span>
        </div>
      </div>

      <div :class="[PRESSURE_ROW_CLASS, 'justify-between pt-0.5']">
        <div class="flex flex-col gap-0.5">
          <span :class="PRESSURE_LABEL_CLASS">画布长按取色</span>
          <span class="text-[11px] leading-[1.35] text-[var(--ui-muted)]">关闭后落笔零死区、点画即时出墨</span>
        </div>
        <UiSwitch
          :model-value="feel.longPressEyedropper"
          label="画布长按取色开关"
          @update:model-value="(value) => (feel.longPressEyedropper = value)"
        />
      </div>

      <div v-if="feel.longPressEyedropper" :class="[PRESSURE_ROW_CLASS, 'justify-between pt-0.5']">
        <div class="flex flex-col gap-0.5">
          <span :class="PRESSURE_LABEL_CLASS">允许使用压感笔来长按取色</span>
          <span class="text-[11px] leading-[1.35] text-[var(--ui-muted)]">关闭时压感笔落笔零死区；手指（压感保持中心值）仍可长按取色</span>
        </div>
        <UiSwitch
          :model-value="feel.penLongPressEyedropper"
          label="允许使用压感笔来长按取色开关"
          @update:model-value="(value) => (feel.penLongPressEyedropper = value)"
        />
      </div>

      <div :class="[PRESSURE_ROW_CLASS, 'justify-between pt-0.5']">
        <div class="flex flex-col gap-0.5">
          <span :class="PRESSURE_LABEL_CLASS">停笔成型</span>
          <span class="text-[11px] leading-[1.35] text-[var(--ui-muted)]">画完停住不抬笔，把这一笔修成直线、圆、椭圆或矩形</span>
        </div>
        <UiSwitch
          :model-value="feel.quickShape"
          label="停笔成型开关"
          @update:model-value="(value) => (feel.quickShape = value)"
        />
      </div>

      <div class="flex flex-col gap-1">
        <div class="flex items-center justify-between text-xs text-[var(--ui-text)]">
          <label for="feel-quick-hold">停笔毫秒</label>
          <span class="tabular-nums text-[var(--ui-muted)]">{{ feel.quickShapeHoldMs }} ms</span>
        </div>
        <input
          id="feel-quick-hold"
          :class="PRESSURE_GAIN_RANGE_CLASS"
          type="range"
          min="200"
          max="3000"
          step="50"
          :value="feel.quickShapeHoldMs"
          aria-label="停笔毫秒"
          @input="onQuickHoldRange"
        />
        <span class="text-[11px] leading-[1.35] text-[var(--ui-muted)]">画出一段之后停住这么久才成型，默认约 750ms（对齐画世界Pro）；原地按住仍走长按取色</span>
      </div>

      <div :class="[PRESSURE_ROW_CLASS, 'justify-between pt-0.5']">
        <div class="flex flex-col gap-0.5">
          <span :class="PRESSURE_LABEL_CLASS">角度吸附</span>
          <span class="text-[11px] leading-[1.35] text-[var(--ui-muted)]">接近水平、竖直或 45° 时轻轻贴齐；关掉后保持识别到的角度</span>
        </div>
        <UiSwitch
          :model-value="feel.angleSnap"
          label="角度吸附开关"
          @update:model-value="(value) => (feel.angleSnap = value)"
        />
      </div>
    </div>

    <div :class="PRESSURE_FOOTER_CLASS">
      <button type="button" :class="[UI_BTN_CLASS, 'is-sm is-quiet']" @click="resetPressureCurve">重置曲线</button>
      <button type="button" :class="[UI_BTN_CLASS, 'is-sm is-quiet']" @click="resetFeelSettings">重置手感</button>
    </div>
  </div>
</template>
