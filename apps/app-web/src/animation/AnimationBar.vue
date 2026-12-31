<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
/**
 * Mobile animation bar: play on the left, settings and add-frame on the right,
 * frame thumbnails in the middle. Settings open as a sheet above the bar.
 */
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import AnimationSettings from "./AnimationSettings.vue";
import { iconHtml } from "../icons";
import { BOARD_MENU_DIVIDER_CLASS } from "../ui/popover-surface-tw";
import { MENU_ITEM_ICON_CLASS } from "../ui/button-tw";
import {
  ANIM_ACTION_BTN_CLASS,
  ANIM_BAR_CLASS,
  ANIM_BAR_POP_ENTER_ACTIVE_CLASS,
  ANIM_BAR_POP_FROM_CLASS,
  ANIM_BAR_POP_LEAVE_ACTIVE_CLASS,
  ANIM_FRAME_POP_ENTER_ACTIVE_CLASS,
  ANIM_FRAME_POP_FROM_CLASS,
  ANIM_FRAME_POP_LEAVE_ACTIVE_CLASS,
  ANIM_HOLD_CHIP_CLASS,
  ANIM_MENU_BTN_CLASS,
  ANIM_MENU_CLASS,
  ANIM_MENU_DANGER_BTN_CLASS,
  ANIM_PRIMARY_BTN_CLASS,
} from "./animation-tw";
import {
  animationFrameStripVisible,
  animationPlaying,
  animationSnapshot,
  animationThumbUrl,
  animationWaveformPeaks,
  animationWaveformVersion,
  linkAnimationCel,
  onAnimationChange,
  previewAudioScrub,
  runAnimation,
  selectAnimationCell,
  tapBeatMarker,
  toggleAnimationPlayback,
  toggleTagLoop,
  unlinkAnimationCel,
  type AnimationSnapshot,
} from "./animation-state";
import { audioMsForFrame, WAVEFORM_BUCKET_MS } from "./audio-clock";

const snap = ref<AnimationSnapshot | null>(animationSnapshot());
const playing = ref(animationPlaying());
const stripVisible = ref(animationFrameStripVisible());
const settingsOpen = ref(false);
const menu = ref(false);
const thumbs = ref<string[]>([]);
const strip = ref<HTMLElement | null>(null);
const scrubRail = ref<HTMLElement | null>(null);
const scrubWave = ref<HTMLCanvasElement | null>(null);
const waveformVer = ref(animationWaveformVersion());
const edgeLeft = ref(0);
const edgeRight = ref(0);
const EDGE_FADE_PX = 64;

/** Maps remaining scroll distance on each side directly to shadow opacity (0..1). */
function syncStripEdges(): void {
  const el = strip.value;
  if (!el) {
    edgeLeft.value = 0;
    edgeRight.value = 0;
    return;
  }
  const remainRight = Math.max(0, el.scrollWidth - el.clientWidth - el.scrollLeft);
  edgeLeft.value = Math.min(1, Math.max(0, el.scrollLeft / EDGE_FADE_PX));
  edgeRight.value = Math.min(1, Math.max(0, remainRight / EDGE_FADE_PX));
}
const draggingFrame = ref<number | null>(null);
const dropFrame = ref<{ index: number; after: boolean } | null>(null);
let pressTimer = 0;
let dragArmed = false;
let dragStartX = 0;
let dragStartFrame = -1;
let stopListen: (() => void) | null = null;

/** Current layer row in the snapshot for hold-duration display and editing. */
const activeAnimLayer = computed(() => {
  const s = snap.value;
  if (!s?.animation) return null;
  return s.layers.find((layer) => layer.id === s.active && layer.animated) ?? null;
});

/** Current cel hold count (minimum 1 frame). */
const currentHold = computed(() => {
  const layer = activeAnimLayer.value;
  const s = snap.value;
  if (!layer || !s) return 1;
  const cel = layer.cels[s.current] ?? s.current;
  const idx = layer.cels.indexOf(cel);
  const raw = idx >= 0 ? layer.holds[idx] : 1;
  return Math.max(1, raw || 1);
});

/** Normalized playhead progress in 0..100% for the top scrub rail. */
const scrubPercent = computed(() => {
  const count = snap.value?.frameCount ?? 1;
  if (count <= 1) return 0;
  return ((snap.value?.current ?? 0) / (count - 1)) * 100;
});

