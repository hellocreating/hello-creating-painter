<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<!--
  Vue port of popup-palette.ts: the radial palette over the canvas
  stage — tool ring, recent-color ring, fg/bg swatches, and a compact picker
  surface at the center. Everything renders from the bridge, so no manual
  refresh calls are needed; the controller steers it via bridge.apis.popup.
-->
<script setup lang="ts">
import { POPUP_PALETTE_TOOL_ICON_CLASS } from "../ui/ui-tw";
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { toolIconHtml } from "../icons";
import { EXPAND_POPOVER_TRANSITION } from "../ui/expand-motion-tw";
import { shellScale } from "../shell-scale";
import { entryOfGroup, getToolGroups, type ToolEntry } from "../tools/tool-set";
import type { BoardBridge } from "../board/board-ui";
import type { ColorSlot } from "./color-pair-state";
import { popupSlots, resolvePopupSlots } from "./popup-slots";
import BrushArcStroke from "../tools/BrushArcStroke.vue";
import ColorPickerSurface from "./ColorPickerSurface.vue";

const props = defineProps<{ bridge: BoardBridge }>();

const POPUP_SIZE = 360;
const CENTER = POPUP_SIZE / 2;
/** Outer ring the tool sectors share; radial cuts sit on its edges. */
const TOOL_INNER = 132;
const TOOL_OUTER = 174;
const RECENT_INNER = 104;
const RECENT_OUTER = 126;
const RECENT_GAP = 0.04;

const open = ref(false);
const pos = ref({ left: 0, top: 0 });

const snap = computed(() => props.bridge.ui.colorPair);
/** Central shape is independent of the dock picker mode (no RGB sliders here). */
const popupShape = computed(() => props.bridge.ui.popupPickerShape);

/** True on a desktop shell, where the wheel follows the saved slot list. */
function desktopWheel(): boolean {
  return typeof document !== "undefined" && document.documentElement.dataset.platform === "desktop";
}

/**
 * Ring entries. Desktop follows the saved slots. Phones and tablets keep the
 * remembered selection of every non-view rail group.
 */
const entries = computed<ToolEntry[]>(() => {
  // Re-derive when imported brush packs register new presets.
  void props.bridge.ui.presetsVersion;
  if (desktopWheel()) {
    void popupSlots.value;
    return resolvePopupSlots(props.bridge.ui.groupEntries).map((slot) => slot.entry);
  }
  return getToolGroups()
    .filter((group) => group.id !== "view")
    .map((group) => entryOfGroup(group, props.bridge.ui.groupEntries[group.id]));
});

/** Click targets, one per sector. Desktop slots may point at a specific brush. */
const entryIds = computed<string[]>(() => {
  void props.bridge.ui.presetsVersion;
  if (desktopWheel()) {
    void popupSlots.value;
    return resolvePopupSlots(props.bridge.ui.groupEntries).map((slot) => slot.entryId);
  }
  return entries.value.map((entry) => entry.id);
});

const activeEntryId = computed(() => props.bridge.ui.activeEntryId);

/** Builds an SVG doughnut-slice path for one ring segment. */
function ringSegmentPath(
  cx: number,
  cy: number,
  innerR: number,
  outerR: number,
  startAngle: number,
  endAngle: number,
): string {
  const largeArc = endAngle - startAngle > Math.PI ? 1 : 0;
  const x1 = cx + outerR * Math.cos(startAngle);
  const y1 = cy + outerR * Math.sin(startAngle);
  const x2 = cx + outerR * Math.cos(endAngle);
  const y2 = cy + outerR * Math.sin(endAngle);
  const x3 = cx + innerR * Math.cos(endAngle);
  const y3 = cy + innerR * Math.sin(endAngle);
  const x4 = cx + innerR * Math.cos(startAngle);
  const y4 = cy + innerR * Math.sin(startAngle);
  return [
    "M", x1, y1,
    "A", outerR, outerR, 0, largeArc, 1, x2, y2,
    "L", x3, y3,
    "A", innerR, innerR, 0, largeArc, 0, x4, y4,
    "Z",
  ].join(" ");
}

