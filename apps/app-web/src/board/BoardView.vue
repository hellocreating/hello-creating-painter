<!--
SPDX-FileCopyrightText: 2026 baitang_bt
SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
/**
 * Still-workspace shell as a Vue template: topbar, docks, canvas stage and the
 * mobile floaters. Behaviour stays in the board controller (board-host.ts),
 * which queries the same ids this markup has always emitted.
 */
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import {
  isCollabPluginEnabled,
  onCollabPluginToggle,
  parseCollabInviteHash,
} from "@hcp/collab/settings";
import type { BrushEngineId } from "@hcp/brush-api";
import ToolRail from "./ToolRail.vue";
import BrushLibrary from "../tools/BrushLibrary.vue";
import BrushParamsPanel from "../tools/BrushParamsPanel.vue";
import LayerStrip from "../layers/LayerStrip.vue";
import MobileLayers from "../layers/MobileLayers.vue";
import ChromeShelf from "../chrome/ChromeShelf.vue";
import ColorPairSwatches from "../color/ColorPairSwatches.vue";
import ColorPickerPanel from "../color/ColorPickerPanel.vue";
import MobilePalette from "../color/MobilePalette.vue";
import PopupPalette from "../color/PopupPalette.vue";
import SettingsDialog from "../ui/SettingsDialog.vue";
import CanvasCorners from "./CanvasCorners.vue";
import Timeline from "../animation/Timeline.vue";
import AnimationBar from "../animation/AnimationBar.vue";
import { detectChrome } from "../platform";
import {
  animationFrameStripVisible,
  animationSnapshot,
  enableAnimation,
  onAnimationChange,
  setAnimationFrameStripVisible,
} from "../animation/animation-state";
import SelectionBar from "./SelectionBar.vue";
import { pluginActiveIds, pluginCommands, pluginNames, pluginSampleIds, refreshPluginEntries } from "../plugins/plugin-state";
import { setSamplePlugins } from "../plugins/plugin-input";
import { runPluginCommand } from "../plugins/plugin-bridge";
import { notePluginPopupAnchor } from "../plugins/plugin-panel";
import {
  COLOR_PICKER_MODES,
  modeLabel,
  type ColorPickerMode,
} from "../color/color-settings";
import { iconHtml, toolIconHtml } from "../icons";
import {
  COLLAB_WORKSPACE_UI_HIDDEN_CLASS,
  DOCK_LEFT_UI_HIDDEN_CLASS,
  FLOAT_ICON_18_CLASS,
  MOBILE_CORNER_BTN_CLASS,
  MOBILE_CORNER_BTN_HIDDEN_CLASS,
  MOBILE_CORNER_CLASS,
  MOBILE_CORNER_ICON_CLASS,
  PAINT_DODGE_CLASS,
  SHELL_HIDE_FADE_CLASS,
} from "../ui/shell-tw";
import {
  ANGLE_SNAP_BTN_DESKTOP_CLASS,
  ANGLE_SNAP_BTN_MOBILE_CLASS,
  ANGLE_SNAP_ICON_DESKTOP_CLASS,
  ANGLE_SNAP_ICON_MOBILE_CLASS,
  BOARD_TOOLSTRIP_CLASS,
  SO_FLOAT_CLASS,
  SO_PRECISE_CLASS,
  SO_RANGE_CLASS,
  SO_TOOLBAR_CLASS,
  SO_VIRTUAL_CLASS,
  SO_VIRTUAL_MARK_CLASS,
  SO_VIRTUAL_VALUE_CLASS,
} from "./so-bar-tw";
import {
  SO_MARK_POP_BTN_CLASS,
  SO_MARK_POP_CLASS,
  SO_RAIL_FILL_CLASS,
  SO_RAIL_MARKS_CLASS,
  SO_RAIL_MODIFY_CLASS,
  SO_RAIL_SLIDER_CLASS,
  SO_RAIL_SLIDERS_CLASS,
  SO_RAIL_THUMB_CLASS,
  SO_RAIL_TRACK_CLASS,
  SO_RAIL_VALUE_CLASS,
} from "./so-rail-tw";
import {
  STUDIO_CLUSTER_BTN_HANDSET_CLASS,
  STUDIO_CLUSTER_HANDSET_CLASS,
  STUDIO_CLUSTER_SEP_TOP_TOOLBAR_CLASS,
  STUDIO_CLUSTER_TOP_TOOLBAR_CLASS,
  STUDIO_HISTORY_TOP_TOOLBAR_CLASS,
  TOOLBAR_DOCK_LEFT_CLASS,
  TOOLBAR_MOUNT_CLASS,
} from "./top-toolbar-tw";
import {
  CHROME_SHELF_MOUNT_CLASS,
  COLLAB_WORKSPACE_LAYOUT_CLASS,
  DOCK_COLLAPSE_CLASS,
  DOCK_COLLAPSE_ICON_CLASS,
  DOCK_LEFT_LAYOUT_CLASS,
  DOCK_RIGHT_BOTTOM_CLASS,
  DOCK_RIGHT_CLASS,
  DOCK_RIGHT_TOP_CLASS,
  ENGINE_SWITCH_CLASS,
  STUDIO_CLUSTER_BTN_CLASS,
  STUDIO_CLUSTER_CLASS,
  STUDIO_CLUSTER_SEP_CLASS,
  STUDIO_MORE_CLASS,
  STUDIO_MORE_ITEM_CLASS,
  STUDIO_MORE_MENU_CLASS,
  STUDIO_PLUGIN_MENU_CLASS,
  STUDIO_WRENCH_MENU_CLASS,
} from "./dock-shell-tw";
import {
  BOARD_MENU_DIVIDER_CLASS,
  BOARD_MENU_ITEM_ACTIVE_CLASS,
  BOARD_POPOVER_OPEN_EVENT,
  notifyBoardPopoverOpen,
  type BoardPopoverId,
} from "../ui/popover-surface-tw";
import {
  LAYOUT_EDIT_BAR_CLASS,
  LAYOUT_EDIT_BAR_TEXT_CLASS,
  LAYOUT_EDIT_DONE_CLASS,
} from "./layout-edit-tw";
import {
  BRUSH_PACK_BTN_CLASS,
  BRUSH_PACK_ROW_CLASS,
  ENGINE_SELECT_CLASS,
  UI_SWITCH_CLASS,
  UI_SWITCH_INPUT_CLASS,
  UI_SWITCH_TRACK_CLASS,
  WS_BTN_ICON_CLASS,
} from "../ui/ui-tw";
import {
  COLOR_MODE_FIELD_CLASS,
  COLOR_MODE_LABEL_CLASS,
  COLOR_PAIR_MOUNT_CLASS,
  COLOR_TOP_ROW_CLASS,
} from "../color/color-pair-tw";
import { notify } from "../ui/feedback";
import { EXPAND_FOLD_CLASS, EXPAND_SHEET_CLASS } from "../ui/expand-motion-tw";
import { shellScale } from "../shell-scale";
import { findEntry } from "../tools/tool-set";
import type { BoardBridge } from "./board-ui";
import {
  DOCK_CENTER_CONTAINER_CLASS,
  FILLED_BAR_CLASS,
  TOLERANCE_BAR_CLASS,
  TOLERANCE_BAR_LABEL_CLASS,
  TOLERANCE_BAR_VALUE_CLASS,
  TOLERANCE_FOLD_CLASS,
  TOLERANCE_FOLD_SLOT_CLASS,
  TOLERANCE_FOLD_SLOT_INNER_CLASS,
  TOLERANCE_SAMPLE_CLASS,
  TOLERANCE_SLIDER_CLASS,
  TOLERANCE_SLIDER_FILL_CLASS,
  TOLERANCE_SLIDER_THUMB_CLASS,
} from "./canvas-bars-tw";

