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
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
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
/** Stays true after first open so reopening reuses DOM instead of remounting cards. */
const mountedOnce = ref(false);
const categoryId = ref("all");
const query = ref("");
const exportMode = ref(false);
const picked = ref<string[]>([]);
/** Bumped by refresh() so cards remount and repaint their previews. */
const renderTick = ref(0);
const panelEl = ref<HTMLElement | null>(null);
const panelStyle = ref<{
  left: string;
  top: string;
  width: string;
  maxHeight: string;
  height?: string;
}>({
  left: "64px",
  top: "52px",
  width: "380px",
  maxHeight: "calc(100svh - 64px)",
});

/** Float chrome: tight inset from screen / puck / shortcuts. */
const PLACE_GAP_PX = 8;
/** Desktop dock: leave a clear strip of canvas between the left rail and the sheet. */
const PLACE_DOCK_GAP_PX = 16;
let placeRaf = 0;

/** Returns an element's box when it is visibly laid out, avoiding duplicate rect reads. */
function laidOutRect(el: HTMLElement | null | undefined): DOMRect | null {
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return null;
  if (getComputedStyle(el).visibility === "hidden") return null;
  return rect;
}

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
 * Places the brush library in the open chrome.
 * Float (phone): stretch between the left rail, screen right, under the colour
 * puck, and down to the screen bottom — or to the top of any bottom shortcuts.
 * Dock (desktop): keep a compact panel beside the tool dock.
 */
function place(): void {
  const gap = PLACE_GAP_PX;
  const vv = window.visualViewport;
  const viewLeft = vv?.offsetLeft ?? 0;
  const viewTop = vv?.offsetTop ?? 0;
  const viewWidth = vv?.width ?? window.innerWidth;
  const viewHeight = vv?.height ?? window.innerHeight;
  const viewRight = viewLeft + viewWidth;
  const viewBottom = viewTop + viewHeight;
  const float = document.documentElement.dataset.chrome === "float";

  const dock = document.getElementById("dockLeft");
  const dockRect = laidOutRect(dock);
  // Desktop needs a wider gap so the sheet does not read as glued to the rail.
  const edgeGap = float ? gap : PLACE_DOCK_GAP_PX;
  const left = (dockRect ? dockRect.right : viewLeft + 56) + edgeGap;

  if (!float) {
    // Desktop: fixed-width sheet beside the dock, height capped to the viewport.
    const width = Math.min(380, Math.max(160, viewWidth - left - gap));
    const scale = shellScale();
    const visible = viewHeight / scale;
    const top = viewTop + 52;
    const maxHeight = Math.max(160, Math.floor(visible - (top - viewTop) - gap));
    panelStyle.value = {
      left: `${Math.round(left)}px`,
      top: `${Math.round(top)}px`,
      width: `${Math.round(width)}px`,
      maxHeight: `${maxHeight}px`,
      height: undefined,
    };
    return;
  }

  // Phone / float: fill the canvas band around chrome.
  const right = viewRight - gap;
  const puckRect = laidOutRect(
    document.querySelector<HTMLElement>("#mobilePalettePuck, .mobile-palette-puck"),
  );
  const clusterRect = puckRect
    ? null
    : laidOutRect(document.querySelector<HTMLElement>(".studio-cluster"));
  let top = viewTop + gap;
  if (puckRect) top = puckRect.bottom + gap;
  else if (clusterRect) top = clusterRect.bottom + gap;

  let bottom = viewBottom - gap;
  let shortcutTop = Infinity;
  for (const el of document.querySelectorAll<HTMLElement>(
    ".canvas-corner.is-bottom-left, .canvas-corner.is-bottom-right, #mobileCornerLeft",
  )) {
    const rect = laidOutRect(el);
    if (!rect) continue;
    shortcutTop = Math.min(shortcutTop, rect.top);
  }
  if (Number.isFinite(shortcutTop)) bottom = Math.min(bottom, shortcutTop - gap);

  const width = Math.max(160, right - left);
  const height = Math.max(160, bottom - top);
  panelStyle.value = {
    left: `${Math.round(left)}px`,
    top: `${Math.round(top)}px`,
    width: `${Math.round(width)}px`,
    maxHeight: `${Math.round(height)}px`,
    height: `${Math.round(height)}px`,
  };
}

/** Coalesces viewport resizes while the library is open; skips work when closed. */
function onViewportPlace(): void {
  if (!isOpen.value) return;
  if (placeRaf) return;
  placeRaf = requestAnimationFrame(() => {
    placeRaf = 0;
    if (isOpen.value) place();
  });
}

/** Shows the panel; computes placement before reveal to avoid double-layout jump. */
function open(): void {
  if (isOpen.value) return;
  place();
  mountedOnce.value = true;
  isOpen.value = true;
  requestAnimationFrame(() => props.bridge.apis.brushParams?.reposition());
}

/** Hides the panel and leaves export mode. */
function close(): void {
  if (!isOpen.value) return;
  isOpen.value = false;
  exportMode.value = false;
  picked.value = [];
  requestAnimationFrame(() => props.bridge.apis.brushParams?.reposition());
}

/** Toggles the floating brush parameter panel for the active brush. */
function toggleBrushParams(): void {
  props.bridge.apis.brushParams?.toggle();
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
  if (target.closest(".brush-params-panel")) return;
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
  window.addEventListener("resize", onViewportPlace);
  window.visualViewport?.addEventListener("resize", onViewportPlace);
  window.visualViewport?.addEventListener("scroll", onViewportPlace);
  props.bridge.apis.library = { open, close, toggle, startExport, refresh };
});

onBeforeUnmount(() => {
  if (placeRaf) cancelAnimationFrame(placeRaf);
  placeRaf = 0;
  document.removeEventListener("pointerdown", onDocPointer, true);
  document.removeEventListener("keydown", onDocKey, true);
  window.removeEventListener("resize", onViewportPlace);
  window.visualViewport?.removeEventListener("resize", onViewportPlace);
  window.visualViewport?.removeEventListener("scroll", onViewportPlace);
  if (props.bridge.apis.library) props.bridge.apis.library = undefined;
});
</script>

<template>
  <Teleport to="body">
    <Transition name="ui-expand-popover">
    <div
      v-if="mountedOnce"
      v-show="isOpen"
      ref="panelEl"
      class="brush-library"
      role="dialog"
      aria-label="笔刷库"
      :style="panelStyle"
    >
      <div class="brush-library-head">
        <strong>{{ exportMode ? "导出笔刷" : "笔刷库" }}</strong>
        <div class="brush-library-head-actions">
          <button
            v-if="!exportMode"
            type="button"
            class="brush-library-tune"
            :class="{ 'is-active': bridge.ui.brushParamsOpen }"
            data-brush-params-toggle
            aria-label="笔刷参数"
            title="笔刷参数"
            :aria-expanded="bridge.ui.brushParamsOpen ? 'true' : 'false'"
            @click="toggleBrushParams"
          >
            <span v-html="iconHtml('tune')"></span>
          </button>
          <button type="button" class="brush-library-close" aria-label="关闭笔刷库" @click="close">
            <span v-html="iconHtml('close')"></span>
          </button>
        </div>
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
