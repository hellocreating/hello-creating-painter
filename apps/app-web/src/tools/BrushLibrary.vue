<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
/**
 * Brush library panel:
 * - Built-in Procreate/Huashijie-style categories (hideable, never deletable)
 * - User-created custom categories (create, rename, delete, assign brushes)
 * - Top-right favorite star on every card + pinned/reorderable `收藏` category
 * - Mouse HTML5 DnD + touch pointer-ghost drag reordering for both categories
 *   and brushes (modeled after `ChromeShelf.vue` so touch lists still scroll).
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { iconHtml } from "../icons";
import { EXPAND_POPOVER_TRANSITION } from "../ui/expand-motion-tw";
import { shellScale } from "../shell-scale";
import { createBrushLibraryDrag } from "./brush-library-drag";
import {
  BRUSH_DRAG_GHOST_CLASS,
  BRUSH_ICON_12_CLASS,
  BRUSH_ICON_14_CLASS,
  BRUSH_ICON_15_CLASS,
  BRUSH_LIBRARY_ASSIGN_BTN_CLASS,
  BRUSH_LIBRARY_ASSIGN_ITEM_CLASS,
  BRUSH_LIBRARY_ASSIGN_POP_CLASS,
  BRUSH_LIBRARY_BODY_CLASS,
  BRUSH_LIBRARY_CARD_CLASS,
  BRUSH_LIBRARY_CARD_TOOLS_CLASS,
  BRUSH_LIBRARY_CAT_ACTIONS_CLASS,
  BRUSH_LIBRARY_CAT_BTN_CLASS,
  BRUSH_LIBRARY_CAT_CLASS,
  BRUSH_LIBRARY_CAT_LABEL_CLASS,
  BRUSH_LIBRARY_CAT_ROW_CLASS,
  BRUSH_LIBRARY_CHECK_CLASS,
  BRUSH_LIBRARY_CLASS,
  BRUSH_LIBRARY_CLOSE_CLASS,
  BRUSH_LIBRARY_EMPTY_CLASS,
  BRUSH_LIBRARY_FOOT_CLASS,
  BRUSH_LIBRARY_FOOT_HINT_CLASS,
  BRUSH_LIBRARY_GRIP_CLASS,
  BRUSH_LIBRARY_HEAD_ACTIONS_CLASS,
  BRUSH_LIBRARY_HEAD_BTN_CLASS,
  BRUSH_LIBRARY_HEAD_CLASS,
  BRUSH_LIBRARY_HEAD_TITLE_CLASS,
  BRUSH_LIBRARY_IMPORT_CLASS,
  BRUSH_LIBRARY_LIST_CLASS,
  BRUSH_LIBRARY_META_CLASS,
  BRUSH_LIBRARY_NAV_CLASS,
  BRUSH_LIBRARY_SEARCH_CLASS,
  BRUSH_LIBRARY_SIZE_CLASS,
  BRUSH_LIBRARY_STAR_CLASS,
  BRUSH_LIBRARY_TUNE_CLASS,
} from "./brush-chrome-tw";
import type { BoardBridge } from "../board/board-ui";
import { confirmAction } from "../ui/confirm";
import { notify } from "../ui/feedback";
import { askText } from "../ui/text-dialog";
import {
  addFavoriteBrush,
  brushLibraryStore,
  createBrushCategory,
  deleteBrushCategory,
  isBrushInCustomCategory,
  isBuiltinBrushCategory,
  isFavoriteBrush,
  moveBrushCategory,
  moveBrushInCategory,
  renameBrushCategory,
  setBrushCategoryHidden,
  setBrushInCustomCategory,
  sortBrushesForCategory,
  toggleFavoriteBrush,
  validateBrushCategoryName,
} from "./brush-library-store";
import { BUILTIN_BRUSH_CATEGORIES, findGroup, type ToolEntry } from "./tool-set";
import BrushStrokePreview from "./BrushStrokePreview.vue";

const props = defineProps<{ bridge: BoardBridge }>();

type ResolvedCategory = {
  id: string;
  label: string;
  builtin: boolean;
  hidden: boolean;
  brushIds: string[] | null;
};

const isOpen = ref(false);
/** Stays true after first open so reopening reuses DOM instead of remounting cards. */
const mountedOnce = ref(false);
const categoryId = ref("inking");
const query = ref("");
const exportMode = ref(false);
const manageMode = ref(false);
const picked = ref<string[]>([]);
/** Brush entry ID whose custom-category assignment popover is open inline. */
const assigningEntryId = ref<string | null>(null);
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
  width: "396px",
  maxHeight: "calc(100svh - 64px)",
});

