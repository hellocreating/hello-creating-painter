<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<!--
  Vue port of layer-drawer.ts: floating layer sheet for float chrome.
  The trigger is BoardView's #cornerLayersBtn (studio cluster); there is no
  second mobile layers button. First tap opens immediately (transient; picking
  a layer closes it). A quick second tap pins it. Anchored under that button.
-->
<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { watchChrome } from "../platform";
import { iconHtml } from "../icons";
import type { BoardBridge } from "../board/board-ui";
import LayerStrip from "./LayerStrip.vue";

const props = defineProps<{ bridge: BoardBridge }>();

/**
 * Window after an immediate open in which a second tap upgrades to pinned.
 * Must not delay the first open — tablets make a 260ms wait feel broken.
 */
const DOUBLE_TAP_MS = 280;
/** Gap between the studio-cluster layers button and the sheet. */
const ANCHOR_GAP_PX = 8;

const open = ref(false);
const pinned = ref(false);
const sheetEl = ref<HTMLElement>();
const sheetPos = ref({ top: "52px", right: "8px" });
let triggerEl: HTMLButtonElement | null = null;
/** Arms after an immediate open so a quick second tap can pin. */
let pinWindowTimer = 0;

/** True while float chrome is using this sheet instead of the right dock. */
function isFloatChrome(): boolean {
  return document.documentElement.dataset.chrome === "float";
}

/** Syncs open/pin onto the studio-cluster trigger for a11y and accent. */
function syncTriggerAttrs(): void {
  if (!triggerEl) return;
  triggerEl.setAttribute("aria-expanded", open.value ? "true" : "false");
  triggerEl.setAttribute("aria-controls", "mobileLayersSheet");
  triggerEl.classList.toggle("is-layers-open", open.value);
  triggerEl.classList.toggle("is-layers-pinned", pinned.value);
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

/** Applies a new open/pin state and tells the controller. */
function setOpen(nextOpen: boolean, nextPinned = false): void {
  const changed = open.value !== nextOpen || pinned.value !== nextPinned;
  open.value = nextOpen;
  pinned.value = nextOpen ? nextPinned : false;
  syncTriggerAttrs();
  if (nextOpen) void nextTick(placeSheet);
  if (changed) props.bridge.hooks.onLayerDrawerChange?.(nextOpen);
}

function closeDrawer(): void {
  clearPinWindow();
  if (!open.value) return;
  setOpen(false);
}

/** Clears the post-open pin window without changing drawer state. */
function clearPinWindow(): void {
  if (!pinWindowTimer) return;
  window.clearTimeout(pinWindowTimer);
  pinWindowTimer = 0;
}

/**
 * Float chrome trigger: act on the first tap immediately so tablets do not
 * wait for a double-tap timeout. A second tap inside DOUBLE_TAP_MS pins the
 * already-open sheet. Dock chrome leaves the click for board-host.
 */
function onTriggerClick(event: MouseEvent): void {
  if (!isFloatChrome()) return;
  event.preventDefault();
  event.stopPropagation();

  // Second tap in the pin window → keep the sheet open and pin it.
  if (pinWindowTimer) {
    clearPinWindow();
    if (open.value) setOpen(true, true);
    return;
  }

  if (open.value) {
    closeDrawer();
    return;
  }

  setOpen(true, false);
  pinWindowTimer = window.setTimeout(() => {
    pinWindowTimer = 0;
  }, DOUBLE_TAP_MS);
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

/** Taps outside the sheet and its properties popover close a transient drawer; a pinned one stays put. */
const onDocPointerDown = (event: PointerEvent): void => {
  if (!open.value || pinned.value) return;
  if (pressKeepsDrawer(event.target)) return;
  closeDrawer();
};

/** Esc always closes, independent of the pin. */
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
  // Widening back to the side docks hides this drawer; drop the open state.
  unwatchChrome = watchChrome((chrome) => {
    if (chrome === "dock") closeDrawer();
    else if (open.value) void nextTick(placeSheet);
  });
  props.bridge.apis.layerDrawer = {
    open: (nextPinned: boolean) => setOpen(true, nextPinned),
    close: closeDrawer,
    isOpen: () => open.value,
    isPinned: () => pinned.value,
    /** Selection closes a transient drawer, leaving a pinned one alone. */
    notifySelection: () => {
      if (!pinned.value) closeDrawer();
    },
  };
});

onBeforeUnmount(() => {
  clearPinWindow();
  triggerEl?.removeEventListener("click", onTriggerClick);
  triggerEl?.removeAttribute("aria-expanded");
  triggerEl?.removeAttribute("aria-controls");
  triggerEl?.classList.remove("is-layers-open", "is-layers-pinned");
  triggerEl = null;
  document.removeEventListener("pointerdown", onDocPointerDown, true);
  document.removeEventListener("keydown", onDocKey, true);
  window.removeEventListener("resize", onViewportChange);
  window.removeEventListener("scroll", onViewportChange, true);
  unwatchChrome?.();
  props.bridge.apis.layerDrawer = undefined;
});
</script>

<template>
  <aside id="mobileLayers" class="mobile-panel-rail" :class="{ 'is-open': open, 'is-pinned': pinned }">
    <div
      id="mobileLayersSheet"
      ref="sheetEl"
      class="mobile-layers-sheet ui-expand is-sheet"
      role="dialog"
      aria-label="图层"
      :aria-hidden="!open"
      :data-expand="open ? 'open' : 'closed'"
      :style="sheetPos"
      @click.stop
    >
      <header class="mobile-layers-head">
        <span class="mobile-layers-title">图层</span>
        <button type="button" class="mobile-layers-close" data-mobile-layers-close aria-label="收起图层" @click="closeDrawer">
          <span class="mobile-layers-close-icon" v-html="iconHtml('expand_less')"></span>
        </button>
      </header>
      <div id="mobileLayerPanelMount" class="mobile-layers-body">
        <LayerStrip :bridge="bridge" />
      </div>
    </div>
  </aside>
</template>
