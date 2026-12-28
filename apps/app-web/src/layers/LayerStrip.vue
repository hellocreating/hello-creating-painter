<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
/**
 * Layer strip shared by the desktop dock and the mobile layer drawer.
 *
 * Rows stay minimal, the way Sketchbook shows them: visibility eye, a preview
 * thumbnail, layer name and opacity, plus lock-alpha beside the properties gear.
 * Every editing command lives in a floating
 * secondary menu that opens when the active layer's preview is clicked again.
 * Groups render as a parent row plus indented children with a fold toggle.
 *
 * The strip never touches a brush engine: rows come from the bridge snapshot
 * and every intent goes back through `bridge.actions.layers`.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { LAYER_BLEND_MODES, type LayerBlendMode, type LayerTagColor } from "@hcp/brush-api";
import { iconHtml } from "../icons";
import { EXPAND_POP_TRANSITION } from "../ui/expand-motion-tw";
import { shellScale } from "../shell-scale";
import { startInlineEdit } from "../ui/inline-edit";
import type { BoardBridge } from "../board/board-ui";
import LayerPropertiesPopover from "./LayerPropertiesPopover.vue";
import { LAYER_TAG_COLORS, type LayerView } from "./layer-types";
import {
  LAYER_ALPHA_LOCK_BTN_CLASS,
  LAYER_ALPHA_LOCK_ICON_CLASS,
  LAYER_CLIP_ICON_CLASS,
  LAYER_CLIP_MARK_CLASS,
  LAYER_DROP_LINE_CLASS,
  LAYER_EYE_CLASS,
  LAYER_EYE_ICON_CLASS,
  LAYER_FOLD_CLASS,
  LAYER_FOLD_ICON_CLASS,
  LAYER_SETTINGS_BTN_CLASS,
  LAYER_SETTINGS_ICON_CLASS,
  LAYER_STRIP_ADD_CLASS,
  LAYER_STRIP_ADD_ICON_CLASS,
  LAYER_STRIP_BLEND_CLASS,
  LAYER_STRIP_CLASS,
  LAYER_STRIP_LIST_CLASS,
  LAYER_STRIP_MASK_CLASS,
  LAYER_STRIP_MASK_ICON_CLASS,
  LAYER_STRIP_META_CLASS,
  LAYER_STRIP_NAME_CLASS,
  LAYER_STRIP_OPACITY_CLASS,
  LAYER_STRIP_REF_CLASS,
  LAYER_STRIP_ROW_CLASS,
  LAYER_STRIP_TITLE_CLASS,
  LAYER_STRIP_TOOLS_CLASS,
  LAYER_TAG_BAR_CLASS,
  LAYER_THUMB_ALPHA_LOCK_CLASS,
  LAYER_THUMB_CLASS,
  LAYER_THUMB_GROUP_CLASS,
  LAYER_THUMB_GROUP_ICON_CLASS,
  LAYER_THUMB_IMAGE_CLASS,
  LAYER_THUMB_LOCK_CLASS,
  LAYER_THUMB_LOCK_ICON_CLASS,
} from "./layer-strip-tw";

const props = defineProps<{ bridge: BoardBridge }>();

/** Vertical band of a row a drag is pointing at. */
type DropMode = "above" | "below" | "inside";

type DropTarget = { parentId: string; index: number; rowId: string; mode: DropMode };

/** One in-flight drag; `active` flips once the pointer clears the dead zone. */
type DragState = {
  id: string;
  /** Layers that move together (selection roots). Empty until the drag arms. */
  ids: string[];
  pointerId: number;
  startX: number;
  startY: number;
  lastY: number;
  active: boolean;
  raf: number;
};

const rootEl = ref<HTMLElement | null>(null);
const listEl = ref<HTMLElement | null>(null);
const detailComp = ref<InstanceType<typeof LayerPropertiesPopover> | null>(null);
const detailEl = computed<HTMLElement | null>(() => detailComp.value?.panelEl ?? null);

/** Snapshot accessors; the controller pushes these onto the bridge. */
const views = computed(() => props.bridge.ui.layers);
const activeId = computed(() => props.bridge.ui.activeLayerId);
const caps = computed(() => props.bridge.ui.layerCaps);
const ops = computed(() => props.bridge.actions.layers);
/** Dragging needs absolute placement; engines without it get a tap-only strip. */
const canMove = computed(() => Boolean(ops.value?.move));

/** Groups whose children are hidden; expanded is the default. */
const collapsed = reactive(new Set<string>());
/** Shift-click selection; always contains the active layer after a sync. */
const multi = reactive(new Set<string>());

