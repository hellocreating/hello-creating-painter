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
      <input
        type="checkbox"
        :checked="snap.onionBlend ?? false"
        @change="setOnionLook(snap.onionOpacity ?? 70, ($event.target as HTMLInputElement).checked)"
      />
    </label>
    <label class="anim-settings-row">
      <span>洋葱皮</span>
      <input type="checkbox" :checked="snap.onionOn" @change="setOnionPreview(($event.target as HTMLInputElement).checked)" />
    </label>
    <label class="anim-settings-row">
      <span>前一帧颜色</span>
      <input type="color" :value="tintCss(snap.onionPrev, '#dc4040')" @input="setOnionColor('prev', ($event.target as HTMLInputElement).value)" />
    </label>
    <label class="anim-settings-row">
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
