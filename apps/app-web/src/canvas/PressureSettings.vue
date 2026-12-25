<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
/**
 * 压感 switch, curve editor, sensitivity gain, live meters, and a scratch pad
 * for testing strokes inside the settings window without touching the board.
 */
import { computed, onBeforeUnmount, reactive, ref } from "vue";
import { iconHtml } from "../icons";
import UiSwitch from "../ui/UiSwitch.vue";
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
  <div class="pressure-settings">
    <div class="pressure-row">
      <span class="ws-btn-icon" v-html="iconHtml('gesture')"></span>
      <span class="pressure-label">压感</span>
      <UiSwitch
        :model-value="s.enabled"
        label="压感开关"
        @update:model-value="(value) => (s.enabled = value)"
      />
    </div>

    <div class="pressure-gain" :class="{ 'is-disabled': !s.enabled }">
      <label class="pressure-gain-label" for="pressure-gain">灵敏度 {{ gainLabel }}</label>
      <input
        id="pressure-gain"
        class="pressure-gain-range"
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
      <div class="pressure-gain-ends">
        <span>{{ PRESSURE_GAIN_MIN.toFixed(2) }}×</span>
        <span>{{ PRESSURE_GAIN_MAX.toFixed(0) }}×</span>
      </div>
    </div>

    <div class="pressure-work" :class="{ 'is-disabled': !s.enabled }">
      <div class="pressure-curve">
        <svg class="pressure-curve-svg" viewBox="0 0 100 100" role="img" aria-label="压感曲线">
          <line class="pc-grid" x1="50" y1="0" x2="50" y2="100" />
          <line class="pc-grid" x1="0" y1="50" x2="100" y2="50" />
          <line class="pc-identity" x1="0" y1="100" x2="100" y2="0" />
          <line class="pc-arm" x1="0" y1="100" :x2="handle1.x" :y2="handle1.y" />
          <line class="pc-arm" x1="100" y1="0" :x2="handle2.x" :y2="handle2.y" />
          <path class="pc-path" :d="path" fill="none" />
          <circle
            v-if="liveDot"
            class="pc-live"
            :cx="liveDot.x"
            :cy="liveDot.y"
            r="3.5"
          />
          <circle class="pc-handle" :cx="handle1.x" :cy="handle1.y" r="5" @pointerdown="onHandleDown(0, $event)" />
          <circle class="pc-handle" :cx="handle2.x" :cy="handle2.y" r="5" @pointerdown="onHandleDown(1, $event)" />
        </svg>
        <div class="pressure-axis">
          <span>轻</span>
          <span>输入 →</span>
          <span>重</span>
        </div>
      </div>

      <div class="pressure-meters" aria-live="polite">
        <div class="pressure-meter">
          <div class="pressure-meter-head">
            <span>输入</span>
            <span class="pressure-meter-value">{{ live.active ? rawPct : "—" }}</span>
          </div>
          <div class="pressure-meter-track">
            <div class="pressure-meter-fill is-raw" :style="{ width: live.active ? rawPct : '0%' }" />
          </div>
        </div>
        <div class="pressure-meter">
          <div class="pressure-meter-head">
            <span>输出</span>
            <span class="pressure-meter-value">{{ live.active ? mappedLabel : "—" }}</span>
          </div>
          <div class="pressure-meter-track">
            <div class="pressure-meter-fill is-mapped" :style="{ width: live.active ? mappedBar : '0%' }" />
          </div>
          <div class="pressure-meter-hint">满刻度 {{ PRESSURE_GAIN_MAX.toFixed(0) }}（1 = 原来的满压）</div>
        </div>
      </div>

      <div class="pressure-pad-wrap">
        <canvas
          ref="padCanvas"
          class="pressure-pad"
          width="180"
          height="148"
          aria-label="压感试笔"
          @pointerdown="onPadDown"
          @pointermove="onPadMove"
          @pointerup="onPadUp"
          @pointercancel="onPadUp"
        />
        <div class="pressure-pad-actions">
          <span class="pressure-pad-hint">试笔区 · 停笔 0.5s 清空</span>
          <button type="button" class="ui-btn is-sm is-quiet" @click="clearPad">清空</button>
        </div>
      </div>
    </div>

    <div class="feel-section">
      <div class="feel-section-head">
        <span class="pressure-label">笔触手感</span>
        <span class="feel-section-hint">全笔刷生效 · 与压感独立</span>
      </div>

      <div class="feel-sliders">
        <div class="feel-slider">
          <div class="feel-slider-head">
            <label for="feel-pos-smoothing">位置防抖</label>
            <span class="feel-slider-val">{{ feel.posSmoothing }}%</span>
          </div>
          <input
            id="feel-pos-smoothing"
            class="pressure-gain-range"
            type="range"
            min="0"
            max="100"
            step="1"
            :value="feel.posSmoothing"
            aria-label="位置防抖"
            @input="onFeelRange('posSmoothing', $event)"
          />
          <span class="feel-slider-note">0% 原始跟随；提高可滤除抖动并保留急转角</span>
        </div>

        <div class="feel-slider">
          <div class="feel-slider-head">
            <label for="feel-pressure-smoothing">压感平滑</label>
            <span class="feel-slider-val">{{ feel.pressureSmoothing }}%</span>
          </div>
          <input
            id="feel-pressure-smoothing"
            class="pressure-gain-range"
            type="range"
            min="0"
            max="100"
            step="1"
            :value="feel.pressureSmoothing"
            aria-label="压感平滑"
            @input="onFeelRange('pressureSmoothing', $event)"
          />
          <span class="feel-slider-note">仅平滑力度波动，不拖慢轨迹、不削弱抬笔收尖</span>
        </div>

        <div class="feel-slider">
          <div class="feel-slider-head">
            <label for="feel-start-taper">起笔尖灭</label>
            <span class="feel-slider-val">{{ feel.startTaper }}%</span>
          </div>
          <input
            id="feel-start-taper"
            class="pressure-gain-range"
            type="range"
            min="0"
            max="100"
            step="1"
            :value="feel.startTaper"
            aria-label="起笔尖灭"
            @input="onFeelRange('startTaper', $event)"
          />
          <span class="feel-slider-note">起笔渐入出锋（原地轻点仍保持完整落点）</span>
        </div>

        <div class="feel-slider">
          <div class="feel-slider-head">
            <label for="feel-end-taper">收笔笔锋</label>
            <span class="feel-slider-val">{{ feel.endTaper }}%</span>
          </div>
          <input
            id="feel-end-taper"
            class="pressure-gain-range"
            type="range"
            min="0"
            max="100"
            step="1"
            :value="feel.endTaper"
            aria-label="收笔笔锋"
            @input="onFeelRange('endTaper', $event)"
          />
          <span class="feel-slider-note">快速甩笔抬笔时自然收尖；停稳抬笔不生尾巴</span>
        </div>
      </div>

      <div class="pressure-row feel-toggle-row">
        <div class="feel-toggle-copy">
          <span class="pressure-label">画布长按取色</span>
          <span class="feel-slider-note">关闭后落笔零死区、点画即时出墨</span>
        </div>
        <UiSwitch
          :model-value="feel.longPressEyedropper"
          label="画布长按取色开关"
          @update:model-value="(value) => (feel.longPressEyedropper = value)"
        />
      </div>

      <div v-if="feel.longPressEyedropper" class="pressure-row feel-toggle-row">
        <div class="feel-toggle-copy">
          <span class="pressure-label">允许使用压感笔来长按取色</span>
          <span class="feel-slider-note">关闭时压感笔落笔零死区；手指（压感保持中心值）仍可长按取色</span>
        </div>
        <UiSwitch
          :model-value="feel.penLongPressEyedropper"
          label="允许使用压感笔来长按取色开关"
          @update:model-value="(value) => (feel.penLongPressEyedropper = value)"
        />
      </div>

      <div class="pressure-row feel-toggle-row">
        <div class="feel-toggle-copy">
          <span class="pressure-label">停笔成型</span>
          <span class="feel-slider-note">画完停住不抬笔，把这一笔修成直线、圆、椭圆或矩形</span>
        </div>
        <UiSwitch
          :model-value="feel.quickShape"
          label="停笔成型开关"
          @update:model-value="(value) => (feel.quickShape = value)"
        />
      </div>

      <div class="feel-slider">
        <div class="feel-slider-head">
          <label for="feel-quick-hold">停笔毫秒</label>
          <span class="feel-slider-val">{{ feel.quickShapeHoldMs }} ms</span>
        </div>
        <input
          id="feel-quick-hold"
          class="pressure-gain-range"
          type="range"
          min="100"
          max="1500"
          step="10"
          :value="feel.quickShapeHoldMs"
          aria-label="停笔毫秒"
          @input="onQuickHoldRange"
        />
        <span class="feel-slider-note">画出一段之后停住这么久才成型，默认约 650ms；原地按住仍走长按取色</span>
      </div>

      <div class="pressure-row feel-toggle-row">
        <div class="feel-toggle-copy">
          <span class="pressure-label">角度吸附</span>
          <span class="feel-slider-note">接近水平、竖直或 45° 时轻轻贴齐；关掉后保持识别到的角度</span>
        </div>
        <UiSwitch
          :model-value="feel.angleSnap"
          label="角度吸附开关"
          @update:model-value="(value) => (feel.angleSnap = value)"
        />
      </div>
    </div>

    <div class="pressure-footer">
      <button type="button" class="ui-btn is-sm is-quiet" @click="resetPressureCurve">重置曲线</button>
      <button type="button" class="ui-btn is-sm is-quiet" @click="resetFeelSettings">重置手感</button>
    </div>
  </div>
</template>

<style scoped>
.feel-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-top: 12px;
  margin-top: 4px;
  border-top: 1px solid var(--ui-line);
}

.feel-section-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.feel-section-hint {
  font-size: 11px;
  color: var(--ui-muted);
}

.feel-sliders {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 10px 14px;
}

.feel-slider {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.feel-slider-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  color: var(--ui-text);
}

.feel-slider-val {
  font-variant-numeric: tabular-nums;
  color: var(--ui-muted);
}

.feel-slider-note {
  font-size: 11px;
  line-height: 1.35;
  color: var(--ui-muted);
}

.feel-toggle-row {
  justify-content: space-between;
  padding-top: 2px;
}

.feel-toggle-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
</style>
