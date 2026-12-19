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
 * for every card in the library. Supports soft feathered airbrush halos,
 * flow gradients, flat angled nibs, and dry-media grain stippling.
 */
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import type { ToolEntry } from "./tool-set";

const props = defineProps<{ entry: ToolEntry }>();

type PresetLook = {
  base: number;
  alpha: number;
  taper: number;
  /** Soft halo blur radius in px (airbrushes, soft round, watercolor, blender). */
  blur?: number;
  /** Pressure-driven flow fade from left (light) to peak (heavy). */
  flowFade?: boolean;
  /** Grain / scatter particle strength (0..1). */
  grain?: number;
  /** Spray scatter radius multiplier (> 0 draws droplet mist instead of solid line). */
  spray?: number;
  /** Flat calligraphy / impasto nib angle aspect. */
  flat?: boolean;
  /** Filled willow-leaf silhouette, matching the library thumbnail style. */
  leaf?: boolean;
  /** Maximum half-width of that leaf, in preview pixels. */
  leafHalf?: number;
  /** Draw a brighter center band inside the leaf. */
  centerBand?: boolean;
  /** Stroke a visible rim around the leaf. */
  outline?: boolean;
};

/** Preview appearance per engine preset; unknown presets read as the round pen. */
const PRESET_LOOK: Record<string, PresetLook> = {
  "classic/pen": { base: 5.2, alpha: 1, taper: 0.45 },
  "classic/gpen": { base: 6.2, alpha: 1, taper: 0.92 },
  "classic/fineliner": { base: 4.0, alpha: 1, taper: 0.0 },
  "classic/speed": { base: 5.0, alpha: 0.95, taper: 0.8 },
  "classic/airbrush-soft": { base: 11.5, alpha: 0.42, taper: 0.12, blur: 9, flowFade: true },
  "classic/airbrush-flow": { base: 9.5, alpha: 0.62, taper: 0.06, blur: 5.5, flowFade: true },
  "classic/airbrush-hard": { base: 8.5, alpha: 0.78, taper: 0.05, blur: 1.2, flowFade: true },
  "classic/airbrush-grain": { base: 10.5, alpha: 0.52, taper: 0.12, blur: 6, flowFade: true, grain: 0.65 },
  "classic/pencil": { base: 3.4, alpha: 0.82, taper: 0.72, grain: 0.45 },
  "classic/tilt": { base: 6.4, alpha: 0.74, taper: 0.55, grain: 0.5, flat: true },
  "classic/chalk": { base: 7.4, alpha: 0.85, taper: 0.45, grain: 0.85 },
  "classic/grain-spray": { base: 8.5, alpha: 0.78, taper: 0.25, spray: 1.0 },
  "classic/soft-round": { base: 7.5, alpha: 0.86, taper: 0.55, blur: 3.5 },
  "classic/brush": { base: 7.0, alpha: 0.94, taper: 0.62 },
  "classic/impasto-flat": { base: 8.2, alpha: 0.95, taper: 0.3, flat: true, grain: 0.25 },
  "classic/canvas-dry": { base: 8.0, alpha: 0.82, taper: 0.35, flat: true, grain: 0.82 },
  "classic/watercolor": { base: 8.8, alpha: 0.54, taper: 0.35, blur: 4.0, flowFade: true, grain: 0.25 },
  "classic/blender-soft": { base: 9.5, alpha: 0.44, taper: 0.22, blur: 7.5, flowFade: true },
  "classic/marker": { base: 8.5, alpha: 0.88, taper: 0.08, flat: true },
  "classic/calligraphy": { base: 6.8, alpha: 1, taper: 0.9, flat: true },
  "classic/willow": { base: 6.4, alpha: 0.9, taper: 0, leaf: true, leafHalf: 18 },
  "classic/willow-edge": { base: 6.2, alpha: 1, taper: 0, leaf: true, leafHalf: 16.5 },
  "classic/willow-fine": { base: 3.6, alpha: 1, taper: 0, leaf: true, leafHalf: 11 },
  "classic/willow-dual": { base: 7.2, alpha: 0.42, taper: 0, leaf: true, leafHalf: 18.5, blur: 6, centerBand: true },
  "classic/willow-texture": { base: 6.6, alpha: 0.9, taper: 0, leaf: true, leafHalf: 17, grain: 0.62 },
  "classic/willow-blur": { base: 8.4, alpha: 0.58, taper: 0, leaf: true, leafHalf: 18.5, blur: 8 },
  "classic/willow-overlay": { base: 6.5, alpha: 0.88, taper: 0, leaf: true, leafHalf: 16.5, outline: true, grain: 0.28 },
  "classic/willow-burst": { base: 7.4, alpha: 0.8, taper: 0.2, spray: 1.15 },
  "classic/eraser": { base: 5.5, alpha: 0.9, taper: 0.2 },
  "classic/eraser-soft": { base: 6.5, alpha: 0.5, taper: 0.4, blur: 4 },
};

