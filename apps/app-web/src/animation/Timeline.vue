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
import { openDialog } from "../ui/dialog";
import { askText } from "../ui/text-dialog";

const snap = ref<AnimationSnapshot | null>(animationSnapshot());
const playing = ref(animationPlaying());
const settingsOpen = ref(false);
const menu = ref(false);
const drag = ref<{ id: string; from: number } | null>(null);
const dropFrame = ref<number | null>(null);
let dragMoved = false;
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

/** Selects the frame and layer, and stops playback. A completed cel drag skips this click. */
function onCell(frame: number, layerId: string): void {
  if (dragMoved) {
    dragMoved = false;
    return;
  }
  void selectAnimationCell(frame, layerId);
}

/** Finds the same-layer cell under the pointer, if the pointer is over one. */
function celUnderPointer(event: PointerEvent, layerId: string): number | null {
  const node = document.elementFromPoint(event.clientX, event.clientY);
  const cell = node instanceof Element ? node.closest<HTMLElement>(".anim-cell") : null;
  if (!cell || cell.dataset.layer !== layerId) return null;
  const frame = Number(cell.dataset.frame);
  return Number.isInteger(frame) ? frame : null;
}

/** Starts dragging a cel that belongs to this layer. */
function onCelDown(event: PointerEvent, layerId: string, frame: number): void {
  const layer = snap.value?.layers.find((row) => row.id === layerId);
  if (!layer?.animated || !layer.cels.includes(frame)) return;
  dragMoved = false;
  dropFrame.value = null;
  drag.value = { id: layerId, from: frame };
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
}

/** Updates the drop preview while a cel is dragged across the same layer. */
function onCelMove(event: PointerEvent, layerId: string): void {
  const moving = drag.value;
  if (!moving || moving.id !== layerId) return;
  const target = celUnderPointer(event, layerId);
  if (target != null && target !== moving.from) dragMoved = true;
  dropFrame.value = target;
}

/** Drops the dragged cel onto the cell under the pointer. */
function onCelUp(event: PointerEvent, layerId: string): void {
  const moving = drag.value;
  const target = moving ? celUnderPointer(event, layerId) : null;
  drag.value = null;
  dropFrame.value = null;
  if (!moving || moving.id !== layerId || target == null || moving.from === target) return;
  dragMoved = true;
  void runAnimation({ op: "moveCel", id: layerId, from: moving.from, to: target }).then(() => {
    void selectAnimationCell(target, layerId);
  });
}

/** Clears a cancelled cel drag without moving the drawing. */
function onCelCancel(): void {
  drag.value = null;
  dropFrame.value = null;
}

/** Sets how many frames the current cel stays visible. */
async function onHold(): Promise<void> {
  const layer = snap.value?.layers.find((row) => row.id === snap.value?.active);
  if (!layer?.animated) return;
  const cel = [...layer.cels].reverse().find((frame) => frame <= (snap.value?.current ?? 0));
  if (cel == null) return;
  const raw = await askText({
    title: "停留帧数",
    label: "帧数",
    value: "2",
    confirmLabel: "应用",
    emptyMessage: "请输入帧数",
    validate: (value) => {
      const framesHold = Number(value);
      if (!Number.isInteger(framesHold) || framesHold < 1) return "请输入大于 0 的整数";
      return null;
    },
  });
  if (raw == null) return;
  void runAnimation({ op: "hold", id: layer.id, frame: cel, frames: Number(raw) });
}

/** Toggles the active layer between static and animated. Static needs a confirm. */
async function onStatic(): Promise<void> {
  const layer = snap.value?.layers.find((row) => row.id === snap.value?.active);
  if (!layer) return;
  if (layer.animated) {
    const choice = await openDialog({
      title: "改为静态层",
      message: "各帧将共用当前这张画，其它帧上原来单独画的内容不再显示。可以取消，之后也可以撤销。",
      buttons: [
        { label: "取消", value: "cancel" },
        { label: "改为静态层", value: "accept", primary: true },
      ],
    }).result;
    if (choice !== "accept") return;
  }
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
    class="anim-timeline"
    aria-label="动画时间轴"
  >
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
          <button type="button" role="menuitem" @click="menu = false; void onHold()">停留</button>
          <button type="button" role="menuitem" @click="menu = false; void onStatic()">{{ activeAnimated ? "静态层" : "动画层" }}</button>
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
        <button
          v-for="frame in frames"
          :key="frame"
          type="button"
          class="anim-cell"
          :class="[
            `is-${cellKind(layer.id, frame)}`,
            { 'is-current': frame === snap?.current, 'is-drop': dropFrame === frame && drag?.id === layer.id },
          ]"
          :data-layer="layer.id"
          :data-frame="frame"
          @click="onCell(frame, layer.id)"
          @pointerdown="onCelDown($event, layer.id, frame)"
          @pointermove="onCelMove($event, layer.id)"
          @pointerup="onCelUp($event, layer.id)"
          @pointercancel="onCelCancel"
        >
          <img v-if="thumbs[`${layer.id}:${frame}`]" :src="thumbs[`${layer.id}:${frame}`]" alt="" />
        </button>
      </div>
    </div>
  </section>
</template>