onMounted(() => {
  stopListen = onAnimationChange(() => {
    snap.value = animationSnapshot();
    playing.value = animationPlaying();
    stripVisible.value = animationFrameStripVisible();
    waveformVer.value = animationWaveformVersion();
    void nextTick(drawScrubWave);
  });
  void reloadThumbs();
  void nextTick(drawScrubWave);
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

watch(
  () => [waveformVer.value, snap.value?.frameCount, snap.value?.fps, snap.value?.audio?.offsetMs, snap.value?.audio?.muted, stripVisible.value],
  () => {
    void nextTick(drawScrubWave);
  },
);

/** Renders a subtle waveform silhouette behind the mobile scrub rail without adding row height. */
function drawScrubWave(): void {
  const canvas = scrubWave.value;
  const s = snap.value;
  const audio = s?.audio;
  if (!canvas || !s?.animation || !audio) return;
  const rect = canvas.getBoundingClientRect();
  const width = Math.round(rect.width);
  const height = Math.round(rect.height);
  if (width <= 0 || height <= 0) return;
  const dpr = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const peaks = animationWaveformPeaks();
  if (!peaks || peaks.length === 0) return;
  const fps = Math.max(1, s.fps);
  const style = getComputedStyle(canvas);
  ctx.fillStyle = style.getPropertyValue("--ui-accent").trim() || "#4b8bf5";
  ctx.globalAlpha = audio.muted ? 0.14 : 0.28;
  const midY = height / 2;
  for (let x = 0; x < width; x += 2) {
    const framePos = (x / Math.max(1, width)) * s.frameCount;
    const audioMs = audioMsForFrame(framePos, audio.offsetMs, fps);
    const bucket = Math.floor(audioMs / WAVEFORM_BUCKET_MS);
    if (bucket < 0 || bucket >= peaks.length) continue;
    const barH = Math.max(2, (peaks[bucket] ?? 0) * (height - 2));
    ctx.fillRect(x, midY - barH / 2, 1.5, barH);
  }
  ctx.globalAlpha = 1;
}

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
  syncStripEdges();
}

/** Opens or closes settings. Opening it closes the frame menu. */
function toggleSettings(): void {
  settingsOpen.value = !settingsOpen.value;
  if (settingsOpen.value) menu.value = false;
}

/** Opens the frame menu and closes settings, so only the latest panel stays. */
function openFrameMenu(): void {
  settingsOpen.value = false;
  menu.value = true;
}

/** First tap selects the frame. A second tap on the current frame opens the menu. */
function onThumb(frame: number): void {
  if (draggingFrame.value !== null) return;
  if (snap.value?.current === frame) {
    if (menu.value) menu.value = false;
    else openFrameMenu();
    return;
  }
  menu.value = false;
  void selectAnimationCell(frame);
}

/** Long press arms frame menu OR drag-to-reorder if the finger moves > 10px. */
function onPressStart(frame: number, event: PointerEvent): void {
  window.clearTimeout(pressTimer);
  dragArmed = false;
  dragStartX = event.clientX;
  dragStartFrame = frame;
  pressTimer = window.setTimeout(() => {
    dragArmed = true;
    void selectAnimationCell(frame);
  }, 450);
}

/** Updates drag drop indicator once a long-pressed thumbnail starts moving. */
function onPressMove(event: PointerEvent): void {
  if (!dragArmed) return;
  const dx = Math.abs(event.clientX - dragStartX);
  if (draggingFrame.value === null && dx > 10) {
    draggingFrame.value = dragStartFrame;
    menu.value = false;
    settingsOpen.value = false;
  }
  if (draggingFrame.value === null || !strip.value) return;
  event.preventDefault();
  const els = strip.value.querySelectorAll<HTMLElement>(".anim-thumb");
  for (let i = 0; i < els.length; i += 1) {
    const rect = els[i]!.getBoundingClientRect();
    if (event.clientX >= rect.left && event.clientX <= rect.right) {
      dropFrame.value = { index: i, after: event.clientX > rect.left + rect.width / 2 };
      return;
    }
  }
}

/** Completes either a drag reorder or opens the frame menu on stationary long press. */
function onPressEnd(): void {
  window.clearTimeout(pressTimer);
  if (draggingFrame.value !== null && dropFrame.value) {
    const from = draggingFrame.value;
    const rawTarget = dropFrame.value.after ? dropFrame.value.index + 1 : dropFrame.value.index;
    const delta = rawTarget > from ? rawTarget - from - 1 : rawTarget - from;
    if (delta !== 0) void runAnimation({ op: "move", delta });
  } else if (dragArmed && dragStartFrame >= 0) {
    openFrameMenu();
  }
  dragArmed = false;
  draggingFrame.value = null;
  dropFrame.value = null;
  dragStartFrame = -1;
}

let scrubBusy = false;
let scrubQueuedFrame: number | null = null;

/** Serializes scrub frame changes so rapid dragging never floods the WASM worker. */
function requestScrubFrame(target: number): void {
  if (scrubBusy) {
    scrubQueuedFrame = target;
    return;
  }
  if (target === snap.value?.current) return;
  scrubBusy = true;
  previewAudioScrub(target);
  void selectAnimationCell(target).finally(() => {
    scrubBusy = false;
    const next = scrubQueuedFrame;
    scrubQueuedFrame = null;
    if (next !== null && next !== snap.value?.current) {
      requestScrubFrame(next);
    }
  });
}

/** Maps a pointer clientX along the top scrub rail to a frame index. */
function scrubToClientX(clientX: number): void {
  const rail = scrubRail.value;
  const count = snap.value?.frameCount ?? 0;
  if (!rail || count <= 1) return;
  const rect = rail.getBoundingClientRect();
  if (!rect.width) return;
  const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  const target = Math.round(ratio * (count - 1));
  requestScrubFrame(target);
}

/** Handles touch/mouse scrubbing along the thin progress rail above the strip. */
function onScrubDown(event: PointerEvent): void {
  const rail = scrubRail.value;
  if (!rail) return;
  event.preventDefault();
  event.stopPropagation();
  try {
    rail.setPointerCapture(event.pointerId);
  } catch {
    // Move events still arrive without capture fallback.
  }
  scrubToClientX(event.clientX);
  const onMove = (move: PointerEvent): void => scrubToClientX(move.clientX);
  const onUp = (): void => {
    rail.removeEventListener("pointermove", onMove);
    rail.removeEventListener("pointerup", onUp);
    rail.removeEventListener("pointercancel", onUp);
  };
  rail.addEventListener("pointermove", onMove);
  rail.addEventListener("pointerup", onUp);
  rail.addEventListener("pointercancel", onUp);
}

/** Maps vertical mouse wheel scrolling to horizontal scrolling on the strip. */
function onStripWheel(event: WheelEvent): void {
  const el = strip.value;
  if (!el || el.scrollWidth <= el.clientWidth) return;
  if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
    event.preventDefault();
    el.scrollLeft += event.deltaY;
  }
}

