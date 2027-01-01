// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Web shell for the Rust still-image core.
 * Pointer samples go to wasm; the canvas only receives the composited RGBA frame.
 */

import type {
  BrushCapabilities,
  BrushParams,
  BrushTool,
  DocumentSnapshot,
  LayerBlendMode,
  LayerInfo,
  LayerSnapshot,
  LayerTagColor,
  PointerSample,
  SelectionLoop,
  SelectionMode,
  WebBrushEngine,
  WebBrushEngineOptions,
} from "@hcp/brush-api";
import { DEFAULT_BRUSH_PARAMS, isLayerBlendMode } from "@hcp/brush-api";
import { initGalleryCore } from "@hcp/gallery";
import { bindPluginPaint } from "../plugins/plugin-bridge";
import { PRESSURE_GAIN_MAX, clampMappedPressure } from "../canvas/pressure-settings";
import type { EngineFeelConfig } from "../canvas/feel-settings";
import { enginePresetId } from "../tools/tool-set";
import {
  core_document_export,
  core_export_psd,
  core_export_composite,
  core_export_frame_at,
  core_export_frame_at_transparent,
  core_document_export_draft,
  core_document_import,
  core_dirty_rects,
  core_frame,
  core_frame_rect,
  core_frame_thumb,
  core_layer,
  core_plugin_doc,
  core_layer_rgba,
  core_layer_thumb,
  core_load_rgba,
  core_open,
  core_open_animation,
  core_open_painting,
  core_animation,
  core_frame_thumb_at,
  core_cel_thumb_at,
  core_paper_alpha,
  core_paper_hex,
  core_set_brush,
  core_set_feel,
  core_set_ink_wetness,
  core_set_tolerance,
  core_set_sample_all_layers,
  core_set_selection_mode,
  core_set_view_rotation,
  core_update_open_shape_style,
  core_picked,
  core_redo,
  core_selection_clear,
  core_selection_clipboard,
  core_selection_copy,
  core_selection_cut,
  core_selection_info,
  core_selection_invert,
  core_selection_mask,
  core_selection_paste,
  core_selection_all,
  core_selection_outline,
  core_selection_polygon,
  core_stroke,
  core_stroke_batch,
  core_quick_shape_hold,
  core_quick_shape_drag,
  core_quick_shape_cancel,
  core_quick_shape_commit,
  core_quick_shape_perfect,
  core_quick_shape_snapshot,
  core_quick_shape_apply,
  core_undo,
  core_undo_label,
  core_history_state,
  core_bump_next_rev,
  core_peek_spill_chunk,
  core_confirm_spill_chunk,
  core_restore_spill_chunk,
  file_hcpcan_read_document_bytes,
  view_command,
} from "../../../../packages/gallery/src/wasm/hcp_wasm.js";
import { PaintBridge } from "./paint-bridge";
import { animationPlaybackBlocksPaint } from "../animation/animation-state";
import type { TileFetchResult, TileViewportHandle } from "../canvas/tile-viewport";

/** Move samples one batch can carry before it flushes mid-frame. */
const MOVE_CAPACITY = 1024;

/** Engine-private stroke entry that carries the `HCPD` undo blob. */
type CoreHistoryStroke = { kind: "core-history-v1"; data: string };

/** One document-pixel sample stored on a stroke line. */
type RecordedSample = { x: number; y: number; pressure: number };

/** Pixels a brush sample changed, in document space. */
type DirtyRect = { x: number; y: number; width: number; height: number };

/** Stroke handed to the history log when the pen lifts. */
export type RecordedStroke = {
  tool: BrushTool;
  color: string;
  color2?: string;
  size: number;
  opacity?: number;
  filled?: boolean;
  tolerance?: number;
  sampleAllLayers?: boolean;
  maskEditing?: boolean;
  /** Engine preset key active for this stroke (`.myb` name). */
  presetId?: string;
  seed: number;
  layerId: string;
  samples: RecordedSample[];
};

/** Document history cursor shared with the gallery oplog. */
export type HistoryState = {
  rev: number;
  parent: number;
  nextRev: number;
  undoDepth: number;
  totalUndoDepth: number;
  redoDepth: number;
  undoLabel: string;
  pendingSpillSteps: number;
  spilledChunks: number;
  needsSpillLoad: number | null;
};

/** One encoded cold undo spill chunk returned by `peekSpillChunk`. */
export type PackedSpillChunk = {
  chunkId: number;
  stepCount: number;
  firstRev: number;
  lastRev: number;
  bytes: Uint8Array;
};

type LayerRow = {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
  kind?: string;
  parentId?: string;
  blend?: string;
  maskEnabled?: boolean;
  alphaLock?: boolean;
  clipping?: boolean;
  reference?: boolean;
  tagColor?: number;
  excludeFromExport?: boolean;
};

/** Layer filter preview payload forwarded to `Session::layer`. */
export type LayerFilterPayload =
  | { filter: "hsl"; hue: number; saturation: number; lightness: number }
  | { filter: "colorBalance"; red: number; green: number; blue: number }
  | { filter: "blur"; radius: number }
  | {
      filter: "edge";
      mode: "stroke" | "watercolor";
      width: number;
      strength: number;
      hardness: number;
      color: [number, number, number, number];
    };

/**
 * Creates the default engine. Ink vendor is not imported on this path.
 * Brush dabs land in the Rust core via hokusai; the canvas only presents frames.
 */
export async function createCoreBrushEngine(options: WebBrushEngineOptions): Promise<WebBrushEngine> {
  await initGalleryCore();
  // Paint Session lives in the worker so dab and composite stay off the UI thread.
  // Gallery wasm (files, view math) stays on the main module and is a different instance.
  let bridge: PaintBridge | null = null;
  try {
    bridge = await PaintBridge.create();
  } catch {
    bridge = null;
  }
  // Class body is hoisted for `new`; ESLint still flags the factory line — not a let TDZ risk.
  // eslint-disable-next-line @typescript-eslint/no-use-before-define -- see above
  const engine = new CoreBrushEngine(options, bridge);
  bindPluginPaint((body) => engine.handlePluginPaint(body as Record<string, unknown>));
  if (bridge) {
    try {
      await engine.bootRemote(Boolean(options.deferInitialFrame));
    } catch {
      bridge.destroy();
      engine.useMainThread(Boolean(options.deferInitialFrame));
    }
  }
  return engine;
}

type LayerAnswer = { ok: boolean; active: string; layers: LayerRow[] };

type Presented = {
  rects?: number[];
  pixels?: Uint8Array;
  fullFrame?: Uint8Array;
  selection?: string;
  selectionMask?: Uint8Array;
  selectionOutline?: string;
  layers?: string;
  undoLabel?: string;
  historyState?: string;
};

type HistoryResult = Presented & { moved: number };

class CoreBrushEngine implements WebBrushEngine {
  readonly id = "core";
  /** Shown in the status line: where dab work runs. */
  runtimeNote = "主线程";

  private remote: PaintBridge | null;
  private tileViewport: TileViewportHandle | null = null;
  private chain: Promise<void> = Promise.resolve();
  private layerCache: LayerAnswer = { ok: true, active: "", layers: [] };
  private selectionCache: SelectionInfo = { active: false };
  /** Worker-side clipboard flag. Main-thread mode reads wasm directly. */
  private clipboardCache = false;
  private maskCache: Uint8Array | null = null;
  /** Boundary loops of the current selection, derived from the mask in Rust. */
  private outlineCache: SelectionLoop[] | null = null;
  /** Last selection mode sent to the paint session. */
  private appliedSelectionMode: SelectionMode = "replace";
  private thumbUrl: { id: string; url: string } | null = null;
  /** True while one remote `strokeBatch` is in flight; later moves stay queued. */
  private brushBatchBusy = false;
  private paper: [number, number, number] = [255, 255, 255];
  /** New paintings open with a transparent substrate and a white fill layer. */
  private paintingStack = false;
  private animationStack = false;
  /** Onion preview must use a full composite, not tile uploads. */
  private onionPreview = false;
  private undoLabel = "";
  /** Latest historyState piggybacked on a `strokeBatch` containing `Phase::End`. */
  private cachedHistoryRaw: string | null = null;
  /** True when a plugin document op changed composite pixels outside dirty-rect blits. */
  private pluginRefreshCanvasPending = false;
  /** Optional listener invoked immediately after authoritative brush pixels blit. */
  private onBrushBlit: (() => void) | null = null;

  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  /** Document size in pixels. Import can replace it when the package differs. */
  private width: number;
  private height: number;
  private params: BrushParams = { ...DEFAULT_BRUSH_PARAMS };
  /** Last tolerance sent to the paint session. `-1` forces the next push. */
  private appliedTolerance = -1;
  /** Last sample mode sent to the paint session. `null` forces the next push. */
  private appliedSampleAllLayers: boolean | null = null;
  private painting = false;
  private maskEditing = false;
  /** Previous paint sample in document pixels, for gap fill on sparse devices. */
  private brushFrom: { x: number; y: number; pressure: number; tiltX: number; tiltY: number; time: number } | null =
    null;
  private lastMs = 0;
  private usingBrush = false;
  private openSamples: RecordedSample[] | null = null;
  private strokeSeed = 0;
  private strokeLayerId = "";
  private finishedStroke: RecordedStroke | null = null;
  private layerRecords: object[] = [];
  /** Main-thread fallback: one dab/upload per frame. Remote brush skips this wait. */
  private presentFrame: number | null = null;
  /**
   * Rectangles the core reported since the last present. The core hands back
   * bands (one per dirty tile row), so a stroke presents exactly what it
   * touched instead of a whole frame. Edits that can repaint anywhere (undo,
   * layer ops) call `present()` directly instead of queueing rects.
   */
  private pendingRects: DirtyRect[] = [];
  /** Reused host buffers so thick strokes do not allocate a full frame every tick. */
  private frameScratch: Uint8ClampedArray | null = null;
  private frameImage: ImageData | null = null;
  private rectScratch: Uint8ClampedArray | null = null;
  private rectImage: ImageData | null = null;
  /** Capacity of `rectImage`. Grows to the largest dirty rect and never shrinks. */
  private rectCapW = 0;
  private rectCapH = 0;
  private thumbCanvas: HTMLCanvasElement | null = null;
  /**
   * Move samples buffered for the next `core_stroke_batch`. These live in
   * preallocated lanes and are appended, not replaced: a single pointer event
   * carries many coalesced points, and keeping only the newest turned fast
   * strokes into chords.
   */
  private moveCoords = new Float32Array(MOVE_CAPACITY * 7);
  private movePhases = new Uint8Array(MOVE_CAPACITY);
  private moveColors = new Uint8Array(MOVE_CAPACITY * 4);
  private moveTools = new Uint8Array(MOVE_CAPACITY);
  private moveFlags = new Uint8Array(MOVE_CAPACITY);
  private moveCount = 0;
  /** Last queued sample, so a duplicate point costs no wasm work. */
  private lastQueued: { x: number; y: number; time: number } | null = null;
  /** Latest un-sent drag-preview endpoint for line/rect/ellipse/gradient (latest-wins). */
  private pendingShapeMove: PointerSample | null = null;
  /** True while one remote shape-preview RPC is in flight in the paint worker. */
  private shapeMoveInFlight = false;
  /** Preset id last accepted by `core_set_brush`, so a repeat selection is free. */
  private appliedPreset = "";
  /** Feel config last pushed to `core_set_feel` (re-applied after session replace). */
  private feelConfig: EngineFeelConfig = {
    posSmoothing: 0,
    pressureSmoothing: 0,
    startTaper: 0,
    endTaper: 0,
  };
  private feelApplied = false;
  /** Last pressure sent during the open stroke, used as fallback on non-pen release. */
  private lastStrokePressure = 0.5;
  /** True while a finished line/rect/ellipse tool stroke stays open awaiting post-lift handle edits or commit. */
  private toolShapeEditing = false;
  /** View rotation (clockwise radians) last sent to the core session. */
  private appliedViewRotation = 0;

  /**
   * Binds the host canvas to a new Rust document and paints the blank paper.
   */
  constructor(options: WebBrushEngineOptions, remote: PaintBridge | null = null) {
    this.remote = remote;
    this.runtimeNote = remote ? "后台" : "主线程";
    this.canvas = options.canvas;
    // Prefer GPU-friendly default alpha. willReadFrequently was dropped because
    // it forces a CPU surface and stalls mobile; alpha:false broke some tablet
    // Safari putImageData presentations, so leave alpha at the browser default.
    const ctx = options.canvas.getContext("2d", { colorSpace: "srgb" });
    if (!ctx) throw new Error("core engine requires a 2d canvas context");
    this.ctx = ctx;
    this.width = options.width || 1920;
    this.height = options.height || 1080;
    this.paper = parseHex(options.background || "#ffffff");
    this.paintingStack = Boolean(options.paintingStack);
    this.animationStack = Boolean(options.animationStack);
    this.canvas.width = this.width;
    this.canvas.height = this.height;
    if (!remote) {
      if (!this.openSession()) {
        throw new Error("无法打开 Rust 画布");
      }
      this.pushTolerance();
      this.appliedSampleAllLayers = null;
      this.pushSampleMode();
      this.appliedSelectionMode = "replace";
      if (this.appliedViewRotation !== 0) core_set_view_rotation(this.appliedViewRotation);
      if (!options.deferInitialFrame) this.present();
    }
  }

  /**
   * Opens the worker document after the factory has a live bridge.
   * Main-thread wasm is not given a second Session.
   */
  async bootRemote(deferInitialFrame = false): Promise<void> {
    const opened = await this.post({
      op: "open",
      width: this.width,
      height: this.height,
      red: this.paper[0],
      green: this.paper[1],
      blue: this.paper[2],
      painting: this.paintingStack,
      animation: this.animationStack,
    });
    if (!opened) throw new Error("无法打开 Rust 画布");
    await this.pushTolerance(true);
    this.appliedSampleAllLayers = null;
    await this.pushSampleMode(true);
    this.appliedSelectionMode = "replace";
    if (this.appliedViewRotation !== 0) {
      await this.post({ op: "setViewRotation", rotationRad: this.appliedViewRotation });
    }
    if (this.feelApplied) await this.pushFeel(true);
    await this.refreshLayerCache();
    await this.refreshUndoLabel();
    if (!deferInitialFrame) await this.pullFrame();
  }

  /** Opens the main-thread session as a new painting or as the legacy opaque blank. */
  private openSession(): boolean {
    const open = this.animationStack ? core_open_animation : this.paintingStack ? core_open_painting : core_open;
    return open(this.width, this.height, this.paper[0], this.paper[1], this.paper[2]);
  }