/** Cap shared by dock and float. Wider windows do not stretch the stroke previews. */
const LIBRARY_MAX_WIDTH_PX = 396;
const PLACE_GAP_PX = 8;
const PLACE_DOCK_GAP_PX = 16;
const TOUCH_DRAG_SLOP_PX = 8;
const TOUCH_LONG_PRESS_MS = 230;
let placeRaf = 0;

// —— Drag-and-drop state (shared across HTML5 mouse DnD & touch ghost drag) ——
const preferTouchReorder = ref(
  typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches,
);
type DragKind = "category" | "brush";
const dragKind = ref<DragKind | null>(null);
const draggingId = ref<string | null>(null);
const catDrop = ref<{ id: string; mode: "before" | "after" | "into" } | null>(null);
const brushDrop = ref<{ id: string; after: boolean } | null>(null);
let suppressClickUntil = 0;

type TouchDragSession = {
  kind: DragKind;
  id: string;
  pointerId: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  immediate: boolean;
  active: boolean;
  timer: number | null;
  sourceEl: HTMLElement;
  ghost: HTMLElement | null;
};
let touchDrag: TouchDragSession | null = null;

/** Every brush entry, including ones imported after startup. */
const entries = computed<ToolEntry[]>(() => {
  void props.bridge.ui.presetsVersion;
  return findGroup("brush")?.entries ?? [];
});

/** Set of all built-in brush IDs across built-in category definitions. */
const knownBuiltinBrushIds = computed<Set<string>>(() => {
  const set = new Set<string>();
  for (const cat of BUILTIN_BRUSH_CATEGORIES) {
    for (const id of cat.defaultBrushIds ?? []) {
      set.add(id);
    }
  }
  return set;
});

/** Whether at least one `.abcbru`-imported brush is registered. */
const hasImportedBrushes = computed<boolean>(() =>
  entries.value.some((entry) => !knownBuiltinBrushIds.value.has(entry.id)),
);

/** Resolves a category metadata record by ID, or null if stale. */
function resolveCategoryRecord(id: string): ResolvedCategory | null {
  const hidden = brushLibraryStore.hiddenCategoryIds.includes(id);
  const builtin = BUILTIN_BRUSH_CATEGORIES.find((c) => c.id === id);
  if (builtin) {
    return {
      id: builtin.id,
      label: builtin.label,
      builtin: true,
      hidden,
      brushIds: builtin.defaultBrushIds,
    };
  }
  if (id === "imported") {
    if (!hasImportedBrushes.value) return null;
    return {
      id: "imported",
      label: "导入",
      builtin: true,
      hidden,
      brushIds: null,
    };
  }
  const custom = brushLibraryStore.customCategories.find((c) => c.id === id);
  if (custom) {
    return {
      id: custom.id,
      label: custom.label,
      builtin: false,
      hidden: false,
      brushIds: custom.brushIds,
    };
  }
  return null;
}

/** Ordered categories shown in the left column (`manageMode` reveals hidden built-ins). */
const displayedCategories = computed<ResolvedCategory[]>(() => {
  const list: ResolvedCategory[] = [];
  for (const id of brushLibraryStore.categoryOrder) {
    const rec = resolveCategoryRecord(id);
    if (!rec) continue;
    if (rec.hidden && !manageMode.value) continue;
    list.push(rec);
  }
  return list;
});

/** Keep active `categoryId` pointing at a visible category. */
watch(
  displayedCategories,
  (cats) => {
    if (cats.length === 0) return;
    if (!cats.some((c) => c.id === categoryId.value)) {
      const preferred = cats.find((c) => c.id === "inking" || c.id === "all") ?? cats[0]!;
      categoryId.value = preferred.id;
    }
  },
  { immediate: true },
);

/** Raw member brushes for a category before custom ordering & search filter. */
function rawEntriesForCategory(catId: string): ToolEntry[] {
  if (catId === "all") return entries.value;
  if (catId === "favorites") {
    const favSet = new Set(brushLibraryStore.favorites);
    return entries.value.filter((entry) => favSet.has(entry.id));
  }
  if (catId === "imported") {
    return entries.value.filter((entry) => !knownBuiltinBrushIds.value.has(entry.id));
  }
  const rec = resolveCategoryRecord(catId);
  if (!rec || !rec.brushIds) return [];
  const memberSet = new Set(rec.brushIds);
  return entries.value.filter((entry) => memberSet.has(entry.id));
}

/** Brushes in the current category, ordered by user drag order and filtered by search. */
const visibleEntries = computed<ToolEntry[]>(() => {
  const ordered = sortBrushesForCategory(categoryId.value, rawEntriesForCategory(categoryId.value));
  const needle = query.value.trim().toLowerCase();
  if (!needle) return ordered;
  return ordered.filter((entry) => entry.label.toLowerCase().includes(needle));
});

