<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
/**
 * Desktop animation timeline: layer rows by frame columns.
 * Shown only for dock chrome on an animation document.
 */
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import AnimationSettings from "./AnimationSettings.vue";
import {
  animationPlaying,
  animationSnapshot,
  animationCelThumbUrl,
  animationWaveformPeaks,
  animationWaveformVersion,
  deleteAnimationMarker,
  deleteAnimationTag,
  linkAnimationCel,
  onAnimationChange,
  previewAudioScrub,
  runAnimation,
  selectAnimationCell,
  setAnimationFrameStripVisible,
  setAnimationMarker,
  setAnimationTag,
  tapBeatMarker,
  toggleAnimationPlayback,
  toggleTagLoop,
  unlinkAnimationCel,
  updateReferenceAudio,
  type AnimationSnapshot,
  type FrameTag,
  type TimelineMarker,
} from "./animation-state";
import { audioMsForFrame, WAVEFORM_BUCKET_MS } from "./audio-clock";
import { openDialog } from "../ui/dialog";
import { askText } from "../ui/text-dialog";

const snap = ref<AnimationSnapshot | null>(animationSnapshot());
const playing = ref(animationPlaying());
const settingsOpen = ref(false);
const menu = ref(false);
const waveformExpanded = ref(true);
const waveformVer = ref(animationWaveformVersion());
const waveCanvas = ref<HTMLCanvasElement | null>(null);
const drag = ref<{ id: string; from: number } | null>(null);
const dropFrame = ref<number | null>(null);
let dragMoved = false;
const thumbs = ref<Record<string, string>>({});
let thumbGen = 0;

/** Width of one frame column (44px) plus grid gap (2px). */
const FRAME_COL_STRIDE = 46;
const waveformWidthPx = computed(() => {
  const count = snap.value?.frameCount ?? 0;
  return count > 0 ? count * FRAME_COL_STRIDE - 2 : 0;
});

const frames = computed(() => Array.from({ length: snap.value?.frameCount ?? 0 }, (_, index) => index));
/** Animated layers only, top layer first. Static layers stay in the right list. */
const rows = computed(() => [...(snap.value?.layers ?? [])].reverse().filter((layer) => layer.animated));

let stopListen: (() => void) | null = null;

onMounted(() => {
  stopListen = onAnimationChange(() => {
    snap.value = animationSnapshot();
    playing.value = animationPlaying();
    waveformVer.value = animationWaveformVersion();
    if (!playing.value) void reloadThumbs();
    void nextTick(drawWaveform);
  });
  window.addEventListener("keydown", onTimelineKeyDown);
  void reloadThumbs();
  void nextTick(drawWaveform);
});

watch(
  () => [
    waveformExpanded.value,
    waveformVer.value,
    snap.value?.frameCount,
    snap.value?.fps,
    snap.value?.current,
    snap.value?.audio?.offsetMs,
    snap.value?.audio?.muted,
  ],
  () => {
    void nextTick(drawWaveform);
  },
);

/** Draws the reference audio waveform aligned 1:1 with the timeline frame columns. */
function drawWaveform(): void {
  const canvas = waveCanvas.value;
  const s = snap.value;
  const audio = s?.audio;
  if (!canvas || !s?.animation || !audio || !waveformExpanded.value) return;
  const width = waveformWidthPx.value;
  const height = 28;
  if (width <= 0) return;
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
  const style = getComputedStyle(canvas);
  const accent = style.getPropertyValue("--ui-accent").trim() || "#4b8bf5";
  const line = style.getPropertyValue("--ui-line").trim() || "rgba(255,255,255,0.16)";
  const midY = height / 2;

  // Center baseline.
  ctx.strokeStyle = line;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, midY);
  ctx.lineTo(width, midY);
  ctx.stroke();

  if (peaks && peaks.length > 0) {
    const fps = Math.max(1, s.fps);
    const barStep = 2;
    ctx.fillStyle = audio.muted ? line : accent;
    ctx.globalAlpha = audio.muted ? 0.45 : 0.72;
    for (let x = 0; x < width; x += barStep) {
      const framePos = x / FRAME_COL_STRIDE;
      const audioMs = audioMsForFrame(framePos, audio.offsetMs, fps);
      const bucket = Math.floor(audioMs / WAVEFORM_BUCKET_MS);
      if (bucket < 0 || bucket >= peaks.length) continue;
      const amp = peaks[bucket] ?? 0;
      const barH = Math.max(2, amp * (height - 4));
      ctx.fillRect(x, midY - barH / 2, 1.5, barH);
    }
    ctx.globalAlpha = 1;
  }

  // Current playhead indicator inside the waveform strip.
  const curX = s.current * FRAME_COL_STRIDE + 22;
  ctx.fillStyle = accent;
  ctx.fillRect(curX - 1, 0, 2, height);
}

