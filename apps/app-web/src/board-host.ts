/**
 * Still-image board host using inkmesh workspace chrome (Material icons + docks).
 */

import type { BrushEngineId, BrushTool, PointerSample } from "@hcp/brush-api";
import {
  COLOR_PICKER_MODES,
  ColorPairState,
  ColorPicker,
  modeLabel,
  PopupPalette,
  RecentColors,
  type ColorPairSnapshot,
} from "./color";
import { createEngineById } from "./engine-registry";
import { iconHtml, TOOL_RAIL, toolIconHtml } from "./icons";

export type BoardHostOptions = {
  root: HTMLElement;
  engineId: BrushEngineId;
};

const KNOWN_TOOLS = new Set<BrushTool>(TOOL_RAIL.map((t) => t.tool));

/**
 * Mounts the still UI into root and returns a dispose function.
 */
export async function mountBoardHost(options: BoardHostOptions): Promise<() => void> {
  const { root, engineId } = options;
  root.innerHTML = layoutHtml(engineId);

  const canvasEl = root.querySelector<HTMLCanvasElement>("#drawCanvas");
  const stageEl = root.querySelector<HTMLElement>("#canvasStage");
  if (!canvasEl || !stageEl) throw new Error("board host markup missing canvas/stage");
  const canvas = canvasEl;
  const stage = stageEl;

  const engine = await createEngineById(engineId, {
    canvas,
    width: 1920,
    height: 1080,
    background: "#ffffff",
  });

  const filledInput = root.querySelector<HTMLInputElement>("#filledInput");
  const sizeInput = root.querySelector<HTMLInputElement>("#brushSize");
  const sizeNumber = root.querySelector<HTMLInputElement>("#brushSizeNumber");
  const engineSelect = root.querySelector<HTMLSelectElement>("#engineSelect");
  const layerList = root.querySelector<HTMLElement>("[data-layer-list]");
  const statusEl = root.querySelector<HTMLElement>("#statusText");
  const colorPickerMount = root.querySelector<HTMLElement>("#colorPickerMount");
  const colorModeSelect = root.querySelector<HTMLSelectElement>("#colorModeSelect");
  const recentPaletteEl = root.querySelector<HTMLElement>("#recentPalette");
  const fgSwatch = root.querySelector<HTMLButtonElement>("#fgSwatch");
  const bgSwatch = root.querySelector<HTMLButtonElement>("#bgSwatch");
  const swapColorsBtn = root.querySelector<HTMLButtonElement>("#swapColorsBtn");

  if (!colorPickerMount) throw new Error("board host markup missing colorPickerMount");

  let drawing = false;

  const colorPair = new ColorPairState({
    foreground: engine.getParams().color,
    background: engine.getParams().color2,
    onChange: (snap) => applyColorPair(snap, false),
  });

  const recentColors = new RecentColors({
    onChange: () => {
      renderRecentPalette();
      if (popupPalette?.isOpen()) popupPalette.refresh();
    },
  });

  let popupPalette: PopupPalette | null = null;

  const colorPicker = new ColorPicker(colorPickerMount, {
    initialColor: colorPair.getActiveColor(),
    onChange: (color) => {
      colorPair.setActiveColor(color);
    },
    onCommit: (color) => {
      recentColors.push(color);
    },
    onModeChange: () => {
      if (colorModeSelect) colorModeSelect.value = colorPicker.getMode();
      if (popupPalette?.isOpen()) popupPalette.refresh();
    },
  });

  if (colorModeSelect) {
    colorModeSelect.innerHTML = COLOR_PICKER_MODES.map(
      (mode) =>
        `<option value="${mode}"${mode === colorPicker.getMode() ? " selected" : ""}>${modeLabel(mode)}</option>`,
    ).join("");
    colorModeSelect.addEventListener("change", () => {
      const mode = colorModeSelect.value;
      if (COLOR_PICKER_MODES.includes(mode as (typeof COLOR_PICKER_MODES)[number])) {
        colorPicker.setMode(mode as (typeof COLOR_PICKER_MODES)[number]);
      }
    });
  }

  /**
   * Pushes fg/bg into the brush engine and refreshes dock swatches.
   */
  function applyColorPair(snap: ColorPairSnapshot, syncPicker: boolean): void {
    engine.setParams({ color: snap.foreground, color2: snap.background });
    if (fgSwatch) {
      fgSwatch.style.background = snap.foreground;
      fgSwatch.classList.toggle("is-active", snap.activeSlot === "fg");
    }
    if (bgSwatch) {
      bgSwatch.style.background = snap.background;
      bgSwatch.classList.toggle("is-active", snap.activeSlot === "bg");
    }
    if (syncPicker) colorPicker.setColor(snap.activeColor);
  }

  /** Renders recent-color chips in the dock. */
  function renderRecentPalette(): void {
    if (!recentPaletteEl) return;
    const colors = recentColors.getDisplayColors();
    recentPaletteEl.innerHTML = colors
      .map(
        (hex) =>
          `<button type="button" class="recent-swatch" data-recent-color="${hex}" style="background:${hex}" title="${hex}" aria-label="${hex}"></button>`,
      )
      .join("");
  }

  /**
   * Selects a brush tool and refreshes the tool rail / popup.
   */
  function selectTool(tool: BrushTool): void {
    const meta = TOOL_RAIL.find((t) => t.tool === tool);
    engine.setParams({
      tool,
      filled: meta?.filled != null ? meta.filled : engine.getParams().filled,
    });
    syncToolbarFromEngine();
    if (popupPalette?.isOpen()) popupPalette.refresh();
  }

  popupPalette = new PopupPalette({
    colorPicker,
    colorPair,
    recentColors,
    stage,
    getTool: () => engine.getParams().tool,
    setTool: (tool) => selectTool(tool),
    isDrawing: () => drawing,
    onColorApplied: (snap) => applyColorPair(snap, true),
  });

  applyColorPair(colorPair.getSnapshot(), true);
  renderRecentPalette();

  /**
   * Pushes current engine params into toolbar controls.
   */
  function syncToolbarFromEngine(): void {
    const params = engine.getParams();
    if (params.color !== colorPair.foreground) colorPair.setColor("fg", params.color);
    if (params.color2 !== colorPair.background) colorPair.setColor("bg", params.color2);
    colorPicker.setColor(colorPair.getActiveColor());
    applyColorPair(colorPair.getSnapshot(), false);
    if (filledInput) filledInput.checked = params.filled;
    if (sizeInput) sizeInput.value = String(params.size);
    if (sizeNumber) sizeNumber.value = String(params.size);
    root.querySelectorAll<HTMLButtonElement>(".tool-rail-btn[data-tool]").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.tool === params.tool);
    });
    renderLayers();
    if (statusEl) {
      const caps = engine.capabilities();
      statusEl.textContent = `引擎 ${engine.id} · 工具 ${params.tool} · 压感 ${caps.pressure ? "开" : "关"}`;
    }
  }

  /**
   * Rebuilds the layer list UI using inkmesh layer-row classes.
   */
  function renderLayers(): void {
    if (!layerList) return;
    const layers = engine.listLayers();
    const active = engine.activeLayerId();
    layerList.innerHTML = layers
      .map((layer) => {
        const selected = layer.id === active ? "is-active" : "";
        const hidden = layer.visible ? "" : "is-hidden";
        const visIcon = layer.visible ? "visibility" : "visibility_off";
        return `<div class="layer-row ${selected} ${hidden}" data-layer-id="${layer.id}">
          <button type="button" class="layer-row-icon-btn layer-vis" data-layer-id="${layer.id}" data-tooltip="显隐" aria-label="显隐">
            ${iconHtml(visIcon, "layer-row-icon")}
          </button>
          <button type="button" class="layer-row-name layer-select" data-layer-id="${layer.id}">${escapeHtml(layer.name)}</button>
        </div>`;
      })
      .join("");
  }

  /** Fits canvas into the stage and keeps it updated on resize. */
  function fit(): void {
    engine.resizeToStage(stage);
  }

  /** Converts a pointer event into a normalized sample for the engine. */
  function sampleFromEvent(event: PointerEvent): PointerSample {
    const rect = canvas.getBoundingClientRect();
    const x = rect.width > 0 ? (event.clientX - rect.left) / rect.width : 0;
    const y = rect.height > 0 ? (event.clientY - rect.top) / rect.height : 0;
    const sample: PointerSample = {
      x,
      y,
      pointerType: event.pointerType,
      buttons: event.buttons,
      pointerId: event.pointerId,
    };
    if (event.pressure > 0) sample.pressure = event.pressure;
    if ("tiltX" in event) sample.tiltX = event.tiltX;
    if ("tiltY" in event) sample.tiltY = event.tiltY;
    return sample;
  }

  let activePointerId: number | null = null;

  /** Starts a stroke when the primary pointer presses the canvas. */
  function onPointerDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    if (popupPalette?.isOpen()) popupPalette.close();
    canvas.setPointerCapture(event.pointerId);
    activePointerId = event.pointerId;
    drawing = true;
    engine.beginStroke(sampleFromEvent(event));
    if (engine.getParams().tool === "eyedropper") syncToolbarFromEngine();
  }

  /** Continues the active stroke. */
  function onPointerMove(event: PointerEvent): void {
    if (activePointerId !== event.pointerId) return;
    engine.addSample(sampleFromEvent(event));
  }

  /** Ends the active stroke. */
  function onPointerUp(event: PointerEvent): void {
    if (activePointerId !== event.pointerId) return;
    engine.endStroke(sampleFromEvent(event));
    activePointerId = null;
    drawing = false;
    syncToolbarFromEngine();
  }

  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerUp);

  root.querySelectorAll<HTMLButtonElement>(".tool-rail-btn[data-tool]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const raw = btn.dataset.tool || "brush";
      const tool = (KNOWN_TOOLS.has(raw as BrushTool) ? raw : "brush") as BrushTool;
      selectTool(tool);
    });
  });

  fgSwatch?.addEventListener("click", () => {
    colorPair.setActive("fg");
    colorPicker.setColor(colorPair.foreground);
    applyColorPair(colorPair.getSnapshot(), false);
  });
  bgSwatch?.addEventListener("click", () => {
    colorPair.setActive("bg");
    colorPicker.setColor(colorPair.background);
    applyColorPair(colorPair.getSnapshot(), false);
  });
  swapColorsBtn?.addEventListener("click", () => {
    colorPair.swap();
    colorPicker.setColor(colorPair.getActiveColor());
    applyColorPair(colorPair.getSnapshot(), false);
    if (popupPalette?.isOpen()) popupPalette.refresh();
  });
  recentPaletteEl?.addEventListener("click", (event) => {
    const btn = (event.target as HTMLElement).closest<HTMLElement>("[data-recent-color]");
    const hex = btn?.dataset.recentColor;
    if (!hex) return;
    colorPair.setActiveColor(hex);
    colorPicker.setColor(hex);
    recentColors.push(hex);
    applyColorPair(colorPair.getSnapshot(), false);
  });

  filledInput?.addEventListener("change", () => {
    engine.setParams({ filled: Boolean(filledInput.checked) });
  });

  /** Applies brush size from either range or number field. */
  function applySize(raw: string): void {
    const size = Number(raw);
    if (!Number.isFinite(size)) return;
    engine.setParams({ size });
    if (sizeInput) sizeInput.value = String(size);
    if (sizeNumber) sizeNumber.value = String(size);
  }

  sizeInput?.addEventListener("input", () => applySize(sizeInput.value));
  sizeNumber?.addEventListener("change", () => applySize(sizeNumber.value));

  root.querySelector("#undoBtn")?.addEventListener("click", () => {
    engine.undo();
  });
  root.querySelector("#redoBtn")?.addEventListener("click", () => {
    engine.redo();
  });
  root.querySelector("[data-layer-add-main]")?.addEventListener("click", () => {
    engine.addLayer();
    renderLayers();
  });

  layerList?.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    const btn = target.closest<HTMLElement>("[data-layer-id]");
    if (!btn) return;
    const id = btn.dataset.layerId;
    if (!id) return;
    if (btn.classList.contains("layer-vis") || btn.closest(".layer-vis")) {
      const layer = engine.listLayers().find((l) => l.id === id);
      if (layer) engine.setLayerVisible(id, !layer.visible);
      renderLayers();
      return;
    }
    if (btn.classList.contains("layer-select") || btn.classList.contains("layer-row-name")) {
      engine.setActiveLayer(id);
      renderLayers();
    }
  });

  engineSelect?.addEventListener("change", () => {
    const next = engineSelect.value === "stub" ? "stub" : "ink";
    const url = new URL(window.location.href);
    url.searchParams.set("engine", next);
    window.location.href = url.toString();
  });

  const onKey = (event: KeyboardEvent) => {
    const mod = event.metaKey || event.ctrlKey;
    if (mod && event.key.toLowerCase() === "z" && !event.shiftKey) {
      event.preventDefault();
      engine.undo();
    } else if (
      mod &&
      (event.key.toLowerCase() === "y" || (event.key.toLowerCase() === "z" && event.shiftKey))
    ) {
      event.preventDefault();
      engine.redo();
    }
  };
  window.addEventListener("keydown", onKey);

  const onResize = () => fit();
  window.addEventListener("resize", onResize);

  syncToolbarFromEngine();
  fit();

  return () => {
    window.removeEventListener("keydown", onKey);
    window.removeEventListener("resize", onResize);
    canvas.removeEventListener("pointerdown", onPointerDown);
    canvas.removeEventListener("pointermove", onPointerMove);
    canvas.removeEventListener("pointerup", onPointerUp);
    canvas.removeEventListener("pointercancel", onPointerUp);
    popupPalette?.dispose();
    engine.destroy();
  };
}