  /**
   * Paper alpha of the open document. `0` means the substrate is transparent,
   * so hiding the white fill shows the checkerboard and PNG export keeps alpha.
   */
  async paperAlpha(): Promise<number> {
    if (this.remote) {
      const alpha = await this.post({ op: "paperAlpha" });
      return typeof alpha === "number" ? alpha : 255;
    }
    return core_paper_alpha();
  }

  /** Registers a callback invoked right after authoritative brush pixels blit to canvas. */
  setBrushBlitListener(handler: (() => void) | null): void {
    this.onBrushBlit = handler;
  }

  /** Remembers the worker undo name so the toolbar does not read the empty main Session. */
  private async refreshUndoLabel(): Promise<void> {
    this.cachedHistoryRaw = null;
    this.undoLabel = String((await this.post({ op: "undoLabel" })) ?? "");
  }

  /** Drops a failed worker and opens the document on the main-thread Session. */
  useMainThread(deferInitialFrame = false): void {
    this.remote = null;
    this.runtimeNote = "主线程";
    if (!this.openSession()) {
      throw new Error("无法打开 Rust 画布");
    }
    this.pushTolerance();
    this.appliedSampleAllLayers = null;
    this.pushSampleMode();
    this.appliedSelectionMode = "replace";
    if (this.appliedViewRotation !== 0) core_set_view_rotation(this.appliedViewRotation);
    if (this.feelApplied) void this.pushFeel();
    if (!deferInitialFrame) this.present();
  }

  /**
   * Pushes stroke feel knobs (position smoothing, pressure smoothing, taper) into
   * the Rust brush session. Values are normalized into `0..=1`.
   */
  setFeel(config: EngineFeelConfig): void {
    const wetness =
      typeof config.inkWetness === "number" && Number.isFinite(config.inkWetness)
        ? Math.max(-1, Math.min(1, config.inkWetness))
        : 0;
    const next: EngineFeelConfig = {
      posSmoothing: clampUnit(config.posSmoothing),
      pressureSmoothing: clampUnit(config.pressureSmoothing),
      startTaper: clampUnit(config.startTaper),
      endTaper: clampUnit(config.endTaper),
      inkWetness: wetness,
    };
    if (
      this.feelApplied &&
      next.posSmoothing === this.feelConfig.posSmoothing &&
      next.pressureSmoothing === this.feelConfig.pressureSmoothing &&
      next.startTaper === this.feelConfig.startTaper &&
      next.endTaper === this.feelConfig.endTaper &&
      next.inkWetness === this.feelConfig.inkWetness
    ) {
      return;
    }
    this.feelConfig = next;
    this.feelApplied = true;
    void this.pushFeel();
  }

  /** Sends the stored feel and ink-wetness config to the live session (worker or main thread). */
  private pushFeel(direct = false): Promise<void> {
    const { posSmoothing, pressureSmoothing, startTaper, endTaper } = this.feelConfig;
    const inkWetness = this.feelConfig.inkWetness ?? 0;
    if (!this.remote) {
      core_set_feel(posSmoothing, pressureSmoothing, startTaper, endTaper);
      core_set_ink_wetness(inkWetness);
      return Promise.resolve();
    }
    const send = (): Promise<void> =>
      Promise.all([
        this.post({
          op: "setFeel",
          posSmoothing,
          pressureSmoothing,
          startTaper,
          endTaper,
        }),
        this.post({ op: "setInkWetness", wetness: inkWetness }),
      ]).then(() => undefined);
    return direct ? send() : this.enqueue(send);
  }

  /**
   * Sends the fill / wand tolerance to the paint session.
   * A new document starts at the default, so this runs again after every open.
   * `direct` skips the stroke queue: boot is already talking to the worker.
   */
  private pushTolerance(direct = false): Promise<void> {
    const value = clampTolerance(this.params.tolerance);
    this.params.tolerance = value;
    if (value === this.appliedTolerance) return Promise.resolve();
    this.appliedTolerance = value;
    if (!this.remote) {
      core_set_tolerance(value);
      return Promise.resolve();
    }
    const send = (): Promise<void> => this.post({ op: "setTolerance", value }).then(() => undefined);
    return direct ? send() : this.enqueue(send);
  }

  /**
   * Sends the fill / wand sample mode to the paint session.
   * A new document starts on the current layer, so this runs again after every open.
   * `direct` skips the stroke queue: boot is already talking to the worker.
   */
  private pushSampleMode(direct = false): Promise<void> {
    const allLayers = this.params.sampleAllLayers === true;
    this.params.sampleAllLayers = allLayers;
    if (allLayers === this.appliedSampleAllLayers) return Promise.resolve();
    this.appliedSampleAllLayers = allLayers;
    if (!this.remote) {
      core_set_sample_all_layers(allLayers);
      return Promise.resolve();
    }
    const send = (): Promise<void> =>
      this.post({ op: "setSampleAllLayers", allLayers }).then(() => undefined);
    return direct ? send() : this.enqueue(send);
  }

  /** Resolves when queued worker jobs, including any buffered pen-up brush batch, have landed. */
  async whenIdle(): Promise<void> {
    while (true) {
      await this.chain;
      if (!this.remote || (!this.brushBatchBusy && this.moveCount === 0)) return;
    }
  }

  /** Runs `job` after earlier worker jobs. Main-thread mode runs it immediately. */
  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    if (!this.remote) return job();
    const run = this.chain.then(job, job);
    this.chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /** One RPC. Callers that must stay ordered go through `enqueue`. */
  private post(body: object, transfer?: Transferable[]): Promise<unknown> {
    if (!this.remote) return Promise.reject(new Error("绘画后台没有启动"));
    return this.remote.request(body as never, transfer);
  }

  /** Stores the worker's layer list for synchronous panel reads. */
  private async refreshLayerCache(): Promise<void> {
    const parsed = JSON.parse(String(await this.post({ op: "layer", command: JSON.stringify({ op: "list" }) }))) as {
      ok?: boolean;
      active?: string;
      layers?: LayerRow[];
    };
    this.layerCache = { ok: Boolean(parsed.ok), active: parsed.active ?? "", layers: parsed.layers ?? [] };
  }

  /** Copies a full worker frame onto the canvas (or invalidates visible tiles when zoomed in). */
  private async pullFrame(forceFull = false): Promise<void> {
    if (!forceFull && !this.onionPreview && this.tileViewport?.invalidateAll()) return;
    const frame = (await this.post({ op: "frame" })) as Uint8Array;
    this.blitFull(frame);
  }

  /** Attaches the high-zoom tiled viewport renderer so dirty rects bypass hidden `#drawCanvas`. */
  attachTileViewport(viewport: TileViewportHandle | null): void {
    this.tileViewport = viewport;
  }

  /** Fetches multiple document rectangles from the paint core in one batched RPC. */
  fetchTiles(rects: number[]): Promise<TileFetchResult> {
    if (rects.length < 4) return Promise.resolve({ rects: [], pixels: new Uint8Array() });
    if (!this.remote) {
      const packedRects: number[] = [];
      const parts: Uint8Array[] = [];
      let total = 0;
      for (let i = 0; i + 3 < rects.length; i += 4) {
        const x = rects[i]!;
        const y = rects[i + 1]!;
        const w = rects[i + 2]!;
        const h = rects[i + 3]!;
        const part = new Uint8Array(core_frame_rect(x, y, w, h));
        if (part.length !== w * h * 4) continue;
        packedRects.push(x, y, w, h);
        parts.push(part);
        total += part.length;
      }
      const pixels = new Uint8Array(total);
      let at = 0;
      for (const part of parts) {
        pixels.set(part, at);
        at += part.length;
      }
      return Promise.resolve({ rects: packedRects, pixels });
    }
    return this.enqueue(
      () => this.post({ op: "frameTiles", rects }) as Promise<TileFetchResult>,
    );
  }

  /** Forces `#drawCanvas` to match the Rust document (used when exiting tiled mode). */
  syncFullCanvas(): Promise<void> {
    if (this.remote) return this.enqueue(() => this.pullFrame(true));
    this.presentFullMain();
    return Promise.resolve();
  }

  /** Remembers selection info and, when one is active, its outline loops. */
  private async refreshSelection(): Promise<void> {
    if (!this.remote) {
      this.selectionCache = selectionInfo();
      return;
    }
    const info = String((await this.post({ op: "selectionInfo" })) ?? "");
    this.rememberSelection(info);
    this.maskCache = null;
    if (!this.selectionCache.active) {
      this.outlineCache = null;
      return;
    }
    const outline = String((await this.post({ op: "selectionOutline" })) ?? "");
    this.outlineCache = parseSelectionOutline(outline);
  }

  /** Hydrates selection info, outline, and history caches from a single worker RPC result. */
  private hydrateSelectionResult(raw: unknown): { ok: boolean; clipboard?: boolean } {
    if (typeof raw !== "object" || raw === null) {
      return { ok: Boolean(raw) };
    }
    const res = raw as {
      ok?: boolean;
      clipboard?: boolean;
      selection?: string;
      selectionOutline?: string;
      undoLabel?: string;
      historyState?: string;
    };
    if (typeof res.selection === "string") {
      this.rememberSelection(res.selection);
      this.maskCache = null;
      this.outlineCache =
        this.selectionCache.active && typeof res.selectionOutline === "string"
          ? parseSelectionOutline(res.selectionOutline)
          : null;
    }
    if (typeof res.undoLabel === "string") {
      this.undoLabel = res.undoLabel;
    }
    if (typeof res.historyState === "string") {
      this.cachedHistoryRaw = res.historyState;
    }
    if (typeof res.clipboard === "boolean") {
      this.clipboardCache = res.clipboard;
    }
    return { ok: Boolean(res.ok), clipboard: res.clipboard };
  }

  /** Parses a selection JSON payload into the cache the overlay reads. */
  private rememberSelection(info: string): void {
    try {
      this.selectionCache = JSON.parse(info) as typeof this.selectionCache;
    } catch {
      this.selectionCache = { active: false };
    }
  }

  /**
   * Uploads worker rectangles as soon as they arrive.
   * Waiting for the next animation frame added a full vsync of ink lag on tablets.
   */
  private queueBlit(presented: Presented): void {
    if (presented.selection) this.rememberSelection(presented.selection);
    this.blitPresented(presented);
  }

  /** Writes one worker present onto the canvas. An empty rect list is a no-op. */
  private blitPresented(presented: Presented): void {
    const rects = presented.rects ?? [];
    const pixels = presented.pixels;
    if (!pixels || rects.length < 4) return;
    if (this.tileViewport?.applyDirtyRects(rects, pixels)) return;
    let offset = 0;
    for (let i = 0; i + 3 < rects.length; i += 4) {
      const rect = {
        x: rects[i]!,
        y: rects[i + 1]!,
        width: rects[i + 2]!,
        height: rects[i + 3]!,
      };
      const area = rect.width * rect.height * 4;
      if (area <= 0 || offset + area > pixels.length) break;
      this.blitRect(rect, pixels.subarray(offset, offset + area));
      offset += area;
    }
  }

  /** Copies one RGBA rectangle into the canvas backing store. */
  private blitRect(rect: DirtyRect, rgba: Uint8Array): void {
    const byteLen = rect.width * rect.height * 4;
    // Fast path for the common single dirty band: wrap the transferred buffer
    // directly as ImageData without a row-by-row copy into `rectScratch`.
    if (
      rgba.byteLength === byteLen &&
      rgba.byteOffset === 0 &&
      rgba.buffer.byteLength === byteLen
    ) {
      const clamped = new Uint8ClampedArray(rgba.buffer as ArrayBuffer);
      this.ctx.putImageData(new ImageData(clamped, rect.width, rect.height), rect.x, rect.y);
      return;
    }
    this.ensureRectPool(rect.width, rect.height);
    const stride = this.rectCapW * 4;
    const rowBytes = rect.width * 4;
    const scratch = this.rectScratch!;
    for (let y = 0; y < rect.height; y += 1) {
      scratch.set(rgba.subarray(y * rowBytes, (y + 1) * rowBytes), y * stride);
    }
    this.ctx.putImageData(this.rectImage!, rect.x, rect.y, 0, 0, rect.width, rect.height);
  }

  /** Copies a full-document RGBA buffer into the canvas. */
  private blitFull(frame: Uint8Array): void {
    const need = this.width * this.height * 4;
    if (frame.length !== need) return;
    if (!this.frameImage || this.frameImage.width !== this.width || this.frameImage.height !== this.height) {
      this.frameImage = new ImageData(this.width, this.height);
      this.frameScratch = this.frameImage.data;
    }
    this.frameScratch!.set(frame);
    this.ctx.putImageData(this.frameImage, 0, 0);
  }

  /** Round brush, eraser, fill, shapes, eyedropper, groups, masks, and blend. Gradient stays off. */
  capabilities(): BrushCapabilities {
    return {
      pressure: true,
      tilt: true,
      eraser: true,
      layers: true,
      undo: true,
      fill: true,
      shapes: true,
      eyedropper: true,
      groups: true,
      blend: true,
      masks: true,
    };
  }

  /** Stores brush color, size, tool, preset, and fill tolerance for the next dab. */
  setParams(params: Partial<BrushParams>): void {
    const resolved = enginePresetId(params.presetId);
    const tolerance = params.tolerance == null ? undefined : clampTolerance(params.tolerance);
    const size = params.size == null ? undefined : clampBrushSize(params.size);
    this.params = {
      ...this.params,
      ...params,
      ...(size == null ? {} : { size }),
      ...(tolerance == null ? {} : { tolerance }),
      ...(params.presetId ? { presetId: resolved ?? params.presetId } : {}),
    };
    if (tolerance != null) this.pushTolerance();
    if (params.sampleAllLayers != null) this.pushSampleMode();
    if (resolved && resolved !== this.appliedPreset) {
      if (this.remote) {
        this.appliedPreset = resolved;
        void this.enqueue(() => this.post({ op: "setBrush", presetId: resolved }));
      } else if (core_set_brush(resolved)) {
        this.appliedPreset = resolved;
      }
    }
    if (
      this.toolShapeEditing &&
      (params.size != null ||
        params.color != null ||
        params.opacity != null ||
        params.filled != null)
    ) {
      this.restyleOpenToolShape();
    }
  }

  /** Syncs viewport rotation (clockwise radians) so shape tools (`rect`, `ellipse`) draw aligned with the screen. */
  setViewRotation(rotationRad: number): void {
    const clean = Number.isFinite(rotationRad) ? rotationRad : 0;
    if (Math.abs(clean - this.appliedViewRotation) < 1e-5) return;
    this.appliedViewRotation = clean;
    if (this.remote) {
      void this.enqueue(() => this.post({ op: "setViewRotation", rotationRad: clean }));
      return;
    }
    core_set_view_rotation(clean);
  }

