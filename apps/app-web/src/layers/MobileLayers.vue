<!--
  Vue port of layer-drawer.ts plus its markup: the right-edge button that
  opens the mobile layer drawer. Single tap opens it transiently (picking a
  layer closes it), double tap pins it open. State is local; the controller
  steers it via bridge.apis.layerDrawer and runs mutual exclusion through
  the change hook. Double taps use our own timer because mobile browsers do
  not reliably fire dblclick.
-->
<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import { watchChrome } from "../platform";
import type { BoardBridge } from "../board/board-ui";
import LayerStrip from "./LayerStrip.vue";

const props = defineProps<{ bridge: BoardBridge }>();

/** Window that separates a single tap from a double tap. */
const DOUBLE_TAP_MS = 260;

const open = ref(false);
const pinned = ref(false);
const triggerEl = ref<HTMLButtonElement>();
const sheetEl = ref<HTMLElement>();
let tapTimer = 0;
let tapCount = 0;

/** Applies a new open/pin state and tells the controller. */
function setOpen(nextOpen: boolean, nextPinned = false): void {
  const changed = open.value !== nextOpen || pinned.value !== nextPinned;
  open.value = nextOpen;
  pinned.value = nextOpen ? nextPinned : false;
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
 */
function onTriggerClick(event: MouseEvent): void {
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
  if (target && (sheetEl.value?.contains(target) || triggerEl.value?.contains(target))) return;
  closeDrawer();
};

/** Esc always closes, independent of the pin. */
const onDocKey = (event: KeyboardEvent): void => {
  if (event.key !== "Escape" || !open.value) return;
  event.preventDefault();
  event.stopPropagation();
  closeDrawer();
  triggerEl.value?.focus();
};

let unwatchChrome: (() => void) | null = null;

onMounted(() => {
  document.addEventListener("pointerdown", onDocPointerDown, true);
  document.addEventListener("keydown", onDocKey, true);
  // Widening back to the side docks hides this drawer; drop the open state.
  unwatchChrome = watchChrome((chrome) => {
    if (chrome === "dock") closeDrawer();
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
  document.removeEventListener("pointerdown", onDocPointerDown, true);
  document.removeEventListener("keydown", onDocKey, true);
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
      @click.stop
    >
      <header class="mobile-layers-head">
        <span class="mobile-layers-title">图层</span>
        <button type="button" class="mobile-layers-close" data-mobile-layers-close aria-label="收起图层" @click="closeDrawer">
          <span class="mobile-layers-close-icon material-symbols-outlined" aria-hidden="true">chevron_right</span>
        </button>
      </header>
      <div id="mobileLayerPanelMount" class="mobile-layers-body">
        <LayerStrip :bridge="bridge" />
      </div>
    </div>
    <button
      type="button"
      id="mobileLayersBtn"
      ref="triggerEl"
      class="mobile-panel-btn"
      aria-label="图层"
      :aria-expanded="open"
      aria-controls="mobileLayersSheet"
      @click="onTriggerClick"
    >
      <span class="mobile-panel-icon material-symbols-outlined" aria-hidden="true">layers</span>
      <span class="mobile-panel-lock material-symbols-outlined" aria-hidden="true">lock</span>
    </button>
  </aside>
</template>
