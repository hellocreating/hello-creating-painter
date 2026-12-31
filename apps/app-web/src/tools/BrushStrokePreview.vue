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
 * flow gradients, flat angled nibs, dry-media grain stippling, and willow
 * regions rasterized by the brush engine.
 */
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { core_willow_preview } from "../../../../packages/gallery/src/wasm/hcp_wasm.js";
import { platformHost } from "../platform-host";
import type { ToolEntry } from "./tool-set";
import { BRUSH_LIBRARY_STROKE_CLASS } from "./brush-chrome-tw";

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
  /** Closed willow region, rasterized by the same fill the brush paints. */
  leaf?: boolean;
};

/** Preview appearance per engine preset; unknown presets read as the round pen. */
const PRESET_LOOK: Record<string, PresetLook> = {
  "classic/pen": { base: 5.2, alpha: 1, taper: 0.45 },
  "classic/gpen": { base: 6.2, alpha: 1, taper: 0.92 },
  "classic/fineliner": { base: 4.0, alpha: 1, taper: 0.0 },
  "classic/speed": { base: 5.0, alpha: 0.95, taper: 0.8 },
  "classic/dry-ink": { base: 6.0, alpha: 0.92, taper: 0.55, grain: 0.92 },
  "classic/wet-ink": { base: 7.4, alpha: 0.62, taper: 0.45, blur: 2.8, flowFade: true },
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
  "classic/willow": { base: 6.4, alpha: 0.9, taper: 0, leaf: true },
  "classic/willow-edge": { base: 6.2, alpha: 1, taper: 0, leaf: true },
  "classic/willow-fine": { base: 3.6, alpha: 1, taper: 0, leaf: true },
  "classic/willow-dual": { base: 7.2, alpha: 0.42, taper: 0, leaf: true },
  "classic/willow-blur": { base: 8.4, alpha: 0.58, taper: 0, leaf: true },
  "classic/eraser": { base: 5.5, alpha: 0.9, taper: 0.2 },
  "classic/eraser-soft": { base: 6.5, alpha: 0.5, taper: 0.4, blur: 4 },
};

const PREVIEW_W = 220;
const PREVIEW_H = 56;
/** Taller canvas so the willow region bulge stays visible. */
const LEAF_PREVIEW_H = 88;
/** How far the sample stroke swings off the closing line, in preview pixels. */
const WILLOW_PREVIEW_AMP = 22;

/** Bumped when thumbnail drawing changes so a hot reload does not reuse old strokes. */
const PREVIEW_REV = "willow-region-1";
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

/** Reads a CSS ink color into straight RGBA. Unknown formats paint white. */
function inkRgba(ink: string): [number, number, number, number] {
  const rgb = ink.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i);
  if (rgb) {
    const alpha = rgb[4] === undefined ? 255 : Math.round(Number(rgb[4]) * 255);
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), alpha];
  }
  const hex = ink.trim().match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    const value = Number.parseInt(hex[1]!, 16);
    return [(value >> 16) & 255, (value >> 8) & 255, value & 255, 255];
  }
  return [255, 255, 255, 255];
}

/**
 * Rasterizes the real willow region for one library card.
 *
 * The sample path is the same S used by other brush previews. The engine closes
 * it back to the press point, so each lobe bulges off that closing line.
 */
function paintWillowPreview(
  ctx: CanvasRenderingContext2D,
  presetKey: string,
  ink: string,
  width: number,
  height: number,
  dpr: number,
): void {
  const path: number[] = [];
  const steps = 64;
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    path.push((16 + t * (PREVIEW_W - 32)) * dpr);
    path.push((LEAF_PREVIEW_H / 2 + Math.sin(t * Math.PI * 2) * WILLOW_PREVIEW_AMP) * dpr);
  }
  if (platformHost.isNativeShell()) return;
  const [red, green, blue, alpha] = inkRgba(ink);
  const pixels = core_willow_preview(presetKey, width, height, path, red, green, blue, alpha);
  if (pixels.length !== width * height * 4) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0);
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
    paintWillowPreview(ctx, presetKey, ink, targetW, targetH, dpr);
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

/** Willow region thumbnails keep their drawn proportions instead of stretching flat. */
const leafPreview = computed(() => {
  const key = props.entry.presetId ?? "";
  return PRESET_LOOK[key]?.leaf === true;
});
</script>

<template>
  <img
    :class="[BRUSH_LIBRARY_STROKE_CLASS, { 'is-leaf': leafPreview }]"
    :src="previewSrc"
    alt=""
    aria-hidden="true"
    decoding="async"
    draggable="false"
  />
</template>
