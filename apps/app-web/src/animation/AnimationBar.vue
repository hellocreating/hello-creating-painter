<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
/**
 * Mobile animation bar: composited thumbnails, playback, and a frame menu.
 * Shown only for float chrome on an animation document.
 */
import { nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import {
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
const collapsed = ref(false);
const menu = ref(false);
const onionOpen = ref(false);
const thumbs = ref<string[]>([]);
const strip = ref<HTMLElement | null>(null);
let pressTimer = 0;
let stopListen: (() => void) | null = null;

onMounted(() => {
  stopListen = onAnimationChange(() => {
    snap.value = animationSnapshot();
    playing.value = animationPlaying();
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
  <section v-if="snap?.animation" class="anim-bar" :class="{ 'is-collapsed': collapsed }" aria-label="动画条">
    <button type="button" class="anim-bar-fold" @click="collapsed = !collapsed">{{ collapsed ? "动画" : "收起" }}</button>
    <template v-if="!collapsed">
      <button type="button" @click="toggleAnimationPlayback()">{{ playing ? "暂停" : "播放" }}</button>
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
      <button type="button" @click="runAnimation({ op: 'duplicate' })">加帧</button>
      <button type="button" @click="runAnimation({ op: 'blank' })">空白</button>
      <button type="button" :aria-pressed="snap?.onionOn" @click="runAnimation({ op: 'onionPreview', value: !(snap?.onionOn ?? false) })">洋葱皮</button>
      <button type="button" @click="onionOpen = !onionOpen">范围</button>
      <div v-if="onionOpen" class="anim-onion-pop">
        <label>前 <input type="number" min="0" max="8" :value="snap?.onionBefore ?? 1" @change="runAnimation({ op: 'onion', before: Number(($event.target as HTMLInputElement).value), after: snap?.onionAfter ?? 1, prev: snap?.onionPrev, next: snap?.onionNext })" /></label>
        <label>后 <input type="number" min="0" max="8" :value="snap?.onionAfter ?? 1" @change="runAnimation({ op: 'onion', before: snap?.onionBefore ?? 1, after: Number(($event.target as HTMLInputElement).value), prev: snap?.onionPrev, next: snap?.onionNext })" /></label>
      </div>
      <div v-if="menu" class="anim-frame-menu">
        <button type="button" @click="menu = false; runAnimation({ op: 'duplicate' })">复制</button>
        <button type="button" @click="menu = false; runAnimation({ op: 'delete' })">删除</button>
        <button type="button" @click="setHold">停留</button>
      </div>
    </template>
  </section>
</template>