/** Steps the active layer's current cel hold duration by delta frames. */
function adjustHold(delta: number): void {
  const layer = activeAnimLayer.value;
  const s = snap.value;
  if (!layer || !s) return;
  const cel = layer.cels[s.current] ?? s.current;
  const next = Math.max(1, currentHold.value + delta);
  void runAnimation({ op: "hold", id: layer.id, frame: cel, frames: next });
}

/** Sets an exact hold duration (e.g. 2 for 一拍二, 3 for 一拍三) on the current cel. */
function setQuickHold(framesHold: number): void {
  const layer = activeAnimLayer.value;
  const s = snap.value;
  if (!layer || !s) return;
  const cel = layer.cels[s.current] ?? s.current;
  void runAnimation({ op: "hold", id: layer.id, frame: cel, frames: framesHold });
}

/** Moves the selected frame one slot earlier or later and leaves the menu open. */
function moveSelectedFrame(delta: number): void {
  void runAnimation({ op: "move", delta });
}

/** Finds the tag covering the currently selected frame, if any. */
const currentFrameTag = computed(() => {
  const s = snap.value;
  if (!s?.animation) return null;
  return s.tags.find((t) => s.current >= t.startFrame && s.current <= t.endFrame) ?? null;
});

/** Toggles looping playback for the tag containing the current frame. */
function toggleCurrentTagLoop(): void {
  const tag = currentFrameTag.value;
  if (!tag) return;
  menu.value = false;
  void toggleTagLoop(tag.id);
}

/** Adds or updates a quick marker on the current frame from mobile menu. */
function markCurrentFrame(): void {
  menu.value = false;
  void tapBeatMarker();
}