/** One annular sector + radial cut + glyph per tool entry. */
const toolSegs = computed(() => {
  const list = entries.value;
  const count = list.length;
  if (!count) return [];
  const slice = (Math.PI * 2) / count;
  return list.map((entry, index) => {
    const start = -Math.PI / 2 + index * slice;
    const end = start + slice;
    const mid = start + slice / 2;
    const iconR = (TOOL_INNER + TOOL_OUTER) / 2;
    const entryId = entryIds.value[index] ?? entry.id;
    return {
      id: entryId,
      slot: index,
      label: entry.label,
      active: entryId === activeEntryId.value,
      d: ringSegmentPath(CENTER, CENTER, TOOL_INNER, TOOL_OUTER, start, end),
      cut: {
        x1: CENTER + TOOL_INNER * Math.cos(start),
        y1: CENTER + TOOL_INNER * Math.sin(start),
        x2: CENTER + TOOL_OUTER * Math.cos(start),
        y2: CENTER + TOOL_OUTER * Math.sin(start),
      },
      brush: entry.tool === "brush",
      presetId: entry.presetId,
      start,
      end,
      radius: iconR,
      glyph: {
        x: CENTER + Math.cos(mid) * iconR,
        y: CENTER + Math.sin(mid) * iconR,
        icon: toolIconHtml(entry, POPUP_PALETTE_TOOL_ICON_CLASS),
      },
    };
  });
});

/** One annular segment per recent color, with a small gap between them. */
const recentSegs = computed(() => {
  const colors = props.bridge.ui.recentColors;
  const count = colors.length;
  if (!count) return [];
  const slice = (Math.PI * 2) / count;
  const gap = count <= 1 ? 0 : RECENT_GAP;
  return colors.map((hex, index) => {
    const start = -Math.PI / 2 + index * slice + gap / 2;
    const end = -Math.PI / 2 + (index + 1) * slice - gap / 2;
    return { hex, d: ringSegmentPath(CENTER, CENTER, RECENT_INNER, RECENT_OUTER, start, end) };
  });
});

function choose(entryId: string): void {
  props.bridge.actions.selectEntry?.(entryId);
}

/** Keyboard parity for the SVG sectors: Enter / Space activates them. */
function onSegKey(event: KeyboardEvent, entryId: string): void {
  if (event.key !== "Enter" && event.key !== " ") return;
  event.preventDefault();
  event.stopPropagation();
  choose(entryId);
}

function pickRecent(hex: string): void {
  props.bridge.actions.color?.pickRecent(hex);
}

function selectSlot(slot: ColorSlot): void {
  props.bridge.actions.color?.selectSlot(slot);
}

function close(): void {
  open.value = false;
}

/** Opens the palette centered near the pointer, clamped to the viewport. */
function openAt(clientX: number, clientY: number): void {
  if (props.bridge.hooks.isDrawing()) return;
  const margin = 12;
  const half = POPUP_SIZE / 2;
  // The popup is fixed on <body> (pre-scale CSS px); client coords and
  // innerWidth/innerHeight are visual, so convert through the shell scale.
  const inv = 1 / shellScale();
  pos.value = {
    left: Math.max(margin, Math.min(window.innerWidth * inv - POPUP_SIZE - margin, clientX * inv - half)),
    top: Math.max(margin, Math.min(window.innerHeight * inv - POPUP_SIZE - margin, clientY * inv - half)),
  };
  open.value = true;
}

const onDocKey = (event: KeyboardEvent): void => {
  if (!open.value) return;
  if (event.key !== "Escape") return;
  event.preventDefault();
  event.stopPropagation();
  close();
};

/**
 * A contextmenu outside the canvas closes an open palette.
 * A right-click on the canvas is handled by the shortcut dispatcher, which
 * moves the palette; stopping that event here would close it and never reopen.
 */
const onDocContext = (event: MouseEvent): void => {
  if (!open.value) return;
  const stage = document.getElementById("canvasStage");
  if (stage?.contains(event.target as Node)) return;
  event.preventDefault();
  event.stopPropagation();
  close();
};

onMounted(() => {
  // Register the closing listener first: a stage right-click then closes a
  // previous palette before the stage handler opens the new one.
  document.addEventListener("keydown", onDocKey, true);
  document.addEventListener("contextmenu", onDocContext, true);
  props.bridge.apis.popup = { isOpen: () => open.value, close, openAt };
});

