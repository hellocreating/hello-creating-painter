<!--
SPDX-FileCopyrightText: 2026 baitang_bt
SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>

SPDX-License-Identifier: MPL-2.0
-->

<!--
  Vue port of chrome-layout.ts: the flexible chrome buttons between the tool
  rail and the docks. Brush and eraser stay on the rail; everything else can
  sit on the rail or inside the shelf, and that choice plus the order is
  remembered on this browser. Layout-edit mode (bridge.ui.layoutEdit) turns
  on drag-to-reorder (HTML5 for mouse, pointer drag for touch) and the
  shelve/unshelve fold buttons.
-->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { iconHtml, toolIconHtml } from "../icons";
import { EXPAND_POPOVER_TRANSITION } from "../ui/expand-motion-tw";
import {
  CHROME_BTN_CLASS,
  CHROME_DRAG_GHOST_CLASS,
  CHROME_FOLD_CLASS,
  CHROME_LABEL_CLASS,
  CHROME_ROW_CLASS,
  CHROME_SHELF_BTN_CLASS,
  CHROME_SHELF_CLASS,
  CHROME_SHELF_EMPTY_CLASS,
  CHROME_SHELF_GRID_CLASS,
} from "./chrome-shelf-tw";
import { TOOLBAR_TOOL_RAIL_ACTIVE_CLASS } from "../board/top-toolbar-tw";
import { setScaledDragImage, shellScale } from "../shell-scale";
import { entryOfGroup, findGroup, railIconEntryOfGroup, resolveGroupEntryId } from "../tools/tool-set";
import type { BoardBridge } from "../board/board-ui";
import {
  animationFrameStripVisible,
  animationSnapshot,
  onAnimationChange,
  setAnimationFrameStripVisible,
} from "../animation/animation-state";
import { activePluginTool, pluginRails } from "../plugins/plugin-state";
import { runPluginCommand } from "../plugins/plugin-bridge";
import { notePluginPopupAnchor } from "../plugins/plugin-panel";

const props = defineProps<{ bridge: BoardBridge }>();

const STORAGE_KEY = "hcp-chrome-layout-v2";

type ChromeItemId = string;

type ChromeKind = "widget" | "tool";

type ChromeItem = {
  id: ChromeItemId;
  label: string;
  icon: string;
  kind: ChromeKind;
};

/** Items that can be freely reordered but never shelved into the overflow menu. */
const NON_SHELVABLE: ReadonlySet<ChromeItemId> = new Set(["brush", "eraser"]);

/** All tools and widgets, in the default rail order. */
const ITEMS: ChromeItem[] = [
  { id: "brush", label: "笔刷", icon: "brush", kind: "tool" },
  { id: "eraser", label: "橡皮", icon: "ink_eraser", kind: "tool" },
  { id: "library", label: "笔刷库", icon: "bookmarks", kind: "widget" },
  { id: "fill", label: "填充", icon: "format_color_fill", kind: "tool" },
  { id: "eyedropper", label: "吸管", icon: "colorize", kind: "tool" },
  { id: "line", label: "直线", icon: "timeline", kind: "tool" },
  { id: "shape", label: "形状", icon: "crop_square", kind: "tool" },
  { id: "selection", label: "选区", icon: "crop_free", kind: "tool" },
  { id: "view", label: "视图", icon: "pan_tool", kind: "tool" },
  { id: "color", label: "调色", icon: "palette", kind: "widget" },
  { id: "layers", label: "图层", icon: "layers", kind: "widget" },
  { id: "animation", label: "动画", icon: "animation", kind: "widget" },
  { id: "undo", label: "撤销", icon: "undo", kind: "widget" },
  { id: "redo", label: "重做", icon: "redo", kind: "widget" },
];

const DEFAULT_ORDER: ChromeItemId[] = ITEMS.map((item) => item.id);
const DEFAULT_SHELVED: ChromeItemId[] = ["library", "color", "layers", "animation", "undo", "redo"];

/** True when this id cannot be placed inside the shelf menu. */
function isNonShelvable(id: ChromeItemId): boolean {
  return NON_SHELVABLE.has(id);
}

type LayoutState = {
  order: ChromeItemId[];
  shelved: ChromeItemId[];
};

/** True when this id is a built-in chrome button or a live plugin rail button. */
function isChromeId(value: string): value is ChromeItemId {
  return ITEMS.some((item) => item.id === value) || value.includes(".");
}