  /** Commits an open post-lift editable geometric shape stroke into undo history. */
  async commitOpenShape(): Promise<boolean> {
    if (!this.toolShapeEditing) return false;
    this.toolShapeEditing = false;
    if (this.remote) {
      const res = (await this.enqueue(() =>
        this.remote!.enqueueQuickShape({ id: 0, op: "quickShapeCommit" }),
      )) as { committed?: boolean; undoLabel?: string; historyState?: string };
      if (typeof res?.undoLabel === "string") this.undoLabel = res.undoLabel;
      if (typeof res?.historyState === "string") this.cachedHistoryRaw = res.historyState;
      return Boolean(res?.committed);
    }
    return core_quick_shape_commit();
  }

  /** Repaints the open post-lift shape when size, color, opacity, or fill changes on the toolbar. */
  private restyleOpenToolShape(): void {
    const [r, g, b] = parseHex(this.params.color);
    const alpha = Math.round(
      Math.min(1, Math.max(0, this.params.opacity ?? 1)) * 255,
    );
    const diameter = Math.max(1, this.params.size || 1);
    const filled = Boolean(this.params.filled);
    if (this.remote) {
      void this.enqueue(async () => {
        const presented = (await this.post({
          op: "updateOpenShapeStyle",
          diameter,
          rgba: [r, g, b, alpha],
          filled,
        })) as Presented & { painted?: boolean };
        if (presented?.painted) this.queueBlit(presented);
      });
      return;
    }
    if (core_update_open_shape_style(diameter, r, g, b, alpha, filled)) {
      this.collectDirty();
      const rects = this.pendingRects;
      this.pendingRects = [];
      for (const rect of rects) this.presentRect(rect);
    }
  }

  /** Current brush settings. */
  getParams(): BrushParams {
    return { ...this.params };
  }

  /**
   * Points a paint stroke at a layer the user can see.
   * A group, a lock, or a hidden layer accepts the dab and then shows nothing,
   * which is what "the brush draws no stroke" looks like after a gallery open.
   */
  private ensureVisiblePaintLayer(): void {
    const layers = this.listLayers();
    const active = layers.find((layer) => layer.id === this.activeLayerId());
    const shows = (layer: { kind: string; visible: boolean; locked: boolean } | undefined): boolean =>
      Boolean(layer && layer.kind !== "group" && layer.visible && !layer.locked);
    if (shows(active)) return;
    const visible = [...layers].reverse().find((layer) => shows(layer));
    if (visible) {
      this.setActiveLayer(visible.id);
      return;
    }
    const fallback = [...layers].reverse().find((layer) => layer.kind !== "group" && !layer.locked);
    if (!fallback) return;
    this.setLayerVisible(fallback.id, true);
    this.setActiveLayer(fallback.id);
  }

  /** Starts a stroke or a one-shot tool. */
  beginStroke(sample: PointerSample): void {
    if (animationPlaybackBlocksPaint()) return;
    // Rust `Session::begin` auto-commits any open post-lift editable shape synchronously.
    this.toolShapeEditing = false;
    const tool = this.params.tool;
    if (tool !== "eyedropper" && tool !== "selectRect" && tool !== "selectLasso" && tool !== "selectWand") {
      this.ensureVisiblePaintLayer();
    }
    this.usingBrush = tool === "brush" || tool === "eraser";
    this.pendingShapeMove = null;
    this.lastMs = sample.time ?? performance.now();
    this.lastStrokePressure = brushPressure(sample, false, 0.5);
    this.brushFrom = null;
    this.beginRecord(sample);
    if (this.remote && this.usingBrush) {
      this.queueBrushSample(0, sample, this.lastStrokePressure, 5.001);
      this.painting = true;
      this.brushFrom = {
        x: sample.x * this.width,
        y: sample.y * this.height,
        pressure: this.lastStrokePressure,
        tiltX: tiltUnit(sample.tiltX),
        tiltY: tiltUnit(sample.tiltY),
        time: this.lastMs,
      };
      this.kickRemoteBrushBatch();
      return;
    }
    this.painting = this.send(0, sample);
    if (this.painting && this.usingBrush) {
      this.brushFrom = {
        x: sample.x * this.width,
        y: sample.y * this.height,
        pressure: this.lastStrokePressure,
        tiltX: tiltUnit(sample.tiltX),
        tiltY: tiltUnit(sample.tiltY),
        time: this.lastMs,
      };
    }
    if (this.params.tool === "eyedropper") {
      void this.readPicked();
      this.painting = false;
      return;
    }
    if (this.params.tool === "fill" || this.params.tool === "selectWand") {
      this.painting = false;
    }
    // Worker brush pixels arrive with the stroke RPC; other tools still batch to a frame.
    if (!(this.remote && this.usingBrush)) this.schedulePresent();
  }

  /**
   * Samples one document point and resolves with the colour now stored.
   * The paint worker answers after the stroke message, so callers must wait
   * instead of reading `getParams` on this turn. The rail's tool is restored
   * before this returns to the caller: a pick must not leave the engine on
   * the eyedropper, or the next brush stroke draws nothing.
   */
  pickColor(sample: PointerSample): Promise<string | null> {
    if (this.remote) {
      this.painting = false;
      return this.enqueue(async () => {
        const hex = String((await this.post({ op: "pick", x: sample.x, y: sample.y })) ?? "");
        if (hex) this.params = { ...this.params, color: hex };
        return hex || null;
      });
    }
    const tool = this.params.tool;
    this.params = { ...this.params, tool: "eyedropper" };
    this.usingBrush = false;
    this.beginRecord(sample);
    this.send(0, sample);
    this.params = { ...this.params, tool };
    this.painting = false;
    return this.readPicked();
  }

  /**
   * Reads the colour from the sample just sent.
   * Remote picks share the worker queue so they run after that stroke.
   */
  private readPicked(): Promise<string | null> {
    if (!this.remote) {
      const hex = core_picked() || null;
      if (hex) this.params = { ...this.params, color: hex };
      return Promise.resolve(hex);
    }
    return this.enqueue(async () => {
      const hex = String((await this.post({ op: "picked" })) ?? "");
      if (hex) this.params = { ...this.params, color: hex };
      return hex || null;
    });
  }

  /**
   * Extends the open stroke. Remote brush samples go to the worker as soon as
   * it is idle; the main-thread fallback still uploads on the next frame.
   */
  addSample(sample: PointerSample): void {
    if (!this.painting) return;
    this.capture(sample);
    if (this.usingBrush) {
      this.queueBrushMove(sample);
      if (this.remote) {
        this.kickRemoteBrushBatch();
        return;
      }
    } else if (isShapeTool(this.params.tool)) {
      // Shape previews only care about the latest endpoint; coalescing keeps
      // high-frequency line/rect/ellipse drags from flooding the worker queue.
      this.pendingShapeMove = sample;
    } else {
      this.flushBrushMoves();
      this.send(1, sample);
    }
    this.schedulePresent();
  }

  /**
   * Commits the stroke so undo can remove it, and keeps one history line.
   */
  endStroke(sample?: PointerSample): void {
    const last = sample ?? { x: 0, y: 0 };
    if (this.painting) {
      if (this.usingBrush) {
        const now = last.time ?? performance.now();
        const fromTime = this.brushFrom?.time ?? this.lastMs;
        const endDt = Math.max(0.001, Math.min(0.05, (now - fromTime) / 1000));
        const endPressure = brushPressure(last, true, this.lastStrokePressure);
        if (this.remote) {
          // Pack Phase::End into the same batch lane so rapid strokes coalesce
          // without per-stroke round-trip waterfalls or separate undoLabel RPCs.
          this.queueBrushSample(2, last, endPressure, endDt);
          this.kickRemoteBrushBatch();
        } else {
          this.flushBrushMoves();
          this.sendCore(
            2,
            last.x,
            last.y,
            endPressure,
            tiltUnit(last.tiltX),
            tiltUnit(last.tiltY),
            endDt,
          );
          this.flushPresent();
        }
      } else {
        // Drop any stale un-sent shape preview; Phase::End repaints the exact final endpoint.
        this.pendingShapeMove = null;
        this.flushBrushMoves();
        this.send(2, last);
        this.flushPresent();
        const t = this.params.tool;
        if (t === "line" || t === "rect" || t === "ellipse") {
          this.toolShapeEditing = true;
        }
      }
      this.painting = false;
    } else if (this.toolShapeEditing && sample === undefined) {
      void this.commitOpenShape();
    }
    this.finishRecord(last);
    const tool = this.params.tool;
    if (tool === "selectRect" || tool === "selectLasso" || tool === "selectWand") {
      this.layerRecords.push({ action: tool, selection: true });
    }
    this.brushFrom = null;
  }

  /**
   * Flushes pending freehand samples, then asks the core to lock a quick shape.
   * Returns whether recognition succeeded. Failure leaves the freehand stroke.
   */
  async quickShapeHold(snapAngle: boolean, perfect = false): Promise<boolean> {
    if (!this.painting || !this.usingBrush) return false;
    this.flushBrushMoves();
    if (this.remote) {
      const presented = (await this.enqueue(() =>
        this.remote!.enqueueQuickShape({ id: 0, op: "quickShapeHold", snapAngle, perfect }),
      )) as Presented & { painted?: boolean };
      this.queueBlit(presented);
      return Boolean(presented.painted);
    }
    const painted = core_quick_shape_hold(snapAngle, perfect);
    this.collectDirty();
    const rects = this.pendingRects;
    this.pendingRects = [];
    for (const rect of rects) this.presentRect(rect);
    return painted;
  }

  /** Drags the locked quick shape. Ignored until `quickShapeHold` succeeds. */
  quickShapeDrag(sample: PointerSample, snapAngle: boolean, magnet15 = false): void {
    if (!this.painting || !this.usingBrush) return;
    this.flushBrushMoves();
    if (this.remote) {
      void this.enqueue(async () => {
        const presented = (await this.remote!.enqueueQuickShape({
          id: 0,
          op: "quickShapeDrag",
          x: sample.x,
          y: sample.y,
          snapAngle,
          magnet15,
        })) as Presented;
        this.queueBlit(presented);
      });
      return;
    }
    core_quick_shape_drag(sample.x, sample.y, snapAngle, magnet15);
    this.collectDirty();
    const rects = this.pendingRects;
    this.pendingRects = [];
    for (const rect of rects) this.presentRect(rect);
  }

  /** Snaps the locked shape to its regular form and redraws it. */
  quickShapePerfect(): void {
    if (!this.painting) return;
    if (this.remote) {
      void this.enqueue(async () => {
        const presented = (await this.remote!.enqueueQuickShape({
          id: 0,
          op: "quickShapePerfect",
        })) as Presented;
        this.queueBlit(presented);
      });
      return;
    }
    core_quick_shape_perfect();
    this.collectDirty();
    const rects = this.pendingRects;
    this.pendingRects = [];
    for (const rect of rects) this.presentRect(rect);
  }

  /** Reads the locked shape snapshot. Empty when nothing is locked. */
  async quickShapeSnapshot(): Promise<string> {
    if (this.remote) {
      const text = await this.enqueue(() =>
        this.remote!.enqueueQuickShape({ id: 0, op: "quickShapeSnapshot" }),
      );
      return typeof text === "string" ? text : "";
    }
    return core_quick_shape_snapshot();
  }

  /** Applies a node, scale, rotate, translate, or kind edit to the locked or post-lift shape. */
  async quickShapeApply(command: string): Promise<boolean> {
    if (!this.painting && !this.toolShapeEditing) return false;
    if (this.remote) {
      const presented = (await this.enqueue(() =>
        this.remote!.enqueueQuickShape({ id: 0, op: "quickShapeApply", command }),
      )) as Presented & { painted?: boolean };
      this.queueBlit(presented);
      return Boolean(presented.painted);
    }
    const painted = core_quick_shape_apply(command);
    this.collectDirty();
    const rects = this.pendingRects;
    this.pendingRects = [];
    for (const rect of rects) this.presentRect(rect);
    return painted;
  }

  /** Cancels a locked quick shape or open post-lift shape and restores pen-down pixels. */
  quickShapeCancel(): void {
    if (!this.painting && !this.toolShapeEditing) return;
    this.toolShapeEditing = false;
    this.moveCount = 0;
    this.lastQueued = null;
    if (this.remote) {
      void this.enqueue(async () => {
        const presented = (await this.remote!.enqueueQuickShape({
          id: 0,
          op: "quickShapeCancel",
        })) as Presented;
        this.queueBlit(presented);
      });
    } else {
      core_quick_shape_cancel();
    }
    this.painting = false;
    this.brushFrom = null;
  }

  /** Drops the open stroke without an undo step or a history line. */
  cancelStroke(): void {
    this.brushFrom = null;
    this.moveCount = 0;
    this.lastQueued = null;
    this.pendingShapeMove = null;
    this.openSamples = null;
    this.pendingRects = [];
    this.cancelPresent();
    if (!this.painting) return;
    this.send(3, { x: 0, y: 0 });
    this.painting = false;
    this.present();
  }

  /** Returns the stroke finished by the last pen-up, then clears it. */
  takeStrokeRecord(): RecordedStroke | null {
    const stroke = this.finishedStroke;
    this.finishedStroke = null;
    return stroke;
  }

  /** Returns layer edits since the last take, oldest first. */
  takeLayerRecords(): object[] {
    const records = this.layerRecords;
    this.layerRecords = [];
    return records;
  }

  /** Reads the document revision cursor from the session that owns the undo stack. */
  async historyState(): Promise<HistoryState> {
    if (this.remote && this.cachedHistoryRaw !== null) {
      const raw = this.cachedHistoryRaw;
      this.cachedHistoryRaw = null;
      return parseHistoryState(raw);
    }
    const raw = this.remote
      ? String((await this.post({ op: "historyState" })) ?? "")
      : core_history_state();
    return parseHistoryState(raw);
  }

  /** Raises `next_rev` so a restored branch cannot reuse a discarded revision. */
  async bumpNextRev(minNext: number): Promise<void> {
    if (this.remote) {
      await this.post({ op: "bumpNextRev", minNext });
      return;
    }
    core_bump_next_rev(minNext);
  }

  /** Encodes up to `maxSteps` oldest pending-spill steps as an `HCPU` v1 chunk. */
  async peekSpillChunk(maxSteps = 128): Promise<PackedSpillChunk | null> {
    const packed = this.remote
      ? ((await this.post({ op: "peekSpillChunk", maxSteps })) as Uint8Array)
      : new Uint8Array(core_peek_spill_chunk(maxSteps));
    if (!packed || packed.byteLength <= 24) return null;
    const view = new DataView(packed.buffer, packed.byteOffset, packed.byteLength);
    return {
      chunkId: view.getUint32(0, true),
      stepCount: view.getUint32(4, true),
      firstRev: Number(view.getBigUint64(8, true)),
      lastRev: Number(view.getBigUint64(16, true)),
      bytes: packed.slice(24),
    };
  }