/** Layer the floating menu belongs to, or null when it is closed. */
const detailId = ref<string | null>(null);
/** Viewport point a right-click menu opened at; null for tap-opened menus. */
const detailAnchor = ref<{ x: number; y: number } | null>(null);
const detailStyle = ref<{ left: string; top: string }>({ left: "0px", top: "0px" });

/** Live drag, or null. Mouse/pen only: touch keeps scrolling the strip. */
let drag: DragState | null = null;
/** Rows currently dragged, for the source highlight. */
const dragSourceIds = ref<string[]>([]);
/** Drop slot under the pointer; drives the line / group outline marks. */
const dropTarget = ref<DropTarget | null>(null);
/** Whether the pointer is down past the dead zone (list cursor styling). */
const dragActive = ref(false);

/**
 * Click that follows a drop must not re-select the row. A timestamp (not a
 * boolean) so a drag that ends outside the strip can never swallow a later,
 * unrelated click.
 */
let suppressClickUntil = 0;

import {
  blendLabel,
  flattenDisplayRows,
  layerAncestorIds,
  layerSelectionRoots,
  siblingsOfLayer,
  tagColorCss,
} from "./layer-tree";

/** Visible rows top → bottom, expanding groups unless they are folded. */
const displayRows = computed<Array<{ view: LayerView; depth: number }>>(() =>
  flattenDisplayRows(views.value, collapsed),
);

/** Direct children of one parent, bottom → top, from the current snapshot. */
function siblingsOf(parentId: string): LayerView[] {
  return siblingsOfLayer(views.value, parentId);
}

/** Ancestor ids of a layer, used to forbid dropping a group into itself. */
function ancestorIds(id: string): string[] {
  return layerAncestorIds(views.value, id);
}

/**
 * Selected layers whose ancestor is not also selected.
 * Moving a group already moves its children, so those children stay out.
 */
function selectionRoots(ids: Iterable<string>): string[] {
  return layerSelectionRoots(views.value, ids);
}

/** Layers the current drag will move; the grabbed row until the drag arms. */
function draggedIds(): string[] {
  if (!drag) return [];
  return drag.ids.length ? drag.ids : [drag.id];
}

/**
 * Turns a hovered row + band into an absolute slot. `index` counts siblings
 * bottom → top with the dragged layer already removed, which is exactly what
 * the engine's `insertLayer` expects.
 */
function dropSlot(view: LayerView, mode: DropMode): { parentId: string; index: number } | null {
  const moving = new Set(draggedIds());
  if (!moving.size || moving.has(view.id)) return null;
  const blocked = (parentId: string): boolean =>
    moving.has(parentId) || ancestorIds(parentId).some((ancestor) => moving.has(ancestor));
  if (mode === "inside") {
    if (blocked(view.id)) return null;
    const kids = siblingsOf(view.id).filter((item) => !moving.has(item.id));
    return { parentId: view.id, index: kids.length };
  }
  const parentId = view.parentId || "";
  if (blocked(parentId)) return null;
  const siblings = siblingsOf(parentId).filter((item) => !moving.has(item.id));
  const anchor = siblings.findIndex((item) => item.id === view.id);
  if (anchor < 0) return null;
  return { parentId, index: mode === "above" ? anchor + 1 : anchor };
}

/** Drop slot under the pointer; null in the dead space beside the list. */
function resolveTarget(clientY: number): DropTarget | null {
  if (!drag) return null;
  const list = listEl.value;
  if (!list) return null;
  const rows = [...list.querySelectorAll<HTMLElement>(".layer-strip-row")];
  if (!rows.length) return null;
  const first = rows[0].getBoundingClientRect();
  const last = rows[rows.length - 1].getBoundingClientRect();

  // Above everything = top of the root stack.
  if (clientY < first.top) {
    const moving = new Set(draggedIds());
    const index = siblingsOf("").filter((item) => !moving.has(item.id)).length;
    return { parentId: "", index, rowId: rows[0].dataset.layerId || "", mode: "above" };
  }
  // Below everything = bottom of the root stack, even when the last visible
  // row is nested inside a group.
  if (clientY >= last.bottom) {
    return { parentId: "", index: 0, rowId: rows[rows.length - 1].dataset.layerId || "", mode: "below" };
  }

  const rowEl = rows.find((el) => {
    const rect = el.getBoundingClientRect();
    return clientY >= rect.top && clientY < rect.bottom;
  });
  if (!rowEl) return null;
  const view = views.value.find((item) => item.id === rowEl.dataset.layerId);
  if (!view) return null;
  const rect = rowEl.getBoundingClientRect();
  const ratio = (clientY - rect.top) / Math.max(1, rect.height);
  // A group's middle band means "inside", so folders are targets, not just
  // boundaries; paint rows only ever split into above / below.
  const mode: DropMode =
    view.kind === "group"
      ? ratio < 0.3
        ? "above"
        : ratio > 0.7
          ? "below"
          : "inside"
      : ratio < 0.5
        ? "above"
        : "below";
  const slot = dropSlot(view, mode);
  if (!slot) return null;
  return { ...slot, rowId: view.id, mode };
}