/** Drops unknown ids and appends any item the saved layout does not mention. */
function sanitize(raw: unknown): LayoutState {
  const order: ChromeItemId[] = [];
  const source = raw && typeof raw === "object" ? (raw as { order?: unknown; shelved?: unknown }) : {};
  const savedOrder = Array.isArray(source.order) ? source.order : [];
  if (Array.isArray(source.order)) {
    for (const id of source.order) {
      if (typeof id === "string" && isChromeId(id) && !order.includes(id)) order.push(id);
    }
  }
  const animationIsNew = !savedOrder.includes("animation");
  const undoIsNew = !savedOrder.includes("undo");
  const redoIsNew = !savedOrder.includes("redo");
  const brushMissing = !savedOrder.includes("brush") || !savedOrder.includes("eraser");
  if (brushMissing) {
    // Older saved orders predated movable brush/eraser; prepend them cleanly.
    const rest = order.filter((id) => !NON_SHELVABLE.has(id));
    order.splice(0, order.length, "brush", "eraser", ...rest);
  }
  for (const id of DEFAULT_ORDER) {
    if (!order.includes(id)) order.push(id);
  }
  const shelved: ChromeItemId[] = [];
  const shelvedSource = Array.isArray(source.shelved) ? source.shelved : DEFAULT_SHELVED;
  for (const id of shelvedSource) {
    if (typeof id === "string" && isChromeId(id) && !isNonShelvable(id) && !shelved.includes(id)) {
      shelved.push(id);
    }
  }
  // Older layouts never listed 动画 / 撤销 / 重做. Put those new buttons in the shelf.
  if (animationIsNew && !shelved.includes("animation")) shelved.push("animation");
  if (undoIsNew && !shelved.includes("undo")) shelved.push("undo");
  if (redoIsNew && !shelved.includes("redo")) shelved.push("redo");
  return { order, shelved };
}

/** Reads the saved arrangement, or the default with color and layers shelved. */
function loadLayout(): LayoutState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return sanitize({ order: DEFAULT_ORDER, shelved: DEFAULT_SHELVED });
    return sanitize(JSON.parse(raw));
  } catch {
    return sanitize({ order: DEFAULT_ORDER, shelved: DEFAULT_SHELVED });
  }
}

const state = reactive<LayoutState>(loadLayout());

/** Persists the arrangement. Private mode keeps it for this session only. */
function saveLayout(): void {
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ order: state.order, shelved: state.shelved }),
    );
  } catch {
    // The in-memory order still applies until reload.
  }
}
const shelfOpen = ref(false);
const editing = computed(() => props.bridge.ui.layoutEdit);
const draggingId = ref<ChromeItemId | null>(null);
/** Insertion point hovered by a drag: before/after a row, or onto the shelf. */
const dropTarget = ref<{ id: ChromeItemId; after: boolean } | "shelf-btn" | null>(null);

/** Drop position for a row id, driving the insertion-line indicator. */
function dropPos(id: ChromeItemId): "before" | "after" | null {
  const target = dropTarget.value;
  if (!target || target === "shelf-btn" || target.id !== id) return null;
  return target.after ? "after" : "before";
}

const animationOn = ref(Boolean(animationSnapshot()?.animation));
const frameStripOn = ref(animationFrameStripVisible());
let stopAnimationListen: (() => void) | null = null;

/** The animation button is only useful after the painting has a timeline. */
function itemAvailable(id: ChromeItemId): boolean {
  if (id === "animation") return animationOn.value;
  if (ITEMS.some((item) => item.id === id)) return true;
  return pluginRails.value.some((rail) => rail.id === id);
}

const railItems = computed(() => state.order.filter((id) => itemAvailable(id) && !state.shelved.includes(id)));
const shelfItems = computed(() => state.order.filter((id) => itemAvailable(id) && state.shelved.includes(id)));
/** The shelf button appears once anything visible is shelved, and always while editing. */
const showShelfBtn = computed(() => shelfItems.value.length > 0 || editing.value);

/** Item record for an id that sanitize already checked. */
function itemOf(id: ChromeItemId): ChromeItem {
  const item = ITEMS.find((entry) => entry.id === id);
  if (item) return item;
  const rail = pluginRails.value.find((entry) => entry.id === id);
  if (!rail) throw new Error(`unknown chrome item ${id}`);
  return { id: rail.id, label: rail.title, icon: rail.icon, kind: "widget" };
}

