<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
/**
 * Left tool rail as a Vue component. The first click on a group applies its
 * remembered entry; a second click on the group that is already current opens
 * the entry flyout (or the brush library for the brush group). The flyout is
 * teleported to <body> and fixed-positioned so docks never clip it.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { toolIconHtml } from "../icons";
import {
  TOOL_RAIL_FLYOUT_CLASS,
  TOOL_RAIL_FLYOUT_ICON_CLASS,
  TOOL_RAIL_FLYOUT_ICON_WRAP_CLASS,
  TOOL_RAIL_FLYOUT_ITEM_CLASS,
  TOOL_RAIL_FLYOUT_LABEL_CLASS,
} from "./tool-rail-tw";
import { TOOLBAR_MOUNT_CLASS, TOOLBAR_TOOL_RAIL_ACTIVE_CLASS } from "./top-toolbar-tw";
import { TOOL_RAIL_MOUNT_CLASS } from "./dock-shell-tw";
import { EXPAND_POPOVER_TRANSITION } from "../ui/expand-motion-tw";
import {
  entryOfGroup,
  findGroup,
  railIconEntryOfGroup,
  type ToolEntry,
  type ToolGroup,
} from "../tools/tool-set";
import type { BoardBridge } from "./board-ui";

const props = defineProps<{ bridge: BoardBridge }>();

/** All tool buttons (including brush and eraser) are now rendered and reordered by ChromeShelf; keep ToolRail as the flyout host. */
const groups = computed<ToolGroup[]>(() => []);

/** Entry a group's main button currently stands for. */
function groupEntry(group: ToolGroup): ToolEntry {
  return entryOfGroup(group, props.bridge.ui.groupEntries[group.id]);
}

/** Glyph for the main rail button (may stay fixed while the active entry changes). */
function groupRailIcon(group: ToolGroup): ToolEntry {
  return railIconEntryOfGroup(group, props.bridge.ui.groupEntries[group.id]);
}

/** Whether any entry of the group is the one driving the engine. */
function isGroupActive(group: ToolGroup): boolean {
  return group.entries.some((entry) => entry.id === props.bridge.ui.activeEntryId);
}

// —— flyout ————————————————————————————————————————————————
const openGroupId = ref<string | null>(null);
const flyoutEl = ref<HTMLElement | null>(null);
const flyoutStyle = ref<{ left: string; top: string }>({ left: "0px", top: "0px" });
/** Element the flyout sits beside (rail cell or a chrome shelf anchor). */
let flyoutWrap: HTMLElement | null = null;

/** Group whose entries the open flyout lists. */
const flyoutGroup = computed(() => {
  void props.bridge.ui.presetsVersion;
  return openGroupId.value ? findGroup(openGroupId.value) : undefined;
});

/** Clamps a fixed-position offset into the viewport with an 8px gutter. */
function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

/** Places the flyout beside its wrap (left mode) or directly below (top toolbar mode). */
function positionFlyout(): void {
  const el = flyoutEl.value;
  const wrap = flyoutWrap;
  if (!el || !wrap) return;
  const rect = wrap.getBoundingClientRect();
  const root = document.documentElement;
  if (root.dataset.chrome === "float" && root.dataset.toolbar === "top") {
    flyoutStyle.value = {
      left: `${Math.round(clamp(rect.left, 8, window.innerWidth - el.offsetWidth - 8))}px`,
      top: `${Math.round(clamp(rect.bottom + 4, 8, window.innerHeight - el.offsetHeight - 8))}px`,
    };
    return;
  }
  const swapped = document
    .getElementById("collabWorkspace")
    ?.classList.contains("is-sides-swapped");
  const preferredLeft = swapped ? rect.left - el.offsetWidth - 2 : rect.right + 2;
  flyoutStyle.value = {
    left: `${Math.round(clamp(preferredLeft, 8, window.innerWidth - el.offsetWidth - 8))}px`,
    top: `${Math.round(clamp(rect.top, 8, window.innerHeight - el.offsetHeight - 8))}px`,
  };
}

/** Opens the flyout of a group beside `anchor` (defaults to the rail cell). */
function open(groupId: string, anchor?: HTMLElement): void {
  const group = findGroup(groupId);
  if (!group || group.entries.length <= 1) return;
  const wrap =
    anchor ??
    document.querySelector<HTMLElement>(`#toolRailMount .tool-rail-group[data-group="${groupId}"]`);
  if (!wrap) return;
  if (openGroupId.value === groupId && flyoutWrap === wrap) {
    close();
    return;
  }
  flyoutWrap = wrap;
  openGroupId.value = groupId;
  wrap.classList.add("is-flyout-open");
  wrap.querySelector(".tool-rail-group-main")?.setAttribute("aria-expanded", "true");
  void nextTick(() => {
    positionFlyout();
    const focusTarget =
      flyoutEl.value?.querySelector<HTMLElement>(".tool-rail-flyout-item.is-active") ||
      flyoutEl.value?.querySelector<HTMLElement>(".tool-rail-flyout-item");
    focusTarget?.focus();
  });
}

