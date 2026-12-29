<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<!--
  Vue port of mobile-palette.ts plus its markup: the Sketchbook-style colour
  puck floating over the canvas that expands into the palette sheet. Open
  state is local; the controller steers it via bridge.apis.mobilePalette and
  runs mutual exclusion (layer drawer, tool menu) through the change hook.
  Visibility itself follows `data-chrome` in styles.css, as before.

  Sheet chrome follows Sketchbook (large active swatch + complement + history)
  with Huashijie-style thin circular channel thumbs on ColorPickerSurface.
-->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import {
  BOARD_POPOVER_OPEN_EVENT,
  notifyBoardPopoverOpen,
  type BoardPopoverId,
} from "../ui/popover-surface-tw";
import { watchChrome } from "../platform";
import { iconHtml } from "../icons";
import { MOBILE_PALETTE_TOLERANCE_OFFSET_CLASS } from "../board/canvas-bars-tw";
import { shellScale } from "../shell-scale";
import { complementHex } from "./color-math";
import {
  COLOR_PICKER_MODES,
  modeLabel,
  type ColorPickerMode,
} from "./color-settings";
import type { BoardBridge, MobilePaletteSide } from "../board/board-ui";
import ColorPairSwatches from "./ColorPairSwatches.vue";
import ColorPickerPanel from "./ColorPickerPanel.vue";
import { EXPAND_SHEET_CLASS } from "../ui/expand-motion-tw";
import {
  MOBILE_PALETTE_CARET_CLASS,
  MOBILE_PALETTE_CHIP_CLASS,
  MOBILE_PALETTE_CHIP_FG_CLASS,
  MOBILE_PALETTE_CLASS,
  MOBILE_PALETTE_CLOSE_CLASS,
  MOBILE_PALETTE_CLOSE_ICON_CLASS,
  MOBILE_PALETTE_COMPLEMENT_CLASS,
  MOBILE_PALETTE_COMPLEMENT_LABEL_CLASS,
  MOBILE_PALETTE_HEAD_CLASS,
  MOBILE_PALETTE_HERO_CLASS,
  MOBILE_PALETTE_HERO_PAIR_CLASS,
  MOBILE_PALETTE_HERO_SIDE_CLASS,
  MOBILE_PALETTE_HISTORY_CLASS,
  MOBILE_PALETTE_HISTORY_SWATCH_CLASS,
  MOBILE_PALETTE_MODE_CLASS,
  MOBILE_PALETTE_PUCK_CLASS,
  MOBILE_PALETTE_SHEET_CLASS,
  MOBILE_PICKER_MOUNT_CLASS,
} from "./mobile-palette-tw";

const props = defineProps<{ bridge: BoardBridge }>();

const open = ref(false);
/** Right is the puck. Left is the rail colour button, beside the tool rail. */
const side = ref<MobilePaletteSide>("right");
const puckEl = ref<HTMLButtonElement>();
const sheetEl = ref<HTMLElement>();

const snap = computed(() => props.bridge.ui.colorPair);
/** Complementary of the active slot colour (Sketchbook-style chip). */
const complement = computed(() => complementHex(snap.value.activeColor));

/** Gap between the tool rail and a left-side palette sheet. */
const RAIL_GAP_PX = 8;

/**
 * Places a left-side sheet just to the right of the tool rail, vertically
 * centered on the rail and clamped inside the canvas column. Right-side
 * sheets keep the stylesheet anchor under the puck.
 */