/** Recomputes the drop slot and repaints only when it actually changed. */
function updateDragTarget(clientY: number): void {
  if (!drag) return;
  drag.lastY = clientY;
  const next = resolveTarget(clientY);
  const prev = dropTarget.value;
  const same =
    next != null &&
    prev != null &&
    next.parentId === prev.parentId &&
    next.index === prev.index &&
    next.mode === prev.mode &&
    next.rowId === prev.rowId;
  if (same) return;
  dropTarget.value = next;
}

/** Scrolls the strip while a drag hovers near its top or bottom edge. */
function autoScrollDrag(): void {
  const list = listEl.value;
  if (!drag?.active || !list) return;
  const rect = list.getBoundingClientRect();
  const edge = 28;
  const y = drag.lastY;
  let delta = 0;
  if (y < rect.top + edge) delta = -Math.ceil((rect.top + edge - y) / 4);
  else if (y > rect.bottom - edge) delta = Math.ceil((y - (rect.bottom - edge)) / 4);
  if (delta !== 0) {
    const before = list.scrollTop;
    list.scrollTop = before + Math.max(-12, Math.min(12, delta));
    if (list.scrollTop !== before) updateDragTarget(y);
  }
  drag.raf = requestAnimationFrame(autoScrollDrag);
}

/**
 * True when the drop slot is where this block already sits, in the same order.
 * Skipping the commit keeps a no-op drag out of the undo stack.
 */
function isCurrentSlot(ids: string[], target: DropTarget): boolean {
  const moving = new Set(ids);
  const members = views.value.filter((view) => moving.has(view.id));
  if (!members.length || members.length !== ids.length) return false;
  if (members.some((view) => (view.parentId || "") !== (target.parentId || ""))) return false;
  const positions = siblingsOf(target.parentId)
    .map((view, index) => (moving.has(view.id) ? index : -1))
    .filter((index) => index >= 0);
  for (let i = 1; i < positions.length; i += 1) {
    if (positions[i] !== positions[0] + i) return false;
  }
  return positions[0] === target.index;
}

/** Ends the drag, committing the highlighted slot when asked to. */
function endDrag(commit: boolean): void {
  if (!drag) return;
  const state = drag;
  cancelAnimationFrame(state.raf);
  drag = null;
  dragActive.value = false;
  dragSourceIds.value = [];
  const target = dropTarget.value;
  dropTarget.value = null;
  if (state.active) suppressClickUntil = performance.now() + 300;
  if (commit && state.active && target) {
    const ids = state.ids.length ? state.ids : [state.id];
    if (!isCurrentSlot(ids, target)) {
      ops.value?.move?.(ids, target.parentId, target.index);
    }
  }
}

/** Mouse/pen presses on a row arm a possible drag; touch keeps scrolling. */
function onDragPointerDown(event: PointerEvent): void {
  if (!canMove.value || event.button !== 0) return;
  if (event.pointerType !== "mouse" && event.pointerType !== "pen") return;
  const target = event.target as HTMLElement;
  if (target.closest(".is-editing, [data-layer-fold], [data-layer-eye], [data-layer-alpha-lock], [data-layer-settings]")) return;
  const row = target.closest<HTMLElement>(".layer-strip-row");
  const id = row?.dataset.layerId;
  if (!row || !id) return;
  drag = {
    id,
    ids: [],
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    lastY: event.clientY,
    active: false,
    raf: 0,
  };
}

/** Past a 5px dead zone the drag becomes real and starts tracking slots. */
function onDragPointerMove(event: PointerEvent): void {
  if (!drag || event.pointerId !== drag.pointerId) return;
  if (!drag.active) {
    const movedX = Math.abs(event.clientX - drag.startX);
    const movedY = Math.abs(event.clientY - drag.startY);
    if (movedX < 5 && movedY < 5) return;
    drag.active = true;
    dragActive.value = true;
    // A row outside the Shift-set moves alone; the set itself updates when
    // the host re-renders with the new active layer.
    const basis = multi.has(drag.id) ? multi : [drag.id];
    drag.ids = selectionRoots(basis);
    dragSourceIds.value = drag.ids;
    const rowEl = listEl.value?.querySelector<HTMLElement>(
      `.layer-strip-row[data-layer-id="${drag.id}"]`,
    );
    // Capture now, not on pointerdown: plain taps must stay ordinary taps.
    // Capture can throw when the pointer already ended (or is synthetic), and
    // losing it only costs tracking outside the strip, never the drag itself.
    try {
      rowEl?.setPointerCapture(event.pointerId);
    } catch {
      // No capture: pointermove still arrives while over the panel.
    }
    drag.raf = requestAnimationFrame(autoScrollDrag);
  }
  event.preventDefault();
  updateDragTarget(event.clientY);
}

