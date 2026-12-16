<script setup lang="ts">
/**
 * Still-workspace shell as a Vue template: topbar, docks, canvas stage and the
 * mobile floaters. Behaviour stays in the board controller (board-host.ts),
 * which queries the same ids this markup has always emitted.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { BrushEngineId } from "@hcp/brush-api";
import ToolRail from "./ToolRail.vue";
import BrushLibrary from "../tools/BrushLibrary.vue";
import LayerStrip from "../layers/LayerStrip.vue";
import MobileLayers from "../layers/MobileLayers.vue";
import ChromeShelf from "../chrome/ChromeShelf.vue";
import ColorPairSwatches from "../color/ColorPairSwatches.vue";
import ColorPickerPanel from "../color/ColorPickerPanel.vue";
import MobilePalette from "../color/MobilePalette.vue";
import PopupPalette from "../color/PopupPalette.vue";
import SettingsDialog from "../ui/SettingsDialog.vue";
import CanvasCorners from "./CanvasCorners.vue";
import {
  COLOR_PICKER_MODES,
  modeLabel,
  type ColorPickerMode,
} from "../color/color-settings";
import { iconHtml, toolIconHtml } from "../icons";
import { findEntry } from "../tools/tool-set";
import { watchChrome } from "../platform";
import type { BoardBridge } from "./board-ui";

const props = defineProps<{
  engineId: BrushEngineId;
  docTitle: string;
  debugStatus: boolean;
  bridge: BoardBridge;
}>();

const rootEl = ref<HTMLElement | null>(null);
/** Initial value of the engine debug switch; the controller reads changes. */
const engineChoice = ref<BrushEngineId>(props.engineId);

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

/** Thumb position for the current tolerance, as a percent of the track. */
const toleranceFill = computed(() => `${((props.bridge.ui.tolerance - 1) / 254) * 100}%`);

const toleranceBarEl = ref<HTMLElement | null>(null);
/** True when the bar beside the palette would cover other chrome, so it sits under the palette. */
const toleranceBelow = ref(false);

const TOLERANCE_CHROME_GAP = 6;
const TOLERANCE_MIN_BAR_WIDTH = 96;

type LayoutBox = { left: number; right: number; top: number; bottom: number };

/** True when two boxes share any area. */
function boxesOverlap(a: LayoutBox, b: LayoutBox): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

/** Pads a box so we keep a small breathing gap from neighbouring controls. */
function inflateBox(box: LayoutBox, gap: number): LayoutBox {
  return {
    left: box.left - gap,
    right: box.right + gap,
    top: box.top - gap,
    bottom: box.bottom + gap,
  };
}

/** Canvas chrome that must not sit under the tolerance row. */
function toleranceObstacles(dock: HTMLElement): LayoutBox[] {
  return [...dock.querySelectorAll<HTMLElement>(".studio-cluster, .canvas-corner, .canvas-zoom-badge")]
    .filter((el) => !el.classList.contains("is-empty"))
    .map((el) => el.getBoundingClientRect())
    .filter((rect) => rect.width > 0 && rect.height > 0)
    .map((rect) => ({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }));
}

/** Where the bar would sit when aligned beside the colour puck (or the dock top-right). */
function besideTargetBox(
  dockRect: DOMRect,
  puckRect: DOMRect | null | undefined,
  puckVisible: boolean,
  barWidth: number,
  barHeight: number,
): LayoutBox {
  if (puckVisible && puckRect) {
    return {
      left: puckRect.left - 8 - barWidth,
      right: puckRect.left - 8,
      top: puckRect.top,
      bottom: puckRect.top + puckRect.height,
    };
  }
  const top = dockRect.top + 36 + 8;
  return {
    left: dockRect.right - 8 - barWidth,
    right: dockRect.right - 8,
    top,
    bottom: top + barHeight,
  };
}

/** Narrows the bar on the below row so it does not cover corner shortcuts. */
function fitBelowRow(bar: HTMLElement): void {
  const dock = bar.parentElement;
  if (!dock) return;
  bar.style.maxWidth = "none";
  const dockRect = dock.getBoundingClientRect();
  const puck = dock.querySelector<HTMLElement>(".mobile-palette-puck");
  const puckRect = puck?.getBoundingClientRect();
  const puckVisible = Boolean(
    puckRect && puckRect.width > 0 && puckRect.height > 0 && puck && getComputedStyle(puck).display !== "none",
  );
  const right = puckVisible && puckRect ? puckRect.right : dockRect.right - 8;
  const barRect = bar.getBoundingClientRect();
  let leftLimit = dockRect.left + 8;
  for (const obstacle of toleranceObstacles(dock)) {
    const inBand =
      obstacle.bottom > barRect.top - TOLERANCE_CHROME_GAP &&
      obstacle.top < barRect.bottom + TOLERANCE_CHROME_GAP &&
      obstacle.left < right;
    if (inBand) leftLimit = Math.max(leftLimit, obstacle.right + 8);
  }
  const room = right - leftLimit;
  if (room > 0 && room < bar.offsetWidth) {
    bar.style.maxWidth = `${Math.max(TOLERANCE_MIN_BAR_WIDTH, room)}px`;
  }
}

