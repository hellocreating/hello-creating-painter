<!--
SPDX-FileCopyrightText: 2026 baitang_bt
SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>

SPDX-License-Identifier: MPL-2.0
-->

<!--
  Three canvas corners (top-left, bottom-left, bottom-right) that the user
  fills from 设置 → 自定义布局. An empty corner stays hidden while painting.
  The top-left corner starts as undo.
-->
<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { iconHtml } from "../icons";
import {
  CANVAS_CORNER_CLASS,
  CANVAS_CORNER_ICON_CLASS,
  CANVAS_CORNER_LABEL_CLASS,
  CORNER_PICKER_BACKDROP_CLASS,
  CORNER_PICKER_CLASS,
  CORNER_PICKER_TITLE_CLASS,
} from "./layout-edit-tw";
import { shellScale } from "../shell-scale";
import type { BoardBridge } from "./board-ui";
import { pluginCommandAvailable, pluginCommandId, pluginCommands } from "../plugins/plugin-state";
import { runPluginCommand } from "../plugins/plugin-bridge";
import { notePluginPopupAnchor } from "../plugins/plugin-panel";

const props = defineProps<{ bridge: BoardBridge }>();

const STORAGE_KEY = "hcp-canvas-corners-v1";

type CornerId = "topLeft" | "bottomLeft" | "bottomRight";
type CornerAction = string;

const CORNERS: { id: CornerId; label: string }[] = [
  { id: "topLeft", label: "左上角" },
  { id: "bottomLeft", label: "左下角" },
  { id: "bottomRight", label: "右下角" },
];

const ACTIONS: { id: CornerAction; label: string; icon: string }[] = [
  { id: "undo", label: "撤销", icon: "undo" },
  { id: "redo", label: "重做", icon: "redo" },
  { id: "toggleEraser", label: "切换橡皮/笔", icon: "ink_eraser" },
];

/** True when a stored string is a built-in action or a plugin command slot. */
function isAction(value: unknown): value is CornerAction {
  return typeof value === "string" && (ACTIONS.some((action) => action.id === value) || value.startsWith("plugin:"));
}

/** First-run arrangement: undo at the top-left, the other corners empty. */
function defaultSlots(): Record<CornerId, CornerAction | null> {
  return { topLeft: "undo", bottomLeft: null, bottomRight: null };
}

/** Reads a saved arrangement. A missing or broken file keeps the default. */
function loadSlots(): Record<CornerId, CornerAction | null> {
  const slots = defaultSlots();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return slots;
    const parsed = JSON.parse(raw) as Partial<Record<CornerId, unknown>>;
    for (const corner of CORNERS) {
      const value = parsed[corner.id];
      slots[corner.id] = value == null ? null : isAction(value) ? value : null;
    }
    return slots;
  } catch {
    return slots;
  }
}

const slots = reactive(loadSlots());
/** Corner whose picker is open. Null while the dialog is closed. */
const pickerSlot = ref<CornerId | null>(null);
/** Picker panel, measured after it opens so it can sit beside the corner button. */
const pickerEl = ref<HTMLElement | null>(null);
/** Fixed position of the open picker. */
const pickerStyle = ref({ left: "0px", top: "0px" });
/** False until the first placement, so the panel does not flash at the origin. */
const pickerPlaced = ref(false);
/** Corner button that opened the picker. */
let pickerAnchor: HTMLElement | null = null;
const PICKER_GAP = 8;

/** Writes the three corners. Private mode keeps them until the tab closes. */
function saveSlots(): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(slots));
  } catch {
    // The in-memory choice still applies until reload.
  }
}

/** Label and icon for a filled corner. */
function actionOf(id: CornerAction): { label: string; icon: string } {
  const action = ACTIONS.find((item) => item.id === id);
  if (action) return action;
  const commandId = pluginCommandId(id);
  const command = pluginCommands.value.find((item) => item.id === commandId);
  if (command) return { label: `${command.pluginName} · ${command.title}`, icon: "extension" };
  return { label: "功能", icon: "add" };
}

/** True when this corner should be on screen. A disabled plugin hides its bound corner while painting. */
function visible(id: CornerId): boolean {
  if (props.bridge.ui.layoutEdit) return true;
  const slot = slots[id];
  if (slot == null) return false;
  const commandId = pluginCommandId(slot);
  if (!commandId) return true;
  return pluginCommandAvailable(commandId);
}

