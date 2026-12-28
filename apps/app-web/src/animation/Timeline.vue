<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
/**
 * Desktop animation timeline: layer rows by frame columns.
 * Shown only for dock chrome on an animation document.
 */
import { computed, onMounted, onUnmounted, ref } from "vue";
import AnimationSettings from "./AnimationSettings.vue";
import {
  ANIM_ACTION_BTN_CLASS,
  ANIM_CELL_CLASS,
  ANIM_FRAME_NO_CLASS,
  ANIM_FRAME_POP_ENTER_ACTIVE_CLASS,
  ANIM_FRAME_POP_FROM_CLASS,
  ANIM_FRAME_POP_LEAVE_ACTIVE_CLASS,
  ANIM_MENU_BTN_CLASS,
  ANIM_MENU_CLASS,
  ANIM_TIMELINE_CLASS,
} from "./animation-tw";
import {
  animationPlaying,
  animationSnapshot,
  animationCelThumbUrl,
  onAnimationChange,
  runAnimation,
  selectAnimationCell,
  setAnimationFrameStripVisible,
  toggleAnimationPlayback,
  type AnimationSnapshot,
} from "./animation-state";

const snap = ref<AnimationSnapshot | null>(animationSnapshot());
const playing = ref(animationPlaying());
const settingsOpen = ref(false);
const menu = ref(false);
const drag = ref<{ id: string; from: number } | null>(null);
const thumbs = ref<Record<string, string>>({});
let thumbGen = 0;

const frames = computed(() => Array.from({ length: snap.value?.frameCount ?? 0 }, (_, index) => index));
/** Animated layers only, top layer first. Static layers stay in the right list. */
const rows = computed(() => [...(snap.value?.layers ?? [])].reverse().filter((layer) => layer.animated));

let stopListen: (() => void) | null = null;

onMounted(() => {
  stopListen = onAnimationChange(() => {
    snap.value = animationSnapshot();
    playing.value = animationPlaying();
    if (!playing.value) void reloadThumbs();
  });
  void reloadThumbs();
});

onUnmounted(() => {
  stopListen?.();
});

/** Reloads each animated layer's own drawing for the timeline cells. A newer reload drops an older one. */
async function reloadThumbs(): Promise<void> {
  const gen = ++thumbGen;
  const count = snap.value?.frameCount ?? 0;
  const layers = snap.value?.layers ?? [];
  const next: Record<string, string> = {};
  for (const layer of layers) {
    if (!layer.animated) continue;
    for (let frame = 0; frame < count; frame += 1) {
      next[`${layer.id}:${frame}`] = await animationCelThumbUrl(layer.id, frame);
    }
  }
  if (gen !== thumbGen) return;
  thumbs.value = next;
}

/** Cell kind for one layer on one frame. */
function cellKind(layerId: string, frame: number): "paint" | "blank" | "hold" | "static" {
  const layer = snap.value?.layers.find((row) => row.id === layerId);
  if (!layer?.animated) return "static";
  const at = layer.cels.indexOf(frame);
  if (at >= 0) return layer.painted[at] ? "paint" : "blank";
  const held = layer.cels.some((cel, index) => cel < frame && (layer.holds[index] ?? cel) >= frame);
  return held ? "hold" : "blank";
}

/** Closes the settings sheet and the frame menu. */
function closePanels(): void {
  settingsOpen.value = false;
  menu.value = false;
}

/** Opens or closes settings. Opening it closes the frame menu. */
function toggleSettings(): void {
  settingsOpen.value = !settingsOpen.value;
  if (settingsOpen.value) menu.value = false;
}

/** Opens or closes the frame menu. Opening it closes settings. */
function toggleFrameMenu(): void {
  menu.value = !menu.value;
  if (menu.value) settingsOpen.value = false;
}

/** A second click on the current frame number opens the frame menu. */
function onFrameNo(frame: number): void {
  if (snap.value?.current === frame) {
    toggleFrameMenu();
    return;
  }
  menu.value = false;
  void selectAnimationCell(frame);
}

/** Moves the selected frame one slot earlier or later and leaves the menu open. */
function moveSelectedFrame(delta: number): void {
  void runAnimation({ op: "move", delta });
}

/** Hides the whole desktop timeline. The shelf 动画 button brings it back. */
function collapseTimeline(): void {
  closePanels();
  setAnimationFrameStripVisible(false);
}

/** Selects the frame and layer, and stops playback. */
function onCell(frame: number, layerId: string): void {
  void selectAnimationCell(frame, layerId);
}

/** Starts dragging a cel that belongs to this layer. */
function onCelDown(event: PointerEvent, layerId: string, frame: number): void {
  const layer = snap.value?.layers.find((row) => row.id === layerId);
  if (!layer?.animated || !layer.cels.includes(frame)) return;
  drag.value = { id: layerId, from: frame };
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
}

/** Drops the dragged cel onto another frame of the same layer. */
function onCelUp(frame: number, layerId: string): void {
  const moving = drag.value;
  drag.value = null;
  if (!moving || moving.id !== layerId || moving.from === frame) return;
  void runAnimation({ op: "moveCel", id: layerId, from: moving.from, to: frame });
}

/** Sets how many frames the current cel stays visible. */
function onHold(): void {
  const layer = snap.value?.layers.find((row) => row.id === snap.value?.active);
  if (!layer?.animated) return;
  const cel = [...layer.cels].reverse().find((frame) => frame <= (snap.value?.current ?? 0));
  if (cel == null) return;
  const raw = window.prompt("停留帧数", "2");
  const framesHold = Number(raw);
  if (!Number.isFinite(framesHold) || framesHold < 1) return;
  void runAnimation({ op: "hold", id: layer.id, frame: cel, frames: Math.round(framesHold) });
}