/** Adds newly enabled plugin buttons after the shape tool, and drops buttons whose plugin is off. */
function syncPluginRails(): void {
  const live = new Set(pluginRails.value.map((rail) => rail.id));
  state.order = state.order.filter((id) => ITEMS.some((item) => item.id === id) || live.has(id));
  state.shelved = state.shelved.filter((id) => state.order.includes(id));
  const shapeAt = state.order.indexOf("shape");
  let insertAt = shapeAt >= 0 ? shapeAt + 1 : state.order.length;
  for (const rail of pluginRails.value) {
    if (state.order.includes(rail.id)) continue;
    state.order.splice(insertAt, 0, rail.id);
    insertAt += 1;
  }
  saveLayout();
}

watch(pluginRails, () => syncPluginRails(), { deep: true });

/** The entry a tool button currently stands for (group's remembered entry). */
function entryIdOf(item: ChromeItem): string | null {
  // Re-derive when imported brush packs register new presets.
  void props.bridge.ui.presetsVersion;
  const group = findGroup(item.id);
  if (!group) return null;
  const remembered = props.bridge.ui.groupEntries[group.id] ?? resolveGroupEntryId(group.id);
  return entryOfGroup(group, remembered).id;
}

/** Icon markup: tools follow their current entry, widgets use a fixed glyph. */
function itemIcon(item: ChromeItem): string {
  if (item.kind === "tool") {
    const entryId = entryIdOf(item);
    if (entryId) {
      const group = findGroup(item.id);
      if (group) {
        return toolIconHtml(railIconEntryOfGroup(group, entryId), "tool-rail-icon");
      }
    }
  }
  return iconHtml(item.icon, "tool-rail-icon");
}

/** Shelved rows show the icon with a text label beside it. */
function shelvedButtonHtml(item: ChromeItem): string {
  return `${itemIcon(item)}<span class="${CHROME_LABEL_CLASS}">${item.label}</span>`;
}

/** Highlights the tool button that owns the active entry. */
function isItemActive(item: ChromeItem): boolean {
  if (item.id === "animation") return frameStripOn.value;
  const activeTool = activePluginTool.value;
  if (activeTool) {
    const rail = pluginRails.value.find((entry) => entry.id === item.id);
    if (rail?.pluginId === activeTool.pluginId) return true;
  }
  if (item.kind !== "tool") return false;
  const group = findGroup(item.id);
  return Boolean(group?.entries.some((entry) => entry.id === props.bridge.ui.activeEntryId));
}

/**
 * True when a shelved tool is the current tool, so the shelf button can show the same left stripe.
 * Animation and layers stay highlighted inside the shelf, but they do not light the shelf button.
 */
const shelfHoldsActive = computed(() =>
  shelfItems.value.some((id) => id !== "animation" && id !== "layers" && isItemActive(itemOf(id))),
);

/** True when a second tap opens the tool-rail flyout (multi-entry groups). */
function hasFlyout(id: ChromeItemId): boolean {
  const group = findGroup(id);
  return Boolean(group && group.entries.length > 1);
}

/**
 * Resolves the order-array anchor for dropping before/after a row: "after"
 * maps to the next visible row in the same list, or null to append at end.
 */
function insertAnchor(id: ChromeItemId, after: boolean, shelved: boolean): ChromeItemId | null {
  if (!after) return id;
  const list = shelved ? shelfItems.value : railItems.value;
  return list[list.indexOf(id) + 1] ?? null;
}

/** Moves `id` to sit just before `before`, and sets whether it is shelved. */
function moveItem(id: ChromeItemId, before: ChromeItemId | null, shelved: boolean): void {
  const nextShelved = isNonShelvable(id) ? false : shelved;
  state.order = state.order.filter((item) => item !== id);
  if (!before) state.order.push(id);
  else {
    const index = state.order.indexOf(before);
    state.order.splice(index < 0 ? state.order.length : index, 0, id);
  }
  state.shelved = state.shelved.filter((item) => item !== id);
  if (nextShelved) state.shelved.push(id);
  saveLayout();
}

/** Puts an item into the shelf or back onto the rail without changing its order. */
function setShelved(id: ChromeItemId, shelved: boolean): void {
  if (shelved && isNonShelvable(id)) return;
  state.shelved = state.shelved.filter((item) => item !== id);
  if (shelved) state.shelved.push(id);
  saveLayout();
}

