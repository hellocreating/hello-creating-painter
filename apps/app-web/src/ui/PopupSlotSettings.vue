<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
/**
 * Desktop slot editor that uses the radial wheel itself. Left-click a sector
 * to open a picker beside it, drag a sector onto another to change order, and
 * keep between 1 and 10 sectors. Brush choices sit in a submenu under 画笔.
 */
import { POPUP_PALETTE_TOOL_ICON_CLASS, UI_BTN_CLASS } from "./ui-tw";
import { SETTINGS_SECTION_TEXT_CLASS, SHORTCUT_CATEGORY_CLASS } from "./settings-tw";
import {
  POPUP_SLOT_ACTIONS_CLASS,
  POPUP_SLOT_BRUSH_CARD_CLASS,
  POPUP_SLOT_CHOICE_CLASS,
  POPUP_SLOT_CHOICE_ICON_CLASS,
  POPUP_SLOT_CHOICE_MORE_CLASS,
  POPUP_SLOT_CHOICES_CLASS,
  POPUP_SLOT_EDITOR_CLASS,
  POPUP_SLOT_PICKER_CLASS,
  POPUP_SLOT_PICKER_MAIN_CLASS,
  POPUP_SLOT_PICKER_TITLE_CLASS,
  POPUP_SLOT_SETTINGS_CLASS,
  POPUP_SLOT_SUBMENU_CLASS,
  POPUP_SLOT_WHEEL_CENTER_CLASS,
  POPUP_SLOT_WHEEL_CLASS,
  POPUP_SLOT_WHEEL_CURRENT_CLASS,
  POPUP_SLOT_WHEEL_HINT_CLASS,
} from "./popup-slot-tw";
import { BRUSH_LIBRARY_META_CLASS, BRUSH_LIBRARY_SIZE_CLASS } from "../tools/brush-chrome-tw";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { iconHtml, toolIconHtml } from "../icons";
import type { BoardBridge } from "../board/board-ui";
import { shellScale } from "../shell-scale";
import { entryOfGroup, findEntry, findGroup } from "../tools/tool-set";
import BrushStrokePreview from "../tools/BrushStrokePreview.vue";
import BrushArcStroke from "../tools/BrushArcStroke.vue";
import { notify } from "../ui/feedback";
import {
  POPUP_SLOT_MAX,
  POPUP_SLOT_MIN,
  addPopupSlot,
  listPopupSlotChoices,
  popupSlotTaken,
  popupSlotValue,
  popupSlots,
  removePopupSlot,
  reorderPopupSlot,
  replacePopupSlot,
  resetPopupSlots,
  resolvePopupSlots,
  type PopupSlot,
} from "../color/popup-slots";

const props = defineProps<{ bridge?: BoardBridge }>();

const SIZE = 320;
const CENTER = SIZE / 2;
const TOOL_INNER = 112;
const TOOL_OUTER = 154;
const DRAG_PX = 6;

const selected = ref(0);
const dragFrom = ref(-1);
const pickerOpen = ref(false);
const brushMenuOpen = ref(false);
const submenuOnLeft = ref(false);
const pickerStyle = ref({ left: "0px", top: "0px" });
const wheelEl = ref<HTMLElement | null>(null);
const pickerEl = ref<HTMLElement | null>(null);

let downX = 0;
let downY = 0;
let dragged = false;

/** Resolved sectors, refreshed when slots, presets, or remembered group tools change. */
const resolved = computed(() => {
  void props.bridge?.ui.presetsVersion;
  void popupSlots.value;
  return resolvePopupSlots(props.bridge?.ui.groupEntries ?? {});
});

/** Tool and brush choices shown in the picker for the selected sector. */
const choices = computed(() => {
  void props.bridge?.ui.presetsVersion;
  return listPopupSlotChoices();
});

/** Current brush diameter, shown on each preview card the way the library does. */
const sizeLabel = computed(() => `${Math.round(props.bridge?.ui.brushSize ?? 8)}`);