const PREVIEW_W = 220;
const PREVIEW_H = 56;
/** Taller canvas so the willow leaf keeps a plump silhouette. */
const LEAF_PREVIEW_H = 88;

/** Bumped when thumbnail drawing changes so a hot reload does not reuse old strokes. */
const PREVIEW_REV = "willow-leaf-2";
const previewCache = new Map<string, string>();
let scratchCanvas: HTMLCanvasElement | null = null;
let cachedTheme = "";
let cachedInk = "";

/** Deterministic pseudo-random in `[0, 1)` so cached grain previews never flicker. */
function seededRand(seed: number): number {
  const s = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return s - Math.floor(s);
}

/** Reads the ink colour once per theme so cards never trigger per-card style recalc. */
function currentInk(): { theme: string; ink: string } {
  const theme = document.documentElement.dataset.theme || "dark";
  if (theme !== cachedTheme || !cachedInk) {
    cachedTheme = theme;
    cachedInk = getComputedStyle(document.body).color || "#e8e8e8";
  }
  return { theme, ink: cachedInk };
}

/** One sample on the willow-leaf centerline, including its local half-width. */
function willowLeafSample(t: number, half: number): { x: number; y: number; w: number; nx: number; ny: number } {
  const amp = 15;
  const x = 16 + t * (PREVIEW_W - 32);
  const y = LEAF_PREVIEW_H / 2 + Math.sin(t * Math.PI * 2) * amp;
  const ends = Math.sin(Math.max(0, Math.min(1, t)) * Math.PI);
  const waist = 0.22 + 0.78 * Math.abs(Math.sin(t * Math.PI * 2));
  const w = half * Math.pow(Math.max(0, ends), 0.62) * waist;
  const t2 = Math.min(1, t + 0.012);
  const x2 = 16 + t2 * (PREVIEW_W - 32);
  const y2 = LEAF_PREVIEW_H / 2 + Math.sin(t2 * Math.PI * 2) * amp;
  const dx = x2 - x;
  const dy = y2 - y;
  const len = Math.hypot(dx, dy) || 1;
  return { x, y, w, nx: -dy / len, ny: dx / len };
}

/** Traces the closed willow-leaf outline used by the library thumbnail. */
function traceWillowLeaf(ctx: CanvasRenderingContext2D, half: number): void {
  const steps = 72;
  const upper: Array<{ x: number; y: number }> = [];
  const lower: Array<{ x: number; y: number }> = [];
  for (let i = 0; i <= steps; i += 1) {
    const sample = willowLeafSample(i / steps, half);
    upper.push({ x: sample.x + sample.nx * sample.w, y: sample.y + sample.ny * sample.w });
    lower.push({ x: sample.x - sample.nx * sample.w, y: sample.y - sample.ny * sample.w });
  }
  ctx.beginPath();
  ctx.moveTo(upper[0]!.x, upper[0]!.y);
  for (let i = 1; i < upper.length; i += 1) ctx.lineTo(upper[i]!.x, upper[i]!.y);
  for (let i = lower.length - 1; i >= 0; i -= 1) ctx.lineTo(lower[i]!.x, lower[i]!.y);
  ctx.closePath();
}

