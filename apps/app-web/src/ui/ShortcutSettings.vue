<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
/**
 * Desktop shortcut page: two chords per action, per-row reset, reset-all,
 * and JSON import/export. Capture listens on window so the settings dialog
 * does not treat Escape as a close while a slot is waiting for a chord.
 */
import { UI_BTN_CLASS } from "./ui-tw";
import {
  SETTINGS_SECTION_TEXT_CLASS,
  SETTINGS_SECTION_TITLE_CLASS,
  SHORTCUT_BIND_CLASS,
  SHORTCUT_CATEGORY_CLASS,
  SHORTCUT_FILE_CLASS,
  SHORTCUT_LABEL_CLASS,
  SHORTCUT_MESSAGE_CLASS,
  SHORTCUT_RESET_CLASS,
  SHORTCUT_ROW_CLASS,
  SHORTCUT_TOOLBAR_CLASS,
} from "./settings-tw";
import { onBeforeUnmount, ref } from "vue";
import {
  SHORTCUT_ACTIONS,
  SHORTCUT_CATEGORIES,
  chordFromKeyboardEvent,
  chordFromMouseEvent,
  chordFromWheelEvent,
  exportShortcutJson,
  formatChord,
  importShortcutJson,
  resetAllShortcuts,
  resetShortcutAction,
  setShortcutSlot,
  shortcutBindings,
  type ShortcutChord,
} from "../input/shortcut-map";
import { saveBlobAs } from "../util/download";
import type { BoardBridge } from "../board/board-ui";
import PopupSlotSettings from "./PopupSlotSettings.vue";

const props = defineProps<{ bridge?: BoardBridge }>();

const capturing = ref<{ id: string; slot: 0 | 1 } | null>(null);
const message = ref("");
const fileInput = ref<HTMLInputElement | null>(null);

/** Stops a capture and drops the window listeners. */
function stopCapture(): void {
  capturing.value = null;
  window.removeEventListener("keydown", onCaptureKey, true);
  window.removeEventListener("pointerdown", onCapturePointer, true);
  window.removeEventListener("wheel", onCaptureWheel, true);
  window.removeEventListener("contextmenu", onCaptureMenu, true);
}

/**
 * Listens for the next key, left/right button, or wheel notch.
 * The starting click is not itself a chord: listeners attach on the next turn.
 */
function startCapture(id: string, slot: 0 | 1): void {
  if (capturing.value?.id === id && capturing.value.slot === slot) {
    stopCapture();
    return;
  }
  stopCapture();
  message.value = "";
  window.setTimeout(() => {
    capturing.value = { id, slot };
    window.addEventListener("keydown", onCaptureKey, true);
    window.addEventListener("pointerdown", onCapturePointer, true);
    window.addEventListener("wheel", onCaptureWheel, true);
    window.addEventListener("contextmenu", onCaptureMenu, true);
  }, 0);
}

/** Stores a captured chord, or shows which action already owns it. */
function commit(chord: ShortcutChord | null): void {
  const current = capturing.value;
  if (!current) return;
  stopCapture();
  if (!chord) return;
  const conflict = setShortcutSlot(current.id, current.slot, chord);
  message.value = conflict ? `这个快捷键已经用于「${conflict}」` : "";
}

/** Escape cancels. Backspace clears the slot. Any other key is stored. */
function onCaptureKey(event: KeyboardEvent): void {
  event.preventDefault();
  event.stopPropagation();
  if (event.key === "Escape") {
    stopCapture();
    return;
  }
  if (event.key === "Backspace" && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
    const current = capturing.value;
    stopCapture();
    if (current) setShortcutSlot(current.id, current.slot, null);
    return;
  }
  const chord = chordFromKeyboardEvent(event);
  if (!chord) return;
  commit(chord);
}

/** Records a left or right click. Middle button is not a shortcut. */
function onCapturePointer(event: PointerEvent): void {
  if (event.button !== 0 && event.button !== 2) return;
  event.preventDefault();
  event.stopPropagation();
  commit(chordFromMouseEvent(event));
}

