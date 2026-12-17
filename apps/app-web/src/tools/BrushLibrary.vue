<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
/**
 * Brush library panel as a Vue component: category column plus stroke-preview
 * cards, teleported to <body> so docks never clip it. Opens from the brush
 * tool's second click and from the chrome "笔刷库" button. An export mode
 * turns card clicks into a multi-select whose picks go to `exportBrushes`.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { iconHtml } from "../icons";
import { shellScale } from "../shell-scale";
import type { BoardBridge } from "../board/board-ui";
import { findGroup, type ToolEntry } from "./tool-set";
import BrushStrokePreview from "./BrushStrokePreview.vue";

const props = defineProps<{ bridge: BoardBridge }>();

type BrushCategory = {
  id: string;
  label: string;
  /** Entry ids that belong here. Empty means every brush. */
  ids: string[] | null;
};

const CATEGORIES: BrushCategory[] = [
  { id: "all", label: "全部", ids: null },
  { id: "round", label: "圆头", ids: ["core.brush.round"] },
  { id: "pencil", label: "铅笔", ids: ["core.brush.pencil"] },
  { id: "marker", label: "马克笔", ids: ["core.brush.marker"] },
  { id: "calligraphy", label: "毛笔", ids: ["core.brush.calligraphy"] },
  { id: "speed", label: "速度", ids: ["core.brush.speed"] },
  { id: "tilt", label: "倾斜", ids: ["core.brush.tilt"] },
];

const isOpen = ref(false);
const categoryId = ref("all");
const query = ref("");
const exportMode = ref(false);
const picked = ref<string[]>([]);
/** Bumped by refresh() so cards remount and repaint their previews. */
const renderTick = ref(0);
const panelEl = ref<HTMLElement | null>(null);
const panelStyle = ref<{ left: string; top: string; width: string; maxHeight: string }>({
  left: "64px",
  top: "52px",
  width: "380px",
  maxHeight: "calc(100svh - 64px)",
});

/** Every brush entry, including ones imported after startup. */
const entries = computed<ToolEntry[]>(() => {
  void props.bridge.ui.presetsVersion;
  return findGroup("brush")?.entries ?? [];
});

/** Category id for a brush that is not one of the built-in faces. */
function categoryOf(entry: ToolEntry): string {
  const known = CATEGORIES.find((category) => category.ids?.includes(entry.id));
  return known?.id ?? "imported";
}

/** Categories that currently contain at least one brush, plus 全部. */
const visibleCategories = computed<BrushCategory[]>(() => {
  const list = entries.value.some((entry) => categoryOf(entry) === "imported")
    ? [...CATEGORIES, { id: "imported", label: "导入", ids: null }]
    : CATEGORIES;
  return list.filter((category) => {
    if (category.id === "all" || category.id === "imported") return true;
    return entries.value.some((entry) => category.ids?.includes(entry.id));
  });
});

/** Brushes in the current category whose name matches the search box. */
const visibleEntries = computed<ToolEntry[]>(() => {
  const needle = query.value.trim().toLowerCase();
  return entries.value.filter((entry) => {
    if (categoryId.value === "imported" && categoryOf(entry) !== "imported") return false;
    const category = CATEGORIES.find((item) => item.id === categoryId.value);
    if (category?.ids && !category.ids.includes(entry.id)) return false;
    if (!needle) return true;
    return entry.label.toLowerCase().includes(needle);
  });
});

/** Diameter label shown on every card. */
const sizeLabel = computed(() => `${Math.round(props.bridge.ui.brushSize)}`);

/**
 * Places the panel beside the tool dock and caps its height to the visible
 * viewport. iPad Safari's 100vh includes the address bar, so the cap uses
 * visualViewport and stays inside the screen. Content shorter than that
 * shrinks; the list scrolls once the cap is hit.
 */
function place(): void {
  const dock = document.getElementById("dockLeft");
  const rect = dock?.getBoundingClientRect();
  const width = Math.min(380, window.innerWidth - 16);
  const dockOpen = Boolean(rect && rect.width > 40);
  let left = (dockOpen ? rect!.right : 56) + 8;
  if (left + width > window.innerWidth - 8) left = Math.max(8, window.innerWidth - width - 8);
  const scale = shellScale();
  const visible = (window.visualViewport?.height ?? window.innerHeight) / scale;
  const top = 52;
  const maxHeight = Math.max(160, Math.floor(visible - top - 12));
  panelStyle.value = {
    left: `${Math.round(left)}px`,
    top: `${top}px`,
    width: `${width}px`,
    maxHeight: `${maxHeight}px`,
  };
}

/** Shows the panel; category state survives a close/open cycle. */
function open(): void {
  if (isOpen.value) return;
  isOpen.value = true;
  void nextTick(place);
}

/** Hides the panel and leaves export mode. */
function close(): void {
  if (!isOpen.value) return;
  isOpen.value = false;
  exportMode.value = false;
  picked.value = [];
}

/** Opens when closed and closes when open. */
function toggle(): void {
  if (isOpen.value) close();
  else open();
}

/** Opens in multi-select mode so the user can export a subset. */
function startExport(): void {
  exportMode.value = true;
  picked.value = [];
  open();
}

/** Repaints cards after a brush package is imported. */
function refresh(): void {
  renderTick.value += 1;
}