const props = defineProps<{
  engineId: BrushEngineId;
  debugStatus: boolean;
  bridge: BoardBridge;
}>();

const rootEl = ref<HTMLElement | null>(null);
/** Initial value of the engine debug switch; the controller reads changes. */
const engineChoice = ref<BrushEngineId>(props.engineId);

/** True while the more-menu plugin list is expanded. */
const pluginMenuOpen = ref(false);

/** Commands contributed by one enabled plugin, in registration order. */
function commandsFor(pluginId: string) {
  return pluginCommands.value.filter((command) => command.pluginId === pluginId);
}

/** Opens or closes the installed-plugin list inside the more menu. */
function togglePluginMenu(): void {
  pluginMenuOpen.value = !pluginMenuOpen.value;
}

/** Runs one plugin command and closes the more menu so it does not cover the panel. */
function onPluginCommand(pluginId: string, commandId: string): void {
  pluginMenuOpen.value = false;
  const moreBtn = document.getElementById("studioMoreBtn");
  const fold = document.getElementById("studioMoreFold");
  if (fold?.dataset.expand === "open") moreBtn?.click();
  notePluginPopupAnchor(moreBtn);
  void runPluginCommand(pluginId, commandId);
}

/** Mode selects mirror bridge.ui.pickerMode; changes go through the action. */
function onPickerModeSelect(event: Event): void {
  const mode = (event.target as HTMLSelectElement).value as ColorPickerMode;
  props.bridge.actions.color?.setMode(mode);
}

/** Visual pixels of drag that change the tolerance by one. Keeps the 1–255 range easy to dial. */
const TOLERANCE_PX_PER_STEP = 6;

/** Fill and magic wand share one tolerance slider beside the colour puck. */
const showTolerance = computed(() => {
  const tool = findEntry(props.bridge.ui.activeEntryId)?.tool;
  return tool === "fill" || tool === "selectWand";
});

/** Rectangle and ellipse share the fill checkbox, placed with the other canvas bars. */
const showFilled = computed(() => {
  const tool = findEntry(props.bridge.ui.activeEntryId)?.tool;
  return tool === "rect" || tool === "ellipse";
});

/** Thumb position for the current tolerance, as a percent of the track. */
const toleranceFill = computed(() => `${((props.bridge.ui.tolerance - 1) / 254) * 100}%`);

const TOLERANCE_FOLD_KEY = "hcp-tolerance-collapsed";

/** True when the user has folded the slider down to a value chip. */
const toleranceCollapsed = ref(readToleranceFold());

/** Reads the remembered fold. A missing or blocked store stays expanded. */
function readToleranceFold(): boolean {
  try {
    return window.localStorage.getItem(TOLERANCE_FOLD_KEY) === "1";
  } catch {
    return false;
  }
}

/** Switches fill and magic-wand sampling between the current layer and every visible layer. */
function toggleSampleMode(): void {
  props.bridge.actions.applySampleAllLayers?.(!props.bridge.ui.sampleAllLayers);
}

/** One sheet under the droplet for the current layer; a stack when every layer is sampled. */
const sampleModeIcon = computed(() =>
  props.bridge.ui.sampleAllLayers ? "sample_layers" : "sample_layer",
);

/** Remembers whether the tolerance slider is folded, and updates the bar. */
function toggleToleranceFold(): void {
  toleranceCollapsed.value = !toleranceCollapsed.value;
  try {
    window.localStorage.setItem(TOLERANCE_FOLD_KEY, toleranceCollapsed.value ? "1" : "0");
  } catch {
    // The in-memory fold still applies until reload.
  }
}

/** Drag origin. The value follows the finger slowly instead of jumping to the track position. */
let toleranceDrag: { pointerId: number; x: number; value: number } | null = null;

/** Starts a slow horizontal scrub. A click does not jump the value. */
function onToleranceDown(event: PointerEvent): void {
  if (event.button !== 0) return;
  toleranceDrag = { pointerId: event.pointerId, x: event.clientX, value: props.bridge.ui.tolerance };
  const el = event.currentTarget as HTMLElement;
  try {
    el.setPointerCapture(event.pointerId);
  } catch {
    // Capture throws once the pointer is already gone. Moves still update the value.
  }
  event.preventDefault();
}

/** Moves the tolerance by one step for every few pixels of drag. */
function onToleranceMove(event: PointerEvent): void {
  const drag = toleranceDrag;
  if (!drag || drag.pointerId !== event.pointerId) return;
  const steps = Math.trunc((event.clientX - drag.x) / TOLERANCE_PX_PER_STEP);
  props.bridge.actions.applyTolerance?.(drag.value + steps);
}