/** Records one wheel notch, including its modifiers. */
function onCaptureWheel(event: WheelEvent): void {
  event.preventDefault();
  event.stopPropagation();
  commit(chordFromWheelEvent(event));
}

/** Keeps the browser menu off the screen while a mouse chord is being captured. */
function onCaptureMenu(event: Event): void {
  event.preventDefault();
  event.stopPropagation();
}

/** Label for one of the two slots, or the capture prompt. */
function slotLabel(id: string, slot: number): string {
  if (capturing.value?.id === id && capturing.value.slot === slot) return "请按键…";
  const index = slot === 0 ? 0 : 1;
  return formatChord(shortcutBindings[id]?.[index] ?? null);
}

/** Restores one action and clears the status line. */
function onResetAction(id: string): void {
  stopCapture();
  resetShortcutAction(id);
  message.value = "";
}

/** Restores the whole page to the Krita-aligned defaults. */
function onResetAll(): void {
  stopCapture();
  resetAllShortcuts();
  message.value = "已恢复默认键位";
}

/** Downloads the current map as JSON. */
function onExport(): void {
  stopCapture();
  const blob = new Blob([exportShortcutJson()], { type: "application/json" });
  void saveBlobAs(blob, "hcp-shortcuts.json", {
    description: "HCP 键位",
    mime: "application/json",
    extension: ".json",
  });
}

/** Opens the file picker for a previously exported map. */
function onImportClick(): void {
  stopCapture();
  fileInput.value?.click();
}

/** Reads the chosen JSON file and replaces the current map. */
async function onImportFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  const error = importShortcutJson(await file.text());
  message.value = error ?? "已导入键位";
}

onBeforeUnmount(stopCapture);
</script>

<template>
  <section class="settings-section shortcut-settings">
    <h3 :class="SETTINGS_SECTION_TITLE_CLASS">快捷键</h3>
    <p :class="SETTINGS_SECTION_TEXT_CLASS">
      每个操作可以设两组。点一个键位后按下单键、组合键、滚轮或鼠标左右键。捕获时 Backspace 清除这一组，Esc 取消。左键会代替在画布上绘画。呼出轮盘默认是右键。
    </p>
    <div :class="SHORTCUT_TOOLBAR_CLASS">
      <button type="button" :class="UI_BTN_CLASS" @click="onResetAll">全部重置</button>
      <button type="button" :class="UI_BTN_CLASS" @click="onImportClick">导入</button>
      <button type="button" :class="UI_BTN_CLASS" @click="onExport">导出</button>
      <input
        ref="fileInput"
        :class="SHORTCUT_FILE_CLASS"
        type="file"
        accept="application/json,.json"
        @change="onImportFile"
      />
    </div>
    <p v-if="message" :class="SHORTCUT_MESSAGE_CLASS" role="status">{{ message }}</p>
    <template v-for="category in SHORTCUT_CATEGORIES" :key="category.id">
      <h4 :class="SHORTCUT_CATEGORY_CLASS">{{ category.label }}</h4>
      <div
        v-for="action in SHORTCUT_ACTIONS.filter((item) => item.category === category.id)"
        :key="action.id"
        :class="SHORTCUT_ROW_CLASS"
      >
        <span :class="SHORTCUT_LABEL_CLASS">{{ action.label }}</span>
        <button
          v-for="slot in [0, 1]"
          :key="slot"
          type="button"
          :class="[SHORTCUT_BIND_CLASS, { 'is-capturing': capturing?.id === action.id && capturing.slot === slot }]"
          :aria-label="`${action.label} 快捷键 ${slot + 1}`"
          @click="startCapture(action.id, slot === 0 ? 0 : 1)"
        >
          {{ slotLabel(action.id, slot) }}
        </button>
        <button type="button" :class="[UI_BTN_CLASS, SHORTCUT_RESET_CLASS]" :aria-label="`重置${action.label}`" @click="onResetAction(action.id)">
          重置
        </button>
      </div>
    </template>
    <PopupSlotSettings :bridge="props.bridge" />
  </section>
</template>