/** Paints one willow preset as a filled leaf, with optional soft edge, grain, band, or rim. */
function paintWillowLeaf(ctx: CanvasRenderingContext2D, look: PresetLook, ink: string): void {
  const half = look.leafHalf ?? 15;
  ctx.fillStyle = ink;
  ctx.strokeStyle = ink;
  ctx.shadowColor = look.blur ? ink : "transparent";
  ctx.shadowBlur = look.blur ?? 0;
  ctx.globalAlpha = look.alpha;
  traceWillowLeaf(ctx, half);
  ctx.fill();

  if (look.centerBand) {
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 0.96;
    traceWillowLeaf(ctx, half * 0.38);
    ctx.fill();
  }

  if (look.grain) {
    ctx.shadowBlur = 0;
    ctx.save();
    traceWillowLeaf(ctx, half);
    ctx.clip();
    const count = Math.round(28 + look.grain * 36);
    for (let k = 0; k < count; k += 1) {
      const t = seededRand(k * 5 + 3);
      const sample = willowLeafSample(t, half);
      const side = (seededRand(k * 5 + 4) - 0.5) * 1.6;
      ctx.globalCompositeOperation = k % 2 === 0 ? "destination-out" : "source-over";
      ctx.globalAlpha = look.grain * (k % 2 === 0 ? 0.45 : 0.28);
      ctx.beginPath();
      ctx.arc(
        sample.x + sample.nx * sample.w * side,
        sample.y + sample.ny * sample.w * side,
        0.55 + seededRand(k * 5 + 5) * 1.05,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
    ctx.restore();
    ctx.globalCompositeOperation = "source-over";
  }

  if (look.outline) {
    ctx.shadowBlur = 0;
    ctx.globalAlpha = Math.min(1, look.alpha + 0.08);
    ctx.lineWidth = 1.35;
    ctx.lineJoin = "round";
    traceWillowLeaf(ctx, half);
    ctx.stroke();
  }
}

/** Paints and caches one preset preview on a single reused scratch canvas. */
function renderPresetPreview(presetKey: string): string {
  const { theme, ink } = currentInk();
  const cacheKey = `${PREVIEW_REV}|${theme}|${presetKey}`;
  const hit = previewCache.get(cacheKey);
  if (hit) return hit;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (!scratchCanvas) scratchCanvas = document.createElement("canvas");
  const targetW = Math.round(PREVIEW_W * dpr);
  if (scratchCanvas.width !== targetW) scratchCanvas.width = targetW;

  const ctx = scratchCanvas.getContext("2d");
  if (!ctx) return "";
  ctx.save();

  const look = PRESET_LOOK[presetKey] ?? PRESET_LOOK["classic/pen"]!;
  const previewH = look.leaf ? LEAF_PREVIEW_H : PREVIEW_H;
  const targetH = Math.round(previewH * dpr);
  if (scratchCanvas.height !== targetH) scratchCanvas.height = targetH;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, PREVIEW_W, previewH);
  ctx.strokeStyle = ink;
  ctx.fillStyle = ink;
  ctx.lineCap = look.flat ? "butt" : "round";
  ctx.lineJoin = "round";
  ctx.shadowColor = look.blur ? ink : "transparent";
  ctx.shadowBlur = look.blur ?? 0;

  if (look.leaf) {
    paintWillowLeaf(ctx, look, ink);
  } else if (look.spray) {
    const dots = 150;
    for (let i = 0; i < dots; i += 1) {
      const t = i / dots;
      const cx = 20 + t * (PREVIEW_W - 40);
      const cy = PREVIEW_H / 2 + Math.sin(t * Math.PI * 2) * 11;
      const spread = (6 + 9 * Math.sin(t * Math.PI)) * look.spray;
      const ang = seededRand(i * 3 + 1) * Math.PI * 2;
      const dist = Math.sqrt(seededRand(i * 3 + 2)) * spread;
      const r = 0.7 + seededRand(i * 3 + 3) * 1.9;
      ctx.globalAlpha = look.alpha * (0.25 + 0.75 * Math.sin(t * Math.PI));
      ctx.beginPath();
      ctx.arc(cx + Math.cos(ang) * dist, cy + Math.sin(ang) * dist, r, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    const steps = 46;
    let prevX = 20;
    let prevY = PREVIEW_H / 2;
    for (let i = 1; i <= steps; i += 1) {
      const t = i / steps;
      const x = 20 + t * (PREVIEW_W - 40);
      const y = PREVIEW_H / 2 + Math.sin(t * Math.PI * 2) * 11.5;
      const pressure = 0.2 + 0.8 * Math.sin(t * Math.PI);
      const width = Math.max(1.2, look.base * (1 - look.taper * (1 - pressure)) * 1.5);
      const flowEnvelope = look.flowFade ? 0.16 + 0.84 * Math.pow(Math.sin(t * Math.PI), 1.15) : 1;
      ctx.globalAlpha = Math.min(1, look.alpha * flowEnvelope * (look.blur ? 0.65 : 1));
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(prevX, prevY);
      ctx.lineTo(x, y);
      ctx.stroke();

      if (look.grain) {
        ctx.shadowBlur = 0;
        const count = Math.round(4 + look.grain * 9);
        for (let k = 0; k < count; k += 1) {
          const seed = i * 31 + k * 7;
          const ox = (seededRand(seed) - 0.5) * width * 0.95;
          const oy = (seededRand(seed + 1) - 0.5) * width * 0.95;
          ctx.globalCompositeOperation = k % 2 === 0 ? "destination-out" : "source-over";
          ctx.globalAlpha = look.grain * (k % 2 === 0 ? 0.52 : 0.45) * flowEnvelope;
          ctx.beginPath();
          ctx.arc(x + ox, y + oy, 0.6 + seededRand(seed + 2) * 1.15, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalCompositeOperation = "source-over";
        ctx.shadowBlur = look.blur ?? 0;
      }

      prevX = x;
      prevY = y;
    }
  }

  ctx.restore();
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

/** Willow leaf thumbnails keep their drawn proportions instead of stretching flat. */
const leafPreview = computed(() => {
  const key = props.entry.presetId ?? "";
  return PRESET_LOOK[key]?.leaf === true;
});
</script>

<template>
  <img
    class="brush-library-stroke"
    :class="{ 'is-leaf': leafPreview }"
    :src="previewSrc"
    alt=""
    aria-hidden="true"
    decoding="async"
    draggable="false"
  />
</template>