/** Ends the scrub. */
function onToleranceUp(event: PointerEvent): void {
  if (!toleranceDrag || toleranceDrag.pointerId !== event.pointerId) return;
  toleranceDrag = null;
}

/** Arrow keys change the value by 1, Shift by 10. */
function onToleranceKey(event: KeyboardEvent): void {
  const step = event.shiftKey ? 10 : 1;
  if (event.key === "ArrowRight" || event.key === "ArrowUp") {
    props.bridge.actions.applyTolerance?.(props.bridge.ui.tolerance + step);
  } else if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
    props.bridge.actions.applyTolerance?.(props.bridge.ui.tolerance - step);
  } else {
    return;
  }
  event.preventDefault();
}

/** The phone tool button mirrors the active entry's icon. */
const mobileToolIcon = computed(() => {
  const entry = findEntry(props.bridge.ui.activeEntryId);
  if (entry) return toolIconHtml(entry, MOBILE_CORNER_ICON_CLASS);
  return iconHtml("brush", MOBILE_CORNER_ICON_CLASS);
});

const chrome = detectChrome();
const animationOn = ref(Boolean(animationSnapshot()?.animation));
const wrenchOpen = ref(false);
const frameStripOn = ref(animationFrameStripVisible());
/** Triggers the existing board export dialog when saving a local copy from collab. */
function onCollabSaveCopy(): void {
  document.getElementById("exportBtn")?.click();
}

let stopAnimationListen: (() => void) | null = null;
let stopCollabToggleListen: (() => void) | null = null;
/** Lazily loaded only when the official collab plugin switch is enabled. */
const CollabBoardHost = defineAsyncComponent(() =>
  import("@hcp/collab").then((mod) => mod.CollabBoardHost),
);
const collabPluginActive = ref(
  isCollabPluginEnabled() || parseCollabInviteHash(window.location.hash) !== null,
);
onMounted(() => {
  stopAnimationListen = onAnimationChange(() => {
    animationOn.value = Boolean(animationSnapshot()?.animation);
    frameStripOn.value = animationFrameStripVisible();
  });
  stopCollabToggleListen = onCollabPluginToggle((enabled) => {
    collabPluginActive.value = enabled;
  });
  void refreshPluginEntries().then(() => {
    setSamplePlugins([...pluginSampleIds.value]);
  });
});

/** Turns the open still painting into an animation from the corner wrench. */
function onEnableAnimation(): void {
  wrenchOpen.value = false;
  void enableAnimation().then((ok) => {
    if (!ok) notify("不能转为动画", "info");
  });
}

/** Shows or hides the frame sequence. Desktop also refits the canvas after the timeline leaves. */
function onToggleFrameStrip(): void {
  wrenchOpen.value = false;
  setAnimationFrameStripVisible(!frameStripOn.value);
}

/** Desktop canvas grows or shrinks when the timeline is shown or hidden. */
function refitDockStage(): void {
  if (chrome === "dock") window.dispatchEvent(new Event("resize"));
}

watch(frameStripOn, () => {
  refitDockStage();
});

/** Gap between the painting stage top and the layout-edit popup, matching the canvas toast. */
const LAYOUT_EDIT_TIP_GAP_PX = 12;

/** True when two viewport rectangles share any area. */
function rectsOverlap(a: DOMRect, b: DOMRect): boolean {
  return a.bottom > b.top && a.top < b.bottom && a.left < b.right && a.right > b.left;
}

/**
 * Pins the layout-edit popup to the top of the painting stage, the same place
 * as the hold-to-shape toast. It stays out of the chrome flow so opening it
 * does not shift the board. Drops below the corner cluster only when the two
 * would overlap.
 */
function placeLayoutEditBar(): void {
  const bar = rootEl.value?.querySelector<HTMLElement>("#layoutEditBar");
  const stage = document.getElementById("canvasStage");
  if (!bar || bar.hidden || !stage) return;
  const rect = stage.getBoundingClientRect();
  const scale = shellScale();
  bar.style.left = `${(rect.left + rect.width / 2) / scale}px`;
  bar.style.top = `${(rect.top + LAYOUT_EDIT_TIP_GAP_PX) / scale}px`;
  const isTopToolbar = document.documentElement.dataset.toolbar === "top";
  if (isTopToolbar) {
    const dockLeft = document.getElementById("dockLeft");
    const dockBottom = dockLeft ? dockLeft.getBoundingClientRect().bottom : rect.top + 48;
    bar.style.top = `${(dockBottom + LAYOUT_EDIT_TIP_GAP_PX) / scale}px`;
    return;
  }
  const cluster = document.getElementById("studioCluster");
  if (!cluster) return;
  const barRect = bar.getBoundingClientRect();
  const clusterRect = cluster.getBoundingClientRect();
  if (barRect.width === 0 || !rectsOverlap(barRect, clusterRect)) return;
  bar.style.top = `${(clusterRect.bottom + LAYOUT_EDIT_TIP_GAP_PX) / scale}px`;
}

/** Shows the layout-edit popup on the stage, and keeps it there while the window changes. */
watch(
  () => props.bridge.ui.layoutEdit,
  (on) => {
    if (on) {
      window.addEventListener("resize", placeLayoutEditBar);
      void nextTick(placeLayoutEditBar);
    } else {
      window.removeEventListener("resize", placeLayoutEditBar);
    }
  },
);

/** Closes the wrench menu when the pointer lands outside it. */
function onWrenchPointerDown(event: PointerEvent): void {
  if (!wrenchOpen.value) return;
  const target = event.target;
  if (!(target instanceof Node)) return;
  if (rootEl.value?.querySelector(".studio-wrench")?.contains(target)) return;
  wrenchOpen.value = false;
}

/** Closes the wrench menu when Escape is pressed. */
function onWrenchKeyDown(event: KeyboardEvent): void {
  if (event.key === "Escape" && wrenchOpen.value) {
    wrenchOpen.value = false;
  }
}

/** Auto-closes the wrench menu when another top-right popover opens. */
function onPeerPopoverOpen(event: Event): void {
  const source = (event as CustomEvent<BoardPopoverId>).detail;
  if (source !== "wrench" && wrenchOpen.value) {
    wrenchOpen.value = false;
  }
}