  /** Confirms a cold undo chunk has been durably written, draining it from RAM. */
  async confirmSpillChunk(chunk: Omit<PackedSpillChunk, "bytes">): Promise<boolean> {
    if (this.remote) {
      return Boolean(
        await this.post({
          op: "confirmSpillChunk",
          chunkId: chunk.chunkId,
          stepCount: chunk.stepCount,
          firstRev: chunk.firstRev,
          lastRev: chunk.lastRev,
        }),
      );
    }
    return core_confirm_spill_chunk(chunk.chunkId, chunk.stepCount, chunk.firstRev, chunk.lastRev);
  }

  /** Restores a durably stored `HCPU` v1 cold chunk back to the bottom of the hot undo stack. */
  async restoreSpillChunk(chunkId: number, bytes: Uint8Array): Promise<boolean> {
    if (this.remote) {
      const copy = new Uint8Array(bytes);
      return Boolean(
        await this.post({ op: "restoreSpillChunk", chunkId, bytes: copy }, [copy.buffer]),
      );
    }
    return core_restore_spill_chunk(chunkId, bytes);
  }

  /**
   * Fetches one layer's downsampled thumbnail directly from the paint worker
   * (~20 KB instead of full-layer 8–64 MB RGBA) and caches a strip preview.
   */
  async previewLayer(id: string, maxSize = 96): Promise<string | null> {
    if (!this.remote) return this.layerThumbnail(id, maxSize);
    return this.enqueue(async () => {
      const packed = (await this.post({ op: "layerThumb", idKey: id, maxSize })) as Uint8Array;
      const url = this.thumbFromPacked(packed);
      if (url) this.thumbUrl = { id, url };
      return url;
    });
  }

  /** Small preview of one paint layer. Off-main mode returns the last worker preview. */
  layerThumbnail(id: string, maxSize = 96): string | null {
    if (this.remote) return this.thumbUrl?.id === id ? this.thumbUrl.url : null;
    return this.thumbFromPacked(core_layer_thumb(id, maxSize));
  }

  /** Turns a packed `[w_u32_le, h_u32_le, rgba...]` buffer into a strip PNG data URL. */
  private thumbFromPacked(packed: Uint8Array): string | null {
    if (!packed || packed.length < 8) return null;
    const view = new DataView(packed.buffer, packed.byteOffset, packed.byteLength);
    const tw = view.getUint32(0, true);
    const th = view.getUint32(4, true);
    if (tw < 1 || th < 1 || packed.length !== 8 + tw * th * 4) return null;
    const out = new Uint8ClampedArray(tw * th * 4);
    out.set(packed.subarray(8));
    return this.finishThumb(out, tw, th);
  }

  /** Puts a thumbnail buffer on the scratch canvas and returns a PNG data URL. */
  private finishThumb(out: Uint8ClampedArray, tw: number, th: number): string | null {
    if (!this.thumbCanvas) this.thumbCanvas = document.createElement("canvas");
    this.thumbCanvas.width = tw;
    this.thumbCanvas.height = th;
    const ctx = this.thumbCanvas.getContext("2d");
    if (!ctx) return null;
    // `new Uint8ClampedArray` owns an ArrayBuffer. The DOM lib types it as ArrayBufferLike.
    ctx.putImageData(new ImageData(out as Uint8ClampedArray<ArrayBuffer>, tw, th), 0, 0);
    return this.thumbCanvas.toDataURL("image/png");
  }

  /** Bottom-to-top layer rows for the still panel. */
  listLayers(): LayerInfo[] {
    return this.rows().map((layer) => ({
      id: layer.id,
      name: layer.name,
      visible: layer.visible,
      locked: layer.locked,
      opacity: layer.opacity,
      kind: layer.kind === "group" ? "group" : "paint",
      parentId: layer.parentId || "",
      blend: isLayerBlendMode(layer.blend) ? layer.blend : "source-over",
      maskEnabled: Boolean(layer.maskEnabled),
      alphaLock: Boolean(layer.alphaLock),
      clipping: Boolean(layer.clipping),
      reference: Boolean(layer.reference),
      tagColor: clampTagColor(layer.tagColor),
      excludeFromExport: Boolean(layer.excludeFromExport),
    }));
  }

  /** Id of the layer that receives dabs. */
  activeLayerId(): string {
    return this.stack().active;
  }

  /** Selects the paint target. */
  setActiveLayer(id: string): void {
    this.command({ op: "active", id });
  }

  /** Adds a layer on top and returns its id. */
  addLayer(name?: string): string {
    const answer = this.command({ op: "add", name: name ?? "" });
    this.present();
    const rows = answer.layers ?? [];
    return rows[rows.length - 1]?.id ?? "";
  }

  /** Shows or hides a layer and refreshes the frame. */
  setLayerVisible(id: string, visible: boolean): void {
    this.command({ op: "visible", id, value: visible });
    this.present();
  }

  /** Removes a layer. The last layer stays. */
  deleteLayer(id: string): boolean {
    const ok = this.command({ op: "delete", id }).ok;
    this.present();
    return ok;
  }

  /** Renames a layer. Blank names are ignored by the core. */
  renameLayer(id: string, name: string): void {
    this.command({ op: "rename", id, name });
  }

  private opacityPreviewBusy = false;
  private pendingOpacityPreview: { id: string; opacity: number } | null = null;
  private filterPreviewBusy = false;
  private pendingFilterPreview: LayerFilterPayload | null = null;

  /** Flushes at most one in-flight layer opacity preview RPC (latest-wins pacing). */
  private flushOpacityPreview(): void {
    if (!this.remote || this.opacityPreviewBusy || !this.pendingOpacityPreview) return;
    const next = this.pendingOpacityPreview;
    this.pendingOpacityPreview = null;
    this.opacityPreviewBusy = true;
    void this.enqueue(async () => {
      try {
        await this.post({
          op: "layer",
          command: JSON.stringify({ op: "opacityPreview", id: next.id, value: next.opacity }),
        });
        await this.pullFrame();
      } finally {
        this.opacityPreviewBusy = false;
        this.flushOpacityPreview();
      }
    });
  }

  /** Flushes at most one in-flight layer filter preview RPC (latest-wins pacing). */
  private flushFilterPreview(): void {
    if (!this.remote || this.filterPreviewBusy || !this.pendingFilterPreview) return;
    const next = this.pendingFilterPreview;
    this.pendingFilterPreview = null;
    this.filterPreviewBusy = true;
    void this.enqueue(async () => {
      try {
        await this.post({
          op: "layer",
          command: JSON.stringify({ op: "filterPreview", ...next }),
        });
        await this.pullFrame();
      } finally {
        this.filterPreviewBusy = false;
        this.flushFilterPreview();
      }
    });
  }

  /** Sets layer opacity in 0..1. */
  setLayerOpacity(id: string, opacity: number): void {
    this.pendingOpacityPreview = null;
    this.command({ op: "opacity", id, value: opacity });
    this.present();
  }

  /** Live opacity preview during slider drag without recording an undo step (single-flight latest-wins). */
  previewLayerOpacity(id: string, opacity: number): void {
    if (this.remote) {
      this.pendingOpacityPreview = { id, opacity };
      this.flushOpacityPreview();
      return;
    }
    this.command({ op: "opacityPreview", id, value: opacity });
    this.present();
  }

  /** Toggles alpha lock on a paint layer. */
  setLayerAlphaLock(id: string, enabled: boolean): void {
    this.command({ op: "alphaLock", id, value: enabled });
  }

  /** Toggles clipping mask on a paint layer and refreshes composite. */
  setLayerClipping(id: string, enabled: boolean): void {
    this.command({ op: "clipping", id, value: enabled });
    this.present();
  }

  /** Sets or clears the single reference layer used by fill and magic wand. */
  setLayerReference(id: string, enabled: boolean): void {
    this.command({ op: "reference", id, value: enabled });
  }

  /** Sets the organizational color tag (0..7) for a layer or group. */
  setLayerTagColor(id: string, tagColor: LayerTagColor): void {
    this.command({ op: "tagColor", id, value: tagColor });
  }

  /** Marks or clears a layer as a guide layer omitted from PNG/JPG/GIF/MP4/PNG-ZIP exports. */
  setLayerExcludeFromExport(id: string, enabled: boolean): void {
    this.command({ op: "excludeFromExport", id, value: enabled });
  }

  /** Duplicates a paint layer directly above it. */
  duplicateLayer(id: string): boolean {
    const ok = this.command({ op: "duplicate", id }).ok;
    this.present();
    return ok;
  }

  /** Fills a paint layer with a hex color (respects selection & alpha lock). */
  fillLayer(id: string, hexColor: string): boolean {
    const [r, g, b] = parseHex(hexColor);
    const ok = this.command({ op: "fill", id, rgba: [r, g, b, 255] }).ok;
    this.present();
    return ok;
  }

  /** Flips a paint layer horizontally or vertically. */
  flipLayer(id: string, axis: "horizontal" | "vertical"): boolean {
    const ok = this.command({ op: axis === "horizontal" ? "flipH" : "flipV", id }).ok;
    this.present();
    return ok;
  }

  /** Inverts RGB colors on a paint layer while keeping alpha. */
  invertLayer(id: string): boolean {
    const ok = this.command({ op: "invert", id }).ok;
    this.present();
    return ok;
  }

  /** Creates a document selection from a paint layer's non-transparent pixels. */
  selectLayerAlpha(id: string): Promise<boolean> {
    if (this.remote) {
      return this.enqueue(async () => {
        const answer = JSON.parse(
          String(await this.post({ op: "layer", command: JSON.stringify({ op: "selectAlpha", id }) })),
        ) as { ok?: boolean };
        await this.refreshSelection();
        await this.refreshUndoLabel();
        const ok = Boolean(answer.ok);
        if (ok) this.layerRecords.push({ action: "selectionAlpha", id, selection: true });
        return ok;
      });
    }
    const ok = this.command({ op: "selectAlpha", id }).ok;
    this.selectionCache = selectionInfo();
    if (ok) this.layerRecords.push({ action: "selectionAlpha", id, selection: true });
    return Promise.resolve(ok);
  }

  /** Stamps all visible layers onto a new layer at the top of the stack. */
  stampVisibleLayers(): boolean {
    const ok = this.command({ op: "stampVisible" }).ok;
    this.present();
    return ok;
  }

  /** Deletes all hidden layers while keeping at least one paint layer. */
  deleteHiddenLayers(): boolean {
    const ok = this.command({ op: "deleteHidden" }).ok;
    this.present();
    return ok;
  }

  /** Starts non-destructive live filter preview for `id`. */
  beginLayerFilter(id: string): Promise<boolean> {
    if (this.remote) {
      return this.applyLayer({ op: "filterBegin", id }).then((res) => res.ok);
    }
    return Promise.resolve(this.command({ op: "filterBegin", id }).ok);
  }

  /** Updates live filter preview pixels and presents the canvas (single-flight latest-wins). */
  previewLayerFilter(payload: LayerFilterPayload): void {
    if (this.remote) {
      this.pendingFilterPreview = payload;
      this.flushFilterPreview();
      return;
    }
    this.command({ op: "filterPreview", ...payload });
    this.present();
  }

  /** Commits the active filter preview as one undo step. */
  commitLayerFilter(label: string): void {
    this.pendingFilterPreview = null;
    this.command({ op: "filterCommit", label });
    this.present();
  }

  /** Cancels the active filter preview and restores original pixels. */
  cancelLayerFilter(): void {
    this.pendingFilterPreview = null;
    this.command({ op: "filterCancel" });
    this.present();
  }

  /** Locks a layer against new dabs. */
  setLayerLocked(id: string, locked: boolean): void {
    this.command({ op: "lock", id, value: locked });
  }

  /** Moves a layer one step. Positive delta goes toward the top. */
  moveLayer(id: string, delta: 1 | -1): boolean {
    const ok = this.command({ op: "move", id, delta }).ok;
    this.present();
    return ok;
  }

  /** Merges a layer into the paint layer directly below it. */
  mergeLayerDown(id: string): boolean {
    const ok = this.command({ op: "mergeDown", id }).ok;
    this.present();
    return ok;
  }

  /** Merges contiguous selected paint layers into the lowest one. */
  mergeSelectedLayers(ids: string[]): boolean {
    const ok = this.command({ op: "mergeSelected", ids }).ok;
    this.present();
    return ok;
  }

  /** Adds an empty group and returns its id. */
  createGroup(name?: string): string | null {
    const answer = this.command({ op: "group", name: name ?? "" });
    this.present();
    return answer.ok ? answer.active : null;
  }

  /** Moves a layer under a group. An empty parent id returns it to the root. */
  setLayerParent(id: string, parentId: string): boolean {
    const ok = this.command({ op: "parent", id, parentId }).ok;
    this.present();
    return ok;
  }

  /** Places one layer among a parent's children. Index 0 is the bottom. */
  insertLayer(id: string, parentId: string, index: number): boolean {
    const ok = this.command({ op: "insert", id, parentId, index }).ok;
    this.present();
    return ok;
  }

  /** Moves several layers as one block. */
  moveLayers(ids: string[], parentId: string, index: number): boolean {
    const ok = this.command({ op: "moveLayers", ids, parentId, index }).ok;
    this.present();
    return ok;
  }

  /** Sets the blend used when this layer is composited in Rust. */
  setLayerBlend(id: string, blend: LayerBlendMode): void {
    this.command({ op: "blend", id, blend });
    this.present();
  }

  /** Attaches or removes a paintable mask. */
  setLayerMaskEnabled(id: string, enabled: boolean): void {
    this.command({ op: "mask", id, value: enabled });
    if (!enabled && this.maskEditing) this.setMaskEditing(false);
    this.present();
  }

  /** Routes later dabs into the active layer's mask. */
  setMaskEditing(enabled: boolean): void {
    this.maskEditing = enabled;
    this.command({ op: "maskEditing", value: enabled });
  }

  /** Whether dabs currently target a mask. */
  isMaskEditing(): boolean {
    return this.maskEditing;
  }

  /** Clears a layer's pixels and keeps the row. */
  clearLayer(id: string): boolean {
    const ok = this.command({ op: "clear", id }).ok;
    this.present();
    return ok;
  }

  /** When false, undo/redo skip the canvas upload so a burst can present once. */
  private presentHistory = true;

  /** Restores the previous stroke or layer edit and redraws. */
  undo(): boolean {
    if (this.remote) {
      void this.runHistory(-1);
      return true;
    }
    const ok = core_undo();
    if (ok && this.presentHistory) this.present();
    return ok;
  }

