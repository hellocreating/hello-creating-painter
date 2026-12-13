<script setup lang="ts">
/**
 * 压感 switch plus the curve editor, shown inside the topbar settings menu.
 * The curve is a cubic bézier between fixed endpoints; the two round handles
 * drag inside the unit square and write straight into the shared store, so a
 * stroke feels the change on the next sample.
 */
import { computed } from "vue";
import { pressureSettings, resetPressureCurve, sampleCurve } from "./pressure-settings";

const s = pressureSettings;

/** Polyline of the baked curve in SVG coordinates (y grows downward). */
const path = computed(() =>
  sampleCurve(48)
    .map((p, i) => `${i === 0 ? "M" : "L"}${(p.x * 100).toFixed(2)},${(100 - p.y * 100).toFixed(2)}`)
    .join(""),
);

const handle1 = computed(() => ({ x: s.points[0] * 100, y: 100 - s.points[1] * 100 }));
const handle2 = computed(() => ({ x: s.points[2] * 100, y: 100 - s.points[3] * 100 }));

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
</script>

<template>
  <div class="pressure-settings">
    <div class="pressure-row">
      <span class="ws-btn-icon material-symbols-outlined" aria-hidden="true">gesture</span>
      <span class="pressure-label">压感</span>
      <el-switch
        :model-value="s.enabled"
        size="small"
        aria-label="压感开关"
        @change="(value: string | number | boolean) => (s.enabled = Boolean(value))"
      />
    </div>
    <div class="pressure-curve" :class="{ 'is-disabled': !s.enabled }">
      <svg class="pressure-curve-svg" viewBox="0 0 100 100" role="img" aria-label="压感曲线">
        <line class="pc-grid" x1="50" y1="0" x2="50" y2="100" />
        <line class="pc-grid" x1="0" y1="50" x2="100" y2="50" />
        <line class="pc-identity" x1="0" y1="100" x2="100" y2="0" />
        <line class="pc-arm" x1="0" y1="100" :x2="handle1.x" :y2="handle1.y" />
        <line class="pc-arm" x1="100" y1="0" :x2="handle2.x" :y2="handle2.y" />
        <path class="pc-path" :d="path" fill="none" />
        <circle class="pc-handle" :cx="handle1.x" :cy="handle1.y" r="5" @pointerdown="onHandleDown(0, $event)" />
        <circle class="pc-handle" :cx="handle2.x" :cy="handle2.y" r="5" @pointerdown="onHandleDown(1, $event)" />
      </svg>
      <button type="button" class="pressure-curve-reset" @click="resetPressureCurve">重置曲线</button>
    </div>
  </div>
</template>
