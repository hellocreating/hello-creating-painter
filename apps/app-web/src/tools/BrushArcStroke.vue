<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
/**
 * Brush preview drawn along one wheel sector. Replaces the brush icon.
 * The stroke follows the ring, light at both ends and heavy in the middle.
 */
import { computed } from "vue";
import { brushArcPreview } from "./brush-arc-preview";

const props = defineProps<{
  cx: number;
  cy: number;
  radius: number;
  start: number;
  end: number;
  presetId?: string;
  ring: number;
  active?: boolean;
}>();

/** Stroke pieces for the current sector and brush preset. */
const preview = computed(() =>
  brushArcPreview(props.cx, props.cy, props.radius, props.start, props.end, props.presetId, props.ring),
);
</script>

<template>
  <g
    class="popup-palette-brush-arc"
    :class="{ 'is-active': active }"
    aria-hidden="true"
  >
    <path
      v-for="(piece, index) in preview.pieces"
      :key="index"
      :d="piece.d"
      fill="none"
      stroke="currentColor"
      stroke-linecap="round"
      :stroke-width="piece.width"
      :stroke-opacity="piece.opacity"
      :style="preview.blur ? { filter: `blur(${preview.blur}px)` } : undefined"
    />
    <circle
      v-for="(dot, index) in preview.dots"
      :key="`dot-${index}`"
      :cx="dot.x"
      :cy="dot.y"
      :r="dot.r"
      fill="currentColor"
      :fill-opacity="dot.opacity"
    />
  </g>
</template>