/** True when the bound plugin command is currently enabled. */
function cornerEnabled(id: CornerId): boolean {
  const commandId = pluginCommandId(slots[id]);
  if (!commandId) return true;
  return pluginCommands.value.find((item) => item.id === commandId)?.enabled !== false;
}

/** Runs the filled action. A plugin command also anchors the next popup to this corner. Layout edit opens the picker instead. */
function onPointerDown(id: CornerId, event: PointerEvent): void {
  if (event.button !== 0) return;
  if (props.bridge.ui.layoutEdit) return;
  event.preventDefault();
  const action = slots[id];
  if (action === "undo") props.bridge.actions.undo?.();
  else if (action === "redo") props.bridge.actions.redo?.();
  else if (action === "toggleEraser") props.bridge.actions.toggleBrushEraser?.();
  else {
    const commandId = pluginCommandId(action);
    const command = pluginCommands.value.find((item) => item.id === commandId);
    if (command?.enabled) {
      notePluginPopupAnchor(event.currentTarget as HTMLElement);
      void runPluginCommand(command.pluginId, command.id);
    }
  }
}

/** Opens the function picker for one corner while layout edit is on. */
function onClick(id: CornerId, event: MouseEvent): void {
  if (!props.bridge.ui.layoutEdit) return;
  pickerAnchor = event.currentTarget as HTMLElement;
  pickerPlaced.value = false;
  pickerSlot.value = id;
  void placePicker();
}

/**
 * Places the function picker beside the corner button that opened it.
 * Left corners open to the right, the right corner opens to the left, and the
 * panel stays inside the window if that side has no room.
 */
async function placePicker(): Promise<void> {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await nextTick();
    const anchor = pickerAnchor;
    const el = pickerEl.value;
    const slot = pickerSlot.value;
    if (!anchor || !el || !slot) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      continue;
    }
    // Fixed coordinates are pre-scale CSS px; getBoundingClientRect is visual.
    const inv = 1 / shellScale();
    const rect = anchor.getBoundingClientRect();
    const anchorLeft = rect.left * inv;
    const anchorRight = rect.right * inv;
    const anchorTop = rect.top * inv;
    const anchorBottom = rect.bottom * inv;
    const width = el.offsetWidth;
    const height = el.offsetHeight;
    const viewW = window.innerWidth * inv;
    const viewH = window.innerHeight * inv;
    const preferLeft = slot === "bottomRight";
    let left = preferLeft ? anchorLeft - PICKER_GAP - width : anchorRight + PICKER_GAP;
    const fits = left >= PICKER_GAP && left + width <= viewW - PICKER_GAP;
    if (!fits) {
      left = preferLeft ? anchorRight + PICKER_GAP : anchorLeft - PICKER_GAP - width;
    }
    left = Math.max(PICKER_GAP, Math.min(left, viewW - width - PICKER_GAP));
    let top = slot === "topLeft" ? anchorTop : anchorBottom - height;
    top = Math.max(PICKER_GAP, Math.min(top, viewH - height - PICKER_GAP));
    pickerStyle.value = { left: `${Math.round(left)}px`, top: `${Math.round(top)}px` };
    pickerPlaced.value = true;
    return;
  }
}

/** Keeps an open picker beside its corner button after the window changes size. */
function onViewportChange(): void {
  if (!pickerSlot.value) return;
  // Shell scale updates on the same resize; place after that write lands.
  requestAnimationFrame(() => {
    if (pickerSlot.value) void placePicker();
  });
}

/** Closes the function picker without changing the corner. */
function closePicker(): void {
  pickerSlot.value = null;
  pickerAnchor = null;
  pickerPlaced.value = false;
}

/** Stores the chosen function and closes the picker. */
function assign(action: CornerAction | null): void {
  const id = pickerSlot.value;
  if (!id) return;
  slots[id] = action;
  saveSlots();
  closePicker();
}

/** Resets all three canvas corners back to default slots when layout reset fires. */
function onLayoutReset(): void {
  const defaults = defaultSlots();
  for (const corner of CORNERS) {
    slots[corner.id] = defaults[corner.id];
  }
  saveSlots();
  closePicker();
}

watch(pickerSlot, (slot) => {
  if (slot) window.addEventListener("resize", onViewportChange);
  else window.removeEventListener("resize", onViewportChange);
});

