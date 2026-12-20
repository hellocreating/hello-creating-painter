<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
/**
 * Mobile animation bar: play on the left, settings and add-frame on the right,
 * frame thumbnails in the middle. Settings open as a sheet above the bar.
 */
import { nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import AnimationSettings from "./AnimationSettings.vue";
import {
  animationFrameStripVisible,
  animationPlaying,
  animationSnapshot,
  animationThumbUrl,
  onAnimationChange,
  runAnimation,
  selectAnimationCell,
  toggleAnimationPlayback,
  type AnimationSnapshot,
} from "./animation-state";

const snap = ref<AnimationSnapshot | null>(animationSnapshot());
const playing = ref(animationPlaying());
const stripVisible = ref(animationFrameStripVisible());
const settingsOpen = ref(false);
const menu = ref(false);
const thumbs = ref<string[]>([]);
const strip = ref<HTMLElement | null>(null);
let pressTimer = 0;
let stopListen: (() => void) | null = null;

onMounted(() => {
  stopListen = onAnimationChange(() => {
    snap.value = animationSnapshot();
    playing.value = animationPlaying();
    stripVisible.value = animationFrameStripVisible();
  });
  void reloadThumbs();
});

onUnmounted(() => {
  stopListen?.();
  window.clearTimeout(pressTimer);
});

watch(
  () => [snap.value?.frameCount, snap.value?.current, snap.value?.layers],
  () => {
    void reloadThumbs();
  },
);

/** Closes the settings sheet and the frame menu when the frame strip is hidden. */
watch(stripVisible, (visible) => {
  if (!visible) {
    settingsOpen.value = false;
    menu.value = false;
  }
});

/** Rebuilds frame thumbnails and scrolls the current frame into view. */
async function reloadThumbs(): Promise<void> {
  const count = snap.value?.frameCount ?? 0;
  const next: string[] = [];
  for (let frame = 0; frame < count; frame += 1) next.push(await animationThumbUrl(frame));
  thumbs.value = next;
  await nextTick();
  const current = strip.value?.querySelector<HTMLElement>(".is-current");
  current?.scrollIntoView({ inline: "center", block: "nearest" });
}

/** First tap selects the frame. A second tap on the current frame opens the menu. */
function onThumb(frame: number): void {
  if (snap.value?.current === frame) {
    menu.value = !menu.value;
    return;
  }
  menu.value = false;
  void selectAnimationCell(frame);
}

/** Long press opens the frame menu. */
function onPressStart(frame: number): void {
  window.clearTimeout(pressTimer);
  pressTimer = window.setTimeout(() => {
    void selectAnimationCell(frame).then(() => {
      menu.value = true;
    });
  }, 450);
}

/** Cancels a pending long-press menu. */
function onPressEnd(): void {
  window.clearTimeout(pressTimer);
}

/** Hold length for the active animated layer on the current frame. */
function setHold(): void {
  const layer = snap.value?.layers.find((row) => row.id === snap.value?.active && row.animated)
    ?? snap.value?.layers.find((row) => row.animated);
  if (!layer || !snap.value) return;
  const cel = [...layer.cels].reverse().find((frame) => frame <= snap.value!.current);
  if (cel == null) return;
  const raw = window.prompt("停留帧数", "2");
  const frames = Number(raw);
  if (!Number.isFinite(frames) || frames < 1) return;
  menu.value = false;
  void runAnimation({ op: "hold", id: layer.id, frame: cel, frames: Math.round(frames) });
}
</script>

<template>
  <Transition name="anim-bar-pop">
  <section v-if="snap?.animation && stripVisible" class="anim-bar" aria-label="动画条">
    <div class="anim-bar-head">
      <button type="button" class="anim-bar-action" @click="toggleAnimationPlayback()">{{ playing ? "暂停" : "播放" }}</button>
      <div class="anim-bar-head-end">
        <button type="button" class="anim-bar-action" :aria-expanded="settingsOpen" @click="settingsOpen = !settingsOpen">设置</button>
        <button type="button" class="anim-bar-action" @click="runAnimation({ op: 'duplicate' })">添加帧</button>
      </div>
    </div>
    <div ref="strip" class="anim-bar-strip">
      <button
        v-for="(thumb, frame) in thumbs"
        :key="frame"
        type="button"
        class="anim-thumb"
        :class="{ 'is-current': frame === snap?.current }"
        @click="onThumb(frame)"
        @pointerdown="onPressStart(frame)"
        @pointerup="onPressEnd"
        @pointercancel="onPressEnd"
      >
        <img v-if="thumb" :src="thumb" alt="" />
        <span v-else>{{ frame + 1 }}</span>
      </button>
    </div>
    <div v-if="menu" class="anim-frame-menu" role="menu" aria-label="帧操作">
      <button type="button" role="menuitem" @click="menu = false; runAnimation({ op: 'duplicate' })">复制</button>
      <button type="button" role="menuitem" @click="menu = false; runAnimation({ op: 'blank' })">空白</button>
      <button type="button" role="menuitem" @click="menu = false; runAnimation({ op: 'delete' })">删除</button>
      <button type="button" role="menuitem" @click="setHold">停留</button>
    </div>
    <AnimationSettings v-if="settingsOpen" />
  </section>
  </Transition>
</template>