/** Jumps to the frame under a pointer click/drag on the waveform strip and plays a short scrub preview. */
function onWaveformPointerDown(event: PointerEvent): void {
  const canvas = waveCanvas.value;
  const s = snap.value;
  if (!canvas || !s?.animation || s.frameCount <= 0) return;
  event.preventDefault();
  const pickFrame = (clientX: number): void => {
    const rect = canvas.getBoundingClientRect();
    const x = Math.max(0, clientX - rect.left);
    const frame = Math.min(s.frameCount - 1, Math.max(0, Math.floor(x / FRAME_COL_STRIDE)));
    if (frame !== snap.value?.current) {
      void selectAnimationCell(frame);
      previewAudioScrub(frame);
    }
  };
  pickFrame(event.clientX);
  const onMove = (move: PointerEvent): void => pickFrame(move.clientX);
  const onUp = (): void => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onUp);
  };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onUp);
}

/** Toggles reference audio mute directly from the timeline header. */
function toggleAudioMute(): void {
  const audio = snap.value?.audio;
  if (!audio) return;
  void updateReferenceAudio({ muted: !audio.muted });
}

onUnmounted(() => {
  stopListen?.();
  window.removeEventListener("keydown", onTimelineKeyDown);
});

/** Looks up the marker on `frame`, if any. */
function markerAtFrame(frame: number): TimelineMarker | undefined {
  return snap.value?.markers.find((m) => m.frame === frame);
}

/** Handles `M` beat-tap and `Alt+2` / `Alt+3` quick Hold=2/Hold=3 shortcuts. */
function onTimelineKeyDown(event: KeyboardEvent): void {
  if (!snap.value?.animation) return;
  const target = event.target as HTMLElement | null;
  if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
    return;
  }
  if (event.altKey && !event.ctrlKey && !event.metaKey) {
    if (event.key === "2") {
      event.preventDefault();
      applyQuickHold(2);
      return;
    }
    if (event.key === "3") {
      event.preventDefault();
      applyQuickHold(3);
      return;
    }
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key === "m" || event.key === "M") {
    event.preventDefault();
    if (playing.value) {
      void tapBeatMarker();
    } else {
      void editMarkerAt(snap.value.current);
    }
  }
}

/** Applies a quick hold duration (e.g. Hold=2 for on-twos, Hold=3 for on-threes) to the active cel. */
function applyQuickHold(framesHold: number): void {
  const layer = snap.value?.layers.find((row) => row.id === snap.value?.active);
  if (!layer?.animated) return;
  const cel = [...layer.cels].reverse().find((frame) => frame <= (snap.value?.current ?? 0));
  if (cel == null) return;
  void runAnimation({ op: "hold", id: layer.id, frame: cel, frames: framesHold });
}

/** Opens a compact dialog to create, edit, or delete the marker on `frame`. */
async function editMarkerAt(frame: number): Promise<void> {
  const existing = markerAtFrame(frame);
  const raw = await askText({
    title: existing ? `编辑第 ${frame + 1} 帧标记` : `标记第 ${frame + 1} 帧`,
    label: "歌词 / 卡点短注（留空删除）",
    value: existing?.label ?? "",
    confirmLabel: "保存",
    emptyMessage: "",
  });
  if (raw == null) return;
  const trimmed = raw.trim();
  if (!trimmed && existing) {
    await deleteAnimationMarker(existing.id);
    return;
  }
  await setAnimationMarker({
    id: existing?.id,
    frame,
    label: trimmed || `拍点 ${frame + 1}`,
    color: existing?.color || "accent",
  });
}