  /** Name of the edit the next undo would reverse. */
  peekUndoLabel(): string | null {
    if (this.remote) return this.undoLabel || null;
    const label = core_undo_label();
    return label || null;
  }

  /** Replays the last undone step and redraws. */
  redo(): boolean {
    if (this.remote) {
      void this.runHistory(1);
      return true;
    }
    const ok = core_redo();
    if (ok && this.presentHistory) this.present();
    return ok;
  }

  /** Reloads the layer list and canvas after a plugin command changed the document. */
  async refreshAfterPlugin(): Promise<void> {
    if (!this.remote) {
      if (this.pluginRefreshCanvasPending) {
        this.pluginRefreshCanvasPending = false;
        this.present();
      }
      return;
    }
    await this.refreshLayerCache();
    if (this.pluginRefreshCanvasPending) {
      this.pluginRefreshCanvasPending = false;
      await this.pullFrame(false);
    }
    await this.refreshUndoLabel();
  }

  /** Pulls dirty canvas pixels during a live plugin pointer move without rebuilding layer caches. */
  async pullLivePluginFrame(): Promise<void> {
    if (!this.remote) {
      this.presentMainThreadDirty();
      return;
    }
  }

  /** Main-thread shell entry for plugin document, layer, undo, and selection ops. */
  async handlePluginPaint(body: Record<string, unknown>): Promise<unknown> {
    const op = String(body.op ?? "");
    if (op === "pluginDoc") {
      return this.pluginDocFromJson(String(body.command ?? "{}"));
    }
    if (!this.remote) {
      if (op === "layer") {
        const command = String(body.command ?? "{}");
        let layerOp = "";
        try {
          layerOp = String((JSON.parse(command) as { op?: unknown }).op ?? "");
        } catch {
          layerOp = "";
        }
        if (layerOp && layerOp !== "list") {
          this.pluginRefreshCanvasPending = true;
        }
        return core_layer(command);
      }
      if (op === "undo" || op === "redo") {
        this.presentHistory = false;
        try {
          const ok = op === "undo" ? this.undo() : this.redo();
          this.pluginRefreshCanvasPending = true;
          return ok;
        } finally {
          this.presentHistory = true;
        }
      }
      if (op === "selectionAll") return core_selection_all();
      if (op === "selectionClear") return core_selection_clear();
      if (op === "selectionInvert") return core_selection_invert();
      return '{"ok":false,"error":"unsupported"}';
    }
    if (op === "layer") {
      const command = String(body.command ?? "{}");
      let layerOp = "";
      try {
        layerOp = String((JSON.parse(command) as { op?: unknown }).op ?? "");
      } catch {
        layerOp = "";
      }
      if (layerOp && layerOp !== "list") {
        this.pluginRefreshCanvasPending = true;
      }
      return String(await this.post({ op: "layer", command }));
    }
    if (op === "undo") {
      this.pluginRefreshCanvasPending = true;
      return this.post({ op: "undo" });
    }
    if (op === "redo") {
      this.pluginRefreshCanvasPending = true;
      return this.post({ op: "redo" });
    }
    if (op === "selectionAll" || op === "selectionClear" || op === "selectionInvert") {
      return this.hydrateSelectionResult(await this.post({ op })).ok;
    }
    return this.post(body as never);
  }

  /** Presents dirty main-thread WASM rects produced by plugin edits. */
  private presentMainThreadDirty(): void {
    this.collectDirty();
    if (this.pendingRects.length === 0) return;
    const rects = this.pendingRects;
    this.pendingRects = [];
    for (const rect of rects) this.presentRect(rect);
  }

  /**
   * Runs one plugin document command, including snapshot, layer properties, selection, and strokes.
   * Returns the session JSON.
   */
  async pluginDoc(command: object): Promise<string> {
    return this.pluginDocFromJson(JSON.stringify(command));
  }

  /** Runs a pre-serialized plugin document command and blits any dirty rectangles it produced. */
  async pluginDocFromJson(payload: string): Promise<string> {
    let reqOp = "";
    try {
      reqOp = String((JSON.parse(payload) as { op?: unknown }).op ?? "");
    } catch {
      reqOp = "";
    }
    const needsCompositeRefresh =
      reqOp === "rollback" ||
      reqOp === "layerVisible" ||
      reqOp === "layerOpacity" ||
      reqOp === "layerBlend" ||
      reqOp === "layerRename";
    if (!this.remote) {
      const json = core_plugin_doc(payload);
      this.presentMainThreadDirty();
      if (needsCompositeRefresh) {
        this.pluginRefreshCanvasPending = true;
      }
      return json;
    }
    const raw = (await this.post({ op: "pluginDoc", command: payload })) as
      | { json?: string; rects?: number[]; pixels?: Uint8Array }
      | string;
    if (needsCompositeRefresh) {
      this.pluginRefreshCanvasPending = true;
    }
    if (typeof raw === "string") return raw;
    if (Array.isArray(raw.rects) && raw.rects.length >= 4 && raw.pixels) {
      this.queueBlit({ rects: raw.rects, pixels: raw.pixels });
    }
    return String(raw.json ?? '{"ok":true}');
  }

  /** Starts a plugin stroke with the current brush colour, size, and eraser flag. */
  async beginPluginStroke(): Promise<void> {
    const [red, green, blue, alpha] = this.rgba();
    const [red2, green2, blue2, alpha2] = this.rgba2();
    await this.pluginDoc({
      op: "strokeBegin",
      size: this.params.size,
      color: [red, green, blue, alpha],
      color2: [red2, green2, blue2, alpha2],
      erase: this.params.tool === "eraser",
    });
  }

  /** Adds one plugin sample in document pixels. */
  async addPluginStroke(sample: Record<string, unknown>): Promise<void> {
    await this.pluginDoc({ op: "strokeAdd", sample });
    await this.refreshAfterPlugin();
  }

  /** Finishes the open plugin stroke as one undo step. */
  async endPluginStroke(): Promise<void> {
    await this.pluginDoc({ op: "strokeEnd" });
    await this.refreshAfterPlugin();
  }

  /** Rolls back the open plugin stroke. */
  async cancelPluginStroke(): Promise<void> {
    await this.pluginDoc({ op: "strokeCancel" });
    await this.refreshAfterPlugin();
  }

  /**
   * Applies a net undo/redo count with a single worker RPC and incremental dirty-rect present.
   * Negative `delta` undoes; positive redoes. Returns how many steps moved.
   */
  runHistory(delta: number): number | Promise<number> {
    if (!delta) return 0;
    if (this.remote) {
      return this.enqueue(async () => {
        const res = (await this.post({ op: "history", delta })) as HistoryResult | number;
        const payload: HistoryResult = typeof res === "number" ? { moved: res } : res;
        const moved = Number(payload.moved) || 0;
        if (!moved) return 0;
        if (payload.fullFrame?.length) {
          if (!this.tileViewport?.invalidateAll()) {
            this.blitFull(payload.fullFrame);
          }
        } else {
          this.queueBlit(payload);
        }
        if (typeof payload.layers === "string") {
          try {
            const parsed = JSON.parse(payload.layers) as {
              ok?: boolean;
              active?: string;
              layers?: LayerRow[];
            };
            this.layerCache = {
              ok: Boolean(parsed.ok),
              active: parsed.active ?? "",
              layers: parsed.layers ?? [],
            };
          } catch {
            await this.refreshLayerCache();
          }
        }
        if (typeof payload.undoLabel === "string") {
          this.undoLabel = payload.undoLabel;
        }
        if (typeof payload.historyState === "string") {
          this.cachedHistoryRaw = payload.historyState;
        }
        if (typeof payload.selection === "string") {
          this.rememberSelection(payload.selection);
          if (!this.selectionCache.active) {
            this.maskCache = null;
            this.outlineCache = null;
          } else {
            this.maskCache = payload.selectionMask?.length ? new Uint8Array(payload.selectionMask) : null;
            this.outlineCache =
              typeof payload.selectionOutline === "string"
                ? parseSelectionOutline(payload.selectionOutline)
                : null;
          }
        }
        return moved;
      });
    }
    this.presentHistory = false;
    let moved = 0;
    try {
      if (delta < 0) {
        while (moved > delta && this.undo()) moved -= 1;
      } else {
        while (moved < delta && this.redo()) moved += 1;
      }
    } finally {
      this.presentHistory = true;
    }
    if (moved !== 0) this.present();
    return moved;
  }

  /** True when a document selection mask is active. */
  hasSelection(): boolean {
    return (this.remote ? this.selectionCache : selectionInfo()).active;
  }

  /** Axis-aligned selection bounds in document pixels. */
  selectionBounds(): { x: number; y: number; width: number; height: number } | null {
    const info = this.remote ? this.selectionCache : selectionInfo();
    if (!info.active || info.x == null || info.y == null || info.width == null || info.height == null) {
      return null;
    }
    return { x: info.x, y: info.y, width: info.width, height: info.height };
  }

  /** Closed boundary loops of the current selection, derived from the mask. */
  selectionOutline(): SelectionLoop[] | null {
    if (!this.hasSelection()) return null;
    if (this.remote) return this.outlineCache;
    return parseSelectionOutline(core_selection_outline());
  }

  /**
   * Chooses how the next selection gesture combines with the current one.
   * The worker queue keeps this ahead of the stroke that follows it.
   */
  setSelectionMode(mode: SelectionMode): void {
    if (this.appliedSelectionMode === mode) return;
    this.appliedSelectionMode = mode;
    const code = selectionModeCode(mode);
    if (this.remote) {
      void this.enqueue(() => this.post({ op: "setSelectionMode", mode: code }));
      return;
    }
    core_set_selection_mode(code);
  }

  /**
   * Selects the screen rectangle given by four document-space corners (0–1).
   * The corners stay on those pixels when the view rotates afterwards.
   */
  selectViewRect(corners: { x: number; y: number }[]): boolean {
    if (corners.length !== 4) return false;
    const flat = corners.flatMap((point) => [point.x * this.width, point.y * this.height]);
    const payload = flat.join(",");
    if (this.remote) {
      void this.enqueue(async () => {
        const { ok } = this.hydrateSelectionResult(
          await this.post({ op: "selectionPolygon", points: payload }),
        );
        if (ok) this.layerRecords.push({ action: "selectionPolygon", selection: true });
      });
      return true;
    }
    const ok = core_selection_polygon(payload);
    this.selectionCache = selectionInfo();
    if (ok) this.layerRecords.push({ action: "selectionPolygon", selection: true });
    return ok;
  }

  /** Selects the whole canvas. */
  selectAll(): boolean {
    if (this.remote) {
      void this.enqueue(async () => {
        const { ok } = this.hydrateSelectionResult(await this.post({ op: "selectionAll" }));
        if (ok) this.layerRecords.push({ action: "selectionAll", selection: true });
      });
      return true;
    }
    const ok = core_selection_all();
    if (ok) this.layerRecords.push({ action: "selectionAll", selection: true });
    return ok;
  }

  /** A8 selection mask copy, or null when none. */
  selectionMask(): Uint8Array | null {
    if (this.remote) return this.maskCache;
    const mask = core_selection_mask();
    if (!mask.length || mask.length !== this.width * this.height) return null;
    return new Uint8Array(mask);
  }

  /** Inverts the document selection. */
  invertSelection(): boolean {
    if (this.remote) {
      void this.enqueue(async () => {
        const { ok } = this.hydrateSelectionResult(await this.post({ op: "selectionInvert" }));
        if (ok) this.layerRecords.push({ action: "selectionInvert", selection: true });
      });
      return true;
    }
    const ok = core_selection_invert();
    if (ok) this.layerRecords.push({ action: "selectionInvert", selection: true });
    return ok;
  }

  /** Clears the document selection. */
  clearSelection(): boolean {
    if (this.remote) {
      void this.enqueue(async () => {
        const { ok } = this.hydrateSelectionResult(await this.post({ op: "selectionClear" }));
        if (ok) this.layerRecords.push({ action: "selectionClear", selection: true });
      });
      return true;
    }
    const ok = core_selection_clear();
    if (ok) this.layerRecords.push({ action: "selectionClear", selection: true });
    return ok;
  }

  /** Copies the active layer's selected pixels into the session clipboard. */
  copySelection(): boolean {
    if (this.remote) {
      void this.enqueue(async () => {
        this.hydrateSelectionResult(await this.post({ op: "selectionCopy" }));
      });
      return true;
    }
    const ok = core_selection_copy();
    this.clipboardCache = core_selection_clipboard();
    return ok;
  }

  /** Copies the selection, then clears those pixels. Refreshes the canvas (including tiled high-zoom). */
  cutSelection(): boolean {
    if (this.remote) {
      void this.enqueue(async () => {
        const { ok } = this.hydrateSelectionResult(await this.post({ op: "selectionCut" }));
        if (!ok) return;
        this.layerRecords.push({ action: "selectionCut" });
        await this.pullFrame();
      });
      return true;
    }
    const ok = core_selection_cut();
    this.clipboardCache = core_selection_clipboard();
    if (ok) {
      this.layerRecords.push({ action: "selectionCut" });
      this.present();
    }
    return ok;
  }

  /** Pastes the session clipboard onto the active layer at the copied position (including tiled high-zoom). */
  pasteSelection(): boolean {
    if (this.remote) {
      void this.enqueue(async () => {
        const { ok } = this.hydrateSelectionResult(await this.post({ op: "selectionPaste" }));
        if (!ok) return;
        this.layerRecords.push({ action: "selectionPaste" });
        await this.pullFrame();
      });
      return true;
    }
    const ok = core_selection_paste();
    if (ok) {
      this.layerRecords.push({ action: "selectionPaste" });
      this.present();
    }
    return ok;
  }

  /** True when a copied selection can be pasted onto the current canvas. */
  hasSelectionClipboard(): boolean {
    if (this.remote) return this.clipboardCache;
    return core_selection_clipboard();
  }

  /**
   * Keeps the bitmap at document resolution and writes the CSS box from Rust.
   * Only re-presents when the canvas backing store dimensions actually changed
   * (CSS box resize never clears canvas pixels, so resume/resize stays free).
   */
  resizeToStage(stage: HTMLElement): void {
    let resizedBacking = false;
    if (this.canvas.width !== this.width) {
      this.canvas.width = this.width;
      resizedBacking = true;
    }
    if (this.canvas.height !== this.height) {
      this.canvas.height = this.height;
      resizedBacking = true;
    }
    const parsed = JSON.parse(view_command("{}", JSON.stringify({
      op: "layout",
      stageW: stage.clientWidth,
      stageH: stage.clientHeight,
      docW: this.width,
      docH: this.height,
    }))) as { ok?: boolean; layoutW?: number; layoutH?: number };
    if (parsed.ok && parsed.layoutW && parsed.layoutH) {
      const cssW = `${parsed.layoutW}px`;
      const cssH = `${parsed.layoutH}px`;
      if (this.canvas.style.width !== cssW) this.canvas.style.width = cssW;
      if (this.canvas.style.height !== cssH) this.canvas.style.height = cssH;
      // Keep the surface box explicit so hiding `#drawCanvas` in tiled mode never collapses it.
      const surface = this.canvas.parentElement;
      if (surface) {
        if (surface.style.width !== cssW) surface.style.width = cssW;
        if (surface.style.height !== cssH) surface.style.height = cssH;
      }
    }
    if (resizedBacking) this.present();
  }

