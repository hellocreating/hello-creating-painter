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
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { watchChrome } from "../platform";
import { iconHtml } from "../icons";
import { complementHex } from "./color-math";
import {
  COLOR_PICKER_MODES,
  modeLabel,
  type ColorPickerMode,
} from "./color-settings";
import type { BoardBridge } from "../board/board-ui";
import ColorPairSwatches from "./ColorPairSwatches.vue";
import ColorPickerPanel from "./ColorPickerPanel.vue";

const props = defineProps<{ bridge: BoardBridge }>();

const open = ref(false);
const puckEl = ref<HTMLButtonElement>();
const sheetEl = ref<HTMLElement>();

const snap = computed(() => props.bridge.ui.colorPair);
/** Complementary of the active slot colour (Sketchbook-style chip). */
const complement = computed(() => complementHex(snap.value.activeColor));

/** Applies a new open state, paints aria, and tells the controller. */
function setOpen(next: boolean): void {
  if (open.value === next) return;
  open.value = next;
  props.bridge.hooks.onMobilePaletteChange?.(next);
}

/** Puck tap toggles the sheet and never bubbles into the canvas gestures. */
function onPuckClick(event: MouseEvent): void {
  event.preventDefault();
  event.stopPropagation();
  setOpen(!open.value);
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

/** Any tap outside the sheet and puck collapses the floater. */
const onDocPointerDown = (event: PointerEvent): void => {
  if (!open.value) return;
  const target = event.target as Node | null;
  if (target && (sheetEl.value?.contains(target) || puckEl.value?.contains(target))) return;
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
  // Widening back to the side docks hides this sheet; drop the open state.
  unwatchChrome = watchChrome((chrome) => {
    if (chrome === "dock") setOpen(false);
  });
  props.bridge.apis.mobilePalette = {
    open: () => setOpen(true),
    close: () => setOpen(false),
    toggle: () => setOpen(!open.value),
    isOpen: () => open.value,
  };
});

onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", onDocPointerDown, true);
  document.removeEventListener("keydown", onDocKey, true);
  unwatchChrome?.();
  props.bridge.apis.mobilePalette = undefined;
});
</script>

<template>
  <div id="mobilePalette" class="mobile-palette" :class="{ 'is-open': open }">
    <div
      id="mobilePaletteSheet"
      ref="sheetEl"
      class="mobile-palette-sheet ui-expand is-sheet"
      role="dialog"
      aria-label="调色板"
      :aria-hidden="!open"
      :data-expand="open ? 'open' : 'closed'"
      @click.stop
    >
      <header class="mobile-palette-head">
        <select
          id="mobileColorModeSelect"
          class="color-mode-select mobile-palette-mode"
          aria-label="取色模式"
          :value="bridge.ui.pickerMode"
          @change="onPickerModeSelect"
        >
          <option v-for="m in COLOR_PICKER_MODES" :key="m" :value="m">{{ modeLabel(m) }}</option>
        </select>
        <button type="button" class="mobile-palette-close" data-mobile-palette-close aria-label="收起调色板" @click="setOpen(false)">
          <span class="mobile-palette-close-icon" v-html="iconHtml('arrow_downward')"></span>
        </button>
      </header>

      <!-- Sketchbook-style: large pair + complement + history (no caption chrome). -->
      <div class="mobile-palette-hero">
        <div class="mobile-palette-hero-pair">
          <ColorPairSwatches :bridge="bridge" />
        </div>
        <div class="mobile-palette-hero-side">
          <button
            type="button"
            class="mobile-palette-complement"
            :style="{ background: complement }"
            :title="`互补色 ${complement}`"
            :aria-label="`互补色 ${complement}`"
            @click="onPickComplement"
          >
            <span class="mobile-palette-complement-label">互补色</span>
          </button>
          <div class="mobile-palette-history" aria-label="以前的颜色">
            <button
              v-for="hex in bridge.ui.recentColors"
              :key="hex"
              type="button"
              class="mobile-palette-history-swatch"
              :style="{ background: hex }"
              :title="hex"
              :aria-label="hex"
              @click="onPickRecent(hex)"
            ></button>
          </div>
        </div>
      </div>

      <div id="mobileColorPickerMount"><ColorPickerPanel :bridge="bridge" compact /></div>
    </div>
    <button
      type="button"
      id="mobilePalettePuck"
      ref="puckEl"
      class="mobile-palette-puck"
      aria-label="调色板"
      :aria-expanded="open"
      aria-controls="mobilePaletteSheet"
      :style="{ '--chip-fg': snap.foreground, '--chip-bg': snap.background }"
      @click="onPuckClick"
    >
      <span class="mobile-palette-chip" aria-hidden="true"><span class="mobile-palette-chip-fg"></span></span>
      <span class="mobile-palette-puck-caret" v-html="iconHtml('arrow_drop_down')"></span>
    </button>
  </div>
</template>
