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
  <div v-if="snap?.animation" class="anim-settings" role="dialog" aria-label="动画设置">
    <h2>设置</h2>
    <div class="anim-settings-modes" role="radiogroup" aria-label="播放方式">
      <button type="button" role="radio" class="anim-settings-mode" :aria-checked="(snap.playMode ?? 1) === 1" :class="{ 'is-on': (snap.playMode ?? 1) === 1 }" @click="setPlayMode(1)">
        循环
      </button>
      <button type="button" role="radio" class="anim-settings-mode" :aria-checked="snap.playMode === 2" :class="{ 'is-on': snap.playMode === 2 }" @click="setPlayMode(2)">
        来回
      </button>
      <button type="button" role="radio" class="anim-settings-mode" :aria-checked="snap.playMode === 0" :class="{ 'is-on': snap.playMode === 0 }" @click="setPlayMode(0)">
        单次
      </button>
    </div>
    <label class="anim-settings-row">
      <span>帧/秒</span>
      <input type="range" class="anim-range" min="1" max="60" :value="snap.fps" @input="setFps(Number(($event.target as HTMLInputElement).value))" />
      <input
        type="number"
        inputmode="numeric"
        class="anim-settings-val anim-settings-num"
        min="1"
        max="60"
        :value="snap.fps"
        aria-label="帧/秒数值"
        @change="setFps(Math.min(60, Math.max(1, Number(($event.target as HTMLInputElement).value) || 1)))"
      />
    </label>
    <label class="anim-settings-row">
      <span>前洋葱皮层数</span>
      <input
        type="range"
        class="anim-range"
        min="0"
        max="8"
        :value="snap.onionBefore"
        @input="setOnionSideReach('before', Number(($event.target as HTMLInputElement).value))"
      />
      <input
        type="number"
        inputmode="numeric"
        class="anim-settings-val anim-settings-num"
        min="0"
        max="8"
        :value="snap.onionBefore"
        aria-label="前洋葱皮层数数值"
        @change="setOnionSideReach('before', Math.min(8, Math.max(0, Number(($event.target as HTMLInputElement).value) || 0)))"
      />
    </label>
    <label class="anim-settings-row">
      <span>后洋葱皮层数</span>
      <input
        type="range"
        class="anim-range"
        min="0"
        max="8"
        :value="snap.onionAfter"
        @input="setOnionSideReach('after', Number(($event.target as HTMLInputElement).value))"
      />
      <input
        type="number"
        inputmode="numeric"
        class="anim-settings-val anim-settings-num"
        min="0"
        max="8"
        :value="snap.onionAfter"
        aria-label="后洋葱皮层数数值"
        @change="setOnionSideReach('after', Math.min(8, Math.max(0, Number(($event.target as HTMLInputElement).value) || 0)))"
      />
    </label>
    <label class="anim-settings-row">
      <span>洋葱皮不透明度</span>
      <input
        type="range"
        class="anim-range"
        min="0"
        max="100"
        :value="snap.onionOpacity ?? 70"
        @input="setOnionLook(Number(($event.target as HTMLInputElement).value), snap.onionBlend ?? false)"
      />
      <input
        type="number"
        inputmode="numeric"
        class="anim-settings-val anim-settings-num"
        min="0"
        max="100"
        :value="snap.onionOpacity ?? 70"
        aria-label="洋葱皮不透明度数值"
        @change="setOnionLook(Math.min(100, Math.max(0, Number(($event.target as HTMLInputElement).value) || 0)), snap.onionBlend ?? false)"
      />
    </label>
    <label class="anim-settings-row">
      <span>混合主帧</span>
      <UiSwitch
        :model-value="snap.onionBlend ?? false"
        label="混合主帧"
        @update:model-value="(on) => setOnionLook(snap?.onionOpacity ?? 70, on)"
      />
    </label>
    <label class="anim-settings-row">
      <span>洋葱皮</span>
      <UiSwitch
        :model-value="snap.onionOn"
        label="洋葱皮"
        @update:model-value="setOnionPreview"
      />
    </label>
    <label class="anim-settings-row">
      <span>前一帧颜色</span>
      <input type="color" :value="tintCss(snap.onionPrev, '#dc4040')" @input="setOnionColor('prev', ($event.target as HTMLInputElement).value)" />
    </label>
    <label class="anim-settings-row">
      <span>后一帧颜色</span>
      <input type="color" :value="tintCss(snap.onionNext, '#40b460')" @input="setOnionColor('next', ($event.target as HTMLInputElement).value)" />
    </label>
  </div>
</template>