/** Drop on release, abandon on cancel. */
function onDragPointerUp(event: PointerEvent): void {
  if (!drag || event.pointerId !== drag.pointerId) return;
  endDrag(event.type !== "pointercancel");
}

// —— layer properties popover ——————————————————————————————

/** View the floating properties popover belongs to; closes when the layer is gone. */
const detailView = computed<LayerView | null>(() => {
  if (detailId.value == null) return null;
  return views.value.find((view) => view.id === detailId.value) ?? null;
});

/** Sibling bounds for enabling up / down / merge / delete / deleteHidden in the popover. */
const detailAvailability = computed(() => {
  const view = detailView.value;
  if (!view) {
    return {
      canUp: false,
      canDown: false,
      canMerge: false,
      canDelete: false,
      canDeleteHidden: false,
      multiCount: 0,
      canMergeSelected: false,
      selectedIds: [] as string[],
    };
  }
  const siblings = siblingsOf(view.parentId || "");
  const siblingIndex = siblings.findIndex((item) => item.id === view.id);
  const lower = siblingIndex > 0 ? siblings[siblingIndex - 1] : null;
  const paintCount = views.value.filter((item) => item.kind === "paint").length;
  const hiddenCount = views.value.filter((item) => !item.visible).length;
  const visiblePaintCount = views.value.filter((item) => item.visible && item.kind === "paint").length;
  return {
    canUp: siblingIndex >= 0 && siblingIndex < siblings.length - 1,
    canDown: Boolean(lower),
    canMerge: view.kind === "paint" && Boolean(lower) && lower?.kind === "paint",
    canDelete: view.kind === "group" || paintCount > 1,
    canDeleteHidden: hiddenCount > 0 && visiblePaintCount > 0,
    multiCount: multi.size,
    canMergeSelected: canMergeSelected(),
    selectedIds: [...multi],
  };
});

/**
 * True when the Shift-selection is two or more paint layers that sit in one
 * unbroken run under the same parent, which is what the engine can merge.
 */
function canMergeSelected(): boolean {
  if (multi.size < 2 || !ops.value?.mergeSelected) return false;
  const picked = views.value.filter((item) => multi.has(item.id));
  if (picked.length !== multi.size || picked.some((item) => item.kind !== "paint")) return false;
  const parent = picked[0]?.parentId || "";
  if (picked.some((item) => (item.parentId || "") !== parent)) return false;
  const slots = siblingsOf(parent)
    .map((item, index) => (multi.has(item.id) ? index : -1))
    .filter((index) => index >= 0);
  if (slots.length < 2) return false;
  for (let i = 1; i < slots.length; i += 1) {
    if (slots[i] !== slots[0] + i) return false;
  }
  return true;
}

/** 1-based position from the top, for the "3 / 5" counter in the menu head. */
const detailIndexLabel = computed(() => {
  const view = detailView.value;
  if (!view) return "";
  const index = views.value.findIndex((item) => item.id === view.id);
  return `${views.value.length - index} / ${views.value.length}`;
});

/** Gap between the properties popover, the right dock, and the viewport edge. */
const DETAIL_GAP_PX = 8;

/**
 * Places the properties popover.
 * Desktop dock chrome sticks it to the left of the right sidebar, with the
 * top edge on the layer row; if that would push the bottom past the viewport,
 * the panel shifts up until the whole card stays visible.
 * Float chrome still opens beside the strip, or at the pointer after a right-click.
 */