/** Closes the flyout and clears the open marker on its wrap. */
function close(): void {
  if (!openGroupId.value) return;
  flyoutWrap?.classList.remove("is-flyout-open");
  flyoutWrap?.querySelector(".tool-rail-group-main")?.setAttribute("aria-expanded", "false");
  flyoutWrap = null;
  openGroupId.value = null;
}

/**
 * First click selects the group's remembered entry. A click on the group that
 * is already current toggles its flyout; the brush group opens the library.
 */
function onGroupClick(group: ToolGroup): void {
  if (document.documentElement.dataset.layoutEdit === "1") return;
  const entry = groupEntry(group);
  if (group.entries.length <= 1) {
    close();
    props.bridge.actions.selectEntry?.(entry.id);
    return;
  }
  if (isGroupActive(group)) {
    if (group.id === "brush") {
      close();
      if (props.bridge.ui.activeEntryId !== entry.id) {
        props.bridge.actions.selectEntry?.(entry.id);
      }
      props.bridge.apis.library?.toggle();
      return;
    }
    if (openGroupId.value === group.id) close();
    else open(group.id);
    return;
  }
  close();
  props.bridge.actions.selectEntry?.(entry.id);
}

/** Picks an entry from the flyout and closes it. */
function onPick(entry: ToolEntry): void {
  props.bridge.actions.selectEntry?.(entry.id);
  close();
}

/** Closes the flyout when the pointer lands outside it and its wrap. */
function onDocPointer(event: PointerEvent): void {
  if (!openGroupId.value) return;
  const target = event.target;
  if (!(target instanceof Node)) return;
  if (flyoutEl.value?.contains(target) || flyoutWrap?.contains(target)) return;
  close();
}

/** Escape closes the flyout before any wider handler sees the key. */
function onDocKey(event: KeyboardEvent): void {
  if (event.key !== "Escape" || !openGroupId.value) return;
  event.preventDefault();
  event.stopPropagation();
  close();
}

onMounted(() => {
  document.addEventListener("pointerdown", onDocPointer, true);
  document.addEventListener("keydown", onDocKey, true);
  window.addEventListener("resize", positionFlyout);
  window.addEventListener("scroll", positionFlyout, true);
  props.bridge.apis.rail = { open, close };
});

onBeforeUnmount(() => {
  close();
  document.removeEventListener("pointerdown", onDocPointer, true);
  document.removeEventListener("keydown", onDocKey, true);
  window.removeEventListener("resize", positionFlyout);
  window.removeEventListener("scroll", positionFlyout, true);
  if (props.bridge.apis.rail) props.bridge.apis.rail = undefined;
});
</script>

<template>
  <div id="toolRailMount" :class="[TOOL_RAIL_MOUNT_CLASS, TOOLBAR_MOUNT_CLASS]">
    <template v-for="group in groups" :key="group.id">
      <button
        v-if="group.entries.length <= 1"
        type="button"
        class="tool-rail-btn"
        :class="[TOOLBAR_TOOL_RAIL_ACTIVE_CLASS, { 'is-active': isGroupActive(group) }]"
        :data-entry="groupEntry(group).id"
        :data-tooltip="groupEntry(group).label"
        :aria-label="groupEntry(group).label"
        @click="onGroupClick(group)"
        v-html="toolIconHtml(groupRailIcon(group))"
      ></button>
      <div v-else class="tool-rail-group" :data-group="group.id">
        <button
          type="button"
          class="tool-rail-btn tool-rail-group-main"
          :class="[TOOLBAR_TOOL_RAIL_ACTIVE_CLASS, { 'is-active': isGroupActive(group) }]"
          :data-entry="groupEntry(group).id"
          :data-group="group.id"
          :data-tooltip="groupEntry(group).label"
          :aria-label="groupEntry(group).label"
          aria-haspopup="menu"
          :aria-expanded="openGroupId === group.id ? 'true' : 'false'"
          @click="onGroupClick(group)"
          v-html="toolIconHtml(groupRailIcon(group))"
        ></button>
      </div>
    </template>

    <Teleport to="body">
      <Transition v-bind="EXPAND_POPOVER_TRANSITION">
        <div
          v-if="flyoutGroup"
          ref="flyoutEl"
          :class="TOOL_RAIL_FLYOUT_CLASS"
          role="menu"
          :aria-label="flyoutGroup.label"
          :style="flyoutStyle"
        >
          <button
            v-for="entry in flyoutGroup.entries"
            :key="entry.id"
            type="button"
            :class="[TOOL_RAIL_FLYOUT_ITEM_CLASS, 'has-label', { 'is-active': entry.id === bridge.ui.groupEntries[flyoutGroup.id] }]"
            :data-entry="entry.id"
            role="menuitem"
            :aria-label="entry.label"
            :data-tooltip="entry.label"
            @click.stop="onPick(entry)"
          >
            <span :class="TOOL_RAIL_FLYOUT_ICON_WRAP_CLASS" v-html="toolIconHtml(entry, TOOL_RAIL_FLYOUT_ICON_CLASS)"></span>
            <span :class="TOOL_RAIL_FLYOUT_LABEL_CLASS">{{ entry.label }}</span>
          </button>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>