/** Opens a compact dialog to create a new Tag covering `start..=end` (default: current frame to end or +11). */
async function createTagDialog(): Promise<void> {
  const s = snap.value;
  if (!s?.animation) return;
  const start = s.current;
  const defaultEnd = Math.min(s.frameCount - 1, start + Math.max(0, Math.min(11, s.frameCount - 1 - start)));
  const name = await askText({
    title: "新建分段标签 (Tag)",
    label: `名称（默认范围：第 ${start + 1}–${defaultEnd + 1} 帧，可写「副歌 5-16」）`,
    value: `Cut ${s.tags.length + 1}`,
    confirmLabel: "创建",
    emptyMessage: "请输入分段名称",
  });
  if (name == null) return;
  const match = name.trim().match(/^(.+?)\s+(\d+)\s*[-~–]\s*(\d+)$/);
  let tagName = name.trim();
  let startFrame = start;
  let endFrame = defaultEnd;
  if (match) {
    tagName = match[1]!.trim() || `Cut ${s.tags.length + 1}`;
    startFrame = Math.max(0, Number(match[2]) - 1);
    endFrame = Math.max(startFrame, Number(match[3]) - 1);
  }
  const palette = ["accent", "blue", "green", "yellow", "purple", "red"];
  const color = palette[s.tags.length % palette.length];
  await setAnimationTag({ name: tagName, startFrame, endFrame, color });
}

/** Context menu / double-click handler for editing or deleting a Tag. */
async function manageTag(tag: FrameTag): Promise<void> {
  const choice = await openDialog({
    title: `段落「${tag.name}」`,
    message: `范围：第 ${tag.startFrame + 1}–${tag.endFrame + 1} 帧。可切换仅循环播放此段或删除。`,
    buttons: [
      { label: "取消", value: "cancel" },
      { label: "删除段落", value: "delete" },
      {
        label: snap.value?.activeTagId === tag.id ? "取消局部循环" : "仅循环此段",
        value: "loop",
        primary: true,
      },
    ],
  }).result;
  if (choice === "delete") await deleteAnimationTag(tag.id);
  else if (choice === "loop") await toggleTagLoop(tag.id);
}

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

/** Returns the shared Linked Cel group id for `(layerId, frame)`, or 0 when independent. */
function celLinkGroup(layerId: string, frame: number): number {
  const layer = snap.value?.layers.find((row) => row.id === layerId);
  if (!layer?.animated || !layer.linked) return 0;
  const idx = layer.cels.indexOf(frame);
  return idx >= 0 ? (layer.linked[idx] ?? 0) : 0;
}

/** True when the active layer's currently selected frame is linked to another frame. */
const activeCelLinked = computed(() => {
  const s = snap.value;
  if (!s?.animation) return false;
  return celLinkGroup(s.active, s.current) > 0;
});

/** Soft memory warning when unique cel buffers exceed the recommended limit. */
const uniqueCelOverLimit = computed(() => {
  const s = snap.value;
  if (!s?.animation || s.uniqueCelCount == null || s.uniqueCelSoftLimit == null) return false;
  return s.uniqueCelCount > s.uniqueCelSoftLimit;
});

/** Inserts a blank frame after current and links the active layer's cel to the current frame. */
async function onLinkCopyToNext(): Promise<void> {
  const s = snap.value;
  if (!s?.animation) return;
  const srcFrame = s.current;
  const layerId = s.active;
  await runAnimation({ op: "blank" });
  const after = animationSnapshot();
  if (after?.animation && after.current !== srcFrame) {
    await linkAnimationCel(layerId, srcFrame, after.current);
  }
}