/** Lets the wrench menu escape the clipped corner cluster. */
watch(wrenchOpen, (open) => {
  rootEl.value?.querySelector("#studioCluster")?.classList.toggle("is-wrench-open", open);
  if (open) {
    notifyBoardPopoverOpen("wrench");
    document.addEventListener("pointerdown", onWrenchPointerDown);
    document.addEventListener("keydown", onWrenchKeyDown);
  } else {
    document.removeEventListener("pointerdown", onWrenchPointerDown);
    document.removeEventListener("keydown", onWrenchKeyDown);
  }
});
onMounted(() => {
  window.addEventListener(BOARD_POPOVER_OPEN_EVENT, onPeerPopoverOpen);
});
onUnmounted(() => {
  stopAnimationListen?.();
  stopCollabToggleListen?.();
  document.removeEventListener("pointerdown", onWrenchPointerDown);
  document.removeEventListener("keydown", onWrenchKeyDown);
  window.removeEventListener(BOARD_POPOVER_OPEN_EVENT, onPeerPopoverOpen);
  window.removeEventListener("resize", placeLayoutEditBar);
});

defineExpose({ rootEl });
</script>

<template>
  <div ref="rootEl" class="hcp-shell room-screen flex h-full min-h-0 flex-col overscroll-none select-none !bg-[var(--ui-bg)]">
    <div class="collab-shell">
      <!-- Desktop only: brush size replaces the old title bar. Float chrome hides this strip. -->
      <div :class="BOARD_TOOLSTRIP_CLASS">
        <div id="soToolbar" :class="SO_TOOLBAR_CLASS" role="toolbar" aria-label="粗细和不透明度"></div>
        <button
          type="button"
          id="angleSnapBtn"
          class="ws-btn"
          :class="ANGLE_SNAP_BTN_DESKTOP_CLASS"
          aria-pressed="true"
          aria-label="角度吸附"
          data-tooltip="角度吸附"
        >
          <span :class="ANGLE_SNAP_ICON_DESKTOP_CLASS" v-html="iconHtml('lock')"></span>
        </button>
        <label class="ws-btn" :class="ENGINE_SWITCH_CLASS">
          <span :class="WS_BTN_ICON_CLASS" v-html="iconHtml('tune')"></span>
          <span>引擎</span>
          <select id="engineSelect" v-model="engineChoice" :class="ENGINE_SELECT_CLASS" aria-label="笔刷引擎">
            <option value="core">core</option>
            <option value="stub">stub</option>
          </select>
        </label>
      </div>
      <div id="layoutEditBar" :class="LAYOUT_EDIT_BAR_CLASS" role="status" :hidden="!bridge.ui.layoutEdit">
        <p :class="LAYOUT_EDIT_BAR_TEXT_CLASS">拖动排序，收纳可收放，角落可放快捷操作。此时不能绘画。</p>
        <button type="button" id="layoutEditDone" class="ws-btn" :class="LAYOUT_EDIT_DONE_CLASS">完成</button>
      </div>
      <p v-if="debugStatus" id="statusText" class="status-text"></p>

      <div id="collabWorkspace" class="workspace drawing-board" :class="[COLLAB_WORKSPACE_UI_HIDDEN_CLASS, COLLAB_WORKSPACE_LAYOUT_CLASS]">
        <aside id="dockLeft" data-dock-slot="left" class="[[data-layout-edit='1']_&]:pointer-events-auto" :class="[SHELL_HIDE_FADE_CLASS, DOCK_LEFT_UI_HIDDEN_CLASS, PAINT_DODGE_CLASS, TOOLBAR_DOCK_LEFT_CLASS, DOCK_LEFT_LAYOUT_CLASS]">
          <ToolRail :bridge="bridge" />
          <div id="chromeShelfMount" :class="[CHROME_SHELF_MOUNT_CLASS, TOOLBAR_MOUNT_CLASS]"><ChromeShelf :bridge="bridge" /></div>
          <!-- Float S/O stay inside the left rail, under the tools. -->
          <div id="soFloat" :class="SO_FLOAT_CLASS">
            <button type="button" :class="SO_VIRTUAL_CLASS" data-so="size" aria-label="粗细">
              <span :class="SO_VIRTUAL_VALUE_CLASS" data-so-value>8</span>
              <span :class="SO_VIRTUAL_MARK_CLASS" aria-hidden="true">px</span>
            </button>
            <button type="button" :class="SO_VIRTUAL_CLASS" data-so="opacity" aria-label="不透明度">
              <span :class="SO_VIRTUAL_VALUE_CLASS" data-so-value>100</span>
              <span :class="SO_VIRTUAL_MARK_CLASS" aria-hidden="true">%</span>
            </button>
            <button
              type="button"
              id="mobileAngleSnapBtn"
              class="ws-btn"
              :class="ANGLE_SNAP_BTN_MOBILE_CLASS"
              aria-pressed="true"
              aria-label="角度吸附"
              data-tooltip="角度吸附"
            >
              <span :class="ANGLE_SNAP_ICON_MOBILE_CLASS" v-html="iconHtml('lock')"></span>
            </button>
          </div>
        </aside>

        <!-- Procreate-style vertical double sliders stay outside the frosted rail so backdrop-filter cannot clip them. -->
        <div id="soRailSliders" :class="SO_RAIL_SLIDERS_CLASS" aria-label="画笔粗细与不透明度">
          <div :class="SO_RAIL_SLIDER_CLASS" data-so-rail="size" role="slider" aria-label="粗细" aria-valuemin="1" aria-valuemax="128" tabindex="0">
            <div :class="SO_RAIL_TRACK_CLASS">
              <div :class="SO_RAIL_MARKS_CLASS" data-so-rail-marks aria-hidden="true"></div>
              <div :class="SO_RAIL_FILL_CLASS" data-so-rail-fill></div>
              <div :class="SO_RAIL_THUMB_CLASS" data-so-rail-thumb></div>
            </div>
            <span :class="SO_RAIL_VALUE_CLASS" data-so-rail-value>8</span>
          </div>
          <button
            type="button"
            id="soRailModifyBtn"
            :class="SO_RAIL_MODIFY_CLASS"
            aria-label="快捷修饰键"
            title="快捷修饰键"
          ></button>
          <div :class="SO_RAIL_SLIDER_CLASS" data-so-rail="opacity" role="slider" aria-label="不透明度" aria-valuemin="1" aria-valuemax="100" tabindex="0">
            <div :class="SO_RAIL_TRACK_CLASS">
              <div :class="SO_RAIL_MARKS_CLASS" data-so-rail-marks aria-hidden="true"></div>
              <div :class="SO_RAIL_FILL_CLASS" data-so-rail-fill></div>
              <div :class="SO_RAIL_THUMB_CLASS" data-so-rail-thumb></div>
            </div>
            <span :class="SO_RAIL_VALUE_CLASS" data-so-rail-value>100%</span>
          </div>
        </div>
        <div id="soMarkPop" :class="SO_MARK_POP_CLASS" hidden>
          <span class="so-mark-pop-val" data-so-mark-val>8</span>
          <button type="button" :class="SO_MARK_POP_BTN_CLASS" data-so-mark-btn aria-label="保存当前刻度">+</button>
        </div>
        <!-- Precise slider stays outside the frosted rail so overflow and backdrop-filter cannot clip or shift it. -->
        <div id="soPrecise" :class="SO_PRECISE_CLASS" hidden>
          <span data-so-precise-label>粗细</span>
          <input type="range" :class="SO_RANGE_CLASS" data-so-precise-range min="0" max="1000" step="1" aria-label="粗细" />
          <input type="number" class="w-12" data-so-precise-num min="1" max="128" step="1" aria-label="精确数值" />
        </div>

        <div id="dockCenter" data-dock-slot="center" :class="DOCK_CENTER_CONTAINER_CLASS">
          <div id="studioCluster" :class="[STUDIO_CLUSTER_CLASS, STUDIO_CLUSTER_HANDSET_CLASS, STUDIO_CLUSTER_TOP_TOOLBAR_CLASS, SHELL_HIDE_FADE_CLASS, PAINT_DODGE_CLASS]">
            <span
              class="autosave-state m-0 mx-1.5 h-[7px] w-[7px] shrink-0 rounded-full bg-transparent shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ui-line)_80%,transparent)] [transition:background_160ms_ease] data-[state=saving]:animate-pulse data-[state=saving]:bg-[var(--ui-accent)] data-[state=saved]:bg-[var(--ui-ok)] data-[state=error]:bg-[var(--ui-danger)]"
              data-autosave-state
              data-state="idle"
              role="status"
              aria-label="自动保存状态"
            ></span>
            <span :class="STUDIO_HISTORY_TOP_TOOLBAR_CLASS">
              <button type="button" id="undoBtn" :class="[STUDIO_CLUSTER_BTN_CLASS, FLOAT_ICON_18_CLASS, STUDIO_CLUSTER_BTN_HANDSET_CLASS]" data-tooltip="撤销" aria-label="撤销">
                <span v-html="iconHtml('undo')"></span>
              </button>
              <button type="button" id="redoBtn" :class="[STUDIO_CLUSTER_BTN_CLASS, FLOAT_ICON_18_CLASS, STUDIO_CLUSTER_BTN_HANDSET_CLASS]" data-tooltip="重做" aria-label="重做">
                <span v-html="iconHtml('redo')"></span>
              </button>
            </span>
            <span :class="[STUDIO_CLUSTER_SEP_CLASS, STUDIO_CLUSTER_SEP_TOP_TOOLBAR_CLASS]" aria-hidden="true"></span>
            <button type="button" id="cornerLayersBtn" :class="[STUDIO_CLUSTER_BTN_CLASS, FLOAT_ICON_18_CLASS, STUDIO_CLUSTER_BTN_HANDSET_CLASS, '[html[data-chrome=dock]_&]:!hidden']" data-tooltip="图层" aria-label="图层" aria-haspopup="dialog" aria-expanded="false" aria-controls="mobileLayersSheet">
              <span v-html="iconHtml('layers')"></span>
            </button>
            <div class="studio-wrench relative inline-flex">
              <button
                type="button"
                id="studioWrenchBtn"
                :class="[STUDIO_CLUSTER_BTN_CLASS, FLOAT_ICON_18_CLASS, STUDIO_CLUSTER_BTN_HANDSET_CLASS, { 'is-layers-open': wrenchOpen }]"
                data-tooltip="操作"
                aria-label="操作"
                aria-haspopup="true"
                :aria-expanded="wrenchOpen"
                aria-controls="studioWrenchFold"
                @click="wrenchOpen = !wrenchOpen"
              >
                <span v-html="iconHtml('wrench')"></span>
              </button>
              <div
                id="studioWrenchFold"
                :class="[STUDIO_WRENCH_MENU_CLASS, EXPAND_SHEET_CLASS]"
                :data-expand="wrenchOpen ? 'open' : 'closed'"
                :aria-hidden="!wrenchOpen"
                :inert="!wrenchOpen"
                role="menu"
              >
                <button
                  v-if="!animationOn"
                  type="button"
                  role="menuitem"
                  class="ws-btn studio-more-item"
                  :class="STUDIO_MORE_ITEM_CLASS"
                  @click="onEnableAnimation"
                >
                  <span :class="WS_BTN_ICON_CLASS" v-html="iconHtml('movie')"></span><span>转为动画</span>
                </button>
                <button
                  v-else
                  type="button"
                  role="menuitem"
                  class="ws-btn studio-more-item"
                  :class="[STUDIO_MORE_ITEM_CLASS, frameStripOn ? BOARD_MENU_ITEM_ACTIVE_CLASS : '']"
                  :aria-pressed="frameStripOn"
                  @click="onToggleFrameStrip"
                >
                  <span :class="WS_BTN_ICON_CLASS" v-html="iconHtml('timeline')"></span><span>{{ frameStripOn ? "隐藏帧序列" : "显示帧序列" }}</span>
                </button>
              </div>
            </div>
            <div :class="STUDIO_MORE_CLASS">
              <button
                type="button"
                id="studioMoreBtn"
                :class="[STUDIO_CLUSTER_BTN_CLASS, FLOAT_ICON_18_CLASS, STUDIO_CLUSTER_BTN_HANDSET_CLASS]"
                data-tooltip="更多"
                aria-label="更多"
                aria-haspopup="true"
                aria-expanded="false"
                aria-controls="studioMoreFold"
              >
                <span v-html="iconHtml('menu')"></span>
              </button>
              <div
                id="studioMoreFold"
                :class="[STUDIO_MORE_MENU_CLASS, EXPAND_SHEET_CLASS]"
                data-expand="closed"
                aria-hidden="true"
                inert
              >
                <button type="button" id="saveBtn" class="ws-btn studio-more-item" :class="STUDIO_MORE_ITEM_CLASS" data-tooltip="保存" aria-label="保存">
                  <span v-html="iconHtml('save')"></span><span>保存</span>
                </button>
                <button type="button" id="enableAnimationBtn" class="ws-btn studio-more-item [&[hidden]]:!hidden" :class="STUDIO_MORE_ITEM_CLASS" data-tooltip="把当前静图转成动画" aria-label="转为动画" hidden>
                  <span v-html="iconHtml('wrench')"></span><span>转为动画</span>
                </button>
                <button type="button" id="exportBtn" class="ws-btn studio-more-item" :class="STUDIO_MORE_ITEM_CLASS" data-tooltip="选择格式并下载当前作品" aria-label="导出">
                  <span :class="WS_BTN_ICON_CLASS" v-html="iconHtml('download')"></span><span>导出</span>
                </button>
                <button type="button" id="timelapseExportBtn" class="ws-btn studio-more-item" :class="STUDIO_MORE_ITEM_CLASS" data-tooltip="从绘画历史导出延时摄影视频" aria-label="延时摄影">
                  <span :class="WS_BTN_ICON_CLASS" v-html="iconHtml('movie')"></span><span>延时摄影</span>
                </button>
                <button type="button" id="safeAreaBtn" class="ws-btn studio-more-item" :class="STUDIO_MORE_ITEM_CLASS" data-tooltip="显示动作安全区 (90%) 与字幕安全区 (80%)，仅预览不导出" aria-label="安全框" aria-pressed="false">
                  <span :class="WS_BTN_ICON_CLASS" v-html="iconHtml('crop_free')"></span><span>安全框</span>
                </button>
                <button type="button" id="thirdsGridBtn" class="ws-btn studio-more-item" :class="STUDIO_MORE_ITEM_CLASS" data-tooltip="显示构图三分线，仅预览不导出" aria-label="三分线" aria-pressed="false">
                  <span :class="WS_BTN_ICON_CLASS" v-html="iconHtml('grid_on')"></span><span>三分线</span>
                </button>
                <div :class="BOARD_MENU_DIVIDER_CLASS" role="separator"></div>
                <SettingsDialog :bridge="bridge" menu-item />
                <button type="button" id="uiToggleBtn" class="ws-btn studio-more-item ui-toggle-btn" :class="STUDIO_MORE_ITEM_CLASS" data-tooltip="全屏" aria-label="全屏" aria-pressed="false">
                  <span :class="WS_BTN_ICON_CLASS" v-html="iconHtml('fullscreen')"></span><span data-ui-toggle-label>全屏</span>
                </button>
                <button
                  v-if="pluginActiveIds.length"
                  type="button"
                  id="pluginMoreBtn"
                  class="ws-btn studio-more-item" :class="STUDIO_MORE_ITEM_CLASS"
                  data-tooltip="已安装的插件"
                  aria-label="插件"
                  :aria-expanded="pluginMenuOpen"
                  @click="togglePluginMenu"
                >
                  <span v-html="iconHtml('apps')"></span><span>插件</span>
                </button>
                <div v-if="pluginMenuOpen && pluginActiveIds.length" :class="STUDIO_PLUGIN_MENU_CLASS">
                  <template v-for="pluginId in pluginActiveIds" :key="pluginId">
                    <button
                      v-for="command in commandsFor(pluginId)"
                      :key="command.id"
                      type="button"
                      class="ws-btn studio-more-item plugin-command disabled:opacity-[0.45]" :class="STUDIO_MORE_ITEM_CLASS"
                      :disabled="!command.enabled"
                      :data-tooltip="command.title"
                      :aria-label="command.title"
                      @click="onPluginCommand(command.pluginId, command.id)"
                    >
                      <span>{{ commandsFor(pluginId).length > 1 ? `${pluginNames[pluginId] || pluginId} · ${command.title}` : (pluginNames[pluginId] || command.title) }}</span>
                    </button>
                    <button
                      v-if="!commandsFor(pluginId).length"
                      type="button"
                      class="ws-btn studio-more-item plugin-command disabled:opacity-[0.45]" :class="STUDIO_MORE_ITEM_CLASS"
                      disabled
                      :aria-label="pluginNames[pluginId] || pluginId"
                    >
                      <span>{{ pluginNames[pluginId] || pluginId }}</span>
                    </button>
                  </template>
                </div>
                <div :class="BOARD_MENU_DIVIDER_CLASS" role="separator"></div>
                <button type="button" id="backGalleryBtn" class="ws-btn studio-more-item" :class="STUDIO_MORE_ITEM_CLASS" data-tooltip="返回图库" aria-label="返回图库">
                  <span :class="WS_BTN_ICON_CLASS" v-html="iconHtml('arrow_back')"></span><span>返回图库</span>
                </button>
              </div>
            </div>
          </div>
          <MobilePalette :bridge="bridge" />
          <SelectionBar :bridge="bridge" />
          <label :class="[FILLED_BAR_CLASS, { 'is-on': showFilled }]">
            <span :class="UI_SWITCH_CLASS">
              <input id="filledInput" type="checkbox" role="switch" checked aria-label="矩形 / 圆形填充" :class="UI_SWITCH_INPUT_CLASS" />
              <span :class="UI_SWITCH_TRACK_CLASS" aria-hidden="true"></span>
            </span>
            <span>矩形 / 圆形填充</span>
          </label>
          <div :class="[TOLERANCE_BAR_CLASS, { 'is-on': showTolerance, 'is-collapsed': toleranceCollapsed }]">
            <span :class="TOLERANCE_BAR_LABEL_CLASS">容差</span>
            <div
              :class="[TOLERANCE_FOLD_SLOT_CLASS, EXPAND_FOLD_CLASS]"
              :data-expand="toleranceCollapsed ? 'closed' : 'open'"
            >
              <div :class="TOLERANCE_FOLD_SLOT_INNER_CLASS">
                <div
                  :class="TOLERANCE_SLIDER_CLASS"
                  role="slider"
                  tabindex="0"
                  aria-label="容差"
                  aria-valuemin="1"
                  aria-valuemax="255"
                  :aria-valuenow="bridge.ui.tolerance"
                  @pointerdown="onToleranceDown"
                  @pointermove="onToleranceMove"
                  @pointerup="onToleranceUp"
                  @pointercancel="onToleranceUp"
                  @keydown="onToleranceKey"
                >
                  <span :class="TOLERANCE_SLIDER_FILL_CLASS" :style="{ width: toleranceFill }"></span>
                  <span :class="TOLERANCE_SLIDER_THUMB_CLASS" :style="{ left: toleranceFill }"></span>
                </div>
              </div>
            </div>
            <span :class="TOLERANCE_BAR_VALUE_CLASS">{{ bridge.ui.tolerance }}</span>
            <button
              type="button"
              :class="TOLERANCE_SAMPLE_CLASS"
              :aria-pressed="bridge.ui.sampleAllLayers"
              :aria-label="bridge.ui.sampleAllLayers ? '全部图层采样' : '当前图层采样'"
              :data-tooltip="bridge.ui.sampleAllLayers ? '全部图层采样' : '当前图层采样'"
              @click="toggleSampleMode"
            >
              <span v-html="iconHtml(sampleModeIcon)"></span>
            </button>
            <button
              type="button"
              :class="TOLERANCE_FOLD_CLASS"
              :aria-expanded="!toleranceCollapsed"
              :aria-label="toleranceCollapsed ? '展开容差' : '收起容差'"
              @click="toggleToleranceFold"
            >
              <span v-html="iconHtml(toleranceCollapsed ? 'chevron_right' : 'chevron_left')"></span>
            </button>
          </div>
          <div class="canvas-column relative" :class="chrome === 'float' ? 'overflow-visible!' : ''">
            <div id="pluginPanelMount" class="plugin-panel-mount contents"></div>
            <div class="canvas-stage-wrap">
              <!-- Corners sit on the canvas, so a desktop timeline below the stage lifts the bottom shortcuts. -->
              <CanvasCorners :bridge="bridge" />
              <div id="canvasStage" class="canvas-stage [[data-layout-edit='1']_&]:pointer-events-none [&.is-zoom-marquee]:!cursor-crosshair [&.is-zoom-marquee_*]:!cursor-crosshair">
                <div class="canvas-zoom-badge [[data-layout-edit='1']_&]:pointer-events-none [html[data-chrome=float]_&]:!top-auto [html[data-chrome=float]_&]:!left-1/2 [html[data-chrome=float]_&]:right-auto [html[data-chrome=float]_&]:bottom-[calc(12px_+_env(safe-area-inset-bottom,0px))] [html[data-chrome=float]_&]:[transform:translateX(-50%)] [html[data-chrome=float]_&]:!z-[calc(var(--ui-z-dock)_+_1)]" :class="PAINT_DODGE_CLASS" data-zoom-badge title="双击适配画布">100%</div>
                <button
                  type="button"
                  class="canvas-mask-badge absolute right-[calc(8px+env(safe-area-inset-right))] top-2 z-30 inline-flex h-6 cursor-pointer items-center gap-1 border border-[var(--ui-accent)] bg-[var(--ui-panel-glass)] px-2 py-0 text-[length:var(--ui-font-xs)] font-semibold text-[var(--ui-accent-strong)] backdrop-blur-[var(--ui-glass-blur)] backdrop-saturate-[140%] [&[hidden]]:hidden"
                  data-mask-badge
                  title="点击退出蒙版编辑"
                  hidden
                >
                  <span class="canvas-mask-badge-icon text-[length:var(--ui-icon-sm)]" :class="FLOAT_ICON_18_CLASS" v-html="iconHtml('contrast')"></span><span>蒙版</span>
                </button>
                <div
                  id="quickShapeBar"
                  class="quick-shape-bar absolute left-1/2 top-2 z-[32] flex -translate-x-1/2 gap-1.5 border border-[var(--ui-line-strong)] bg-[var(--ui-panel-glass)] p-1 backdrop-blur-[var(--ui-glass-blur)] backdrop-saturate-[140%] [&[hidden]]:hidden"
                  hidden
                ></div>
                <div
                  id="canvasStageSurface"
                  class="canvas-stage-surface [[data-mask-editing='true']_&]:[outline:2px_solid_var(--ui-accent)] [[data-mask-editing='true']_&]:[outline-offset:-2px] [.is-tiled-viewport_&]:!bg-transparent [.is-tiled-viewport_&]:!shadow-none [.is-tiled-viewport_&]:pointer-events-none [.is-tiled-viewport_&]:z-[2] [[data-theme=light]_&]:shadow-[0_0_0_1px_var(--ui-line-strong)]"
                >
                  <canvas id="drawCanvas" width="1920" height="1080" class="[.is-tiled-viewport_&]:hidden!"></canvas>
                  <div id="quickShapeLayer" class="quick-shape-layer pointer-events-none absolute inset-0 z-[4] [&[hidden]]:hidden" hidden></div>
                </div>
                <canvas
                  id="tileViewportCanvas"
                  class="tile-viewport-canvas absolute inset-0 z-[1] block h-full w-full select-none [touch-action:none] [-webkit-touch-callout:none] [&[hidden]]:hidden [.has-brush-cursor_&]:cursor-none [.is-pan-ready_&]:cursor-grab [.is-pan-ready.is-panning_&]:cursor-grabbing"
                  hidden
                ></canvas>
              </div>
            </div>
            <Transition
              name="anim-timeline-fold"
              enter-active-class="[transition:opacity_var(--ui-spring),translate_var(--ui-spring)] motion-reduce:transition-none"
              leave-active-class="pointer-events-none [transition:opacity_var(--ui-spring),translate_var(--ui-spring)] motion-reduce:transition-none"
              enter-from-class="translate-y-[18px] opacity-0"
              leave-to-class="translate-y-[18px] opacity-0"
              @after-enter="refitDockStage"
              @after-leave="refitDockStage"
            >
              <Timeline v-if="animationOn && chrome === 'dock' && frameStripOn" />
            </Transition>
            <AnimationBar v-if="animationOn && chrome === 'float'" />
          </div>
        </div>

        <aside id="dockRight" data-dock-slot="right" data-context="brush" class="[[data-layout-edit='1']_&]:pointer-events-none" :class="[SHELL_HIDE_FADE_CLASS, PAINT_DODGE_CLASS, DOCK_RIGHT_CLASS]">
          <button type="button" :class="DOCK_COLLAPSE_CLASS" data-dock-collapse="right" aria-label="收起右栏">
            <span :class="[DOCK_COLLAPSE_ICON_CLASS, FLOAT_ICON_18_CLASS]" v-html="iconHtml('chevron_right')"></span>
          </button>
          <div id="dockRightTop" data-dock-slot="rightTop" :class="DOCK_RIGHT_TOP_CLASS">
            <div class="ws-panel-head">调色 / 工具</div>
            <div class="ws-panel-body">
              <div :class="COLOR_TOP_ROW_CLASS">
                <div :class="COLOR_PAIR_MOUNT_CLASS"><ColorPairSwatches :bridge="bridge" /></div>
                <label :class="COLOR_MODE_FIELD_CLASS">
                  <span :class="COLOR_MODE_LABEL_CLASS">模式</span>
                  <select
                    id="colorModeSelect"
                    class="color-mode-select"
                    aria-label="取色模式"
                    :value="bridge.ui.pickerMode"
                    @change="onPickerModeSelect"
                  >
                    <option v-for="m in COLOR_PICKER_MODES" :key="m" :value="m">{{ modeLabel(m) }}</option>
                  </select>
                </label>
              </div>
              <div id="colorPickerMount"><ColorPickerPanel :bridge="bridge" /></div>
              <!-- Recent colors live in the artistic picker history strip; size is the S edge slider. -->
              <details class="brush-pack mt-2 [[data-context=view]_&]:hidden [[data-context=shape]_&]:hidden">
                <summary class="brush-pack-summary cursor-pointer text-[length:var(--ui-font-xs)] font-bold text-[var(--ui-muted)]">笔刷包</summary>
                <div :class="BRUSH_PACK_ROW_CLASS">
                  <button type="button" id="brushImportBtn" class="ws-btn" :class="BRUSH_PACK_BTN_CLASS" data-tooltip="导入 .abcbru 笔刷包" aria-label="导入笔刷包">
                    <span :class="WS_BTN_ICON_CLASS" v-html="iconHtml('upload')"></span><span>导入笔刷</span>
                  </button>
                  <button type="button" id="brushExportBtn" class="ws-btn" :class="BRUSH_PACK_BTN_CLASS" data-tooltip="导出当前笔刷为 .abcbru" aria-label="导出笔刷包">
                    <span :class="WS_BTN_ICON_CLASS" v-html="iconHtml('download')"></span><span>导出笔刷</span>
                  </button>
                  <input id="brushFileInput" type="file" accept=".abcbru,application/json" hidden />
                </div>
              </details>
            </div>
          </div>
          <div id="dockSplitter" class="hidden" role="separator" aria-orientation="horizontal" aria-hidden="true"></div>
          <div id="dockRightBottom" data-dock-slot="rightBottom" :class="DOCK_RIGHT_BOTTOM_CLASS">
            <div class="dock-bottom-tabs">
              <button type="button" class="dock-bottom-tab is-active" data-bottom-tab="layers">图层</button>
            </div>
            <div id="layerPanelPane" class="dock-bottom-pane is-active" data-bottom-pane="layers">
              <LayerStrip :bridge="bridge" />
            </div>
          </div>
        </aside>

        <MobileLayers :bridge="bridge" />

        <div id="mobileSizeBar" class="mobile-size-bar [[data-layout-edit='1']_&]:pointer-events-none hidden" :class="[SHELL_HIDE_FADE_CLASS, PAINT_DODGE_CLASS]">
          <input id="handsetBrushSize" class="m-0 w-full" type="range" min="1" max="128" step="0.01" value="8" aria-label="笔刷粗细" />
        </div>

        <div id="mobileCornerLeft" :class="MOBILE_CORNER_CLASS">
          <button type="button" id="mobileToolBtn" class="!hidden" :class="MOBILE_CORNER_BTN_CLASS" aria-label="工具" aria-expanded="false" aria-controls="dockLeft" v-html="mobileToolIcon">
          </button>
          <button type="button" id="mobileUndoBtn" :class="MOBILE_CORNER_BTN_HIDDEN_CLASS" aria-label="撤销" data-tooltip="撤销">
            <span :class="MOBILE_CORNER_ICON_CLASS" v-html="iconHtml('undo')"></span>
          </button>
          <button type="button" id="mobileRedoBtn" :class="MOBILE_CORNER_BTN_HIDDEN_CLASS" aria-label="重做" data-tooltip="重做">
            <span :class="MOBILE_CORNER_ICON_CLASS" v-html="iconHtml('redo')"></span>
          </button>
        </div>
      </div>
    </div>
    <button
      type="button"
      id="uiRestoreBtn"
      class="ui-restore-badge fixed bottom-[calc(12px+env(safe-area-inset-bottom))] left-[calc(12px+env(safe-area-inset-left))] z-[var(--ui-z-sheet)] [display:none] h-9 cursor-pointer items-center gap-[var(--ui-space-2)] border border-[var(--ui-line-strong)] bg-[var(--ui-panel-2)] py-0 pl-[var(--ui-space-2)] pr-[var(--ui-space-3)] text-[length:var(--ui-font-sm)] font-semibold text-[var(--ui-muted)] opacity-55 [transition:opacity_var(--ui-dur)_var(--ui-ease)] hover:text-[var(--ui-text)] hover:opacity-100 [[data-ui-hidden='true']_&]:inline-flex"
      aria-label="显示界面"
    >
      <span class="ui-restore-icon text-[length:var(--ui-icon-sm)]" :class="FLOAT_ICON_18_CLASS" v-html="iconHtml('fullscreen_exit')"></span><span>显示界面</span>
    </button>
    <BrushLibrary :bridge="bridge" />
    <BrushParamsPanel :bridge="bridge" />
    <PopupPalette :bridge="bridge" />
    <CollabBoardHost v-if="collabPluginActive" @save-copy="onCollabSaveCopy" />
  </div>
</template>
