/**
 * Still-image board host using inkmesh workspace chrome (Material icons + docks).
 */

import type { BrushEngineId, DocumentSnapshot, DocumentView } from "@hcp/brush-api";
import type { GalleryLibrary } from "@hcp/gallery";
import { abcbruBlob, createAbcbruPackage, readAbcbruFile } from "@hcp/gallery";
import {
  COLOR_PICKER_MODES,
  ColorPairState,
  ColorPicker,
  createColorPairControl,
  createMobilePalette,
  modeLabel,
  PopupPalette,
  RecentColors,
  type ColorPairSnapshot,
  type ColorPickerMode,
  type MobilePaletteHandle,
} from "./color";
import { createEngineById } from "./engine-registry";
import { workspaceMarkup } from "./board/workspace-markup";
import { createAutosave, type AutosaveState } from "./canvas/autosave";
import { createCanvasPointer, type CanvasPointerHandle } from "./canvas/pointer-session";
import { createTouchGestures } from "./canvas/touch-gestures";
import { createCanvasViewport } from "./canvas/viewport";
import { createLayerDrawer, type LayerDrawerHandle } from "./layers/layer-drawer";
import {
  createLayerPanel,
  type LayerAction,
  type LayerPanelHandle,
  type LayerView,
} from "./layers/layer-panel";
import {
  BRUSH_PRESETS,
  entryOfGroup,
  findEntry,
  findGroupByEntry,
  getToolGroups,
  importBrushPresets,
  rememberEntry,
  resolveActiveEntryId,
  resolveGroupEntryId,
} from "./tools/tool-set";
import { toolIconHtml } from "./icons";
import { createBrushLibrary, type BrushLibraryHandle } from "./tools/brush-library";
import { createChromeLayout, type ChromeLayoutHandle } from "./chrome/chrome-layout";
import { createEdgeSliders, type EdgeSliderHandle } from "./chrome/edge-sliders";
import { createToolRail, type ToolRailHandle } from "./tools/tool-rail";
import { mountDockCollapse } from "./ui/dock-collapse";
import { bindThemeToggle } from "./ui/theme-toggle";
import { createBrushCursor } from "./ui/brush-cursor";
import { createBrushSizePreview } from "./ui/brush-size-preview";
import { watchChrome } from "./platform";
import { confirmAction } from "./ui/confirm";
import { notify } from "./ui/feedback";
import { startInlineEdit } from "./ui/inline-edit";
import { isStatusDebugEnabled } from "./util/debug";
import { saveBlobAs } from "./util/download";

/**
 * Single-letter tool shortcuts (lowercase key → rail entry). Photoshop/Krita
 * conventions where they exist, rail order elsewhere; unknown letters do nothing.
 */
const TOOL_KEYS: Record<string, string> = {
  b: "core.brush.round",
  e: "core.eraser.hard",
  g: "core.fill.bucket",
  i: "core.eyedropper",
  l: "core.line",
  r: "core.shape.rect",
  o: "core.shape.ellipse",
  v: "core.view.hand",
  z: "core.view.zoom",
};

export type BoardHostOptions = {
  root: HTMLElement;
  engineId: BrushEngineId;
  library: GalleryLibrary;
  documentId: string;
  folderId: string;
  title?: string;
  width?: number;
  height?: number;
  /** When true, load existing .abccan v0 composite into the engine. */
  openExisting?: boolean;  onCloseToGallery: () => void;
};

/**
 * Mounts the still UI into root and returns a dispose function.
 */