onBeforeUnmount(() => {
  document.removeEventListener("keydown", onDocKey, true);
  document.removeEventListener("contextmenu", onDocContext, true);
  props.bridge.apis.popup = undefined;
});
</script>

<template>
  <Teleport to="body">
    <Transition v-bind="EXPAND_POPOVER_TRANSITION">
    <div v-if="open" id="popupPalette" class="popup-palette">
      <div class="popup-palette-backdrop" @click="close"></div>
      <div
        class="popup-palette-panel"
        :style="{ left: `${pos.left}px`, top: `${pos.top}px` }"
        @contextmenu.prevent.stop="close"
      >
        <div class="popup-palette-wheel">
          <div class="popup-palette-recent">
            <svg
              v-if="recentSegs.length"
              class="popup-palette-recent-ring"
              :viewBox="`0 0 ${POPUP_SIZE} ${POPUP_SIZE}`"
              :width="POPUP_SIZE"
              :height="POPUP_SIZE"
              aria-hidden="true"
            >
              <path
                v-for="seg in recentSegs"
                :key="seg.hex"
                :d="seg.d"
                class="popup-palette-recent-seg"
                :fill="seg.hex"
                @click.stop="pickRecent(seg.hex)"
              />
            </svg>
          </div>
          <div class="popup-palette-tools" :class="{ 'is-dense': toolSegs.length > 8 }">
            <svg
              v-if="toolSegs.length"
              class="popup-palette-tool-ring"
              :viewBox="`0 0 ${POPUP_SIZE} ${POPUP_SIZE}`"
              :width="POPUP_SIZE"
              :height="POPUP_SIZE"
            >
              <template v-for="seg in toolSegs" :key="seg.slot">
                <path
                  :d="seg.d"
                  class="popup-palette-tool-seg"
                  :class="{ 'is-active': seg.active }"
                  role="button"
                  tabindex="0"
                  :aria-label="seg.label"
                  :aria-pressed="seg.active"
                  @pointerdown.prevent
                  @click.stop="choose(seg.id)"
                  @keydown="onSegKey($event, seg.id)"
                />
                <line
                  class="popup-palette-tool-cut"
                  :x1="seg.cut.x1"
                  :y1="seg.cut.y1"
                  :x2="seg.cut.x2"
                  :y2="seg.cut.y2"
                />
                <BrushArcStroke
                  v-if="seg.brush"
                  :cx="CENTER"
                  :cy="CENTER"
                  :radius="seg.radius"
                  :start="seg.start"
                  :end="seg.end"
                  :preset-id="seg.presetId"
                  :ring="TOOL_OUTER - TOOL_INNER"
                  :active="seg.active"
                />
              </template>
            </svg>
            <span
              v-for="seg in toolSegs"
              v-show="!seg.brush"
              :key="`glyph-${seg.slot}`"
              class="popup-palette-tool-glyph"
              :class="{ 'is-active': seg.active }"
              :style="{ left: `${seg.glyph.x}px`, top: `${seg.glyph.y}px` }"
              v-html="seg.glyph.icon"
            ></span>
          </div>
          <div
            class="popup-palette-picker is-compact"
            :class="{
              'is-picker-square': popupShape === 'square',
              'is-picker-round': popupShape === 'circle' || popupShape === 'triangle',
            }"
          >
            <ColorPickerSurface :bridge="bridge" compact layout="plain" :popup-shape="popupShape" />
          </div>
        </div>
        <div class="popup-palette-fg-bg">
          <div class="popup-palette-fg-bg-inner">
            <button
              type="button"
              class="popup-palette-color-swatch popup-palette-bg-swatch"
              :class="{ 'is-active': snap.activeSlot === 'bg' }"
              :style="{ background: snap.background }"
              title="背景色"
              @click.stop="selectSlot('bg')"
            ></button>
            <button
              type="button"
              class="popup-palette-color-swatch popup-palette-fg-swatch"
              :class="{ 'is-active': snap.activeSlot === 'fg' }"
              :style="{ background: snap.foreground }"
              title="主色"
              @click.stop="selectSlot('fg')"
            ></button>
          </div>
        </div>
      </div>
    </div>
    </Transition>
  </Teleport>
</template>
