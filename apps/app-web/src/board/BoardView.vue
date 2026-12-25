<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
/**
 * Still-workspace shell as a Vue template: topbar, docks, canvas stage and the
 * mobile floaters. Behaviour stays in the board controller (board-host.ts),
 * which queries the same ids this markup has always emitted.
 */
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import type { BrushEngineId } from "@hcp/brush-api";
import ToolRail from "./ToolRail.vue";
import BrushLibrary from "../tools/BrushLibrary.vue";
import BrushParamsPanel from "../tools/BrushParamsPanel.vue";
import LayerStrip from "../layers/LayerStrip.vue";
import MobileLayers from "../layers/MobileLayers.vue";
import FilterListPopover from "../layers/FilterListPopover.vue";
import FilterParamBar from "../layers/FilterParamBar.vue";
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
import { notify } from "../ui/feedback";
import { findEntry } from "../tools/tool-set";
import type { BoardBridge } from "./board-ui";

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
  if (entry) return toolIconHtml(entry, "mobile-corner-icon");
  return iconHtml("brush", "mobile-corner-icon");
});

const chrome = detectChrome();
const animationOn = ref(Boolean(animationSnapshot()?.animation));
const wrenchOpen = ref(false);
const frameStripOn = ref(animationFrameStripVisible());
let stopAnimationListen: (() => void) | null = null;
onMounted(() => {
  stopAnimationListen = onAnimationChange(() => {
    animationOn.value = Boolean(animationSnapshot()?.animation);
    frameStripOn.value = animationFrameStripVisible();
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

/** Closes the wrench menu when the pointer lands outside it. */
function onWrenchPointerDown(event: PointerEvent): void {
  if (!wrenchOpen.value) return;
  const target = event.target;
  if (!(target instanceof Node)) return;
  if (rootEl.value?.querySelector(".studio-wrench")?.contains(target)) return;
  wrenchOpen.value = false;
}

/** Lets the wrench menu escape the clipped corner cluster. */
watch(wrenchOpen, (open) => {
  rootEl.value?.querySelector("#studioCluster")?.classList.toggle("is-wrench-open", open);
  if (open) document.addEventListener("pointerdown", onWrenchPointerDown);
  else document.removeEventListener("pointerdown", onWrenchPointerDown);
});
onUnmounted(() => {
  stopAnimationListen?.();
  document.removeEventListener("pointerdown", onWrenchPointerDown);
});

defineExpose({ rootEl });
</script>

<template>
  <div ref="rootEl" class="hcp-shell room-screen">
    <div class="collab-shell">
      <!-- Desktop only: brush size replaces the old title bar. Float chrome hides this strip. -->
      <div class="board-toolstrip">
        <div id="soToolbar" class="so-toolbar" role="toolbar" aria-label="粗细和不透明度"></div>
        <button
          type="button"
          id="quickShapeBtn"
          class="ws-btn angle-snap-btn"
          aria-pressed="true"
          aria-label="停笔成型"
          data-tooltip="停笔成型"
        >
          <span v-html="iconHtml('quick_shape')"></span>
        </button>
        <button
          type="button"
          id="angleSnapBtn"
          class="ws-btn angle-snap-btn"
          aria-pressed="true"
          aria-label="角度吸附"
          data-tooltip="角度吸附"
        >
          <span class="angle-snap-icon" v-html="iconHtml('lock')"></span>
        </button>
        <label class="ws-btn engine-switch">
          <span class="ws-btn-icon" v-html="iconHtml('tune')"></span>
          <span>引擎</span>
          <select id="engineSelect" v-model="engineChoice" class="engine-select" aria-label="笔刷引擎">
            <option value="core">core</option>
            <option value="stub">stub</option>
          </select>
        </label>
      </div>
      <div id="layoutEditBar" class="layout-edit-bar" :hidden="!bridge.ui.layoutEdit">
        <p>正在调整布局。可以拖动按钮改变顺序，或把按钮收进、放出收纳。笔刷和橡皮保持在原位。点画布三个角的按钮，可以填入撤销、重做或切换橡皮/笔。此状态下不能绘画。</p>
        <button type="button" id="layoutEditDone" class="ws-btn">完成</button>
      </div>
      <p v-if="debugStatus" id="statusText" class="status-text"></p>

      <div id="collabWorkspace" class="workspace drawing-board">
        <aside id="dockLeft" data-dock-slot="left">
          <ToolRail :bridge="bridge" />
          <div id="chromeShelfMount"><ChromeShelf :bridge="bridge" /></div>
          <!-- Float S/O stay inside the left rail, under the tools. -->
          <div id="soFloat" class="so-float">
            <button type="button" class="so-virtual" data-so="size" aria-label="粗细">
              <span class="so-virtual-value" data-so-value>8</span>
              <span class="so-virtual-mark" aria-hidden="true">px</span>
            </button>
            <button type="button" class="so-virtual" data-so="opacity" aria-label="不透明度">
              <span class="so-virtual-value" data-so-value>100</span>
              <span class="so-virtual-mark" aria-hidden="true">%</span>
            </button>
            <button
              type="button"
              id="mobileQuickShapeBtn"
              class="ws-btn angle-snap-btn"
              aria-pressed="true"
              aria-label="停笔成型"
              data-tooltip="停笔成型"
            >
              <span v-html="iconHtml('quick_shape')"></span>
            </button>
            <button
              type="button"
              id="mobileAngleSnapBtn"
              class="ws-btn angle-snap-btn"
              aria-pressed="true"
              aria-label="角度吸附"
              data-tooltip="角度吸附"
            >
              <span class="angle-snap-icon" v-html="iconHtml('lock')"></span>
            </button>
          </div>
        </aside>

        <!-- Precise slider stays outside the frosted rail so overflow and backdrop-filter cannot clip or shift it. -->
        <div id="soPrecise" class="so-precise" hidden>
          <span data-so-precise-label>粗细</span>
          <input type="range" data-so-precise-range min="0" max="1000" step="1" aria-label="粗细" />
          <input type="number" data-so-precise-num min="1" max="128" step="1" aria-label="精确数值" />
        </div>

        <div id="dockCenter" data-dock-slot="center">
          <div class="studio-cluster" id="studioCluster">
            <span class="autosave-state" data-autosave-state data-state="idle" role="status" aria-label="自动保存状态"></span>
            <button type="button" id="undoBtn" class="ws-btn studio-cluster-btn" data-tooltip="撤销" aria-label="撤销">
              <span v-html="iconHtml('undo')"></span>
            </button>
            <button type="button" id="redoBtn" class="ws-btn studio-cluster-btn" data-tooltip="重做" aria-label="重做">
              <span v-html="iconHtml('redo')"></span>
            </button>
            <span class="studio-cluster-sep" aria-hidden="true"></span>
            <button type="button" id="cornerLayersBtn" class="ws-btn studio-cluster-btn" data-tooltip="图层" aria-label="图层" aria-haspopup="dialog" aria-expanded="false" aria-controls="mobileLayersSheet">
              <span v-html="iconHtml('layers')"></span>
            </button>
            <div class="studio-wrench">
              <button
                type="button"
                id="studioWrenchBtn"
                class="ws-btn studio-cluster-btn"
                data-tooltip="操作"
                aria-label="操作"
                aria-haspopup="true"
                :aria-expanded="wrenchOpen"
                @click="wrenchOpen = !wrenchOpen"
              >
                <span v-html="iconHtml('wrench')"></span>
              </button>
              <div v-if="wrenchOpen" class="studio-wrench-menu" role="menu">
                <button v-if="!animationOn" type="button" role="menuitem" @click="onEnableAnimation">转为动画</button>
                <button v-else type="button" role="menuitem" :aria-pressed="frameStripOn" @click="onToggleFrameStrip">
                  {{ frameStripOn ? "隐藏帧序列" : "显示帧序列" }}
                </button>
              </div>
            </div>
            <div class="studio-more">
              <button
                type="button"
                id="studioMoreBtn"
                class="ws-btn studio-cluster-btn"
                data-tooltip="更多"
                aria-label="更多"
                aria-haspopup="true"
                aria-expanded="false"
                aria-controls="studioMoreFold"
              >
                <span v-html="iconHtml('menu')"></span>
              </button>
              <div id="studioMoreFold" class="studio-more-menu ui-expand is-sheet" data-expand="closed" aria-hidden="true" inert>
                <button type="button" id="saveBtn" class="ws-btn studio-more-item" data-tooltip="保存" aria-label="保存">
                  <span v-html="iconHtml('save')"></span><span>保存</span>
                </button>
                <button type="button" id="enableAnimationBtn" class="ws-btn studio-more-item" data-tooltip="把当前静图转成动画" aria-label="转为动画" hidden>
                  <span v-html="iconHtml('wrench')"></span><span>转为动画</span>
                </button>
                <button type="button" id="exportBtn" class="ws-btn studio-more-item" data-tooltip="选择格式并下载当前作品" aria-label="导出">
                  <span class="ws-btn-icon" v-html="iconHtml('download')"></span><span>导出</span>
                </button>
                <button type="button" id="timelapseExportBtn" class="ws-btn studio-more-item" data-tooltip="从绘画历史导出延时摄影视频" aria-label="延时摄影">
                  <span class="ws-btn-icon" v-html="iconHtml('movie')"></span><span>延时摄影</span>
                </button>
                <SettingsDialog :bridge="bridge" menu-item />
                <button type="button" id="uiToggleBtn" class="ws-btn studio-more-item ui-toggle-btn" data-tooltip="全屏" aria-label="全屏" aria-pressed="false">
                  <span class="ws-btn-icon" v-html="iconHtml('fullscreen')"></span><span data-ui-toggle-label>全屏</span>
                </button>
                <button
                  v-if="pluginActiveIds.length"
                  type="button"
                  id="pluginMoreBtn"
                  class="ws-btn studio-more-item"
                  data-tooltip="已安装的插件"
                  aria-label="插件"
                  :aria-expanded="pluginMenuOpen"
                  @click="togglePluginMenu"
                >
                  <span v-html="iconHtml('apps')"></span><span>插件</span>
                </button>
                <div v-if="pluginMenuOpen && pluginActiveIds.length" class="studio-plugin-menu">
                  <template v-for="pluginId in pluginActiveIds" :key="pluginId">
                    <button
                      v-for="command in commandsFor(pluginId)"
                      :key="command.id"
                      type="button"
                      class="ws-btn studio-more-item plugin-command"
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
                      class="ws-btn studio-more-item plugin-command"
                      disabled
                      :aria-label="pluginNames[pluginId] || pluginId"
                    >
                      <span>{{ pluginNames[pluginId] || pluginId }}</span>
                    </button>
                  </template>
                </div>
                <button type="button" id="backGalleryBtn" class="ws-btn studio-more-item" data-tooltip="返回图库" aria-label="返回图库">
                  <span v-html="iconHtml('arrow_back')"></span><span>返回图库</span>
                </button>
              </div>
            </div>
          </div>
          <MobilePalette :bridge="bridge" />
          <SelectionBar :bridge="bridge" />
          <label class="filled-bar" :class="{ 'is-on': showFilled }">
            <input id="filledInput" type="checkbox" checked />
            <span>矩形 / 圆形填充</span>
          </label>
          <div class="tolerance-bar" :class="{ 'is-on': showTolerance, 'is-collapsed': toleranceCollapsed }">
            <span class="tolerance-bar-label">容差</span>
            <div
              class="tolerance-fold-slot ui-expand is-fold"
              :data-expand="toleranceCollapsed ? 'closed' : 'open'"
            >
              <div class="ui-expand-fold-inner">
                <div
                  class="tolerance-slider"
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
                  <span class="tolerance-slider-fill" :style="{ width: toleranceFill }"></span>
                  <span class="tolerance-slider-thumb" :style="{ left: toleranceFill }"></span>
                </div>
              </div>
            </div>
            <span class="tolerance-bar-value">{{ bridge.ui.tolerance }}</span>
            <button
              type="button"
              class="tolerance-sample"
              :aria-pressed="bridge.ui.sampleAllLayers"
              :aria-label="bridge.ui.sampleAllLayers ? '全部图层采样' : '当前图层采样'"
              :data-tooltip="bridge.ui.sampleAllLayers ? '全部图层采样' : '当前图层采样'"
              @click="toggleSampleMode"
            >
              <span v-html="iconHtml(sampleModeIcon)"></span>
            </button>
            <button
              type="button"
              class="tolerance-fold"
              :aria-expanded="!toleranceCollapsed"
              :aria-label="toleranceCollapsed ? '展开容差' : '收起容差'"
              @click="toggleToleranceFold"
            >
              <span v-html="iconHtml(toleranceCollapsed ? 'chevron_right' : 'chevron_left')"></span>
            </button>
          </div>
          <div class="canvas-column">
            <div id="pluginPanelMount" class="plugin-panel-mount"></div>
            <div class="canvas-stage-wrap">
              <!-- Corners sit on the canvas, so a desktop timeline below the stage lifts the bottom shortcuts. -->
              <CanvasCorners :bridge="bridge" />
              <div id="canvasStage" class="canvas-stage">
                <div class="canvas-zoom-badge" data-zoom-badge title="双击适配画布">100%</div>
                <button type="button" class="canvas-mask-badge" data-mask-badge title="点击退出蒙版编辑" hidden>
                  <span class="canvas-mask-badge-icon" v-html="iconHtml('contrast')"></span><span>蒙版</span>
                </button>
                <div id="quickShapeBar" class="quick-shape-bar" hidden></div>
                <div id="canvasStageSurface" class="canvas-stage-surface">
                  <canvas id="drawCanvas" width="1920" height="1080"></canvas>
                  <div id="quickShapeLayer" class="quick-shape-layer" hidden></div>
                </div>
                <canvas id="tileViewportCanvas" class="tile-viewport-canvas" hidden></canvas>
              </div>
            </div>
            <Transition name="anim-timeline-fold" @after-enter="refitDockStage" @after-leave="refitDockStage">
              <Timeline v-if="animationOn && chrome === 'dock' && frameStripOn" />
            </Transition>
            <AnimationBar v-if="animationOn && chrome === 'float'" />
          </div>
        </div>

        <aside id="dockRight" data-dock-slot="right" data-context="brush">
          <button type="button" class="dock-collapse" data-dock-collapse="right" aria-label="收起右栏">
            <span class="dock-collapse-icon" v-html="iconHtml('chevron_right')"></span>
          </button>
          <div id="dockRightTop" data-dock-slot="rightTop">
            <div class="ws-panel-head">调色 / 工具</div>
            <div class="ws-panel-body">
              <div class="color-top-row">
                <div class="color-pair-mount"><ColorPairSwatches :bridge="bridge" /></div>
                <label class="color-mode-field">
                  <span class="color-mode-label">模式</span>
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
              <details class="brush-pack">
                <summary class="brush-pack-summary">笔刷包</summary>
                <div class="brush-pack-row">
                  <button type="button" id="brushImportBtn" class="ws-btn brush-pack-btn" data-tooltip="导入 .abcbru 笔刷包" aria-label="导入笔刷包">
                    <span class="ws-btn-icon" v-html="iconHtml('upload')"></span><span>导入笔刷</span>
                  </button>
                  <button type="button" id="brushExportBtn" class="ws-btn brush-pack-btn" data-tooltip="导出当前笔刷为 .abcbru" aria-label="导出笔刷包">
                    <span class="ws-btn-icon" v-html="iconHtml('download')"></span><span>导出笔刷</span>
                  </button>
                  <input id="brushFileInput" type="file" accept=".abcbru,application/json" hidden />
                </div>
              </details>
            </div>
          </div>
          <div id="dockSplitter" role="separator" aria-orientation="horizontal" aria-hidden="true"></div>
          <div id="dockRightBottom" data-dock-slot="rightBottom">
            <div class="dock-bottom-tabs">
              <button type="button" class="dock-bottom-tab is-active" data-bottom-tab="layers">图层</button>
            </div>
            <div id="layerPanelPane" class="dock-bottom-pane is-active" data-bottom-pane="layers">
              <LayerStrip :bridge="bridge" />
            </div>
          </div>
        </aside>

        <MobileLayers :bridge="bridge" />

        <div id="mobileSizeBar" class="mobile-size-bar">
          <input id="handsetBrushSize" type="range" min="1" max="128" step="0.01" value="8" aria-label="笔刷粗细" />
        </div>

        <div id="mobileCornerLeft" class="mobile-corner-left">
          <button type="button" id="mobileToolBtn" class="mobile-corner-btn" aria-label="工具" aria-expanded="false" aria-controls="dockLeft" v-html="mobileToolIcon">
          </button>
          <button type="button" id="mobileUndoBtn" class="mobile-corner-btn" aria-label="撤销" data-tooltip="撤销">
            <span class="mobile-corner-icon" v-html="iconHtml('undo')"></span>
          </button>
          <button type="button" id="mobileRedoBtn" class="mobile-corner-btn" aria-label="重做" data-tooltip="重做">
            <span class="mobile-corner-icon" v-html="iconHtml('redo')"></span>
          </button>
        </div>
      </div>
    </div>
    <button type="button" id="uiRestoreBtn" class="ui-restore-badge" aria-label="显示界面">
      <span class="ui-restore-icon" v-html="iconHtml('fullscreen_exit')"></span><span>显示界面</span>
    </button>
    <BrushLibrary :bridge="bridge" />
    <BrushParamsPanel :bridge="bridge" />
    <PopupPalette :bridge="bridge" />
    <FilterListPopover
      :open="bridge.ui.filterUi.listOpen"
      @close="bridge.actions.filters?.closeList()"
      @pick="(id) => bridge.actions.filters?.pick(id)"
    />
    <FilterParamBar
      v-if="bridge.ui.filterUi.activeId && bridge.ui.filterUi.params"
      :filter-id="bridge.ui.filterUi.activeId"
      :preview-on="bridge.ui.filterUi.previewOn"
      :session-open="bridge.ui.filterUi.sessionOpen"
      :confirm-enabled="bridge.ui.filterUi.confirmEnabled"
      :params="bridge.ui.filterUi.params"
      @change="(values) => bridge.actions.filters?.setValues(values)"
      @preview="(on) => bridge.actions.filters?.setPreview(on)"
      @layers="bridge.actions.filters?.openLayers()"
      @close="bridge.actions.filters?.cancel()"
      @confirm="bridge.actions.filters?.confirm()"
    />
  </div>
</template>
