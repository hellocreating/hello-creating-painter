<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
/**
 * Appearance control for the shared impression color. The swatch opens the
 * same picker as the board (HSV, wheel, RGB, HSL) without changing paint color.
 */
import { UI_BTN_CLASS } from "./ui-tw";
import {
  ACCENT_PICKER_CLASS,
  ACCENT_PICKER_MODE_CLASS,
  ACCENT_SETTINGS_SWATCH_CLASS,
  SETTINGS_FIELD_CLASS,
  SETTINGS_FIELD_LABEL_CLASS,
  SETTINGS_SECTION_TEXT_CLASS,
  SETTINGS_SECTION_TITLE_CLASS,
} from "./settings-tw";
import { nextTick, onBeforeUnmount, onMounted, reactive, ref } from "vue";
import ColorPickerPanel from "../color/ColorPickerPanel.vue";
import type { ColorPickerHost } from "../color/color-picker-host";
import {
  COLOR_PICKER_MODES,
  loadMode,
  modeLabel,
  saveMode,
  type ColorPickerMode,
} from "../color/color-settings";
import type { BoardBridge } from "../board/board-ui";
import {
  getAccentColor,
  getSavedAccentColor,
  resetAccentColor,
  setAccentColor,
} from "./accent-color";

const props = defineProps<{ bridge?: BoardBridge }>();

const color = ref("#3d8eff");
const custom = ref(false);
const open = ref(false);
const swatchEl = ref<HTMLButtonElement | null>(null);
const panelEl = ref<HTMLElement | null>(null);
const panelStyle = ref({ top: "0px", left: "0px" });

/** Isolated picker state. Paint color and board recents stay untouched. */
const host: ColorPickerHost = reactive({
  ui: {
    pickerMode: loadMode("hsv"),
    colorPair: { activeColor: "#3d8eff" },
    recentColors: [] as string[],
  },
  actions: {
    color: {
      pick: (hex: string) => applyPick(hex),
      commit: (hex: string) => rememberPick(hex),
      pickRecent: (hex: string) => {
        applyPick(hex);
        rememberPick(hex);
      },
      clearRecent: () => {
        host.ui.recentColors = [];
      },
    },
  },
});

/** Reloads the swatch from the color currently painted on the page. */
function syncFromPage(): void {
  color.value = getAccentColor();
  custom.value = getSavedAccentColor() !== null;
  host.ui.colorPair.activeColor = color.value;
}

/** Writes a live pick into the accent and the local picker host. */
function applyPick(hex: string): void {
  setAccentColor(hex);
  host.ui.colorPair.activeColor = hex;
  color.value = hex;
  custom.value = true;
}

/** Remembers a settled accent color in this picker's own recent list. */
function rememberPick(hex: string): void {
  applyPick(hex);
  const next = [hex, ...host.ui.recentColors.filter((item) => item !== hex)];
  host.ui.recentColors = next.slice(0, 12);
}

/** Returns both themes to their default blue impression color. */
function onReset(): void {
  resetAccentColor();
  syncFromPage();
}

/** Switches the accent picker mode and keeps the board picker on the same mode. */
function onModeChange(event: Event): void {
  const value = (event.target as HTMLSelectElement).value;
  const mode = COLOR_PICKER_MODES.includes(value as ColorPickerMode)
    ? (value as ColorPickerMode)
    : "hsv";
  host.ui.pickerMode = mode;
  saveMode(mode);
  props.bridge?.actions.color?.setMode(mode);
}

/** Places the picker beside the swatch, flipping up when the viewport is short. */
function placePanel(): void {
  const swatch = swatchEl.value;
  const panel = panelEl.value;
  if (!swatch || !panel) return;
  const rect = swatch.getBoundingClientRect();
  const width = panel.offsetWidth;
  const height = panel.offsetHeight;
  const left = Math.min(Math.max(8, rect.left), window.innerWidth - width - 8);
  const below = rect.bottom + 8;
  const top = below + height > window.innerHeight - 8 ? Math.max(8, rect.top - height - 8) : below;
  panelStyle.value = { top: `${top}px`, left: `${left}px` };
}

/** Opens the board-style picker on the current impression color. */
async function openPicker(): Promise<void> {
  host.ui.pickerMode = props.bridge?.ui.pickerMode ?? loadMode("hsv");
  host.ui.colorPair.activeColor = getAccentColor();
  open.value = true;
  await nextTick();
  placePanel();
}

/** Closes the picker without changing the saved accent. */
function closePicker(): void {
  open.value = false;
}

/** Closes the picker when the press lands outside the swatch and the panel. */
function onPointerDown(event: PointerEvent): void {
  if (!open.value) return;
  const target = event.target as Node;
  if (panelEl.value?.contains(target) || swatchEl.value?.contains(target)) return;
  closePicker();
}

/** Escape closes the picker first so the settings dialog stays open. */
function onKeyDown(event: KeyboardEvent): void {
  if (!open.value || event.key !== "Escape") return;
  event.stopPropagation();
  closePicker();
}

onMounted(() => {
  syncFromPage();
  window.addEventListener("hcp-accent", syncFromPage);
  window.addEventListener("pointerdown", onPointerDown, true);
  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("resize", placePanel);
});

onBeforeUnmount(() => {
  window.removeEventListener("hcp-accent", syncFromPage);
  window.removeEventListener("pointerdown", onPointerDown, true);
  window.removeEventListener("keydown", onKeyDown, true);
  window.removeEventListener("resize", placePanel);
});
</script>

<template>
  <h3 :class="SETTINGS_SECTION_TITLE_CLASS">调整印象色</h3>
  <p :class="SETTINGS_SECTION_TEXT_CLASS">
    替换现在的蓝色印象色。深色和浅色共用，选择会记住。
  </p>
  <div :class="[SETTINGS_FIELD_CLASS, 'accent-settings']">
    <span :class="SETTINGS_FIELD_LABEL_CLASS">印象色</span>
    <button
      ref="swatchEl"
      type="button"
      :class="ACCENT_SETTINGS_SWATCH_CLASS"
      :style="{ background: color }"
      aria-label="调整印象色"
      :aria-expanded="open"
      @click="openPicker"
    ></button>
    <button type="button" :class="[UI_BTN_CLASS, '!rounded-[8px]']" :disabled="!custom" @click="onReset">恢复默认</button>
  </div>
  <Teleport to="body">
    <div
      v-if="open"
      ref="panelEl"
      :class="ACCENT_PICKER_CLASS"
      role="dialog"
      aria-label="调整印象色"
      :style="panelStyle"
      @pointerdown.stop
    >
      <label :class="ACCENT_PICKER_MODE_CLASS">
        <span>模式</span>
        <select
          class="color-mode-select flex-1 min-w-0"
          aria-label="取色模式"
          :value="host.ui.pickerMode"
          @change="onModeChange"
        >
          <option v-for="mode in COLOR_PICKER_MODES" :key="mode" :value="mode">{{ modeLabel(mode) }}</option>
        </select>
      </label>
      <ColorPickerPanel :bridge="host" compact />
    </div>
  </Teleport>
</template>