/** True when `frame` on the active animated layer belongs to a Linked Cel group. */
function isFrameLinked(frame: number): boolean {
  const layer = activeAnimLayer.value;
  if (!layer?.linked) return false;
  const idx = layer.cels.indexOf(frame);
  return idx >= 0 && (layer.linked[idx] ?? 0) > 0;
}

/** Inserts a frame after current and links the active layer cel to current. */
async function linkCopyCurrentFrame(): Promise<void> {
  const s = snap.value;
  if (!s?.animation) return;
  menu.value = false;
  const srcFrame = s.current;
  const layerId = s.active;
  await runAnimation({ op: "blank" });
  const after = animationSnapshot();
  if (after?.animation && after.current !== srcFrame) {
    await linkAnimationCel(layerId, srcFrame, after.current);
  }
}

/** Unlinks the active layer's current frame from its Linked Cel group. */
function unlinkCurrentFrame(): void {
  const s = snap.value;
  if (!s?.animation) return;
  menu.value = false;
  void unlinkAnimationCel(s.active, s.current);
}
</script>

<template>
  <Transition
    name="anim-bar-pop"
    :enter-active-class="ANIM_BAR_POP_ENTER_ACTIVE_CLASS"
    :leave-active-class="ANIM_BAR_POP_LEAVE_ACTIVE_CLASS"
    :enter-from-class="ANIM_BAR_POP_FROM_CLASS"
    :leave-to-class="ANIM_BAR_POP_FROM_CLASS"
  >
  <section v-if="snap?.animation && stripVisible" :class="ANIM_BAR_CLASS" aria-label="动画条">
    <!-- Thin flipbook scrub / audio waveform rail, shown on demand when audio is attached or frame count > 8. -->
    <div
      v-if="snap?.audio || (snap?.frameCount ?? 0) > 8"
      ref="scrubRail"
      class="anim-scrub-rail flex h-[14px] cursor-pointer items-center px-1 [touch-action:none]"
      role="slider"
      aria-label="帧进度预览"
      :aria-valuemin="1"
      :aria-valuemax="snap?.frameCount ?? 1"
      :aria-valuenow="(snap?.current ?? 0) + 1"
      @pointerdown="onScrubDown"
    >
      <canvas v-if="snap?.audio" ref="scrubWave" class="anim-scrub-wave" aria-hidden="true" />
      <div class="anim-scrub-track relative h-1 w-full rounded-[var(--ui-radius-pill)] bg-[var(--ui-panel-3)]">
        <div class="anim-scrub-fill absolute bottom-0 left-0 top-0 rounded-[var(--ui-radius-pill)] bg-[var(--ui-accent)]" :style="{ width: `${scrubPercent}%` }"></div>
        <span
          v-for="marker in snap?.markers ?? []"
          :key="marker.id"
          class="anim-scrub-marker"
          :style="{ left: `${((marker.frame) / Math.max(1, (snap?.frameCount ?? 2) - 1)) * 100}%` }"
          :title="marker.label || `第 ${marker.frame + 1} 帧`"
        />
        <div class="anim-scrub-thumb absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[1.5px] border-[var(--ui-accent)] bg-[var(--ui-paper)] shadow-[var(--ui-shadow-1)]" :style="{ left: `${scrubPercent}%` }"></div>
      </div>
    </div>

    <!-- Procreate-style single-row Animation Assist bar: Play | Thumbnails | Settings + Add Frame. -->
    <div class="flex min-w-0 items-center gap-2">
      <button
        type="button"
        :class="[ANIM_ACTION_BTN_CLASS, 'h-9 px-2.5 max-[520px]:w-9 max-[520px]:px-0']"
        :aria-label="playing ? '暂停' : '播放'"
        :title="playing ? '暂停' : '播放'"
        @click="toggleAnimationPlayback()"
      >
        <svg v-if="!playing" class="h-3.5 w-3.5 shrink-0 fill-current" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.8v10.4L13 8 4 2.8z" /></svg>
        <svg v-else class="h-3.5 w-3.5 shrink-0 fill-current" viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="2.5" width="3.2" height="11" rx="1" /><rect x="9.3" y="2.5" width="3.2" height="11" rx="1" /></svg>
        <span class="max-[520px]:hidden">{{ playing ? "暂停" : "播放" }}</span>
      </button>

      <div
        class="anim-bar-strip-wrap relative min-w-0 flex-1 overflow-hidden rounded-[10px] before:pointer-events-none before:absolute before:inset-y-0 before:left-0 before:z-[2] before:w-6 before:content-[''] before:bg-[linear-gradient(to_right,rgb(0_0_0/0.38),transparent)] before:opacity-[var(--edge-left,0)] after:pointer-events-none after:absolute after:inset-y-0 after:right-0 after:z-[2] after:w-6 after:content-[''] after:bg-[linear-gradient(to_left,rgb(0_0_0/0.38),transparent)] after:opacity-[var(--edge-right,0)]"
        :style="{ '--edge-left': edgeLeft.toFixed(3), '--edge-right': edgeRight.toFixed(3) }"
      >
        <div ref="strip" class="anim-bar-strip flex max-w-full gap-2 overflow-x-auto overflow-y-hidden [justify-content:safe_center] px-1.5 py-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" @wheel="onStripWheel" @scroll="syncStripEdges">
          <button
            v-for="(thumb, frame) in thumbs"
            :key="frame"
            type="button"
            class="anim-thumb relative h-[46px] w-[46px] min-h-[46px] shrink-0 cursor-pointer rounded-[9px] border border-[var(--ui-line)] bg-white p-0 [transition:transform_120ms_ease,box-shadow_120ms_ease,opacity_120ms_ease]"
            :class="{
              'is-current': frame === snap?.current,
              'is-dragging': frame === draggingFrame,
              'is-drop-before': dropFrame?.index === frame && !dropFrame.after,
              'is-drop-after': dropFrame?.index === frame && dropFrame.after,
              '!border-transparent !shadow-[0_0_0_2.5px_var(--ui-accent)]': frame === snap?.current,
              'opacity-55 scale-[0.95]': frame === draggingFrame,
              'shadow-[-3px_0_0_0_var(--ui-accent)]': dropFrame?.index === frame && !dropFrame.after,
              'shadow-[3px_0_0_0_var(--ui-accent)]': dropFrame?.index === frame && dropFrame.after,
            }"
            @click="onThumb(frame)"
            @pointerdown="onPressStart(frame, $event)"
            @pointermove="onPressMove"
            @pointerup="onPressEnd"
            @pointercancel="onPressEnd"
          >
            <img v-if="thumb" :src="thumb" alt="" class="block h-full w-full rounded-[8px] object-contain" />
            <span v-else class="text-[11px] font-semibold text-neutral-500">{{ frame + 1 }}</span>
            <span v-if="isFrameLinked(frame)" class="anim-thumb-link-badge" title="引用赛璐璐">∞</span>
          </button>
        </div>
      </div>

      <div class="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          :class="[ANIM_ACTION_BTN_CLASS, 'h-9 px-2.5 max-[520px]:w-9 max-[520px]:px-0']"
          :aria-expanded="settingsOpen"
          aria-label="动画设置"
          title="动画设置"
          @click="toggleSettings"
        >
          <span class="inline-flex h-4 w-4 items-center justify-center [&_svg]:block [&_svg]:h-4 [&_svg]:w-4" v-html="iconHtml('settings')"></span>
          <span class="max-[520px]:hidden">设置</span>
        </button>
        <button
          type="button"
          :class="[ANIM_PRIMARY_BTN_CLASS, 'h-9 px-2.5 max-[520px]:w-9 max-[520px]:px-0']"
          aria-label="添加帧"
          title="添加帧"
          @click="runAnimation({ op: 'duplicate' })"
        >
          <span class="inline-flex h-4 w-4 items-center justify-center [&_svg]:block [&_svg]:h-4 [&_svg]:w-4" v-html="iconHtml('add')"></span>
          <span class="max-[520px]:hidden">添加帧</span>
        </button>
      </div>
    </div>

    <!-- Procreate-style vertical Frame Options popover card. -->
    <Transition
      name="anim-frame-pop"
      :enter-active-class="ANIM_FRAME_POP_ENTER_ACTIVE_CLASS"
      :leave-active-class="ANIM_FRAME_POP_LEAVE_ACTIVE_CLASS"
      :enter-from-class="ANIM_FRAME_POP_FROM_CLASS"
      :leave-to-class="ANIM_FRAME_POP_FROM_CLASS"
    >
      <div v-if="menu" :class="ANIM_MENU_CLASS" role="menu" aria-label="帧选项">
        <div v-if="activeAnimLayer" class="anim-frame-hold flex items-center justify-between gap-1.5 border-b border-[var(--ui-line)] px-2 pb-2 pt-1">
          <span class="anim-frame-hold-label text-[12px] font-medium text-[var(--ui-muted)]">停留</span>
          <div class="flex items-center gap-1">
            <button type="button" role="menuitem" :class="ANIM_HOLD_CHIP_CLASS" :disabled="currentHold <= 1" aria-label="减少停留帧" @click="adjustHold(-1)">−</button>
            <span class="anim-frame-hold-val min-w-[20px] text-center text-[12px] font-semibold tabular-nums">{{ currentHold }}</span>
            <button type="button" role="menuitem" :class="ANIM_HOLD_CHIP_CLASS" aria-label="增加停留帧" @click="adjustHold(1)">+</button>
            <button type="button" role="menuitem" :class="ANIM_HOLD_CHIP_CLASS" title="一拍二 (Hold=2)" @click="setQuickHold(2)">×2</button>
            <button type="button" role="menuitem" :class="ANIM_HOLD_CHIP_CLASS" title="一拍三 (Hold=3)" @click="setQuickHold(3)">×3</button>
          </div>
        </div>
        <button type="button" role="menuitem" :class="ANIM_MENU_BTN_CLASS" @click="menu = false; runAnimation({ op: 'duplicate' })">
          <span :class="MENU_ITEM_ICON_CLASS" v-html="iconHtml('content_copy')"></span><span>复制帧</span>
        </button>
        <button type="button" role="menuitem" :class="ANIM_MENU_BTN_CLASS" @click="menu = false; runAnimation({ op: 'blank' })">
          <span :class="MENU_ITEM_ICON_CLASS" v-html="iconHtml('add')"></span><span>新建空白帧</span>
        </button>
        <button type="button" role="menuitem" :class="ANIM_MENU_BTN_CLASS" @click="void linkCopyCurrentFrame()">
          <span :class="MENU_ITEM_ICON_CLASS">∞</span><span>引用复制</span>
        </button>
        <button v-if="isFrameLinked(snap?.current ?? 0)" type="button" role="menuitem" :class="ANIM_MENU_BTN_CLASS" @click="unlinkCurrentFrame">
          <span :class="MENU_ITEM_ICON_CLASS">×</span><span>解除引用</span>
        </button>
        <div :class="BOARD_MENU_DIVIDER_CLASS" role="separator"></div>
        <button type="button" role="menuitem" :class="ANIM_MENU_BTN_CLASS" :disabled="(snap?.current ?? 0) <= 0" @click="moveSelectedFrame(-1)">
          <span :class="MENU_ITEM_ICON_CLASS" v-html="iconHtml('chevron_left')"></span><span>前移一帧</span>
        </button>
        <button type="button" role="menuitem" :class="ANIM_MENU_BTN_CLASS" :disabled="(snap?.current ?? 0) + 1 >= (snap?.frameCount ?? 0)" @click="moveSelectedFrame(1)">
          <span :class="MENU_ITEM_ICON_CLASS" v-html="iconHtml('chevron_right')"></span><span>后移一帧</span>
        </button>
        <button type="button" role="menuitem" :class="ANIM_MENU_BTN_CLASS" @click="markCurrentFrame">
          <span :class="MENU_ITEM_ICON_CLASS" v-html="iconHtml('bookmarks')"></span><span>标记当前帧</span>
        </button>
        <button
          v-if="currentFrameTag"
          type="button"
          role="menuitem"
          :class="ANIM_MENU_BTN_CLASS"
          @click="toggleCurrentTagLoop"
        >
          <span :class="MENU_ITEM_ICON_CLASS" v-html="iconHtml('timeline')"></span><span>{{ snap?.activeTagId === currentFrameTag.id ? "取消段落循环" : "仅播放当前段落" }}</span>
        </button>
        <div :class="BOARD_MENU_DIVIDER_CLASS" role="separator"></div>
        <button type="button" role="menuitem" :class="ANIM_MENU_DANGER_BTN_CLASS" :disabled="(snap?.frameCount ?? 0) <= 1" @click="menu = false; runAnimation({ op: 'delete' })">
          <span class="inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center [&_svg]:block [&_svg]:h-[17px] [&_svg]:w-[17px]" v-html="iconHtml('delete')"></span><span>删除帧</span>
        </button>
      </div>
    </Transition>
    <AnimationSettings v-if="settingsOpen" />
  </section>
  </Transition>
</template>
