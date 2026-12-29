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
import {
  ANIM_ACTION_BTN_CLASS,
  ANIM_BAR_CLASS,
  ANIM_BAR_POP_ENTER_ACTIVE_CLASS,
  ANIM_BAR_POP_FROM_CLASS,
  ANIM_BAR_POP_LEAVE_ACTIVE_CLASS,
  ANIM_FRAME_POP_ENTER_ACTIVE_CLASS,
  ANIM_FRAME_POP_FROM_CLASS,
  ANIM_FRAME_POP_LEAVE_ACTIVE_CLASS,
  ANIM_MENU_BTN_CLASS,
  ANIM_MENU_CLASS,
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
    <div class="flex items-center justify-between gap-2">
      <button type="button" :class="ANIM_ACTION_BTN_CLASS" @click="toggleAnimationPlayback()">{{ playing ? "暂停" : "播放" }}</button>
      <div class="flex gap-2">
        <button type="button" :class="ANIM_ACTION_BTN_CLASS" :aria-expanded="settingsOpen" @click="toggleSettings">设置</button>
        <button type="button" :class="ANIM_ACTION_BTN_CLASS" @click="runAnimation({ op: 'duplicate' })">添加帧</button>
      </div>
    </div>
    <!-- Thin flipbook scrub rail above the thumbnail strip. -->
    <div
      v-if="(snap?.frameCount ?? 0) > 1"
      ref="scrubRail"
      class="anim-scrub-rail flex h-[18px] cursor-pointer items-center px-1.5 [touch-action:none]"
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
        <div class="anim-scrub-thumb absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-[1.5px] border-[var(--ui-accent)] bg-[var(--ui-paper)] shadow-[var(--ui-shadow-1)]" :style="{ left: `${scrubPercent}%` }"></div>
      </div>
    </div>
    <div
      class="anim-bar-strip-wrap relative max-w-full overflow-hidden rounded-[10px] before:pointer-events-none before:absolute before:inset-y-0 before:left-0 before:z-[2] before:w-7 before:content-[''] before:bg-[linear-gradient(to_right,rgb(0_0_0/0.42),transparent)] before:opacity-[var(--edge-left,0)] after:pointer-events-none after:absolute after:inset-y-0 after:right-0 after:z-[2] after:w-7 after:content-[''] after:bg-[linear-gradient(to_left,rgb(0_0_0/0.42),transparent)] after:opacity-[var(--edge-right,0)]"
      :style="{ '--edge-left': edgeLeft.toFixed(3), '--edge-right': edgeRight.toFixed(3) }"
    >
      <div ref="strip" class="anim-bar-strip flex max-w-full gap-2.5 overflow-x-auto overflow-y-hidden [justify-content:safe_center] px-2 pb-2 pt-2.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" @wheel="onStripWheel" @scroll="syncStripEdges">
        <button
          v-for="(thumb, frame) in thumbs"
          :key="frame"
          type="button"
          class="anim-thumb h-[52px] w-[52px] min-h-[52px] shrink-0 rounded-[10px] border-0 bg-white p-0"
          :class="{
            'is-current': frame === snap?.current,
            'is-dragging': frame === draggingFrame,
            'is-drop-before': dropFrame?.index === frame && !dropFrame.after,
            'is-drop-after': dropFrame?.index === frame && dropFrame.after,
            '!shadow-[0_0_0_6px_#3b82f6]': frame === snap?.current,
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
          <img v-if="thumb" :src="thumb" alt="" class="block h-full w-full rounded-[10px] object-contain" />
          <span v-else>{{ frame + 1 }}</span>
          <span v-if="isFrameLinked(frame)" class="anim-thumb-link-badge" title="引用赛璐璐">∞</span>
        </button>
      </div>
    </div>
    <Transition
      name="anim-frame-pop"
      :enter-active-class="ANIM_FRAME_POP_ENTER_ACTIVE_CLASS"
      :leave-active-class="ANIM_FRAME_POP_LEAVE_ACTIVE_CLASS"
      :enter-from-class="ANIM_FRAME_POP_FROM_CLASS"
      :leave-to-class="ANIM_FRAME_POP_FROM_CLASS"
    >
      <div v-if="menu" :class="ANIM_MENU_CLASS" role="menu" aria-label="帧操作">
        <div v-if="activeAnimLayer" class="anim-frame-hold inline-flex items-center gap-1 border-r border-[var(--ui-line)] px-1">
          <span class="anim-frame-hold-label text-[length:var(--ui-font-xs)] tabular-nums">停留</span>
          <button type="button" role="menuitem" :class="ANIM_MENU_BTN_CLASS" :disabled="currentHold <= 1" @click="adjustHold(-1)">−</button>
          <span class="anim-frame-hold-val text-[length:var(--ui-font-xs)] tabular-nums">{{ currentHold }}</span>
          <button type="button" role="menuitem" :class="ANIM_MENU_BTN_CLASS" @click="adjustHold(1)">+</button>
          <button type="button" role="menuitem" :class="ANIM_MENU_BTN_CLASS" title="一拍二 (Hold=2)" @click="setQuickHold(2)">×2</button>
          <button type="button" role="menuitem" :class="ANIM_MENU_BTN_CLASS" title="一拍三 (Hold=3)" @click="setQuickHold(3)">×3</button>
        </div>
        <button type="button" role="menuitem" :class="ANIM_MENU_BTN_CLASS" :disabled="(snap?.current ?? 0) <= 0" @click="moveSelectedFrame(-1)">前移</button>
        <button type="button" role="menuitem" :class="ANIM_MENU_BTN_CLASS" :disabled="(snap?.current ?? 0) + 1 >= (snap?.frameCount ?? 0)" @click="moveSelectedFrame(1)">后移</button>
        <button type="button" role="menuitem" :class="ANIM_MENU_BTN_CLASS" @click="markCurrentFrame">标记当前帧</button>
        <button
          v-if="currentFrameTag"
          type="button"
          role="menuitem"
          :class="ANIM_MENU_BTN_CLASS"
          @click="toggleCurrentTagLoop"
        >
          {{ snap?.activeTagId === currentFrameTag.id ? "取消段落循环" : "仅播放当前段落" }}
        </button>
        <button type="button" role="menuitem" :class="ANIM_MENU_BTN_CLASS" @click="menu = false; runAnimation({ op: 'duplicate' })">复制</button>
        <button type="button" role="menuitem" :class="ANIM_MENU_BTN_CLASS" @click="void linkCopyCurrentFrame()">引用复制</button>
        <button v-if="isFrameLinked(snap?.current ?? 0)" type="button" role="menuitem" :class="ANIM_MENU_BTN_CLASS" @click="unlinkCurrentFrame">解除引用</button>
        <button type="button" role="menuitem" :class="ANIM_MENU_BTN_CLASS" @click="menu = false; runAnimation({ op: 'blank' })">新建</button>
        <button type="button" role="menuitem" :class="ANIM_MENU_BTN_CLASS" :disabled="(snap?.frameCount ?? 0) <= 1" @click="menu = false; runAnimation({ op: 'delete' })">删除</button>
      </div>
    </Transition>
    <AnimationSettings v-if="settingsOpen" />
  </section>
  </Transition>
</template>