/** Whether brush drag-reordering is currently allowed in `.brush-library-list`. */
const canReorderBrushes = computed<boolean>(
  () => !exportMode.value && query.value.trim().length === 0,
);

/** Active category record. */
const activeCategory = computed<ResolvedCategory | null>(() =>
  resolveCategoryRecord(categoryId.value),
);

/** Diameter label shown on every card. */
const sizeLabel = computed(() => `${Math.round(props.bridge.ui.brushSize)}`);

/** Empty-state prompt tailored to `收藏`, custom categories, or search. */
const emptyMessage = computed<string>(() => {
  if (query.value.trim()) return "没有匹配的笔刷";
  if (categoryId.value === "favorites") return "点击笔刷右上角星标即可加入收藏";
  if (activeCategory.value && !activeCategory.value.builtin) {
    return "可将笔刷直接拖到此分类，或在管理模式下勾选加入";
  }
  return "此分类暂无笔刷";
});

/** True when a category accepts brush drops to assign membership (`收藏` or custom). */
function canDropBrushIntoCategory(catId: string): boolean {
  if (catId === categoryId.value) return false;
  return catId === "favorites" || !isBuiltinBrushCategory(catId);
}

/** Returns an element's box when it is visibly laid out. */
function laidOutRect(el: HTMLElement | null | undefined): DOMRect | null {
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return null;
  if (getComputedStyle(el).visibility === "hidden") return null;
  return rect;
}

/** Places the brush library in dock (desktop) or float (phone/tablet) chrome. Width stops at LIBRARY_MAX_WIDTH_PX. */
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
  const topToolbar = float && document.documentElement.dataset.toolbar === "top";
  const slidersRect = topToolbar ? laidOutRect(document.getElementById("soRailSliders")) : null;
  const edgeGap = float ? gap : PLACE_DOCK_GAP_PX;
  const minLeft = topToolbar
    ? (slidersRect ? slidersRect.right : viewLeft + 44) + edgeGap
    : (dockRect ? dockRect.right : viewLeft + 56) + edgeGap;
  const left = minLeft;

  if (!float) {
    const width = Math.min(LIBRARY_MAX_WIDTH_PX, Math.max(180, viewWidth - left - gap));
    const scale = shellScale();
    const visible = viewHeight / scale;
    const top = viewTop + 52;
    const maxHeight = Math.max(180, Math.floor(visible - (top - viewTop) - gap));
    panelStyle.value = {
      left: `${Math.round(left)}px`,
      top: `${Math.round(top)}px`,
      width: `${Math.round(width)}px`,
      maxHeight: `${maxHeight}px`,
      height: undefined,
    };
    return;
  }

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

  const width = Math.min(LIBRARY_MAX_WIDTH_PX, Math.max(180, right - left));
  let finalLeft = left;
  if (topToolbar) {
    // Anchor the library directly below the brush button in top-toolbar mode.
    const anchorRect = laidOutRect(
      document.querySelector<HTMLElement>(
        '[data-chrome-id="brush"] .chrome-btn, #toolRailMount .tool-rail-group[data-group="brush"], #toolRailMount .tool-rail-group-main',
      ),
    );
    if (anchorRect) {
      const centered = anchorRect.left + anchorRect.width / 2 - width / 2;
      finalLeft = Math.min(Math.max(minLeft, centered), Math.max(minLeft, right - width));
    }
    if (dockRect) top = dockRect.bottom + gap;
  }
  const height = Math.max(180, bottom - top);
  panelStyle.value = {
    left: `${Math.round(finalLeft)}px`,
    top: `${Math.round(top)}px`,
    width: `${Math.round(width)}px`,
    maxHeight: `${Math.round(height)}px`,
    height: `${Math.round(height)}px`,
  };
}

function onViewportPlace(): void {
  if (!isOpen.value) return;
  if (placeRaf) return;
  placeRaf = requestAnimationFrame(() => {
    placeRaf = 0;
    if (isOpen.value) place();
  });
}

function cleanupTouchDrag(): void {
  window.removeEventListener("pointermove", onTouchDragMove);
  window.removeEventListener("pointerup", onTouchDragEnd);
  window.removeEventListener("pointercancel", onTouchDragEnd);
  if (touchDrag) {
    if (touchDrag.timer !== null) {
      window.clearTimeout(touchDrag.timer);
    }
    touchDrag.sourceEl.classList.remove("is-dragging");
    try {
      if (touchDrag.sourceEl.hasPointerCapture(touchDrag.pointerId)) {
        touchDrag.sourceEl.releasePointerCapture(touchDrag.pointerId);
      }
    } catch {
      // Synthetic or cancelled pointer may have already released capture.
    }
    touchDrag.ghost?.remove();
  }
  touchDrag = null;
  dragKind.value = null;
  draggingId.value = null;
  catDrop.value = null;
  brushDrop.value = null;
}