/** Runs the action a button stands for. A plugin rail click also anchors the next popup. Ignored while the layout is being edited. */
function activate(item: ChromeItem, event: MouseEvent): void {
  if (editing.value) return;
  const anchor = event.currentTarget as HTMLElement;
  if (item.kind === "widget") {
    const rail = pluginRails.value.find((entry) => entry.id === item.id);
    if (rail) {
      if (!rail.enabled) return;
      notePluginPopupAnchor(anchor);
      shelfOpen.value = false;
      void runPluginCommand(rail.pluginId, rail.command);
      return;
    }
    // Activating from the shelf always folds the shelf back up.
    shelfOpen.value = false;
    if (item.id === "library") props.bridge.apis.library?.toggle();
    else if (item.id === "color") props.bridge.actions.chrome?.openColor();
    else if (item.id === "layers") props.bridge.actions.chrome?.openLayers();
    else if (item.id === "animation") setAnimationFrameStripVisible(!animationFrameStripVisible());
    else if (item.id === "undo") document.getElementById("undoBtn")?.click();
    else if (item.id === "redo") document.getElementById("redoBtn")?.click();
    return;
  }
  const group = findGroup(item.id);
  if (!group) return;
  const active = props.bridge.ui.activeEntryId;
  const already = group.entries.some((entry) => entry.id === active);
  if (already && group.entries.length > 1) {
    if (item.id === "brush") {
      props.bridge.apis.rail?.close();
      props.bridge.apis.library?.toggle();
      return;
    }
    // Opening the flyout used to skip selectEntry. The icon stayed highlighted
    // while the engine was still on the eyedropper, so the brush drew nothing.
    const entryId = entryIdOf(item);
    if (entryId) props.bridge.actions.selectEntry?.(entryId);
    props.bridge.apis.rail?.open(item.id, anchor);
    return;
  }
  shelfOpen.value = false;
  const entryId = entryIdOf(item);
  if (entryId) props.bridge.actions.selectEntry?.(entryId);
}

// ---- Shelf popover ----

const shelfBtnEl = ref<HTMLElement>();
const popoverEl = ref<HTMLElement>();
const popoverStyle = ref({ left: "0px", top: "0px" });
/** Ignores outside-close for one gesture after opening (ghost pointerdown / double-fire). */
let ignoreCloseUntil = 0;
/** Gap between the shelf popover, the tool rail, and the window edge. */
const SHELF_GAP = 8;

/**
 * Positions the shelf popover beside the tool rail, clamped to the window.
 * The rail is wider than the shelf button, so the popover clears the rail edge
 * and leaves a gap instead of covering the rail.
 */
async function placePopover(): Promise<void> {
  // Teleport to <body> can lag one frame behind v-if; retry so we never leave
  // the menu stuck at the default (0,0) corner on a narrow phone viewport.
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await nextTick();
    const anchor = shelfBtnEl.value;
    const el = popoverEl.value;
    if (!anchor || !el) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      continue;
    }
    // Fixed coordinates are pre-scale CSS px; rects and inner size are visual.
    const inv = 1 / shellScale();
    const rect = anchor.getBoundingClientRect();
    const width = el.offsetWidth || 196;
    const height = el.offsetHeight || 120;
    const viewW = window.innerWidth * inv;
    const viewH = window.innerHeight * inv;
    const dock = document.getElementById("dockLeft")?.getBoundingClientRect();
    if (isTopToolbar()) {
      const top = Math.max(SHELF_GAP, (dock ? dock.bottom * inv : rect.bottom * inv) + SHELF_GAP);
      const maxLeft = Math.max(SHELF_GAP, viewW - width - SHELF_GAP);
      const left = Math.max(SHELF_GAP, Math.min(rect.left * inv, maxLeft));
      popoverStyle.value = { left: `${Math.round(left)}px`, top: `${Math.round(top)}px` };
      return;
    }
    const railOnLeft = !dock || dock.left * inv < viewW / 2;
    let left = rect.right * inv + SHELF_GAP;
    if (railOnLeft && dock) left = Math.max(left, dock.right * inv + SHELF_GAP);
    if (left + width > viewW - SHELF_GAP) {
      let flipped = rect.left * inv - width - SHELF_GAP;
      if (!railOnLeft && dock) flipped = Math.min(flipped, dock.left * inv - width - SHELF_GAP);
      left = Math.max(SHELF_GAP, Math.min(flipped, viewW - width - SHELF_GAP));
    }
    const top = Math.max(SHELF_GAP, Math.min(rect.top * inv, viewH - height - SHELF_GAP));
    popoverStyle.value = { left: `${Math.round(left)}px`, top: `${Math.round(top)}px` };
    return;
  }
}