/** Brush choices paired with the entry the stroke preview needs. */
const brushChoices = computed(() => {
  void props.bridge?.ui.presetsVersion;
  return choices.value.brushes.flatMap((brush) => {
    const entry = findEntry(brush.entryId);
    return entry ? [{ ...brush, entry }] : [];
  });
});

watch(
  () => popupSlots.value.length,
  (length) => {
    if (selected.value >= length) selected.value = Math.max(0, length - 1);
    if (pickerOpen.value) void nextTick(() => placePicker(selected.value));
  },
);

/** Builds an SVG doughnut-slice path for one wheel sector. */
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

/** One sector per saved slot, starting at the top and running clockwise. */
const segs = computed(() => {
  const list = resolved.value;
  const count = list.length;
  if (!count) return [];
  const slice = (Math.PI * 2) / count;
  return list.map((slot, index) => {
    const start = -Math.PI / 2 + index * slice;
    const end = start + slice;
    const mid = start + slice / 2;
    const iconR = (TOOL_INNER + TOOL_OUTER) / 2;
    return {
      slot: index,
      label: slot.entry.label,
      selected: index === selected.value,
      d: ringSegmentPath(CENTER, CENTER, TOOL_INNER, TOOL_OUTER, start, end),
      cut: {
        x1: CENTER + TOOL_INNER * Math.cos(start),
        y1: CENTER + TOOL_INNER * Math.sin(start),
        x2: CENTER + TOOL_OUTER * Math.cos(start),
        y2: CENTER + TOOL_OUTER * Math.sin(start),
      },
      brush: slot.entry.tool === "brush",
      presetId: slot.entry.presetId,
      start,
      end,
      radius: iconR,
      glyph: {
        x: CENTER + Math.cos(mid) * iconR,
        y: CENTER + Math.sin(mid) * iconR,
        icon: toolIconHtml(slot.entry, POPUP_PALETTE_TOOL_ICON_CLASS),
      },
    };
  });
});

/** Icon for a tool group in the slot picker. */
function choiceIcon(slot: PopupSlot): string {
  if (slot.kind === "group") {
    const group = findGroup(slot.groupId);
    if (!group) return "";
    const entry = entryOfGroup(group, props.bridge?.ui.groupEntries[group.id]);
    return toolIconHtml(entry, POPUP_SLOT_CHOICE_ICON_CLASS);
  }
  const entry = findEntry(slot.entryId);
  return entry ? toolIconHtml(entry, POPUP_SLOT_CHOICE_ICON_CLASS) : "";
}

/** Closes the beside-slot picker and its brush submenu. */
function closePicker(): void {
  pickerOpen.value = false;
  brushMenuOpen.value = false;
}

/** True when the selected slot is the brush group or one brush. */
function brushSlotSelected(): boolean {
  const slot = popupSlots.value[selected.value];
  if (!slot) return false;
  return slot.kind === "entry" || (slot.kind === "group" && slot.groupId === "brush");
}

/**
 * Places the picker beside the wheel, level with the clicked sector.
 * Coordinates are divided by the shell scale because the picker is teleported
 * into the scaled body.
 */