function open(): void {
  if (isOpen.value) return;
  place();
  mountedOnce.value = true;
  isOpen.value = true;
  requestAnimationFrame(() => props.bridge.apis.brushParams?.reposition());
}

function close(): void {
  if (!isOpen.value) return;
  cleanupTouchDrag();
  isOpen.value = false;
  exportMode.value = false;
  manageMode.value = false;
  assigningEntryId.value = null;
  picked.value = [];
  requestAnimationFrame(() => props.bridge.apis.brushParams?.reposition());
}

function toggle(): void {
  if (isOpen.value) close();
  else open();
}

function startExport(): void {
  manageMode.value = false;
  assigningEntryId.value = null;
  exportMode.value = true;
  picked.value = [];
  open();
}

function refresh(): void {
  renderTick.value += 1;
}

function toggleBrushParams(): void {
  props.bridge.apis.brushParams?.toggle();
}

function toggleManageMode(): void {
  manageMode.value = !manageMode.value;
  if (!manageMode.value) assigningEntryId.value = null;
}

/** Toggles favorite status from the card's top-right star button. */
function onStarClick(entryId: string): void {
  toggleFavoriteBrush(entryId);
}

/** Card click: selects for export, or activates the brush on the canvas. */
function onCardClick(entry: ToolEntry): void {
  if (performance.now() < suppressClickUntil) return;
  if (exportMode.value) {
    picked.value = picked.value.includes(entry.id)
      ? picked.value.filter((id) => id !== entry.id)
      : [...picked.value, entry.id];
    return;
  }
  props.bridge.actions.selectEntry?.(entry.id);
}

function onSelectCategory(id: string): void {
  if (performance.now() < suppressClickUntil) return;
  categoryId.value = id;
  assigningEntryId.value = null;
}

/** Prompts to create a new custom brush category via the themed in-app dialog. */
async function onCreateCategory(): Promise<void> {
  const name = await askText({
    title: "新建笔刷分类",
    label: "分类名称",
    placeholder: "例如：光影常用、人物线稿",
    confirmLabel: "创建",
    validate: (val) => validateBrushCategoryName(val),
  });
  if (!name) return;
  const created = createBrushCategory(name);
  if (created) {
    categoryId.value = created.id;
  }
}

/** Prompts to rename a user-created category. */
async function onRenameCategory(cat: ResolvedCategory): Promise<void> {
  if (cat.builtin) return;
  const name = await askText({
    title: "重命名分类",
    label: "分类名称",
    value: cat.label,
    confirmLabel: "保存",
    validate: (val) => validateBrushCategoryName(val, cat.id),
  });
  if (!name) return;
  renameBrushCategory(cat.id, name);
}

/** Confirms and deletes a user-created category (built-in categories remain protected). */
async function onDeleteCategory(cat: ResolvedCategory): Promise<void> {
  if (cat.builtin) return;
  const ok = await confirmAction({
    title: `删除分类「${cat.label}」？`,
    message: "仅移除该自定义分类标签，不会删除分类内的笔刷。",
    confirmLabel: "删除",
    danger: true,
  });
  if (!ok) return;
  deleteBrushCategory(cat.id);
}

/** Toggles visibility of a built-in category (never deletes it). */
function onToggleCategoryHidden(cat: ResolvedCategory): void {
  if (!cat.builtin) return;
  const ok = setBrushCategoryHidden(cat.id, !cat.hidden);
  if (!ok) {
    notify("至少需要保留一个可见分类", "info");
  }
}

function toggleAssignMenu(entryId: string): void {
  assigningEntryId.value = assigningEntryId.value === entryId ? null : entryId;
}

function onToggleBrushCustomCat(catId: string, entryId: string): void {
  const next = !isBrushInCustomCategory(catId, entryId);
  setBrushInCustomCategory(catId, entryId, next);
}

// —— Reorder anchor helpers & HTML5 DnD ——

const {
  commitDrop,
  onBrushDragLeave,
  onBrushDragOver,
  onBrushDragStart,
  onBrushDrop,
  onCategoryDragLeave,
  onCategoryDragOver,
  onCategoryDragStart,
  onCategoryDrop,
  onDragEnd,
} = createBrushLibraryDrag({
  dragKind,
  draggingId,
  catDrop,
  brushDrop,
  categoryId,
  exportMode,
  preferTouchReorder,
  canReorderBrushes,
  displayedCategoryIds: computed(() => displayedCategories.value.map((c) => c.id)),
  visibleEntryIds: computed(() => visibleEntries.value.map((e) => e.id)),
  canDropBrushIntoCategory,
});

// —— Touch Pointer-Ghost Drag (preserves vertical list scroll unless held or via grip) ——

