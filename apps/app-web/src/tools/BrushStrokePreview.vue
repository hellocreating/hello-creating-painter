<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
/**
 * One brush stroke preview rendered as a cached data-URL image.
 *
 * Previews are painted once per `(presetKey, theme)` onto a single shared
 * offscreen canvas instead of mounting a GPU `<canvas>` and IntersectionObserver
 * for every card in the library.
 */
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import type { ToolEntry } from "./tool-set";

const props = defineProps<{ entry: ToolEntry }>();

/** Preview appearance per engine preset; unknown presets read as the round pen. */
const PRESET_LOOK: Record<string, { base: number; alpha: number; taper: number }> = {
  "classic/pen": { base: 5, alpha: 1, taper: 0.35 },
  "classic/pencil": { base: 3.2, alpha: 0.8, taper: 0.75 },
  "classic/marker": { base: 8.5, alpha: 0.9, taper: 0.08 },
  "classic/calligraphy": { base: 6.5, alpha: 1, taper: 0.9 },
  "classic/eraser": { base: 5.5, alpha: 0.9, taper: 0.2 },
  "classic/eraser-soft": { base: 6.5, alpha: 0.5, taper: 0.4 },
};

const PREVIEW_W = 220;
const PREVIEW_H = 56;

const previewCache = new Map<string, string>();
let scratchCanvas: HTMLCanvasElement | null = null;
let cachedTheme = "";
let cachedInk = "";

/** Reads the ink colour once per theme so cards never trigger per-card style recalc. */
function currentInk(): { theme: string; ink: string } {
  const theme = document.documentElement.dataset.theme || "dark";
  if (theme !== cachedTheme || !cachedInk) {
    cachedTheme = theme;
    cachedInk = getComputedStyle(document.body).color || "#e8e8e8";
  }
  return { theme, ink: cachedInk };
}

/** Paints and caches one preset preview on a single reused scratch canvas. */
function renderPresetPreview(presetKey: string): string {
  const { theme, ink } = currentInk();
  const cacheKey = `${theme}|${presetKey}`;
  const hit = previewCache.get(cacheKey);
  if (hit) return hit;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (!scratchCanvas) scratchCanvas = document.createElement("canvas");
  const targetW = Math.round(PREVIEW_W * dpr);
  const targetH = Math.round(PREVIEW_H * dpr);
  if (scratchCanvas.width !== targetW) scratchCanvas.width = targetW;
  if (scratchCanvas.height !== targetH) scratchCanvas.height = targetH;

  const ctx = scratchCanvas.getContext("2d");
  if (!ctx) return "";
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, PREVIEW_W, PREVIEW_H);

  const look = PRESET_LOOK[presetKey] ?? PRESET_LOOK["classic/pen"]!;
  ctx.strokeStyle = ink;
  ctx.fillStyle = ink;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.globalAlpha = look.alpha;

  const steps = 42;
  let prevX = 18;
  let prevY = PREVIEW_H / 2;
  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps;
    const x = 18 + t * (PREVIEW_W - 36);
    const y = PREVIEW_H / 2 + Math.sin(t * Math.PI * 2) * 12;
    const pressure = 0.25 + 0.75 * Math.sin(t * Math.PI);
    ctx.lineWidth = Math.max(1.2, look.base * (1 - look.taper * (1 - pressure)) * 1.6);
    ctx.beginPath();
    ctx.moveTo(prevX, prevY);
    ctx.lineTo(x, y);
    ctx.stroke();
    prevX = x;
    prevY = y;
  }

  const url = scratchCanvas.toDataURL("image/png");
  previewCache.set(cacheKey, url);
  return url;
}

const themeTick = ref(0);
let themeObserver: MutationObserver | null = null;

onMounted(() => {
  if (typeof MutationObserver === "undefined") return;
  themeObserver = new MutationObserver(() => {
    cachedTheme = "";
    themeTick.value += 1;
  });
  themeObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
});

onBeforeUnmount(() => {
  themeObserver?.disconnect();
  themeObserver = null;
});

const previewSrc = computed(() => {
  void themeTick.value;
  const key = props.entry.presetId ?? "classic/pen";
  return renderPresetPreview(key);
});
</script>

<template>
  <img
    class="brush-library-stroke"
    :src="previewSrc"
    alt=""
    aria-hidden="true"
    decoding="async"
    draggable="false"
  />
</template>