function placeSheet(): void {
  const sheet = sheetEl.value;
  if (!sheet) return;
  if (side.value !== "left" || !open.value) {
    sheet.style.left = "";
    sheet.style.top = "";
    sheet.style.right = "";
    return;
  }
  const dock = document.getElementById("dockLeft");
  const host = sheet.offsetParent instanceof HTMLElement ? sheet.offsetParent : sheet.parentElement;
  if (!dock || !host) return;
  const scale = shellScale();
  const dockRect = dock.getBoundingClientRect();
  const hostRect = host.getBoundingClientRect();
  const sheetRect = sheet.getBoundingClientRect();
  const margin = 8;
  let left = (dockRect.right - hostRect.left) / scale + RAIL_GAP_PX;
  const maxLeft = (hostRect.width / scale) - (sheetRect.width / scale) - margin;
  if (left > maxLeft) left = Math.max(margin, maxLeft);
  let top = (dockRect.top + dockRect.height / 2 - sheetRect.height / 2 - hostRect.top) / scale;
  const maxTop = (hostRect.height / scale) - (sheetRect.height / scale) - margin;
  top = Math.min(Math.max(margin, top), Math.max(margin, maxTop));
  sheet.style.right = "auto";
  sheet.style.left = `${Math.round(left)}px`;
  sheet.style.top = `${Math.round(top)}px`;
}

/** Applies a new open state, paints aria, and tells the controller. */
function setOpen(next: boolean, nextSide: MobilePaletteSide = side.value): void {
  const sideChanged = side.value !== nextSide;
  side.value = nextSide;
  if (open.value === next && !sideChanged) return;
  const opened = open.value !== next;
  open.value = next;
  if (opened && next) notifyBoardPopoverOpen("palette");
  if (opened) props.bridge.hooks.onMobilePaletteChange?.(next);
  if (next) void nextTick(placeSheet);
  else placeSheet();
}

/** Auto-closes the palette sheet when another top-right popover opens. */
function onPeerPopoverOpen(event: Event): void {
  const source = (event as CustomEvent<BoardPopoverId>).detail;
  if (source !== "palette" && open.value) setOpen(false);
}

/** Puck tap toggles the sheet on the right and never bubbles into the canvas gestures. */
function onPuckClick(event: MouseEvent): void {
  event.preventDefault();
  event.stopPropagation();
  if (open.value && side.value === "right") setOpen(false);
  else setOpen(true, "right");
}

/** Keeps a left-side sheet beside the rail after the window or rail size changes. */
function onViewportChange(): void {
  if (open.value) placeSheet();
}

/** Mode select mirrors bridge.ui.pickerMode; changes go through the action. */
function onPickerModeSelect(event: Event): void {
  const mode = (event.target as HTMLSelectElement).value as ColorPickerMode;
  props.bridge.actions.color?.setMode(mode);
}

/** Recent-color chips apply the swatch to the active slot. */
function onPickRecent(hex: string): void {
  props.bridge.actions.color?.pickRecent(hex);
}

/** Applies the complementary colour to the active slot. */
function onPickComplement(): void {
  const hex = complement.value;
  props.bridge.actions.color?.pick(hex);
  props.bridge.actions.color?.commit(hex);
}

/**
 * Any tap outside the sheet and puck collapses the floater. The rail colour
 * button is excluded so its own click can close a left-side sheet.
 */
const onDocPointerDown = (event: PointerEvent): void => {
  if (!open.value) return;
  const target = event.target;
  if (!(target instanceof Node)) return;
  if (sheetEl.value?.contains(target) || puckEl.value?.contains(target)) return;
  const el = target instanceof Element ? target : target.parentElement;
  if (el?.closest('[data-chrome-id="color"]')) return;
  setOpen(false);
};

/** Esc collapses the sheet before the popup palette / other Esc handlers. */
const onDocKey = (event: KeyboardEvent): void => {
  if (event.key !== "Escape" || !open.value) return;
  event.preventDefault();
  event.stopPropagation();
  setOpen(false);
  puckEl.value?.focus();
};

let unwatchChrome: (() => void) | null = null;

onMounted(() => {
  document.addEventListener("pointerdown", onDocPointerDown, true);
  document.addEventListener("keydown", onDocKey, true);
  window.addEventListener("resize", onViewportChange);
  window.addEventListener(BOARD_POPOVER_OPEN_EVENT, onPeerPopoverOpen);
  // Widening back to the side docks hides this sheet; drop the open state.
  unwatchChrome = watchChrome((chrome) => {
    if (chrome === "dock") setOpen(false);
  });
  props.bridge.apis.mobilePalette = {
    open: (nextSide = "right") => setOpen(true, nextSide),
    close: () => setOpen(false),
    toggle: () => {
      if (open.value) setOpen(false);
      else setOpen(true, "right");
    },
    isOpen: () => open.value,
    side: () => side.value,
  };
});

onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", onDocPointerDown, true);
  document.removeEventListener("keydown", onDocKey, true);
  window.removeEventListener("resize", onViewportChange);
  window.removeEventListener(BOARD_POPOVER_OPEN_EVENT, onPeerPopoverOpen);
  unwatchChrome?.();
  props.bridge.apis.mobilePalette = undefined;
});
</script>

<template>
  <div id="mobilePalette" :class="[MOBILE_PALETTE_CLASS, { 'is-open': open, 'is-left': side === 'left' }]">
    <div
      id="mobilePaletteSheet"
      ref="sheetEl"
      :class="[MOBILE_PALETTE_SHEET_CLASS, EXPAND_SHEET_CLASS, MOBILE_PALETTE_TOLERANCE_OFFSET_CLASS]"
      role="dialog"
      aria-label="调色板"
      :aria-hidden="!open"
      :data-expand="open ? 'open' : 'closed'"
      @click.stop
    >
      <header :class="MOBILE_PALETTE_HEAD_CLASS">
        <select
          id="mobileColorModeSelect"
          :class="MOBILE_PALETTE_MODE_CLASS"
          aria-label="取色模式"
          :value="bridge.ui.pickerMode"
          @change="onPickerModeSelect"
        >
          <option v-for="m in COLOR_PICKER_MODES" :key="m" :value="m">{{ modeLabel(m) }}</option>
        </select>
        <button type="button" :class="MOBILE_PALETTE_CLOSE_CLASS" data-mobile-palette-close aria-label="收起调色板" @click="setOpen(false)">
          <span :class="MOBILE_PALETTE_CLOSE_ICON_CLASS" v-html="iconHtml('arrow_downward')"></span>
        </button>
      </header>

      <!-- Sketchbook-style: large pair + complement + history (no caption chrome). -->
      <div :class="MOBILE_PALETTE_HERO_CLASS">
        <div :class="MOBILE_PALETTE_HERO_PAIR_CLASS">
          <ColorPairSwatches :bridge="bridge" />
        </div>
        <div :class="MOBILE_PALETTE_HERO_SIDE_CLASS">
          <button
            type="button"
            :class="MOBILE_PALETTE_COMPLEMENT_CLASS"
            :style="{ background: complement }"
            :title="`互补色 ${complement}`"
            :aria-label="`互补色 ${complement}`"
            @click="onPickComplement"
          >
            <span :class="MOBILE_PALETTE_COMPLEMENT_LABEL_CLASS">互补色</span>
          </button>
          <div :class="MOBILE_PALETTE_HISTORY_CLASS" aria-label="以前的颜色">
            <button
              v-for="hex in bridge.ui.recentColors"
              :key="hex"
              type="button"
              :class="MOBILE_PALETTE_HISTORY_SWATCH_CLASS"
              :style="{ background: hex }"
              :title="hex"
              :aria-label="hex"
              @click="onPickRecent(hex)"
            ></button>
          </div>
        </div>
      </div>

      <div id="mobileColorPickerMount" :class="MOBILE_PICKER_MOUNT_CLASS"><ColorPickerPanel :bridge="bridge" compact /></div>
    </div>
    <button
      type="button"
      id="mobilePalettePuck"
      ref="puckEl"
      :class="MOBILE_PALETTE_PUCK_CLASS"
      aria-label="调色板"
      :aria-expanded="open"
      aria-controls="mobilePaletteSheet"
      :style="{ '--chip-fg': snap.foreground, '--chip-bg': snap.background }"
      @click="onPuckClick"
    >
      <span :class="MOBILE_PALETTE_CHIP_CLASS" aria-hidden="true"><span :class="MOBILE_PALETTE_CHIP_FG_CLASS"></span></span>
      <span :class="MOBILE_PALETTE_CARET_CLASS" v-html="iconHtml('arrow_drop_down')"></span>
    </button>
  </div>
</template>
