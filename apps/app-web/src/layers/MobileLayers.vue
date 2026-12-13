<!--
  Vue port of layer-drawer.ts: floating layer sheet for float chrome.
  The trigger is BoardView's #cornerLayersBtn (studio cluster); there is no
  second mobile layers button. Single tap opens transiently (picking a layer
  closes it), double tap pins it. The sheet is anchored under that button.
-->
<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { watchChrome } from "../platform";
import { iconHtml } from "../icons";
import type { BoardBridge } from "../board/board-ui";
import LayerStrip from "./LayerStrip.vue";

const props = defineProps<{ bridge: BoardBridge }>();

/** Window that separates a single tap from a double tap. */
const DOUBLE_TAP_MS = 260;
/** Gap between the studio-cluster layers button and the sheet. */
const ANCHOR_GAP_PX = 8;

const open = ref(false);
const pinned = ref(false);
const sheetEl = ref<HTMLElement>();
const sheetPos = ref({ top: "52px", right: "8px" });
let triggerEl: HTMLButtonElement | null = null;
let tapTimer = 0;
let tapCount = 0;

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
  if (!open.value) return;
  setOpen(false);
}

/** One tap: plain toggle. */
function singleTap(): void {
  if (open.value) closeDrawer();
  else setOpen(true, false);
}

/** Two taps: pin an open drawer, open it pinned, or close a pinned one. */
function doubleTap(): void {
  if (open.value && pinned.value) closeDrawer();
  else setOpen(true, true);
}

/**
 * Fires the single-tap action after DOUBLE_TAP_MS unless a second tap lands
 * first, which cancels the timer and runs the double-tap action instead.
 * Dock chrome leaves the click for board-host (right dock).
 */
function onTriggerClick(event: MouseEvent): void {
  if (!isFloatChrome()) return;
  event.preventDefault();
  event.stopPropagation();
  if (tapTimer) {
    window.clearTimeout(tapTimer);
    tapTimer = 0;
  }
  tapCount += 1;
  if (tapCount >= 2) {
    tapCount = 0;
    doubleTap();
    return;
  }
  tapTimer = window.setTimeout(() => {
    tapTimer = 0;
    tapCount = 0;
    singleTap();
  }, DOUBLE_TAP_MS);
}

/** Taps outside close a transient drawer; a pinned one stays put. */
const onDocPointerDown = (event: PointerEvent): void => {
  if (!open.value || pinned.value) return;
  const target = event.target as Node | null;
  if (target && (sheetEl.value?.contains(target) || triggerEl?.contains(target))) return;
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
  if (tapTimer) window.clearTimeout(tapTimer);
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
      class="mobile-layers-sheet"
      role="dialog"
      aria-label="图层"
      :aria-hidden="!open"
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
