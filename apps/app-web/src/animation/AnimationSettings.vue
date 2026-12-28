<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
/**
 * Animation settings: playback mode, frame rate, and onion-skin look.
 * Changes go straight to the document through the shared animation commands.
 */
import { onMounted, onUnmounted, ref } from "vue";
import { animationSnapshot, onAnimationChange, runAnimation, type AnimationSnapshot } from "./animation-state";
import UiSwitch from "../ui/UiSwitch.vue";

const SETTINGS_ROOT_CLASS =
  "anim-settings absolute bottom-[calc(100%+8px)] right-0 z-[4] flex w-[min(280px,78vw)] flex-col gap-1.5 rounded-2xl border border-[var(--ui-line)] bg-[var(--ui-panel-glass-dense)] p-3 shadow-[var(--ui-shadow-2)] backdrop-blur-[var(--ui-glass-blur)] backdrop-saturate-[140%]";
const SETTINGS_ROW_CLASS = "anim-settings-row flex items-center justify-between gap-2 text-[13px]";
const SETTINGS_MODE_CLASS =
  "anim-settings-mode flex min-h-8 flex-1 items-center justify-center rounded-md border-0 px-1.5 text-center";
const SETTINGS_NUM_CLASS =
  "anim-settings-val anim-settings-num w-[42px] min-w-[34px] rounded-[var(--ui-radius-card)] border border-[var(--ui-line)] bg-[var(--ui-panel-2)] px-1 py-0.5 text-right text-[length:var(--ui-font-xs)] tabular-nums text-[var(--ui-text)] focus:border-[var(--ui-accent)] focus:outline-none";
const SETTINGS_RANGE_CLASS =
  "anim-range h-4 flex-1 cursor-pointer appearance-none bg-transparent [&::-moz-range-thumb]:h-3.5 [&::-moz-range-thumb]:w-3.5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-[1.5px] [&::-moz-range-thumb]:border-solid [&::-moz-range-thumb]:border-[var(--ui-paper)] [&::-moz-range-thumb]:bg-[var(--ui-accent)] [&::-moz-range-thumb]:shadow-[var(--ui-shadow-1)] [&::-moz-range-track]:h-1 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:bg-[var(--ui-panel-3)] [&::-webkit-slider-runnable-track]:h-1 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-[var(--ui-panel-3)] [&::-webkit-slider-thumb]:mt-[-5px] [&::-webkit-slider-thumb]:h-3.5 [&::-webkit-slider-thumb]:w-3.5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-[1.5px] [&::-webkit-slider-thumb]:border-solid [&::-webkit-slider-thumb]:border-[var(--ui-paper)] [&::-webkit-slider-thumb]:bg-[var(--ui-accent)] [&::-webkit-slider-thumb]:shadow-[var(--ui-shadow-1)]";

const snap = ref<AnimationSnapshot | null>(animationSnapshot());
let stopListen: (() => void) | null = null;

onMounted(() => {
  stopListen = onAnimationChange(() => {
    snap.value = animationSnapshot();
  });
});

onUnmounted(() => {
  stopListen?.();
});