/** Unlinks the active layer's current cel so edits no longer sync to sibling frames. */
function onUnlinkCurrentCel(): void {
  const s = snap.value;
  if (!s?.animation) return;
  void unlinkAnimationCel(s.active, s.current);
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
  // Light snap: if dragging near a marker within 1 frame, prefer the marker frame.
  let snapped = target;
  if (target != null && snap.value?.markers.length) {
    const exact = snap.value.markers.find((m) => m.frame === target);
    if (exact) snapped = exact.frame;
  }
  dropFrame.value = snapped;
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
          <span
            v-if="uniqueCelOverLimit"
            class="anim-cel-limit-warn"
            title="独立赛璐璐数量已超过推荐上限，建议善用引用赛璐璐或在图库按 Cut 分卡制作"
          >
            独立帧 {{ snap?.uniqueCelCount }}/{{ snap?.uniqueCelSoftLimit }}
          </span>
        </div>
        <div class="anim-bar-head-end">
          <button
            v-if="snap?.audio"
            type="button"
            class="anim-bar-action"
            :aria-pressed="waveformExpanded"
            @click="waveformExpanded = !waveformExpanded"
          >
            {{ waveformExpanded ? "收起波形" : "波形" }}
          </button>
          <button
            v-if="snap?.audio"
            type="button"
            class="anim-bar-action"
            :aria-pressed="snap.audio.muted"
            @click="toggleAudioMute"
          >
            {{ snap.audio.muted ? "已静音" : "声音" }}
          </button>
          <button type="button" class="anim-bar-action" title="添加/编辑当前帧标记 (M)" @click="editMarkerAt(snap?.current ?? 0)">标记</button>
          <button type="button" class="anim-bar-action" title="新建分段标签 (Tag)" @click="createTagDialog">段落</button>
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
          <button type="button" role="menuitem" @click="menu = false; void onLinkCopyToNext()">引用复制</button>
          <button v-if="activeCelLinked" type="button" role="menuitem" @click="menu = false; onUnlinkCurrentCel()">解除引用</button>
          <button type="button" role="menuitem" @click="menu = false; runAnimation({ op: 'blank' })">新建</button>
          <button type="button" role="menuitem" :disabled="(snap?.frameCount ?? 0) <= 1" @click="menu = false; runAnimation({ op: 'delete' })">删除</button>
          <button type="button" role="menuitem" title="快捷一拍二 (Alt+2)" @click="menu = false; applyQuickHold(2)">一拍二</button>
          <button type="button" role="menuitem" title="快捷一拍三 (Alt+3)" @click="menu = false; applyQuickHold(3)">一拍三</button>
          <button type="button" role="menuitem" @click="menu = false; void onHold()">停留</button>
          <button type="button" role="menuitem" @click="menu = false; void onStatic()">{{ activeAnimated ? "静态层" : "动画层" }}</button>
        </div>
      </Transition>
      <AnimationSettings v-if="settingsOpen" />
    </div>
    <div class="anim-timeline-grid">
      <div
        v-if="snap?.tags.length"
        class="anim-tags-row"
        :style="{ width: `${waveformWidthPx}px` }"
        aria-label="分段标签"
      >
        <button
          v-for="tag in snap.tags"
          :key="tag.id"
          type="button"
          class="anim-tag-pill"
          :class="[`is-color-${tag.color || 'accent'}`, { 'is-active': snap.activeTagId === tag.id }]"
          :style="{
            left: `${tag.startFrame * FRAME_COL_STRIDE}px`,
            width: `${(tag.endFrame - tag.startFrame + 1) * FRAME_COL_STRIDE - 2}px`,
          }"
          :title="`${tag.name} (第 ${tag.startFrame + 1}–${tag.endFrame + 1} 帧，点击切换局部循环，双击管理)`"
          @click="toggleTagLoop(tag.id)"
          @dblclick.stop="manageTag(tag)"
          @contextmenu.prevent="manageTag(tag)"
        >
          <span class="anim-tag-name">{{ tag.name }}</span>
        </button>
      </div>
      <div class="anim-ruler">
        <button
          v-for="frame in frames"
          :key="frame"
          type="button"
          class="anim-frame-no"
          :class="{
            'is-current': frame === snap?.current,
            'has-marker': Boolean(markerAtFrame(frame)),
            'is-in-playrange': Boolean(snap?.activeTagId) && frame >= (snap?.playStart ?? 0) && frame <= (snap?.playEnd ?? 0),
          }"
          :title="markerAtFrame(frame)?.label ? `第 ${frame + 1} 帧 · ${markerAtFrame(frame)?.label}` : `第 ${frame + 1} 帧`"
          @click="onFrameNo(frame)"
        >
          <span>{{ frame + 1 }}</span>
          <span
            v-if="markerAtFrame(frame)"
            class="anim-marker-pin"
            :title="markerAtFrame(frame)?.label || '标记'"
            @click.stop="editMarkerAt(frame)"
          />
          <span v-if="markerAtFrame(frame)?.label" class="anim-marker-label">
            {{ markerAtFrame(frame)?.label }}
          </span>
        </button>
      </div>
      <div
        v-if="snap?.audio && waveformExpanded"
        class="anim-waveform-row"
        :style="{ width: `${waveformWidthPx}px` }"
        aria-label="参考音频波形"
      >
        <canvas
          ref="waveCanvas"
          class="anim-waveform-canvas"
          :style="{ width: `${waveformWidthPx}px`, height: '28px' }"
          @pointerdown="onWaveformPointerDown"
        />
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
            {
              'is-current': frame === snap?.current,
              'is-drop': dropFrame === frame && drag?.id === layer.id,
              'is-linked': celLinkGroup(layer.id, frame) > 0,
            },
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
          <span v-if="celLinkGroup(layer.id, frame) > 0" class="anim-link-badge" title="引用赛璐璐（同步编辑）">∞</span>
        </button>
      </div>
    </div>
  </section>
</template>