onMounted(() => {
  window.addEventListener("hcp:layout-reset", onLayoutReset);
});

onBeforeUnmount(() => {
  window.removeEventListener("resize", onViewportChange);
  window.removeEventListener("hcp:layout-reset", onLayoutReset);
});
</script>

<template>
  <button
    v-for="corner in CORNERS"
    v-show="visible(corner.id)"
    :key="corner.id"
    type="button"
    :class="[
      CANVAS_CORNER_CLASS,
      `is-${corner.id.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`,
      {
        'is-empty': slots[corner.id] == null,
        'is-disabled': !cornerEnabled(corner.id),
        'opacity-[0.45]': !cornerEnabled(corner.id),
      },
    ]"
    :disabled="!props.bridge.ui.layoutEdit && !cornerEnabled(corner.id)"
    :aria-label="slots[corner.id] ? actionOf(slots[corner.id]!).label : `为${corner.label}选择功能`"
    :data-tooltip="slots[corner.id] ? actionOf(slots[corner.id]!).label : corner.label"
    @pointerdown="onPointerDown(corner.id, $event)"
    @click="onClick(corner.id, $event)"
  >
    <span
      :class="CANVAS_CORNER_ICON_CLASS"
      v-html="iconHtml(slots[corner.id] ? actionOf(slots[corner.id]!).icon : 'add')"
    ></span>
    <span v-if="props.bridge.ui.layoutEdit" :class="CANVAS_CORNER_LABEL_CLASS">
      {{ corner.label }} · {{ slots[corner.id] ? actionOf(slots[corner.id]!).label : "添加快捷" }} ▾
    </span>
  </button>
  <Teleport to="body">
    <div v-if="pickerSlot" :class="CORNER_PICKER_BACKDROP_CLASS" @click="closePicker">
      <div
        ref="pickerEl"
        :class="[CORNER_PICKER_CLASS, { 'is-placed': pickerPlaced }]"
        :style="pickerStyle"
        role="dialog"
        aria-modal="true"
        aria-label="选择功能"
        @click.stop
      >
        <p :class="CORNER_PICKER_TITLE_CLASS">{{ CORNERS.find((corner) => corner.id === pickerSlot)?.label }}</p>
        <button
          v-for="action in ACTIONS"
          :key="action.id"
          type="button"
          class="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border-0 px-2.5 py-2 text-left text-[var(--ui-text)] hover:bg-[var(--ui-panel-2)]"
          :class="slots[pickerSlot] === action.id ? 'bg-[var(--ui-panel-2)] font-medium' : 'bg-transparent'"
          @click="assign(action.id)"
        >
          <span class="flex items-center gap-2">
            <span v-html="iconHtml(action.icon)"></span><span>{{ action.label }}</span>
          </span>
          <span v-if="slots[pickerSlot] === action.id" class="text-[var(--ui-accent)]" v-html="iconHtml('check')"></span>
        </button>
        <button
          v-for="command in pluginCommands"
          :key="command.id"
          type="button"
          class="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border-0 px-2.5 py-2 text-left text-[var(--ui-text)] hover:bg-[var(--ui-panel-2)]"
          :class="slots[pickerSlot] === `plugin:${command.id}` ? 'bg-[var(--ui-panel-2)] font-medium' : 'bg-transparent'"
          @click="assign(`plugin:${command.id}`)"
        >
          <span class="flex items-center gap-2">
            <span v-html="iconHtml('extension')"></span><span>{{ command.pluginName }} · {{ command.title }}</span>
          </span>
          <span v-if="slots[pickerSlot] === `plugin:${command.id}`" class="text-[var(--ui-accent)]" v-html="iconHtml('check')"></span>
        </button>
        <button
          type="button"
          class="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border-0 px-2.5 py-2 text-left text-[var(--ui-text)] hover:bg-[var(--ui-panel-2)]"
          :class="slots[pickerSlot] == null ? 'bg-[var(--ui-panel-2)] font-medium' : 'bg-transparent'"
          @click="assign(null)"
        >
          <span class="flex items-center gap-2">
            <span v-html="iconHtml('close')"></span><span>不使用</span>
          </span>
          <span v-if="slots[pickerSlot] == null" class="text-[var(--ui-accent)]" v-html="iconHtml('check')"></span>
        </button>
      </div>
    </div>
  </Teleport>
</template>