/**
 * Builds inkmesh-style still workspace markup (topbar + docks + Material icons).
 */
function layoutHtml(engineId: BrushEngineId): string {
  const toolButtons = TOOL_RAIL.map((meta, index) => {
    const active = index === 0 ? " is-active" : "";
    return `<button type="button" class="tool-rail-btn${active}" data-tool="${meta.tool}" data-tooltip="${meta.label}" aria-label="${meta.label}">
      ${toolIconHtml(meta)}
    </button>`;
  }).join("");

  return `
  <div class="hcp-shell room-screen">
    <div class="collab-shell">
      <header class="collab-topbar">
        <div class="collab-topbar-left">
          <h1>Hello Creating! Painter</h1>
        </div>
        <div class="collab-topbar-right">
          <button type="button" id="undoBtn" class="ws-btn" data-tooltip="撤销" aria-label="撤销">
            ${iconHtml("undo", "ws-btn-icon")}<span>撤销</span>
          </button>
          <button type="button" id="redoBtn" class="ws-btn" data-tooltip="重做" aria-label="重做">
            ${iconHtml("redo", "ws-btn-icon")}<span>重做</span>
          </button>
          <label class="ws-btn" style="gap:6px;cursor:pointer">
            ${iconHtml("tune", "ws-btn-icon")}
            <span>引擎</span>
            <select id="engineSelect" class="engine-select" aria-label="笔刷引擎">
              <option value="ink" ${engineId === "ink" ? "selected" : ""}>ink</option>
              <option value="stub" ${engineId === "stub" ? "selected" : ""}>stub</option>
            </select>
          </label>
        </div>
      </header>
      <p id="statusText" class="status-text"></p>

      <div id="collabWorkspace" class="workspace drawing-board">
        <aside id="dockLeft" data-dock-slot="left">
          ${toolButtons}
        </aside>

        <div id="dockCenter" data-dock-slot="center">
          <div class="canvas-column">
            <div class="canvas-stage-wrap">
              <div id="canvasStage" class="canvas-stage">
                <div id="canvasStageSurface" class="canvas-stage-surface">
                  <canvas id="drawCanvas" width="1920" height="1080"></canvas>
                </div>
              </div>
            </div>
          </div>
        </div>

        <aside id="dockRight" data-dock-slot="right">
          <div id="dockRightTop" data-dock-slot="rightTop">
            <div class="ws-panel-head">调色 / 工具</div>
            <div class="ws-panel-body">
              <div class="color-pair-row" aria-label="前景 / 背景色">
                <button type="button" id="fgSwatch" class="dock-color-swatch is-active" title="前景色" aria-label="前景色"></button>
                <button type="button" id="swapColorsBtn" class="dock-color-swap" data-tooltip="交换前景/背景" aria-label="交换前景/背景">
                  ${iconHtml("swap_horiz", "dock-color-swap-icon")}
                </button>
                <button type="button" id="bgSwatch" class="dock-color-swatch" title="背景色" aria-label="背景色"></button>
              </div>
              <label class="brush-size-row color-mode-row">
                <span class="brush-size-label">模式</span>
                <select id="colorModeSelect" class="color-mode-select" aria-label="取色模式"></select>
              </label>
              <div id="colorPickerMount"></div>
              <div id="recentPalette" class="palette recent-palette" aria-label="最近颜色"></div>
              <label class="brush-size-row filled-row">
                <input id="filledInput" type="checkbox" checked />
                <span>矩形 / 圆形填充</span>
              </label>
              <div class="tool-opts">
                <div class="brush-size-block">
                  <label class="brush-size-row">
                    <span class="brush-size-label">粗细</span>
                    <input id="brushSize" type="range" min="1" max="128" step="0.01" value="8" />
                    <span class="brush-size-value">
                      <input id="brushSizeNumber" class="brush-size-number" type="number" min="1" max="128" step="0.01" value="8" inputmode="decimal" aria-label="笔刷粗细（px）" />
                      <span class="brush-size-unit" aria-hidden="true">px</span>
                    </span>
                  </label>
                </div>
              </div>
            </div>
          </div>
          <div id="dockSplitter" role="separator" aria-orientation="horizontal" aria-hidden="true"></div>
          <div id="dockRightBottom" data-dock-slot="rightBottom">
            <div class="dock-bottom-tabs">
              <button type="button" class="dock-bottom-tab is-active" data-bottom-tab="layers">图层</button>
            </div>
            <div id="layerPanelPane" class="dock-bottom-pane is-active" data-bottom-pane="layers">
              <div class="layer-list" data-layer-list></div>
              <div class="layer-footer-toolbar">
                <button type="button" class="layer-footer-btn" data-layer-add-main data-tooltip="新建图层" aria-label="新建图层">
                  ${iconHtml("add", "layer-footer-icon")}
                </button>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </div>
  </div>`;
}

/**
 * Escapes text for safe HTML insertion into the layer list.
 */
function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