function placePicker(index: number): void {
  const wheel = wheelEl.value;
  if (!wheel) return;
  const scale = shellScale();
  const wheelBox = wheel.getBoundingClientRect();
  const sector = wheel.querySelector(`[data-slot="${index}"]`);
  const sectorBox = sector instanceof Element ? sector.getBoundingClientRect() : wheelBox;
  const main = pickerEl.value?.querySelector(".popup-slot-picker-main");
  const submenu = pickerEl.value?.querySelector(".popup-slot-submenu");
  const mainW = main instanceof HTMLElement ? main.offsetWidth : 180;
  const subW = submenu instanceof HTMLElement ? submenu.offsetWidth + 4 : 0;
  const width = mainW + subW;
  const height = Math.max(
    main instanceof HTMLElement ? main.offsetHeight : 280,
    submenu instanceof HTMLElement ? submenu.offsetHeight : 0,
  );
  const viewW = window.innerWidth / scale;
  const viewH = window.innerHeight / scale;
  let left = wheelBox.right / scale + 8;
  submenuOnLeft.value = false;
  if (left + width > viewW - 8) {
    const flipped = wheelBox.left / scale - width - 8;
    if (flipped >= 8) {
      left = flipped;
      submenuOnLeft.value = subW > 0;
    } else {
      left = Math.max(8, viewW - width - 8);
      submenuOnLeft.value = subW > 0 && left + mainW + subW > viewW - 8;
    }
  }
  left = Math.max(8, Math.min(left, viewW - width - 8));
  let top = (sectorBox.top + sectorBox.height / 2) / scale - 28;
  top = Math.max(8, Math.min(top, viewH - height - 8));
  pickerStyle.value = { left: `${Math.round(left)}px`, top: `${Math.round(top)}px` };
}

/** Opens the picker for one sector after a left click or keyboard activate. */
async function openPicker(index: number): Promise<void> {
  selected.value = index;
  brushMenuOpen.value = false;
  pickerOpen.value = true;
  await nextTick();
  placePicker(index);
}

/** Opens the brush submenu beside the tool list and keeps both on screen. */
async function openBrushMenu(): Promise<void> {
  brushMenuOpen.value = true;
  await nextTick();
  placePicker(selected.value);
}

/** Selects a sector and starts a possible drag to another sector. */
function onSectorDown(index: number, event: PointerEvent): void {
  if (event.button !== 0) return;
  event.preventDefault();
  selected.value = index;
  dragFrom.value = index;
  downX = event.clientX;
  downY = event.clientY;
  dragged = false;
  (event.currentTarget as Element).setPointerCapture(event.pointerId);
}

/** Marks the gesture as a drag once the pointer moves past the click threshold. */
function onSectorMove(event: PointerEvent): void {
  if (dragFrom.value < 0 || dragged) return;
  if (Math.hypot(event.clientX - downX, event.clientY - downY) > DRAG_PX) dragged = true;
}

/** Reorders on a drag, or opens the picker on a left click that stayed put. */
function onSectorUp(event: PointerEvent): void {
  const from = dragFrom.value;
  dragFrom.value = -1;
  if (from < 0) return;
  const moved = dragged || Math.hypot(event.clientX - downX, event.clientY - downY) > DRAG_PX;
  dragged = false;
  if (moved) {
    const hit = document.elementFromPoint(event.clientX, event.clientY);
    const sector = hit?.closest("[data-slot]");
    const to = sector ? Number(sector.getAttribute("data-slot")) : -1;
    if (!Number.isInteger(to) || to < 0 || to === from) return;
    reorderPopupSlot(from, to);
    selected.value = to;
    closePicker();
    return;
  }
  void openPicker(from);
}

/** True when another sector already uses this tool group or brush. */
function takenByOther(slot: PopupSlot): boolean {
  return popupSlotTaken(slot, selected.value);
}

/** Assigns the chosen tool or brush to the selected sector, and refuses a function already on the wheel. */
function assign(slot: PopupSlot): void {
  if (!replacePopupSlot(selected.value, slot)) {
    notify("这个功能已经在轮盘上", "info");
    return;
  }
  closePicker();
}

/** Adds a sector bound to an unused function and opens its picker. */
function onAdd(): void {
  if (popupSlots.value.length >= POPUP_SLOT_MAX) return;
  if (!addPopupSlot()) {
    notify("没有还能放上轮盘的功能", "info");
    return;
  }
  void openPicker(popupSlots.value.length - 1);
}

/** Removes the selected sector and keeps the selection on a remaining sector. */
function onRemove(): void {
  const index = selected.value;
  closePicker();
  removePopupSlot(index);
  selected.value = Math.min(index, popupSlots.value.length - 1);
}

/** Restores the seven default sectors and selects the first one. */
function onReset(): void {
  closePicker();
  resetPopupSlots();
  selected.value = 0;
}