function positionDetail(): void {
  const detail = detailEl.value;
  if (!detail || detailId.value == null) return;
  const width = detail.offsetWidth;
  const height = detail.offsetHeight;
  // Fixed coordinates are pre-scale CSS px; rects and inner size are visual.
  const inv = 1 / shellScale();
  const viewW = window.innerWidth * inv;
  const viewH = window.innerHeight * inv;
  const row = listEl.value
    ? [...listEl.value.querySelectorAll<HTMLElement>(".layer-strip-row")].find(
        (item) => item.dataset.layerId === detailId.value,
      )
    : null;

  if (document.documentElement.dataset.chrome === "dock") {
    if (!row) return;
    const dock = document.getElementById("dockRight");
    const dockLeft = (dock?.getBoundingClientRect().left ?? window.innerWidth) * inv;
    let left = dockLeft - width - DETAIL_GAP_PX;
    if (left < DETAIL_GAP_PX) left = DETAIL_GAP_PX;
    let top = row.getBoundingClientRect().top * inv;
    const bottomLimit = viewH - DETAIL_GAP_PX;
    if (top + height > bottomLimit) top = bottomLimit - height;
    if (top < DETAIL_GAP_PX) top = DETAIL_GAP_PX;
    detailStyle.value = { left: `${Math.round(left)}px`, top: `${Math.round(top)}px` };
    return;
  }

  // Right-click menus on float chrome open at the cursor.
  if (detailAnchor.value) {
    let left = detailAnchor.value.x * inv;
    let top = detailAnchor.value.y * inv;
    if (left + width > viewW - DETAIL_GAP_PX) left = Math.max(DETAIL_GAP_PX, left - width);
    if (top + height > viewH - DETAIL_GAP_PX) top = Math.max(DETAIL_GAP_PX, viewH - height - DETAIL_GAP_PX);
    detailStyle.value = { left: `${Math.round(left)}px`, top: `${Math.round(top)}px` };
    return;
  }
  const anchor = row?.querySelector<HTMLElement>("[data-layer-settings], [data-layer-thumb]");
  const panel = rootEl.value;
  if (!anchor || !panel || !row) return;
  const rowRect = anchor.getBoundingClientRect();
  const panelRect = panel.getBoundingClientRect();
  let left: number;
  if (window.innerWidth < 480) {
    left = Math.max(DETAIL_GAP_PX, Math.round((viewW - width) / 2));
  } else {
    left = panelRect.left * inv - width - 10;
    if (left < DETAIL_GAP_PX) {
      left = Math.max(DETAIL_GAP_PX, Math.min(panelRect.right * inv + 10, viewW - width - DETAIL_GAP_PX));
    }
  }
  const top = Math.max(DETAIL_GAP_PX, Math.min(rowRect.top * inv, viewH - height - DETAIL_GAP_PX));
  detailStyle.value = { left: `${Math.round(left)}px`, top: `${Math.round(top)}px` };
}

/** Opens the properties popover for one layer, optionally at a pointer point. */
function openDetail(id: string, anchor?: { x: number; y: number }): void {
  detailId.value = id;
  detailAnchor.value = anchor ?? null;
  void nextTick(positionDetail);
}

/** Hides the properties popover and forgets which layer owned it. */
function closeDetail(): void {
  if (detailId.value == null) return;
  detailComp.value?.cancelActiveFilter();
  detailId.value = null;
  detailAnchor.value = null;
}

/**
 * Turns a name host into a text field. Committing goes back through
 * `ops.rename`, which re-renders and drops the input.
 */
function renameInPlace(host: HTMLElement, id: string): void {
  const view = views.value.find((item) => item.id === id);
  if (!view) return;
  startInlineEdit(host, {
    value: view.name,
    onCommit: (next) => ops.value?.rename(id, next),
  });
}

function onDetailResize(): void {
  void nextTick(positionDetail);
}

// —— row interactions ——————————————————————————————————————

/** Row clicks: fold, eye, alpha lock, settings, preview, or select the row. */
function onClick(event: MouseEvent): void {
  const target = event.target as HTMLElement;
  // Clicking into a rename field is text editing, not a row command.
  if (target.closest(".is-editing")) return;
  // The click that a drop synthesises must not re-select or re-open a row.
  if (performance.now() < suppressClickUntil) return;
  const row = target.closest<HTMLElement>(".layer-strip-row");
  const id = row?.dataset.layerId;
  if (!row || !id) return;

  // Shift toggles membership before select, or the following render would
  // collapse the set back to the newly active row.
  if (
    event.shiftKey &&
    canMove.value &&
    !target.closest("[data-layer-fold], [data-layer-eye], [data-layer-alpha-lock], [data-layer-settings]")
  ) {
    if (multi.has(id) && multi.size > 1) multi.delete(id);
    else multi.add(id);
    const next = multi.has(id) ? id : [...multi][0] || id;
    closeDetail();
    ops.value?.select(next, false);
    return;
  }

  if (target.closest("[data-layer-fold]")) {
    if (collapsed.has(id)) collapsed.delete(id);
    else collapsed.add(id);
    return;
  }
  if (target.closest("[data-layer-eye]")) {
    ops.value?.toggleVisible(id);
    return;
  }
  if (target.closest("[data-layer-alpha-lock]")) {
    ops.value?.toggleAlphaLock?.(id);
    return;
  }
  if (target.closest("[data-layer-settings]")) {
    if (detailId.value === id) {
      closeDetail();
      return;
    }
    if (id !== activeId.value) {
      // A gear on a Shift-selected row keeps the multi-selection so the
      // properties menu can offer "合并选中的图层".
      if (!multi.has(id)) {
        multi.clear();
        multi.add(id);
      }
      ops.value?.select(id, true);
    }
    openDetail(id);
    return;
  }
  if (target.closest("[data-layer-thumb]")) {
    // First tap selects (keeping a mobile drawer open); tapping the already
    // selected layer again reveals its secondary menu.
    if (id !== activeId.value) {
      closeDetail();
      multi.clear();
      multi.add(id);
      ops.value?.select(id, true);
      return;
    }
    if (detailId.value === id) closeDetail();
    else openDetail(id);
    return;
  }
  closeDetail();
  multi.clear();
  multi.add(id);
  ops.value?.select(id, false);
}

