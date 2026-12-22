<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->
<script setup lang="ts">
/**
 * Selection-tool options: combine mode for the next gesture, Select All, and Cancel.
 * Visible only while a selection tool owns the rail; the in-canvas action bar
 * keeps invert / deselect for selections that outlive the selection tool.
 */
import { computed } from "vue";
import type { SelectionMode } from "@hcp/brush-api";
import type { BoardBridge } from "./board-ui";
import { findEntry } from "../tools/tool-set";
import { iconHtml } from "../icons";

const props = defineProps<{ bridge: BoardBridge }>();

const MODES: { id: SelectionMode; icon: string; hint: string }[] = [
  { id: "replace", icon: "selection_replace", hint: "替换当前选区" },
  { id: "add", icon: "selection_add", hint: "加入当前选区（Shift）" },
  { id: "subtract", icon: "selection_subtract", hint: "从当前选区减去（Alt）" },
  { id: "intersect", icon: "selection_intersect", hint: "只保留重叠部分（Shift+Alt）" },
];

/** True only while one of the selection tools is active. */
const visible = computed(() => {
  if (props.bridge.ui.layoutEdit) return false;
  const tool = findEntry(props.bridge.ui.activeEntryId)?.tool;
  return tool === "selectRect" || tool === "selectLasso" || tool === "selectWand";
});

/** Applies the mode to the next gesture and remembers it for the session. */
function chooseMode(mode: SelectionMode): void {
  props.bridge.actions.applySelectionMode?.(mode);
}

/** Selects the whole document. */
function selectAll(): void {
  props.bridge.actions.selectAll?.();
}

/** Clears the current selection. */
function clearSelection(): void {
  props.bridge.actions.clearSelection?.();
}
</script>

<template>
  <div v-if="visible" class="selection-tool-bar" role="toolbar" aria-label="选区设置">
    <div class="selection-mode-group" role="group" aria-label="选区模式">
      <button
        v-for="mode in MODES"
        :key="mode.id"
        type="button"
        class="selection-mode-btn"
        :class="{ 'is-active': bridge.ui.selectionMode === mode.id }"
        :aria-pressed="bridge.ui.selectionMode === mode.id"
        :aria-label="mode.hint"
        :data-tooltip="mode.hint"
        :data-selection-mode="mode.id"
        @click="chooseMode(mode.id)"
        v-html="iconHtml(mode.icon)"
      ></button>
    </div>
    <span class="selection-tool-sep" aria-hidden="true"></span>
    <button
      type="button"
      class="selection-tool-cmd"
      data-selection-command="all"
      aria-label="全选"
      data-tooltip="全选（⌘/Ctrl+A）"
      @click="selectAll"
    >
      全选
    </button>
    <button
      type="button"
      class="selection-tool-cmd"
      data-selection-command="clear"
      aria-label="取消选区"
      data-tooltip="取消选区（⌘/Ctrl+D）"
      @click="clearSelection"
    >
      取消
    </button>
  </div>
</template>