/** Closes the picker when the pointer lands outside it and outside the wheel. */
function onDocPointerDown(event: PointerEvent): void {
  if (!pickerOpen.value) return;
  const target = event.target;
  if (!(target instanceof Node)) return;
  if (pickerEl.value?.contains(target) || wheelEl.value?.contains(target)) return;
  closePicker();
}

/** Escape closes the brush submenu first, then the picker, before settings sees it. */
function onDocKey(event: KeyboardEvent): void {
  if (event.key !== "Escape" || !pickerOpen.value) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (brushMenuOpen.value) {
    brushMenuOpen.value = false;
    void nextTick(() => placePicker(selected.value));
    return;
  }
  closePicker();
}

/** Keeps the picker beside the wheel when the settings page scrolls or resizes. */
function onPickerFollow(): void {
  if (pickerOpen.value) placePicker(selected.value);
}

onMounted(() => {
  document.addEventListener("pointerdown", onDocPointerDown, true);
  document.addEventListener("keydown", onDocKey, true);
  window.addEventListener("resize", onPickerFollow);
  document.addEventListener("scroll", onPickerFollow, true);
});

onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", onDocPointerDown, true);
  document.removeEventListener("keydown", onDocKey, true);
  window.removeEventListener("resize", onPickerFollow);
  document.removeEventListener("scroll", onPickerFollow, true);
});
</script>