/**
 * Right-click opens the same menu the preview tap opens, but anchored to the
 * cursor. Desktop-only in practice; touch fires `contextmenu` only on
 * long-press, where a menu at the finger is still the right answer.
 */
function onContextMenu(event: MouseEvent): void {
  const target = event.target as HTMLElement;
  const row = target.closest<HTMLElement>(".layer-strip-row");
  const id = row?.dataset.layerId;
  if (!row || !id || drag) return;
  event.preventDefault();
  if (target.closest(".is-editing")) return;
  if (id !== activeId.value) ops.value?.select(id, true);
  openDetail(id, { x: event.clientX, y: event.clientY });
}

/** Double-clicking a name starts an in-place rename. */
function onDblClick(event: MouseEvent): void {
  const target = (event.target as HTMLElement).closest<HTMLElement>(".layer-strip-name");
  const id = target?.closest<HTMLElement>(".layer-strip-row")?.dataset.layerId;
  if (!target || !id || target.classList.contains("is-editing")) return;
  renameInPlace(target, id);
}

/** Any tap outside the menu and the strip dismisses it. */
function onDocPointerDown(event: PointerEvent): void {
  if (detailId.value == null) return;
  const target = event.target as Node | null;
  if (!target) return;
  if (detailEl.value?.contains(target) || rootEl.value?.contains(target)) return;
  closeDetail();
}

/** Escape cancels a live drag first, then the floating menu. */
function onDocKey(event: KeyboardEvent): void {
  // Escape inside a rename field cancels the rename; it must not also close
  // the menu (the input stops propagation, but this listener runs on capture).
  if (event.target instanceof HTMLInputElement) return;
  if (event.key !== "Escape") return;
  if (drag?.active) {
    event.preventDefault();
    endDrag(false);
    return;
  }
  if (detailId.value == null) return;
  event.preventDefault();
  closeDetail();
}

/** Follows the row while the strip scrolls; drops the menu when it is gone. */
function onLayout(): void {
  if (detailId.value == null) return;
  // The panel is display:none when the dock is hidden or the drawer closed,
  // so a menu left over from that state has to go.
  if (!rootEl.value?.offsetParent) {
    closeDetail();
    return;
  }
  positionDetail();
}

/** Expands the groups above `id` so the selected row is never hidden. */
function revealActive(id: string): void {
  const byId = new Map(views.value.map((view) => [view.id, view]));
  let current = byId.get(id);
  while (current?.parentId) {
    collapsed.delete(current.parentId);
    current = byId.get(current.parentId);
  }
}

// Only a *new* selection forces its ancestors open; otherwise collapsing a
// group that holds the active layer would undo itself on the next render.
watch(activeId, (next, prev) => {
  if (next && next !== prev) revealActive(next);
});

/** Drops selection ids that no longer exist; collapses to the active layer. */
watch(views, () => {
  const live = new Set(views.value.map((layer) => layer.id));
  for (const id of multi) {
    if (!live.has(id)) multi.delete(id);
  }
  if (!multi.has(activeId.value)) {
    multi.clear();
    if (activeId.value) multi.add(activeId.value);
  }
  if (detailId.value != null && !live.has(detailId.value)) closeDetail();
  void nextTick(() => {
    if (detailId.value != null) positionDetail();
  });
});

onMounted(() => {
  window.addEventListener("resize", onLayout);
  window.addEventListener("scroll", onLayout, true);
  document.addEventListener("pointerdown", onDocPointerDown, true);
  document.addEventListener("keydown", onDocKey, true);
  if (activeId.value) {
    multi.add(activeId.value);
    revealActive(activeId.value);
  }
  props.bridge.apis.layerStrips.push({ closeDetail });
});