  /** Writes the open layer stack as a PSD. Empty output is a failed encode. */
  exportPsd(): Promise<Uint8Array> {
    if (this.remote) {
      return this.enqueue(async () => {
        const bytes = (await this.post({ op: "exportPsd" })) as Uint8Array;
        if (!bytes?.length) throw new Error("导出 PSD 失败");
        return bytes;
      });
    }
    const bytes = core_export_psd();
    if (!bytes.length) return Promise.reject(new Error("导出 PSD 失败"));
    return Promise.resolve(bytes);
  }

  /** Exports the composited frame as a PNG blob (skips onion skin and guide layers). */
  async exportComposite(): Promise<Blob> {
    const rgba = await this.readExportCompositeRgba();
    return this.rgbaToPng(rgba);
  }

  /** Reads the current-frame export composite RGBA (without onion skin or guide layers). */
  private async readExportCompositeRgba(): Promise<Uint8Array> {
    if (this.remote) {
      return this.enqueue(async () => {
        const bytes = (await this.post({ op: "exportComposite" })) as Uint8Array;
        return bytes instanceof Uint8Array ? bytes : new Uint8Array();
      });
    }
    this.flushPresent();
    return new Uint8Array(core_export_composite());
  }

  /** Reads one frame composite used by animation export (optionally transparent without bottom background). */
  private async readExportFrameRgba(frame: number, transparent = false): Promise<Uint8Array> {
    if (this.remote) {
      return this.enqueue(async () => {
        const bytes = (await this.post({ op: "exportFrameAt", frame, transparent })) as Uint8Array;
        return bytes instanceof Uint8Array ? bytes : new Uint8Array();
      });
    }
    this.flushPresent();
    return new Uint8Array(transparent ? core_export_frame_at_transparent(frame) : core_export_frame_at(frame));
  }

  /** Exports one animation frame as PNG bytes at document resolution (optionally transparent). */
  async exportFramePngAt(frame: number, transparent = false): Promise<Uint8Array> {
    const rgba = await this.readExportFrameRgba(frame, transparent);
    const blob = await this.rgbaToPng(rgba);
    return new Uint8Array(await blob.arrayBuffer());
  }

