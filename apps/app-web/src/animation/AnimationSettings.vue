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
import {
  animationSnapshot,
  clearReferenceAudio,
  importReferenceAudioFile,
  onAnimationChange,
  runAnimation,
  updateReferenceAudio,
  type AnimationSnapshot,
} from "./animation-state";
import { formatAudioDuration } from "./audio-clock";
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
const audioInput = ref<HTMLInputElement | null>(null);
const audioBusy = ref(false);
const audioNotice = ref("");
const audioError = ref("");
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

/** Opens the hidden audio file picker. */
function pickAudioFile(): void {
  audioError.value = "";
  audioNotice.value = "";
  audioInput.value?.click();
}

/** Handles local MP3/WAV/OGG selection and decodes it into the reference track. */
async function onAudioFileChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  audioBusy.value = true;
  audioError.value = "";
  audioNotice.value = "";
  try {
    const result = await importReferenceAudioFile(file);
    if (!result.ok) {
      audioError.value = result.error ?? "音频导入失败";
    } else if (result.warning) {
      audioNotice.value = result.warning;
    }
  } finally {
    audioBusy.value = false;
  }
}

/** Adjusts the reference audio offset by `delta` ms. */
function nudgeAudioOffset(delta: number): void {
  const current = snap.value?.audio?.offsetMs ?? 0;
  void updateReferenceAudio({ offsetMs: current + delta });
}

/** Sets the reference audio offset directly from numeric input. */
function setAudioOffset(raw: string): void {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return;
  void updateReferenceAudio({ offsetMs: Math.round(parsed) });
}

/** Sets reference audio gain from a 0–100 slider. */
function setAudioVolume(percent: number): void {
  void updateReferenceAudio({ volume: Math.max(0, Math.min(1, percent / 100)) });
}

/** Toggles reference audio mute state. */
function setAudioMuted(muted: boolean): void {
  void updateReferenceAudio({ muted });
}

/** Removes the attached reference audio track. */
async function removeAudio(): Promise<void> {
  audioError.value = "";
  audioNotice.value = "";
  await clearReferenceAudio();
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
    <div class="anim-audio-section">
      <div class="anim-audio-head">
        <span>参考音频</span>
        <input
          ref="audioInput"
          type="file"
          accept="audio/*,.mp3,.wav,.ogg,.m4a"
          class="anim-audio-file-input"
          @change="onAudioFileChange"
        />
        <div class="anim-audio-actions">
          <button type="button" class="anim-audio-btn" :disabled="audioBusy" @click="pickAudioFile">
            {{ audioBusy ? "解码中…" : snap.audio ? "替换" : "导入音频" }}
          </button>
          <button v-if="snap.audio" type="button" class="anim-audio-btn" @click="removeAudio">移除</button>
        </div>
      </div>
      <p v-if="audioError" class="anim-audio-msg is-error">{{ audioError }}</p>
      <p v-if="audioNotice" class="anim-audio-msg is-warn">{{ audioNotice }}</p>
      <template v-if="snap.audio">
        <div class="anim-audio-meta">
          <span class="anim-audio-name" :title="snap.audio.fileName">{{ snap.audio.fileName }}</span>
          <span class="anim-audio-dur">{{ formatAudioDuration(snap.audio.durationMs) }}</span>
        </div>
        <label class="anim-settings-row">
          <span>静音</span>
          <input type="checkbox" :checked="snap.audio.muted" @change="setAudioMuted(($event.target as HTMLInputElement).checked)" />
        </label>
        <label class="anim-settings-row">
          <span>音量</span>
          <input
            type="range"
            class="anim-range"
            min="0"
            max="100"
            :value="Math.round((snap.audio.volume ?? 1) * 100)"
            @input="setAudioVolume(Number(($event.target as HTMLInputElement).value))"
          />
          <span class="anim-settings-val">{{ Math.round((snap.audio.volume ?? 1) * 100) }}%</span>
        </label>
        <div class="anim-settings-row anim-audio-offset-row">
          <span title="音频 0ms 对齐到动画的毫秒偏移，负值跳过音频前奏">偏移 (ms)</span>
          <div class="anim-audio-offset-controls">
            <button type="button" class="anim-audio-nudge" @click="nudgeAudioOffset(-100)">-100</button>
            <input
              type="number"
              inputmode="numeric"
              class="anim-settings-val anim-settings-num anim-audio-offset-num"
              step="50"
              :value="snap.audio.offsetMs"
              aria-label="音频偏移毫秒"
              @change="setAudioOffset(($event.target as HTMLInputElement).value)"
            />
            <button type="button" class="anim-audio-nudge" @click="nudgeAudioOffset(100)">+100</button>
          </div>
        </div>
      </template>
    </div>
  </div>
</template>
