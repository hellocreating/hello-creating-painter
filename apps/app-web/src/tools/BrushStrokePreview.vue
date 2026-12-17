<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
/**
 * One brush stroke preview: a white sine stroke whose width and alpha follow the
 * engine preset behind the entry, painted on mount (and whenever the entry changes).
 */
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { ToolEntry } from "./tool-set";

const props = defineProps<{ entry: ToolEntry }>();

const canvasEl = ref<HTMLCanvasElement | null>(null);
let previewObserver: IntersectionObserver | null = null;

/** Preview appearance per engine preset; unknown presets read as the round pen. */
const PRESET_LOOK: Record<string, { base: number; alpha: number; taper: number }> = {
  "classic/pen": { base: 5, alpha: 1, taper: 0.35 },
  "classic/pencil": { base: 3.2, alpha: 0.8, taper: 0.75 },
  "classic/marker": { base: 8.5, alpha: 0.9, taper: 0.08 },
  "classic/calligraphy": { base: 6.5, alpha: 1, taper: 0.9 },
  "classic/eraser": { base: 5.5, alpha: 0.9, taper: 0.2 },
  "classic/eraser-soft": { base: 6.5, alpha: 0.5, taper: 0.4 },
};

/** Draws the preview stroke into the canvas at device pixel ratio. */
function paint(): void {
  const canvas = canvasEl.value;
  if (!canvas) return;
  if (canvas.dataset.painted === "1") return;
  const width = 220;
  const height = 56;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const entry = props.entry;
  const look = PRESET_LOOK[entry.presetId ?? ""] ?? PRESET_LOOK["classic/pen"]!;
  const ink = getComputedStyle(document.body).color;
  ctx.strokeStyle = ink;
  ctx.fillStyle = ink;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.globalAlpha = look.alpha;
  const steps = 42;
  ctx.beginPath();
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const x = 18 + t * (width - 36);
    const y = height / 2 + Math.sin(t * Math.PI * 2) * 12;
    // Pressure envelope: peaks mid-stroke, so taper reads like a real stroke.
    const pressure = 0.25 + 0.75 * Math.sin(t * Math.PI);
    ctx.lineWidth = Math.max(1.2, look.base * (1 - look.taper * (1 - pressure)) * 1.6);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  canvas.dataset.painted = "1";
}

/**
 * Paints when the card is near the list viewport.
 * Opening the library used to stroke every preview in one turn.
 */
function paintWhenVisible(): void {
  const canvas = canvasEl.value;
  if (!canvas) return;
  previewObserver?.disconnect();
  previewObserver = null;
  const list = canvas.closest(".brush-library-list");
  if (!list || typeof IntersectionObserver === "undefined") {
    requestAnimationFrame(paint);
    return;
  }
  const observer = new IntersectionObserver(
    (entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      if (previewObserver === observer) previewObserver = null;
      requestAnimationFrame(paint);
    },
    { root: list, rootMargin: "80px" },
  );
  previewObserver = observer;
  observer.observe(canvas);
}

onBeforeUnmount(() => {
  previewObserver?.disconnect();
  previewObserver = null;
});

onMounted(paintWhenVisible);
watch(
  () => props.entry,
  () => {
    const canvas = canvasEl.value;
    if (canvas) delete canvas.dataset.painted;
    paintWhenVisible();
  },
);
</script>

<template>
  <canvas ref="canvasEl" class="brush-library-stroke" aria-hidden="true"></canvas>
</template>