  /** Encodes straight RGBA as a PNG blob at the document size. */
  private rgbaToPng(rgba: Uint8Array): Promise<Blob> {
    const need = this.width * this.height * 4;
    if (rgba.length !== need) return Promise.reject(new Error("导出画面失败"));
    const scratch = document.createElement("canvas");
    scratch.width = this.width;
    scratch.height = this.height;
    const ctx = scratch.getContext("2d", { colorSpace: "srgb" });
    if (!ctx) return Promise.reject(new Error("2d context unavailable"));
    const image = new ImageData(this.width, this.height);
    image.data.set(rgba);
    ctx.putImageData(image, 0, 0);
    return new Promise((resolve, reject) => {
      scratch.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("toBlob failed"))), "image/png");
    });
  }

  /** Opens a flattened image as the single layer. Strokes are not restored. */
  async importComposite(blob: Blob): Promise<void> {
    const bitmap = await createImageBitmap(blob);
    const scratch = document.createElement("canvas");
    scratch.width = this.width;
    scratch.height = this.height;
    const ctx = scratch.getContext("2d", { colorSpace: "srgb" });
    if (!ctx) {
      bitmap.close();
      throw new Error("2d context unavailable");
    }
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, this.width, this.height);
    ctx.drawImage(bitmap, 0, 0, this.width, this.height);
    bitmap.close();
    const pixels = ctx.getImageData(0, 0, this.width, this.height).data;
    const rgba = new Uint8Array(pixels);
    if (this.remote) {
      await this.enqueue(async () => {
        await this.post({ op: "loadRgba", bytes: rgba });
        await this.refreshLayerCache();
        await this.pullFrame();
      });
      return;
    }
    core_load_rgba(rgba);
    this.present();
  }

  /**
   * Fast binary draft export for off-main autosave: skips base64 stringification
   * and layer preview encoding completely.
   */
  async exportDraftBytes(): Promise<{
    width: number;
    height: number;
    background: string;
    bytes: Uint8Array;
    head: number;
  }> {
    const run = async () => {
      const bytes = this.remote
        ? ((await this.post({ op: "documentExportDraft" })) as Uint8Array)
        : new Uint8Array(core_document_export_draft());
      if (!bytes?.length) {
        throw new Error(`草稿导出为空 (${this.remote ? "后台" : "主线程"})`);
      }
      const background = this.remote
        ? String((await this.post({ op: "paperHex" })) ?? "") || "#ffffff"
        : core_paper_hex() || "#ffffff";
      const head = (await this.historyState()).rev;
      return { width: this.width, height: this.height, background, bytes, head };
    };
    if (this.remote) return this.enqueue(run);
    this.flushPresent();
    await yieldToUi();
    return run();
  }

  /**
   * Fast binary project export (full `HCPD` including capped undo/redo) for manual save.
   * Zero base64, zero JSON, zero full-res layer PNGs.
   */
  async exportProjectBytes(): Promise<{
    width: number;
    height: number;
    background: string;
    bytes: Uint8Array;
    head: number;
  }> {
    const run = async () => {
      const bytes = this.remote
        ? ((await this.post({ op: "documentExport" })) as Uint8Array)
        : new Uint8Array(core_document_export());
      if (!bytes?.length) {
        throw new Error(`文档导出为空 (${this.remote ? "后台" : "主线程"})`);
      }
      const background = this.remote
        ? String((await this.post({ op: "paperHex" })) ?? "") || "#ffffff"
        : core_paper_hex() || "#ffffff";
      const head = (await this.historyState()).rev;
      return { width: this.width, height: this.height, background, bytes, head };
    };
    if (this.remote) return this.enqueue(run);
    this.flushPresent();
    await yieldToUi();
    return run();
  }

  /**
   * Produces a gallery thumbnail PNG blob directly from Rust's downsampled `core_frame_thumb`
   * (no full-resolution frame pull or full-res PNG encode, works in tiled high-zoom mode).
   */
  async exportThumbBlob(maxEdge = 256): Promise<Blob> {
    const packed = this.remote
      ? await this.enqueue(
          async () => (await this.post({ op: "frameThumb", maxSize: maxEdge })) as Uint8Array,
        )
      : (() => {
          this.flushPresent();
          return new Uint8Array(core_frame_thumb(maxEdge));
        })();
    if (!packed || packed.byteLength < 8) {
      throw new Error("缩略图生成失败");
    }
    const view = new DataView(packed.buffer, packed.byteOffset, packed.byteLength);
    const tw = view.getUint32(0, true);
    const th = view.getUint32(4, true);
    const expected = tw * th * 4;
    if (tw <= 0 || th <= 0 || packed.byteLength < 8 + expected) {
      throw new Error("缩略图尺寸异常");
    }
    const scratch = document.createElement("canvas");
    scratch.width = tw;
    scratch.height = th;
    const ctx = scratch.getContext("2d", { colorSpace: "srgb" });
    if (!ctx) throw new Error("2d context unavailable");
    const rgba = new Uint8ClampedArray(packed.buffer as ArrayBuffer, packed.byteOffset + 8, expected);
    ctx.putImageData(new ImageData(rgba, tw, th), 0, 0);
    return new Promise((resolve, reject) => {
      scratch.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("thumb toBlob failed"))), "image/png");
    });
  }

  /**
   * Direct zero-copy binary import of a `.hcpcan` archive into the Rust Session.
   * Inflates ONLY `document.hcpd` inside `paint-worker` (zero base64, zero main-thread inflate).
   */
  async importHcpcanBytes(zipBytes: Uint8Array): Promise<void> {
    this.cancelStroke();
    const syncDimensions = (width: number, height: number): void => {
      if (width > 0 && height > 0 && (width !== this.width || height !== this.height)) {
        this.width = width;
        this.height = height;
        this.canvas.width = width;
        this.canvas.height = height;
        this.frameImage = null;
        this.frameScratch = null;
        this.tileViewport?.onDocumentResized();
      }
    };
    if (this.remote) {
      const owned =
        zipBytes.byteOffset === 0 && zipBytes.byteLength === zipBytes.buffer.byteLength
          ? zipBytes
          : zipBytes.slice();
      await this.enqueue(async () => {
        const res = (await this.post(
          { op: "documentImportHcpcan", zipBytes: owned },
          [owned.buffer as ArrayBuffer],
        )) as { ok?: boolean; width?: number; height?: number } | null;
        if (!res?.ok) throw new Error("无法恢复文档快照");
        syncDimensions(res.width ?? 0, res.height ?? 0);
        await this.refreshLayerCache();
        await this.refreshUndoLabel();
        await this.refreshSelection();
        this.clipboardCache = Boolean(await this.post({ op: "selectionClipboard" }));
        await this.pullFrame();
      });
      this.reinstallBrush();
      return;
    }
    const hcpd = file_hcpcan_read_document_bytes(zipBytes);
    if (!hcpd.length) throw new Error("工程包缺少文档快照");
    if (hcpd.byteLength >= 13) {
      const view = new DataView(hcpd.buffer, hcpd.byteOffset, hcpd.byteLength);
      syncDimensions(view.getUint32(5, true), view.getUint32(9, true));
    }
    if (!core_document_import(hcpd)) {
      throw new Error("无法恢复文档快照");
    }
    this.selectionCache = selectionInfo();
    this.present();
    this.reinstallBrush();
  }

  /**
   * Serializes layers and capped undo/redo for package / draft saves.
   * History rides in `strokes` as `core-history-v1` so board-host needs no fork.
   */
  async exportSnapshot(opts?: { previews?: boolean }): Promise<DocumentSnapshot> {
    if (this.remote) return this.enqueue(() => this.buildSnapshot(opts));
    this.flushPresent();
    // Yield so a pending S/O drag or pointer frame can run before the sync export.
    await yieldToUi();
    return this.buildSnapshot(opts);
  }

  /** Builds a snapshot. Remote callers must already be inside `enqueue`. */
  private async buildSnapshot(opts?: { previews?: boolean }): Promise<DocumentSnapshot> {
    if (this.remote) await this.refreshLayerCache();
    const withPreviews = opts?.previews !== false;
    const rows = this.rows();
    const layers: LayerSnapshot[] = rows.map((layer, order) => {
      const kind = layer.kind === "group" ? "group" : "paint";
      const entry: LayerSnapshot = {
        id: layer.id,
        name: layer.name,
        kind,
        parentId: layer.parentId || "",
        visible: layer.visible,
        locked: layer.locked,
        opacity: layer.opacity,
        order,
        blend: isLayerBlendMode(layer.blend) ? layer.blend : "source-over",
        maskEnabled: Boolean(layer.maskEnabled),
      };
      if (kind === "paint" && withPreviews && !this.remote) {
        const png = this.layerPngDataUrl(layer.id);
        if (png) entry.png = png;
      }
      return entry;
    });
    await yieldToUi();
    // Autosave (`previews: false`) skips the undo stack. A manual snapshot keeps it.
    const bytes = this.remote
      ? ((await this.post({ op: withPreviews ? "documentExport" : "documentExportDraft" })) as Uint8Array)
      : withPreviews
        ? core_document_export()
        : core_document_export_draft();
    if (!bytes?.length) {
      throw new Error(`文档导出是空的 (${this.remote ? "后台" : "主线程"} ${bytes?.constructor?.name ?? "none"} ${withPreviews})`);
    }
    await yieldToUi();
    const strokes: unknown[] = [{ kind: "core-history-v1", data: bytesToBase64(bytes) } satisfies CoreHistoryStroke];
    const paper = this.remote ? String((await this.post({ op: "paperHex" })) ?? "") : core_paper_hex();
    return {
      version: 1,
      width: this.width,
      height: this.height,
      background: paper || "#ffffff",
      activeLayerId: this.activeLayerId(),
      layers,
      strokes,
      params: { ...this.params },
    };
  }

  /**
   * Restores a prior exportSnapshot. Prefers the `core-history-v1` blob so undo
   * returns; without it, flattens layer PNG previews into one layer (no history).
   */
  async importSnapshot(snap: DocumentSnapshot): Promise<void> {
    this.cancelStroke();
    // The gallery index size and the package can disagree. Present drops the
    // frame when they do, so later strokes never show up on the canvas.
    if (snap.width > 0 && snap.height > 0 && (snap.width !== this.width || snap.height !== this.height)) {
      this.width = snap.width;
      this.height = snap.height;
      this.canvas.width = this.width;
      this.canvas.height = this.height;
      this.frameImage = null;
      this.frameScratch = null;
      this.tileViewport?.onDocumentResized();
    }
    const history = (snap.strokes || []).find(isCoreHistoryStroke);
    if (history) {
      const bytes = base64ToBytes(history.data);
      if (this.remote) {
        await this.enqueue(async () => {
          if (!await this.post({ op: "documentImport", bytes }, [bytes.buffer as ArrayBuffer])) {
            throw new Error("无法恢复文档快照");
          }
          await this.refreshLayerCache();
          await this.refreshUndoLabel();
          await this.refreshSelection();
          this.clipboardCache = Boolean(await this.post({ op: "selectionClipboard" }));
          await this.pullFrame();
        });
        this.reinstallBrush();
        return;
      }
      if (!core_document_import(bytes)) {
        throw new Error("无法恢复文档快照");
      }
      this.present();
      this.reinstallBrush();
      return;
    }
    const fallback = await flattenLayerPngs(snap, this.width, this.height);
    if (fallback) {
      if (this.remote) {
        await this.enqueue(async () => {
          await this.post({ op: "loadRgba", bytes: fallback });
          await this.refreshLayerCache();
          await this.refreshSelection();
          await this.pullFrame();
        });
        this.reinstallBrush();
        return;
      }
      core_load_rgba(fallback);
      this.present();
      this.reinstallBrush();
      return;
    }
    throw new Error("快照缺少可恢复的图层数据");
  }

  /**
   * Sends the current preset again after a document replace.
   * `appliedPreset` skips a repeat `setBrush`, but import swapped the session
   * the preset was installed on, so the next stroke would have no tip.
   */
  private reinstallBrush(): void {
    if (this.feelApplied) void this.pushFeel();
    const preset = this.appliedPreset;
    if (!preset) return;
    this.appliedPreset = "";
    this.setParams({ presetId: preset });
  }

  /** Encodes one paint layer as a PNG data URL for gallery / package previews. */
  private layerPngDataUrl(id: string): string | null {
    const rgba = core_layer_rgba(id);
    const expected = this.width * this.height * 4;
    if (rgba.length !== expected) return null;
    const scratch = document.createElement("canvas");
    scratch.width = this.width;
    scratch.height = this.height;
    const ctx = scratch.getContext("2d", { colorSpace: "srgb" });
    if (!ctx) return null;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), this.width, this.height), 0, 0);
    return scratch.toDataURL("image/png");
  }

  /** Drops a queued frame upload. The next open replaces the wasm document. */
  destroy(): void {
    this.painting = false;
    this.brushFrom = null;
    this.pendingRects = [];
    this.cancelPresent();
    this.brushBatchBusy = false;
    this.remote?.destroy();
    this.remote = null;
  }

  /** Starts a history line for tools that change the picture. */
  private beginRecord(sample: PointerSample): void {
    if (
      this.params.tool === "eyedropper" ||
      this.params.tool === "selectRect" ||
      this.params.tool === "selectLasso" ||
      this.params.tool === "selectWand"
    ) {
      this.openSamples = null;
      return;
    }
    this.openSamples = [];
    this.strokeSeed = Math.floor(Math.random() * 0x100000000);
    this.strokeLayerId = this.activeLayerId();
    this.capture(sample);
  }

  /** Adds one document-pixel sample to the open line. */
  private capture(sample: PointerSample): void {
    if (!this.openSamples) return;
    const pressure = this.usingBrush ? brushPressure(sample) : pressureOf(sample);
    this.openSamples.push({
      x: sample.x * this.width,
      y: sample.y * this.height,
      pressure,
    });
  }

  /** Closes the open line so the shell can append it. */
  private finishRecord(sample: PointerSample): void {
    if (!this.openSamples) return;
    this.capture(sample);
    this.finishedStroke = {
      tool: this.params.tool,
      color: this.params.color,
      color2: this.params.color2,
      size: this.params.size,
      opacity: this.params.opacity,
      filled: this.params.filled,
      tolerance: this.params.tolerance,
      sampleAllLayers: this.params.sampleAllLayers,
      maskEditing: this.maskEditing,
      presetId: this.params.presetId,
      seed: this.strokeSeed,
      layerId: this.strokeLayerId,
      samples: this.openSamples,
    };
    this.openSamples = null;
  }

  /**
   * Feeds one brush/eraser sample into the Rust core. Dab spacing along the
   * segment lives in hokusai; tile flush waits for `publish` / pen-up.
   */
  private feedBrush(phase: number, sample: PointerSample): void {
    this.flushBrushMoves();
    const now = sample.time ?? performance.now();
    const pressure = brushPressure(sample, phase === 2, this.lastStrokePressure);
    if (phase !== 2) this.lastStrokePressure = pressure;
    const tiltX = tiltUnit(sample.tiltX);
    const tiltY = tiltUnit(sample.tiltY);
    const from = this.brushFrom;
    const totalDt = phase === 0 ? 5.001 : Math.max(0, (now - (from?.time ?? this.lastMs)) / 1000);
    this.sendCore(phase, sample.x, sample.y, pressure, tiltX, tiltY, totalDt);
    this.lastMs = now;
    this.brushFrom =
      phase === 2
        ? null
        : {
            x: sample.x * this.width,
            y: sample.y * this.height,
            pressure,
            tiltX,
            tiltY,
            time: now,
          };
  }

  /** Appends one `Begin`/`Move`/`End` sample into the shared typed-array batch lanes. */
  private queueBrushSample(phase: number, sample: PointerSample, pressure: number, dtime: number): void {
    if (this.moveCount >= MOVE_CAPACITY) this.flushBrushMoves();
    const i = this.moveCount;
    const o = i * 7;
    this.moveCoords[o] = sample.x;
    this.moveCoords[o + 1] = sample.y;
    this.moveCoords[o + 2] = pressure;
    this.moveCoords[o + 3] = this.params.size;
    this.moveCoords[o + 4] = dtime;
    this.moveCoords[o + 5] = tiltUnit(sample.tiltX);
    this.moveCoords[o + 6] = tiltUnit(sample.tiltY);
    this.movePhases[i] = phase;
    const [red, green, blue, alpha] = this.rgba();
    this.moveColors[i * 4] = red;
    this.moveColors[i * 4 + 1] = green;
    this.moveColors[i * 4 + 2] = blue;
    this.moveColors[i * 4 + 3] = alpha;
    this.moveTools[i] = toolCode(this.params.tool);
    const erase = this.params.tool === "eraser";
    this.moveFlags[i] = (erase ? 1 : 0) | (this.params.filled ? 2 : 0);
    this.moveCount = i + 1;
    this.lastQueued = phase === 1 ? { x: sample.x, y: sample.y, time: sample.time ?? performance.now() } : null;
  }

  /**
   * Appends one move sample to the batch lanes.
   *
   * Samples are appended, never replaced: `getCoalescedEvents` hands us every
   * point the browser captured between frames, and dropping all but the last
   * made a fast stroke a straight chord between frames.
   */
  private queueBrushMove(sample: PointerSample): void {
    const now = sample.time ?? performance.now();
    const from = this.brushFrom?.time ?? this.lastMs;
    if (this.lastQueued && this.lastQueued.x === sample.x && this.lastQueued.y === sample.y) {
      return;
    }
    const pressure = brushPressure(sample, false, this.lastStrokePressure);
    this.lastStrokePressure = pressure;
    // iPad Safari often emits coalesced pointer samples with identical timestamps
    // (`now === from`). Falling back to 0.0001s (10 kHz) artificially explodes
    // Hokusai's Speed1 input; clamp duplicate/sub-ms deltas to ~250 Hz (0.004s).
    const rawDt = (now - from) / 1000;
    const dtime = rawDt >= 0.001 ? rawDt : 0.004;
    this.queueBrushSample(1, sample, pressure, dtime);
    this.lastMs = now;
    this.brushFrom = {
      x: sample.x * this.width,
      y: sample.y * this.height,
      pressure,
      tiltX: tiltUnit(sample.tiltX),
      tiltY: tiltUnit(sample.tiltY),
      time: now,
    };
  }

  /**
   * Starts a remote brush batch when the worker is free.
   * Samples that arrive during the in-flight batch stay queued and go out next.
   */
  private kickRemoteBrushBatch(): void {
    if (!this.remote || this.brushBatchBusy || this.moveCount === 0) return;
    this.flushBrushMoves();
  }

  /** Sends buffered moves as one `core_stroke_batch` before present or pen-up. */
  private flushBrushMoves(): void {
    const count = this.moveCount;
    if (count === 0) return;
    this.moveCount = 0;
    this.lastQueued = null;
    if (this.remote) {
      // Copies so the lanes can be reused before the worker finishes the batch.
      const phases = this.movePhases.slice(0, count);
      const coords = this.moveCoords.slice(0, count * 7);
      const colors = this.moveColors.slice(0, count * 4);
      const tools = this.moveTools.slice(0, count);
      const flags = this.moveFlags.slice(0, count);
      this.brushBatchBusy = true;
      void this.enqueue(async () => {
        try {
          const presented = (await this.post(
            {
              op: "strokeBatch",
              phases,
              coords,
              colors,
              tools,
              flags,
            },
            [phases.buffer, coords.buffer, colors.buffer, tools.buffer, flags.buffer],
          )) as Presented;
          if (typeof presented.undoLabel === "string") {
            this.undoLabel = presented.undoLabel;
          }
          if (typeof presented.historyState === "string") {
            this.cachedHistoryRaw = presented.historyState;
          }
          this.queueBlit(presented);
          this.onBrushBlit?.();
        } finally {
          this.brushBatchBusy = false;
          this.kickRemoteBrushBatch();
        }
      });
      return;
    }
    // Subarrays cost a view, not a copy, so a batch never allocates per frame.
    core_stroke_batch(
      this.movePhases.subarray(0, count),
      this.moveCoords.subarray(0, count * 7),
      this.moveColors.subarray(0, count * 4),
      this.moveTools.subarray(0, count),
      this.moveFlags.subarray(0, count),
    );
  }

  /** Uploads the queued rectangle on the next frame, once. */
  private schedulePresent(): void {
    if (this.presentFrame != null) return;
    this.presentFrame = requestAnimationFrame(() => {
      this.presentFrame = null;
      this.publish();
    });
  }

  /** Uploads the queued rectangle now. Pen-up needs the canvas current before history. */
  private flushPresent(): void {
    this.cancelPresent();
    this.publish();
  }

  /** Drops a queued upload without writing it. Used when a stroke is cancelled. */
  private cancelPresent(): void {
    if (this.presentFrame == null) return;
    cancelAnimationFrame(this.presentFrame);
    this.presentFrame = null;
  }

  /**
   * Flushes deferred brush tiles once per frame, then presents every rectangle
   * the core reported. Fill and gradient commit a document-sized rect, so they
   * still repaint fully — but because the core said so, not because the shell
   * guesses from a dirty area.
   */
  /** Dispatches at most one in-flight shape preview RPC (latest-wins pacing). */
  private flushShapeMove(): void {
    if (!this.painting || !this.pendingShapeMove) return;
    if (this.remote && this.shapeMoveInFlight) return;
    const sample = this.pendingShapeMove;
    this.pendingShapeMove = null;
    if (!this.remote) {
      this.send(1, sample);
      return;
    }
    const now = sample.time ?? performance.now();
    const dtime = Math.max(0, (now - this.lastMs) / 1000);
    this.lastMs = now;
    const rgba = this.rgba();
    const rgba2 = this.rgba2();
    const tool = toolCode(this.params.tool);
    const filled = this.params.filled;
    const diameter = this.params.size;
    const pressure = pressureOf(sample);
    const xtilt = tiltUnit(sample.tiltX);
    const ytilt = tiltUnit(sample.tiltY);
    this.shapeMoveInFlight = true;
    void this.enqueue(async () => {
      try {
        const presented = (await this.post({
          op: "stroke",
          phase: 1,
          x: sample.x,
          y: sample.y,
          pressure,
          diameter,
          rgba,
          rgba2,
          erase: false,
          tool,
          filled,
          dtime,
          xtilt,
          ytilt,
        })) as Presented;
        this.queueBlit(presented);
      } finally {
        this.shapeMoveInFlight = false;
        if (this.painting && this.pendingShapeMove) {
          this.flushShapeMove();
        }
      }
    });
  }

  private publish(): void {
    this.flushBrushMoves();
    this.flushShapeMove();
    if (this.remote) return;
    this.collectDirty();
    const rects = this.pendingRects;
    this.pendingRects = [];
    for (const rect of rects) this.presentRect(rect);
  }

  /** Sends one sample with default pressure/tilt/dtime for shapes and one-shots. */
  private send(phase: number, sample: PointerSample): boolean {
    const now = sample.time ?? performance.now();
    const dtime = phase === 0 ? 5.001 : Math.max(0, (now - this.lastMs) / 1000);
    this.lastMs = now;
    return this.sendCore(
      phase,
      sample.x,
      sample.y,
      this.usingBrush ? brushPressure(sample) : pressureOf(sample),
      tiltUnit(sample.tiltX),
      tiltUnit(sample.tiltY),
      dtime,
    );
  }

  /** Forwards one sample to wasm and unions any brush dirty rectangle. */
  private sendCore(
    phase: number,
    x: number,
    y: number,
    pressure: number,
    xtilt: number,
    ytilt: number,
    dtime: number,
  ): boolean {
    const erase = this.params.tool === "eraser";
    if (this.remote) {
      const rgba = this.rgba();
      const rgba2 = this.rgba2();
      const tool = toolCode(this.params.tool);
      const filled = this.params.filled;
      const diameter = this.params.size;
      const select = isSelectTool(this.params.tool);
      void this.enqueue(async () => {
        const presented = (await this.post({
          op: "stroke",
          phase,
          x,
          y,
          pressure,
          diameter,
          rgba,
          rgba2,
          erase,
          tool,
          filled,
          dtime,
          xtilt,
          ytilt,
        })) as Presented;
        this.queueBlit(presented);
        if (phase === 2) {
          await this.refreshUndoLabel();
          if (select) await this.refreshSelection();
        }
      });
      return true;
    }
    return core_stroke(
      phase,
      x,
      y,
      pressure,
      this.params.size,
      ...this.rgba(),
      ...this.rgba2(),
      erase,
      toolCode(this.params.tool),
      this.params.filled,
      dtime,
      xtilt,
      ytilt,
    );
  }

  /**
   * Pulls every rectangle the core dirtied since the last present.
   * `core_dirty_rects` flushes deferred tiles first, so this is also the point
   * where a frame's dabs reach the layer.
   */
  private collectDirty(): void {
    const flat = core_dirty_rects();
    for (let i = 0; i + 3 < flat.length; i += 4) {
      const clamped = clampDirty(
        { x: flat[i]!, y: flat[i + 1]!, width: flat[i + 2]!, height: flat[i + 3]! },
        this.width,
        this.height,
      );
      if (clamped) this.pendingRects.push(clamped);
    }
  }

  /** Current brush color as straight RGBA; `opacity` scales the alpha lane. */
  private rgba(): [number, number, number, number] {
    const [red, green, blue] = parseHex(this.params.color);
    return [red, green, blue, this.alphaByte()];
  }

  /** Secondary color (gradient end) as straight RGBA; shares the stroke alpha. */
  private rgba2(): [number, number, number, number] {
    const [red, green, blue] = parseHex(this.params.color2);
    return [red, green, blue, this.alphaByte()];
  }

  /** Stroke alpha as an 8-bit lane, clamped so a 0 opacity still paints nothing. */
  private alphaByte(): number {
    const raw = this.params.opacity;
    if (raw == null) return 255;
    return Math.max(0, Math.min(255, Math.round(raw * 255)));
  }

  /** Copies the whole Rust frame onto the host canvas (or invalidates tiled cache). */
  private present(): void {
    if (this.remote) {
      void this.enqueue(() => this.pullFrame());
      return;
    }
    if (!this.onionPreview && this.tileViewport?.invalidateAll()) return;
    this.presentFullMain();
  }

  /** Main-thread full-frame composite onto `#drawCanvas`. */
  private presentFullMain(): void {
    // Commit any deferred brush tiles before compositing the full frame.
    this.collectDirty();
    this.pendingRects = [];
    const frame = core_frame();
    const need = this.width * this.height * 4;
    if (frame.length !== need) return;
    if (!this.frameImage || this.frameImage.width !== this.width || this.frameImage.height !== this.height) {
      this.frameImage = new ImageData(this.width, this.height);
      this.frameScratch = this.frameImage.data;
    }
    this.frameScratch!.set(frame);
    this.ctx.putImageData(this.frameImage, 0, 0);
  }

  /**
   * Copies one composited rectangle onto the host canvas (or patches tiled cache).
   */
  private presentRect(rect: DirtyRect): void {
    const area = rect.width * rect.height;
    if (area <= 0) return;
    const frame = core_frame_rect(rect.x, rect.y, rect.width, rect.height);
    if (frame.length !== area * 4) return;
    if (
      this.tileViewport?.applyDirtyRects(
        [rect.x, rect.y, rect.width, rect.height],
        frame,
      )
    ) {
      return;
    }
    this.ensureRectPool(rect.width, rect.height);
    const stride = this.rectCapW * 4;
    const rowBytes = rect.width * 4;
    const scratch = this.rectScratch!;
    for (let y = 0; y < rect.height; y += 1) {
      scratch.set(frame.subarray(y * rowBytes, (y + 1) * rowBytes), y * stride);
    }
    this.ctx.putImageData(this.rectImage!, rect.x, rect.y, 0, 0, rect.width, rect.height);
  }

  /**
   * Grows the dirty-rect upload buffer up to the canvas size.
   * Smaller rects reuse it; the buffer is not shrunk.
   */
  private ensureRectPool(width: number, height: number): void {
    const capW = Math.min(this.width, Math.max(this.rectCapW, width));
    const capH = Math.min(this.height, Math.max(this.rectCapH, height));
    if (this.rectImage && this.rectCapW === capW && this.rectCapH === capH) return;
    this.rectImage = new ImageData(capW, capH);
    this.rectScratch = this.rectImage.data;
    this.rectCapW = capW;
    this.rectCapH = capH;
  }

  /** Asks the core to change the layer stack and remembers structural edits. */
  private command(body: { op: string; [key: string]: unknown }): { ok: boolean; active: string; layers: LayerRow[] } {
    if (this.remote) {
      void this.applyLayer(body);
      return this.layerCache;
    }
    const answer = this.stack(body);
    if (answer.ok && recordedLayerOp(body.op)) {
      const { op, ...rest } = body;
      this.layerRecords.push({ action: op, ...rest });
    }
    return answer;
  }

  /**
   * Applies one layer command and waits for the worker when painting is off-main.
   * The panel reads `listLayers` after this resolves.
   */
  applyLayer(body: { op: string; [key: string]: unknown }): Promise<LayerAnswer> {
    if (!this.remote) return Promise.resolve(this.command(body));
    return this.enqueue(async () => {
      const parsed = JSON.parse(String(await this.post({ op: "layer", command: JSON.stringify(body) }))) as {
        ok?: boolean;
        active?: string;
        layers?: LayerRow[];
      };
      const answer: LayerAnswer = {
        ok: Boolean(parsed.ok),
        active: parsed.active ?? "",
        layers: parsed.layers ?? [],
      };
      this.layerCache = answer;
      if (answer.ok && recordedLayerOp(body.op)) {
        const { op, ...rest } = body;
        this.layerRecords.push({ action: op, ...rest });
        await this.refreshUndoLabel();
      }
      return answer;
    });
  }

  /** Runs one animation command and returns the timeline JSON. */
  async animationCommand(body: object): Promise<string> {
    const command = JSON.stringify(body);
    const isQuery = (body as { op?: string }).op === "query";
    const prevOnion = this.onionPreview;
    if (this.remote) {
      const raw = String((await this.post({ op: "animation", command })) ?? "");
      this.noteOnion(raw);
      // Read-only timeline queries (e.g. post-stroke refreshAnimation) do not alter
      // canvas pixels; skipping `present()` prevents wiping tiled-viewport caches.
      if (!isQuery || this.onionPreview !== prevOnion) {
        await this.refreshLayerCache();
        this.present();
      }
      return raw;
    }
    const raw = core_animation(command);
    this.noteOnion(raw);
    if (!isQuery || this.onionPreview !== prevOnion) {
      this.present();
    }
    return raw;
  }

  /** Remembers whether the last timeline answer asked for an onion preview. */
  private noteOnion(raw: string): void {
    try {
      const parsed = JSON.parse(raw) as { onionOn?: boolean };
      this.onionPreview = Boolean(parsed.onionOn);
    } catch {
      this.onionPreview = false;
    }
  }

  /** Thumbnail bytes for one frame: width, height, then RGBA. Onion skin is excluded. */
  async frameThumbAt(frame: number, maxSize: number): Promise<Uint8Array> {
    if (this.remote) {
      const raw = await this.post({ op: "frameThumbAt", frame, maxSize });
      return raw instanceof Uint8Array ? raw : new Uint8Array();
    }
    return core_frame_thumb_at(frame, maxSize);
  }

  /** Thumbnail bytes for one layer on one frame. Other layers are not included. */
  async celThumbAt(id: string, frame: number, maxSize: number): Promise<Uint8Array> {
    if (this.remote) {
      const raw = await this.post({ op: "celThumbAt", idKey: id, frame, maxSize });
      return raw instanceof Uint8Array ? raw : new Uint8Array();
    }
    return core_cel_thumb_at(id, frame, maxSize);
  }

  /** Latest layer rows, bottom to top, plus the active id. */
  private rows(): LayerRow[] {
    return this.stack().layers;
  }

  /** Reads the layer stack. `body` defaults to a list query. */
  private stack(body: object = { op: "list" }): { ok: boolean; active: string; layers: LayerRow[] } {
    if (this.remote && (body as { op?: string }).op === "list") return this.layerCache;
    const parsed = JSON.parse(core_layer(JSON.stringify(body))) as {
      ok?: boolean;
      active?: string;
      layers?: LayerRow[];
    };
    return { ok: Boolean(parsed.ok), active: parsed.active ?? "", layers: parsed.layers ?? [] };
  }
}