/** Opens the shelf and arms the outside-close grace period. */
function openShelf(): void {
  shelfOpen.value = true;
  ignoreCloseUntil = performance.now() + 400;
  void placePopover();
}

/**
 * Shelf button: toggle. Opening uses a short grace so a trailing pointerdown
 * from the same tap cannot close the menu before it paints.
 */
function toggleShelf(event?: Event): void {
  event?.stopPropagation();
  if (shelfOpen.value && !editing.value) {
    shelfOpen.value = false;
    return;
  }
  openShelf();
}

/**
 * Pointer opens/closes immediately (before click). Marks the target so the
 * following synthetic click does not toggle a second time.
 */
function onShelfPointerDown(event: PointerEvent): void {
  if (event.button !== 0) return;
  const el = event.currentTarget as HTMLElement;
  el.dataset.shelfPointer = "1";
  toggleShelf(event);
}

/** Keyboard activation (no preceding pointer) still toggles via click. */
function onShelfClick(event: MouseEvent): void {
  const el = event.currentTarget as HTMLElement;
  if (el.dataset.shelfPointer === "1") {
    delete el.dataset.shelfPointer;
    event.preventDefault();
    return;
  }
  toggleShelf(event);
}

watch(shelfOpen, (open) => {
  if (open) void placePopover();
});

/**
 * True if the shelf was already open when layout edit began. Leaving edit
 * closes the popover only when it was forced open for editing.
 */
let shelfWasOpenBeforeEdit = false;

/**
 * Entering edit opens the shelf so items can be dragged out of it.
 * Leaving edit restores the prior open state (closes if it was closed).
 */
watch(editing, (on) => {
  if (on) {
    shelfWasOpenBeforeEdit = shelfOpen.value;
    if (showShelfBtn.value) openShelf();
    return;
  }
  if (!shelfWasOpenBeforeEdit) shelfOpen.value = false;
});
/** The shelf button vanishes when nothing is shelved outside edit mode. */
watch(showShelfBtn, (show) => {
  if (!show) shelfOpen.value = false;
});
/** Content growth re-clamps the popover to the window. */
watch([shelfItems, editing], () => {
  if (shelfOpen.value) void placePopover();
});

/** Closes the shelf when the pointer lands outside it (not while editing). */
const onDocPointerDown = (event: PointerEvent): void => {
  if (editing.value || !shelfOpen.value) return;
  if (performance.now() < ignoreCloseUntil) return;
  const target = event.target;
  if (!(target instanceof Node)) return;
  if (popoverEl.value?.contains(target)) return;
  if (shelfBtnEl.value?.contains(target)) return;
  if (target instanceof Element && target.closest("#chromeShelfMount")) return;
  shelfOpen.value = false;
};

onMounted(() => {
  document.addEventListener("pointerdown", onDocPointerDown, true);
  stopAnimationListen = onAnimationChange(() => {
    animationOn.value = Boolean(animationSnapshot()?.animation);
    frameStripOn.value = animationFrameStripVisible();
  });
});
onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", onDocPointerDown, true);
  stopAnimationListen?.();
  cleanupTouchDrag();
});

// ---- Drag to reorder / shelve (edit mode only) ----

/** Coarse pointers (phones/tablets) skip HTML5 DnD; touch uses pointer drag. */
const preferTouchReorder = ref(
  typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches,
);

const TOUCH_DRAG_SLOP_PX = 10;

type TouchDragSession = {
  id: ChromeItemId;
  pointerId: number;
  startX: number;
  startY: number;
  active: boolean;
  sourceEl: HTMLElement;
  ghost: HTMLElement | null;
};

let touchDrag: TouchDragSession | null = null;

function onDragStart(_id: ChromeItemId, event: DragEvent): void {
  // Unified pointer-based drag handles both mouse and touch in edit mode.
  event.preventDefault();
}

/** True when float chrome is in Procreate-style horizontal top-toolbar mode. */
function isTopToolbar(): boolean {
  const root = document.documentElement;
  return root.dataset.chrome === "float" && root.dataset.toolbar === "top";
}