let tolerancePlaceFrame = 0;

/** Re-measures after layout so the beside/below choice matches painted CSS. */
function runTolerancePlace(): void {
  const bar = toleranceBarEl.value;
  if (!bar || !showTolerance.value) {
    toleranceBelow.value = false;
    bar?.style.removeProperty("max-width");
    return;
  }
  const dock = bar.parentElement;
  if (!dock) return;

  toleranceBelow.value = false;
  bar.style.maxWidth = "none";

  void nextTick().then(() => {
    requestAnimationFrame(() => {
      const dockRect = dock.getBoundingClientRect();
      const puck = dock.querySelector<HTMLElement>(".mobile-palette-puck");
      const puckRect = puck?.getBoundingClientRect();
      const puckVisible = Boolean(
        puckRect && puckRect.width > 0 && puckRect.height > 0 && puck && getComputedStyle(puck).display !== "none",
      );
      const natural = bar.getBoundingClientRect();
      if (natural.width < 4) return;

      const obstacles = toleranceObstacles(dock);
      const beside = besideTargetBox(dockRect, puckRect, puckVisible, natural.width, natural.height);
      let moveBelow = obstacles.some((obstacle) => boxesOverlap(inflateBox(beside, TOLERANCE_CHROME_GAP), obstacle));
      if (!moveBelow) {
        const actual: LayoutBox = {
          left: natural.left,
          right: natural.right,
          top: natural.top,
          bottom: natural.bottom,
        };
        moveBelow = obstacles.some((obstacle) => boxesOverlap(inflateBox(actual, TOLERANCE_CHROME_GAP), obstacle));
      }

      toleranceBelow.value = moveBelow;

      void nextTick().then(() => {
        requestAnimationFrame(() => {
          if (!toleranceBelow.value) {
            bar.style.removeProperty("max-width");
            const actual = bar.getBoundingClientRect();
            const hit = toleranceObstacles(dock).some((obstacle) =>
              boxesOverlap(inflateBox(actual, TOLERANCE_CHROME_GAP), obstacle),
            );
            if (hit) {
              toleranceBelow.value = true;
              void nextTick().then(() => requestAnimationFrame(() => fitBelowRow(bar)));
            }
            return;
          }
          fitBelowRow(bar);
        });
      });
    });
  });
}

/** Coalesces resize and chrome changes into one layout pass. */
function scheduleTolerancePlace(): void {
  if (tolerancePlaceFrame) cancelAnimationFrame(tolerancePlaceFrame);
  tolerancePlaceFrame = requestAnimationFrame(() => {
    tolerancePlaceFrame = requestAnimationFrame(() => runTolerancePlace());
  });
}

let tolerancePlaceObserver: ResizeObserver | null = null;
let unwatchChrome: (() => void) | null = null;

onMounted(() => {
  const dock = toleranceBarEl.value?.parentElement;
  if (dock && typeof ResizeObserver !== "undefined") {
    tolerancePlaceObserver = new ResizeObserver(() => scheduleTolerancePlace());
    tolerancePlaceObserver.observe(dock);
    if (toleranceBarEl.value) tolerancePlaceObserver.observe(toleranceBarEl.value);
  }
  window.addEventListener("resize", scheduleTolerancePlace, { passive: true });
  unwatchChrome = watchChrome(() => scheduleTolerancePlace());
  void nextTick(() => {
    scheduleTolerancePlace();
    window.setTimeout(scheduleTolerancePlace, 0);
  });
});

onBeforeUnmount(() => {
  tolerancePlaceObserver?.disconnect();
  window.removeEventListener("resize", scheduleTolerancePlace);
  unwatchChrome?.();
  if (tolerancePlaceFrame) cancelAnimationFrame(tolerancePlaceFrame);
});

watch(showTolerance, () => scheduleTolerancePlace(), { immediate: true });
watch(() => props.bridge.ui.activeEntryId, () => scheduleTolerancePlace());
watch(() => props.bridge.ui.layoutEdit, () => scheduleTolerancePlace());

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

defineExpose({ rootEl });
</script>