/** CSS color for one saved onion tint. */
function tintCss(rgb: number[] | undefined, fallback: string): string {
  if (!rgb || rgb.length < 3) return fallback;
  return `#${rgb.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

/** Reads a color input back into an RGB triple. */
function rgbFromInput(value: string): [number, number, number] {
  const hex = value.replace("#", "");
  return [
    Number.parseInt(hex.slice(0, 2), 16) || 0,
    Number.parseInt(hex.slice(2, 4), 16) || 0,
    Number.parseInt(hex.slice(4, 6), 16) || 0,
  ];
}

/** Saves playback mode: 0 once, 1 loop, 2 ping-pong. */
function setPlayMode(mode: number): void {
  void runAnimation({ op: "playMode", value: mode });
}

/** Saves frame rate from the slider. */
function setFps(value: number): void {
  void runAnimation({ op: "fps", value });
}

/** Saves separate before/after onion reach while keeping saved tint colors. */
function setOnionSideReach(side: "before" | "after", reach: number): void {
  const current = snap.value;
  if (!current) return;
  void runAnimation({
    op: "onion",
    before: side === "before" ? reach : current.onionBefore,
    after: side === "after" ? reach : current.onionAfter,
    prev: current.onionPrev,
    next: current.onionNext,
  });
}

/** Saves onion opacity and whether the current frame is blended with the ghosts. */
function setOnionLook(opacity: number, blend: boolean): void {
  void runAnimation({ op: "onionLook", opacity, blend });
}

/** Saves one onion tint and keeps the other side and the reach. */
function setOnionColor(side: "prev" | "next", value: string): void {
  const current = snap.value;
  if (!current) return;
  const rgb = rgbFromInput(value);
  void runAnimation({
    op: "onion",
    before: current.onionBefore,
    after: current.onionAfter,
    prev: side === "prev" ? rgb : current.onionPrev,
    next: side === "next" ? rgb : current.onionNext,
  });
}

/** Turns the onion preview on or off. */
function setOnionPreview(on: boolean): void {
  void runAnimation({ op: "onionPreview", value: on });
}
</script>

<template>
  <div v-if="snap?.animation" :class="SETTINGS_ROOT_CLASS" role="dialog" aria-label="动画设置">
    <h2 class="mb-1 mt-0 text-base font-bold">设置</h2>
    <div class="anim-settings-modes flex gap-0.5 rounded-lg bg-[var(--ui-panel-2)] p-0.5" role="radiogroup" aria-label="播放方式">
      <button
        type="button"
        role="radio"
        :class="[SETTINGS_MODE_CLASS, (snap.playMode ?? 1) === 1 ? 'bg-[#2f6fed] text-white' : 'bg-transparent text-inherit']"
        :aria-checked="(snap.playMode ?? 1) === 1"
        @click="setPlayMode(1)"
      >
        循环
      </button>
      <button
        type="button"
        role="radio"
        :class="[SETTINGS_MODE_CLASS, snap.playMode === 2 ? 'bg-[#2f6fed] text-white' : 'bg-transparent text-inherit']"
        :aria-checked="snap.playMode === 2"
        @click="setPlayMode(2)"
      >
        来回
      </button>
      <button
        type="button"
        role="radio"
        :class="[SETTINGS_MODE_CLASS, snap.playMode === 0 ? 'bg-[#2f6fed] text-white' : 'bg-transparent text-inherit']"
        :aria-checked="snap.playMode === 0"
        @click="setPlayMode(0)"
      >
        单次
      </button>
    </div>
    <label :class="SETTINGS_ROW_CLASS">
      <span>帧/秒</span>
      <input type="range" :class="SETTINGS_RANGE_CLASS" min="1" max="60" :value="snap.fps" @input="setFps(Number(($event.target as HTMLInputElement).value))" />
      <input
        type="number"
        inputmode="numeric"
        :class="SETTINGS_NUM_CLASS"
        min="1"
        max="60"
        :value="snap.fps"
        aria-label="帧/秒数值"
        @change="setFps(Math.min(60, Math.max(1, Number(($event.target as HTMLInputElement).value) || 1)))"
      />
    </label>
    <label :class="SETTINGS_ROW_CLASS">
      <span>前洋葱皮层数</span>
      <input
        type="range"
        :class="SETTINGS_RANGE_CLASS"
        min="0"
        max="8"
        :value="snap.onionBefore"
        @input="setOnionSideReach('before', Number(($event.target as HTMLInputElement).value))"
      />
      <input
        type="number"
        inputmode="numeric"
        :class="SETTINGS_NUM_CLASS"
        min="0"
        max="8"
        :value="snap.onionBefore"
        aria-label="前洋葱皮层数数值"
        @change="setOnionSideReach('before', Math.min(8, Math.max(0, Number(($event.target as HTMLInputElement).value) || 0)))"
      />
    </label>
    <label :class="SETTINGS_ROW_CLASS">
      <span>后洋葱皮层数</span>
      <input
        type="range"
        :class="SETTINGS_RANGE_CLASS"
        min="0"
        max="8"
        :value="snap.onionAfter"
        @input="setOnionSideReach('after', Number(($event.target as HTMLInputElement).value))"
      />
      <input
        type="number"
        inputmode="numeric"
        :class="SETTINGS_NUM_CLASS"
        min="0"
        max="8"
        :value="snap.onionAfter"
        aria-label="后洋葱皮层数数值"
        @change="setOnionSideReach('after', Math.min(8, Math.max(0, Number(($event.target as HTMLInputElement).value) || 0)))"
      />
    </label>
    <label :class="SETTINGS_ROW_CLASS">
      <span>洋葱皮不透明度</span>
      <input
        type="range"
        :class="SETTINGS_RANGE_CLASS"
        min="0"
        max="100"
        :value="snap.onionOpacity ?? 70"
        @input="setOnionLook(Number(($event.target as HTMLInputElement).value), snap.onionBlend ?? false)"
      />
      <input
        type="number"
        inputmode="numeric"
        :class="SETTINGS_NUM_CLASS"
        min="0"
        max="100"
        :value="snap.onionOpacity ?? 70"
        aria-label="洋葱皮不透明度数值"
        @change="setOnionLook(Math.min(100, Math.max(0, Number(($event.target as HTMLInputElement).value) || 0)), snap.onionBlend ?? false)"
      />
    </label>
    <label :class="SETTINGS_ROW_CLASS">
      <span>混合主帧</span>
      <UiSwitch
        :model-value="snap.onionBlend ?? false"
        label="混合主帧"
        @update:model-value="(on) => setOnionLook(snap?.onionOpacity ?? 70, on)"
      />
    </label>
    <label :class="SETTINGS_ROW_CLASS">
      <span>洋葱皮</span>
      <UiSwitch
        :model-value="snap.onionOn"
        label="洋葱皮"
        @update:model-value="setOnionPreview"
      />
    </label>
    <label :class="SETTINGS_ROW_CLASS">
      <span>前一帧颜色</span>
      <input type="color" :value="tintCss(snap.onionPrev, '#dc4040')" @input="setOnionColor('prev', ($event.target as HTMLInputElement).value)" />
    </label>
    <label :class="SETTINGS_ROW_CLASS">
      <span>后一帧颜色</span>
      <input type="color" :value="tintCss(snap.onionNext, '#40b460')" @input="setOnionColor('next', ($event.target as HTMLInputElement).value)" />
    </label>
  </div>
</template>