/** True when horizontal top-toolbar items flow right-to-left. */
function isTopRtl(): boolean {
  return isTopToolbar() && document.documentElement.dataset.toolbarDir === "rtl";
}

/**
 * Tracks the hovered row half as the insertion point. Rail rows stack
 * vertically in left mode and horizontally in top mode; rects and client
 * coords are both visual px, so the ratio ignores the shell scale.
 */
function onRowDragOver(id: ChromeItemId, shelved: boolean, event: DragEvent): void {
  if (!editing.value || !draggingId.value) return;
  event.preventDefault();
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
  let after: boolean;
  if (shelved || isTopToolbar()) {
    const pastMid = event.clientX > rect.left + rect.width / 2;
    after = !shelved && isTopRtl() ? !pastMid : pastMid;
  } else {
    after = event.clientY > rect.top + rect.height / 2;
  }
  dropTarget.value = { id, after };
}

function onRowDragLeave(id: ChromeItemId): void {
  const target = dropTarget.value;
  if (target && target !== "shelf-btn" && target.id === id) dropTarget.value = null;
}

/** Dropping on a row half inserts the dragged item before or after it. */
function onRowDrop(id: ChromeItemId, shelved: boolean, event: DragEvent): void {
  event.preventDefault();
  event.stopPropagation();
  const target = dropTarget.value;
  dropTarget.value = null;
  const dragged = draggingId.value;
  draggingId.value = null;
  if (!dragged || dragged === id) return;
  const after = target && target !== "shelf-btn" && target.id === id ? target.after : false;
  moveItem(dragged, insertAnchor(id, after, shelved), shelved);
}

function onShelfBtnDragOver(event: DragEvent): void {
  if (!editing.value || !draggingId.value) return;
  event.preventDefault();
  dropTarget.value = "shelf-btn";
}

/** Dropping on the shelf button or the shelf body shelves the dragged item. */
function onShelfDrop(event: DragEvent): void {
  event.preventDefault();
  dropTarget.value = null;
  const dragged = draggingId.value;
  draggingId.value = null;
  if (!dragged) return;
  moveItem(dragged, null, true);
}

function onShelfBodyDragOver(event: DragEvent): void {
  if (!editing.value) return;
  event.preventDefault();
}

/**
 * Arms a unified pointer reorder gesture (mouse, touch, and pen) for both
 * top and left toolbars; fold buttons are excluded so a tap still shelves/unshelves.
 */
function onRowPointerDown(id: ChromeItemId, event: PointerEvent): void {
  if (!editing.value) return;
  if (event.button !== 0) return;
  const target = event.target;
  if (target instanceof Element && target.closest(".chrome-fold")) return;
  if (!(event.currentTarget instanceof HTMLElement)) return;
  event.preventDefault();
  cleanupTouchDrag();
  touchDrag = {
    id,
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    active: false,
    sourceEl: event.currentTarget,
    ghost: null,
  };
  window.addEventListener("pointermove", onTouchDragMove, { passive: false });
  window.addEventListener("pointerup", onTouchDragEnd);
  window.addEventListener("pointercancel", onTouchDragEnd);
}

/** Starts the ghost once the finger moves past the slop threshold. */
function beginTouchDrag(event: PointerEvent): void {
  if (!touchDrag) return;
  touchDrag.active = true;
  draggingId.value = touchDrag.id;
  touchDrag.sourceEl.classList.add("is-dragging");
  const rect = touchDrag.sourceEl.getBoundingClientRect();
  const ghost = touchDrag.sourceEl.cloneNode(true) as HTMLElement;
  ghost.classList.add(...CHROME_DRAG_GHOST_CLASS.split(" "));
  ghost.classList.remove("is-dragging");
  ghost.removeAttribute("draggable");
  ghost.style.width = `${Math.round(rect.width)}px`;
  ghost.style.height = `${Math.round(rect.height)}px`;
  ghost.style.left = `${Math.round(rect.left)}px`;
  ghost.style.top = `${Math.round(rect.top)}px`;
  document.body.appendChild(ghost);
  touchDrag.ghost = ghost;
  try {
    touchDrag.sourceEl.setPointerCapture(event.pointerId);
  } catch {
    // Window listeners still drive the gesture without capture.
  }
}

/** True when a viewport point lies inside a rectangle. */
function containsPoint(rect: DOMRect, x: number, y: number): boolean {
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}