<template>
  <div ref="rootEl" class="hcp-shell room-screen">
    <div class="collab-shell">
      <header class="collab-topbar">
        <div class="collab-topbar-left">
          <h1 class="board-doc-title" data-doc-title title="点击重命名">{{ docTitle }}</h1>
          <span class="autosave-state" data-autosave-state data-state="idle" role="status" aria-label="自动保存状态"></span>
        </div>
        <div class="collab-topbar-right">
          <button type="button" id="saveBtn" class="ws-btn" data-tooltip="保存" aria-label="保存">
            <span class="ws-btn-icon" v-html="iconHtml('save')"></span><span>保存</span>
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
      </header>
      <div id="layoutEditBar" class="layout-edit-bar" :hidden="!bridge.ui.layoutEdit">
        <p>正在调整布局。可以拖动按钮改变顺序，或把按钮收进、放出收纳。笔刷和橡皮保持在原位。点画布三个角的按钮，可以填入撤销、重做或切换橡皮/笔。此状态下不能绘画。</p>
        <button type="button" id="layoutEditDone" class="ws-btn">完成</button>
      </div>
      <p v-if="debugStatus" id="statusText" class="status-text"></p>

      <div id="collabWorkspace" class="workspace drawing-board">
        <aside id="dockLeft" data-dock-slot="left">
          <ToolRail :bridge="bridge" />
          <div id="chromeShelfMount"><ChromeShelf :bridge="bridge" /></div>
          <!-- 画世界 Pro S/O：桌面左栏常驻；浮窗轨在工具下方空间够时才显示。 -->
          <div id="proRailSliders" class="pro-rail-sliders" hidden aria-hidden="true">
            <div class="pro-rail-track" data-edge="size">
              <button type="button" class="pro-rail-thumb" data-edge="size" aria-label="粗细"><span class="pro-rail-glyph" aria-hidden="true">S</span></button>
            </div>
            <div class="pro-rail-track" data-edge="opacity">
              <button type="button" class="pro-rail-thumb" data-edge="opacity" aria-label="可见度"><span class="pro-rail-glyph" aria-hidden="true">O</span></button>
            </div>
          </div>
          <button type="button" class="dock-collapse" data-dock-collapse="left" aria-label="收起工具轨">
            <span class="dock-collapse-icon" v-html="iconHtml('chevron_left')"></span>
          </button>
        </aside>

        <div id="dockCenter" data-dock-slot="center">
          <CanvasCorners :bridge="bridge" />
          <div class="studio-cluster" id="studioCluster">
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
            <div class="topbar-more">
              <button
                type="button"
                id="topbarMoreBtn"
                class="ws-btn studio-cluster-btn topbar-more-btn"
                data-tooltip="设置"
                aria-label="设置"
                aria-haspopup="true"
                aria-expanded="false"
                aria-controls="topbarMoreMenu"
              >
                <span v-html="iconHtml('settings')"></span>
              </button>
              <div id="topbarMoreMenu" class="topbar-more-menu">
                <button type="button" id="uiToggleBtn" class="ws-btn ui-toggle-btn" data-tooltip="隐藏界面（全屏）" aria-label="隐藏界面" aria-pressed="false">
                  <span class="ws-btn-icon" v-html="iconHtml('fullscreen')"></span><span data-ui-toggle-label>全屏</span>
                </button>
                <button type="button" id="exportBtn" class="ws-btn" data-tooltip="选择格式并下载当前作品" aria-label="导出">
                  <span class="ws-btn-icon" v-html="iconHtml('download')"></span><span>导出</span>
                </button>
                <button type="button" id="timelapseExportBtn" class="ws-btn" data-tooltip="从绘画历史导出延时摄影视频" aria-label="延时摄影">
                  <span class="ws-btn-icon" v-html="iconHtml('movie')"></span><span>延时摄影</span>
                </button>
                <SettingsDialog :bridge="bridge" />
              </div>
            </div>
            <button type="button" id="backGalleryBtn" class="ws-btn studio-cluster-btn" data-tooltip="返回图库" aria-label="返回图库">
              <span v-html="iconHtml('arrow_back')"></span>
            </button>
          </div>
          <MobilePalette :bridge="bridge" />
          <label ref="toleranceBarEl" class="tolerance-bar" :class="{ 'is-on': showTolerance, 'is-below': toleranceBelow }">
            <span class="tolerance-bar-label">容差</span>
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
            <span class="tolerance-bar-value">{{ bridge.ui.tolerance }}</span>
          </label>
          <div class="canvas-column">
            <div class="canvas-stage-wrap">
              <div id="canvasStage" class="canvas-stage">
                <div class="canvas-zoom-badge" data-zoom-badge title="双击适配画布">100%</div>
                <button type="button" class="canvas-mask-badge" data-mask-badge title="点击退出蒙版编辑" hidden>
                  <span class="canvas-mask-badge-icon" v-html="iconHtml('contrast')"></span><span>蒙版</span>
                </button>
                <div id="canvasStageSurface" class="canvas-stage-surface">
                  <canvas id="drawCanvas" width="1920" height="1080"></canvas>
                </div>
              </div>
            </div>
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
              <div class="tool-opts">
                <label class="brush-size-row filled-row">
                  <input id="filledInput" type="checkbox" checked />
                  <span>矩形 / 圆形填充</span>
                </label>
              </div>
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
    <PopupPalette :bridge="bridge" />
  </div>
</template>