/** Toggles the active layer between static and animated. */
function onStatic(): void {
  const layer = snap.value?.layers.find((row) => row.id === snap.value?.active);
  if (!layer) return;
  void runAnimation({ op: "animated", id: layer.id, value: !layer.animated });
}

const activeAnimated = computed(() => {
  const layer = snap.value?.layers.find((row) => row.id === snap.value?.active);
  return layer?.animated ?? true;
});
</script>

<template>
  <section
    v-if="snap?.animation"
    :class="ANIM_TIMELINE_CLASS"
    aria-label="动画时间轴"
  >
    <div class="anim-timeline-tools relative flex flex-col items-stretch">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <button type="button" :class="ANIM_ACTION_BTN_CLASS" @click="collapseTimeline">折叠</button>
          <button type="button" :class="ANIM_ACTION_BTN_CLASS" @click="toggleAnimationPlayback()">{{ playing ? "暂停" : "播放" }}</button>
          <span class="anim-frame-readout">{{ (snap?.current ?? 0) + 1 }} / {{ snap?.frameCount ?? 0 }}</span>
        </div>
        <div class="flex gap-2">
          <button type="button" :class="ANIM_ACTION_BTN_CLASS" :aria-expanded="menu" aria-haspopup="menu" @click="toggleFrameMenu">帧</button>
          <button type="button" :class="ANIM_ACTION_BTN_CLASS" :aria-expanded="settingsOpen" @click="toggleSettings">设置</button>
          <button type="button" :class="ANIM_ACTION_BTN_CLASS" @click="runAnimation({ op: 'duplicate' })">添加帧</button>
        </div>
      </div>
      <Transition
        name="anim-frame-pop"
        :enter-active-class="ANIM_FRAME_POP_ENTER_ACTIVE_CLASS"
        :leave-active-class="ANIM_FRAME_POP_LEAVE_ACTIVE_CLASS"
        :enter-from-class="ANIM_FRAME_POP_FROM_CLASS"
        :leave-to-class="ANIM_FRAME_POP_FROM_CLASS"
      >
        <div v-if="menu" :class="[ANIM_MENU_CLASS, 'max-w-[calc(100%-12px)] flex-wrap justify-center whitespace-normal']" role="menu" aria-label="帧操作">
          <button type="button" role="menuitem" :class="ANIM_MENU_BTN_CLASS" @click="selectAnimationCell(Math.max(0, (snap?.current ?? 0) - 1))">上一帧</button>
          <button type="button" role="menuitem" :class="ANIM_MENU_BTN_CLASS" @click="selectAnimationCell(Math.min((snap?.frameCount ?? 1) - 1, (snap?.current ?? 0) + 1))">下一帧</button>
          <button type="button" role="menuitem" :class="ANIM_MENU_BTN_CLASS" :disabled="(snap?.current ?? 0) <= 0" @click="moveSelectedFrame(-1)">前移</button>
          <button type="button" role="menuitem" :class="ANIM_MENU_BTN_CLASS" :disabled="(snap?.current ?? 0) + 1 >= (snap?.frameCount ?? 0)" @click="moveSelectedFrame(1)">后移</button>
          <button type="button" role="menuitem" :class="ANIM_MENU_BTN_CLASS" @click="menu = false; runAnimation({ op: 'duplicate' })">复制</button>
          <button type="button" role="menuitem" :class="ANIM_MENU_BTN_CLASS" @click="menu = false; runAnimation({ op: 'blank' })">新建</button>
          <button type="button" role="menuitem" :class="ANIM_MENU_BTN_CLASS" :disabled="(snap?.frameCount ?? 0) <= 1" @click="menu = false; runAnimation({ op: 'delete' })">删除</button>
          <button type="button" role="menuitem" :class="ANIM_MENU_BTN_CLASS" @click="menu = false; onHold()">停留</button>
          <button type="button" role="menuitem" :class="ANIM_MENU_BTN_CLASS" @click="menu = false; onStatic()">{{ activeAnimated ? "静态层" : "动画层" }}</button>
        </div>
      </Transition>
      <AnimationSettings v-if="settingsOpen" />
    </div>
    <div class="flex min-h-0 flex-1 flex-col gap-0.5 overflow-auto">
      <div class="flex items-center gap-0.5">
        <button
          v-for="frame in frames"
          :key="frame"
          type="button"
          :class="[ANIM_FRAME_NO_CLASS, frame === snap?.current ? 'outline outline-1 outline-[var(--ui-accent)]' : '']"
          @click="onFrameNo(frame)"
        >
          {{ frame + 1 }}
        </button>
      </div>
      <div
        v-for="layer in rows"
        :key="layer.id"
        class="flex items-center gap-0.5"
        :class="layer.id === snap?.active ? 'outline outline-1 outline-offset-1 outline-[var(--ui-accent)]' : ''"
      >
        <button
          v-for="frame in frames"
          :key="frame"
          type="button"
          :class="[
            ANIM_CELL_CLASS,
            cellKind(layer.id, frame) === 'paint' ? 'bg-[#d8d2c4]' : '',
            cellKind(layer.id, frame) === 'hold' ? 'shadow-[inset_0_-2px_0_#c4b48a]' : '',
            frame === snap?.current ? 'outline outline-1 outline-[var(--ui-accent)]' : '',
          ]"
          @click="onCell(frame, layer.id)"
          @pointerdown="onCelDown($event, layer.id, frame)"
          @pointerup="onCelUp(frame, layer.id)"
        >
          <img
            v-if="thumbs[`${layer.id}:${frame}`]"
            :src="thumbs[`${layer.id}:${frame}`]"
            alt=""
            class="pointer-events-none block h-full w-full object-contain"
          />
        </button>
      </div>
    </div>
  </section>
</template>
