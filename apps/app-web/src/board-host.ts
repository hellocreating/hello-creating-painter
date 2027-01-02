// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Still-image board host using inkmesh workspace chrome (Material icons + docks).
 */

import { platformHost } from "./platform-host";
import type {
  BrushEngineId,
  DocumentSnapshot,
  DocumentView,
  LayerTagColor,
  SelectionMode,
} from "@hcp/brush-api";
import {
  abcbruBlobAsync,
  createAbcbruPackageAsync,
  getGalleryNativeBackend,
  isNativeGalleryShell,
  putHcpcanAudioAssetBytesAsync,
  putHcpcanDocumentBytesAsync,
  readAbcbruFileAsync,
  readHcpcanAudioAssetBytesAsync,
  removeHcpcanAudioAssetBytesAsync,
  type GalleryLibrary,
} from "@hcp/gallery";
import { draftKey, projectKey } from "../../../packages/gallery/src/store";
import {
  ColorPairState,
  RecentColors,
  saveMode,
  savePopupShape,
  type PopupPickerShape,
  type ColorPairSnapshot,
  type ColorPickerMode,
  type ColorSlot,
} from "./color";
import { createEngineById } from "./engine-registry";
import { PersistBridge } from "./engine/persist-bridge";
import { createAutosave, type AutosaveState } from "./canvas/autosave";
import { watch } from "vue";
import { feelSettings, watchEngineFeel, type EngineFeelConfig } from "./canvas/feel-settings";
import { rotationSnapSettings } from "./canvas/rotation-snap";
import { createCanvasPointer, type CanvasPointerHandle } from "./canvas/pointer-session";
import { createWetOverlay } from "./canvas/wet-overlay";
import {
  animationSnapshot,
  animationStoredAudioAsset,
  bindAnimationEngine,
  enableAnimation,
  onAnimationAudioAssetChange,
  onAnimationChange,
  onAnimationEdit,
  refreshAnimation,
  restoreReferenceAudioBytes,
  selectAnimationCell,
  stopAnimationPlayback,
  type AnimationEngine,
} from "./animation/animation-state";
import { audioAssetPath } from "./animation/audio-clock";
import { createQuickShapeEdit, type QuickShapeEditHandle } from "./canvas/quick-shape-edit";
import { createSelectionOverlay, type SelectionOverlayHandle } from "./canvas/selection-overlay";
import { createSafeAreaOverlay, type SafeAreaOverlayHandle } from "./canvas/safe-area-overlay";
import { createSymmetryOverlay, type SymmetryOverlayHandle } from "./canvas/symmetry-overlay";
import {
  engineSymmetry,
  onSymmetryChange,
  resetSymmetry,
} from "./canvas/symmetry-state";
import { createTouchGestures } from "./canvas/touch-gestures";
import { exportAnimationFile } from "./animation/export-animation";
import {
  applyToolbarLayout,
  loadToolbarLayout,
  saveToolbarLayout,
  type ToolbarPlacement,
  type TopToolbarDirection,
} from "./chrome/toolbar-layout";
import { readSoModifyAction, writeSoModifyAction, type SoModifyAction } from "./chrome/so-bars";
import { mountUiProximityHide } from "./chrome/ui-proximity-hide";
import {
  hasDoubleTapBinding,
  hasSwipeBinding,
  touchGestureBindings,
  type TouchGestureActionId,
  type TouchGestureId,
} from "./input/touch-gesture-map";
import {
  createTileViewport,
  type TileFetchResult,
  type TileViewportHandle,
} from "./canvas/tile-viewport";
import {
  CANVAS_SAMPLING_EVENT,
  loadCanvasSampling,
  type CanvasSampling,
} from "./canvas/display-quality";
import { createCanvasViewport } from "./canvas/viewport";
import type { LayerAction, LayerFilterPayload, LayerView } from "./layers/layer-types";
import {
  BRUSH_PRESETS,
  findEntry,
  findGroupByEntry,
  importBrushPresets,
  rememberEntry,
  resolveActiveEntryId,
} from "./tools/tool-set";
import { createEdgeSliders, type EdgeSliderHandle } from "./chrome/edge-sliders";
import { createPaintDodge } from "./chrome/paint-dodge";
import { setIcon } from "./icons";
import { shellScale } from "./shell-scale";
import { storeSelectionMode, type BoardBridge } from "./board/board-ui";
import { openExportFormatDialog, type StillExportFormat } from "./board/export-dialog";
import {
  browserFullscreenElement,
  enterBrowserFullscreen,
  exitBrowserFullscreen,
  onBrowserFullscreenChange,
} from "./ui/browser-fullscreen";
import { mountDockCollapse } from "./ui/dock-collapse";
import { setExpandOpen } from "./ui/expand-motion";
import {
  BOARD_POPOVER_OPEN_EVENT,
  notifyBoardPopoverOpen,
  type BoardPopoverId,
} from "./ui/popover-surface-tw";
import { createBrushCursor } from "./ui/brush-cursor";
import { createBrushSizePreview } from "./ui/brush-size-preview";
import { watchChrome } from "./platform";
import { confirmAction } from "./ui/confirm";
import { openDialog } from "./ui/dialog";
import { notify } from "./ui/feedback";
import { openProgressDialog, yieldForProgressPaint } from "./ui/progress-dialog";
import {
  countReplayableStrokes,
  openTimelapseExportDialog,
  openTimelapseProgressDialog,
  runTimelapseExport,
} from "./timelapse";
import { isStatusDebugEnabled } from "./util/debug";
import { saveBlobAs, type SaveFileKind } from "./util/download";
import { storeZip } from "./util/store-zip";

/** Parses #rgb or #rrggbb into plugin colour channels. */
function hexRgba(hex: string, opacity: number): [number, number, number, number] {
  const text = hex.trim().replace("#", "");
  const full = text.length === 3 ? text.split("").map((ch) => ch + ch).join("") : text;
  const alpha = Math.max(0, Math.min(255, Math.round(opacity * 255)));
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return [0, 0, 0, alpha];
  return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16), alpha];
}
import {
  chordFromKeyboardEvent,
  chordFromMouseEvent,
  chordFromWheelEvent,
  findShortcut,
} from "./input/shortcut-map";
import { bindPluginBoard, bindPluginGallery, bindPluginPaint, pluginCall, pluginToolSnapshot } from "./plugins/plugin-bridge";
import {
  bindPluginInput,
  cancelPluginPointer,
  offerStrokeSamples,
  pluginToolActive,
  sendPluginPointer,
  setSamplePlugins,
} from "./plugins/plugin-input";
import {
  activePluginTool,
  clearPluginTool,
  pluginActiveIds,
  pluginCommands,
  pluginNames,
  pluginSampleIds,
  pluginExporters,
  pluginShortcutFor,
  selectPluginTool,
} from "./plugins/plugin-state";
import { bindPluginCommandGate, bindPluginEventIds, pluginCommandAfter, pluginCommandBefore, pluginEventSoon, runPluginCommand } from "./plugins/plugin-bridge";

/** Tool shortcuts open one rail entry. Other tools stay unbound until the user sets a key. */
const TOOL_BY_SHORTCUT: Record<string, string> = {
  "tool.brush": "core.brush.round",
  "tool.eraser": "core.eraser.hard",
  "tool.fill": "core.fill.bucket",
  "tool.gradient": "core.fill.gradient",
  "tool.eyedropper": "core.eyedropper",
  "tool.line": "core.line",
  "tool.rect": "core.shape.rect",
  "tool.ellipse": "core.shape.ellipse",
  "tool.selectRect": "core.select.rect",
  "tool.selectLasso": "core.select.lasso",
  "tool.selectWand": "core.select.wand",
  "tool.hand": "core.view.hand",
  "tool.zoom": "core.view.zoom",
};

export type BoardHostOptions = {
  root: HTMLElement;
  /** Reactive bridge shared with the Vue workspace components. */
  bridge: BoardBridge;
  engineId: BrushEngineId;
  library: GalleryLibrary;
  documentId: string;
  folderId: string;
  title?: string;
  width?: number;
  height?: number;
  /** When true, load existing .abccan v0 composite into the engine. */
  openExisting?: boolean;
  /** New animation canvas. Existing documents restore animation from the saved blob. */
  animation?: boolean;
  onCloseToGallery: () => void;
  /** Registers the board's dirty-aware leave handler for native back navigation. */
  registerLeaveHandler?: (handler: (() => Promise<void>) | null) => void;
};

/**
 * Mounts the still UI into root and returns a dispose function.
 */
