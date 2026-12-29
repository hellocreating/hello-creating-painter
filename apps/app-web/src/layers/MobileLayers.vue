<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<!--
  Vue port of layer-drawer.ts: floating layer sheet for float chrome.
  The trigger is BoardView's #cornerLayersBtn (studio cluster); there is no
  second mobile layers button. The sheet header lock chooses whether a tap
  outside, or picking a layer, closes the sheet. The lock survives close and
  reopen. Anchored under the layers button.
-->
<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import {
  BOARD_POPOVER_OPEN_EVENT,
  notifyBoardPopoverOpen,
  type BoardPopoverId,
} from "../ui/popover-surface-tw";
import { watchChrome } from "../platform";
import { iconHtml } from "../icons";
import type { BoardBridge } from "../board/board-ui";
import { EXPAND_SHEET_CLASS } from "../ui/expand-motion-tw";
import {
  MOBILE_LAYERS_BODY_CLASS,
  MOBILE_LAYERS_HEAD_CLASS,
  MOBILE_LAYERS_LOCK_CLASS,
  MOBILE_LAYERS_LOCK_ICON_CLASS,
  MOBILE_LAYERS_SHEET_CLASS,
  MOBILE_LAYERS_TITLE_CLASS,
  MOBILE_PANEL_RAIL_CLASS,
} from "./mobile-layers-tw";
import LayerStrip from "./LayerStrip.vue";

const props = defineProps<{ bridge: BoardBridge }>();

/** Gap between the studio-cluster layers button and the sheet. */
const ANCHOR_GAP_PX = 8;

const open = ref(false);
/** Stays set when the sheet closes, so the next open uses the same mode. */
const locked = ref(false);
const sheetEl = ref<HTMLElement>();
const sheetPos = ref({ top: "52px", right: "8px" });
let triggerEl: HTMLButtonElement | null = null;

/** True while float chrome is using this sheet instead of the right dock. */
function isFloatChrome(): boolean {
  return document.documentElement.dataset.chrome === "float";
}

/** Syncs open/lock onto the studio-cluster trigger for a11y and accent. */
function syncTriggerAttrs(): void {
  if (!triggerEl) return;
  triggerEl.setAttribute("aria-expanded", open.value ? "true" : "false");
  triggerEl.setAttribute("aria-controls", "mobileLayersSheet");
  triggerEl.classList.toggle("is-layers-open", open.value);
  triggerEl.classList.toggle("is-layers-pinned", locked.value);
}

/**
 * Places the sheet under #cornerLayersBtn, right-aligned to the button and
 * clamped so it stays in the viewport.
 */
function placeSheet(): void {
  const btn = triggerEl ?? document.querySelector<HTMLButtonElement>("#cornerLayersBtn");
  if (!btn) return;
  const rect = btn.getBoundingClientRect();
  const margin = 8;
  let right = window.innerWidth - rect.right;
  if (right < margin) right = margin;
  const top = Math.max(margin, rect.bottom + ANCHOR_GAP_PX);
  sheetPos.value = {
    top: `${Math.round(top)}px`,
    right: `${Math.round(right)}px`,
  };
}

/** Opens or closes the sheet. Closing leaves the lock as it was. */
function setOpen(nextOpen: boolean): void {
  const changed = open.value !== nextOpen;
  open.value = nextOpen;
  syncTriggerAttrs();
  if (nextOpen) {
    if (changed) notifyBoardPopoverOpen("layers");
    void nextTick(placeSheet);
  }
  if (changed) props.bridge.hooks.onLayerDrawerChange?.(nextOpen);
}

/** Auto-closes the sheet when another top-right popover opens, unless pinned. */
function onPeerPopoverOpen(event: Event): void {
  const source = (event as CustomEvent<BoardPopoverId>).detail;
  if (source === "layers" || locked.value) return;
  closeDrawer();
}

/** Closes the sheet without changing whether the next open stays locked. */
function closeDrawer(): void {
  if (!open.value) return;
  setOpen(false);
}

/**
 * Float chrome trigger: one tap opens, the next tap closes. Lock mode is
 * not toggled here. Dock chrome leaves the click for board-host.
 */
function onTriggerClick(event: MouseEvent): void {
  if (!isFloatChrome()) return;
  event.preventDefault();
  event.stopPropagation();
  if (open.value) closeDrawer();
  else setOpen(true);
}

/**
 * Switches the sheet between auto-dismiss and stay-open. Does not close the
 * sheet, and the choice is kept for the next time the sheet opens.
 */
function toggleLock(): void {
  locked.value = !locked.value;
  syncTriggerAttrs();
}

