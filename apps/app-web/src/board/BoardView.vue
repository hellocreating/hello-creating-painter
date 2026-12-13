<script setup lang="ts">
/**
 * Still-workspace shell as a Vue template: topbar, docks, canvas stage and the
 * mobile floaters. Behaviour stays in the board controller (board-host.ts),
 * which queries the same ids this markup has always emitted.
 */
import { ref } from "vue";
import type { BrushEngineId } from "@hcp/brush-api";
import ThemeToggle from "../ui/ThemeToggle.vue";
import ToolRail from "./ToolRail.vue";
import BrushLibrary from "../tools/BrushLibrary.vue";
import LayerStrip from "../layers/LayerStrip.vue";
import ColorPairSwatches from "../color/ColorPairSwatches.vue";
import ColorPickerPanel from "../color/ColorPickerPanel.vue";
import PopupPalette from "../color/PopupPalette.vue";
import {
  COLOR_PICKER_MODES,
  modeLabel,
  type ColorPickerMode,
} from "../color/color-settings";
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

/** Applies a dock slider / number-field value through the controller. */
function onSizeInput(value: number | undefined): void {
  if (typeof value !== "number" || !Number.isFinite(value)) return;
  props.bridge.actions.applySize?.(value);
}

/** Mode selects mirror bridge.ui.pickerMode; changes go through the action. */
function onPickerModeSelect(event: Event): void {
  const mode = (event.target as HTMLSelectElement).value as ColorPickerMode;
  props.bridge.actions.color?.setMode(mode);
}