/**
 * Resolves the drop indicator under the finger from button rectangles.
 * The floating drag ghost is ignored. A point on the dragged button cancels
 * the move. A point on the shelf padding, and not on a button, shelves the
 * item at the end.
 */
function updateTouchDropTarget(x: number, y: number): void {
  const rows = document.querySelectorAll<HTMLElement>(".chrome-row[data-chrome-id]");
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    if (row.classList.contains("chrome-drag-ghost")) continue;
    const rect = row.getBoundingClientRect();
    if (!containsPoint(rect, x, y)) continue;
    const id = row.dataset.chromeId;
    if (!id || !isChromeId(id)) continue;
    if (id === touchDrag?.id) {
      dropTarget.value = null;
      return;
    }
    const shelved = row.classList.contains("is-shelved");
    let after: boolean;
    if (shelved || isTopToolbar()) {
      const pastMid = x > rect.left + rect.width / 2;
      after = !shelved && isTopRtl() ? !pastMid : pastMid;
    } else {
      after = y > rect.top + rect.height / 2;
    }
    dropTarget.value = { id, after };
    return;
  }
  const shelf = document.querySelector<HTMLElement>(".chrome-shelf");
  const shelfBtn = document.querySelector<HTMLElement>("[data-chrome-shelf='1']");
  const onShelf = Boolean(shelf && containsPoint(shelf.getBoundingClientRect(), x, y));
  const onShelfBtn = Boolean(shelfBtn && containsPoint(shelfBtn.getBoundingClientRect(), x, y));
  dropTarget.value = onShelf || onShelfBtn ? "shelf-btn" : null;
}

function onTouchDragMove(event: PointerEvent): void {
  if (!touchDrag || event.pointerId !== touchDrag.pointerId) return;
  const dx = event.clientX - touchDrag.startX;
  const dy = event.clientY - touchDrag.startY;
  if (!touchDrag.active) {
    if (Math.hypot(dx, dy) < TOUCH_DRAG_SLOP_PX) return;
    beginTouchDrag(event);
  }
  event.preventDefault();
  const ghost = touchDrag.ghost;
  if (ghost) {
    const w = ghost.offsetWidth;
    const h = ghost.offsetHeight;
    ghost.style.left = `${Math.round(event.clientX - w / 2)}px`;
    ghost.style.top = `${Math.round(event.clientY - h / 2)}px`;
  }
  updateTouchDropTarget(event.clientX, event.clientY);
}

/** Applies the pending drop (or cancels) and tears down listeners/ghost. */
function onTouchDragEnd(event: PointerEvent): void {
  if (!touchDrag || event.pointerId !== touchDrag.pointerId) return;
  const session = touchDrag;
  const wasActive = session.active;
  const target = dropTarget.value;
  const dragged = session.id;
  cleanupTouchDrag();
  if (!wasActive || !target) return;
  if (target === "shelf-btn") {
    moveItem(dragged, null, true);
    return;
  }
  if (target.id === dragged) return;
  const shelved = state.shelved.includes(target.id);
  moveItem(dragged, insertAnchor(target.id, target.after, shelved), shelved);
}

/** Clears an in-progress touch drag without committing a move. */
function cleanupTouchDrag(): void {
  window.removeEventListener("pointermove", onTouchDragMove);
  window.removeEventListener("pointerup", onTouchDragEnd);
  window.removeEventListener("pointercancel", onTouchDragEnd);
  if (touchDrag) {
    touchDrag.sourceEl.classList.remove("is-dragging");
    try {
      if (touchDrag.sourceEl.hasPointerCapture(touchDrag.pointerId)) {
        touchDrag.sourceEl.releasePointerCapture(touchDrag.pointerId);
      }
    } catch {
      // Capture may already be gone after pointercancel.
    }
    touchDrag.ghost?.remove();
  }
  touchDrag = null;
  draggingId.value = null;
  dropTarget.value = null;
}
</script>