export async function mountBoardHost(options: BoardHostOptions): Promise<() => void> {
  const { root, bridge, engineId, library, documentId, onCloseToGallery } = options;
  const width = options.width || 1920;
  const height = options.height || 1080;
  let docTitle = options.title || "未命名";
  /**
   * True when the package on disk is behind the in-session edits (or a
   * restored draft). Cleared only by a successful manual save.
   */
  let packageDirty = false;
  /** Prevents double-tap on back / save while a blocking dialog is up. */
  let leaveOrSaveBusy = false;
  /** Last layer and selection already announced to plugins. */
  let pluginNotedLayer = "";
  let pluginNotedSelection = "";
  let pluginNotedTool = "";

  const statusDebug = isStatusDebugEnabled();
  const nativeCanvas = platformHost.hasNativeCanvas();
  if (nativeCanvas) {
    void platformHost.setNativeCanvasActive(true);
    if (!options.openExisting) {
      await platformHost.syncNativeCanvasDocument(width, height, [255, 255, 255]);
    }
  }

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
  const tileCanvas = root.querySelector<HTMLCanvasElement>("#tileViewportCanvas");

  // Overlap engine/worker boot with IDB read so opening an existing document
  // neither waits serially nor pulls a throwaway blank white frame first.
  const openStatePromise = options.openExisting
    ? library.loadOpenState(documentId)
    : Promise.resolve(null);
  const [engine, openState] = await Promise.all([
    createEngineById(engineId, {
      canvas,
      width,
      height,
      background: "#ffffff",
      paintingStack: true,
      animationStack: Boolean(options.animation) && !options.openExisting,
      deferInitialFrame: Boolean(options.openExisting),
    }),
    openStatePromise,
  ]);

  type TiledCoreEngine = typeof engine & {
    readonly nativeDirectPersist?: boolean;
    readonly background?: string;
    docEpoch?(): number | null;
    importStoredKey?(key: string): Promise<void>;
    attachTileViewport?(vp: TileViewportHandle | null): void;
    fetchTiles?(rects: number[]): Promise<TileFetchResult>;
    syncFullCanvas?(): Promise<void>;
    setFeel?(config: EngineFeelConfig): void;
    exportProjectBytes?(): Promise<{
      width: number;
      height: number;
      background: string;
      bytes: Uint8Array;
      head: number;
    }>;
    exportThumbBlob?(maxEdge?: number): Promise<Blob>;
    importHcpcanBytes?(zipBytes: Uint8Array): Promise<void>;
    previewLayerOpacity?(id: string, opacity: number): void;
    setLayerAlphaLock?(id: string, enabled: boolean): void;
    setLayerClipping?(id: string, enabled: boolean): void;
    setLayerReference?(id: string, enabled: boolean): void;
    setLayerExcludeFromExport?(id: string, enabled: boolean): void;
    setLayerTagColor?(id: string, tagColor: LayerTagColor): void;
    duplicateLayer?(id: string): boolean;
    fillLayer?(id: string, hexColor: string): boolean;
    flipLayer?(id: string, axis: "horizontal" | "vertical"): boolean;
    invertLayer?(id: string): boolean;
    selectLayerAlpha?(id: string): Promise<boolean>;
    stampVisibleLayers?(): boolean;
    deleteHiddenLayers?(): boolean;
    mergeSelectedLayers?(ids: string[]): boolean;
    paperAlpha?(): Promise<number>;
    beginLayerFilter?(id: string): Promise<boolean>;
    previewLayerFilter?(payload: LayerFilterPayload): void;
    commitLayerFilter?(label: string): void;
    cancelLayerFilter?(): void;
  };
  const tiledCore = engine as TiledCoreEngine;
  /** Shared off-main `.hcpcan` zipper used by both manual save and autosave. */
  let persistBridge: PersistBridge | null = null;
  let persistInitAttempted = false;
  function getPersistBridge(): PersistBridge | null {
    if (isNativeGalleryShell()) return null;
    if (!persistInitAttempted) {
      persistInitAttempted = true;
      persistBridge = PersistBridge.create();
    }
    return persistBridge;
  }
  function dropPersistBridge(): void {
    persistBridge?.destroy();
    persistBridge = null;
  }
  const unwatchFeel =
    typeof tiledCore.setFeel === "function"
      ? watchEngineFeel((cfg) => tiledCore.setFeel!(cfg))
      : null;
  let tileViewport: TileViewportHandle | null = null;
  if (
    tileCanvas &&
    typeof tiledCore.attachTileViewport === "function" &&
    typeof tiledCore.fetchTiles === "function" &&
    typeof tiledCore.syncFullCanvas === "function"
  ) {
    tileViewport = createTileViewport({
      stage,
      surface,
      sourceCanvas: canvas,
      tileCanvas,
      source: {
        fetchTiles: (rects) => tiledCore.fetchTiles!(rects),
        syncFullCanvas: () => tiledCore.syncFullCanvas!(),
      },
      sampling: loadCanvasSampling(),
    });
    tiledCore.attachTileViewport(tileViewport);
  }
  /** Applies the 外观 → 画布显示采样 choice to the open board. */
  const onCanvasSampling = (event: Event): void => {
    const mode = (event as CustomEvent<CanvasSampling>).detail;
    tileViewport?.setSampling(mode);
  };
  window.addEventListener(CANVAS_SAMPLING_EVENT, onCanvasSampling);

  /** True when canvas pixels changed and the layer strip thumbnail needs rebuilding. */
  let layerPixelsDirty = true;
  /** Short grace window right after foreground resume so non-critical work yields. */
  let resumeQuietUntil = 0;
  /** Coalesced window resize frame handle + last measured stage/chrome signature. */
  let resizeRaf = 0;
  let lastResizeKey = "";

  const zoomBadge = root.querySelector<HTMLElement>("[data-zoom-badge]");
  let lastZoomBadgeLabel = "";
  let zoomBadgeInitialized = false;
  let zoomBadgeHideTimer = 0;

  /** Briefly reveals the floating zoom/rotation badge on mobile while zooming or rotating. */
  function flashZoomBadge(): void {
    if (!zoomBadge) return;
    zoomBadge.classList.add("is-zoom-active");
    if (zoomBadgeHideTimer) window.clearTimeout(zoomBadgeHideTimer);
    zoomBadgeHideTimer = window.setTimeout(() => {
      zoomBadgeHideTimer = 0;
      zoomBadge.classList.remove("is-zoom-active");
    }, 1200);
  }
  /** Shows while strokes are being written into the active layer's mask. */
  const maskBadge = root.querySelector<HTMLElement>("[data-mask-badge]");
  const brushCursor = createBrushCursor(stage);
  /** Marching ants + invert/clear chrome. Declared before the viewport so onChange can reach it. */
  let selectionOverlay: SelectionOverlayHandle | null = null;
  /** View-only safe-area (90%/80%) and rule-of-thirds guides. */
  let safeAreaOverlay: SafeAreaOverlayHandle | null = null;
  /** Dashed axis and edit handles. Declared before the viewport so scale changes can redraw them. */
  let symmetryOverlay: SymmetryOverlayHandle | null = null;
  let stopSymmetryListen: (() => void) | null = null;
  /** Edit bar and handles for a shape that stayed open after pen-up. */
  let quickShapeEdit: QuickShapeEditHandle | null = null;

  // View math is in Rust. This shell only writes the CSS transform. The engine stays 1:1.
  const viewport = createCanvasViewport({
    stage,
    surface,
    canvas,
    onTransform: (state) => {
      tileViewport?.syncView(state);
      (engine as typeof engine & { setViewRotation?: (rotationRad: number) => void }).setViewRotation?.(
        state.rotation,
      );
      if (nativeCanvas) {
        const dpr = window.devicePixelRatio || 1;
        void platformHost.syncNativeCanvasViewport({
          scale: state.scale * dpr,
          panX: state.panX * dpr,
          panY: state.panY * dpr,
          rotationRad: state.rotation,
        });
      }
    },
    onChange: (state) => {
      if (zoomBadge) {
        const percent = Math.max(1, Math.round(state.scale * 100));
        let deg = Math.round(((state.rotation * 180) / Math.PI) % 360);
        if (deg > 180) deg -= 360;
        if (deg <= -180) deg += 360;
        if (Object.is(deg, -0)) deg = 0;
        const nextLabel = deg === 0 ? `${percent}%` : `${percent}% · ${deg}°`;
        zoomBadge.textContent = nextLabel;
        if (!zoomBadgeInitialized) {
          zoomBadgeInitialized = true;
          lastZoomBadgeLabel = nextLabel;
        } else if (nextLabel !== lastZoomBadgeLabel) {
          lastZoomBadgeLabel = nextLabel;
          flashZoomBadge();
        }
      }
      brushCursor.setScale(state.scale);
      selectionOverlay?.followView();
      quickShapeEdit?.followView();
      safeAreaOverlay?.sync();
      symmetryOverlay?.sync();
    },
  });

  /** Entry currently driving the engine; rail and popup read this. */
  let activeEntryId = resolveActiveEntryId();

  const workspace = root.querySelector<HTMLElement>("#collabWorkspace");
  if (!workspace) throw new Error("board host markup missing collabWorkspace");

  let edgeSliders: EdgeSliderHandle | null = null;
  /** Stroke routing; assigned once the chrome exists (callbacks above may read it). */
  let canvasPointer: CanvasPointerHandle | null = null;
  /** Chrome hidden for canvas-first painting (also toggled by a four-finger tap). */
  let uiHidden = false;
  /** True while this board is showing the browser fullscreen surface. */
  let browserFullscreen = false;
  /** Coalesced size UI; must be initialized before any applyEntry → syncToolbar. */
  let pendingSizeUi: number | null = null;
  let sizeUiRaf = 0;

  // Folding a dock changes the stage size; keep zoom and hold the paper on screen.
  const unmountDocks = mountDockCollapse(workspace, (before) => {
    bridge.apis.rail?.close();
    requestAnimationFrame(() => {
      lastResizeKey = "";
      engine.resizeToStage(stage);
      viewport.relayoutPreservingScreen(before.stage);
      tileViewport?.invalidateLayout();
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

  // Apply saved toolbar placement before any blocking recovery dialog renders.
  applyToolbarLayout(loadToolbarLayout());

  if (options.openExisting) {
    const titleEl = root.querySelector<HTMLElement>("[data-doc-title]");
    if (openState?.kind === "hcpcan") {
      docTitle = openState.title || docTitle;
      if (titleEl) titleEl.textContent = docTitle;
      const canImportStored = Boolean(
        openState.nativeDirect && typeof tiledCore.importStoredKey === "function",
      );
      const canImportBinary = typeof tiledCore.importHcpcanBytes === "function";
      const hasProject = openState.nativeDirect
        ? Boolean(openState.hasProject)
        : openState.projectZip.length > 0;
      const hasDraft = openState.nativeDirect
        ? Boolean(openState.hasDraft)
        : Boolean(openState.draftZip && openState.draftZip.length > 0);
      const hasNewerDraft = Boolean(
        hasDraft &&
          (canImportStored || canImportBinary || engine.importSnapshot) &&
          (!hasProject ||
            (openState.draftSavedAt && openState.draftSavedAt > openState.projectSavedAt)),
      );
      let restoredFromDraft = false;
      if (hasNewerDraft) {
        const restore = await confirmAction({
          title: "发现未保存的修改",
          message: "上次离开时还有比已保存版本更新的自动保存内容。恢复它，还是丢弃？",
          confirmLabel: "恢复",
          cancelLabel: "丢弃",
        });
        if (restore) {
          rememberView(openState.draftView ? { view: openState.draftView } : null);
          if (canImportStored) {
            await tiledCore.importStoredKey!(draftKey(documentId));
          } else if (canImportBinary && openState.draftZip) {
            await tiledCore.importHcpcanBytes!(openState.draftZip);
          } else {
            const draft = await library.readDraft(documentId);
            if (draft) await engine.importSnapshot?.(draft.document as DocumentSnapshot);
          }
          // Restored draft is newer than the package until the user saves.
          packageDirty = true;
          restoredFromDraft = true;
        } else {
          void library.clearDraft(documentId).catch(() => {
            /* best-effort draft cleanup */
          });
        }
      }
      if (!restoredFromDraft) {
        rememberView(openState.projectView ? { view: openState.projectView } : null);
        if (hasProject) {
          if (canImportStored) {
            await tiledCore.importStoredKey!(projectKey(documentId));
          } else if (canImportBinary && openState.projectZip.length > 0) {
            await tiledCore.importHcpcanBytes!(openState.projectZip);
          } else {
            const bundle = await library.loadDocumentBundle(documentId);
            if (bundle?.kind === "v1" && engine.importSnapshot) {
              await engine.importSnapshot(bundle.pack.document as DocumentSnapshot);
            } else if (bundle?.kind === "v1" && bundle.pack.composite) {
              await engine.importComposite(bundle.pack.composite);
            }
          }
        } else {
          // Brand-new doc with no saved project yet: present blank paper once.
          if (nativeCanvas) {
            await platformHost.syncNativeCanvasDocument(width, height, [255, 255, 255]);
          }
          await tiledCore.syncFullCanvas?.();
        }
      }
      await alignHistoryCursor(restoredFromDraft ? openState.draftHead : openState.projectHead, openState.maxOplogRev);
      // Updating recent order does not need to block the first painted frame.
      void library.touchRecent(documentId).catch(() => {
        /* best-effort recent list update */
      });
    } else if (openState?.kind === "v1") {
      docTitle = openState.pack.manifest.title || docTitle;
      if (titleEl) titleEl.textContent = docTitle;
      rememberView(openState.pack.document);
      if (engine.importSnapshot) {
        await engine.importSnapshot(openState.pack.document as DocumentSnapshot);
      } else if (openState.pack.composite) {
        if (nativeCanvas) {
          await platformHost.syncNativeCanvasDocument(width, height, [255, 255, 255]);
        }
        await engine.importComposite(openState.pack.composite);
      }
      void library.touchRecent(documentId).catch(() => {});
    } else if (openState?.kind === "v0") {
      docTitle = openState.pack.manifest.title || docTitle;
      if (titleEl) titleEl.textContent = docTitle;
      if (nativeCanvas) {
        await platformHost.syncNativeCanvasDocument(width, height, [255, 255, 255]);
      }
      await engine.importComposite(openState.pack.composite);
      void library.touchRecent(documentId).catch(() => {});
      // v0 only ever stored a flattened PNG; say so instead of pretending
      // the layer stack came back.
      notify("这是 v0 旧格式作品，只恢复了合成图（没有图层与笔画）", "info");
    } else {
      if (titleEl) titleEl.textContent = docTitle;
      // Document exists in index without stored bytes yet: show blank paper.
      if (nativeCanvas) {
        await platformHost.syncNativeCanvasDocument(width, height, [255, 255, 255]);
      }
      await tiledCore.syncFullCanvas?.();
    }
  }

  let pendingAudioSync: "none" | "set" | "clear" = "none";
  onAnimationAudioAssetChange((asset) => {
    pendingAudioSync = asset ? "set" : "clear";
    packageDirty = true;
  });

  /** Applies pending reference audio attachment/removal to a packed `.hcpcan` archive. */
  async function syncAudioIntoZip(zip: Uint8Array): Promise<Uint8Array> {
    if (pendingAudioSync === "set") {
      const stored = animationStoredAudioAsset();
      if (stored && stored.bytes.length > 0) {
        const updated = await putHcpcanAudioAssetBytesAsync(zip, stored.assetPath, stored.bytes);
        if (updated.length > 0) return updated;
      }
    } else if (pendingAudioSync === "clear") {
      const stripped = await removeHcpcanAudioAssetBytesAsync(zip);
      if (stripped.length > 0) return stripped;
    }
    return zip;
  }

  const animationEngine = engine as typeof engine & Partial<AnimationEngine>;
  if (typeof animationEngine.animationCommand === "function" && typeof animationEngine.frameThumbAt === "function") {
    await bindAnimationEngine(animationEngine as AnimationEngine);
    const openedAnimAudio = animationSnapshot()?.audio;
    if (openedAnimAudio && openState?.kind === "hcpcan") {
      if (openState.nativeDirect) {
        const sourceKey =
          openState.hasDraft && packageDirty ? draftKey(documentId) : projectKey(documentId);
        const readStoredAudio = getGalleryNativeBackend()?.readNativeStoredAudio;
        if (readStoredAudio && openState.hasAudio !== false) {
          void (async () => {
            const audioBytes = await readStoredAudio(sourceKey, audioAssetPath(openedAnimAudio));
            if (audioBytes.length > 0) {
              await restoreReferenceAudioBytes(openedAnimAudio, audioBytes);
            }
          })();
        }
      } else {
        const sourceZip =
          openState.draftZip && openState.draftZip.length > 0 && packageDirty
            ? openState.draftZip
            : openState.projectZip;
        if (sourceZip && sourceZip.length > 0) {
          void (async () => {
            const audioBytes = await readHcpcanAudioAssetBytesAsync(sourceZip, audioAssetPath(openedAnimAudio));
            if (audioBytes.length > 0) {
              await restoreReferenceAudioBytes(openedAnimAudio, audioBytes);
            }
          })();
        }
      }
    }
  }

  /**
   * Aligns the oplog head with the opened snapshot and keeps future revs above any discarded branch.
   */
  async function alignHistoryCursor(snapshotHead: number | null, maxOplogRev: number): Promise<void> {
    const history = engine as typeof engine & {
      historyState?: () => Promise<{ rev: number }>;
      bumpNextRev?: (minNext: number) => Promise<void>;
    };
    if (history.bumpNextRev) await history.bumpNextRev(maxOplogRev + 1);
    const rev = history.historyState ? (await history.historyState()).rev : (snapshotHead ?? 0);
    await library.setHistoryHead(documentId, rev);
  }

  const autosave = createAutosave({
    library,
    docId: documentId,
    engine,
    getTitle: () => docTitle,
    getView: () => viewport.state(),
    // Defer while painting or while S/O is mid-drag so exportSnapshot cannot
    // stall the main thread under the user's finger.
    isDrawing: () => (canvasPointer?.isDrawing() ?? false) || (edgeSliders?.isDragging() ?? false),
    onState: setAutosaveState,
    getPersistBridge,
    onPersistBridgeError: dropPersistBridge,
  });

  type PendingHistoryLine = {
    rev: number;
    parent: number;
    kind: "stroke" | "layer";
    payload: object;
    timelapse: boolean;
  };
  /** Strokes waiting for one zip write instead of a rewrite per pen-up. */
  const pendingHistory: PendingHistoryLine[] = [];
  let historyFlushTimer = 0;
  let historyHeadTimer = 0;
  let historyHeadPending = false;
  let historyHeadSync: Promise<void> = Promise.resolve();
  /** Last noteEdit still reading the document revision. */
  let historyNote: Promise<void> = Promise.resolve();

  /** Writes every queued history line in one zip pass and flushes any pending head move. */
  async function flushPendingHistory(): Promise<void> {
    if (historyFlushTimer) {
      window.clearTimeout(historyFlushTimer);
      historyFlushTimer = 0;
    }
    await historyNote;
    const lines = pendingHistory.splice(0);
    if (lines.length) {
      await library.appendHistoryCommitted(documentId, lines);
    }
    if (historyHeadPending) {
      await flushHistoryHeadNow();
    }
  }

  /**
   * Coalesces a short burst of pen-ups, then writes the log when the browser is idle.
   */
  function scheduleHistoryFlush(): void {
    if (historyFlushTimer) return;
    historyFlushTimer = window.setTimeout(() => {
      historyFlushTimer = 0;
      const requestIdle = (window as Window & {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      }).requestIdleCallback;
      const run = () => {
        void flushPendingHistory().catch((err) => {
          notify(`操作记录失败：${err instanceof Error ? err.message : String(err)}`, "error");
        });
      };
      if (requestIdle) requestIdle(run, { timeout: 1200 });
      else run();
    }, 400);
  }

  /**
   * Appends a finished stroke or layer edit, then schedules the draft.
   * History zip rewrite and selection overlay sync run on idle so pen-up
   * does not stall the next stroke on low-end phones.
   */
  function noteEdit(undo = false): void {
    packageDirty = true;
    layerPixelsDirty = true;
    historyNote = historyNote.then(() => recordCommittedEdit()).catch((err) => {
      notify(`操作记录失败：${err instanceof Error ? err.message : String(err)}`, "error");
    });
    autosave.schedule();
    syncHistoryButtons();
    // Events go to plugins after the edit. Delivery does not wait on the plugin.
    pluginEventSoon(pluginActiveIds.value, "document.changed", { id: documentId, undo });
    notePluginSite();
    // A stroke does not change the mask. Only the buttons need the new view.
    requestAnimationFrame(() => selectionOverlay?.followView());
  }

  /** Announces a layer or selection change only when that site actually changed. */
  function notePluginSite(): void {
    const layerId = engine.activeLayerId();
    if (layerId !== pluginNotedLayer) {
      pluginNotedLayer = layerId;
      pluginEventSoon(pluginActiveIds.value, "layer.activated", { id: layerId });
    }
    const selectionKey = JSON.stringify(engine.selectionBounds?.() ?? null);
    if (selectionKey !== pluginNotedSelection) {
      pluginNotedSelection = selectionKey;
      pluginEventSoon(pluginActiveIds.value, "selection.changed", { id: documentId });
    }
    notePluginTool();
  }

  /** Tells plugins when the selected canvas operation changes. */
  function notePluginTool(): void {
    const style = boardPluginStyle();
    const snap = pluginToolSnapshot(style);
    const key = [snap.id, snap.plugin, snap.pluginTool, style.name, style.erase ? "1" : "0"].join(":");
    if (key === pluginNotedTool) return;
    pluginNotedTool = key;
    pluginEventSoon(pluginActiveIds.value, "tool.changed", {
      id: snap.id,
      kind: snap.kind,
      plugin: snap.plugin,
      pluginTool: snap.pluginTool,
      preset: style.name,
      erase: style.erase,
      size: style.size,
    });
  }

  onAnimationEdit(() => {
    noteEdit();
  });
  let lastNativeViewport: {
    scale: number;
    panX: number;
    panY: number;
    rotationRad: number;
  } | null = null;

  /** Mirrors Android/iOS physical-pixel native GL viewport (`scale`, top-left `panX`/`panY`, `rotationRad`)
   *  onto the WebView CSS `surface` transform so marching ants, selection action bar, safe-area guides,
   *  symmetry axes, and shape-edit handles align 1:1 with the rotated/zoomed native canvas. */
  function syncViewportFromNative(vp: {
    scale: number;
    panX: number;
    panY: number;
    rotationRad: number;
  }): void {
    lastNativeViewport = vp;
    const dpr = window.devicePixelRatio || 1;
    const cssScale = vp.scale / dpr;
    const docW = Math.max(1, canvas.width);
    const docH = Math.max(1, canvas.height);
    const cos = Math.cos(vp.rotationRad);
    const sin = Math.sin(vp.rotationRad);
    const halfW = 0.5 * docW * cssScale;
    const halfH = 0.5 * docH * cssScale;
    const docCenterCssX = vp.panX / dpr + halfW * cos - halfH * sin;
    const docCenterCssY = vp.panY / dpr + halfW * sin + halfH * cos;
    const rect = stage.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const stageCenterCssX = rect.left + rect.width / 2;
      const stageCenterCssY = rect.top + rect.height / 2;
      const inv = 1 / shellScale();
      viewport.restore({
        scale: cssScale,
        panX: (docCenterCssX - stageCenterCssX) * inv,
        panY: (docCenterCssY - stageCenterCssY) * inv,
        rotation: vp.rotationRad,
      });
      return;
    }
    if (zoomBadge) {
      const percent = Math.max(1, Math.round(cssScale * 100));
      let deg = Math.round(((vp.rotationRad * 180) / Math.PI) % 360);
      if (deg > 180) deg -= 360;
      if (deg <= -180) deg += 360;
      if (Object.is(deg, -0)) deg = 0;
      zoomBadge.textContent = deg === 0 ? `${percent}%` : `${percent}% · ${deg}°`;
    }
    brushCursor.setScale(cssScale);
    selectionOverlay?.followView();
    quickShapeEdit?.followView();
    safeAreaOverlay?.sync();
    symmetryOverlay?.sync();
  }

  const stopNativeStrokeBegan = nativeCanvas
    ? platformHost.onNativeCanvasStrokeBegan(() => {
        // Native `Session::begin` already auto-committed any open editable shape synchronously in Rust;
        // hide the WebView shape handles immediately without sending a late async commit.
        quickShapeEdit?.dismiss();
      })
    : null;
  const stopNativeEdit = nativeCanvas
    ? platformHost.onNativeCanvasEdit(() => {
        noteEdit();
        void historyNote.then(() => syncHistoryButtons());
        void (engine as typeof engine & { syncFullCanvas?: () => Promise<void> })
          .syncFullCanvas?.()
          .then(() => selectionOverlay?.sync());
        const tool = engine.getParams().tool;
        if (tool === "line" || tool === "rect" || tool === "ellipse") {
          void Promise.resolve(engine.quickShapeSnapshot?.()).then((snap) => {
            if (snap) {
              quickShapeEdit?.showPending();
            }
          });
        }
      })
    : null;
  const stopNativeViewport = nativeCanvas
    ? platformHost.onNativeCanvasViewport((vp) => {
        syncViewportFromNative(vp);
      })
    : null;
  if (nativeCanvas) {
    platformHost.setNativeRotationSnap(rotationSnapSettings.enabled);
  }
  const unwatchRotationSnap = nativeCanvas
    ? watch(
        () => rotationSnapSettings.enabled,
        (enabled) => {
          platformHost.setNativeRotationSnap(enabled);
        },
      )
    : null;
  if (!options.openExisting && animationSnapshot()?.animation) autosave.schedule();

  /**
   * Queues one oplog line per edit that advanced the document revision.
   * Selection lines stay out of the timelapse, but they still occupy a revision.
   */
  async function recordCommittedEdit(): Promise<void> {
    const history = engine as typeof engine & {
      takeStrokeRecord?: () => object | null;
      takeLayerRecords?: () => object[];
      historyState?: () => Promise<{ rev: number; parent: number }>;
    };
    const stroke = history.takeStrokeRecord?.() ?? null;
    const layers = history.takeLayerRecords?.() ?? [];
    if (!stroke && layers.length === 0) return;
    const state = history.historyState ? await history.historyState() : { rev: 0, parent: 0 };
    if (stroke) {
      const recorded = stroke as { presetId?: string };
      const presetId = findEntry(activeEntryId)?.presetId || recorded.presetId;
      pendingHistory.push({
        rev: state.rev,
        parent: state.parent,
        kind: "stroke",
        payload: { ...stroke, ...(presetId ? { presetId } : {}) },
        timelapse: true,
      });
    }
    for (const record of layers) {
      const selection = Boolean((record as { selection?: boolean }).selection);
      pendingHistory.push({
        rev: state.rev,
        parent: state.parent,
        kind: "layer",
        payload: record,
        timelapse: !selection,
      });
    }
    scheduleHistoryFlush();
  }

  const filledInput = root.querySelector<HTMLInputElement>("#filledInput");
  const engineSelect = root.querySelector<HTMLSelectElement>("#engineSelect");
  const mobileSizeInput = root.querySelector<HTMLInputElement>("#mobileBrushSize");
  const mobileSizeNumber = root.querySelector<HTMLInputElement>("#mobileBrushSizeNumber");
  const handsetSizeInput = root.querySelector<HTMLInputElement>("#handsetBrushSize");
  const mobileSizeBar = root.querySelector<HTMLElement>("#mobileSizeBar");
  const mobileToolBtn = root.querySelector<HTMLButtonElement>("#mobileToolBtn");
  const dockRight = root.querySelector<HTMLElement>("#dockRight");
  const studioCluster = root.querySelector<HTMLElement>("#studioCluster");
  const studioMoreBtn = root.querySelector<HTMLButtonElement>("#studioMoreBtn");
  const studioMoreFold = root.querySelector<HTMLElement>("#studioMoreFold");

  /**
   * Opens or closes the popup under the three-bar button.
   * The popup holds save, export, timelapse, settings, fullscreen, and back.
   */
  function setStudioMoreOpen(open: boolean): void {
    studioMoreBtn?.setAttribute("aria-expanded", open ? "true" : "false");
    studioMoreBtn?.classList.toggle("is-layers-open", open);
    if (open) {
      notifyBoardPopoverOpen("more");
      studioCluster?.classList.add("is-more-open");
      if (!studioMoreFold) return;
      studioMoreFold.setAttribute("aria-hidden", "false");
      studioMoreFold.removeAttribute("inert");
      setExpandOpen(studioMoreFold, true, "sheet");
      return;
    }
    if (!studioMoreFold) {
      studioCluster?.classList.remove("is-more-open");
      return;
    }
    setExpandOpen(studioMoreFold, false, "sheet", {
      afterClosed: () => {
        // Re-opened during leave — keep the cluster unclipped.
        if (studioMoreFold.dataset.expand === "open") return;
        studioMoreFold.setAttribute("aria-hidden", "true");
        studioMoreFold.setAttribute("inert", "");
        studioCluster?.classList.remove("is-more-open");
      },
    });
  }
  /** Auto-closes the More menu when another top-right popover opens. */
  const onPeerPopoverOpen = (event: Event): void => {
    const source = (event as CustomEvent<BoardPopoverId>).detail;
    if (source !== "more" && studioMoreBtn?.getAttribute("aria-expanded") === "true") {
      setStudioMoreOpen(false);
    }
  };
  window.addEventListener(BOARD_POPOVER_OPEN_EVENT, onPeerPopoverOpen);
  const sizePreviewStrips = Array.from(root.querySelectorAll<HTMLElement>("[data-size-preview]"));

  // The dock size controls are Vue (bridge.ui.brushSize); the mobile sheet and
  // handset bar still own plain inputs that stay mirrored here.
  const sizeSliders = [mobileSizeInput, handsetSizeInput].filter(
    (el): el is HTMLInputElement => Boolean(el),
  );
  const sizeNumbers = [mobileSizeNumber].filter((el): el is HTMLInputElement => Boolean(el));

  // Layer strips: the desktop dock pane and the mobile drawer body are two
  // Vue views of the same bridge snapshot; intents come back through
  // `bridge.actions.layers`, assigned below. The drawer itself is Vue and
  // registers on bridge.apis.layerDrawer.

  /**
   * Snapshot of engine layers (bottom → top).
   * Pass `thumbs: false` after stroke undo/redo so we do not rebuild every
   * preview PNG on the hot path — strip chrome can refresh on the next idle.
   */
  function layerViews(thumbs = true): LayerView[] {
    const activeId = engine.activeLayerId();
    const previous = new Map(bridge.ui.layers.map((layer) => [layer.id, layer.thumbnail]));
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
      alphaLock: Boolean(layer.alphaLock),
      clipping: Boolean(layer.clipping),
      reference: Boolean(layer.reference),
      tagColor: (layer.tagColor ?? 0) as LayerTagColor,
      excludeFromExport: Boolean(layer.excludeFromExport),
      // Only the active layer is re-encoded. Other rows keep the last PNG so an
      // idle pass does not toDataURL the whole stack.
      thumbnail:
        layer.kind === "group"
          ? null
          : !thumbs
            ? previous.get(layer.id) ?? null
            : layer.id === activeId
              ? engine.layerThumbnail?.(layer.id, 96) ?? previous.get(layer.id) ?? null
              : previous.get(layer.id) ?? null,
    }));
  }

  /** Whether new strokes currently go into the active layer's mask. */
  function isMaskEditing(): boolean {
    return Boolean(engine.isMaskEditing?.());
  }

  /** Compact fingerprint so identical layer snapshots skip Vue writes. */
  function layersFingerprint(
    views: LayerView[],
    active: string,
    maskEditing: boolean,
    caps: { groups: boolean; blend: boolean; masks: boolean },
  ): string {
    return [
      active,
      maskEditing ? "1" : "0",
      caps.groups ? "g" : "",
      caps.blend ? "b" : "",
      caps.masks ? "m" : "",
      views
        .map(
          (layer) =>
            `${layer.id}:${layer.name}:${layer.visible ? 1 : 0}${layer.locked ? 1 : 0}${layer.alphaLock ? 1 : 0}${layer.clipping ? 1 : 0}${layer.reference ? 1 : 0}${layer.excludeFromExport ? 1 : 0}:${layer.tagColor}:${layer.opacity}:${layer.kind}:${layer.parentId}:${layer.blend}:${layer.maskEnabled ? 1 : 0}:${layer.thumbnail ? 1 : 0}`,
        )
        .join("|"),
    ].join(";");
  }

  let lastLayersFp = "";
  /** Structure fingerprint of the last thumbed strip push (skips repeat PNG work). */
  let lastThumbedStructureFp = "";
  /** Idle handle for deferred thumbnail rebuilds (0 = none). */
  let layerThumbIdle = 0;

  /** Cancels a pending idle/timeout thumb rebuild. */
  function cancelLayerThumbIdle(): void {
    if (!layerThumbIdle) return;
    const cancelIdle = (window as Window & {
      cancelIdleCallback?: (id: number) => void;
    }).cancelIdleCallback;
    if (cancelIdle) cancelIdle(layerThumbIdle);
    else window.clearTimeout(layerThumbIdle);
    layerThumbIdle = 0;
  }

  /** True when a layer strip is currently visible on screen. */
  function isLayerStripVisible(): boolean {
    if (document.documentElement.dataset.chrome === "float") {
      return Boolean(bridge.apis.layerDrawer?.isOpen());
    }
    return workspace?.dataset.dockRight !== "collapsed";
  }

  /**
   * Rebuilds layer preview PNGs only when pixels changed, the strip is visible,
   * and the user is neither mid-stroke nor in the foreground resume grace window.
   * Also fills previews for paint layers that have never been the active row.
   */
  function scheduleLayerThumbs(): void {
    if (layerThumbIdle || !layerPixelsDirty) return;
    if (!isLayerStripVisible()) return;
    const run = () => {
      layerThumbIdle = 0;
      if (!layerPixelsDirty || !isLayerStripVisible()) return;
      if (
        canvasPointer?.isDrawing() ||
        edgeSliders?.isDragging() ||
        performance.now() < resumeQuietUntil
      ) {
        layerThumbIdle = window.setTimeout(run, 260);
        return;
      }
      const preview = (engine as { previewLayer?: (id: string, max: number) => Promise<string | null> }).previewLayer;
      void (async () => {
        if (preview) {
          const activeId = engine.activeLayerId();
          const known = new Map(bridge.ui.layers.map((layer) => [layer.id, layer.thumbnail]));
          // Refresh the active row, and fill any paint row that has never had a preview.
          // A new work selects the empty layer, so the white base would otherwise stay blank.
          for (const layer of engine.listLayers()) {
            if (layer.kind === "group") continue;
            if (layer.id !== activeId && known.get(layer.id)) continue;
            const url = await preview.call(engine, layer.id, 96);
            if (url) known.set(layer.id, url);
          }
          bridge.ui.layers = bridge.ui.layers.map((layer) => ({
            ...layer,
            thumbnail: known.get(layer.id) ?? layer.thumbnail,
          }));
        }
        layerPixelsDirty = false;
        renderLayers({ thumbs: true });
      })();
    };
    const requestIdle = (window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    }).requestIdleCallback;
    layerThumbIdle = requestIdle
      ? requestIdle(run, { timeout: 900 })
      : window.setTimeout(run, 220);
  }

  /** Applies mask badge + stage flag from the current active layer view. */
  function syncMaskChrome(views: LayerView[], active: string, maskEditing: boolean): void {
    if (maskBadge) {
      const masking =
        views.find((view) => view.id === active) ??
        bridge.ui.layers.find((view) => view.id === active);
      maskBadge.hidden = !(maskEditing && masking?.maskEnabled);
    }
    stage.dataset.maskEditing = maskEditing ? "true" : "false";
  }

  /** Pushes the engine's layer state onto the bridge for both Vue strips. */
  function renderLayers(options?: { thumbs?: boolean }): void {
    const thumbs = options?.thumbs !== false;
    const active = engine.activeLayerId();
    const maskEditing = isMaskEditing();
    const caps = engine.capabilities();
    const layerCaps = { groups: caps.groups, blend: caps.blend, masks: caps.masks };
    // Always build the cheap structure snapshot first so fingerprint checks do
    // not pay for PNG encode before deciding whether thumbs are needed.
    const structureViews = layerViews(false);
    const structureFp = layersFingerprint(structureViews, active, maskEditing, layerCaps);

    if (!thumbs) {
      // Only clear the thumbed fingerprint when pixels/structure actually changed.
      if (layerPixelsDirty || structureFp !== lastLayersFp) {
        lastThumbedStructureFp = "";
      }
      if (structureFp !== lastLayersFp) {
        lastLayersFp = structureFp;
        bridge.ui.layers = structureViews;
        bridge.ui.activeLayerId = active;
        bridge.ui.maskEditing = maskEditing;
        bridge.ui.layerCaps = layerCaps;
      }
      syncMaskChrome(structureViews, active, maskEditing);
      if (layerPixelsDirty) scheduleLayerThumbs();
      return;
    }

    if (structureFp === lastThumbedStructureFp) {
      syncMaskChrome(bridge.ui.layers, active, maskEditing);
      return;
    }
    const views = layerViews(true);
    const fp = layersFingerprint(views, active, maskEditing, layerCaps);
    lastThumbedStructureFp = structureFp;
    lastLayersFp = fp;
    bridge.ui.layers = views;
    bridge.ui.activeLayerId = active;
    bridge.ui.maskEditing = maskEditing;
    bridge.ui.layerCaps = layerCaps;
    syncMaskChrome(views, active, maskEditing);
  }

  /** Closes the floating layer menus (they outlive the strip they came from). */
  function closeLayerDetails(): void {
    for (const strip of bridge.apis.layerStrips) strip.closeDetail();
  }

  /**
   * Runs `follow` after the paint worker has applied queued layer and stroke jobs.
   * Main-thread mode resolves on the next microtask, after synchronous records exist.
   */
  function afterEngine(follow: () => void): void {
    const idle = (engine as { whenIdle?: () => Promise<void> }).whenIdle?.();
    if (idle && typeof idle.then === "function") void idle.then(follow);
    else follow();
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
          afterEngine(() => {
            noteEdit();
            renderLayers();
          });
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
          afterEngine(() => {
            noteEdit();
            renderLayers();
          });
        });
        return;
    }
    // add / move / merge all changed the stack.
    afterEngine(() => {
      noteEdit();
      renderLayers();
    });
  }

  /** Layer intents shared by the dock strip and the mobile drawer strip. */
  bridge.actions.layers = {
    select: (id, keepOpen) => {
      engine.setActiveLayer(id);
      afterEngine(() => {
        renderLayers();
        // Preview taps keep a transient mobile drawer open for the second tap
        // that reveals the layer menu; row taps close it as before.
        if (!keepOpen) bridge.apis.layerDrawer?.notifySelection();
      });
    },
    toggleVisible: (id) => {
      const layer = engine.listLayers().find((item) => item.id === id);
      if (!layer) return;
      engine.setLayerVisible(id, !layer.visible);
      afterEngine(() => {
        noteEdit();
        renderLayers();
      });
    },
    toggleLock: (id) => {
      const layer = engine.listLayers().find((item) => item.id === id);
      if (!layer) return;
      engine.setLayerLocked(id, !layer.locked);
      afterEngine(() => {
        noteEdit();
        renderLayers();
      });
    },
    toggleAlphaLock: (id) => {
      const layer = engine.listLayers().find((item) => item.id === id);
      if (!layer || !tiledCore.setLayerAlphaLock) return;
      tiledCore.setLayerAlphaLock(id, !layer.alphaLock);
      afterEngine(() => {
        noteEdit();
        renderLayers();
      });
    },
    toggleClipping: (id) => {
      const layer = engine.listLayers().find((item) => item.id === id);
      if (!layer || !tiledCore.setLayerClipping) return;
      tiledCore.setLayerClipping(id, !layer.clipping);
      afterEngine(() => {
        noteEdit();
        renderLayers();
      });
    },
    toggleReference: (id) => {
      const layer = engine.listLayers().find((item) => item.id === id);
      if (!layer || !tiledCore.setLayerReference) return;
      tiledCore.setLayerReference(id, !layer.reference);
      afterEngine(() => {
        noteEdit();
        renderLayers();
      });
    },
    toggleExcludeFromExport: (id) => {
      const layer = engine.listLayers().find((item) => item.id === id);
      if (!layer || !tiledCore.setLayerExcludeFromExport) return;
      tiledCore.setLayerExcludeFromExport(id, !layer.excludeFromExport);
      afterEngine(() => {
        noteEdit();
        renderLayers();
      });
    },
    setTagColor: (id, tag) => {
      if (!tiledCore.setLayerTagColor) return;
      tiledCore.setLayerTagColor(id, tag);
      afterEngine(() => {
        noteEdit();
        renderLayers();
      });
    },
    rename: (id, name) => {
      engine.renameLayer(id, name);
      afterEngine(() => {
        noteEdit();
        renderLayers();
      });
    },
    opacityPreview: (id, percent) => {
      tiledCore.previewLayerOpacity?.(id, percent / 100);
    },
    opacityCommit: (id, percent) => {
      engine.setLayerOpacity(id, percent / 100);
      afterEngine(() => {
        noteEdit();
        renderLayers();
      });
    },
    duplicate: (id) => {
      if (!tiledCore.duplicateLayer) return;
      tiledCore.duplicateLayer(id);
      afterEngine(() => {
        layerPixelsDirty = true;
        noteEdit();
        renderLayers();
      });
    },
    fill: (id) => {
      if (!tiledCore.fillLayer) return;
      tiledCore.fillLayer(id, engine.getParams().color || "#000000");
      afterEngine(() => {
        layerPixelsDirty = true;
        noteEdit();
        renderLayers();
      });
    },
    flip: (id, axis) => {
      if (!tiledCore.flipLayer) return;
      tiledCore.flipLayer(id, axis);
      afterEngine(() => {
        layerPixelsDirty = true;
        noteEdit();
        renderLayers();
      });
    },
    invert: (id) => {
      if (!tiledCore.invertLayer) return;
      tiledCore.invertLayer(id);
      afterEngine(() => {
        layerPixelsDirty = true;
        noteEdit();
        renderLayers();
      });
    },
    selectAlpha: (id) => {
      if (!tiledCore.selectLayerAlpha) return;
      void tiledCore.selectLayerAlpha(id).then((ok) => {
        if (!ok) {
          notify("该图层没有不透明像素，无法创建选区", "info");
          return;
        }
        noteEdit();
        selectionOverlay?.sync();
    safeAreaOverlay?.sync();
        renderLayers({ thumbs: false });
      });
    },
    mergeSelected: (ids) => {
      if (!tiledCore.mergeSelectedLayers) return;
      tiledCore.mergeSelectedLayers(ids);
      afterEngine(() => {
        noteEdit();
        renderLayers();
      });
    },
    stampVisible: () => {
      if (!tiledCore.stampVisibleLayers) return;
      tiledCore.stampVisibleLayers();
      afterEngine(() => {
        layerPixelsDirty = true;
        noteEdit();
        renderLayers();
      });
    },
    deleteHidden: () => {
      if (!tiledCore.deleteHiddenLayers) return;
      tiledCore.deleteHiddenLayers();
      afterEngine(() => {
        noteEdit();
        renderLayers();
      });
    },
    filterBegin: (id) => tiledCore.beginLayerFilter?.(id) ?? Promise.resolve(false),
    filterPreview: (payload) => {
      tiledCore.previewLayerFilter?.(payload);
    },
    filterCommit: (label) => {
      if (!tiledCore.commitLayerFilter) return;
      tiledCore.commitLayerFilter(label);
      afterEngine(() => {
        layerPixelsDirty = true;
        noteEdit();
        renderLayers();
      });
    },
    filterCancel: () => {
      tiledCore.cancelLayerFilter?.();
    },
    createGroup: () => {
      engine.createGroup?.();
      afterEngine(() => {
        noteEdit();
        renderLayers();
      });
    },
    wrapInGroup: (id) => {
      // Wrap means: new group on top, the layer becomes its only child.
      const layered = engine as typeof engine & {
        applyLayer?: (body: { op: string; [key: string]: unknown }) => Promise<{ ok: boolean; active: string }>;
      };
      void (async () => {
        if (layered.applyLayer) {
          const created = await layered.applyLayer({ op: "group", name: "" });
          if (created.ok && created.active) engine.setLayerParent?.(id, created.active);
        } else {
          const groupId = engine.createGroup?.();
          if (groupId) engine.setLayerParent?.(id, groupId);
        }
        engine.setActiveLayer(id);
        afterEngine(() => {
          noteEdit();
          renderLayers();
        });
      })();
    },
    unparent: (id) => {
      const layer = engine.listLayers().find((item) => item.id === id);
      if (!layer) return;
      if (layer.kind === "group") {
        // Dissolving keeps the children, so it needs no confirmation.
        engine.deleteLayer(id);
      } else {
        engine.setLayerParent?.(id, "");
      }
      afterEngine(() => {
        noteEdit();
        renderLayers();
      });
    },
    blend: (id, mode) => {
      engine.setLayerBlend?.(id, mode);
      afterEngine(() => {
        noteEdit();
        renderLayers();
      });
    },
    toggleMask: (id) => {
      const layer = engine.listLayers().find((item) => item.id === id);
      if (!layer) return;
      const enabled = !layer.maskEnabled;
      engine.setLayerMaskEnabled?.(id, enabled);
      // Removing a mask while painting it would leave a dangling mode.
      if (!enabled && engine.activeLayerId() === id && isMaskEditing()) {
        engine.setMaskEditing?.(false);
      }
      afterEngine(() => {
        noteEdit();
        renderLayers();
      });
    },
    toggleMaskEditing: (id) => {
      engine.setActiveLayer(id);
      const next = !isMaskEditing();
      engine.setMaskEditing?.(next);
      if (next) ensureMaskCapableTool();
      afterEngine(() => {
        noteEdit();
        renderLayers();
      });
    },
    action: runLayerAction,
    // Drag-and-drop needs absolute placement; engines without `insertLayer`
    // simply get a strip that only accepts tap commands.
    move: engine.insertLayer
      ? (ids, parentId, index) => {
          const ok =
            ids.length > 1
              ? engine.moveLayers?.(ids, parentId, index)
              : engine.insertLayer?.(ids[0] || "", parentId, index);
          if (!ok) return;
          engine.setActiveLayer(ids[ids.length - 1] || ids[0] || "");
          afterEngine(() => {
            noteEdit();
            renderLayers();
          });
        }
      : undefined,
  };

  /**
   * Mask paint is black-to-hide / eraser-to-reveal. Fill and gradient have no
   * mask semantics, so entering mask mode falls back to the brush.
   */
  function ensureMaskCapableTool(): void {
    const tool = engine.getParams().tool;
    if (tool !== "fill" && tool !== "gradient") return;
    applyEntry("core.brush.round");
  }

  // Only one floating sheet at a time: opening the mobile layer drawer folds
  // the palette, and a closing drawer takes its floating layer menu with it.
  bridge.hooks.onLayerDrawerChange = (isOpen) => {
    if (isOpen) {
      bridge.apis.mobilePalette?.close();
      setToolMenu(false);
      if (layerPixelsDirty) scheduleLayerThumbs();
    } else closeLayerDetails();
  };

  // The popup palette (Vue) refuses to open mid-stroke or on a viewport tool.
  bridge.hooks.isDrawing = () => (canvasPointer?.isDrawing() ?? false) || Boolean(stage.dataset.tool);

  const colorPair = new ColorPairState({
    foreground: engine.getParams().color,
    background: engine.getParams().color2,
    onChange: (snap) => applyColorPair(snap),
  });

  const recentColors = new RecentColors({
    onChange: () => {
      bridge.ui.recentColors = recentColors.getDisplayColors();
    },
  });

  const stopNativeColorPicked = nativeCanvas
    ? platformHost.onNativeCanvasColorPicked((hex, commit) => {
        colorPair.setActiveColor(hex);
        if (commit) {
          recentColors.push(hex);
          colorPair.persistNow();
        }
      })
    : null;

  // Diameter rings sit inside the size rows; `syncSizePreview` keeps them sized.
  const sizePreviews = sizePreviewStrips.map((strip) => createBrushSizePreview(strip));

  /**
   * Applies a picker mode to every Vue surface (bridge-driven) and persists it.
   */
  function applyPickerMode(mode: ColorPickerMode): void {
    saveMode(mode);
    bridge.ui.pickerMode = mode;
  }

  /** Applies the radial-popup center shape and remembers it on this browser. */
  function applyPopupShape(shape: PopupPickerShape): void {
    savePopupShape(shape);
    bridge.ui.popupPickerShape = shape;
  }

  // Colour intents shared by the dock picker, the mobile sheet, the popup
  // palette, the fg/bg swatches, and every recent-color strip.
  bridge.actions.color = {
    selectSlot: (slot) => selectColorSlot(slot),
    swap: () => colorPair.swap(),
    pick: (hex) => colorPair.setActiveColor(hex),
    commit: (hex) => {
      recentColors.push(hex);
      colorPair.persistNow();
    },
    pickRecent: (hex) => pickRecent(hex),
    clearRecent: () => recentColors.clear(),
    setMode: (mode) => applyPickerMode(mode),
    setPopupShape: (shape) => applyPopupShape(shape),
  };

  // Mirror of the layer drawer rule: the two floaters never stack, and an
  // opening palette also folds the rail flyout and the layer detail menu.
  bridge.hooks.onMobilePaletteChange = (isOpen) => {
    if (!isOpen) return;
    // A locked layer sheet stays up; an unlocked one still yields to the palette.
    if (!bridge.apis.layerDrawer?.isPinned()) bridge.apis.layerDrawer?.close();
    closeLayerDetails();
    setToolMenu(false);
  };

  /**
   * Engine colour updates immediately; Vue `bridge.ui.colorPair` is coalesced
   * to one assignment per frame so mobile SV/hue drags do not re-render every
   * colour surface (puck, sheet, dock, popup) on each pointermove.
   */
  let pendingColorSnap: ColorPairSnapshot | null = null;
  let colorUiRaf = 0;

  /** Flushes the coalesced colour snapshot into the reactive bridge. */
  function flushColorUi(): void {
    colorUiRaf = 0;
    if (!pendingColorSnap) return;
    const snap = pendingColorSnap;
    pendingColorSnap = null;
    const cur = bridge.ui.colorPair;
    if (
      cur.foreground === snap.foreground &&
      cur.background === snap.background &&
      cur.activeSlot === snap.activeSlot &&
      cur.activeColor === snap.activeColor
    ) {
      return;
    }
    bridge.ui.colorPair = snap;
    pluginEventSoon(pluginActiveIds.value, "color.foreground", { color: snap.foreground });
    pluginEventSoon(pluginActiveIds.value, "color.background", { color: snap.background });
  }

  /** Pushes fg/bg into the brush engine and schedules a Vue colour sync. */
  function applyColorPair(snap: ColorPairSnapshot): void {
    engine.setParams({ color: snap.foreground, color2: snap.background });
    pendingColorSnap = snap;
    if (!colorUiRaf) colorUiRaf = requestAnimationFrame(flushColorUi);
  }

  /**
   * Shows or hides the phone tool menu overlay.
   * Handset chrome now keeps the left rail visible, so this is only a no-op
   * cleanup path for older callers that still toggle `data-tool-menu`.
   */
  function setToolMenu(open: boolean): void {
    const wasOpen = document.documentElement.dataset.toolMenu === "open";
    if (document.documentElement.dataset.handset === "1") {
      if (wasOpen) delete document.documentElement.dataset.toolMenu;
      mobileToolBtn?.setAttribute("aria-expanded", "false");
      if (!open) bridge.apis.rail?.close();
      if (wasOpen) requestAnimationFrame(() => edgeSliders?.place());
      return;
    }
    if (open) document.documentElement.dataset.toolMenu = "open";
    else if (wasOpen) delete document.documentElement.dataset.toolMenu;
    mobileToolBtn?.setAttribute("aria-expanded", open ? "true" : "false");
    if (!open) bridge.apis.rail?.close();
    if (wasOpen !== open) requestAnimationFrame(() => edgeSliders?.place());
  }

  /**
   * Right-dock section for the current tool. View and the eyedropper keep
   * only recent colours; shapes keep the fill toggle; everything else is a brush.
   */
  function dockContext(): "brush" | "shape" | "view" {
    const entry = findEntry(activeEntryId);
    if (
      !entry ||
      entry.viewportTool ||
      entry.tool === "eyedropper" ||
      entry.tool === "selectRect" ||
      entry.tool === "selectLasso" ||
      entry.tool === "selectWand"
    ) {
      return "view";
    }
    if (entry.tool === "rect" || entry.tool === "ellipse") return "shape";
    return "brush";
  }

  /**
   * True when the active tool uses diameter or stroke opacity.
   * Fill, gradient, and the view tools leave the S/O chrome disabled.
   */
  function sizeChromeEnabled(): boolean {
    const entry = findEntry(activeEntryId);
    if (!entry || entry.viewportTool || !entry.tool) return false;
    if (
      entry.tool === "eyedropper" ||
      entry.tool === "selectRect" ||
      entry.tool === "selectLasso" ||
      entry.tool === "selectWand" ||
      entry.tool === "fill" ||
      entry.tool === "gradient"
    ) {
      return false;
    }
    return true;
  }

  /**
   * Coalesced lightweight sync after tool/brush switches. Declared before
   * `applyEntry` — that path runs during mount and must not hit TDZ.
   */
  let toolbarSyncRaf = 0;
  let toolSwitchSyncRaf = 0;

  /** Light refresh for brush/tool switches: avoids colorPair churn and layer thumb work. */
  function syncAfterToolSwitch(): void {
    const params = engine.getParams();
    if (filledInput) filledInput.checked = params.filled;
    syncSizePreview();
    if (statusEl) {
      const caps = engine.capabilities();
      const entry = findEntry(activeEntryId);
      const group = findGroupByEntry(activeEntryId);
      const toolLabel = [group?.label, entry?.label].filter(Boolean).join(" · ") || params.tool;
      const where = (engine as { runtimeNote?: string }).runtimeNote;
      setStatus(`引擎 ${engine.id}${where ? ` · ${where}` : ""} · ${toolLabel} · 压感 ${caps.pressure ? "开" : "关"}`);
    }
  }

  /** Coalesces lightweight tool-switch chrome updates to one frame. */
  function scheduleToolSwitchSync(): void {
    if (toolSwitchSyncRaf) return;
    toolSwitchSyncRaf = requestAnimationFrame(() => {
      toolSwitchSyncRaf = 0;
      syncAfterToolSwitch();
    });
  }

  /**
   * Applies a rail / flyout / library entry: engine params + immediate chrome.
   * Skips colour-pair object recreation, edge-slider reflow, and layer thumbnail work.
   */
  /** True when a plugin tool currently owns the canvas. */
  function activePluginToolSelected(): boolean {
    return activePluginTool.value != null;
  }

  /** Current board colour and brush, in the plugin sample units. */
  function boardPluginStyle() {
    const params = engine.getParams();
    const entry = findEntry(activeEntryId);
    const selected = activePluginTool.value
      ? "plugin"
      : entry?.viewportTool || entry?.tool || params.tool;
    return {
      size: params.size,
      color: hexRgba(params.color, params.opacity ?? 1),
      color2: hexRgba(params.color2, params.opacity ?? 1),
      erase: params.tool === "eraser",
      width,
      height,
      name: params.presetId ?? params.tool,
      opacity: params.opacity ?? 1,
      tool: params.tool,
      selected,
      pluginTool: activePluginTool.value,
      selectionMode: bridge.ui.selectionMode,
    };
  }

  /** Gallery reads used while the board is open. */
  function boardGalleryHooks() {
    return {
      folders: () => library.listFolders().map((folder) => ({ id: folder.id, name: folder.name })),
      documents: (folder?: string | null) => {
        const folderId = folder || library.getDocument(documentId)?.folderId || "";
        return library.listDocuments(folderId).map((doc) => ({
          id: doc.id,
          title: doc.title,
          folder: doc.folderId,
        }));
      },
      thumbnail: async (id: string) => {
        const doc = library.getDocument(id);
        if (!doc) return [];
        const url = await library.thumbObjectUrl(doc);
        if (!url) return [];
        const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
        URL.revokeObjectURL(url);
        return Array.from(bytes);
      },
      create: async (docWidth: number, docHeight: number, title: string) => {
        const folderId = library.getDocument(documentId)?.folderId || "";
        const doc = await library.createDocument({ folderId, title, width: docWidth, height: docHeight });
        return { id: doc.id, width: doc.width, height: doc.height, title: doc.title };
      },
    };
  }

  function applyEntry(entryId: string): void {
    if (document.documentElement.dataset.layoutEdit === "1") return;
    quickShapeEdit?.commit();
    if (activePluginToolSelected()) {
      cancelPluginPointer();
      clearPluginTool();
      void (engine as { pluginDoc?: (command: object) => Promise<string> }).pluginDoc?.({ op: "strokeCancel" });
    }
    const entry = findEntry(entryId);
    if (!entry) return;
    activeEntryId = entry.id;
    rememberEntry(entry.id);
    // The Vue rail and brush library highlight off the bridge.
    if (bridge.ui.activeEntryId !== entry.id) bridge.ui.activeEntryId = entry.id;
    const group = findGroupByEntry(entry.id);
    if (group && bridge.ui.groupEntries[group.id] !== entry.id) {
      bridge.ui.groupEntries[group.id] = entry.id;
    }
    let maskChanged = false;
    if (entry.viewportTool) {
      // Viewport entries steer the stage, not the brush engine; the painting
      // tool stays whatever it was so switching back needs no re-selection.
      if (stage.dataset.tool !== entry.viewportTool) stage.dataset.tool = entry.viewportTool;
      brushCursor.setVisible(false);
    } else if (entry.tool) {
      if ("tool" in stage.dataset) delete stage.dataset.tool;
      engine.setParams({
        tool: entry.tool,
        filled: entry.filled != null ? entry.filled : engine.getParams().filled,
        presetId: entry.presetId,
      });
      // Fill and gradient have no mask semantics; picking them leaves mask mode
      // instead of silently painting the layer while the badge says otherwise.
      if (isMaskEditing() && (entry.tool === "fill" || entry.tool === "gradient")) {
        engine.setMaskEditing?.(false);
        maskChanged = true;
      }
    }
    // Immediate: dock context + cursor/size ring so the tool feels selected now.
    const params = engine.getParams();
    const context = dockContext();
    if (dockRight && dockRight.dataset.context !== context) dockRight.dataset.context = context;
    mobileSizeBar?.toggleAttribute("hidden", context === "view");
    edgeSliders?.sync();
    if (filledInput && entry.tool) filledInput.checked = params.filled;
    brushCursor.setTool(params.tool);
    brushCursor.setSize(params.size);
    setToolMenu(false);
    if (maskChanged) renderLayers({ thumbs: false });
    scheduleToolSwitchSync();
    notePluginTool();
  }

  // Initial push: engine colours and the saved recent ring onto the bridge.
  applyColorPair(colorPair.getSnapshot());
  bridge.ui.recentColors = recentColors.getDisplayColors();

  /** Opens the layer list: float sheet under #cornerLayersBtn, or the right dock. */
  function openLayersSurface(): void {
    if (document.documentElement.dataset.chrome === "float") bridge.apis.layerDrawer?.open();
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

  // Vue surfaces call these; the bridge keeps the controller decoupled from
  // the components that were mounted before it.
  bridge.actions.selectEntry = (entryId) => applyEntry(entryId);
  bridge.actions.applySize = (size) => applySize(String(size));
  bridge.actions.applyOpacity = (opacity) => applyOpacity(opacity);
  bridge.actions.applyTolerance = (tolerance) => applyTolerance(tolerance);
  bridge.actions.applySampleAllLayers = (allLayers) => applySampleAllLayers(allLayers);
  bridge.actions.applySelectionMode = (mode) => applySelectionMode(mode);
  bridge.actions.selectAll = () => finishSelectionCommand(engine.selectAll?.());
  /** Drops the current selection. The shortcut uses the same clear path. */
  bridge.actions.clearSelection = () => {
    if (!engine.hasSelection?.()) return;
    finishSelectionCommand(engine.clearSelection?.());
  };
  bridge.actions.undo = () => performUndo();
  bridge.actions.redo = () => performRedo();
  bridge.actions.toggleBrushEraser = () => toggleBrushEraser();
  bridge.ui.tolerance = engine.getParams().tolerance;
  bridge.ui.sampleAllLayers = readSampleAllLayers();
  engine.setParams({ sampleAllLayers: bridge.ui.sampleAllLayers });
  bridge.actions.importBrushes = () => root.querySelector<HTMLButtonElement>("#brushImportBtn")?.click();
  bridge.actions.exportBrushes = (entryIds) => exportBrushPackage(entryIds);

  // Chrome shelf widgets route through the controller: the colour and layer
  // intents pick the surface that matches the current chrome (dock vs. sheet).
  bridge.actions.chrome = {
    openColor: () => {
      // Float chrome has no right dock. The rail button opens the same floater
      // as the puck, but on the left beside the rail. A second tap closes it.
      if (document.documentElement.dataset.chrome === "float") {
        const palette = bridge.apis.mobilePalette;
        if (!palette) return;
        if (palette.isOpen() && palette.side() === "left") palette.close();
        else palette.open("left");
        return;
      }
      revealRightDock("#colorPickerMount");
    },
    openLayers: () => openLayersSurface(),
    // Function declaration below; hoisting keeps this reference valid.
    setLayoutEdit: (on) => setLayoutEdit(on),
    resetToolbarLayout: () => {
      bridge.apis.shelf?.resetLayout();
      window.dispatchEvent(new CustomEvent("hcp:layout-reset"));
    },
    setToolbarPlacement: (placement: ToolbarPlacement) => {
      bridge.ui.toolbarPlacement = placement;
      saveToolbarLayout({
        placement: bridge.ui.toolbarPlacement,
        topDirection: bridge.ui.topToolbarDirection,
      });
      applyToolbarLayout({
        placement: bridge.ui.toolbarPlacement,
        topDirection: bridge.ui.topToolbarDirection,
      });
      edgeSliders?.place();
      edgeSliders?.sync();
    },
    setTopToolbarDirection: (dir: TopToolbarDirection) => {
      bridge.ui.topToolbarDirection = dir;
      saveToolbarLayout({
        placement: bridge.ui.toolbarPlacement,
        topDirection: bridge.ui.topToolbarDirection,
      });
      applyToolbarLayout({
        placement: bridge.ui.toolbarPlacement,
        topDirection: bridge.ui.topToolbarDirection,
      });
    },
  };
  applyToolbarLayout({
    placement: bridge.ui.toolbarPlacement,
    topDirection: bridge.ui.topToolbarDirection,
  });
  // Float chrome: MobileLayers.vue owns this click so the sheet can toggle
  // and pin under the button. Dock chrome still scrolls the right pane in.
  root.querySelector("#cornerLayersBtn")?.addEventListener("click", () => {
    if (document.documentElement.dataset.chrome === "float") return;
    openLayersSurface();
  });
  edgeSliders = createEdgeSliders({
    getSize: () => engine.getParams().size,
    setSize: (size) => applySize(String(size)),
    getOpacity: () => engine.getParams().opacity ?? 1,
    setOpacity: (opacity) => applyOpacity(opacity),
    enabled: () => sizeChromeEnabled(),
    getActiveBrushId: () => activeEntryId || "__default__",
  });

  // Wire Procreate-style square modify button between S and O sliders.
  const modifyBtn = root.querySelector<HTMLButtonElement>("#soRailModifyBtn");
  const MODIFY_ORDER: SoModifyAction[] = ["eyedropper", "eraser", "brush", "layers", "color", "none"];
  const MODIFY_LABELS: Record<SoModifyAction, string> = {
    eyedropper: "吸管取色",
    eraser: "橡皮",
    brush: "画笔",
    layers: "图层",
    color: "调色盘",
    none: "无（隐藏）",
  };
  let modifyAction: SoModifyAction = readSoModifyAction();
  const syncModifyBtn = (): void => {
    if (!modifyBtn) return;
    modifyBtn.hidden = modifyAction === "none";
    const label = `快捷修饰键：${MODIFY_LABELS[modifyAction]}（右键切换）`;
    modifyBtn.title = label;
    modifyBtn.setAttribute("aria-label", label);
  };
  syncModifyBtn();
  const stopProximityHide = mountUiProximityHide(stage);
  modifyBtn?.addEventListener("click", () => {
    if (modifyAction === "eyedropper" || modifyAction === "eraser" || modifyAction === "brush") {
      bridge.actions.selectEntry?.(modifyAction);
    } else if (modifyAction === "layers") {
      bridge.actions.chrome?.openLayers();
    } else if (modifyAction === "color") {
      bridge.actions.chrome?.openColor();
    }
  });
  modifyBtn?.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    const idx = MODIFY_ORDER.indexOf(modifyAction);
    modifyAction = MODIFY_ORDER[(idx + 1) % MODIFY_ORDER.length] ?? "eyedropper";
    writeSoModifyAction(modifyAction);
    syncModifyBtn();
  });

  // Restore the remembered brush preset onto the engine.
  applyEntry(activeEntryId);

  /** Writes the debug status toast; a no-op outside debug builds. */
  function setStatus(text: string): void {
    if (statusEl) statusEl.textContent = text;
  }

  /**
   * Pushes current engine params into toolbar controls.
   * Does not re-measure edge-slider layout (`place`); only syncs thumb positions.
   * Full `place()` stays on resize / chrome changes — calling it after every stroke
   * reflowed the float rail and helped freeze the page after painting.
   * Layer thumbs stay off the hot path (`thumbs: false` + idle rebuild).
   */
  function syncToolbarFromEngine(): void {
    if (toolbarSyncRaf) {
      cancelAnimationFrame(toolbarSyncRaf);
      toolbarSyncRaf = 0;
    }
    const params = engine.getParams();
    if (params.color !== colorPair.foreground) colorPair.setColor("fg", params.color);
    if (params.color2 !== colorPair.background) colorPair.setColor("bg", params.color2);
    // Eyedropper needs the colour UI this frame, not next rAF.
    if (colorUiRaf) {
      cancelAnimationFrame(colorUiRaf);
      colorUiRaf = 0;
    }
    pendingColorSnap = null;
    const nextPair = colorPair.getSnapshot();
    const curPair = bridge.ui.colorPair;
    if (
      curPair.foreground !== nextPair.foreground ||
      curPair.background !== nextPair.background ||
      curPair.activeSlot !== nextPair.activeSlot ||
      curPair.activeColor !== nextPair.activeColor
    ) {
      bridge.ui.colorPair = nextPair;
    }
    if (params.color !== colorPair.foreground || params.color2 !== colorPair.background) {
      engine.setParams({ color: colorPair.foreground, color2: colorPair.background });
    }
    if (filledInput) filledInput.checked = params.filled;
    bridge.ui.brushSize = params.size;
    bridge.ui.brushOpacity = params.opacity ?? 1;
    bridge.ui.tolerance = params.tolerance;
    bridge.ui.sampleAllLayers = params.sampleAllLayers === true;
    pendingSizeUi = null;
    if (sizeUiRaf) {
      cancelAnimationFrame(sizeUiRaf);
      sizeUiRaf = 0;
    }
    syncSizeInputs(params.size);
    syncSizePreview();
    edgeSliders?.sync();
    const context = dockContext();
    if (dockRight) dockRight.dataset.context = context;
    mobileSizeBar?.toggleAttribute("hidden", context === "view");
    syncHistoryButtons();
    notePluginTool();
    renderLayers({ thumbs: false });
    if (statusEl) {
      const caps = engine.capabilities();
      const entry = findEntry(activeEntryId);
      const group = findGroupByEntry(activeEntryId);
      const toolLabel = [group?.label, entry?.label].filter(Boolean).join(" · ") || params.tool;
      const where = (engine as { runtimeNote?: string }).runtimeNote;
      setStatus(`引擎 ${engine.id}${where ? ` · ${where}` : ""} · ${toolLabel} · 压感 ${caps.pressure ? "开" : "关"}`);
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

  /**
   * Net undo/redo queued for the current or next single-flight batch.
   * Negative undoes; positive redoes. Presses arriving while a batch is in flight
   * accumulate here so rapid taps never drop a step and never stack overlapping RPCs.
   */
  let historyBurst = 0;
  let historyBurstQueued = false;
  let historyInFlight = false;
  /** Command ids waiting for the undo/redo burst to finish. */
  const pendingCommandAfter: string[] = [];
  /** Accumulated `.hcpcan` head moves to apply after the canvas catches up. */
  let historyLogDelta = 0;
  let historyChromeRaf = 0;

  /** Persists the current history head revision to the library once a rapid burst settles. */
  function flushHistoryHeadNow(): Promise<void> {
    if (historyHeadTimer) {
      window.clearTimeout(historyHeadTimer);
      historyHeadTimer = 0;
    }
    if (!historyHeadPending) return historyHeadSync;
    historyHeadPending = false;
    historyHeadSync = historyHeadSync
      .then(async () => {
        if (historyFlushTimer) {
          window.clearTimeout(historyFlushTimer);
          historyFlushTimer = 0;
        }
        await historyNote;
        const lines = pendingHistory.splice(0);
        if (lines.length) {
          await library.appendHistoryCommitted(documentId, lines);
        }
        const history = engine as typeof engine & {
          historyState?: () => Promise<{ rev: number }>;
        };
        const rev = history.historyState ? (await history.historyState()).rev : 0;
        await library.setHistoryHead(documentId, rev);
      })
      .catch((err) => {
        notify(`操作记录失败：${err instanceof Error ? err.message : String(err)}`, "error");
      });
    return historyHeadSync;
  }

  /**
   * Queues one undo/redo step. Microtask coalesces same-turn repeats, and
   * single-flight accumulation coalesces cross-frame rapid presses while an
   * earlier worker batch is still in flight.
   */
  function queueHistoryStep(delta: -1 | 1): void {
    historyBurst += delta;
    if (historyBurstQueued || historyInFlight) return;
    historyBurstQueued = true;
    queueMicrotask(() => {
      void drainHistoryBurst();
    });
  }

  /** Drains queued undo/redo steps in single-flight batches, then schedules chrome work. */
  async function drainHistoryBurst(): Promise<void> {
    historyBurstQueued = false;
    if (historyInFlight) return;
    historyInFlight = true;
    try {
      while (historyBurst !== 0 || pendingCommandAfter.length > 0) {
        const delta = historyBurst;
        historyBurst = 0;
        const afterIds = pendingCommandAfter.splice(0);
        if (!delta) {
          for (const commandId of afterIds) pluginCommandAfter(commandId);
          continue;
        }

        const runner = engine as { runHistory?: (steps: number) => number | Promise<number> };
        let moved = 0;
        if (typeof runner.runHistory === "function") {
          const result = runner.runHistory(delta);
          moved = typeof result === "number" ? result : await result;
        } else if (delta < 0) {
          while (moved > delta && engine.undo()) moved -= 1;
        } else {
          while (moved < delta && engine.redo()) moved += 1;
        }
        // Filter sessions block undo, so a burst should not reach an open preview.
        if (!moved) {
          for (const commandId of afterIds) pluginCommandAfter(commandId);
          continue;
        }

        if (animationSnapshot()?.animation) void refreshAnimation();
        syncHistoryButtons();
        historyLogDelta += moved;
        // Undo and redo change the saved picture. Plugins hear that without waiting.
        pluginEventSoon(pluginActiveIds.value, "document.changed", { id: documentId, undo: moved < 0 });
        notePluginSite();
        if (!historyChromeRaf) {
          historyChromeRaf = requestAnimationFrame(flushHistoryChrome);
        }
        for (const commandId of afterIds) pluginCommandAfter(commandId);
      }
    } finally {
      historyInFlight = false;
      if (historyBurst !== 0 && !historyBurstQueued) {
        historyBurstQueued = true;
        queueMicrotask(() => {
          void drainHistoryBurst();
        });
      }
    }
  }

  /**
   * Fires history on pointerdown so each press counts even when the canvas
   * present shifts layout before mouseup, while still honoring programmatic
   * `.click()` (e.g. ChromeShelf) and keyboard Enter/Space with deduplication.
   */
  function bindHistoryPress(selector: string, action: () => void): void {
    const button = root.querySelector<HTMLElement>(selector);
    if (!button) return;
    let lastPointerDownAt = -1;
    button.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || !event.isPrimary) return;
      event.preventDefault();
      lastPointerDownAt = performance.now();
      action();
    });
    button.addEventListener("click", () => {
      if (lastPointerDownAt >= 0 && performance.now() - lastPointerDownAt < 500) {
        lastPointerDownAt = -1;
        return;
      }
      action();
    });
  }

  /**
   * After the canvas has painted: mark the package dirty, schedule debounced
   * history head persistence, autosave, and refresh layer/selection chrome
   * without rebuilding thumbnails on the hot path.
   */
  function flushHistoryChrome(): void {
    historyChromeRaf = 0;
    const logDelta = historyLogDelta;
    historyLogDelta = 0;
    if (logDelta) {
      packageDirty = true;
      historyHeadPending = true;
      if (historyHeadTimer) window.clearTimeout(historyHeadTimer);
      historyHeadTimer = window.setTimeout(() => {
        void flushHistoryHeadNow();
      }, 120);
    }
    autosave.schedule();
    layerPixelsDirty = true;
    renderLayers({ thumbs: false });
    selectionOverlay?.sync();
    safeAreaOverlay?.sync();
  }

  /** Enqueues one history step immediately after any required plugin gate has cleared. */
  function enqueueHistoryAction(delta: -1 | 1, commandId: "document.undo" | "document.redo", alsoAfter?: string): void {
    if (delta < 0) quickShapeEdit?.commit();
    if (alsoAfter) pendingCommandAfter.push(alsoAfter);
    pendingCommandAfter.push(commandId);
    queueHistoryStep(delta);
  }

  /** Undo one step (0ms sync fast-path when no plugins are enabled). `alsoAfter` is the shortcut id, if any. */
  function performUndo(alsoAfter?: string): void {
    if (pluginActiveIds.value.length === 0) {
      enqueueHistoryAction(-1, "document.undo", alsoAfter);
      return;
    }
    void pluginCommandBefore("document.undo", pluginActiveIds.value).then((cancelled) => {
      if (cancelled) return;
      enqueueHistoryAction(-1, "document.undo", alsoAfter);
    });
  }

  /** Redo one step (0ms sync fast-path when no plugins are enabled). `alsoAfter` is the shortcut id, if any. */
  function performRedo(alsoAfter?: string): void {
    if (pluginActiveIds.value.length === 0) {
      enqueueHistoryAction(1, "document.redo", alsoAfter);
      return;
    }
    void pluginCommandBefore("document.redo", pluginActiveIds.value).then((cancelled) => {
      if (cancelled) return;
      enqueueHistoryAction(1, "document.redo", alsoAfter);
    });
  }

  let cachedUndoButtons: HTMLButtonElement[] | null = null;
  let lastUndoText = "";

  /**
   * Writes the next undo/redo name onto the toolbar buttons.
   * Empty stacks keep the plain words.
   */
  function syncHistoryButtons(): void {
    const undoLabel = engine.peekUndoLabel?.() ?? "";
    const undoText = undoLabel ? `撤销 ${undoLabel}` : "撤销";
    if (undoText === lastUndoText && cachedUndoButtons) return;
    lastUndoText = undoText;
    if (!cachedUndoButtons) {
      cachedUndoButtons = ["#undoBtn", "#mobileUndoBtn"]
        .map((id) => root.querySelector<HTMLButtonElement>(id))
        .filter((button): button is HTMLButtonElement => button !== null);
    }
    for (const button of cachedUndoButtons) {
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
    // The board root is itself the shell, so a descendant query misses it.
    const shell = root.classList.contains("hcp-shell")
      ? root
      : root.querySelector<HTMLElement>(".hcp-shell");
    if (hidden) shell?.setAttribute("data-ui-hidden", "true");
    else shell?.removeAttribute("data-ui-hidden");
    if (hidden) {
      // Nothing may stay floating over the canvas in this mode.
      bridge.apis.mobilePalette?.close();
      bridge.apis.layerDrawer?.close();
      closeLayerDetails();
      bridge.apis.popup?.close();
      setToolMenu(false);
    }
    refitStage();
  }

  /** Re-measures the stage after the window or chrome size changes. */
  function refitStage(): void {
    requestAnimationFrame(() => {
      lastResizeKey = "";
      engine.resizeToStage(stage);
      viewport.refreshBase();
      tileViewport?.invalidateLayout();
    });
  }

  /** Writes 全屏 or 退出全屏 onto the hamburger-menu button from the browser state. */
  function syncFullscreenButton(): void {
    const active = Boolean(browserFullscreenElement());
    const toggle = root.querySelector<HTMLButtonElement>("#uiToggleBtn");
    if (!toggle) return;
    toggle.setAttribute("aria-pressed", active ? "true" : "false");
    toggle.setAttribute("aria-label", active ? "退出全屏" : "全屏");
    toggle.dataset.tooltip = active ? "退出全屏" : "全屏";
    const label = toggle.querySelector<HTMLElement>("[data-ui-toggle-label]");
    if (label) label.textContent = active ? "退出全屏" : "全屏";
    const icon = toggle.querySelector<HTMLElement>(".ws-btn-icon");
    if (icon) setIcon(icon, active ? "fullscreen_exit" : "fullscreen");
  }

  /**
   * Enters browser fullscreen from the 全屏 click and leaves the painting
   * chrome visible. A missing or refused API leaves the window as it is.
   */
  function enterBoardFullscreen(): void {
    setStudioMoreOpen(false);
    void enterBrowserFullscreen().then((entered) => {
      if (entered) browserFullscreen = true;
      syncFullscreenButton();
      refitStage();
    });
  }

  /** Leaves browser fullscreen. Chrome hidden by a four-finger tap stays hidden. */
  function leaveBoardFullscreen(): void {
    const leavingBrowser = browserFullscreen || Boolean(browserFullscreenElement());
    browserFullscreen = false;
    if (leavingBrowser) void exitBrowserFullscreen();
    syncFullscreenButton();
  }

  /** Follows browser fullscreen enter and exit, including Escape and F11, without hiding the chrome. */
  function syncBrowserFullscreen(): void {
    browserFullscreen = Boolean(browserFullscreenElement());
    syncFullscreenButton();
    refitStage();
  }

  let spaceDown = false;
  /** Physical key that is currently holding the pan chord, so keyup can release it. */
  let panHoldCode = "";
  /** Last pointer over the stage, used when a key opens the radial palette. */
  let lastPointer = { x: 0, y: 0 };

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
      viewport.beginGesture();
    },
    holdsQuickShape(): boolean {
      return canvasPointer?.isQuickShapeLocked() ?? false;
    },
    /** Second finger on a locked shape: perfect the form, or snap rotation to 15° after a drag. */
    onQuickShapeFinger(down: boolean): void {
      if (!canvasPointer?.isQuickShapeLocked()) return;
      if (down && !canvasPointer.quickShapeDragged()) canvasPointer.perfectQuickShape();
      canvasPointer.setQuickMagnet(down && canvasPointer.quickShapeDragged());
    },
    /** One pinch step: drag by the midpoint, zoom and rotate around it. */
    onPinch(change): void {
      // Gesture deltas arrive in client (visual) px; pinchBy wants stage px.
      const inv = 1 / shellScale();
      viewport.pinchBy({
        dx: change.dx * inv,
        dy: change.dy * inv,
        scale: change.scale,
        rotation: change.rotation,
        clientX: change.clientX,
        clientY: change.clientY,
      });
    },
    /** Runs the configured action for a customizable 2/3-finger gesture. */
    shouldWaitForDoubleTap: (fingers) => hasDoubleTapBinding(fingers),
    shouldRecognizeSwipe: (fingers, dir) => hasSwipeBinding(fingers, dir),
    onGesture: (gestureId) => {
      const action = touchGestureBindings[gestureId];
      runTouchGestureAction(action);
    },
    /** Two-finger tap undoes, three redoes, four hides or restores the chrome. */
    onTap(fingers): void {
      if (fingers === 2) performUndo();
      else if (fingers === 3) performRedo();
      else setUiHidden(!uiHidden);
    },
    /** A finished pinch keeps its zoom and lands in the next draft. */
    onGestureEnd(info): void {
      viewport.endGesture();
      if (info.changed) noteView();
    },
  });

  let nativePendingTapTimer = 0;
  let nativePendingTapFingers: 2 | 3 | null = null;
  function clearNativePendingTap(): void {
    if (nativePendingTapTimer) {
      window.clearTimeout(nativePendingTapTimer);
      nativePendingTapTimer = 0;
    }
    nativePendingTapFingers = null;
  }

  const stopNativeTouchGesture = nativeCanvas
    ? platformHost.onNativeCanvasTouchGesture((gesture) => {
        closeLayerDetails();
        bridge.apis.popup?.close();
        if (gesture === "tap-4") {
          clearNativePendingTap();
          setUiHidden(!uiHidden);
          return;
        }
        if (gesture === "tap-2" || gesture === "tap-3") {
          const fingers: 2 | 3 = gesture === "tap-2" ? 2 : 3;
          if (nativePendingTapFingers === fingers && nativePendingTapTimer) {
            clearNativePendingTap();
            const dblId: TouchGestureId = fingers === 2 ? "two-double-tap" : "three-double-tap";
            runTouchGestureAction(touchGestureBindings[dblId]);
            return;
          }
          if (hasDoubleTapBinding(fingers)) {
            clearNativePendingTap();
            nativePendingTapFingers = fingers;
            nativePendingTapTimer = window.setTimeout(() => {
              const queued = nativePendingTapFingers;
              clearNativePendingTap();
              if (queued) {
                const singleId: TouchGestureId = queued === 2 ? "two-tap" : "three-tap";
                runTouchGestureAction(touchGestureBindings[singleId]);
              }
            }, 280);
            return;
          }
          clearNativePendingTap();
          const singleId: TouchGestureId = fingers === 2 ? "two-tap" : "three-tap";
          runTouchGestureAction(touchGestureBindings[singleId]);
          return;
        }
        if (gesture in touchGestureBindings) {
          clearNativePendingTap();
          runTouchGestureAction(touchGestureBindings[gesture as TouchGestureId]);
        }
      })
    : null;

  /** Dispatches a user-bound multi-finger gesture shortcut. */
  function runTouchGestureAction(action: TouchGestureActionId): void {
    switch (action) {
      case "none":
        return;
      case "undo":
        performUndo();
        return;
      case "redo":
        performRedo();
        return;
      case "toggle-eraser":
        toggleBrushEraser();
        return;
      case "eyedropper":
        applyEntry("core.eyedropper");
        return;
      case "fit-canvas":
        fit();
        return;
      case "toggle-ui":
        setUiHidden(!uiHidden);
        return;
      case "clear-layer": {
        const active = engine.activeLayerId();
        if (!active) return;
        engine.clearLayer(active);
        afterEngine(() => {
          noteEdit();
          renderLayers();
        });
        return;
      }
      case "toggle-palette":
        bridge.apis.mobilePalette?.toggle();
        return;
      case "toggle-layers":
        if (bridge.apis.layerDrawer?.isOpen()) bridge.apis.layerDrawer.close();
        else bridge.apis.layerDrawer?.open();
        return;
      case "brush-smaller": {
        const current = engine.getParams().size;
        applySize(String(Math.min(128, Math.max(1, Math.round((current / 1.18) * 100) / 100))));
        return;
      }
      case "brush-larger": {
        const current = engine.getParams().size;
        applySize(String(Math.min(128, Math.max(1, Math.round((current * 1.18) * 100) / 100))));
        return;
      }
      case "save":
        void saveDocumentWithProgress("保存作品").catch((err) => {
          notify(`保存失败：${err instanceof Error ? err.message : String(err)}`, "error");
        });
        return;
    }
  }

  /**
   * Tool the rail is showing. View tools stay null so a hand or zoom drag
   * is not overwritten by the last paint tool.
   */
  function paintTool() {
    const entry = findEntry(activeEntryId);
    if (!entry?.tool || entry.viewportTool) return null;
    return entry.tool;
  }

  const paintDodge = createPaintDodge(root);

  const wetOverlay = createWetOverlay(canvas);
  const engineWithBlit = engine as typeof engine & {
    setBrushBlitListener?: (handler: (() => void) | null) => void;
  };
  engineWithBlit.setBrushBlitListener?.(() => {
    wetOverlay.clear();
  });

  // Debounce heavy post-stroke preview/thumbnail updates so rapid consecutive
  // strokes never queue behind thumbnail renders on mobile devices.
  let deferredPreviewTimer = 0;
  function scheduleDeferredPostStrokeUi(): void {
    if (deferredPreviewTimer) window.clearTimeout(deferredPreviewTimer);
    deferredPreviewTimer = window.setTimeout(() => {
      deferredPreviewTimer = 0;
      if (canvasPointer?.isDrawing()) {
        scheduleDeferredPostStrokeUi();
        return;
      }
      if (animationSnapshot()?.animation) void refreshAnimation();
      selectionOverlay?.sync();
    }, 280);
  }

  canvasPointer = createCanvasPointer({
    canvas,
    tileCanvas,
    wetOverlay,
    stage,
    viewport,
    engine,
    paintTool,
    selectionMode: () => bridge.ui.selectionMode,
    /** Dock chrome with a diameter tool: Shift+drag may resize instead of paint. */
    canShiftResize: () =>
      document.documentElement.dataset.chrome === "dock" && sizeChromeEnabled(),
    /** Reuses applySize so the S bar, engine, and cursor stay on one path. */
    applyBrushSize: (size) => applySize(String(size)),
    spaceDown: () => spaceDown,
    isPinching: () => gestures.isPinching(),
    dismissTransientUi: () => {
      bridge.apis.popup?.close();
    },
    noteView,
    syncToolbar: syncToolbarFromEngine,
    commitEdit: () => {
      const tool = engine.getParams().tool;
      const isSelectTool = tool === "selectRect" || tool === "selectLasso" || tool === "selectWand";
      afterEngine(() => {
        noteEdit();
        if (isSelectTool) selectionOverlay?.sync();
        scheduleDeferredPostStrokeUi();
      });
    },
    hideCursor: () => brushCursor.setVisible(false),
    notePaintPoint: (clientX, clientY) => paintDodge.note(clientX, clientY),
    endPaintDodge: () => paintDodge.end(),
    onQuickShapePending: () => quickShapeEdit?.showPending(),
    quickShapeEditing: () => quickShapeEdit?.isEditing() ?? false,
    commitQuickShape: () => quickShapeEdit?.commit(),
  });

  quickShapeEdit = createQuickShapeEdit({
    stage,
    surface,
    engine,
    screenToCanvas: (clientX, clientY) => viewport.screenToCanvas(clientX, clientY),
    getDocumentSize: () => ({ width: canvas.width, height: canvas.height }),
    commitStroke: () => {
      if (nativeCanvas) {
        void Promise.resolve(engine.endStroke()).then(() => {
          noteEdit();
          syncHistoryButtons();
        });
        return;
      }
      canvasPointer?.commitQuickShape();
    },
  });

  selectionOverlay = createSelectionOverlay({
    surface,
    engine,
    getSize: () => ({ width: canvas.width, height: canvas.height }),
    isBusy: () => (canvasPointer?.isDrawing() ?? false) || (edgeSliders?.isDragging() ?? false),
    onChanged: () => {
      autosave.schedule();
      syncHistoryButtons();
    },
    selectionStyle: () => {
      const tool = findEntry(activeEntryId)?.tool;
      if (tool === "selectRect") return "rect";
      if (tool === "selectWand") return "wand";
      return "lasso";
    },
    /** Switches the rail to the style picked in the floating menu. The selection stays. */
    onStyle: (style) => {
      applyEntry(style === "rect" ? "core.select.rect" : style === "wand" ? "core.select.wand" : "core.select.lasso");
      selectionOverlay?.sync();
    },
    selectionMode: () => bridge.ui.selectionMode,
    /** Applies the popup choice, and switches to lasso when the rail is not already a selection tool. */
    onMode: (mode) => {
      applySelectionMode(mode);
      const tool = findEntry(activeEntryId)?.tool;
      if (tool !== "selectRect" && tool !== "selectLasso" && tool !== "selectWand") {
        applyEntry("core.select.lasso");
      }
    },
    onPixelsChanged: () => {
      layerPixelsDirty = true;
      noteEdit();
      renderLayers();
      selectionOverlay?.sync();
    },
  });
  selectionOverlay.sync();

  resetSymmetry();
  symmetryOverlay = createSymmetryOverlay({
    surface,
    getSize: () => ({ width: canvas.width, height: canvas.height }),
    getScale: () => viewport.state().scale,
  });
  safeAreaOverlay = createSafeAreaOverlay({
    surface,
    getSize: () => ({ width: canvas.width, height: canvas.height }),
    getScale: () => viewport.state().scale,
  });
  const safeAreaBtn = root.querySelector<HTMLButtonElement>("#safeAreaBtn");
  const thirdsGridBtn = root.querySelector<HTMLButtonElement>("#thirdsGridBtn");
  const syncViewGuidesButtons = (): void => {
    const st = safeAreaOverlay?.state();
    if (!st) return;
    if (safeAreaBtn) {
      safeAreaBtn.setAttribute("aria-pressed", String(st.safeArea));
      safeAreaBtn.classList.toggle("is-active", st.safeArea);
    }
    if (thirdsGridBtn) {
      thirdsGridBtn.setAttribute("aria-pressed", String(st.thirds));
      thirdsGridBtn.classList.toggle("is-active", st.thirds);
    }
  };
  syncViewGuidesButtons();
  safeAreaBtn?.addEventListener("click", () => {
    const next = !(safeAreaOverlay?.state().safeArea ?? false);
    safeAreaOverlay?.setSafeArea(next);
    syncViewGuidesButtons();
  });
  thirdsGridBtn?.addEventListener("click", () => {
    const next = !(safeAreaOverlay?.state().thirds ?? false);
    safeAreaOverlay?.setThirds(next);
    syncViewGuidesButtons();
  });
  /** Pushes the session axis into the engine and redraws the dashed guides. */
  const pushSymmetry = (): void => {
    engine.setSymmetry?.(engineSymmetry());
    symmetryOverlay?.sync();
  };
  stopSymmetryListen = onSymmetryChange(() => pushSymmetry());
  pushSymmetry();
  /** Wheel settles into one draft write instead of a save per tick. */
  let wheelSettle = 0;

  /** Records the view once the wheel has been still for a moment. */
  function settleWheel(): void {
    if (wheelSettle) window.clearTimeout(wheelSettle);
    wheelSettle = window.setTimeout(() => {
      wheelSettle = 0;
      viewport.endGesture();
      noteView();
    }, 160);
  }

  /** Wheel: the bound zoom chord zooms; shift or a horizontal delta pans. */
  function onWheel(event: WheelEvent): void {
    if (bridge.apis.popup?.isOpen()) return;
    if (!stage.contains(event.target as Node)) return;
    const chord = chordFromWheelEvent(event);
    const action = chord ? findShortcut(chord) : null;
    if (action && action.id !== "view.wheel") {
      event.preventDefault();
      runShortcut(action.id, event.clientX, event.clientY);
      return;
    }
    if (!action) return;
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1;
    const deltaX = event.deltaX * unit;
    const deltaY = event.deltaY * unit;
    viewport.beginGesture();
    if (event.shiftKey || Math.abs(deltaX) > Math.abs(deltaY)) {
      // Wheel deltas are client (visual) px; panBy wants stage px.
      viewport.panBy(-(event.shiftKey && deltaX === 0 ? deltaY : deltaX) / shellScale(), 0);
      settleWheel();
      return;
    }
    viewport.zoomBy(Math.exp(-deltaY * 0.0015), { clientX: event.clientX, clientY: event.clientY });
    settleWheel();
  }

  /** Keeps the ring on the pointer and hides it on touch or view tools. */
  function onCursorMove(event: PointerEvent): void {
    // Touch never shows the ring; bail before layout reads.
    if (event.pointerType === "touch") {
      brushCursor.setVisible(false);
      return;
    }
    lastPointer = { x: event.clientX, y: event.clientY };
    const paused = Boolean(stage.dataset.tool) || spaceDown || gestures.isPinching();
    if (paused) {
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
  tileCanvas?.addEventListener("pointermove", onCursorMove);
  tileCanvas?.addEventListener("pointerleave", onCursorLeave);
  stage.addEventListener("wheel", onWheel, { passive: false });
  zoomBadge?.addEventListener("dblclick", () => {
    if (nativeCanvas) {
      platformHost.fitNativeCanvas();
      return;
    }
    fit();
    noteView();
  });
  // The badge doubles as a way out of mask mode without reopening the menu.
  maskBadge?.addEventListener("click", () => {
    engine.setMaskEditing?.(false);
    afterEngine(() => {
      noteEdit();
      renderLayers();
    });
  });

  /**
   * Selects which colour slot the pickers edit. The pair onChange propagates
   * the new snapshot to the engine and every Vue surface.
   */
  function selectColorSlot(slot: ColorSlot): void {
    colorPair.setActive(slot);
  }

  /** Applies a recent swatch to the active slot and re-pushes it. */
  function pickRecent(hex: string): void {
    colorPair.setActiveColor(hex);
    recentColors.push(hex);
  }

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

  /**
   * Flushes the coalesced size into Vue bindings and mirrored inputs.
   * Dragging the S capsule used to assign `bridge.ui.brushSize` on every
   * pointermove; engine and local rings still update immediately in applySize.
   */
  function flushSizeUi(): void {
    sizeUiRaf = 0;
    if (pendingSizeUi == null) return;
    const size = pendingSizeUi;
    pendingSizeUi = null;
    if (bridge.ui.brushSize !== size) bridge.ui.brushSize = size;
    syncSizeInputs(size);
    syncSizePreview();
    // Thumb position is already updated by the active drag; avoid a second pass.
    if (!edgeSliders?.isDragging()) edgeSliders?.sync();
  }

  /**
   * Switches the active tool between the last brush and the last eraser.
   * Any other tool jumps to the eraser.
   */
  function toggleBrushEraser(): void {
    const active = findEntry(bridge.ui.activeEntryId);
    const brushId = bridge.ui.groupEntries.brush || "core.brush.round";
    const eraserId = bridge.ui.groupEntries.eraser || "core.eraser.hard";
    applyEntry(active?.tool === "eraser" ? brushId : eraserId);
  }

  /** Stores the fill / wand tolerance and shows it on the canvas slider. */
  function applyTolerance(raw: number): void {
    const tolerance = Math.min(255, Math.max(1, Math.round(raw)));
    engine.setParams({ tolerance });
    bridge.ui.tolerance = tolerance;
  }

  /** Reads the remembered fill / wand sample mode. Missing or blocked storage stays on the current layer. */
  function readSampleAllLayers(): boolean {
    try {
      return window.localStorage.getItem("hcp-fill-sample") === "all";
    } catch {
      return false;
    }
  }

  /** Switches fill / wand sampling and remembers the choice for the next visit. */
  function applySampleAllLayers(allLayers: boolean): void {
    engine.setParams({ sampleAllLayers: allLayers });
    bridge.ui.sampleAllLayers = allLayers;
    try {
      window.localStorage.setItem("hcp-fill-sample", allLayers ? "all" : "current");
    } catch {
      // The in-memory mode still applies until reload.
    }
  }

  /** Stores the combine mode used by the next selection gesture and refreshes the floating mode button. */
  function applySelectionMode(mode: SelectionMode): void {
    bridge.ui.selectionMode = mode;
    storeSelectionMode(mode);
    notePluginTool();
    selectionOverlay?.sync();
  }

  /**
   * Refreshes selection chrome only after the engine job lands.
   * Worker selection commands return before the mask and outline are current.
   */
  function finishSelectionCommand(ok: boolean | undefined): void {
    if (!ok) return;
    afterEngine(() => {
      noteEdit();
      selectionOverlay?.sync();
    safeAreaOverlay?.sync();
      syncHistoryButtons();
    });
  }

  let pendingOpacityUi: number | null = null;
  let opacityUiRaf = 0;

  /** Flushes coalesced brush opacity UI updates once per animation frame. */
  function flushOpacityUi(): void {
    opacityUiRaf = 0;
    if (pendingOpacityUi == null) return;
    const opacity = pendingOpacityUi;
    pendingOpacityUi = null;
    if (Math.round(bridge.ui.brushOpacity * 100) !== Math.round(opacity * 100)) {
      bridge.ui.brushOpacity = opacity;
    }
    if (!edgeSliders?.isDragging()) edgeSliders?.sync();
  }

  /** Applies brush stroke opacity (0.01–1) from the O slider or brush params panel. */
  function applyOpacity(raw: number): void {
    const parsed = Number(raw);
    const opacity = Number.isFinite(parsed)
      ? Math.min(1, Math.max(0.01, Math.round(parsed * 100) / 100))
      : 1;
    const current = engine.getParams().opacity ?? 1;
    if (Math.round(current * 100) !== Math.round(opacity * 100)) {
      engine.setParams({ opacity });
    }
    pendingOpacityUi = opacity;
    if (!opacityUiRaf) opacityUiRaf = requestAnimationFrame(flushOpacityUi);
  }

  /** Applies brush size from any size control (dock Vue field, mobile, keys, S). */
  function applySize(raw: string): void {
    const parsed = Number(raw);
    const size = Number.isFinite(parsed) ? Math.min(128, Math.max(1, Math.round(parsed))) : 1;
    const current = engine.getParams().size;
    if (current === size && bridge.ui.brushSize === size && pendingSizeUi == null) {
      syncSizeInputs(size);
      return;
    }
    engine.setParams({ size });
    // Cursor / Vue / mirrored inputs coalesce to one frame so S-drags stay smooth.
    pendingSizeUi = size;
    if (!sizeUiRaf) sizeUiRaf = requestAnimationFrame(flushSizeUi);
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
          presetId: entry.presetId,
          icon: entry.icon,
        },
      ];
    });
    if (!presets.length) return;
    const pkg = await createAbcbruPackageAsync(presets, "HCP 笔刷");
    const stamp = new Date().toISOString().slice(0, 10);
    try {
      const saved = await saveBlobAs(await abcbruBlobAsync(pkg), `hcp-brushes-${stamp}.abcbru`);
      if (saved) notify(`已导出 ${presets.length} 个笔刷`, "success");
    } catch (err) {
      notify(`导出失败：${err instanceof Error ? err.message : String(err)}`, "error");
      throw err;
    }
  }

  /** Registers a picked package and repaints the rail so new faces show up. */
  async function importBrushFile(file: File): Promise<void> {
    const pkg = await readAbcbruFileAsync(file);
    const added = importBrushPresets(pkg.presets);
    // The Vue rail and library re-derive their lists from this tick.
    bridge.ui.presetsVersion += 1;
    bridge.apis.library?.refresh();
    notify(`已导入 ${pkg.presets.length} 个笔刷（新增 ${added.length}）`, "success");
  }

  root.querySelector("#brushExportBtn")?.addEventListener("click", () => bridge.apis.library?.startExport());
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

  /** File name stem from the document title, safe for a save dialog. */
  function exportStem(): string {
    return docTitle.replace(/[\\/:*?"<>|]/g, " ").trim() || "未命名";
  }

  /**
   * Turns the composited PNG into a JPEG on a white sheet.
   * JPEG has no alpha, so paper shows through any transparent pixels.
   */
  async function compositeAsJpeg(png: Blob): Promise<Blob> {
    const bitmap = await createImageBitmap(png);
    const scratch = document.createElement("canvas");
    scratch.width = bitmap.width;
    scratch.height = bitmap.height;
    const ctx = scratch.getContext("2d");
    if (!ctx) {
      bitmap.close();
      throw new Error("无法导出 JPG");
    }
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, scratch.width, scratch.height);
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => scratch.toBlob(resolve, "image/jpeg", 0.92));
    if (!blob) throw new Error("无法导出 JPG");
    return blob;
  }

  /**
   * Packs the current snapshot into an `.hcpcan` zip the gallery can open again.
   */
  async function exportHcpcanBlob(): Promise<Blob> {
    await flushPendingHistory();
    if (typeof tiledCore.exportProjectBytes !== "function") {
      throw new Error("当前引擎不能导出工程");
    }
    const exported = await tiledCore.exportProjectBytes();
    const saveCtx = await library.readProjectSaveContext(documentId);
    const packed = await putHcpcanDocumentBytesAsync({
      existingZip: saveCtx.existingZip,
      docId: documentId,
      width: exported.width,
      height: exported.height,
      background: exported.background,
      savedAt: new Date().toISOString(),
      head: exported.head,
      opsBytes: saveCtx.opsBytes,
      hcpdBytes: exported.bytes,
    });
    const finalZip = await syncAudioIntoZip(packed.zip);
    return new Blob([finalZip as BlobPart], { type: "application/octet-stream" });
  }

  /**
   * Downloads the open painting in the format the user picked.
   * The gallery copy is left as it is.
   */
  async function exportDocumentFile(
    format: StillExportFormat | `plugin:${string}`,
    currentFrameOnly = false,
    frame = 1,
  ): Promise<void> {
    const stem = currentFrameOnly ? `${exportStem()}-frame-${frame}` : exportStem();
    const kinds: Record<StillExportFormat, { fileName: string; kind: SaveFileKind; label: string }> = {
      png: { fileName: `${stem}.png`, kind: { description: "PNG", mime: "image/png", extension: ".png" }, label: "PNG" },
      jpg: { fileName: `${stem}.jpg`, kind: { description: "JPEG", mime: "image/jpeg", extension: ".jpg" }, label: "JPG" },
      hcpcan: {
        fileName: `${stem}.hcpcan`,
        kind: { description: "HCP 工程", mime: "application/octet-stream", extension: ".hcpcan" },
        label: "HCPCAN",
      },
      psd: {
        fileName: `${stem}.psd`,
        kind: { description: "Photoshop PSD", mime: "image/vnd.adobe.photoshop", extension: ".psd" },
        label: "PSD",
      },
    };
    if (format.startsWith("plugin:")) {
      const [, pluginId, exporterId] = format.split(":");
      const exported = JSON.parse(
        await pluginCall({
          op: "export",
          pluginId: pluginId ?? "",
          exporterId: exporterId ?? "",
        }),
      ) as { ok?: boolean; bytes?: number[]; error?: string };
      if (!exported.ok) throw new Error(exported.error || "插件导出失败");
      const extension = pluginExporters().find((item) => item.id === exporterId)?.extensions[0] ?? "bin";
      const blob = new Blob([new Uint8Array(exported.bytes ?? [])], { type: "application/octet-stream" });
      const saved = await saveBlobAs(blob, `${stem}.${extension}`, {
        description: extension.toUpperCase(),
        mime: "application/octet-stream",
        extension: `.${extension}`,
      });
      if (saved) notify(`已导出 .${extension}`, "success");
      return;
    }
    const animation = animationSnapshot();
    const zipFrames =
      Boolean(animation?.animation) && (format === "png" || format === "jpg") && !currentFrameOnly;
    const spec = zipFrames
      ? {
          fileName: `${exportStem()}-frames.zip`,
          kind: { description: "ZIP", mime: "application/zip", extension: ".zip" },
          label: format === "jpg" ? "JPG 序列" : "PNG 序列",
        }
      : kinds[format as StillExportFormat];
    let blob: Blob;
    if (format === "png") {
      blob = await engine.exportComposite();
    } else if (format === "jpg") {
      blob = await compositeAsJpeg(await engine.exportComposite());
    } else if (format === "hcpcan") {
      blob = await exportHcpcanBlob();
    } else {
      if (!engine.exportPsd) {
        notify("当前引擎不能导出 PSD", "info");
        return;
      }
      const bytes = await engine.exportPsd();
      blob = new Blob([bytes as BlobPart], { type: spec.kind.mime });
    }
    const saved = await saveBlobAs(blob, spec.fileName, spec.kind);
    if (saved) notify(`已导出 ${spec.label}`, "success");
  }

  /**
   * Reads `.hcpcan` history, opens the export dialog, encodes a video, and saves it.
   * Shows a Chinese tip when there are no replayable strokes.
   */
  async function exportTimelapse(): Promise<void> {
    const lines = await library.readHistory(documentId);
    const strokeCount = countReplayableStrokes(lines);
    if (strokeCount <= 0) {
      notify("没有可回放的笔画，无法导出延时摄影", "info");
      return;
    }
    const settings = await openTimelapseExportDialog({ strokeCount });
    if (!settings) return;
    const progress = openTimelapseProgressDialog();
    try {
      const result = await runTimelapseExport({
        lines,
        width,
        height,
        background: "#ffffff",
        paintingStack: (await tiledCore.paperAlpha?.()) === 0,
        frameCount: settings.frameCount,
        mode: settings.mode,
        rate: settings.rate,
        duration: settings.duration,
        format: settings.format,
        onProgress: (message, ratio) => {
          progress.setProgress(message, ratio);
          if (statusEl) setStatus(`${message} ${Math.round(ratio * 100)}%`);
        },
      });
      progress.setProgress("保存文件…", 1);
      const saved = await saveBlobAs(result.blob, result.fileName);
      if (saved) {
        notify(`已导出 ${result.fileName}`, "success");
      }
    } finally {
      progress.close();
    }
  }

  /**
   * Saves the current document under `doc/{id}/hcpcan` and refreshes the 256px thumbnail.
   * Uses the zero-base64 binary pipeline + off-main PersistBridge when available.
   */
  async function saveDocument(): Promise<void> {
    await flushPendingHistory();
    await autosave.cancelPendingAndWait();
    if (tiledCore.nativeDirectPersist && library.canSaveNativeProjectDirect()) {
      const savedAt = new Date().toISOString();
      const view = viewport.state();
      const storedAudio = pendingAudioSync === "set" ? animationStoredAudioAsset() : null;
      const audioMode =
        pendingAudioSync === "set" ? (storedAudio ? "set" : "none") : pendingAudioSync;
      const saved = await library.saveNativeProjectDirect({
        docId: documentId,
        title: docTitle,
        background: tiledCore.background || "#ffffff",
        savedAt,
        view,
        audioMode,
        audioAssetPath: storedAudio?.assetPath ?? null,
        audioBytes: storedAudio?.bytes ?? null,
      });
      pendingAudioSync = "none";
      docTitle = saved.title;
      const titleEl = root.querySelector<HTMLElement>("[data-doc-title]");
      if (titleEl) titleEl.textContent = docTitle;
      if (statusEl) setStatus(`已保存 ${docTitle} · ${new Date(saved.updatedAt).toLocaleString("zh-CN")}`);
      await autosave.discard({ alreadyCleared: true });
      packageDirty = false;
      return;
    }
    if (
      typeof tiledCore.exportProjectBytes === "function" &&
      typeof tiledCore.exportThumbBlob === "function"
    ) {
      const [exported, thumbBlob, saveCtx] = await Promise.all([
        tiledCore.exportProjectBytes(),
        tiledCore.exportThumbBlob(256),
        library.readProjectSaveContext(documentId),
      ]);
      const savedAt = new Date().toISOString();
      const view = viewport.state();
      const hcpdBytes = exported.bytes;

      let packed: { zip: Uint8Array; docSha256: string } | null = null;
      const worker = getPersistBridge();
      if (worker) {
        try {
          // Keep a copy only if we need fallback; transfer on the happy path.
          packed = await worker.putProjectZip({
            existingZip: saveCtx.existingZip,
            docId: documentId,
            width: exported.width,
            height: exported.height,
            background: exported.background,
            savedAt,
            head: exported.head,
            opsBytes: saveCtx.opsBytes,
            hcpd: hcpdBytes,
          });
        } catch {
          dropPersistBridge();
          // Re-export once only if worker failed mid-transfer.
          const retry = await tiledCore.exportProjectBytes();
          const retryCtx = await library.readProjectSaveContext(documentId);
          packed = await putHcpcanDocumentBytesAsync({
            existingZip: retryCtx.existingZip,
            docId: documentId,
            width: retry.width,
            height: retry.height,
            background: retry.background,
            savedAt,
            head: retry.head,
            opsBytes: retryCtx.opsBytes,
            hcpdBytes: retry.bytes,
          });
        }
      } else {
        packed = await putHcpcanDocumentBytesAsync({
          existingZip: saveCtx.existingZip,
          docId: documentId,
          width: exported.width,
          height: exported.height,
          background: exported.background,
          savedAt,
          head: exported.head,
          opsBytes: saveCtx.opsBytes,
          hcpdBytes,
        });
      }

      const finalZip = await syncAudioIntoZip(packed.zip);
      const thumbBytes = new Uint8Array(await thumbBlob.arrayBuffer());
      const saved = await library.saveDocumentFast({
        docId: documentId,
        title: docTitle,
        width: exported.width,
        height: exported.height,
        background: exported.background,
        zipBytes: finalZip,
        docSha256: packed.docSha256,
        view,
        thumbBytes,
        savedAt,
      });
      pendingAudioSync = "none";
      docTitle = saved.title;
      const titleEl = root.querySelector<HTMLElement>("[data-doc-title]");
      if (titleEl) titleEl.textContent = docTitle;
      if (statusEl) setStatus(`已保存 ${docTitle} · ${new Date(saved.updatedAt).toLocaleString("zh-CN")}`);
      await autosave.discard({ alreadyCleared: true });
      packageDirty = false;
      return;
    }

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
    packageDirty = false;
  }

  /**
   * Runs `saveDocument` under a blocking progress bar so export stalls are visible.
   */
  async function saveDocumentWithProgress(title = "保存作品"): Promise<void> {
    const progress = openProgressDialog({ title, message: "正在导出…" });
    try {
      progress.setProgress("正在导出画布…", 0.15);
      await yieldForProgressPaint();
      progress.setProgress("正在写入图库…", 0.55);
      await saveDocument();
      progress.setProgress("已保存", 1);
      await yieldForProgressPaint();
    } finally {
      progress.close();
    }
  }

  /**
   * Asks whether to keep unsaved edits, then leaves with a blocking progress bar.
   * Clean documents skip the prompt and only show the return progress.
   */
  async function leaveBoardToGallery(): Promise<void> {
    if (leaveOrSaveBusy) return;
    leaveOrSaveBusy = true;
    try {
      let shouldSave = false;
      if (packageDirty) {
        const choice = await openDialog({
          title: "作品尚未保存",
          message: "返回图库前要保存当前修改吗？不保存会丢掉这次打开后的改动。",
          role: "alertdialog",
          buttons: [
            { label: "取消", value: "cancel" },
            { label: "不保存", value: "discard", danger: true },
            { label: "保存", value: "save", primary: true },
          ],
        }).result;
        if (choice === "cancel" || choice == null) return;
        shouldSave = choice === "save";
        if (choice === "discard") {
          const progress = openProgressDialog({ title: "返回图库", message: "正在丢弃未保存修改…" });
          try {
            progress.setProgress("正在清理草稿…", 0.35);
            await yieldForProgressPaint();
            await autosave.discard();
            const savedHead = openState?.kind === "hcpcan" ? openState.projectHead : 0;
            await library.setHistoryHead(documentId, savedHead ?? 0);
            packageDirty = false;
            progress.setProgress("正在返回图库…", 0.85);
            await yieldForProgressPaint();
          } finally {
            progress.close();
          }
          onCloseToGallery();
          return;
        }
      }

      const progress = openProgressDialog({
        title: "返回图库",
        message: shouldSave ? "正在保存…" : "正在返回…",
      });
      try {
        if (shouldSave) {
          progress.setProgress("正在导出画布…", 0.2);
          await yieldForProgressPaint();
          progress.setProgress("正在写入图库…", 0.6);
          await saveDocument();
        } else {
          progress.setProgress("正在返回图库…", 0.5);
          await yieldForProgressPaint();
        }
        progress.setProgress("完成", 1);
        await yieldForProgressPaint();
      } catch (err) {
        notify(`保存失败：${err instanceof Error ? err.message : String(err)}`, "error");
        return;
      } finally {
        progress.close();
      }
      onCloseToGallery();
    } finally {
      leaveOrSaveBusy = false;
    }
  }
  options.registerLeaveHandler?.(leaveBoardToGallery);

  root.querySelector("#uiToggleBtn")?.addEventListener("click", () => {
    if (browserFullscreenElement()) leaveBoardFullscreen();
    else enterBoardFullscreen();
  });
  root.querySelector("#uiRestoreBtn")?.addEventListener("click", () => setUiHidden(false));
  const stopBrowserFullscreen = onBrowserFullscreenChange(syncBrowserFullscreen);
  /** Paints a pair of drawing-chrome toggles from one remembered feel flag. */
  function syncFeelButtons(on: boolean, ids: string[]): void {
    for (const id of ids) {
      const btn = root.querySelector<HTMLButtonElement>(id);
      if (!btn) continue;
      btn.setAttribute("aria-pressed", on ? "true" : "false");
      btn.classList.toggle("is-on", on);
    }
  }

  /** Keeps both angle-snap buttons pressed, and swaps each lock icon open or shut. */
  function syncAngleSnapButtons(): void {
    const on = feelSettings.angleSnap;
    syncFeelButtons(on, ["#angleSnapBtn", "#mobileAngleSnapBtn"]);
    for (const icon of root.querySelectorAll<HTMLElement>("#angleSnapBtn .angle-snap-icon, #mobileAngleSnapBtn .angle-snap-icon")) {
      setIcon(icon, on ? "lock" : "lock_open");
    }
  }

  let snapRailTimer = 0;
  let snapRailReady = false;

  /** Drops a pending hide so a second toggle can reverse the rail motion. */
  function clearSnapRailTimer(): void {
    if (!snapRailTimer) return;
    window.clearTimeout(snapRailTimer);
    snapRailTimer = 0;
  }

  /** Removes the collapsed angle-snap button from the rail after the height motion. */
  function hideCollapsedSnap(snap: HTMLButtonElement): void {
    snap.hidden = true;
    snap.classList.remove("is-rail-collapsed");
  }

  /** Grays the desktop angle-snap button while hold-to-shape is off, and restores it when hold-to-shape returns. */
  function syncDesktopAngleSnapAvailability(): void {
    const btn = root.querySelector<HTMLButtonElement>("#angleSnapBtn");
    if (!btn) return;
    const available = feelSettings.quickShape;
    btn.classList.toggle("is-unavailable", !available);
    btn.setAttribute("aria-disabled", available ? "false" : "true");
  }

  /** Keeps both quick-shape buttons pressed, grays desktop angle snap when hold-to-shape is off, and animates the rail angle-snap in or out. */
  function syncQuickShapeButtons(): void {
    const on = feelSettings.quickShape;
    syncFeelButtons(on, ["#quickShapeBtn", "#mobileQuickShapeBtn"]);
    syncDesktopAngleSnapAvailability();
    const snap = root.querySelector<HTMLButtonElement>("#mobileAngleSnapBtn");
    if (!snap) return;
    clearSnapRailTimer();
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!snapRailReady || reduce) {
      snap.hidden = !on;
      snap.classList.remove("is-rail-collapsed");
      snapRailReady = true;
      return;
    }
    if (on) {
      snap.hidden = false;
      snap.classList.add("is-rail-collapsed");
      void snap.offsetHeight;
      requestAnimationFrame(() => {
        if (feelSettings.quickShape) snap.classList.remove("is-rail-collapsed");
      });
      return;
    }
    snap.hidden = false;
    snap.classList.add("is-rail-collapsed");
    snapRailTimer = window.setTimeout(() => {
      snapRailTimer = 0;
      if (!feelSettings.quickShape) hideCollapsedSnap(snap);
    }, 220);
  }

  /** Flips angle snap, refreshes the buttons, and shows the new state at the top of the painting stage. Desktop ignores the click while hold-to-shape is off. */
  function toggleAngleSnap(): void {
    if (!feelSettings.quickShape) return;
    feelSettings.angleSnap = !feelSettings.angleSnap;
    syncAngleSnapButtons();
    notify(feelSettings.angleSnap ? "锁定角度 · 开" : "锁定角度 · 关", "info", "canvas");
  }

  /** Flips hold-to-shape, refreshes the buttons, and shows the new state at the top of the painting stage. */
  function toggleQuickShape(): void {
    feelSettings.quickShape = !feelSettings.quickShape;
    syncQuickShapeButtons();
    notify(feelSettings.quickShape ? "停笔成型 · 开" : "停笔成型 · 关", "info", "canvas");
  }

  syncAngleSnapButtons();
  syncQuickShapeButtons();
  root.querySelector("#angleSnapBtn")?.addEventListener("click", toggleAngleSnap);
  root.querySelector("#mobileAngleSnapBtn")?.addEventListener("click", toggleAngleSnap);
  root.querySelector("#quickShapeBtn")?.addEventListener("click", toggleQuickShape);
  root.querySelector("#mobileQuickShapeBtn")?.addEventListener("click", toggleQuickShape);
  watch(
    () => feelSettings.angleSnap,
    () => syncAngleSnapButtons(),
  );
  watch(
    () => feelSettings.quickShape,
    () => syncQuickShapeButtons(),
  );

  bindHistoryPress("#undoBtn", performUndo);
  bindHistoryPress("#redoBtn", performRedo);
  bindHistoryPress("#mobileUndoBtn", performUndo);
  bindHistoryPress("#mobileRedoBtn", performRedo);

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
      bridge.apis.library?.close();
      bridge.apis.rail?.close();
      if (document.documentElement.dataset.handset === "1") setToolMenu(true);
    } else {
      delete document.documentElement.dataset.layoutEdit;
    }
    // The shelf rows, floating tool tray, and canvas corners all render from this flag.
    bridge.ui.layoutEdit = on;
    setStudioMoreOpen(false);
  }

  // 自定义布局的入口在设置窗口「布局」页（bridge.actions.chrome.setLayoutEdit）。
  // Opening the settings window folds the hamburger menu on the same click.
  root.querySelector("#settingsBtn")?.addEventListener("click", () => {
    setStudioMoreOpen(false);
  });
  const enableAnimationBtn = root.querySelector<HTMLButtonElement>("#enableAnimationBtn");
  /** Desktop still paintings can become animations from the overflow menu. */
  function syncEnableAnimationBtn(): void {
    if (!enableAnimationBtn) return;
    const desktop = document.documentElement.dataset.chrome === "dock";
    enableAnimationBtn.hidden = !desktop || Boolean(animationSnapshot()?.animation);
  }
  syncEnableAnimationBtn();
  /** Keeps the layer list on the layer a timeline cell just selected. */
  function syncLayersFromTimeline(): void {
    syncEnableAnimationBtn();
    const active = animationSnapshot()?.active ?? "";
    if (!active || active === bridge.ui.activeLayerId) return;
    renderLayers();
  }
  onAnimationChange(syncLayersFromTimeline);
  enableAnimationBtn?.addEventListener("click", () => {
    setStudioMoreOpen(false);
    void enableAnimation().then((ok) => {
      if (!ok) notify("不能转为动画", "info");
    });
  });
  root.querySelector("#exportBtn")?.addEventListener("click", () => {
    setStudioMoreOpen(false);
    const snap = animationSnapshot();
    const storedAudio = animationStoredAudioAsset();
    const extra = pluginExporters().map((format) => ({
      id: `plugin:${format.pluginId}:${format.id}` as const,
      label: format.extensions[0] ? `.${format.extensions[0]}` : format.id,
      hint: "插件格式",
    }));
    void openExportFormatDialog(
      snap?.animation
        ? {
            frame: snap.current + 1,
            frameCount: snap.frameCount,
            hasAudio: Boolean(storedAudio),
            hasMarkers: snap.markers.length > 0,
            tags: snap.tags,
          }
        : undefined,
      extra,
    )
      .then((choice) => {
        if (!choice) return undefined;
        if (choice.format === "gif" || choice.format === "mp4" || choice.format === "png-zip") {
          if (!snap?.animation) return undefined;
          const animEngine = engine as typeof engine & {
            animationCommand?: (body: object) => Promise<string>;
            frameThumbAt?: (frame: number, maxSize: number) => Promise<Uint8Array>;
            exportFramePngAt?: (frame: number, transparent?: boolean) => Promise<Uint8Array>;
          };
          if (!animEngine.animationCommand || !animEngine.frameThumbAt) {
            throw new Error("当前引擎不支持导出动画帧");
          }
          const audioForExport =
            choice.format === "mp4" && choice.includeAudio && storedAudio
              ? {
                  bytes: storedAudio.bytes,
                  fileName: storedAudio.meta.fileName,
                  offsetMs: storedAudio.meta.offsetMs,
                  volume: storedAudio.meta.volume,
                }
              : null;
          return exportAnimationFile({
            engine: animEngine as import("./animation/animation-state").AnimationEngine,
            frameCount: snap.frameCount,
            fps: snap.fps,
            maxSize: Math.max(canvas.width || 1024, canvas.height || 1024),
            format: choice.format,
            baseName: (options.documentId || "animation").replace(/[^\w\u4e00-\u9fa5-]+/g, "_"),
            startFrame: choice.startFrame,
            endFrame: choice.endFrame,
            transparentBackground: choice.transparentBackground,
            markers: snap.markers,
            includeMarkersJson: choice.includeMarkersJson,
            audio: audioForExport,
            onProgress: (label) => notify(label, "info"),
          });
        }
        return exportDocumentFile(choice.format, choice.currentFrameOnly, choice.frame);
      })
      .catch((err) => {
        notify(`导出失败：${err instanceof Error ? err.message : String(err)}`, "error");
      });
  });
  root.querySelector("#timelapseExportBtn")?.addEventListener("click", () => {
    setStudioMoreOpen(false);
    void exportTimelapse().catch((err) => {
      notify(`延时摄影失败：${err instanceof Error ? err.message : String(err)}`, "error");
    });
  });

  /** Opens or closes the popup under the three-bar button. */
  studioMoreBtn?.addEventListener("click", (event) => {
    event.stopPropagation();
    setStudioMoreOpen(studioMoreBtn?.getAttribute("aria-expanded") !== "true");
  });

  /**
   * Closes the hamburger menu and the phone tool menu when the pointer lands
   * outside them. Flyout items sit on document.body, so they count as inside.
   */
  const onDocDismissMenus = (event: PointerEvent): void => {
    const target = event.target;
    if (!(target instanceof Node)) return;
    if (
      studioCluster?.classList.contains("is-more-open") &&
      !studioMoreFold?.contains(target) &&
      !studioMoreBtn?.contains(target)
    ) {
      setStudioMoreOpen(false);
    }
    if (document.documentElement.dataset.toolMenu !== "open") return;
    if (document.documentElement.dataset.layoutEdit === "1") return;
    if (
      target instanceof Element &&
      target.closest(".tool-rail-flyout, .brush-library, .brush-params-panel, .chrome-popover")
    ) {
      return;
    }
    const dockLeft = document.getElementById("dockLeft");
    if (dockLeft?.contains(target) || mobileToolBtn?.contains(target)) return;
    setToolMenu(false);
  };
  document.addEventListener("pointerdown", onDocDismissMenus);
  root.querySelector("#saveBtn")?.addEventListener("click", () => {
    if (leaveOrSaveBusy) return;
    leaveOrSaveBusy = true;
    void saveDocumentWithProgress()
      .catch((err) => {
        notify(`保存失败：${err instanceof Error ? err.message : String(err)}`, "error");
      })
      .finally(() => {
        leaveOrSaveBusy = false;
      });
  });
  root.querySelector("#backGalleryBtn")?.addEventListener("click", () => {
    void leaveBoardToGallery().catch((err) => {
      notify(`返回图库失败：${err instanceof Error ? err.message : String(err)}`, "error");
    });
  });
  /**
   * Engine switch: only `core` and `stub` exist now, and the choice lives in the
   * URL so a reload picks it up. `stub` is a deliberate debugging fallback.
   */
  engineSelect?.addEventListener("change", () => {
    const next = engineSelect.value === "stub" ? "stub" : "core";
    const url = new URL(window.location.href);
    url.searchParams.set("engine", next);
    url.searchParams.set("doc", documentId);
    window.location.href = url.toString();
  });

  /** Marks the stage as ready to pan for as long as the hold chord stays down. */
  function beginPanHold(code: string): void {
    panHoldCode = code;
    if (spaceDown) return;
    spaceDown = true;
    stage.classList.add("is-pan-ready");
    brushCursor.setVisible(false);
  }

  /** Ends a keyboard or mouse hold-to-pan. */
  function endPanHold(): void {
    panHoldCode = "";
    if (!spaceDown) return;
    spaceDown = false;
    stage.classList.remove("is-pan-ready");
  }

  /**
   * Runs one shortcut. Wheel zoom stays in `onWheel` so a notch keeps its delta.
   * Tool ids come from `TOOL_BY_SHORTCUT`.
   */
  function runShortcut(id: string, clientX: number, clientY: number): void {
    // Undo/redo handle their own deduplicated plugin gate and 0ms fast-path.
    if (id === "edit.undo") {
      performUndo(id);
      return;
    }
    if (id === "edit.redo") {
      performRedo(id);
      return;
    }
    if (pluginActiveIds.value.length === 0) {
      runShortcutNow(id, clientX, clientY);
      return;
    }
    void pluginCommandBefore(id, pluginActiveIds.value).then((cancelled) => {
      if (!cancelled) runShortcutNow(id, clientX, clientY);
    });
  }

  /** Runs one shortcut after `command.before` subscribers have answered. */
  function runShortcutNow(id: string, clientX: number, clientY: number): void {
    applyShortcutNow(id, clientX, clientY);
    // Undo, redo, and save finish later and announce `command.after` themselves.
    if (id !== "edit.undo" && id !== "edit.redo" && id !== "file.save") pluginCommandAfter(id);
  }

  /** Applies one shortcut. The caller announces `command.after` when the command is done. */
  function applyShortcutNow(id: string, clientX: number, clientY: number): void {
    const toolEntry = TOOL_BY_SHORTCUT[id];
    if (toolEntry) {
      applyEntry(toolEntry);
      return;
    }
    if (id === "file.save") {
      if (leaveOrSaveBusy) return;
      leaveOrSaveBusy = true;
      void saveDocumentWithProgress()
        .catch((err) => {
          notify(`保存失败：${err instanceof Error ? err.message : String(err)}`, "error");
        })
        .finally(() => {
          leaveOrSaveBusy = false;
          pluginCommandAfter(id);
        });
      return;
    }
    if (id === "edit.undo") {
      performUndo(id);
      return;
    }
    if (id === "edit.redo") {
      performRedo(id);
      return;
    }
    if (id === "brush.smaller" || id === "brush.larger") {
      const current = engine.getParams().size;
      const next = id === "brush.smaller" ? current / 1.18 : current * 1.18;
      applySize(String(Math.min(128, Math.max(1, Math.round(next * 100) / 100))));
      return;
    }
    if (id === "view.zoomIn") {
      viewport.zoomBy(1.25);
      noteView();
      return;
    }
    if (id === "view.zoomOut") {
      viewport.zoomBy(1 / 1.25);
      noteView();
      return;
    }
    if (id === "view.fit") {
      if (nativeCanvas) {
        platformHost.fitNativeCanvas();
        return;
      }
      fit();
      noteView();
      return;
    }
    if (id === "view.actual") {
      viewport.setScale(1);
      noteView();
      return;
    }
    if (id === "view.popup") {
      bridge.apis.popup?.openAt(clientX, clientY);
      return;
    }
    if (id === "color.swap") {
      bridge.actions.color?.swap();
      return;
    }
    if (id === "select.all") {
      finishSelectionCommand(engine.selectAll?.());
      return;
    }
    if (id === "select.clear") {
      if (!engine.hasSelection?.()) return;
      finishSelectionCommand(engine.clearSelection?.());
      return;
    }
    if (id === "select.invert") {
      finishSelectionCommand(engine.invertSelection?.());
      return;
    }
    if (id === "edit.copy") {
      if (!engine.hasSelection?.()) return;
      finishSelectionCommand(engine.copySelection?.());
      return;
    }
    if (id === "edit.cut") {
      if (!engine.hasSelection?.()) return;
      if (!engine.cutSelection?.()) return;
      afterEngine(() => {
        layerPixelsDirty = true;
        noteEdit();
        renderLayers();
        selectionOverlay?.sync();
      });
      return;
    }
    if (id === "edit.paste") {
      if (!engine.hasSelectionClipboard?.()) return;
      if (!engine.pasteSelection?.()) return;
      afterEngine(() => {
        layerPixelsDirty = true;
        noteEdit();
        renderLayers();
        selectionOverlay?.sync();
      });
      return;
    }
    if (id === "layer.add") {
      runLayerAction("add");
      return;
    }
    if (id === "layer.mergeDown") {
      const merged = engine.mergeLayerDown(engine.activeLayerId());
      const remote = (engine as { runtimeNote?: string }).runtimeNote === "后台";
      if (!merged && !remote) {
        notify("下方没有可合并的图层（组不能作为合并目标）", "info");
      } else {
        afterEngine(() => {
          noteEdit();
          renderLayers();
        });
      }
      return;
    }
    if (id === "layer.delete") runLayerAction("delete");
    if (id === "animation.prev" || id === "animation.next") {
      void stepAnimationFrame(id === "animation.next" ? 1 : -1);
    }
  }

  /**
   * Moves the selected frame by one step and stops at the first or last frame.
   * Playback stops, the same way the frame menu changes the current frame.
   */
  async function stepAnimationFrame(delta: number): Promise<void> {
    const snap = animationSnapshot();
    if (!snap?.animation) return;
    const last = Math.max(0, snap.frameCount - 1);
    const next = Math.min(last, Math.max(0, snap.current + delta));
    await selectAnimationCell(next);
  }

  /** Key chords from the shortcut map. Undo and redo still work inside text fields. */
  const onKey = (event: KeyboardEvent) => {
    if (document.documentElement.dataset.layoutEdit === "1") {
      if (event.key === "Escape") setLayoutEdit(false);
      event.preventDefault();
      return;
    }
    const chord = chordFromKeyboardEvent(event);
    if (!chord) return;
    const action = findShortcut(chord);
    if (!action) {
      const pluginCommand = pluginShortcutFor(chord);
      if (!pluginCommand || isTextTarget(event.target)) return;
      event.preventDefault();
      // `runPluginCommand` already asks `command.before`. Asking here would deliver it twice.
      void runPluginCommand(pluginCommand.pluginId, pluginCommand.id);
      return;
    }
    if (action.kind === "wheel") return;
    if (isTextTarget(event.target) && action.id !== "edit.undo" && action.id !== "edit.redo") return;
    if (action.id === "animation.prev" || action.id === "animation.next") {
      if (document.documentElement.dataset.chrome !== "dock" || !animationSnapshot()?.animation) return;
    }
    if (action.kind === "hold") {
      if (!event.repeat) beginPanHold(event.code);
      event.preventDefault();
      return;
    }
    event.preventDefault();
    runShortcut(action.id, lastPointer.x, lastPointer.y);
  };

  /** Releasing the hold chord ends pan readiness; a blur does too. */
  const onKeyUp = (event: KeyboardEvent) => {
    if (!panHoldCode || event.code !== panHoldCode) return;
    endPanHold();
  };
  const onBlur = () => {
    if (!spaceDown) return;
    endPanHold();
  };

  /**
   * Left/right button chords. A plain left click with no binding still paints.
   * Zoom-tool right-click keeps zooming out; the palette opens from contextmenu.
   */
  const onShortcutPointerDown = (event: PointerEvent) => {
    if (event.pointerType === "touch") return;
    const chord = chordFromMouseEvent(event);
    if (!chord) return;
    const action = findShortcut(chord);
    if (!action || action.kind === "wheel") return;
    if (action.kind === "hold") {
      beginPanHold(`mouse-${chord.button}`);
      return;
    }
    // Right button opens from contextmenu so a second click can move the palette.
    if (action.id === "view.popup" && event.button === 2) return;
    event.preventDefault();
    event.stopPropagation();
    runShortcut(action.id, event.clientX, event.clientY);
  };

  /** Releases a mouse-button hold-to-pan. */
  const onShortcutPointerUp = (event: PointerEvent) => {
    if (panHoldCode !== `mouse-${event.button}`) return;
    endPanHold();
  };

  /** Hides the browser menu on the canvas and opens the palette when that chord is the right button. */
  const onStageContextMenu = (event: MouseEvent) => {
    if (!stage.contains(event.target as Node)) return;
    event.preventDefault();
    const chord = chordFromMouseEvent(event);
    const action = chord ? findShortcut(chord) : null;
    if (action?.id !== "view.popup") return;
    bridge.apis.popup?.close();
    runShortcut(action.id, event.clientX, event.clientY);
  };

  /** Coalesces back-to-back plugin document notifications (e.g. commit + pointer up) into one refresh. */
  let pluginDocRefreshRaf = 0;
  let pluginDocRefreshUndo = false;
  const runPluginDocumentRefresh = (): void => {
    pluginDocRefreshRaf = 0;
    const undo = pluginDocRefreshUndo;
    pluginDocRefreshUndo = false;
    const refresh = (engine as { refreshAfterPlugin?: () => Promise<void> }).refreshAfterPlugin;
    void refresh?.call(engine).then(() => {
      renderLayers({ thumbs: true });
      noteEdit(undo);
    });
  };

  /** Redraws after a plugin command changed the painting worker document. */
  const onPluginDocument = (event: Event) => {
    const detail = (event as CustomEvent<{ undo?: boolean; live?: boolean }>).detail;
    const undo = Boolean(detail?.undo);
    const live = Boolean(detail?.live);
    if (live) {
      const pull = (engine as { pullLivePluginFrame?: () => Promise<void>; refreshAfterPlugin?: () => Promise<void> });
      void (pull.pullLivePluginFrame ?? pull.refreshAfterPlugin)?.call(engine);
      return;
    }
    pluginDocRefreshUndo = pluginDocRefreshUndo || undo;
    if (pluginDocRefreshRaf) return;
    pluginDocRefreshRaf = window.requestAnimationFrame(runPluginDocumentRefresh);
  };
  window.addEventListener("hcp-plugin-document", onPluginDocument);
  bindPluginBoard({
    style: () => boardPluginStyle(),
    selectTool: (pluginId, toolId) => {
      selectPluginTool(pluginId, toolId);
      notePluginTool();
    },
    documentMeta: () => ({
      id: documentId,
      title: docTitle,
      modified: packageDirty,
      pluginName: (pluginId) => pluginNames.value[pluginId] ?? pluginId,
    }),
  });
  bindPluginCommandGate((commandId) => pluginCommandBefore(commandId, pluginActiveIds.value));
  bindPluginEventIds(() => pluginActiveIds.value);
  pluginNotedLayer = engine.activeLayerId();
  pluginNotedSelection = JSON.stringify(engine.selectionBounds?.() ?? null);
  pluginNotedTool = "";
  notePluginTool();
  pluginEventSoon(pluginActiveIds.value, "document.activated", { id: documentId });
  bindPluginInput({
    width,
    height,
    pressure: (sample) => sample.pressure ?? 0.5,
    isEraser: () => engine.getParams().tool === "eraser",
    brushInfo: () => {
      const params = engine.getParams();
      return { id: params.presetId ?? params.tool, size: params.size };
    },
  });
  bindPluginGallery(boardGalleryHooks());
  setSamplePlugins([...pluginSampleIds.value]);
  const syncNativePluginPointerMode = () => {
    setSamplePlugins([...pluginSampleIds.value]);
    if (nativeCanvas) {
      platformHost.setNativePluginPointerMode(
        activePluginTool.value != null,
        pluginSampleIds.value.length > 0,
      );
    }
  };
  syncNativePluginPointerMode();
  const unwatchPluginPointerMode = watch(
    () => [activePluginTool.value, pluginSampleIds.value.length] as const,
    () => {
      syncNativePluginPointerMode();
    },
  );
  const stopNativePluginSample = nativeCanvas
    ? platformHost.onNativePluginPointerSample((raw) => {
        const phase =
          raw.phaseCode === 0
            ? "down"
            : raw.phaseCode === 1
              ? "move"
              : raw.phaseCode === 2
                ? "up"
                : "cancel";
        const pointerType =
          raw.kindCode === 0 || raw.kindCode === 1
            ? "pen"
            : raw.kindCode === 2
              ? "touch"
              : "mouse";
        const sample = {
          x: raw.normX,
          y: raw.normY,
          pressure: raw.pressure,
          tiltX: raw.xtilt * 90,
          tiltY: raw.ytilt * 90,
          time: raw.timeMs,
          pointerType,
        } as const;
        if (pluginToolActive()) {
          sendPluginPointer(phase, sample);
        }
        offerStrokeSamples(phase, [sample]);
      })
    : null;

  window.addEventListener("keydown", onKey);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", onBlur);
  stage.addEventListener("pointerdown", () => {
    stopAnimationPlayback();
    void refreshAnimation();
  }, true);
  stage.addEventListener("pointerdown", onShortcutPointerDown, true);
  stage.addEventListener("pointerup", onShortcutPointerUp, true);
  stage.addEventListener("pointercancel", onShortcutPointerUp, true);
  stage.addEventListener("contextmenu", onStageContextMenu, true);

  // Window resizes refit the layout; coalesced to one rAF and skipped when stage
  // dimensions and chrome did not actually change (prevents resume double work).
  const applyResize = () => {
    resizeRaf = 0;
    const key = `${stage.clientWidth}x${stage.clientHeight}|${document.documentElement.dataset.chrome ?? ""}`;
    if (key === lastResizeKey) return;
    lastResizeKey = key;
    engine.resizeToStage(stage);
    if (nativeCanvas && lastNativeViewport) {
      syncViewportFromNative(lastNativeViewport);
    } else {
      viewport.refreshBase();
    }
    tileViewport?.invalidateLayout();
    edgeSliders?.place();
    selectionOverlay?.sync();
    safeAreaOverlay?.sync();
  };
  const onResize = () => {
    if (resizeRaf) return;
    resizeRaf = requestAnimationFrame(applyResize);
  };
  const onVisibilityChange = () => {
    if (document.visibilityState === "hidden") {
      stopAnimationPlayback();
      cancelLayerThumbIdle();
      void flushPendingHistory()
        .then(() => autosave.flush())
        .catch(() => {
          /* best-effort flush before mobile suspend */
        });
      return;
    }
    // Foreground resume: let the first frames stay interactive before idle jobs run.
    resumeQuietUntil = performance.now() + 250;
    if (tileViewport?.isActive()) {
      tileViewport.invalidateLayout();
    }
  };
  const onPageHide = () => {
    stopAnimationPlayback();
    void flushPendingHistory()
      .then(() => autosave.flush())
      .catch(() => {
        /* best-effort flush when the page is closing */
      });
  };
  window.addEventListener("resize", onResize);
  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("pagehide", onPageHide);
  // Crossing the narrow threshold changes the stage width without a second resize.
  const unwatchChrome = watchChrome(() => {
    applyToolbarLayout({
      placement: bridge.ui.toolbarPlacement,
      topDirection: bridge.ui.topToolbarDirection,
    });
    onResize();
  });

  await (engine as { whenIdle?: () => Promise<void> }).whenIdle?.();
  syncToolbarFromEngine();
  if (nativeCanvas) {
    engine.resizeToStage(stage);
    if (lastNativeViewport) {
      syncViewportFromNative(lastNativeViewport);
    } else {
      platformHost.fitNativeCanvas();
    }
  } else {
    fit();
    if (savedView) viewport.restore(savedView);
  }
  lastResizeKey = `${stage.clientWidth}x${stage.clientHeight}|${document.documentElement.dataset.chrome ?? ""}`;

  return () => {
    options.registerLeaveHandler?.(null);
    stopNativeStrokeBegan?.();
    stopNativeEdit?.();
    stopNativeViewport?.();
    stopNativeColorPicked?.();
    stopNativeTouchGesture?.();
    stopNativePluginSample?.();
    unwatchPluginPointerMode();
    if (nativeCanvas) {
      platformHost.setNativePluginPointerMode(false, false);
    }
    clearNativePendingTap();
    unwatchRotationSnap?.();
    if (nativeCanvas) {
      void platformHost.setNativeCanvasActive(false);
    }
    stopAnimationPlayback();
    onAnimationAudioAssetChange(null);
    void bindAnimationEngine(null);
    paintDodge.end();
    if (deferredPreviewTimer) window.clearTimeout(deferredPreviewTimer);
    engineWithBlit.setBrushBlitListener?.(null);
    wetOverlay.destroy();
    canvasPointer?.destroy();
    quickShapeEdit?.destroy();
    selectionOverlay?.destroy();
    stopSymmetryListen?.();
    stopSymmetryListen = null;
    symmetryOverlay?.destroy();
    symmetryOverlay = null;
    safeAreaOverlay?.destroy();
    safeAreaOverlay = null;
    resetSymmetry();
    unmountDocks();
    stopProximityHide();
    document.removeEventListener("pointerdown", onDocDismissMenus);
    window.removeEventListener("keydown", onKey);
    window.removeEventListener("keyup", onKeyUp);
    window.removeEventListener("blur", onBlur);
    stage.removeEventListener("pointerdown", onShortcutPointerDown, true);
    stage.removeEventListener("pointerup", onShortcutPointerUp, true);
    stage.removeEventListener("pointercancel", onShortcutPointerUp, true);
    stage.removeEventListener("contextmenu", onStageContextMenu, true);
    window.removeEventListener("resize", onResize);
    window.removeEventListener(BOARD_POPOVER_OPEN_EVENT, onPeerPopoverOpen);
    window.removeEventListener(CANVAS_SAMPLING_EVENT, onCanvasSampling);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("pagehide", onPageHide);
    stopBrowserFullscreen();
    unwatchChrome();
    unwatchFeel?.();
    canvas.removeEventListener("pointermove", onCursorMove);
    canvas.removeEventListener("pointerleave", onCursorLeave);
    tileCanvas?.removeEventListener("pointermove", onCursorMove);
    tileCanvas?.removeEventListener("pointerleave", onCursorLeave);
    stage.removeEventListener("wheel", onWheel);
    gestures.destroy();
    brushCursor.destroy();
    viewport.destroy();
    tileViewport?.destroy();
    tiledCore.attachTileViewport?.(null);
    edgeSliders?.close();
    if (resizeRaf) cancelAnimationFrame(resizeRaf);
    resizeRaf = 0;
    if (sizeUiRaf) cancelAnimationFrame(sizeUiRaf);
    pendingSizeUi = null;
    if (opacityUiRaf) cancelAnimationFrame(opacityUiRaf);
    pendingOpacityUi = null;
    if (colorUiRaf) cancelAnimationFrame(colorUiRaf);
    pendingColorSnap = null;
    if (toolbarSyncRaf) cancelAnimationFrame(toolbarSyncRaf);
    toolbarSyncRaf = 0;
    if (toolSwitchSyncRaf) cancelAnimationFrame(toolSwitchSyncRaf);
    toolSwitchSyncRaf = 0;
    cancelLayerThumbIdle();
    colorPair.persistNow();
    delete document.documentElement.dataset.layoutEdit;
    onAnimationEdit(null);
    autosave.destroy();
    dropPersistBridge();
    for (const preview of sizePreviews) preview.destroy();
    if (pluginDocRefreshRaf) cancelAnimationFrame(pluginDocRefreshRaf);
    pluginDocRefreshRaf = 0;
    pluginDocRefreshUndo = false;
    window.removeEventListener("hcp-plugin-document", onPluginDocument);
    bindPluginPaint(null);
    bindPluginBoard(null);
    bindPluginCommandGate(null);
    bindPluginEventIds(null);
    bindPluginGallery(null);
    bindPluginInput(null);
    cancelPluginPointer();
    clearPluginTool();
    engine.destroy();
  };
}