function beginTouchDrag(): void {
  if (!touchDrag || touchDrag.active) return;
  touchDrag.active = true;
  touchDrag.timer = null;
  dragKind.value = touchDrag.kind;
  draggingId.value = touchDrag.id;
  touchDrag.sourceEl.classList.add("is-dragging");
  const rect = touchDrag.sourceEl.getBoundingClientRect();
  const ghost = touchDrag.sourceEl.cloneNode(true) as HTMLElement;
  ghost.classList.add(...BRUSH_DRAG_GHOST_CLASS.split(" "));
  ghost.classList.remove("is-dragging");
  ghost.removeAttribute("draggable");
  ghost.style.width = `${Math.round(rect.width)}px`;
  ghost.style.height = `${Math.round(rect.height)}px`;
  ghost.style.left = `${Math.round(touchDrag.lastX - rect.width / 2)}px`;
  ghost.style.top = `${Math.round(touchDrag.lastY - rect.height / 2)}px`;
  document.body.appendChild(ghost);
  touchDrag.ghost = ghost;
  try {
    touchDrag.sourceEl.setPointerCapture(touchDrag.pointerId);
  } catch {
    // Window listeners drive the drag even if capture is rejected.
  }
}

function updateTouchDropTarget(x: number, y: number): void {
  const session = touchDrag;
  if (!session) return;
  const ghost = session.ghost;
  if (ghost) ghost.style.visibility = "hidden";
  const hit = document.elementFromPoint(x, y);
  if (ghost) ghost.style.visibility = "";
  if (!(hit instanceof Element)) {
    catDrop.value = null;
    brushDrop.value = null;
    return;
  }

  const catEl = hit.closest<HTMLElement>("[data-brush-cat-id]");
  if (catEl) {
    const cid = catEl.dataset.brushCatId ?? "";
    if (session.kind === "category" && cid && cid !== session.id) {
      const rect = catEl.getBoundingClientRect();
      catDrop.value = {
        id: cid,
        mode: y > rect.top + rect.height / 2 ? "after" : "before",
      };
      brushDrop.value = null;
      return;
    }
    if (session.kind === "brush" && cid && canDropBrushIntoCategory(cid)) {
      catDrop.value = { id: cid, mode: "into" };
      brushDrop.value = null;
      return;
    }
  }

  if (session.kind === "brush" && canReorderBrushes.value) {
    const cardEl = hit.closest<HTMLElement>("[data-brush-card-id]");
    if (cardEl) {
      const bid = cardEl.dataset.brushCardId ?? "";
      if (bid && bid !== session.id) {
        const rect = cardEl.getBoundingClientRect();
        brushDrop.value = { id: bid, after: y > rect.top + rect.height / 2 };
        catDrop.value = null;
        return;
      }
    }
  }

  catDrop.value = null;
  brushDrop.value = null;
}

function onTouchDragMove(event: PointerEvent): void {
  if (!touchDrag || event.pointerId !== touchDrag.pointerId) return;
  touchDrag.lastX = event.clientX;
  touchDrag.lastY = event.clientY;
  const dist = Math.hypot(event.clientX - touchDrag.startX, event.clientY - touchDrag.startY);
  if (!touchDrag.active) {
    if (touchDrag.immediate) {
      if (dist < 4) return;
      beginTouchDrag();
    } else if (dist > TOUCH_DRAG_SLOP_PX) {
      // User is scrolling the list vertically — abort long-press drag!
      cleanupTouchDrag();
      return;
    } else {
      return;
    }
  }
  event.preventDefault();
  const ghost = touchDrag.ghost;
  if (ghost) {
    ghost.style.left = `${Math.round(event.clientX - ghost.offsetWidth / 2)}px`;
    ghost.style.top = `${Math.round(event.clientY - ghost.offsetHeight / 2)}px`;
  }
  updateTouchDropTarget(event.clientX, event.clientY);
}

function onTouchDragEnd(event: PointerEvent): void {
  if (!touchDrag || event.pointerId !== touchDrag.pointerId) return;
  const wasActive = touchDrag.active;
  if (wasActive) {
    suppressClickUntil = performance.now() + 320;
    commitDrop();
  }
  cleanupTouchDrag();
}