<template>
  <!-- Rail rows: the unshelved items in their saved order. -->
  <div
    v-for="id in railItems"
    :key="id"
    :class="[CHROME_ROW_CLASS, { 'is-drop-before': dropPos(id) === 'before', 'is-drop-after': dropPos(id) === 'after' }]"
    :data-chrome-id="id"
    :draggable="editing && !preferTouchReorder"
    @pointerdown="onRowPointerDown(id, $event)"
    @dragstart="onDragStart(id, $event)"
    @dragover="onRowDragOver(id, false, $event)"
    @dragleave="onRowDragLeave(id)"
    @drop="onRowDrop(id, false, $event)"
  >
    <button
      type="button"
      class="tool-rail-btn"
      :class="[TOOLBAR_TOOL_RAIL_ACTIVE_CLASS, CHROME_BTN_CLASS, { 'is-active': isItemActive(itemOf(id)), 'has-flyout': hasFlyout(id) }]"
      :data-chrome-id="id"
      :aria-label="itemOf(id).label"
      :data-tooltip="itemOf(id).label"
      :aria-haspopup="hasFlyout(id) || id === 'library' ? 'menu' : undefined"
      :aria-expanded="id === 'library' ? 'false' : undefined"
      @click.stop="activate(itemOf(id), $event)"
      v-html="itemIcon(itemOf(id))"
    ></button>
    <button
      v-if="!isNonShelvable(id)"
      type="button"
      :class="CHROME_FOLD_CLASS"
      :aria-label="`收纳${itemOf(id).label}`"
      @click.stop.prevent="setShelved(id, true)"
    >收纳</button>
  </div>

  <!-- Shelf button: opens the shelved items; a drop target while editing. -->
  <button
    v-if="showShelfBtn"
    ref="shelfBtnEl"
    type="button"
    class="tool-rail-btn"
    :class="[TOOLBAR_TOOL_RAIL_ACTIVE_CLASS, CHROME_SHELF_BTN_CLASS, { 'is-drop': dropTarget === 'shelf-btn', 'is-active': shelfHoldsActive }]"
    data-chrome-shelf="1"
    aria-label="收纳"
    data-tooltip="收纳"
    :aria-expanded="shelfOpen"
    aria-haspopup="menu"
    @pointerdown.stop="onShelfPointerDown"
    @click.stop="onShelfClick"
    @dragover="onShelfBtnDragOver"
    @dragleave="dropTarget === 'shelf-btn' && (dropTarget = null)"
    @drop="onShelfDrop"
    v-html="iconHtml('apps', 'tool-rail-icon')"
  ></button>

  <!-- Shelf popover: shelved rows with labels, teleported beside the button. -->
  <Teleport to="body">
    <Transition v-bind="EXPAND_POPOVER_TRANSITION">
    <div
      v-if="shelfOpen && showShelfBtn"
      ref="popoverEl"
      :class="[CHROME_SHELF_CLASS, 'chrome-popover']"
      role="menu"
      aria-label="收纳的按钮"
      :style="popoverStyle"
      @dragover="onShelfBodyDragOver"
      @drop="onShelfDrop"
    >
      <p v-if="shelfItems.length === 0" :class="CHROME_SHELF_EMPTY_CLASS">
        {{ editing ? "把按钮拖到这里收纳" : "没有收纳的按钮" }}
      </p>
      <div :class="CHROME_SHELF_GRID_CLASS">
        <div
          v-for="id in shelfItems"
          :key="id"
          :class="[CHROME_ROW_CLASS, 'is-shelved', { 'is-drop-before': dropPos(id) === 'before', 'is-drop-after': dropPos(id) === 'after' }]"
          :data-chrome-id="id"
          :draggable="editing && !preferTouchReorder"
          @pointerdown="onRowPointerDown(id, $event)"
          @dragstart="onDragStart(id, $event)"
          @dragover="onRowDragOver(id, true, $event)"
          @dragleave="onRowDragLeave(id)"
          @drop="onRowDrop(id, true, $event)"
        >
          <button
            type="button"
            class="tool-rail-btn"
            :class="[CHROME_BTN_CLASS, { 'is-active': isItemActive(itemOf(id)), 'has-flyout': hasFlyout(id) }]"
            :data-chrome-id="id"
            :aria-label="itemOf(id).label"
            :data-tooltip="itemOf(id).label"
            :aria-haspopup="hasFlyout(id) || id === 'library' ? 'menu' : undefined"
            :aria-expanded="id === 'library' ? 'false' : undefined"
            @click.stop="activate(itemOf(id), $event)"
            v-html="shelvedButtonHtml(itemOf(id))"
          ></button>
          <button
            type="button"
            :class="CHROME_FOLD_CLASS"
            :aria-label="`放出${itemOf(id).label}`"
            @click.stop.prevent="setShelved(id, false)"
          >放出</button>
        </div>
      </div>
    </div>
    </Transition>
  </Teleport>
</template>