/**
 * True when the press landed on the layer sheet, its trigger, or the
 * properties popover. That popover is teleported to `body`, so it is not a
 * DOM descendant of the sheet.
 */
function pressKeepsDrawer(target: EventTarget | null): boolean {
  if (!(target instanceof Node)) return false;
  if (sheetEl.value?.contains(target) || triggerEl?.contains(target)) return true;
  const el = target instanceof Element ? target : target.parentElement;
  return Boolean(el?.closest(".layer-detail, .filter-list, .filter-param-bar"));
}

/** Taps outside the sheet close it only while the lock is open. */
const onDocPointerDown = (event: PointerEvent): void => {
  if (!open.value || locked.value) return;
  if (pressKeepsDrawer(event.target)) return;
  closeDrawer();
};

/** Esc always closes the sheet and leaves the lock unchanged. */
const onDocKey = (event: KeyboardEvent): void => {
  if (event.key !== "Escape" || !open.value) return;
  event.preventDefault();
  event.stopPropagation();
  closeDrawer();
  triggerEl?.focus();
};

const onViewportChange = (): void => {
  if (open.value) placeSheet();
};

let unwatchChrome: (() => void) | null = null;

onMounted(() => {
  triggerEl = document.querySelector<HTMLButtonElement>("#cornerLayersBtn");
  triggerEl?.addEventListener("click", onTriggerClick);
  syncTriggerAttrs();
  document.addEventListener("pointerdown", onDocPointerDown, true);
  document.addEventListener("keydown", onDocKey, true);
  window.addEventListener("resize", onViewportChange);
  window.addEventListener("scroll", onViewportChange, true);
  window.addEventListener(BOARD_POPOVER_OPEN_EVENT, onPeerPopoverOpen);
  // Widening back to the side docks hides this drawer; drop the open state.
  // The lock stays, so the next float open uses the same mode.
  unwatchChrome = watchChrome((chrome) => {
    if (chrome === "dock") closeDrawer();
    else if (open.value) void nextTick(placeSheet);
  });
  props.bridge.apis.layerDrawer = {
    open: () => setOpen(true),
    close: closeDrawer,
    isOpen: () => open.value,
    isPinned: () => locked.value,
    /** Selection closes an unlocked sheet and leaves a locked one open. */
    notifySelection: () => {
      if (!locked.value) closeDrawer();
    },
  };
});

onBeforeUnmount(() => {
  triggerEl?.removeEventListener("click", onTriggerClick);
  triggerEl?.removeAttribute("aria-expanded");
  triggerEl?.removeAttribute("aria-controls");
  triggerEl?.classList.remove("is-layers-open", "is-layers-pinned");
  triggerEl = null;
  document.removeEventListener("pointerdown", onDocPointerDown, true);
  document.removeEventListener("keydown", onDocKey, true);
  window.removeEventListener("resize", onViewportChange);
  window.removeEventListener("scroll", onViewportChange, true);
  window.removeEventListener(BOARD_POPOVER_OPEN_EVENT, onPeerPopoverOpen);
  unwatchChrome?.();
  props.bridge.apis.layerDrawer = undefined;
});
</script>

<template>
  <aside id="mobileLayers" :class="[MOBILE_PANEL_RAIL_CLASS, { 'is-open': open, 'is-pinned': locked }]">
    <div
      id="mobileLayersSheet"
      ref="sheetEl"
      :class="[MOBILE_LAYERS_SHEET_CLASS, EXPAND_SHEET_CLASS]"
      role="dialog"
      aria-label="图层"
      :aria-hidden="!open"
      :data-expand="open ? 'open' : 'closed'"
      :style="sheetPos"
      @click.stop
    >
      <header :class="MOBILE_LAYERS_HEAD_CLASS">
        <span :class="MOBILE_LAYERS_TITLE_CLASS">图层</span>
        <button
          type="button"
          :class="MOBILE_LAYERS_LOCK_CLASS"
          data-mobile-layers-lock
          :aria-pressed="locked ? 'true' : 'false'"
          :aria-label="locked ? '解锁图层，点别处时收起' : '锁定图层，点别处时保持展开'"
          :data-tooltip="locked ? '已锁定' : '未锁定'"
          @click="toggleLock"
        >
          <span :class="MOBILE_LAYERS_LOCK_ICON_CLASS" v-html="iconHtml(locked ? 'lock' : 'lock_open')"></span>
        </button>
      </header>
      <div id="mobileLayerPanelMount" :class="MOBILE_LAYERS_BODY_CLASS">
        <LayerStrip :bridge="bridge" />
      </div>
    </div>
  </aside>
</template>