function armTouchReorder(kind: DragKind, id: string, event: PointerEvent): void {
  if (exportMode.value) return;
  if (kind === "brush" && !canReorderBrushes.value) return;
  if (event.pointerType !== "touch" && !(event.target instanceof Element && event.target.closest("[data-drag-grip]"))) {
    return;
  }
  if (event.button !== 0 && event.pointerType !== "touch") return;
  const target = event.target;
  if (
    target instanceof Element &&
    target.closest("[data-brush-star], [data-cat-action], [data-brush-cat-assign], .brush-library-assign-pop")
  ) {
    return;
  }
  if (!(event.currentTarget instanceof HTMLElement)) return;
  const fromGrip = target instanceof Element && Boolean(target.closest("[data-drag-grip]"));
  cleanupTouchDrag();
  touchDrag = {
    kind,
    id,
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    lastX: event.clientX,
    lastY: event.clientY,
    immediate: fromGrip,
    active: false,
    timer: fromGrip
      ? null
      : window.setTimeout(() => {
          beginTouchDrag();
        }, TOUCH_LONG_PRESS_MS),
    sourceEl: event.currentTarget,
    ghost: null,
  };
  window.addEventListener("pointermove", onTouchDragMove, { passive: false });
  window.addEventListener("pointerup", onTouchDragEnd);
  window.addEventListener("pointercancel", onTouchDragEnd);
}

function cancelExport(): void {
  exportMode.value = false;
  picked.value = [];
}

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

/** Closes the panel when clicking outside it, its openers, params panel, or active modals. */
function onDocPointer(event: PointerEvent): void {
  if (!isOpen.value) return;
  const target = event.target;
  if (!(target instanceof Element)) return;
  if (target.closest(".ui-dialog-backdrop")) return;
  if (panelEl.value?.contains(target)) {
    if (
      assigningEntryId.value &&
      !target.closest("[data-brush-cat-assign], .brush-library-assign-pop")
    ) {
      assigningEntryId.value = null;
    }
    return;
  }
  if (target.closest(".brush-params-panel")) return;
  if (target.closest("[data-chrome-id='library']")) return;
  if (target.closest("[data-chrome-id='brush']")) return;
  if (target.closest('.tool-rail-group[data-group="brush"]')) return;
  close();
}

