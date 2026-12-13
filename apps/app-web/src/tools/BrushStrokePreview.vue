<script setup lang="ts">
/**
 * One brush stroke preview: a white sine stroke whose width follows the
 * brush's thinning, painted on mount (and whenever the entry changes).
 */
import { onMounted, ref, watch } from "vue";
import type { ToolEntry } from "./tool-set";

const props = defineProps<{ entry: ToolEntry }>();

const canvasEl = ref<HTMLCanvasElement | null>(null);

/** Draws the preview stroke into the canvas at device pixel ratio. */
function paint(): void {
  const canvas = canvasEl.value;
  if (!canvas) return;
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
  const thinning = entry.dynamics?.thinning ?? 0.35;
  const opacity = entry.dynamics?.opacity ?? 1;
  const base = entry.tool === "spray" ? 2.2 : entry.tool === "glow" ? 7 : 4.5;
  const ink = getComputedStyle(document.body).color;
  ctx.strokeStyle = ink;
  ctx.fillStyle = ink;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.globalAlpha = entry.tool === "glow" ? Math.min(opacity, 0.72) : opacity;
  const steps = 42;
  if (entry.tool === "spray") {
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps;
      const x = 18 + t * (width - 36);
      const y = height / 2 + Math.sin(t * Math.PI * 2) * 12;
      const radius = base + (1 - thinning) * 5 * Math.sin(t * Math.PI);
      ctx.globalAlpha = 0.22;
      ctx.beginPath();
      ctx.arc(x, y, radius + 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 0.8;
      ctx.beginPath();
      ctx.arc(x, y, Math.max(0.8, radius * 0.35), 0, Math.PI * 2);
      ctx.fill();
    }
    return;
  }
  ctx.beginPath();
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const x = 18 + t * (width - 36);
    const y = height / 2 + Math.sin(t * Math.PI * 2) * 12;
    const pressure = 0.25 + 0.75 * Math.sin(t * Math.PI);
    ctx.lineWidth = Math.max(1.2, base * (1 - thinning * (1 - pressure)) * 2.4);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
}

onMounted(paint);
watch(() => props.entry, paint);
</script>

<template>
  <canvas ref="canvasEl" class="brush-library-stroke" aria-hidden="true"></canvas>
</template>
