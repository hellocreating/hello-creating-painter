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

const HEIGHT_KEY = "hcp-anim-timeline-height";

const snap = ref<AnimationSnapshot | null>(animationSnapshot());
const playing = ref(animationPlaying());
const settingsOpen = ref(false);
const menu = ref(false);
const drag = ref<{ id: string; from: number } | null>(null);
const timelineEl = ref<HTMLElement | null>(null);
const timelineHeight = ref<number | null>(readTimelineHeight());
const thumbs = ref<Record<string, string>>({});
let resizeDrag: { startY: number; startH: number } | null = null;
let fitRaf = 0;
let thumbGen = 0;

const frames = computed(() => Array.from({ length: snap.value?.frameCount ?? 0 }, (_, index) => index));
const rows = computed(() => [...(snap.value?.layers ?? [])].reverse());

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
  stopTimelineResize();
  if (fitRaf) cancelAnimationFrame(fitRaf);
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

/** Last desktop timeline height, or null before the user resizes it. */
function readTimelineHeight(): number | null {
  const raw = Number(window.localStorage.getItem(HEIGHT_KEY));
  return Number.isFinite(raw) && raw >= 72 ? raw : null;
}

/** Keeps the timeline tall enough for its tools and short enough to leave the canvas visible. */
function clampTimelineHeight(next: number): number {
  const column = timelineEl.value?.parentElement;
  const room = column?.clientHeight ?? window.innerHeight;
  const max = Math.max(96, Math.round(room * 0.7));
  return Math.min(max, Math.max(72, Math.round(next)));
}

/** Asks the board to refit the canvas after the timeline changes the stage height. */
function refitStage(): void {
  if (fitRaf) return;
  fitRaf = requestAnimationFrame(() => {
    fitRaf = 0;
    window.dispatchEvent(new Event("resize"));
  });
}

/** Starts a height drag from the top edge of the desktop timeline. */
function onTimelineResizeDown(event: PointerEvent): void {
  if (!timelineEl.value) return;
  resizeDrag = {
    startY: event.clientY,
    startH: timelineEl.value.getBoundingClientRect().height,
  };
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  window.addEventListener("pointermove", onTimelineResizeMove);
  window.addEventListener("pointerup", onTimelineResizeUp);
  window.addEventListener("pointercancel", onTimelineResizeUp);
}

/** Updates the timeline height while the top edge is dragged. */
function onTimelineResizeMove(event: PointerEvent): void {
  if (!resizeDrag) return;
  timelineHeight.value = clampTimelineHeight(resizeDrag.startH + (resizeDrag.startY - event.clientY));
  refitStage();
}

/** Ends the height drag and remembers the chosen height. */
function onTimelineResizeUp(): void {
  if (!resizeDrag) return;
  resizeDrag = null;
  stopTimelineResize();
  if (timelineHeight.value != null) window.localStorage.setItem(HEIGHT_KEY, String(timelineHeight.value));
  refitStage();
}

/** Drops the window listeners used by a timeline height drag. */
function stopTimelineResize(): void {
  window.removeEventListener("pointermove", onTimelineResizeMove);
  window.removeEventListener("pointerup", onTimelineResizeUp);
  window.removeEventListener("pointercancel", onTimelineResizeUp);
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
    ref="timelineEl"
    class="anim-timeline"
    :class="{ 'is-sized': timelineHeight != null }"
    :style="timelineHeight != null ? { height: `${timelineHeight}px` } : undefined"
    aria-label="动画时间轴"
  >
    <button
      type="button"
      class="anim-timeline-resize"
      aria-label="调整时间轴高度"
      @pointerdown="onTimelineResizeDown"
    ></button>
    <div class="anim-timeline-tools">
      <div class="anim-bar-head">
        <div class="anim-timeline-transport">
          <button type="button" class="anim-bar-action" @click="collapseTimeline">折叠</button>
          <button type="button" class="anim-bar-action" @click="toggleAnimationPlayback()">{{ playing ? "暂停" : "播放" }}</button>
          <span class="anim-frame-readout">{{ (snap?.current ?? 0) + 1 }} / {{ snap?.frameCount ?? 0 }}</span>
        </div>
        <div class="anim-bar-head-end">
          <button type="button" class="anim-bar-action" :aria-expanded="menu" aria-haspopup="menu" @click="toggleFrameMenu">帧</button>
          <button type="button" class="anim-bar-action" :aria-expanded="settingsOpen" @click="toggleSettings">设置</button>
          <button type="button" class="anim-bar-action" @click="runAnimation({ op: 'duplicate' })">添加帧</button>
        </div>
      </div>
      <Transition name="anim-frame-pop">
        <div v-if="menu" class="anim-frame-menu" role="menu" aria-label="帧操作">
          <button type="button" role="menuitem" @click="selectAnimationCell(Math.max(0, (snap?.current ?? 0) - 1))">上一帧</button>
          <button type="button" role="menuitem" @click="selectAnimationCell(Math.min((snap?.frameCount ?? 1) - 1, (snap?.current ?? 0) + 1))">下一帧</button>
          <button type="button" role="menuitem" :disabled="(snap?.current ?? 0) <= 0" @click="moveSelectedFrame(-1)">前移</button>
          <button type="button" role="menuitem" :disabled="(snap?.current ?? 0) + 1 >= (snap?.frameCount ?? 0)" @click="moveSelectedFrame(1)">后移</button>
          <button type="button" role="menuitem" @click="menu = false; runAnimation({ op: 'duplicate' })">复制</button>
          <button type="button" role="menuitem" @click="menu = false; runAnimation({ op: 'blank' })">新建</button>
          <button type="button" role="menuitem" :disabled="(snap?.frameCount ?? 0) <= 1" @click="menu = false; runAnimation({ op: 'delete' })">删除</button>
          <button type="button" role="menuitem" @click="menu = false; onHold()">停留</button>
          <button type="button" role="menuitem" @click="menu = false; onStatic()">{{ activeAnimated ? "静态层" : "动画层" }}</button>
        </div>
      </Transition>
      <AnimationSettings v-if="settingsOpen" />
    </div>
    <div class="anim-timeline-grid">
      <div class="anim-ruler">
        <button
          v-for="frame in frames"
          :key="frame"
          type="button"
          class="anim-frame-no"
          :class="{ 'is-current': frame === snap?.current }"
          @click="onFrameNo(frame)"
        >
          {{ frame + 1 }}
        </button>
      </div>
      <div
        v-for="layer in rows"
        :key="layer.id"
        class="anim-layer-row"
        :class="{ 'is-active': layer.id === snap?.active }"
      >
        <template v-if="layer.animated">
          <button
            v-for="frame in frames"
            :key="frame"
            type="button"
            class="anim-cell"
            :class="[`is-${cellKind(layer.id, frame)}`, { 'is-current': frame === snap?.current }]"
            @click="onCell(frame, layer.id)"
            @pointerdown="onCelDown($event, layer.id, frame)"
            @pointerup="onCelUp(frame, layer.id)"
          >
            <img v-if="thumbs[`${layer.id}:${frame}`]" :src="thumbs[`${layer.id}:${frame}`]" alt="" />
          </button>
        </template>
        <span v-else class="anim-static-bar">静态</span>
      </div>
    </div>
  </section>
</template>