/** Parses the session history JSON. A bad payload reads as the blank-canvas cursor. */
function parseHistoryState(raw: string): HistoryState {
  try {
    const parsed = JSON.parse(raw) as Partial<HistoryState>;
    const undoDepth = Number(parsed.undoDepth) || 0;
    return {
      rev: Number(parsed.rev) || 0,
      parent: Number(parsed.parent) || 0,
      nextRev: Number(parsed.nextRev) || 1,
      undoDepth,
      totalUndoDepth: Number(parsed.totalUndoDepth) || undoDepth,
      redoDepth: Number(parsed.redoDepth) || 0,
      undoLabel: typeof parsed.undoLabel === "string" ? parsed.undoLabel : "",
      pendingSpillSteps: Number(parsed.pendingSpillSteps) || 0,
      spilledChunks: Number(parsed.spilledChunks) || 0,
      needsSpillLoad:
        typeof parsed.needsSpillLoad === "number" ? parsed.needsSpillLoad : null,
    };
  } catch {
    return {
      rev: 0,
      parent: 0,
      nextRev: 1,
      undoDepth: 0,
      totalUndoDepth: 0,
      redoDepth: 0,
      undoLabel: "",
      pendingSpillSteps: 0,
      spilledChunks: 0,
      needsSpillLoad: null,
    };
  }
}

/** Layer commands that belong in the operation log. Selection, mask-edit, and live previews do not. */
function recordedLayerOp(op: string): boolean {
  return (
    op !== "list" &&
    op !== "active" &&
    op !== "maskEditing" &&
    op !== "opacityPreview" &&
    op !== "filterBegin" &&
    op !== "filterPreview" &&
    op !== "filterCancel"
  );
}

/** Normalizes a layer tag color number into `0..=7`. */
function clampTagColor(value: number | undefined): LayerTagColor {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  const n = Math.round(value);
  if (n < 1 || n > 7) return 0;
  return n as LayerTagColor;
}

/** Integer tool code shared with `hcp_core_stroke`. */
function toolCode(tool: BrushTool): number {
  switch (tool) {
    case "fill":
      return 2;
    case "line":
      return 3;
    case "rect":
      return 4;
    case "ellipse":
      return 5;
    case "eyedropper":
      return 6;
    case "selectRect":
      return 7;
    case "selectLasso":
      return 8;
    case "selectWand":
      return 9;
    case "gradient":
      return 10;
    default:
      return 0;
  }
}

type SelectionInfo = {
  active: boolean;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
};

/** Integer mode shared with the Rust selection session. */
function selectionModeCode(mode: SelectionMode): number {
  switch (mode) {
    case "add":
      return 1;
    case "subtract":
      return 2;
    case "intersect":
      return 3;
    default:
      return 0;
  }
}

/** Parses the Rust `{ "loops": [[x,y,...], ...] }` payload into closed polylines. */
function parseSelectionOutline(raw: string): SelectionLoop[] | null {
  try {
    const parsed = JSON.parse(raw) as { loops?: number[][] };
    const loops = (parsed.loops ?? [])
      .map((flat) => {
        const points: SelectionLoop = [];
        for (let i = 0; i + 1 < flat.length; i += 2) {
          points.push({ x: flat[i] ?? 0, y: flat[i + 1] ?? 0 });
        }
        return points;
      })
      .filter((points) => points.length >= 3);
    return loops.length > 0 ? loops : null;
  } catch {
    return null;
  }
}

/** Parses `core_selection_info` JSON into a typed row. */
function selectionInfo(): SelectionInfo {
  try {
    return JSON.parse(core_selection_info()) as SelectionInfo;
  } catch {
    return { active: false };
  }
}

/** Clamps brush diameter into the engine's valid 1..=128 px range. */
function clampBrushSize(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(128, Math.max(1, value));
}

/** Clamps fill / wand tolerance into the slider range. */
function clampTolerance(value: number): number {
  if (!Number.isFinite(value)) return 32;
  return Math.min(255, Math.max(1, Math.round(value)));
}

/** True for drag-preview shape tools whose intermediate moves are latest-wins. */
function isShapeTool(tool: BrushTool): boolean {
  return tool === "line" || tool === "rect" || tool === "ellipse" || tool === "gradient";
}

/** Lets the browser paint / handle input before the next sync wasm chunk. */
function yieldToUi(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/** True for document-selection tools that do not write layer pixels. */
function isSelectTool(tool: BrushTool): boolean {
  return tool === "selectRect" || tool === "selectLasso" || tool === "selectWand";
}

/** Unions two document rectangles. An empty side is dropped. */
function unionDirty(current: DirtyRect | null, next: DirtyRect): DirtyRect {
  if (!current) return next;
  const x0 = Math.min(current.x, next.x);
  const y0 = Math.min(current.y, next.y);
  const x1 = Math.max(current.x + current.width, next.x + next.width);
  const y1 = Math.max(current.y + current.height, next.y + next.height);
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** Clips a brush rectangle to the document. Returns null when nothing remains. */
function clampDirty(rect: DirtyRect, width: number, height: number): DirtyRect | null {
  const x0 = Math.max(0, rect.x);
  const y0 = Math.max(0, rect.y);
  const x1 = Math.min(width, rect.x + rect.width);
  const y1 = Math.min(height, rect.y + rect.height);
  if (x1 <= x0 || y1 <= y0) return null;
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** Clamps normalized feel knobs into `0..=1`. */
function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/**
 * Resolves stroke pressure without faking pressure from speed.
 * On stylus pen-up (`isEnd && pointerType === "pen"`), preserves `0` so the tail
 * tapers instead of stamping a mid-pressure blob; non-pen devices keep `fallback`.
 */
function brushPressure(sample: PointerSample, isEnd = false, fallback = 0.5): number {
  if (isEnd && sample.pointerType === "pen" && sample.pressure != null && Number.isFinite(sample.pressure)) {
    return Math.min(PRESSURE_GAIN_MAX, Math.max(0, sample.pressure));
  }
  return clampMappedPressure(sample.pressure ?? 0, fallback);
}

/** Pointer Events tilt is degrees. libmypaint wants -1..1. */
function tiltUnit(degrees: number | undefined): number {
  if (degrees == null || !Number.isFinite(degrees)) return 0;
  return Math.max(-1, Math.min(1, degrees / 90));
}

/** Pressure defaults to a full press when a shape tool omits it. */
function pressureOf(sample: PointerSample | undefined): number {
  const pressure = sample?.pressure;
  return pressure != null && pressure > 0 ? pressure : 1;
}

/** Parses a #rgb or #rrggbb color. Unknown text becomes black. */
function parseHex(hex: string): [number, number, number] {
  const text = hex.trim().replace("#", "");
  const full = text.length === 3 ? text.split("").map((ch) => ch + ch).join("") : text;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return [0, 0, 0];
  return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)];
}

/** Narrows snapshot stroke entries that hold the core undo blob. */
function isCoreHistoryStroke(value: unknown): value is CoreHistoryStroke {
  if (!value || typeof value !== "object") return false;
  const row = value as { kind?: unknown; data?: unknown };
  return row.kind === "core-history-v1" && typeof row.data === "string";
}

/** Encodes wasm bytes for JSON-safe storage inside DocumentSnapshot.strokes. */
function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    const slice = bytes.subarray(offset, offset + chunk);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/** Decodes a `core-history-v1` payload back into wasm import bytes. */
function base64ToBytes(data: string): Uint8Array {
  const binary = atob(data);
  const out = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) {
    out[index] = binary.charCodeAt(index);
  }
  return out;
}

/**
 * Draws visible paint-layer PNG previews bottom-to-top onto one RGBA buffer.
 * Used only when a snapshot lacks `core-history-v1` (no undo restore).
 */
async function flattenLayerPngs(
  snap: DocumentSnapshot,
  width: number,
  height: number,
): Promise<Uint8Array | null> {
  const layers = (snap.layers || []).filter((layer) => layer.kind !== "group" && layer.png);
  if (!layers.length) return null;
  const scratch = document.createElement("canvas");
  scratch.width = width;
  scratch.height = height;
  const ctx = scratch.getContext("2d", { colorSpace: "srgb" });
  if (!ctx) return null;
  ctx.fillStyle = snap.background || "#ffffff";
  ctx.fillRect(0, 0, width, height);
  const ordered = [...layers].sort((a, b) => a.order - b.order);
  for (const layer of ordered) {
    if (layer.visible === false || !layer.png) continue;
    const bitmap = await createImageBitmap(await (await fetch(layer.png)).blob());
    ctx.globalAlpha = Number.isFinite(layer.opacity) ? Math.min(1, Math.max(0, layer.opacity)) : 1;
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
  }
  ctx.globalAlpha = 1;
  return new Uint8Array(ctx.getImageData(0, 0, width, height).data.buffer);
}