onBeforeUnmount(() => {
  endDrag(false);
  window.removeEventListener("resize", onLayout);
  window.removeEventListener("scroll", onLayout, true);
  document.removeEventListener("pointerdown", onDocPointerDown, true);
  document.removeEventListener("keydown", onDocKey, true);
  const registered = props.bridge.apis.layerStrips;
  const index = registered.findIndex((api) => api.closeDetail === closeDetail);
  if (index >= 0) registered.splice(index, 1);
});
</script>

<template>
  <div ref="rootEl" :class="LAYER_STRIP_CLASS">
    <div :class="LAYER_STRIP_TOOLS_CLASS">
      <button type="button" :class="LAYER_STRIP_ADD_CLASS" data-layer-add @click="ops?.action('add')">
        <span v-html="iconHtml('add', LAYER_STRIP_ADD_ICON_CLASS)"></span><span>新建图层</span>
      </button>
      <button
        v-show="caps.groups"
        type="button"
        :class="LAYER_STRIP_ADD_CLASS"
        data-layer-group-add
        @click="ops?.createGroup()"
      >
        <span v-html="iconHtml('create_new_folder', LAYER_STRIP_ADD_ICON_CLASS)"></span><span>新建组</span>
      </button>
    </div>
    <div
      ref="listEl"
      :class="[LAYER_STRIP_LIST_CLASS, { 'is-drag-active': dragActive }]"
      data-layer-list
      role="listbox"
      aria-label="图层列表"
      :aria-multiselectable="canMove ? 'true' : 'false'"
      @click="onClick"
      @dblclick="onDblClick"
      @contextmenu="onContextMenu"
      @pointerdown="onDragPointerDown"
      @pointermove="onDragPointerMove"
      @pointerup="onDragPointerUp"
      @pointercancel="onDragPointerUp"
      @scroll.passive="onLayout"
    >
      <template v-for="row in displayRows" :key="row.view.id">
        <div
          v-if="dropTarget && dropTarget.mode === 'above' && dropTarget.rowId === row.view.id"
          :class="LAYER_DROP_LINE_CLASS"
          aria-hidden="true"
          :style="{ marginLeft: `calc(2px + ${row.depth} * 14px)` }"
        ></div>
        <div
          :class="[LAYER_STRIP_ROW_CLASS, {
            'is-active': row.view.id === activeId,
            'is-multi': multi.size > 1 && multi.has(row.view.id),
            'is-hidden': !row.view.visible,
            'is-group': row.view.kind === 'group',
            'is-clipping': row.view.clipping,
            'has-tag': row.view.tagColor > 0,
            'is-drag-source': dragSourceIds.includes(row.view.id),
            'is-drop-inside': dropTarget?.mode === 'inside' && dropTarget.rowId === row.view.id,
          }]"
          :data-layer-id="row.view.id"
          :data-layer-kind="row.view.kind"
          role="option"
          :aria-selected="row.view.id === activeId || (multi.size > 1 && multi.has(row.view.id))"
          :style="{
            '--layer-depth': row.depth,
            ...(tagColorCss(row.view.tagColor) ? { '--layer-tag-color': tagColorCss(row.view.tagColor)! } : {}),
          }"
        >
          <span v-if="row.view.tagColor > 0" :class="LAYER_TAG_BAR_CLASS" aria-hidden="true"></span>
          <button
            v-if="row.view.kind === 'group'"
            type="button"
            :class="LAYER_FOLD_CLASS"
            data-layer-fold
            :aria-label="collapsed.has(row.view.id) ? '展开组' : '折叠组'"
            :aria-expanded="!collapsed.has(row.view.id)"
          >
            <span
              v-html="iconHtml(collapsed.has(row.view.id) ? 'chevron_right' : 'expand_more', LAYER_FOLD_ICON_CLASS)"
            ></span>
          </button>
          <span v-else :class="[LAYER_FOLD_CLASS, 'layer-fold-spacer']" aria-hidden="true"></span>
          <button
            type="button"
            :class="LAYER_EYE_CLASS"
            data-layer-eye
            :aria-label="row.view.visible ? '隐藏图层' : '显示图层'"
            :aria-pressed="row.view.visible"
          >
            <span
              v-html="iconHtml(row.view.visible ? 'visibility' : 'visibility_off', LAYER_EYE_ICON_CLASS)"
            ></span>
          </button>
          <span v-if="row.view.clipping" :class="LAYER_CLIP_MARK_CLASS" title="剪贴蒙版" aria-hidden="true">
            <span v-html="iconHtml('clipping_mask', LAYER_CLIP_ICON_CLASS)"></span>
          </span>
          <button
            type="button"
            :class="LAYER_THUMB_CLASS"
            data-layer-thumb
            :aria-label="`图层预览 ${row.view.name}`"
            :aria-expanded="detailId === row.view.id ? 'true' : 'false'"
          >
            <img
              v-if="row.view.thumbnail"
              :class="LAYER_THUMB_IMAGE_CLASS"
              :src="row.view.thumbnail"
              alt=""
              draggable="false"
            />
            <span v-if="row.view.kind === 'group'" :class="LAYER_THUMB_GROUP_CLASS" aria-hidden="true">
              <span v-html="iconHtml('folder', LAYER_THUMB_GROUP_ICON_CLASS)"></span>
            </span>
            <span v-if="row.view.locked" :class="LAYER_THUMB_LOCK_CLASS" aria-hidden="true">
              <span v-html="iconHtml('lock', LAYER_THUMB_LOCK_ICON_CLASS)"></span>
            </span>
            <span
              v-else-if="row.view.alphaLock"
              :class="LAYER_THUMB_ALPHA_LOCK_CLASS"
              title="已锁定透明度"
              aria-hidden="true"
            >
              <span v-html="iconHtml('alpha_lock', LAYER_THUMB_LOCK_ICON_CLASS)"></span>
            </span>
          </button>
          <span :class="LAYER_STRIP_META_CLASS">
            <span :class="LAYER_STRIP_TITLE_CLASS">
              <span :class="LAYER_STRIP_NAME_CLASS" title="双击重命名">{{ row.view.name }}</span>
              <span
                v-if="row.view.kind === 'paint' && row.view.blend !== 'source-over'"
                :class="LAYER_STRIP_BLEND_CLASS"
                >{{ blendLabel(row.view.blend) }}</span
              >
              <span
                v-if="row.view.kind === 'paint' && row.view.reference"
                :class="LAYER_STRIP_REF_CLASS"
                title="参考图层"
                >参考</span
              >
              <span
                v-if="row.view.kind === 'paint' && row.view.maskEnabled"
                :class="LAYER_STRIP_MASK_CLASS"
                title="已附加蒙版"
              >
                <span v-html="iconHtml('contrast', LAYER_STRIP_MASK_ICON_CLASS)"></span>
              </span>
            </span>
            <span :class="LAYER_STRIP_OPACITY_CLASS">{{
              row.view.kind === "group" ? "组" : `${Math.round(row.view.opacity * 100)}%`
            }}</span>
          </span>
          <button
            v-if="row.view.kind === 'paint'"
            type="button"
            :class="[LAYER_ALPHA_LOCK_BTN_CLASS, { 'is-on': row.view.alphaLock }]"
            data-layer-alpha-lock
            :aria-label="row.view.alphaLock ? '解除透明度锁定' : '锁定透明度'"
            :aria-pressed="row.view.alphaLock"
            :title="row.view.alphaLock ? '已锁定透明度' : '锁定透明度'"
          >
            <span v-html="iconHtml('alpha_lock', LAYER_ALPHA_LOCK_ICON_CLASS)"></span>
          </button>
          <button
            type="button"
            :class="[LAYER_SETTINGS_BTN_CLASS, { 'is-open': detailId === row.view.id }]"
            data-layer-settings
            :aria-label="`图层属性 ${row.view.name}`"
            :aria-expanded="detailId === row.view.id ? 'true' : 'false'"
            title="图层属性"
          >
            <span v-html="iconHtml('settings', LAYER_SETTINGS_ICON_CLASS)"></span>
          </button>
        </div>
        <div
          v-if="dropTarget && dropTarget.mode === 'below' && dropTarget.rowId === row.view.id"
          :class="LAYER_DROP_LINE_CLASS"
          aria-hidden="true"
          :style="{ marginLeft: `calc(2px + ${row.depth} * 14px)` }"
        ></div>
      </template>
    </div>

    <Teleport to="body">
      <Transition v-bind="EXPAND_POP_TRANSITION">
        <LayerPropertiesPopover
          v-if="detailView"
          ref="detailComp"
          :view="detailView"
          :index-label="detailIndexLabel"
          :can-up="detailAvailability.canUp"
          :can-down="detailAvailability.canDown"
          :can-merge="detailAvailability.canMerge"
          :multi-count="detailAvailability.multiCount"
          :can-merge-selected="detailAvailability.canMergeSelected"
          :selected-ids="detailAvailability.selectedIds"
          :can-delete="detailAvailability.canDelete"
          :can-delete-hidden="detailAvailability.canDeleteHidden"
          :caps="caps"
          :mask-editing="bridge.ui.maskEditing"
          :ops="ops ?? null"
          :popover-style="detailStyle"
          @close="closeDetail"
          @rename="renameInPlace($event, detailView.id)"
          @resize="onDetailResize"
        />
      </Transition>
    </Teleport>
  </div>
</template>