<template>
  <section :class="POPUP_SLOT_SETTINGS_CLASS">
    <h4 :class="SHORTCUT_CATEGORY_CLASS">轮盘槽位</h4>
    <p :class="SETTINGS_SECTION_TEXT_CLASS">
      直接在轮盘上改。左键一格，在旁边选择工具或笔刷。同一工具或同一支笔刷只能占一格。把一格拖到另一格上可以换顺序。最多 10 格，从正上方顺时针排列。
    </p>
    <div :class="POPUP_SLOT_EDITOR_CLASS">
      <div
        ref="wheelEl"
        :class="POPUP_SLOT_WHEEL_CLASS"
        :style="{ width: `${SIZE}px`, height: `${SIZE}px` }"
      >
        <div class="popup-palette-tools" :class="{ 'is-dense': segs.length > 8 }">
          <svg
            class="popup-palette-tool-ring"
            :viewBox="`0 0 ${SIZE} ${SIZE}`"
            :width="SIZE"
            :height="SIZE"
          >
            <template v-for="seg in segs" :key="seg.slot">
              <path
                :d="seg.d"
                class="popup-palette-tool-seg"
                :class="{ 'is-active': seg.selected }"
                :data-slot="seg.slot"
                role="button"
                tabindex="0"
                :aria-label="`槽位 ${seg.slot + 1} ${seg.label}`"
                :aria-pressed="seg.selected"
                :aria-expanded="pickerOpen && seg.selected"
                @pointerdown="onSectorDown(seg.slot, $event)"
                @pointermove="onSectorMove($event)"
                @pointerup="onSectorUp($event)"
                @keydown.enter.prevent="openPicker(seg.slot)"
                @keydown.space.prevent="openPicker(seg.slot)"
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
                :active="seg.selected"
              />
            </template>
          </svg>
          <span
            v-for="seg in segs"
            v-show="!seg.brush"
            :key="`glyph-${seg.slot}`"
            class="popup-palette-tool-glyph"
            :class="{ 'is-active': seg.selected }"
            :style="{ left: `${seg.glyph.x}px`, top: `${seg.glyph.y}px` }"
            v-html="seg.glyph.icon"
          ></span>
        </div>
        <div :class="POPUP_SLOT_WHEEL_CENTER_CLASS">
          <p :class="POPUP_SLOT_WHEEL_CURRENT_CLASS">{{ resolved[selected]?.entry.label ?? "选择一格" }}</p>
          <p :class="POPUP_SLOT_WHEEL_HINT_CLASS">第 {{ selected + 1 }} 格</p>
        </div>
      </div>
    </div>
    <div :class="POPUP_SLOT_ACTIONS_CLASS">
      <button type="button" :class="UI_BTN_CLASS" :disabled="popupSlots.length >= POPUP_SLOT_MAX" @click="onAdd">
        添加槽位
      </button>
      <button type="button" :class="UI_BTN_CLASS" :disabled="popupSlots.length <= POPUP_SLOT_MIN" @click="onRemove">
        删除所选
      </button>
      <button type="button" :class="UI_BTN_CLASS" @click="onReset">恢复默认轮盘</button>
    </div>
    <Teleport to="body">
      <div
        v-if="pickerOpen"
        ref="pickerEl"
        :class="POPUP_SLOT_PICKER_CLASS"
        :style="pickerStyle"
        role="dialog"
        :aria-label="`第 ${selected + 1} 格显示内容`"
        @pointerdown.stop
      >
        <div :class="POPUP_SLOT_PICKER_MAIN_CLASS">
          <p :class="POPUP_SLOT_PICKER_TITLE_CLASS">第 {{ selected + 1 }} 格</p>
          <div :class="POPUP_SLOT_CHOICES_CLASS" aria-label="更换所选槽位">
            <button
              v-for="tool in choices.tools"
              :key="`group:${tool.groupId}`"
              type="button"
              :class="[POPUP_SLOT_CHOICE_CLASS, {
                'is-on': tool.groupId === 'brush'
                  ? brushSlotSelected()
                  : popupSlotValue(popupSlots[selected]) === `group:${tool.groupId}`,
                'is-taken': tool.groupId !== 'brush' && takenByOther({ kind: 'group', groupId: tool.groupId }),
              }]"
              :aria-haspopup="tool.groupId === 'brush' ? 'menu' : undefined"
              :aria-expanded="tool.groupId === 'brush' ? brushMenuOpen : undefined"
              @click="tool.groupId === 'brush' ? openBrushMenu() : assign({ kind: 'group', groupId: tool.groupId })"
            >
              <span v-html="choiceIcon({ kind: 'group', groupId: tool.groupId })"></span>
              <span>{{ tool.label }}</span>
              <span
                v-if="tool.groupId === 'brush'"
                :class="POPUP_SLOT_CHOICE_MORE_CLASS"
                v-html="iconHtml('chevron_right')"
              ></span>
            </button>
          </div>
        </div>
        <div
          v-if="brushMenuOpen"
          :class="[POPUP_SLOT_SUBMENU_CLASS, { 'is-left': submenuOnLeft }]"
          role="menu"
          aria-label="画笔"
        >
          <button
            type="button"
            :class="[POPUP_SLOT_CHOICE_CLASS, {
              'is-on': popupSlotValue(popupSlots[selected]) === 'group:brush',
              'is-taken': takenByOther({ kind: 'group', groupId: 'brush' }),
            }]"
            @click="assign({ kind: 'group', groupId: 'brush' })"
          >
            <span v-html="choiceIcon({ kind: 'group', groupId: 'brush' })"></span>
            <span>画笔</span>
          </button>
          <button
            v-for="brush in brushChoices"
            :key="brush.entryId"
            type="button"
            :class="[POPUP_SLOT_BRUSH_CARD_CLASS, {
              'is-on': popupSlotValue(popupSlots[selected]) === `entry:${brush.entryId}`,
              'is-taken': takenByOther({ kind: 'entry', entryId: brush.entryId }),
            }]"
            :aria-label="brush.label"
            @click="assign({ kind: 'entry', entryId: brush.entryId })"
          >
            <BrushStrokePreview :entry="brush.entry" />
            <span :class="BRUSH_LIBRARY_META_CLASS">
              <span class="brush-library-name">{{ brush.label }}</span>
              <span :class="BRUSH_LIBRARY_SIZE_CLASS">{{ sizeLabel }}</span>
            </span>
          </button>
        </div>
      </div>
    </Teleport>
  </section>
</template>