export async function mountBoardHost(options: BoardHostOptions): Promise<() => void> {
  const { root, engineId, library, documentId, onCloseToGallery } = options;
  const width = options.width || 1920;
  const height = options.height || 1080;
  let docTitle = options.title || "未命名";

  const statusDebug = isStatusDebugEnabled();
  root.innerHTML = workspaceMarkup(engineId, docTitle, statusDebug);
  bindThemeToggle(root);

  // Debug-only status toast; the markup is absent unless the opt-in is on.
  const statusEl = statusDebug ? root.querySelector<HTMLElement>("#statusText") : null;

  const canvasEl = root.querySelector<HTMLCanvasElement>("#drawCanvas");
  const stageEl = root.querySelector<HTMLElement>("#canvasStage");
  const surfaceEl = root.querySelector<HTMLElement>("#canvasStageSurface");
  if (!canvasEl || !stageEl || !surfaceEl) {
    throw new Error("board host markup missing canvas/stage/surface");
  }
  const canvas = canvasEl;
  const stage = stageEl;
  const surface = surfaceEl;

  const engine = await createEngineById(engineId, {
    canvas,
    width,
    height,
    background: "#ffffff",
  });

  const zoomBadge = root.querySelector<HTMLElement>("[data-zoom-badge]");
  /** Shows while strokes are being written into the active layer's mask. */
  const maskBadge = root.querySelector<HTMLElement>("[data-mask-badge]");
  const brushCursor = createBrushCursor(stage);

  // View math is in Rust. This shell only writes the CSS transform. The engine stays 1:1.
  const viewport = createCanvasViewport({
    stage,
    surface,
    canvas,
    onChange: (state) => {
      if (zoomBadge) {
        const percent = Math.round(state.scale * 100);
        const degrees = Math.round((state.rotation * 180) / Math.PI);
        zoomBadge.textContent = degrees === 0 ? `${percent}%` : `${percent}% · ${degrees}°`;
      }
      brushCursor.setScale(state.scale);
    },
  });

  /** Entry currently driving the engine; rail and popup read this. */
  let activeEntryId = resolveActiveEntryId();

  const toolRailMount = root.querySelector<HTMLElement>("#toolRailMount");
  if (!toolRailMount) throw new Error("board host markup missing toolRailMount");
  const workspace = root.querySelector<HTMLElement>("#collabWorkspace");
  if (!workspace) throw new Error("board host markup missing collabWorkspace");

  let brushLibrary: BrushLibraryHandle | null = null;
  let chromeBar: ChromeLayoutHandle | null = null;
  let edgeSliders: EdgeSliderHandle | null = null;
  const toolRail: ToolRailHandle = createToolRail({
    mount: toolRailMount,
    onSelect: (entryId) => applyEntry(entryId),
    onOpenLibrary: () => brushLibrary?.toggle(),
  });

  // Folding a dock changes the stage size; refreshBase keeps an absolute zoom.
  const unmountDocks = mountDockCollapse(workspace, () => {
    toolRail.close();
    requestAnimationFrame(() => {
      engine.resizeToStage(stage);
      viewport.refreshBase();
    });
  });

  const autosaveBadge = root.querySelector<HTMLElement>("[data-autosave-state]");

  /** Reflects autosave in the topbar dot instead of toasting on every write. */
  function setAutosaveState(state: AutosaveState, detail?: string): void {
    if (state === "error") {
      notify(`自动保存失败：${detail || "存储不可用"}`, "error");
    }
    if (!autosaveBadge) return;
    autosaveBadge.dataset.state = state;
    autosaveBadge.title =
      state === "saving" ? "正在自动保存…" : state === "saved" ? "已自动保存" : state === "error" ? "自动保存失败" : "";
  }

  /** View read from the package or a newer draft; applied after the first fit. */
  let savedView: DocumentView | null = null;

  /** Keeps a finite view from a package or draft. Later calls overwrite. */
  function rememberView(doc: { view?: DocumentView } | null | undefined): void {
    const view = doc?.view;
    if (!view || !Number.isFinite(view.scale)) return;
    savedView = {
      scale: view.scale,
      panX: Number.isFinite(view.panX) ? view.panX : 0,
      panY: Number.isFinite(view.panY) ? view.panY : 0,
      rotation: Number.isFinite(view.rotation) ? view.rotation : 0,
    };
  }

  if (options.openExisting) {
    const bundle = await library.loadDocumentBundle(documentId);
    let packageSavedAt = "";
    if (bundle?.kind === "v1") {
      docTitle = bundle.pack.manifest.title || docTitle;
      packageSavedAt = bundle.pack.manifest.savedAt;
      rememberView(bundle.pack.document);
      if (engine.importSnapshot) {
        await engine.importSnapshot(bundle.pack.document as DocumentSnapshot);
      } else if (bundle.pack.composite) {
        await engine.importComposite(bundle.pack.composite);
      }
      await library.touchRecent(documentId);
    } else if (bundle?.kind === "v0") {
      docTitle = bundle.pack.manifest.title || docTitle;
      packageSavedAt = bundle.pack.manifest.savedAt;
      await engine.importComposite(bundle.pack.composite);
      await library.touchRecent(documentId);
      // v0 only ever stored a flattened PNG; say so instead of pretending
      // the layer stack came back.
      notify("这是 v0 旧格式作品，只恢复了合成图（没有图层与笔画）", "info");
    }
    const titleEl = root.querySelector<HTMLElement>("[data-doc-title]");
    if (titleEl) titleEl.textContent = docTitle;

    // A draft newer than the package means the tab died before a manual save.
    // Only engines with snapshots can restore it; bitmap-only engines skip.
    const draft = engine.importSnapshot ? await library.readDraft(documentId) : null;
    if (draft && draft.manifest.savedAt > packageSavedAt) {
      const restore = await confirmAction({
        title: "发现未保存的修改",
        message: "上次离开时还有比已保存版本更新的自动保存内容。恢复它，还是丢弃？",
        confirmLabel: "恢复",
        cancelLabel: "丢弃",
      });
      if (restore) {
        docTitle = draft.manifest.title || docTitle;
        if (titleEl) titleEl.textContent = docTitle;
        rememberView(draft.document);
        await engine.importSnapshot?.(draft.document as DocumentSnapshot);
      } else {
        await library.clearDraft(documentId);
      }
    }
  }

  const autosave = createAutosave({
    library,
    docId: documentId,
    engine,
    getTitle: () => docTitle,
    getView: () => viewport.state(),
    // Only a live stroke defers the write; a selected pan/zoom tool does not.
    isDrawing: () => canvasPointer?.isDrawing() ?? false,
    onState: setAutosaveState,
  });

  /**
   * Appends a finished stroke or layer edit, then schedules the draft.
   * View changes have nothing to append and only refresh the draft.
   * The undo button tooltip is updated to the step that was just recorded.
   */
  function noteEdit(): void {
    const history = engine as typeof engine & {
      takeStrokeRecord?: () => object | null;
      takeLayerRecords?: () => object[];
    };
    const stroke = history.takeStrokeRecord?.() ?? null;
    const layers = history.takeLayerRecords?.() ?? [];
    void (async () => {
      if (stroke) {
        await library.appendHistory(documentId, "stroke", { ...stroke, presetId: activeEntryId }, true);
      }
      for (const record of layers) {
        await library.appendHistory(documentId, "layer", record, true);
      }
    })().catch((err) => {
      notify(`操作记录失败：${err instanceof Error ? err.message : String(err)}`, "error");
    });
    autosave.schedule();
    syncHistoryButtons();
  }

  const filledInput = root.querySelector<HTMLInputElement>("#filledInput");
  const sizeInput = root.querySelector<HTMLInputElement>("#brushSize");
  const sizeNumber = root.querySelector<HTMLInputElement>("#brushSizeNumber");
  const engineSelect = root.querySelector<HTMLSelectElement>("#engineSelect");
  const dockLayerMount = root.querySelector<HTMLElement>("#layerPanelPane");
  const mobileLayerMount = root.querySelector<HTMLElement>("#mobileLayerPanelMount");
  const mobileLayersDock = root.querySelector<HTMLElement>("#mobileLayers");
  const mobileLayersBtn = root.querySelector<HTMLButtonElement>("#mobileLayersBtn");
  const mobileLayersSheet = root.querySelector<HTMLElement>("#mobileLayersSheet");
  const colorPickerMount = root.querySelector<HTMLElement>("#colorPickerMount");
  const colorModeSelect = root.querySelector<HTMLSelectElement>("#colorModeSelect");
  const recentPaletteEl = root.querySelector<HTMLElement>("#recentPalette");
  const dockPairMount = root.querySelector<HTMLElement>('[data-color-pair="dock"]');

  // Mobile floater mirrors the dock palette so phones get a colour panel at all.
  const mobileDock = root.querySelector<HTMLElement>("#mobilePalette");
  const mobilePuck = root.querySelector<HTMLButtonElement>("#mobilePalettePuck");
  const mobileSheet = root.querySelector<HTMLElement>("#mobilePaletteSheet");
  const mobilePickerMount = root.querySelector<HTMLElement>("#mobileColorPickerMount");
  const mobileModeSelect = root.querySelector<HTMLSelectElement>("#mobileColorModeSelect");
  const mobileRecentEl = root.querySelector<HTMLElement>("#mobileRecentPalette");
  const mobileSlotLabel = root.querySelector<HTMLElement>("#mobilePaletteSlot");
  const mobilePairMount = root.querySelector<HTMLElement>('[data-color-pair="mobile"]');
  const mobileSizeInput = root.querySelector<HTMLInputElement>("#mobileBrushSize");
  const mobileSizeNumber = root.querySelector<HTMLInputElement>("#mobileBrushSizeNumber");
  const handsetSizeInput = root.querySelector<HTMLInputElement>("#handsetBrushSize");
  const mobileSizeBar = root.querySelector<HTMLElement>("#mobileSizeBar");
  const mobileToolBtn = root.querySelector<HTMLButtonElement>("#mobileToolBtn");
  const dockRight = root.querySelector<HTMLElement>("#dockRight");
  const topbarMore = root.querySelector<HTMLElement>(".topbar-more");
  const topbarMoreBtn = root.querySelector<HTMLButtonElement>("#topbarMoreBtn");
  const sizePreviewStrips = Array.from(root.querySelectorAll<HTMLElement>("[data-size-preview]"));

  // Dock and mobile sheet each own a copy of the size controls; keep them equal.
  const sizeSliders = [sizeInput, mobileSizeInput, handsetSizeInput].filter(
    (el): el is HTMLInputElement => Boolean(el),
  );
  const sizeNumbers = [sizeNumber, mobileSizeNumber].filter((el): el is HTMLInputElement => Boolean(el));

  // Layer panels: the desktop dock pane and the mobile drawer body are two
  // views of the same engine state, so both are mounted from one snapshot.
  const layerPanels: LayerPanelHandle[] = [];
  let layerDrawer: LayerDrawerHandle | null = null;

  /** Snapshot of engine layers (bottom → top) plus their preview images. */
  function layerViews(): LayerView[] {
    return engine.listLayers().map((layer) => ({
      id: layer.id,
      name: layer.name,
      visible: layer.visible,
      locked: layer.locked,
      opacity: layer.opacity,
      kind: layer.kind,
      parentId: layer.parentId,
      blend: layer.blend,
      maskEnabled: layer.maskEnabled,
      thumbnail: layer.kind === "group" ? null : engine.layerThumbnail?.(layer.id, 96) ?? null,
    }));
  }

  /** Whether new strokes currently go into the active layer's mask. */
  function isMaskEditing(): boolean {
    return Boolean(engine.isMaskEditing?.());
  }

  /** Re-renders every layer panel from the engine state. */
  function renderLayers(): void {
    const views = layerViews();
    const active = engine.activeLayerId();
    const state = { maskEditing: isMaskEditing() };
    for (const panel of layerPanels) panel.render(views, active, state);
    if (maskBadge) {
      const masking = views.find((view) => view.id === active);
      maskBadge.hidden = !(state.maskEditing && masking?.maskEnabled);
    }
    stage.dataset.maskEditing = state.maskEditing ? "true" : "false";
  }

  /** Closes the floating layer menus (they outlive the panel they came from). */
  function closeLayerDetails(): void {
    for (const panel of layerPanels) panel.closeDetail();
  }

  /** Runs a layer command against the active layer. */
  function runLayerAction(action: LayerAction): void {
    const active = engine.activeLayerId();
    switch (action) {
      case "add":
        engine.addLayer();
        break;      case "up":
        engine.moveLayer(active, 1);
        break;
      case "down":
        engine.moveLayer(active, -1);
        break;
      case "merge":
        engine.mergeLayerDown(active);
        break;
      case "clear":
        void confirmAction({
          title: "清空这层的内容？",
          message: "像素会被立刻擦除，图层本身会保留。可用撤销找回。",
          confirmLabel: "清空",
        }).then((ok) => {
          if (!ok) return;
          engine.clearLayer(active);
          noteEdit();
          renderLayers();
        });
        return;
      case "delete":
        void confirmAction({
          title: "删除这个图层？",
          message: "图层及其内容会一并删除。可用撤销找回。",
          confirmLabel: "删除",
          danger: true,
        }).then((ok) => {
          if (!ok) return;
          engine.deleteLayer(active);
          noteEdit();
          renderLayers();
        });
        return;
    }
    // add / move / merge all changed the stack.
    noteEdit();
    renderLayers();
  }

  /** Panel wiring shared by the dock pane and the mobile drawer. */
  function mountLayerPanel(mount: HTMLElement): void {
    layerPanels.push(
      createLayerPanel({
        mount,
        capabilities: () => {
          const caps = engine.capabilities();
          return { groups: caps.groups, blend: caps.blend, masks: caps.masks };
        },
        onSelect: (id, keepOpen) => {
          engine.setActiveLayer(id);
          renderLayers();
          // Preview taps keep a transient mobile drawer open for the second tap
          // that reveals the layer menu; row taps close it as before.
          if (!keepOpen) layerDrawer?.notifySelection();
        },
        onToggleVisible: (id) => {
          const layer = engine.listLayers().find((item) => item.id === id);
          if (!layer) return;
          engine.setLayerVisible(id, !layer.visible);
          noteEdit();
          renderLayers();
        },
        onToggleLock: (id) => {
          const layer = engine.listLayers().find((item) => item.id === id);
          if (!layer) return;
          engine.setLayerLocked(id, !layer.locked);
          noteEdit();
          renderLayers();
        },
        onRename: (id, name) => {
          engine.renameLayer(id, name);
          noteEdit();
          renderLayers();
        },
        onOpacityCommit: (id, percent) => {
          engine.setLayerOpacity(id, percent / 100);
          noteEdit();
          renderLayers();
        },
        onCreateGroup: () => {
          engine.createGroup?.();
          noteEdit();
          renderLayers();
        },
        onWrapInGroup: (id) => {
          // Wrap means: new group on top, the layer becomes its only child.
          const groupId = engine.createGroup?.();
          if (groupId) engine.setLayerParent?.(id, groupId);
          engine.setActiveLayer(id);
          noteEdit();
          renderLayers();
        },
        onUnparent: (id) => {
          const layer = engine.listLayers().find((item) => item.id === id);
          if (!layer) return;
          if (layer.kind === "group") {
            // Dissolving keeps the children, so it needs no confirmation.
            engine.deleteLayer(id);
          } else {
            engine.setLayerParent?.(id, "");
          }
          noteEdit();
          renderLayers();
        },
        onBlend: (id, mode) => {
          engine.setLayerBlend?.(id, mode);
          noteEdit();
          renderLayers();
        },
        onToggleMask: (id) => {
          const layer = engine.listLayers().find((item) => item.id === id);
          if (!layer) return;
          const enabled = !layer.maskEnabled;
          engine.setLayerMaskEnabled?.(id, enabled);
          // Removing a mask while painting it would leave a dangling mode.
          if (!enabled && engine.activeLayerId() === id && isMaskEditing()) {
            engine.setMaskEditing?.(false);
          }
          noteEdit();
          renderLayers();
        },
        onToggleMaskEditing: (id) => {
          engine.setActiveLayer(id);
          const next = !isMaskEditing();
          engine.setMaskEditing?.(next);
          if (next) ensureMaskCapableTool();
          noteEdit();
          renderLayers();
        },
        onAction: runLayerAction,
        // Drag-and-drop needs absolute placement; engines without `insertLayer`
        // simply get a strip that only accepts tap commands.
        onMove: engine.insertLayer
          ? (ids, parentId, index) => {
              const ok =
                ids.length > 1
                  ? engine.moveLayers?.(ids, parentId, index)
                  : engine.insertLayer?.(ids[0] || "", parentId, index);
              if (!ok) return;
              engine.setActiveLayer(ids[ids.length - 1] || ids[0] || "");
              noteEdit();
              renderLayers();
            }
          : undefined,
      }),
    );
  }

  /**
   * Mask paint is black-to-hide / eraser-to-reveal. Fill and gradient have no
   * mask semantics, so entering mask mode falls back to the brush.
   */
  function ensureMaskCapableTool(): void {
    const tool = engine.getParams().tool;
    if (tool !== "fill" && tool !== "gradient") return;
    applyEntry("core.brush.round");
  }

  if (dockLayerMount) mountLayerPanel(dockLayerMount);
  if (mobileLayerMount) mountLayerPanel(mobileLayerMount);

  if (mobileLayersDock && mobileLayersBtn && mobileLayersSheet) {
    layerDrawer = createLayerDrawer({
      dock: mobileLayersDock,
      trigger: mobileLayersBtn,
      sheet: mobileLayersSheet,
      // Only one floating sheet at a time: opening layers folds the palette,
      // and a closing drawer takes its floating layer menu with it.
      onOpenChange: (isOpen) => {
        if (isOpen) {
          mobilePalette?.close();
          setToolMenu(false);
        } else closeLayerDetails();
      },
    });
  }

  if (!colorPickerMount) throw new Error("board host markup missing colorPickerMount");

  /** Stroke routing lives in the pointer session; assigned once the chrome exists. */
  let canvasPointer: CanvasPointerHandle | null = null;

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
  let mobilePalette: MobilePaletteHandle | null = null;

  /**
   * One swatch control per palette surface; both read the same pair state so
   * the dock and the mobile card cannot drift apart.
   */
  const pairControls = [dockPairMount, mobilePairMount]
    .filter((mount): mount is HTMLElement => Boolean(mount))
    .map((mount) =>
      createColorPairControl({
        mount,
        getSnapshot: () => colorPair.getSnapshot(),
        onSelectSlot: (slot) => selectColorSlot(slot),
        onSwap: () => {
          colorPair.swap();
          applyColorPair(colorPair.getSnapshot(), true);
          if (popupPalette?.isOpen()) popupPalette.refresh();
        },
      }),
    );

  // Diameter rings sit inside the size rows; `syncSizePreview` keeps them sized.
  const sizePreviews = sizePreviewStrips.map((strip) => createBrushSizePreview(strip));

  /** Both dock and mobile pickers follow the same colour pair state. */
  const pickers: ColorPicker[] = [];
  let syncingMode = false;

  /**
   * Applies a picker mode to every picker and both mode selects.
   * `syncingMode` keeps the mirrored onModeChange callbacks from bouncing.
   */
  function applyPickerMode(mode: ColorPickerMode): void {
    if (syncingMode) return;
    syncingMode = true;
    for (const picker of pickers) picker.setMode(mode);
    for (const select of [colorModeSelect, mobileModeSelect]) {
      if (select) select.value = mode;
    }
    syncingMode = false;
    if (popupPalette?.isOpen()) popupPalette.refresh();
  }

  const colorPicker = new ColorPicker(colorPickerMount, {
    initialColor: colorPair.getActiveColor(),
    onChange: (color) => {
      colorPair.setActiveColor(color);
    },
    onCommit: (color) => {
      recentColors.push(color);
    },
    onModeChange: (mode) => applyPickerMode(mode),
    onPickSwatch: (hex) => pickRecent(hex),
    onClearSwatches: () => recentColors.clear(),
  });
  pickers.push(colorPicker);

  const mobileColorPicker = mobilePickerMount
    ? new ColorPicker(mobilePickerMount, {
        initialColor: colorPair.getActiveColor(),
        compact: true,
        onChange: (color) => {
          colorPair.setActiveColor(color);
        },
        onCommit: (color) => {
          recentColors.push(color);
        },
        onModeChange: (mode) => applyPickerMode(mode),
        onPickSwatch: (hex) => pickRecent(hex),
        onClearSwatches: () => recentColors.clear(),
      })
    : null;
  if (mobileColorPicker) pickers.push(mobileColorPicker);

  /** Fills a mode <select> with the shared option list. */
  function fillModeOptions(select: HTMLSelectElement, current: ColorPickerMode): void {
    select.innerHTML = COLOR_PICKER_MODES.map(
      (mode) => `<option value="${mode}"${mode === current ? " selected" : ""}>${modeLabel(mode)}</option>`,
    ).join("");
    select.addEventListener("change", () => {
      const mode = select.value;
      if (COLOR_PICKER_MODES.includes(mode as ColorPickerMode)) {
        applyPickerMode(mode as ColorPickerMode);
      }
    });
  }

  if (colorModeSelect) fillModeOptions(colorModeSelect, colorPicker.getMode());
  if (mobileModeSelect) fillModeOptions(mobileModeSelect, colorPicker.getMode());

  if (mobileDock && mobilePuck && mobileSheet) {
    mobilePalette = createMobilePalette({
      dock: mobileDock,
      puck: mobilePuck,
      sheet: mobileSheet,
      // Mirror of the layer drawer rule: the two floaters never stack.
      onOpenChange: (isOpen) => {
        if (isOpen) {
          layerDrawer?.close();
          closeLayerDetails();
          setToolMenu(false);
        }
      },
    });
  }

  /**
   * Pushes fg/bg into the brush engine and refreshes dock swatches.
   */
  function applyColorPair(snap: ColorPairSnapshot, syncPicker: boolean): void {
    engine.setParams({ color: snap.foreground, color2: snap.background });
    for (const control of pairControls) control.sync();
    mobilePalette?.setColors(snap.foreground, snap.background);
    if (mobileSlotLabel) {
      mobileSlotLabel.textContent = snap.activeSlot === "fg" ? "前景色" : "背景色";
    }
    if (syncPicker) {
      for (const picker of pickers) picker.setColor(snap.activeColor);
    }
  }

  /** Renders recent-color chips in the dock and the mobile sheet. */
  function renderRecentPalette(): void {
    const colors = recentColors.getDisplayColors();
    const html = colors
      .map(
        (hex) =>
          `<button type="button" class="recent-swatch" data-recent-color="${hex}" style="background:${hex}" title="${hex}" aria-label="${hex}"></button>`,
      )
      .join("");
    for (const mount of [recentPaletteEl, mobileRecentEl]) {
      if (mount) mount.innerHTML = html;
    }
    for (const picker of pickers) picker.setSwatches(colors);
  }

  /**
   * Shows or hides the phone tool menu. The rail stays in the DOM and only
   * becomes a fixed layer while `data-tool-menu` is open.
   */
  function setToolMenu(open: boolean): void {
    if (open) document.documentElement.dataset.toolMenu = "open";
    else delete document.documentElement.dataset.toolMenu;
    mobileToolBtn?.setAttribute("aria-expanded", open ? "true" : "false");
    if (!open) toolRail.close();
    requestAnimationFrame(() => edgeSliders?.place());
  }

  /**
   * Right-dock section for the current tool. View and the eyedropper keep
   * only recent colours; shapes keep the fill toggle; everything else is a brush.
   */
  function dockContext(): "brush" | "shape" | "view" {
    const entry = findEntry(activeEntryId);
    if (!entry || entry.viewportTool || entry.tool === "eyedropper") return "view";
    if (entry.tool === "rect" || entry.tool === "ellipse") return "shape";
    return "brush";
  }

  /**
   * Applies a rail / flyout entry: engine params, persisted selection, UI sync.
   * `dynamics` is always written, so a plain tool never inherits a stale preset.
   * Selecting a tool also folds the phone tool menu.
   */
  function applyEntry(entryId: string): void {
    if (document.documentElement.dataset.layoutEdit === "1") return;
    const entry = findEntry(entryId);
    if (!entry) return;
    activeEntryId = entry.id;
    rememberEntry(entry.id);
    if (entry.viewportTool) {
      // Viewport entries steer the stage, not the brush engine; the painting
      // tool stays whatever it was so switching back needs no re-selection.
      stage.dataset.tool = entry.viewportTool;
      brushCursor.setVisible(false);
    } else if (entry.tool) {
      delete stage.dataset.tool;
      engine.setParams({
        tool: entry.tool,
        filled: entry.filled != null ? entry.filled : engine.getParams().filled,
        dynamics: entry.dynamics,
      });
      // Fill and gradient have no mask semantics; picking them leaves mask mode
      // instead of silently painting the layer while the badge says otherwise.
      if (isMaskEditing() && (entry.tool === "fill" || entry.tool === "gradient")) {
        engine.setMaskEditing?.(false);
      }
    }
    syncToolbarFromEngine();
    setToolMenu(false);
    if (popupPalette?.isOpen()) popupPalette.refresh();
  }

  popupPalette = new PopupPalette({
    colorPicker,
    colorPair,
    recentColors,
    stage,
    getEntries: () =>
      getToolGroups()
        // The popup palette is a colour/tool wheel; viewport tools are not
        // painting tools and only live in the rail.
        .filter((group) => group.id !== "view")
        .map((group) => entryOfGroup(group, resolveGroupEntryId(group.id))),
    getEntryId: () => activeEntryId,
    setEntryId: (entryId) => applyEntry(entryId),
    isDrawing: () => (canvasPointer?.isDrawing() ?? false) || Boolean(stage.dataset.tool),
    onColorApplied: (snap) => applyColorPair(snap, true),
  });

  applyColorPair(colorPair.getSnapshot(), true);
  renderRecentPalette();

  const chromeMount = root.querySelector<HTMLElement>("#chromeShelfMount");
  if (!chromeMount) throw new Error("board host markup missing chromeShelfMount");

  /** Opens the layer list already on screen: the phone sheet, or the right dock. */
  function openLayersSurface(): void {
    if (document.documentElement.dataset.chrome === "float") layerDrawer?.open(true);
    else revealRightDock("#dockRightBottom");
  }

  /** Scrolls a right-dock section into view, opening the dock when it is folded. */
  function revealRightDock(selector: string): void {
    const dock = root.querySelector<HTMLElement>("#collabWorkspace");
    if (!dock) return;
    if (dock.dataset.dockRight === "collapsed") {
      dock.querySelector<HTMLButtonElement>('[data-dock-collapse="right"]')?.click();
    }
    window.requestAnimationFrame(() => {
      root.querySelector(selector)?.scrollIntoView({ block: "nearest" });
    });
  }

  brushLibrary = createBrushLibrary({
    onSelect: (entryId) => applyEntry(entryId),
    getSize: () => engine.getParams().size,
    getActiveEntryId: () => activeEntryId,
    onImport: () => root.querySelector<HTMLButtonElement>("#brushImportBtn")?.click(),
    onExport: (entryIds) => exportBrushPackage(entryIds),
  });
  chromeBar = createChromeLayout({
    mount: chromeMount,
    getActiveEntryId: () => activeEntryId,
    onSelectTool: (entryId) => applyEntry(entryId),
    onOpenFlyout: (groupId, anchor) => toolRail.open(groupId, anchor),
    onOpenLibrary: () => brushLibrary?.toggle(),
    onOpenColor: () => {
      if (document.documentElement.dataset.handset === "1") mobilePalette?.open();
      else revealRightDock("#colorPickerMount");
    },
    onOpenLayers: () => openLayersSurface(),
  });
  root.querySelector("#cornerLayersBtn")?.addEventListener("click", () => openLayersSurface());
  edgeSliders = createEdgeSliders({
    getSize: () => engine.getParams().size,
    setSize: (size) => applySize(String(size)),
    getOpacity: () => engine.getParams().dynamics?.opacity ?? 1,
    setOpacity: (opacity) => {
      const dynamics = engine.getParams().dynamics ?? {};
      engine.setParams({ dynamics: { ...dynamics, opacity } });
    },
  });

  // Restore the remembered brush preset so the rail icon matches the engine.
  applyEntry(activeEntryId);

  /** Writes the debug status toast; a no-op outside debug builds. */
  function setStatus(text: string): void {
    if (statusEl) statusEl.textContent = text;
  }

  /**
   * Pushes current engine params into toolbar controls.
   */
  function syncToolbarFromEngine(): void {
    const params = engine.getParams();
    if (params.color !== colorPair.foreground) colorPair.setColor("fg", params.color);
    if (params.color2 !== colorPair.background) colorPair.setColor("bg", params.color2);
    pickers.forEach((picker) => picker.setColor(colorPair.getActiveColor()));
    applyColorPair(colorPair.getSnapshot(), false);
    if (filledInput) filledInput.checked = params.filled;
    syncSizeInputs(params.size);
    syncSizePreview();
    toolRail.syncActive(activeEntryId);
    chromeBar?.syncActive(activeEntryId);
    edgeSliders?.place();
    const context = dockContext();
    if (dockRight) dockRight.dataset.context = context;
    mobileSizeBar?.toggleAttribute("hidden", context === "view");
    const entry = findEntry(activeEntryId);
    if (mobileToolBtn && entry) {
      mobileToolBtn.innerHTML = toolIconHtml(entry, "mobile-corner-icon");
    }
    syncHistoryButtons();
    renderLayers();
    if (statusEl) {
      const caps = engine.capabilities();
      const entry = findEntry(activeEntryId);
      const group = findGroupByEntry(activeEntryId);
      const toolLabel = [group?.label, entry?.label].filter(Boolean).join(" · ") || params.tool;
      setStatus(`引擎 ${engine.id} · ${toolLabel} · 压感 ${caps.pressure ? "开" : "关"}`);
    }
  }

  /** Fits canvas into the stage and keeps it updated on resize. */
  function fit(): void {
    engine.resizeToStage(stage);
    viewport.fit();
  }

  /** Marks the viewport dirty so the next draft keeps pan / zoom / rotation. */
  function noteView(): void {
    noteEdit();
  }

  /** Undo one step and say which edit came back. */
  function performUndo(): void {
    const label = engine.peekUndoLabel?.() ?? "";
    if (!engine.undo()) return;
    notify(label ? `撤销 ${label}` : "撤销");
    syncHistoryButtons();
    void library.stepHistory(documentId, -1);
    autosave.schedule();
    renderLayers();
  }

  /** Redo one step. The history file only moves `head`. */
  function performRedo(): void {
    if (!engine.redo()) return;
    syncHistoryButtons();
    void library.stepHistory(documentId, 1);
    autosave.schedule();
    renderLayers();
  }

  /**
   * Writes the next undo/redo name onto the toolbar buttons.
   * Empty stacks keep the plain words.
   */
  function syncHistoryButtons(): void {
    const undoLabel = engine.peekUndoLabel?.() ?? "";
    const undoText = undoLabel ? `撤销 ${undoLabel}` : "撤销";
    for (const id of ["#undoBtn", "#mobileUndoBtn"]) {
      const button = root.querySelector<HTMLButtonElement>(id);
      if (!button) continue;
      button.dataset.tooltip = undoText;
      button.setAttribute("aria-label", undoText);
    }
  }

  /**
   * Canvas-first mode: fades the chrome out and lets the canvas take the full
   * width. Desktop docks collapse through CSS grid columns, so the surface has
   * to be re-measured on the next frame or the artwork keeps the old fit.
   */
  function setUiHidden(hidden: boolean): void {
    if (uiHidden === hidden) return;
    uiHidden = hidden;
    const shell = root.querySelector<HTMLElement>(".hcp-shell");
    if (hidden) shell?.setAttribute("data-ui-hidden", "true");
    else shell?.removeAttribute("data-ui-hidden");
    if (hidden) {
      // Nothing may stay floating over the canvas in this mode.
      mobilePalette?.close();
      layerDrawer?.close();
      closeLayerDetails();
      popupPalette?.close();
      setToolMenu(false);
    }
    const toggle = root.querySelector<HTMLButtonElement>("#uiToggleBtn");
    if (toggle) {
      toggle.setAttribute("aria-pressed", hidden ? "true" : "false");
      toggle.setAttribute("aria-label", hidden ? "显示界面" : "隐藏界面");
      const label = toggle.querySelector<HTMLElement>("[data-ui-toggle-label]");
      if (label) label.textContent = hidden ? "退出全屏" : "全屏";
      const icon = toggle.querySelector<HTMLElement>(".ws-btn-icon");
      if (icon) icon.textContent = hidden ? "fullscreen_exit" : "fullscreen";
    }
    requestAnimationFrame(() => {
      engine.resizeToStage(stage);
      viewport.refreshBase();
    });
  }

  let spaceDown = false;
  /** Chrome hidden for canvas-first painting (also toggled by a four-finger tap). */
  let uiHidden = false;

  /** True when typing in a field, so view shortcuts must not steal the key. */
  function isTextTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    if (target.isContentEditable) return true;
    return target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT";
  }

  /**
   * Touch gestures run in the capture phase, ahead of the brush. Pinch math
   * lives in `canvas/touch-gestures.ts`; this only binds what a gesture means.
   */
  const gestures = createTouchGestures(stage, {
    /** Second finger landed: drop the in-flight stroke, dismiss transient UI. */
    onGestureStart(): void {
      canvasPointer?.cancel();
      brushCursor.setVisible(false);
      closeLayerDetails();
    },
    /** One pinch step: drag by the midpoint, zoom and rotate around it. */
    onPinch(change): void {
      viewport.panBy(change.dx, change.dy);
      viewport.zoomBy(change.scale, { clientX: change.clientX, clientY: change.clientY });
      if (change.rotation !== 0) {
        viewport.setRotation(viewport.state().rotation + change.rotation);
      }
    },
    /** Two-finger tap undoes, three redoes, four hides or restores the chrome. */
    onTap(fingers): void {
      if (fingers === 2) performUndo();
      else if (fingers === 3) performRedo();
      else setUiHidden(!uiHidden);
    },
    /** A short moving pinch discards its zoom and refits the canvas. */
    onQuickPinch(): void {
      fit();
      noteView();
    },
    /** A finished slow pinch should land in the next draft. */
    onGestureEnd(info): void {
      if (info.changed) noteView();
    },
  });

  canvasPointer = createCanvasPointer({
    canvas,
    stage,
    viewport,
    engine,
    spaceDown: () => spaceDown,
    isPinching: () => gestures.isPinching(),
    dismissTransientUi: () => {
      if (popupPalette?.isOpen()) popupPalette.close();
    },
    noteView,
    syncToolbar: syncToolbarFromEngine,
    commitEdit: () => noteEdit(),
    hideCursor: () => brushCursor.setVisible(false),
  });

  /** Wheel: ctrl/trackpad pinch zooms, shift or horizontal delta pans. */
  function onWheel(event: WheelEvent): void {
    if (popupPalette?.isOpen()) return;
    if (!stage.contains(event.target as Node)) return;
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1;
    const deltaX = event.deltaX * unit;
    const deltaY = event.deltaY * unit;
    if (event.shiftKey || Math.abs(deltaX) > Math.abs(deltaY)) {
      viewport.panBy(-(event.shiftKey && deltaX === 0 ? deltaY : deltaX), 0);
      noteView();
      return;
    }
    viewport.zoomBy(Math.exp(-deltaY * 0.0015), { clientX: event.clientX, clientY: event.clientY });
    noteView();
  }

  /** Keeps the ring on the pointer and hides it on touch or view tools. */
  function onCursorMove(event: PointerEvent): void {
    const paused = Boolean(stage.dataset.tool) || spaceDown || gestures.isPinching();
    if (paused || event.pointerType === "touch") {
      brushCursor.setVisible(false);
      return;
    }
    brushCursor.moveTo(event.clientX, event.clientY);
    brushCursor.setVisible(true);
  }

  /** Hides the ring as soon as the pointer leaves the canvas. */
  function onCursorLeave(): void {
    brushCursor.setVisible(false);
  }

  canvas.addEventListener("pointermove", onCursorMove);
  canvas.addEventListener("pointerleave", onCursorLeave);
  stage.addEventListener("wheel", onWheel, { passive: false });
  zoomBadge?.addEventListener("dblclick", () => {
    fit();
    noteView();
  });
  // The badge doubles as a way out of mask mode without reopening the menu.
  maskBadge?.addEventListener("click", () => {
    engine.setMaskEditing?.(false);
    noteEdit();
    renderLayers();
  });

  /**
   * Selects which colour slot the pickers edit and mirrors it into the pickers.
   * Shared by the dock swatches and the mobile sheet swatches.
   */
  function selectColorSlot(slot: "fg" | "bg"): void {
    colorPair.setActive(slot);
    applyColorPair(colorPair.getSnapshot(), true);
  }

  /** Applies a recent swatch to the active slot and both pickers. */
  function pickRecent(hex: string): void {
    colorPair.setActiveColor(hex);
    pickers.forEach((picker) => picker.setColor(hex));
    recentColors.push(hex);
    applyColorPair(colorPair.getSnapshot(), false);
  }

  /** Recent chips pick a colour for the active slot; mounts may be several. */
  function bindRecentPalette(mount: HTMLElement | null): void {
    mount?.addEventListener("click", (event) => {
      const btn = (event.target as HTMLElement).closest<HTMLElement>("[data-recent-color]");
      const hex = btn?.dataset.recentColor;
      if (!hex) return;
      pickRecent(hex);
    });
  }

  bindRecentPalette(recentPaletteEl);
  bindRecentPalette(mobileRecentEl);

  filledInput?.addEventListener("change", () => {
    engine.setParams({ filled: Boolean(filledInput.checked) });
  });

  /** Mirrors one brush size into every size control (dock + mobile sheet). */
  function syncSizeInputs(size: number): void {
    for (const el of sizeSliders) el.value = String(size);
    for (const el of sizeNumbers) el.value = String(size);
  }

  /** Repaints both diameter previews from the engine's size + tool. */
  function syncSizePreview(): void {
    const params = engine.getParams();
    for (const preview of sizePreviews) preview.update(params.size, params.tool);
    brushCursor.setTool(params.tool);
    brushCursor.setSize(params.size);
  }

  /** Applies brush size from either range or number field. */
  function applySize(raw: string): void {
    const size = Number(raw);
    if (!Number.isFinite(size)) return;
    engine.setParams({ size });
    syncSizeInputs(size);
    syncSizePreview();
  }

  for (const el of sizeSliders) {
    el.addEventListener("input", () => applySize(el.value));
  }
  for (const el of sizeNumbers) {
    el.addEventListener("change", () => applySize(el.value));
  }

  // —— `.abcbru` brush packages ————————————————————————————————
  const brushFileInput = root.querySelector<HTMLInputElement>("#brushFileInput");

  /**
   * Packs the chosen brushes and asks the system where to save them.
   * Cancelling the dialog leaves the selection in place.
   */
  async function exportBrushPackage(entryIds: string[]): Promise<void> {
    const presets = entryIds.flatMap((id) => {
      const known = BRUSH_PRESETS.find((preset) => preset.id === id);
      if (known) return [known];
      const entry = findEntry(id);
      if (!entry?.tool) return [];
      return [
        {
          id: entry.id,
          label: entry.label,
          tool: entry.tool,
          dynamics: entry.dynamics ?? {},
          icon: entry.icon,
        },
      ];
    });
    if (!presets.length) return;
    const pkg = createAbcbruPackage(presets, "HCP 笔刷");
    const stamp = new Date().toISOString().slice(0, 10);
    try {
      const saved = await saveBlobAs(abcbruBlob(pkg), `hcp-brushes-${stamp}.abcbru`);
      if (saved) notify(`已导出 ${presets.length} 个笔刷`, "success");
    } catch (err) {
      notify(`导出失败：${err instanceof Error ? err.message : String(err)}`, "error");
      throw err;
    }
  }

  /** Registers a picked package and repaints the rail so new faces show up. */
  async function importBrushFile(file: File): Promise<void> {
    const pkg = await readAbcbruFile(file);
    const added = importBrushPresets(pkg.presets);
    toolRail.refresh();
    toolRail.syncActive(activeEntryId);
    brushLibrary?.refresh();
    chromeBar?.syncActive(activeEntryId);
    notify(`已导入 ${pkg.presets.length} 个笔刷（新增 ${added.length}）`, "success");
  }

  root.querySelector("#brushExportBtn")?.addEventListener("click", () => brushLibrary?.startExport());
  root.querySelector("#brushImportBtn")?.addEventListener("click", () => brushFileInput?.click());
  brushFileInput?.addEventListener("change", () => {
    const file = brushFileInput.files?.[0];
    // Reset first so picking the same file twice still fires `change`.
    brushFileInput.value = "";
    if (!file) return;
    void importBrushFile(file).catch((err) => {
      notify(`导入失败：${err instanceof Error ? err.message : String(err)}`, "error");
    });
  });

  /**
   * Saves the current document under `doc/{id}/psd` and refreshes the thumbnail.
   * This does not rewrite the project on every stroke.
   */
  async function saveDocument(): Promise<void> {
    const composite = await engine.exportComposite();
    const snapshot = engine.exportSnapshot ? await engine.exportSnapshot() : null;
    if (snapshot) snapshot.view = viewport.state();
    const saved = snapshot
      ? await library.saveDocumentSnapshot({
          docId: documentId,
          title: docTitle,
          width,
          height,
          background: "#ffffff",
          engineHint: engine.id,
          document: snapshot,
          composite,
        })
      : await library.saveDocumentComposite({
          docId: documentId,
          title: docTitle,
          width,
          height,
          background: "#ffffff",
          engineHint: engine.id,
          composite,
        });
    docTitle = saved.title;
    const titleEl = root.querySelector<HTMLElement>("[data-doc-title]");
    if (titleEl) titleEl.textContent = docTitle;
    if (statusEl) setStatus(`已保存 ${docTitle} · ${new Date(saved.updatedAt).toLocaleString("zh-CN")}`);
    // The package now holds everything the draft did.
    await autosave.discard();
  }

  root.querySelector("#uiToggleBtn")?.addEventListener("click", () => setUiHidden(!uiHidden));
  root.querySelector("#uiRestoreBtn")?.addEventListener("click", () => setUiHidden(false));
  root.querySelector("#undoBtn")?.addEventListener("click", performUndo);
  root.querySelector("#redoBtn")?.addEventListener("click", performRedo);
  root.querySelector("#mobileUndoBtn")?.addEventListener("click", performUndo);
  root.querySelector("#mobileRedoBtn")?.addEventListener("click", performRedo);

  /** Toggles the phone tool menu. A second tap on the current group still opens its flyout. */
  mobileToolBtn?.addEventListener("click", () => {
    setToolMenu(document.documentElement.dataset.toolMenu !== "open");
  });

  /**
   * Layout edit locks painting and tool changes. The left dock stays interactive
   * so buttons can be reordered or moved into the shelf.
   */
  function setLayoutEdit(on: boolean): void {
    if (on) {
      document.documentElement.dataset.layoutEdit = "1";
      brushLibrary?.close();
      toolRail.close();
      if (document.documentElement.dataset.handset === "1") setToolMenu(true);
    } else {
      delete document.documentElement.dataset.layoutEdit;
    }
    root.querySelector<HTMLElement>("#layoutEditBar")?.toggleAttribute("hidden", !on);
    chromeBar?.setEditing(on);
    topbarMore?.classList.remove("is-open");
    topbarMoreBtn?.setAttribute("aria-expanded", "false");
  }

  root.querySelector("#layoutEditBtn")?.addEventListener("click", () => setLayoutEdit(true));
  root.querySelector("#layoutEditDone")?.addEventListener("click", () => setLayoutEdit(false));

  /** Opens the float topbar menu that holds theme, fullscreen, and layout edit. */
  topbarMoreBtn?.addEventListener("click", (event) => {
    event.stopPropagation();
    const open = topbarMore?.classList.toggle("is-open") ?? false;
    topbarMoreBtn.setAttribute("aria-expanded", open ? "true" : "false");
  });

  /**
   * Closes the topbar menu and the phone tool menu when the pointer lands
   * outside them. Flyout items sit on document.body, so they count as inside.
   */
  document.addEventListener("pointerdown", (event) => {
    const target = event.target;
    if (!(target instanceof Node)) return;
    if (topbarMore?.classList.contains("is-open") && !topbarMore.contains(target)) {
      topbarMore.classList.remove("is-open");
      topbarMoreBtn?.setAttribute("aria-expanded", "false");
    }
    if (document.documentElement.dataset.toolMenu !== "open") return;
    if (document.documentElement.dataset.layoutEdit === "1") return;
    if (target instanceof Element && target.closest(".tool-rail-flyout, .brush-library, .chrome-popover")) return;
    const dockLeft = document.getElementById("dockLeft");
    if (dockLeft?.contains(target) || mobileToolBtn?.contains(target)) return;
    setToolMenu(false);
  });
  root.querySelector("#saveBtn")?.addEventListener("click", () => {
    void saveDocument().catch((err) => {
      notify(`保存失败：${err instanceof Error ? err.message : String(err)}`, "error");
    });
  });
  root.querySelector("#backGalleryBtn")?.addEventListener("click", () => {
    void (async () => {
      try {
        await saveDocument();
      } catch {
        /* still return */
      }
      onCloseToGallery();
    })();
  });
  root.querySelector("[data-doc-title]")?.addEventListener("click", (event) => {
    const titleEl = event.currentTarget as HTMLElement;
    startInlineEdit(titleEl, {
      value: docTitle,
      onCommit: (next) => {
        docTitle = next;
        titleEl.textContent = docTitle;
        noteEdit();
      },
    });
  });

  engineSelect?.addEventListener("change", () => {
    const next = engineSelect.value === "ink" || engineSelect.value === "stub" ? engineSelect.value : "core";
    const url = new URL(window.location.href);
    url.searchParams.set("engine", next);
    url.searchParams.set("doc", documentId);
    window.location.href = url.toString();
  });

  /** View shortcuts and space-to-pan; ignored while typing in a field. */
  const onKey = (event: KeyboardEvent) => {
    if (document.documentElement.dataset.layoutEdit === "1") {
      if (event.key === "Escape") setLayoutEdit(false);
      event.preventDefault();
      return;
    }
    const mod = event.metaKey || event.ctrlKey;
    if (mod && event.key.toLowerCase() === "z" && !event.shiftKey) {
      event.preventDefault();
      performUndo();
      return;
    }
    if (mod && (event.key.toLowerCase() === "y" || (event.key.toLowerCase() === "z" && event.shiftKey))) {
      event.preventDefault();
      performRedo();
      return;
    }
    if (isTextTarget(event.target)) return;

    // Layer commands. These mirror the strip's buttons so muscle memory from
    // other still apps works: new, merge down, delete (still needs a confirm).
    if (mod && event.shiftKey && event.key.toLowerCase() === "n") {
      event.preventDefault();
      runLayerAction("add");
      return;
    }
    if (mod && event.shiftKey && event.key.toLowerCase() === "e") {
      event.preventDefault();
      // Say why when nothing merged: a group directly below blocks the merge,
      // and silently doing nothing reads like a broken shortcut.
      if (!engine.mergeLayerDown(engine.activeLayerId())) {
        notify("下方没有可合并的图层（组不能作为合并目标）", "info");
      } else {
        noteEdit();
        renderLayers();
      }
      return;
    }
    if (mod && event.shiftKey && (event.key === "Backspace" || event.key === "Delete")) {
      event.preventDefault();
      runLayerAction("delete");
      return;
    }

    if (event.code === "Space") {
      if (!spaceDown) {
        spaceDown = true;
        stage.classList.add("is-pan-ready");
        brushCursor.setVisible(false);
      }
      event.preventDefault();
      return;
    }
    if (mod) return;

    // Brush size: bracket keys step by ratio so the same key feels right at 2px
    // and at 100px, clamped to the range the size inputs expose.
    if (event.key === "[" || event.key === "]") {
      event.preventDefault();
      const current = engine.getParams().size;
      const next = event.key === "[" ? current / 1.18 : current * 1.18;
      applySize(String(Math.min(128, Math.max(1, Math.round(next * 100) / 100))));
      return;
    }

    // Single-letter tool switches, the convention in every painting app.
    const toolEntry = TOOL_KEYS[event.key.toLowerCase()];
    if (toolEntry) {
      event.preventDefault();
      applyEntry(toolEntry);
      return;
    }

    if (event.key === "0") {
      event.preventDefault();
      fit();
      noteView();
    } else if (event.key === "1") {
      event.preventDefault();
      viewport.setScale(1);
      noteView();
    } else if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      viewport.zoomBy(1.25);
      noteView();
    } else if (event.key === "-" || event.key === "_") {
      event.preventDefault();
      viewport.zoomBy(1 / 1.25);
      noteView();
    }
  };
  /** Releasing space ends pan readiness; a blur does too (alt-tab while held). */
  const onKeyUp = (event: KeyboardEvent) => {
    if (event.code !== "Space" || !spaceDown) return;
    spaceDown = false;
    stage.classList.remove("is-pan-ready");
  };
  const onBlur = () => {
    if (!spaceDown) return;
    spaceDown = false;
    stage.classList.remove("is-pan-ready");
  };
  window.addEventListener("keydown", onKey);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", onBlur);

  // Window resizes refit the layout; the viewport keeps the absolute zoom so a
  // resize never silently zooms the artwork out from under the user.
  const onResize = () => {
    engine.resizeToStage(stage);
    viewport.refreshBase();
    edgeSliders?.place();
  };
  window.addEventListener("resize", onResize);
  // Crossing the narrow threshold changes the stage width without a second resize.
  const unwatchChrome = watchChrome(() => onResize());

  syncToolbarFromEngine();
  fit();
  if (savedView) viewport.restore(savedView);

  return () => {
    canvasPointer?.destroy();
    unmountDocks();
    window.removeEventListener("keydown", onKey);
    window.removeEventListener("keyup", onKeyUp);
    window.removeEventListener("blur", onBlur);
    window.removeEventListener("resize", onResize);
    unwatchChrome();
    canvas.removeEventListener("pointermove", onCursorMove);
    canvas.removeEventListener("pointerleave", onCursorLeave);
    stage.removeEventListener("wheel", onWheel);
    gestures.destroy();
    brushCursor.destroy();
    viewport.destroy();
    toolRail.destroy();
    brushLibrary?.close();
    chromeBar?.close();
    edgeSliders?.close();
    delete document.documentElement.dataset.layoutEdit;
    autosave.destroy();
    mobilePalette?.destroy();
    layerDrawer?.destroy();
    for (const panel of layerPanels) panel.destroy();
    for (const control of pairControls) control.destroy();
    for (const preview of sizePreviews) preview.destroy();
    popupPalette?.dispose();
    engine.destroy();
  };
}