/** Escape closes the library unless an in-app modal dialog owns Escape. */
function onDocKey(event: KeyboardEvent): void {
  if (event.key !== "Escape" || !isOpen.value) return;
  if (document.querySelector(".ui-dialog-backdrop")) return;
  event.preventDefault();
  event.stopPropagation();
  if (assigningEntryId.value) {
    assigningEntryId.value = null;
    return;
  }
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
  cleanupTouchDrag();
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
    <Transition v-bind="EXPAND_POPOVER_TRANSITION">
      <div
        v-if="mountedOnce"
        v-show="isOpen"
        ref="panelEl"
        :class="[BRUSH_LIBRARY_CLASS, { 'is-managing': manageMode }]"
        role="dialog"
        aria-label="笔刷库"
        :style="panelStyle"
      >
        <div :class="BRUSH_LIBRARY_HEAD_CLASS">
          <strong :class="BRUSH_LIBRARY_HEAD_TITLE_CLASS">{{ exportMode ? "导出笔刷" : manageMode ? "笔刷库 · 管理" : "笔刷库" }}</strong>
          <div :class="BRUSH_LIBRARY_HEAD_ACTIONS_CLASS">
            <button
              v-if="!exportMode"
              type="button"
              :class="BRUSH_LIBRARY_HEAD_BTN_CLASS"
              data-brush-cat-create
              aria-label="新建分类"
              title="新建分类"
              @click="onCreateCategory"
            >
              <span v-html="iconHtml('create_new_folder')"></span>
            </button>
            <button
              v-if="!exportMode"
              type="button"
              :class="[BRUSH_LIBRARY_HEAD_BTN_CLASS, { 'is-active': manageMode }]"
              data-brush-manage-toggle
              aria-label="管理分类与排序"
              title="管理分类与排序"
              :aria-pressed="manageMode ? 'true' : 'false'"
              @click="toggleManageMode"
            >
              <span v-html="iconHtml('checklist')"></span>
            </button>
            <button
              v-if="!exportMode"
              type="button"
              :class="[BRUSH_LIBRARY_TUNE_CLASS, { 'is-active': bridge.ui.brushParamsOpen }]"
              data-brush-params-toggle
              aria-label="笔刷参数"
              title="笔刷参数"
              :aria-expanded="bridge.ui.brushParamsOpen ? 'true' : 'false'"
              @click="toggleBrushParams"
            >
              <span v-html="iconHtml('tune')"></span>
            </button>
            <button type="button" :class="BRUSH_LIBRARY_CLOSE_CLASS" aria-label="关闭笔刷库" @click="close">
              <span v-html="iconHtml('close')"></span>
            </button>
          </div>
        </div>

        <input
          v-model="query"
          type="search"
          :class="BRUSH_LIBRARY_SEARCH_CLASS"
          placeholder="搜索笔刷"
          aria-label="搜索笔刷"
        />

        <div :class="BRUSH_LIBRARY_BODY_CLASS">
          <div :class="BRUSH_LIBRARY_NAV_CLASS" role="tablist" aria-label="笔刷分类">
            <div
              v-for="category in displayedCategories"
              :key="category.id"
              :class="[BRUSH_LIBRARY_CAT_ROW_CLASS, {
                'is-active': category.id === categoryId,
                'is-hidden-cat': category.hidden,
                'is-drop-before': catDrop?.id === category.id && catDrop.mode === 'before',
                'is-drop-after': catDrop?.id === category.id && catDrop.mode === 'after',
                'is-drop-target': catDrop?.id === category.id && catDrop.mode === 'into',
              }]"
              :data-brush-cat-id="category.id"
              :draggable="!exportMode && !preferTouchReorder"
              @pointerdown="armTouchReorder('category', category.id, $event)"
              @dragstart="onCategoryDragStart(category.id, $event)"
              @dragover="onCategoryDragOver(category.id, $event)"
              @dragleave="onCategoryDragLeave(category.id)"
              @drop="onCategoryDrop(category.id, $event)"
              @dragend="onDragEnd"
            >
              <span
                v-if="manageMode"
                :class="BRUSH_LIBRARY_GRIP_CLASS"
                data-drag-grip
                aria-hidden="true"
                v-html="iconHtml('grip_vertical', BRUSH_ICON_14_CLASS)"
              ></span>
              <button
                type="button"
                :class="[BRUSH_LIBRARY_CAT_CLASS, { 'is-active': category.id === categoryId }]"
                role="tab"
                :aria-selected="category.id === categoryId ? 'true' : 'false'"
                @click="onSelectCategory(category.id)"
              >
                <span :class="BRUSH_LIBRARY_CAT_LABEL_CLASS">{{ category.label }}</span>
              </button>

              <div v-if="manageMode" :class="BRUSH_LIBRARY_CAT_ACTIONS_CLASS" data-cat-action>
                <button
                  v-if="category.builtin"
                  type="button"
                  :class="BRUSH_LIBRARY_CAT_BTN_CLASS"
                  data-cat-hide
                  :aria-label="category.hidden ? `显示${category.label}` : `隐藏${category.label}`"
                  :title="category.hidden ? '显示分类' : '隐藏分类'"
                  @click.stop="onToggleCategoryHidden(category)"
                  v-html="iconHtml(category.hidden ? 'visibility_off' : 'visibility', BRUSH_ICON_14_CLASS)"
                ></button>
                <template v-else>
                  <button
                    type="button"
                    :class="BRUSH_LIBRARY_CAT_BTN_CLASS"
                    data-cat-rename
                    :aria-label="`重命名${category.label}`"
                    title="重命名"
                    @click.stop="onRenameCategory(category)"
                    v-html="iconHtml('edit', BRUSH_ICON_14_CLASS)"
                  ></button>
                  <button
                    type="button"
                    :class="[BRUSH_LIBRARY_CAT_BTN_CLASS, 'is-danger']"
                    data-cat-delete
                    :aria-label="`删除${category.label}`"
                    title="删除分类"
                    @click.stop="onDeleteCategory(category)"
                    v-html="iconHtml('delete', BRUSH_ICON_14_CLASS)"
                  ></button>
                </template>
              </div>
            </div>
          </div>

          <div :class="BRUSH_LIBRARY_LIST_CLASS" role="listbox" aria-label="笔刷列表">
            <p v-if="visibleEntries.length === 0" :class="BRUSH_LIBRARY_EMPTY_CLASS">{{ emptyMessage }}</p>
            <div
              v-for="entry in visibleEntries"
              :key="`${entry.id}-${renderTick}`"
              :class="[BRUSH_LIBRARY_CARD_CLASS,
                exportMode
                  ? { 'is-picked': picked.includes(entry.id) }
                  : { 'is-active': entry.id === bridge.ui.activeEntryId },
                {
                  'is-drop-before': brushDrop?.id === entry.id && !brushDrop.after,
                  'is-drop-after': brushDrop?.id === entry.id && brushDrop.after,
                },
              ]"
              :data-brush-card-id="entry.id"
              role="option"
              tabindex="0"
              :aria-label="entry.label"
              :aria-selected="
                (exportMode ? picked.includes(entry.id) : entry.id === bridge.ui.activeEntryId)
                  ? 'true'
                  : 'false'
              "
              :draggable="canReorderBrushes && !preferTouchReorder"
              @click="onCardClick(entry)"
              @keydown.enter.prevent="onCardClick(entry)"
              @keydown.space.prevent="onCardClick(entry)"
              @pointerdown="armTouchReorder('brush', entry.id, $event)"
              @dragstart="onBrushDragStart(entry.id, $event)"
              @dragover="onBrushDragOver(entry.id, $event)"
              @dragleave="onBrushDragLeave(entry.id)"
              @drop="onBrushDrop(entry.id, $event)"
              @dragend="onDragEnd"
            >
              <BrushStrokePreview :entry="entry" />

              <!-- Top-left drag handle & custom-category membership button in manage mode -->
              <div v-if="manageMode && !exportMode" :class="BRUSH_LIBRARY_CARD_TOOLS_CLASS">
                <span
                  v-if="canReorderBrushes"
                  :class="[BRUSH_LIBRARY_GRIP_CLASS, 'is-card']"
                  data-drag-grip
                  title="拖拽排序"
                  aria-hidden="true"
                  v-html="iconHtml('grip_vertical', BRUSH_ICON_14_CLASS)"
                ></span>
                <button
                  v-if="brushLibraryStore.customCategories.length > 0"
                  type="button"
                  :class="BRUSH_LIBRARY_ASSIGN_BTN_CLASS"
                  data-brush-cat-assign
                  aria-label="归入自定义分类"
                  title="归入自定义分类"
                  @click.stop="toggleAssignMenu(entry.id)"
                  v-html="iconHtml('folder', BRUSH_ICON_14_CLASS)"
                ></button>
              </div>

              <!-- Top-right favorite star toggle (Image 2) -->
              <button
                v-if="!exportMode"
                type="button"
                :class="[BRUSH_LIBRARY_STAR_CLASS, { 'is-fav': isFavoriteBrush(entry.id) }]"
                data-brush-star
                :aria-label="isFavoriteBrush(entry.id) ? `取消收藏 ${entry.label}` : `收藏 ${entry.label}`"
                :aria-pressed="isFavoriteBrush(entry.id) ? 'true' : 'false'"
                :title="isFavoriteBrush(entry.id) ? '取消收藏' : '收藏笔刷'"
                @pointerdown.stop
                @click.stop="onStarClick(entry.id)"
                v-html="iconHtml(isFavoriteBrush(entry.id) ? 'star_filled' : 'star', BRUSH_ICON_15_CLASS)"
              ></button>

              <span
                v-if="exportMode"
                :class="BRUSH_LIBRARY_CHECK_CLASS"
                v-html="iconHtml(picked.includes(entry.id) ? 'check_circle' : 'circle')"
              ></span>

              <!-- Inline custom-category assignment checklist -->
              <div
                v-if="assigningEntryId === entry.id && brushLibraryStore.customCategories.length > 0"
                :class="BRUSH_LIBRARY_ASSIGN_POP_CLASS"
                @click.stop
                @pointerdown.stop
              >
                <button
                  v-for="custom in brushLibraryStore.customCategories"
                  :key="custom.id"
                  type="button"
                  :class="[BRUSH_LIBRARY_ASSIGN_ITEM_CLASS, { 'is-checked': isBrushInCustomCategory(custom.id, entry.id) }]"
                  :data-assign-cat="custom.id"
                  @click.stop="onToggleBrushCustomCat(custom.id, entry.id)"
                >
                  <span v-html="iconHtml(isBrushInCustomCategory(custom.id, entry.id) ? 'check' : 'add', BRUSH_ICON_12_CLASS)"></span>
                  <span>{{ custom.label }}</span>
                </button>
              </div>

              <span :class="BRUSH_LIBRARY_META_CLASS">
                <span class="brush-library-name">{{ entry.label }}</span>
                <span :class="BRUSH_LIBRARY_SIZE_CLASS">{{ sizeLabel }}</span>
              </span>
            </div>
          </div>
        </div>

        <div :class="BRUSH_LIBRARY_FOOT_CLASS">
          <template v-if="exportMode">
            <button type="button" :class="BRUSH_LIBRARY_IMPORT_CLASS" @click="cancelExport">取消</button>
            <button
              type="button"
              :class="BRUSH_LIBRARY_IMPORT_CLASS"
              :disabled="picked.length === 0"
              @click="confirmExport"
            >
              <span v-html="iconHtml('download')"></span><span>导出 {{ picked.length }} 个</span>
            </button>
          </template>
          <template v-else-if="manageMode">
            <span :class="BRUSH_LIBRARY_FOOT_HINT_CLASS">默认分类仅可隐藏；拖拽可调顺序</span>
            <button type="button" :class="BRUSH_LIBRARY_IMPORT_CLASS" @click="toggleManageMode">
              <span v-html="iconHtml('check')"></span><span>完成</span>
            </button>
          </template>
          <template v-else>
            <button type="button" :class="BRUSH_LIBRARY_IMPORT_CLASS" @click="bridge.actions.importBrushes?.()">
              <span v-html="iconHtml('upload')"></span><span>导入笔刷</span>
            </button>
            <button type="button" :class="BRUSH_LIBRARY_IMPORT_CLASS" @click="startExport">
              <span v-html="iconHtml('download')"></span><span>导出笔刷</span>
            </button>
          </template>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
