<!--
SPDX-FileCopyrightText: 2026 baitang_bt
SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>

SPDX-License-Identifier: MPL-2.0
-->

<!--
  Vue port of chrome-layout.ts: the flexible chrome buttons between the tool
  rail and the docks. Brush and eraser stay on the rail; everything else can
  sit on the rail or inside the shelf, and that choice plus the order is
  remembered on this browser. Layout-edit mode (bridge.ui.layoutEdit) opens
  a floating Procreate-style Tool Tray and enables unified pointer drag-and-drop
  for reordering and shelving/unshelving on both desktop and mobile.
-->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { iconHtml, toolIconHtml } from "../icons";
import {
  EXPAND_MODAL_TRANSITION,
  EXPAND_POPOVER_TRANSITION,
  EXPAND_SCRIM_TRANSITION,
} from "../ui/expand-motion-tw";
import { BTN_PRIMARY_CLASS, BTN_SECONDARY_CLASS, BTN_SM_CLASS } from "../ui/button-tw";
import {
  CHROME_BTN_CLASS,
  CHROME_DRAG_GHOST_CLASS,
  CHROME_FOLD_BADGE_CLASS,
  CHROME_LABEL_CLASS,
  CHROME_LOCK_BADGE_CLASS,
  CHROME_ROW_CLASS,
  CHROME_SHELF_BTN_CLASS,
  CHROME_SHELF_CLASS,
  CHROME_SHELF_EMPTY_CLASS,
  CHROME_SHELF_GRID_CLASS,
  CHROME_TRAY_ACTIONS_CLASS,
  CHROME_TRAY_BODY_CLASS,
  CHROME_TRAY_CLASS,
  CHROME_TRAY_CUE_ACCEPT_CLASS,
  CHROME_TRAY_CUE_REJECT_CLASS,
  CHROME_TRAY_DROP_ACCEPT_CLASS,
  CHROME_TRAY_DROP_REJECT_CLASS,
  CHROME_TRAY_EMPTY_ACCEPT_CLASS,
  CHROME_TRAY_EMPTY_CLASS,
  CHROME_TRAY_EMPTY_REJECT_CLASS,
  CHROME_TRAY_GRID_CLASS,
  CHROME_TRAY_HEAD_CLASS,
  CHROME_TRAY_HEAD_ROW_CLASS,
  CHROME_TRAY_HINT_CLASS,
  CHROME_TRAY_HOST_CLASS,
  CHROME_TRAY_PLUS_BADGE_CLASS,
  CHROME_TRAY_ROW_CLASS,
  CHROME_TRAY_TILE_CLASS,
  CHROME_TRAY_TILE_LABEL_CLASS,
  CHROME_TRAY_TITLE_CLASS,
  LAYOUT_EDIT_SCRIM_CLASS,
} from "./chrome-shelf-tw";
import { TOOLBAR_TOOL_RAIL_ACTIVE_CLASS } from "../board/top-toolbar-tw";
import { shellScale } from "../shell-scale";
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

/** Items that can be freely reordered on the toolbar but never shelved into the tray. */
const PINNED_RAIL_ITEMS: ReadonlySet<ChromeItemId> = new Set(["brush", "eraser"]);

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