/** Recent-color chips apply the swatch to the active slot. */
function onPickRecent(hex: string): void {
  props.bridge.actions.color?.pickRecent(hex);
}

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
            <span class="ws-btn-icon material-symbols-outlined" aria-hidden="true">save</span><span>保存</span>
          </button>
          <label class="ws-btn engine-switch">
            <span class="ws-btn-icon material-symbols-outlined" aria-hidden="true">tune</span>
            <span>引擎</span>
            <select id="engineSelect" v-model="engineChoice" class="engine-select" aria-label="笔刷引擎">
              <option value="core">core</option>
              <option value="ink">ink</option>
              <option value="stub">stub</option>
            </select>
          </label>
        </div>
      </header>
      <div id="layoutEditBar" class="layout-edit-bar" hidden>
        <p>正在调整布局。可以拖动按钮改变顺序，或把按钮收进、放出收纳。笔刷和橡皮保持在原位。此状态下不能绘画。</p>
        <button type="button" id="layoutEditDone" class="ws-btn">完成</button>
      </div>
      <p v-if="debugStatus" id="statusText" class="status-text"></p>

      <div id="collabWorkspace" class="workspace drawing-board">
        <aside id="dockLeft" data-dock-slot="left">
          <ToolRail :bridge="bridge" />
          <div id="chromeShelfMount"></div>
          <button type="button" class="dock-collapse" data-dock-collapse="left" aria-label="收起工具轨">
            <span class="dock-collapse-icon material-symbols-outlined" aria-hidden="true">chevron_left</span>
          </button>
        </aside>

        <div id="dockCenter" data-dock-slot="center">
          <div class="studio-cluster" id="studioCluster">
            <button type="button" id="undoBtn" class="ws-btn studio-cluster-btn" data-tooltip="撤销" aria-label="撤销">
              <span class="material-symbols-outlined" aria-hidden="true">undo</span>
            </button>
            <button type="button" id="redoBtn" class="ws-btn studio-cluster-btn" data-tooltip="重做" aria-label="重做">
              <span class="material-symbols-outlined" aria-hidden="true">redo</span>
            </button>
            <span class="studio-cluster-sep" aria-hidden="true"></span>
            <button type="button" id="cornerLayersBtn" class="ws-btn studio-cluster-btn" data-tooltip="图层" aria-label="图层">
              <span class="material-symbols-outlined" aria-hidden="true">layers</span>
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
                <span class="material-symbols-outlined" aria-hidden="true">settings</span>
              </button>
              <div id="topbarMoreMenu" class="topbar-more-menu">
                <ThemeToggle />
                <button type="button" id="uiToggleBtn" class="ws-btn ui-toggle-btn" data-tooltip="隐藏界面（全屏）" aria-label="隐藏界面" aria-pressed="false">
                  <span class="ws-btn-icon material-symbols-outlined" aria-hidden="true">fullscreen</span><span data-ui-toggle-label>全屏</span>
                </button>
                <button type="button" id="layoutEditBtn" class="ws-btn" data-tooltip="自定义按钮收纳和顺序" aria-label="自定义布局">
                  <span class="ws-btn-icon material-symbols-outlined" aria-hidden="true">tune</span><span>自定义布局</span>
                </button>
              </div>
            </div>
            <button type="button" id="backGalleryBtn" class="ws-btn studio-cluster-btn" data-tooltip="返回图库" aria-label="返回图库">
              <span class="material-symbols-outlined" aria-hidden="true">arrow_back</span>
            </button>
          </div>
          <div class="canvas-column">
            <div class="canvas-stage-wrap">
              <div id="canvasStage" class="canvas-stage">
                <div class="canvas-zoom-badge" data-zoom-badge title="双击适配画布">100%</div>
                <button type="button" class="canvas-mask-badge" data-mask-badge title="点击退出蒙版编辑" hidden>
                  <span class="canvas-mask-badge-icon material-symbols-outlined" aria-hidden="true">contrast</span><span>蒙版</span>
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
            <span class="dock-collapse-icon material-symbols-outlined" aria-hidden="true">chevron_right</span>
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
              <div id="recentPalette" class="palette recent-palette" aria-label="最近颜色">
                <button
                  v-for="hex in bridge.ui.recentColors"
                  :key="hex"
                  type="button"
                  class="recent-swatch"
                  :style="{ background: hex }"
                  :title="hex"
                  :aria-label="hex"
                  @click="onPickRecent(hex)"
                ></button>
              </div>
              <div class="tool-opts">
                <div class="brush-size-block">
                  <div class="brush-size-preview" data-size-preview="dock" aria-hidden="true"></div>
                  <label class="brush-size-row">
                    <span class="brush-size-label">粗细</span>
                    <el-slider
                      :model-value="bridge.ui.brushSize"
                      :min="1"
                      :max="128"
                      :step="0.01"
                      :show-tooltip="false"
                      aria-label="笔刷粗细"
                      @update:model-value="onSizeInput"
                    />
                    <span class="brush-size-value">
                      <el-input-number
                        :model-value="bridge.ui.brushSize"
                        :min="1"
                        :max="128"
                        :step="1"
                        :controls="false"
                        aria-label="笔刷粗细（px）"
                        @change="onSizeInput"
                      />
                      <span class="brush-size-unit" aria-hidden="true">px</span>
                    </span>
                  </label>
                </div>
                <label class="brush-size-row filled-row">
                  <input id="filledInput" type="checkbox" checked />
                  <span>矩形 / 圆形填充</span>
                </label>
              </div>
              <details class="brush-pack">
                <summary class="brush-pack-summary">笔刷包</summary>
                <div class="brush-pack-row">
                  <button type="button" id="brushImportBtn" class="ws-btn brush-pack-btn" data-tooltip="导入 .abcbru 笔刷包" aria-label="导入笔刷包">
                    <span class="ws-btn-icon material-symbols-outlined" aria-hidden="true">upload</span><span>导入笔刷</span>
                  </button>
                  <button type="button" id="brushExportBtn" class="ws-btn brush-pack-btn" data-tooltip="导出当前笔刷为 .abcbru" aria-label="导出笔刷包">
                    <span class="ws-btn-icon material-symbols-outlined" aria-hidden="true">download</span><span>导出笔刷</span>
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

        <div id="mobilePalette" class="mobile-palette">
          <div id="mobilePaletteSheet" class="mobile-palette-sheet" role="dialog" aria-label="调色板" aria-hidden="true">
            <header class="mobile-palette-head">
              <span class="mobile-palette-title" id="mobilePaletteSlot">{{ bridge.ui.colorPair.activeSlot === "fg" ? "前景色" : "背景色" }}</span>
              <button type="button" class="mobile-palette-close" data-mobile-palette-close aria-label="收起调色板">
                <span class="mobile-palette-close-icon material-symbols-outlined" aria-hidden="true">arrow_downward</span>
              </button>
            </header>
            <div class="color-top-row">
              <div class="color-pair-mount"><ColorPairSwatches :bridge="bridge" /></div>
              <label class="color-mode-field">
                <span class="color-mode-label">模式</span>
                <select
                  id="mobileColorModeSelect"
                  class="color-mode-select"
                  aria-label="取色模式"
                  :value="bridge.ui.pickerMode"
                  @change="onPickerModeSelect"
                >
                  <option v-for="m in COLOR_PICKER_MODES" :key="m" :value="m">{{ modeLabel(m) }}</option>
                </select>
              </label>
            </div>
            <div id="mobileColorPickerMount"><ColorPickerPanel :bridge="bridge" compact /></div>
            <div class="brush-size-block mobile-palette-size">
              <div class="brush-size-preview" data-size-preview="mobile" aria-hidden="true"></div>
              <label class="brush-size-row">
                <span class="brush-size-label">粗细</span>
                <input id="mobileBrushSize" type="range" min="1" max="128" step="0.01" value="8" aria-label="笔刷粗细" />
                <span class="brush-size-value">
                  <input id="mobileBrushSizeNumber" class="brush-size-number" type="number" min="1" max="128" step="0.01" value="8" inputmode="decimal" aria-label="笔刷粗细（px）" />
                  <span class="brush-size-unit" aria-hidden="true">px</span>
                </span>
              </label>
            </div>
            <div id="mobileRecentPalette" class="palette recent-palette" aria-label="最近颜色">
              <button
                v-for="hex in bridge.ui.recentColors"
                :key="hex"
                type="button"
                class="recent-swatch"
                :style="{ background: hex }"
                :title="hex"
                :aria-label="hex"
                @click="onPickRecent(hex)"
              ></button>
            </div>
          </div>
          <button type="button" id="mobilePalettePuck" class="mobile-palette-puck" aria-label="调色板" aria-expanded="false" aria-controls="mobilePaletteSheet">
            <span class="mobile-palette-chip" aria-hidden="true"><span class="mobile-palette-chip-fg"></span></span>
            <span class="mobile-palette-puck-caret material-symbols-outlined" aria-hidden="true">arrow_drop_down</span>
          </button>
        </div>

        <aside id="mobileLayers" class="mobile-panel-rail">
          <div id="mobileLayersSheet" class="mobile-layers-sheet" role="dialog" aria-label="图层" aria-hidden="true">
            <header class="mobile-layers-head">
              <span class="mobile-layers-title">图层</span>
              <button type="button" class="mobile-layers-close" data-mobile-layers-close aria-label="收起图层">
                <span class="mobile-layers-close-icon material-symbols-outlined" aria-hidden="true">chevron_right</span>
              </button>
            </header>
            <div id="mobileLayerPanelMount" class="mobile-layers-body">
              <LayerStrip :bridge="bridge" />
            </div>
          </div>
          <button type="button" id="mobileLayersBtn" class="mobile-panel-btn" aria-label="图层" aria-expanded="false" aria-controls="mobileLayersSheet">
            <span class="mobile-panel-icon material-symbols-outlined" aria-hidden="true">layers</span>
            <span class="mobile-panel-lock material-symbols-outlined" aria-hidden="true">lock</span>
          </button>
        </aside>

        <div id="mobileSizeBar" class="mobile-size-bar">
          <input id="handsetBrushSize" type="range" min="1" max="128" step="0.01" value="8" aria-label="笔刷粗细" />
        </div>

        <div id="mobileCornerLeft" class="mobile-corner-left">
          <button type="button" id="mobileToolBtn" class="mobile-corner-btn" aria-label="工具" aria-expanded="false" aria-controls="dockLeft">
            <span class="mobile-corner-icon material-symbols-outlined" aria-hidden="true">brush</span>
          </button>
          <button type="button" id="mobileUndoBtn" class="mobile-corner-btn" aria-label="撤销" data-tooltip="撤销">
            <span class="mobile-corner-icon material-symbols-outlined" aria-hidden="true">undo</span>
          </button>
          <button type="button" id="mobileRedoBtn" class="mobile-corner-btn" aria-label="重做" data-tooltip="重做">
            <span class="mobile-corner-icon material-symbols-outlined" aria-hidden="true">redo</span>
          </button>
        </div>
      </div>
    </div>
    <button type="button" id="uiRestoreBtn" class="ui-restore-badge" aria-label="显示界面">
      <span class="ui-restore-icon material-symbols-outlined" aria-hidden="true">fullscreen_exit</span><span>显示界面</span>
    </button>
    <BrushLibrary :bridge="bridge" />
    <PopupPalette :bridge="bridge" />
  </div>
</template>