/** Card click: toggles the pick in export mode, applies the brush otherwise. */
function onCardClick(entry: ToolEntry): void {
  if (exportMode.value) {
    picked.value = picked.value.includes(entry.id)
      ? picked.value.filter((id) => id !== entry.id)
      : [...picked.value, entry.id];
    return;
  }
  props.bridge.actions.selectEntry?.(entry.id);
}

/** Leaves export mode without exporting. */
function cancelExport(): void {
  exportMode.value = false;
  picked.value = [];
}

/** Hands the picked ids to the controller; keeps the selection on failure. */
function confirmExport(): void {
  const ids = [...picked.value];
  if (!ids.length) return;
  void props.bridge.actions
    .exportBrushes?.(ids)
    .then(() => {
      exportMode.value = false;
      picked.value = [];
    })
    .catch(() => {
      /* the controller already toasted; keep the selection */
    });
}

/** Closes the panel when the pointer lands outside it and its openers. */
function onDocPointer(event: PointerEvent): void {
  if (!isOpen.value) return;
  const target = event.target;
  if (!(target instanceof Element)) return;
  if (panelEl.value?.contains(target)) return;
  if (target.closest("[data-chrome-id='library']")) return;
  if (target.closest('.tool-rail-group[data-group="brush"]')) return;
  close();
}

/** Escape closes the library without leaving layout edit. */
function onDocKey(event: KeyboardEvent): void {
  if (event.key !== "Escape" || !isOpen.value) return;
  event.preventDefault();
  event.stopPropagation();
  close();
}

onMounted(() => {
  document.addEventListener("pointerdown", onDocPointer, true);
  document.addEventListener("keydown", onDocKey, true);
  window.addEventListener("resize", place);
  window.visualViewport?.addEventListener("resize", place);
  window.visualViewport?.addEventListener("scroll", place);
  props.bridge.apis.library = { open, close, toggle, startExport, refresh };
});

onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", onDocPointer, true);
  document.removeEventListener("keydown", onDocKey, true);
  window.removeEventListener("resize", place);
  window.visualViewport?.removeEventListener("resize", place);
  window.visualViewport?.removeEventListener("scroll", place);
  if (props.bridge.apis.library) props.bridge.apis.library = undefined;
});
</script>

<template>
  <Teleport to="body">
    <Transition name="ui-expand-popover">
    <div
      v-if="isOpen"
      ref="panelEl"
      class="brush-library"
      role="dialog"
      aria-label="笔刷库"
      :style="panelStyle"
    >
      <div class="brush-library-head">
        <strong>{{ exportMode ? "导出笔刷" : "笔刷库" }}</strong>
        <button type="button" class="brush-library-close" aria-label="关闭笔刷库" @click="close">
          <span v-html="iconHtml('close')"></span>
        </button>
      </div>
      <input
        v-model="query"
        type="search"
        class="brush-library-search"
        placeholder="搜索笔刷"
        aria-label="搜索笔刷"
      />
      <div class="brush-library-body">
        <div class="brush-library-nav" role="tablist">
          <button
            v-for="category in visibleCategories"
            :key="category.id"
            type="button"
            class="brush-library-cat"
            :class="{ 'is-active': category.id === categoryId }"
            role="tab"
            :aria-selected="category.id === categoryId ? 'true' : 'false'"
            @click="categoryId = category.id"
          >
            {{ category.label }}
          </button>
        </div>
        <div class="brush-library-list">
          <p v-if="visibleEntries.length === 0" class="brush-library-empty">没有匹配的笔刷</p>
          <button
            v-for="entry in visibleEntries"
            :key="`${entry.id}-${renderTick}`"
            type="button"
            class="brush-library-card"
            :class="
              exportMode
                ? { 'is-picked': picked.includes(entry.id) }
                : { 'is-active': entry.id === bridge.ui.activeEntryId }
            "
            :aria-label="entry.label"
            :aria-pressed="picked.includes(entry.id) ? 'true' : 'false'"
            @click="onCardClick(entry)"
          >
            <BrushStrokePreview :entry="entry" />
            <span class="brush-library-meta">
              <span class="brush-library-name">{{ entry.label }}</span>
              <span class="brush-library-size">{{ sizeLabel }}</span>
            </span>
            <span
              v-if="exportMode"
              class="brush-library-check"
              v-html="iconHtml(picked.includes(entry.id) ? 'check_circle' : 'circle')"
            ></span>
          </button>
        </div>
      </div>
      <div class="brush-library-foot">
        <template v-if="exportMode">
          <button type="button" class="brush-library-import" @click="cancelExport">取消</button>
          <button
            type="button"
            class="brush-library-import"
            :disabled="picked.length === 0"
            @click="confirmExport"
          >
            <span v-html="iconHtml('download')"></span><span>导出 {{ picked.length }} 个</span>
          </button>
        </template>
        <template v-else>
          <button type="button" class="brush-library-import" @click="bridge.actions.importBrushes?.()">
            <span v-html="iconHtml('upload')"></span><span>导入笔刷</span>
          </button>
          <button type="button" class="brush-library-import" @click="startExport">
            <span v-html="iconHtml('download')"></span><span>导出笔刷</span>
          </button>
        </template>
      </div>
    </div>
    </Transition>
  </Teleport>
</template>