/** True when this id is pinned to the toolbar rail and cannot be shelved. */
function isPinnedRailItem(id: ChromeItemId): boolean {
  return PINNED_RAIL_ITEMS.has(id);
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
    const rest = order.filter((id) => !PINNED_RAIL_ITEMS.has(id));
    order.splice(0, order.length, "brush", "eraser", ...rest);
  }
  for (const id of DEFAULT_ORDER) {
    if (!order.includes(id)) order.push(id);
  }
  const shelved: ChromeItemId[] = [];
  const shelvedSource = Array.isArray(source.shelved) ? source.shelved : DEFAULT_SHELVED;
  for (const id of shelvedSource) {
    if (typeof id === "string" && isChromeId(id) && !isPinnedRailItem(id) && !shelved.includes(id)) {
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

/** Restores built-in rail order and default shelved items while keeping live plugin rails. */
function resetLayout(): void {
  state.order = [...DEFAULT_ORDER];
  state.shelved = [...DEFAULT_SHELVED];
  syncPluginRails();
}

const shelfOpen = ref(false);
const editing = computed(() => props.bridge.ui.layoutEdit);
const draggingId = ref<ChromeItemId | null>(null);
/** Insertion point hovered by a drag: before/after a row, or onto the Tool Tray. */
const dropTarget = ref<{ id: ChromeItemId; after: boolean } | "tray" | null>(null);
/** Visual drop feedback state for the floating Tool Tray card. */
const trayDropState = ref<"none" | "accept" | "reject">("none");

/** Drop position for a row id, driving the insertion-line / gap indicator. */
function dropPos(id: ChromeItemId): "before" | "after" | null {
  const target = dropTarget.value;
  if (!target || target === "tray" || target.id !== id) return null;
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

/** Shelved rows in the non-edit popover show the icon with a text label below it. */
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
  const nextShelved = isPinnedRailItem(id) ? false : shelved;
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

/** Runs the action a button stands for. A plugin rail click also anchors the next popup. Ignored while editing. */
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

/** Closes layout-edit mode via the board bridge. */
function onDoneEdit(): void {
  props.bridge.actions.chrome?.setLayoutEdit(false);
}

/** Moves a single item into or out of the Tool Tray in one tap. */
function setShelved(id: ChromeItemId, shelved: boolean): void {
  if (shelved && isPinnedRailItem(id)) return;
  moveItem(id, null, shelved);
}

/** Resets toolbar layout (and canvas corners via bridge/event) to defaults. */
function onResetToolbarLayout(): void {
  if (props.bridge.actions.chrome?.resetToolbarLayout) {
    props.bridge.actions.chrome.resetToolbarLayout();
  } else {
    resetLayout();
    window.dispatchEvent(new CustomEvent("hcp:layout-reset"));
  }
}

// ---- Non-edit overflow shelf popover ----

const shelfBtnEl = ref<HTMLElement>();
const popoverEl = ref<HTMLElement>();
const trayEl = ref<HTMLElement>();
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

/** Opens the non-edit overflow shelf and arms the outside-close grace period. */
function openShelf(): void {
  shelfOpen.value = true;
  ignoreCloseUntil = performance.now() + 400;
  void placePopover();
}

/**
 * Shelf button toggle for non-editing mode. In edit mode the floating Tool Tray
 * is already open, so tapping the shelf button is a no-op.
 */
function toggleShelf(event?: Event): void {
  event?.stopPropagation();
  if (editing.value) return;
  if (shelfOpen.value) {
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
  if (event.button !== 0 || editing.value) return;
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
  if (open && !editing.value) void placePopover();
});

/** Close the compact overflow popover when entering edit mode (the floating Tool Tray takes over). */
watch(editing, (on) => {
  if (on) {
    shelfOpen.value = false;
  } else {
    cleanupPointerDrag();
  }
});

/** The shelf button vanishes when nothing is shelved outside edit mode. */
watch(showShelfBtn, (show) => {
  if (!show) shelfOpen.value = false;
});

/** Content growth re-clamps the popover to the window. */
watch(shelfItems, () => {
  if (shelfOpen.value && !editing.value) void placePopover();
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
  props.bridge.apis.shelf = { resetLayout };
  document.addEventListener("pointerdown", onDocPointerDown, true);
  stopAnimationListen = onAnimationChange(() => {
    animationOn.value = Boolean(animationSnapshot()?.animation);
    frameStripOn.value = animationFrameStripVisible();
  });
});

onBeforeUnmount(() => {
  if (props.bridge.apis.shelf?.resetLayout === resetLayout) {
    props.bridge.apis.shelf = undefined;
  }
  document.removeEventListener("pointerdown", onDocPointerDown, true);
  stopAnimationListen?.();
  cleanupPointerDrag();
});

// ---- Unified pointer drag-and-drop (edit mode only) ----

/** Pointer movement threshold (px) before lifting an item into a drag ghost. */
const DRAG_SLOP_PX = 6;
/** Upward offset (px) for touch ghosts so the user's finger does not cover the icon. */
const TOUCH_GHOST_OFFSET_Y = 28;
/** Edge proximity zone (px) that triggers smooth auto-scrolling on the toolbar container. */
const EDGE_SCROLL_ZONE_PX = 36;
/** Maximum auto-scroll speed (px/frame at 60fps). */
const EDGE_SCROLL_MAX_PX = 9;
/** Generous perpendicular hit padding (px) around `#dockLeft` for easier slot targeting. */
const RAIL_HIT_PAD_PX = 16;

type PointerDragSession = {
  id: ChromeItemId;
  pointerId: number;
  pointerType: string;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  active: boolean;
  fromShelved: boolean;
  sourceEl: HTMLElement;
  ghost: HTMLElement | null;
};

let pointerDrag: PointerDragSession | null = null;
let edgeScrollRaf = 0;

/** True when float chrome is in Procreate-style horizontal top-toolbar mode. */
function isTopToolbar(): boolean {
  const root = document.documentElement;
  return root.dataset.chrome === "float" && root.dataset.toolbar === "top";
}

/** True when a viewport point lies inside a rectangle with optional padding. */
function containsPoint(rect: DOMRect, x: number, y: number, pad = 0): boolean {
  return (
    x >= rect.left - pad &&
    x <= rect.right + pad &&
    y >= rect.top - pad &&
    y <= rect.bottom + pad
  );
}

/** Locates the currently scrollable toolbar container (mount or dock), if any. */
function findScrollableToolbar(): { el: HTMLElement; horizontal: boolean } | null {
  const horizontal = isTopToolbar();
  const candidates = [
    document.getElementById("chromeShelfMount"),
    document.getElementById("dockLeft"),
  ];
  for (const el of candidates) {
    if (!el) continue;
    if (horizontal ? el.scrollWidth > el.clientWidth + 1 : el.scrollHeight > el.clientHeight + 1) {
      return { el, horizontal };
    }
  }
  return null;
}

/** Computes signed edge auto-scroll velocity when the pointer is within 36px of the toolbar's ends. */
function computeEdgeScrollDelta(
  container: { el: HTMLElement; horizontal: boolean },
  x: number,
  y: number,
): number {
  const rect = container.el.getBoundingClientRect();
  if (!containsPoint(rect, x, y, RAIL_HIT_PAD_PX)) return 0;
  const pos = container.horizontal ? x : y;
  const start = container.horizontal ? rect.left : rect.top;
  const end = container.horizontal ? rect.right : rect.bottom;
  const distStart = pos - start;
  const distEnd = end - pos;
  if (distStart < EDGE_SCROLL_ZONE_PX) {
    const ratio = Math.max(0, Math.min(1, 1 - distStart / EDGE_SCROLL_ZONE_PX));
    return -(1 + ratio * (EDGE_SCROLL_MAX_PX - 1));
  }
  if (distEnd < EDGE_SCROLL_ZONE_PX) {
    const ratio = Math.max(0, Math.min(1, 1 - distEnd / EDGE_SCROLL_ZONE_PX));
    return 1 + ratio * (EDGE_SCROLL_MAX_PX - 1);
  }
  return 0;
}

/** Cancels any active toolbar edge auto-scroll rAF loop. */
function stopEdgeScroll(): void {
  if (edgeScrollRaf) {
    cancelAnimationFrame(edgeScrollRaf);
    edgeScrollRaf = 0;
  }
}

/** Runs one frame of edge auto-scroll while the pointer lingers near a scrollable toolbar edge. */
function tickEdgeScroll(): void {
  edgeScrollRaf = 0;
  if (!pointerDrag || !pointerDrag.active) return;
  const container = findScrollableToolbar();
  if (!container) return;
  const delta = computeEdgeScrollDelta(container, pointerDrag.lastX, pointerDrag.lastY);
  if (delta === 0) return;
  const prev = container.horizontal ? container.el.scrollLeft : container.el.scrollTop;
  if (container.horizontal) {
    container.el.scrollLeft += delta;
  } else {
    container.el.scrollTop += delta;
  }
  const next = container.horizontal ? container.el.scrollLeft : container.el.scrollTop;
  if (next !== prev) {
    updateDropTarget(pointerDrag.lastX, pointerDrag.lastY);
  }
  edgeScrollRaf = requestAnimationFrame(tickEdgeScroll);
}

/** Ensures the edge auto-scroll loop is running iff the pointer is in a scrollable toolbar edge zone. */
function syncEdgeScroll(x: number, y: number): void {
  const container = findScrollableToolbar();
  if (!container || computeEdgeScrollDelta(container, x, y) === 0) {
    stopEdgeScroll();
    return;
  }
  if (!edgeScrollRaf) {
    edgeScrollRaf = requestAnimationFrame(tickEdgeScroll);
  }
}

/**
 * Arms a unified pointer drag gesture (mouse, touch, and pen) for reordering
 * and shelving/unshelving while layout-edit mode is active.
 */
function onRowPointerDown(id: ChromeItemId, event: PointerEvent): void {
  if (!editing.value) return;
  if (event.button !== 0) return;
  if (!(event.currentTarget instanceof HTMLElement)) return;
  // Let direct clicks on the circular − badge shelve immediately without starting a drag.
  if (event.target instanceof Element && event.target.closest(".chrome-fold")) return;
  event.preventDefault();
  cleanupPointerDrag();
  pointerDrag = {
    id,
    pointerId: event.pointerId,
    pointerType: event.pointerType,
    startX: event.clientX,
    startY: event.clientY,
    lastX: event.clientX,
    lastY: event.clientY,
    active: false,
    fromShelved: state.shelved.includes(id),
    sourceEl: event.currentTarget,
    ghost: null,
  };
  window.addEventListener("pointermove", onPointerDragMove, { passive: false });
  window.addEventListener("pointerup", onPointerDragEnd);
  window.addEventListener("pointercancel", onPointerDragEnd);
}

/** Positions the floating drag ghost centered on the pointer (offset upward for touch). */
function positionGhost(ghost: HTMLElement, x: number, y: number, pointerType: string): void {
  const inv = 1 / shellScale();
  const offsetY = pointerType === "touch" ? TOUCH_GHOST_OFFSET_Y : 0;
  const w = ghost.offsetWidth;
  const h = ghost.offsetHeight;
  ghost.style.left = `${Math.round(x * inv - w / 2)}px`;
  ghost.style.top = `${Math.round((y - offsetY) * inv - h / 2)}px`;
}

/** Lifts the pressed item into a floating drag ghost once movement exceeds DRAG_SLOP_PX. */
function beginPointerDrag(event: PointerEvent): void {
  if (!pointerDrag) return;
  pointerDrag.active = true;
  draggingId.value = pointerDrag.id;
  pointerDrag.sourceEl.classList.add("is-dragging");
  const rect = pointerDrag.sourceEl.getBoundingClientRect();
  const inv = 1 / shellScale();
  const ghost = pointerDrag.sourceEl.cloneNode(true) as HTMLElement;
  ghost.classList.remove("is-dragging", "is-drop-before", "is-drop-after");
  ghost.classList.add(...CHROME_DRAG_GHOST_CLASS.split(" "));
  ghost.style.width = `${Math.round(rect.width * inv)}px`;
  ghost.style.height = `${Math.round(rect.height * inv)}px`;
  document.body.appendChild(ghost);
  positionGhost(ghost, event.clientX, event.clientY, pointerDrag.pointerType);
  pointerDrag.ghost = ghost;
  try {
    pointerDrag.sourceEl.setPointerCapture(event.pointerId);
  } catch {
    // Window listeners still drive the gesture without capture.
  }
}

/**
 * Resolves the rail insertion slot when the pointer hovers `#dockLeft`,
 * opening a flicker-free gap at the exact hovered slot for vertical or horizontal rails.
 */
function resolveRailDropTarget(x: number, y: number, draggedId: ChromeItemId): { id: ChromeItemId; after: boolean } | null {
  const mount = document.getElementById("chromeShelfMount");
  if (!mount) return null;
  const horizontal = isTopToolbar();
  const rows = Array.from(mount.querySelectorAll<HTMLElement>(".chrome-row[data-chrome-id]"))
    .filter((row) => !row.classList.contains("chrome-drag-ghost"));
  if (rows.length === 0) return null;

  // If the pointer is directly on the dragged rail row itself, stay neutral.
  for (const row of rows) {
    if (row.dataset.chromeId === draggedId && containsPoint(row.getBoundingClientRect(), x, y)) {
      return null;
    }
  }

  const pointerPos = horizontal ? x : y;
  for (const row of rows) {
    const id = row.dataset.chromeId;
    if (!id || !isChromeId(id) || id === draggedId) continue;
    const rect = row.getBoundingClientRect();
    const mid = horizontal ? rect.left + rect.width / 2 : rect.top + rect.height / 2;
    if (pointerPos < mid) {
      return { id, after: false };
    }
  }

  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const id = rows[i].dataset.chromeId;
    if (id && isChromeId(id) && id !== draggedId) {
      return { id, after: true };
    }
  }
  return null;
}

/**
 * Resolves the drop target and tray visual state under the pointer:
 * - Over Tool Tray (or rail shelf button): accept/reject shelving for rail items, or reorder within tray.
 * - Over `#dockLeft`: open an animated insertion gap at the hovered toolbar slot.
 */
function updateDropTarget(x: number, y: number): void {
  const session = pointerDrag;
  if (!session) return;
  const draggedId = session.id;

  const tray = trayEl.value;
  const shelfBtn = shelfBtnEl.value;
  const onTray = Boolean(tray && containsPoint(tray.getBoundingClientRect(), x, y));
  const onShelfBtn = Boolean(shelfBtn && containsPoint(shelfBtn.getBoundingClientRect(), x, y));

  if (onTray || onShelfBtn) {
    if (!session.fromShelved) {
      if (isPinnedRailItem(draggedId)) {
        trayDropState.value = "reject";
        dropTarget.value = null;
        return;
      }
      trayDropState.value = "accept";
      // Allow dropping onto a specific tray tile to shelve at that exact slot.
      if (onTray && tray) {
        const tiles = tray.querySelectorAll<HTMLElement>(".chrome-row[data-chrome-id]");
        for (let i = tiles.length - 1; i >= 0; i -= 1) {
          const tile = tiles[i];
          const rect = tile.getBoundingClientRect();
          if (!containsPoint(rect, x, y)) continue;
          const id = tile.dataset.chromeId;
          if (id && isChromeId(id)) {
            dropTarget.value = { id, after: x > rect.left + rect.width / 2 };
            return;
          }
        }
      }
      dropTarget.value = "tray";
      return;
    }

    // Dragging an already-shelved item inside the tray: support in-tray reordering.
    trayDropState.value = "none";
    if (onTray && tray) {
      const tiles = tray.querySelectorAll<HTMLElement>(".chrome-row[data-chrome-id]");
      for (let i = tiles.length - 1; i >= 0; i -= 1) {
        const tile = tiles[i];
        const rect = tile.getBoundingClientRect();
        if (!containsPoint(rect, x, y)) continue;
        const id = tile.dataset.chromeId;
        if (!id || !isChromeId(id)) continue;
        if (id === draggedId) {
          dropTarget.value = null;
          return;
        }
        dropTarget.value = { id, after: x > rect.left + rect.width / 2 };
        return;
      }
    }
    dropTarget.value = null;
    return;
  }

  trayDropState.value = "none";
  const dock = document.getElementById("dockLeft");
  if (dock && containsPoint(dock.getBoundingClientRect(), x, y, RAIL_HIT_PAD_PX)) {
    dropTarget.value = resolveRailDropTarget(x, y, draggedId);
    return;
  }
  dropTarget.value = null;
}

/** Tracks pointer movement, lifting after slop, moving the ghost, and driving edge auto-scroll. */
function onPointerDragMove(event: PointerEvent): void {
  if (!pointerDrag || event.pointerId !== pointerDrag.pointerId) return;
  pointerDrag.lastX = event.clientX;
  pointerDrag.lastY = event.clientY;
  const dx = event.clientX - pointerDrag.startX;
  const dy = event.clientY - pointerDrag.startY;
  if (!pointerDrag.active) {
    if (Math.hypot(dx, dy) <= DRAG_SLOP_PX) return;
    beginPointerDrag(event);
  }
  event.preventDefault();
  if (pointerDrag.ghost) {
    positionGhost(pointerDrag.ghost, event.clientX, event.clientY, pointerDrag.pointerType);
  }
  updateDropTarget(event.clientX, event.clientY);
  syncEdgeScroll(event.clientX, event.clientY);
}

/** Commits the pending reorder / shelve / unshelve on drop, or restores a tapped tray tile. */
function onPointerDragEnd(event: PointerEvent): void {
  if (!pointerDrag || event.pointerId !== pointerDrag.pointerId) return;
  const session = pointerDrag;
  const wasActive = session.active;
  const target = dropTarget.value;
  const dragged = session.id;
  cleanupPointerDrag();
  if (!wasActive) {
    // Tapping a shelved tile in the tray restores it to the toolbar in one tap.
    if (session.fromShelved) setShelved(dragged, false);
    return;
  }
  if (!target) return;
  if (target === "tray") {
    if (!isPinnedRailItem(dragged)) {
      moveItem(dragged, null, true);
    }
    return;
  }
  if (target.id === dragged) return;
  const targetShelved = state.shelved.includes(target.id);
  if (targetShelved && isPinnedRailItem(dragged)) return;
  moveItem(dragged, insertAnchor(target.id, target.after, targetShelved), targetShelved);
}

/** Tears down an in-progress pointer drag, edge auto-scroll loop, listeners, and ghost node. */
function cleanupPointerDrag(): void {
  stopEdgeScroll();
  window.removeEventListener("pointermove", onPointerDragMove);
  window.removeEventListener("pointerup", onPointerDragEnd);
  window.removeEventListener("pointercancel", onPointerDragEnd);
  if (pointerDrag) {
    pointerDrag.sourceEl.classList.remove("is-dragging");
    try {
      if (pointerDrag.sourceEl.hasPointerCapture(pointerDrag.pointerId)) {
        pointerDrag.sourceEl.releasePointerCapture(pointerDrag.pointerId);
      }
    } catch {
      // Capture may already be gone after pointercancel.
    }
    pointerDrag.ghost?.remove();
  }
  pointerDrag = null;
  draggingId.value = null;
  dropTarget.value = null;
  trayDropState.value = "none";
}
</script>

<template>
  <!-- Rail rows: the unshelved items in their saved order. -->
  <div
    v-for="id in railItems"
    :key="id"
    :class="[CHROME_ROW_CLASS, { 'is-drop-before': dropPos(id) === 'before', 'is-drop-after': dropPos(id) === 'after' }]"
    :data-chrome-id="id"
    @pointerdown="onRowPointerDown(id, $event)"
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
      v-if="editing && !isPinnedRailItem(id)"
      type="button"
      :class="CHROME_FOLD_BADGE_CLASS"
      :aria-label="`收纳${itemOf(id).label}`"
      :title="`收纳${itemOf(id).label}`"
      @pointerdown.stop
      @click.stop.prevent="setShelved(id, true)"
    >−</button>
    <span
      v-else-if="editing && isPinnedRailItem(id)"
      :class="CHROME_LOCK_BADGE_CLASS"
      aria-hidden="true"
      title="必留工具，可拖动排序但不可收纳"
      v-html="iconHtml('lock')"
    ></span>
  </div>

  <!-- Shelf button: opens the shelved items outside edit mode; drop target while editing. -->
  <button
    v-if="showShelfBtn"
    ref="shelfBtnEl"
    type="button"
    class="tool-rail-btn"
    :class="[TOOLBAR_TOOL_RAIL_ACTIVE_CLASS, CHROME_SHELF_BTN_CLASS, { 'is-drop': trayDropState === 'accept', 'is-active': shelfHoldsActive }]"
    data-chrome-shelf="1"
    aria-label="收纳"
    data-tooltip="收纳"
    :aria-expanded="!editing && shelfOpen"
    aria-haspopup="menu"
    @pointerdown.stop="onShelfPointerDown"
    @click.stop="onShelfClick"
    v-html="iconHtml('apps', 'tool-rail-icon')"
  ></button>

  <!-- Non-edit overflow shelf popover: shelved rows with labels, teleported beside the rail button. -->
  <Teleport to="body">
    <Transition v-bind="EXPAND_POPOVER_TRANSITION">
      <div
        v-if="!editing && shelfOpen && showShelfBtn"
        ref="popoverEl"
        :class="[CHROME_SHELF_CLASS, 'chrome-popover']"
        role="menu"
        aria-label="收纳的按钮"
        :style="popoverStyle"
      >
        <p v-if="shelfItems.length === 0" :class="CHROME_SHELF_EMPTY_CLASS">
          没有收纳的按钮
        </p>
        <div :class="CHROME_SHELF_GRID_CLASS">
          <div
            v-for="id in shelfItems"
            :key="id"
            :class="[CHROME_ROW_CLASS, 'is-shelved']"
            :data-chrome-id="id"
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
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>

  <!-- Layout-edit canvas scrim (pointer-events-none so #dockLeft and .canvas-corner stay interactive). -->
  <Teleport to="body">
    <Transition v-bind="EXPAND_SCRIM_TRANSITION">
      <div v-if="editing" :class="LAYOUT_EDIT_SCRIM_CLASS" aria-hidden="true"></div>
    </Transition>
  </Teleport>

  <!-- Layout-edit floating glass Tool Tray: auto-opened while bridge.ui.layoutEdit is true. -->
  <Teleport to="body">
    <Transition v-bind="EXPAND_MODAL_TRANSITION">
      <div v-if="editing" :class="CHROME_TRAY_HOST_CLASS">
        <section
          ref="trayEl"
          :class="[
            CHROME_TRAY_CLASS,
            {
              [CHROME_TRAY_DROP_ACCEPT_CLASS]: trayDropState === 'accept',
              [CHROME_TRAY_DROP_REJECT_CLASS]: trayDropState === 'reject',
            },
          ]"
          role="dialog"
          aria-modal="false"
          aria-label="自定义布局"
        >
          <header :class="CHROME_TRAY_HEAD_CLASS">
            <div :class="CHROME_TRAY_HEAD_ROW_CLASS">
              <h2 :class="CHROME_TRAY_TITLE_CLASS">自定义布局</h2>
              <div :class="CHROME_TRAY_ACTIONS_CLASS">
                <button
                  type="button"
                  :class="[BTN_SECONDARY_CLASS, BTN_SM_CLASS]"
                  @click="onResetToolbarLayout"
                >
                  恢复默认
                </button>
                <button
                  type="button"
                  :class="[BTN_PRIMARY_CLASS, BTN_SM_CLASS]"
                  @click="onDoneEdit"
                >
                  完成
                </button>
              </div>
            </div>
            <p :class="CHROME_TRAY_HINT_CLASS">
              拖动图标排序，点 − / + 一键进出托盘，点击画布角落配置快捷按钮
            </p>
          </header>

          <div
            v-if="shelfItems.length > 0 && trayDropState === 'accept'"
            :class="CHROME_TRAY_CUE_ACCEPT_CLASS"
            role="status"
          >
            松手收纳到托盘
          </div>
          <div
            v-else-if="shelfItems.length > 0 && trayDropState === 'reject'"
            :class="CHROME_TRAY_CUE_REJECT_CLASS"
            role="status"
          >
            必留工具不可收纳
          </div>

          <div :class="CHROME_TRAY_BODY_CLASS">
            <div
              v-if="shelfItems.length === 0"
              :class="[
                CHROME_TRAY_EMPTY_CLASS,
                {
                  [CHROME_TRAY_EMPTY_ACCEPT_CLASS]: trayDropState === 'accept',
                  [CHROME_TRAY_EMPTY_REJECT_CLASS]: trayDropState === 'reject',
                },
              ]"
            >
              <span v-html="iconHtml(trayDropState === 'reject' ? 'block' : 'apps', 'tool-rail-icon')"></span>
              <span>
                {{
                  trayDropState === "accept"
                    ? "松手收纳到托盘"
                    : trayDropState === "reject"
                      ? "必留工具不可收纳"
                      : "将工具栏图标拖到这里收纳"
                }}
              </span>
            </div>
            <div v-else :class="CHROME_TRAY_GRID_CLASS">
              <div
                v-for="id in shelfItems"
                :key="id"
                :class="[
                  CHROME_TRAY_ROW_CLASS,
                  { 'is-drop-before': dropPos(id) === 'before', 'is-drop-after': dropPos(id) === 'after' },
                ]"
                :data-chrome-id="id"
                @pointerdown="onRowPointerDown(id, $event)"
              >
                <div :class="CHROME_TRAY_TILE_CLASS" :aria-label="`放回${itemOf(id).label}`">
                  <span :class="CHROME_TRAY_PLUS_BADGE_CLASS" aria-hidden="true">+</span>
                  <span v-html="itemIcon(itemOf(id))"></span>
                  <span :class="CHROME_TRAY_TILE_LABEL_CLASS">{{ itemOf(id).label }}</span>
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>
