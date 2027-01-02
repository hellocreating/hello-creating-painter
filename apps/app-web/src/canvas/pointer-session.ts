// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Canvas pointer session: zoom marquee, pan, long-press eyedropper, strokes,
 * and the desktop Shift-drag that changes brush size without painting.
 *
 * The host owns keys, chrome, and autosave. This module only decides what a
 * pointer on the canvas means, and tells the host when a view or a stroke settled.
 */

import {
  LASSO_DARK_CLASS,
  LASSO_LIGHT_CLASS,
  SELECT_LASSO_PREVIEW_CLASS,
  SELECT_MARQUEE_CLASS,
  ZOOM_MARQUEE_CLASS,
} from "./selection-tw";
import { watch } from "vue";
import type { BrushEngine, BrushTool, PointerSample, SelectionMode } from "@hcp/brush-api";
import { feelSettings } from "./feel-settings";
import { mapPressure } from "./pressure-settings";
import { shellScale } from "../shell-scale";
import { sizeToT, tToSize } from "../chrome/so-bars";
import type { CanvasViewportHandle } from "./viewport";
import {
  cancelPluginPointer,
  offerStrokeSamples,
  pluginToolActive,
  sendPluginPointer,
} from "../plugins/plugin-input";
import type { WetOverlayHandle } from "./wet-overlay";

/** Strokes that should fade chrome they are about to draw through. */
const PAINT_DODGE_TOOLS = new Set<BrushTool>([
  "brush",
  "eraser",
  "fill",
  "gradient",
  "line",
  "rect",
  "ellipse",
]);

/** Paint tools that yield to a still long-press and sample a colour instead. */
const LONG_PRESS_PICK_TOOLS = new Set<BrushTool>(["brush", "eraser"]);

/** Drag-preview shape tools whose intermediate coalesced samples can collapse to the tip. */
const SHAPE_PREVIEW_TOOLS = new Set<BrushTool>(["line", "rect", "ellipse", "gradient"]);
/**
 * Still hold that becomes an eyedropper instead of a dot.
 * Long enough, and tight enough, that a pause at the start of a stroke
 * does not start a colour sample.
 */
const HOLD_PICK_MS = 700;
/** Movement past this (CSS px) means the user is drawing, not sampling. */
const HOLD_PICK_SLOP = 4;
/** Tighter slop for stylus tips so short strokes start with minimal deadzone. */
const HOLD_PICK_SLOP_PEN = 2;
/** Stillness for QuickShape, looser than the eyedropper so a jittery tip can pause. */
const HOLD_SHAPE_SLOP_MOUSE = 7;
/** Pen and finger pause tolerance, in CSS pixels (absorbs 120Hz Apple Pencil micro-jitter). */
const HOLD_SHAPE_SLOP_PEN = 12;
/** After a snap, travel this far in CSS pixels before the shape scales or rotates. */
const QUICK_DRAG_UNLOCK_PX = 9;
/** A drag smaller than this on either side stays a click-to-zoom. */
const ZOOM_MARQUEE_MIN_PX = 8;
/**
 * Horizontal CSS pixels that sweep the S-bar log size from 1 to 128.
 * Matches the mobile virtual-slider travel so the two gestures feel related.
 */
const SHIFT_SIZE_TRAVEL_PX = 180;

/** Pointer waiting to become either a stroke or a temporary eyedropper. */
type ArmedPress = {
  pointerId: number;
  x: number;
  y: number;
  tool: BrushTool;
  /** Down point plus every move still inside the slop, oldest first. */
  samples: PointerSample[];
  timer: number;
  picking: boolean;
};

export type CanvasPointerDeps = {
  canvas: HTMLCanvasElement;
  /** Optional high-zoom tiled viewport canvas sharing the same pointer pipeline. */
  tileCanvas?: HTMLCanvasElement | null;
  stage: HTMLElement;
  viewport: CanvasViewportHandle;
  engine: BrushEngine;
  /** True while the space bar is held. The host owns the key. */
  spaceDown(): boolean;
  /** True while a multi-touch gesture owns the pointers. */
  isPinching(): boolean;
  /** Closes UI that should not stay open over a new press. */
  dismissTransientUi(): void;
  /** A pan or zoom finished and should be drafted. */
  noteView(): void;
  /** Copies the engine colour back into the chrome. */
  syncToolbar(): void;
  /** A stroke or a colour sample finished; the host can autosave. */
  commitEdit(): void;
  /** Hides the brush ring while the view is being dragged. */
  hideCursor(): void;
  /** A paint stroke moved. Client pixels, so chrome can fade out of the way. */
  notePaintPoint?(clientX: number, clientY: number): void;
  /** The paint stroke ended or was cancelled. Chrome should come back. */
  endPaintDodge?(): void;
  /**
   * Tool the rail is showing. Null while a view tool (hand / zoom) owns the
   * stage. The engine tool can lag behind the rail after a colour pick.
   */
  paintTool(): BrushTool | null;
  /** Persistent mode for the next selection gesture. */
  selectionMode(): SelectionMode;
  /**
   * True on dock chrome when the active tool uses brush diameter.
   * Float chrome, fill, selection, and view tools stay off so Shift still
   * adds to a selection and pan/zoom keep the pointer.
   */
  canShiftResize?(): boolean;
  /** Writes diameter through the host size path (S bar / engine). */
  applyBrushSize?(size: number): void;
  /** A locked shape was released and is waiting for edit or commit. */
  onQuickShapePending?(): void;
  /** True while the edit handles own the canvas pointer. */
  quickShapeEditing?(): boolean;
  /** Optional disposable zero-latency wet ink overlay aligned over `canvas`. */
  wetOverlay?: WetOverlayHandle | null;
  /** Commits a shape that is waiting after pen-up. */
  commitQuickShape?(): void;
};

export type CanvasPointerHandle = {
  /** True only during a live stroke, not while a view tool is selected. */
  isDrawing(): boolean;
  /**
   * Second finger landed. Drops a pending marquee or long-press without
   * painting a dot, and cancels a stroke that already started.
   */
  cancel(): void;
  /** True after hold recognition locked the open stroke. */
  isQuickShapeLocked(): boolean;
  /** True after the locked shape has moved away from the hold point. */
  quickShapeDragged(): boolean;
  /** Second finger is down during a locked drag: rotate in 15° steps. */
  setQuickMagnet(on: boolean): void;
  /** Snaps the locked shape when a second finger lands without a drag. */
  perfectQuickShape(): void;
  /** Ends a shape that stayed open after pen-up. */
  commitQuickShape(): void;
  /** True while a released shape is waiting to be edited or committed. */
  isQuickShapePending(): boolean;
  /** Drops listeners and any overlay. */
  destroy(): void;
};

/**
 * Attaches canvas pointer listeners and returns the session the host can cancel.
 */
export function createCanvasPointer(deps: CanvasPointerDeps): CanvasPointerHandle {
  const { canvas, tileCanvas, stage, viewport, engine } = deps;
  const hitTargets: HTMLCanvasElement[] = tileCanvas ? [canvas, tileCanvas] : [canvas];

  let drawing = false;
  let activePointerId: number | null = null;
  let armed: ArmedPress | null = null;
  /** True after the core locked the open stroke into a shape. */
  let quickShaped = false;
  /** True while a hold request is in flight, so late moves wait for the answer. */
  let quickHoldPending = false;
  /** True after a hold check rejected the current pause, preventing repeated RPC spam in place. */
  let quickHoldFailed = false;
  let quickHoldTimer = 0;
  let quickStillX = 0;
  let quickStillY = 0;
  let quickMoved = false;
  let quickLastSample: PointerSample | null = null;
  let quickBuffered: PointerSample[] = [];
  /** Pointer-up arrived while the hold request was still in flight. */
  let quickRelease: PointerSample | null = null;
  /** Pointer type of the stroke that may snap, used only for hold slop. */
  let quickPointerType = "mouse";
  /** True after the locked shape has been dragged past the unlock distance. */
  let quickDragged = false;
  /** Screen point where the stroke snapped, used to ignore lock-in jitter. */
  let quickSnapX = 0;
  let quickSnapY = 0;
  /** Latest screen point of the shaped stroke. */
  let quickClientX = 0;
  let quickClientY = 0;
  /** True while Shift is held, so a snap that happens under Shift can perfect. */
  let quickShiftHeld = false;
  /** True while a second finger or Shift asks for 15° rotation. */
  let quickMagnet = false;
  /** True after pen-up left a freehand QuickShape or geometric tool shape open for editing. */
  let quickPending = false;
  /** True when `quickPending` belongs to a finished line/rect/ellipse tool stroke (`Phase::End` already sent). */
  let quickToolPending = false;
  /** Last sample of the shaped stroke, used to commit it later. */
  let quickCommitSample: PointerSample | null = null;
  const stopAngleSnapWatch = watch(
    () => feelSettings.angleSnap,
    () => {
      if (!quickShaped || !quickDragged || !quickLastSample) return;
      engine.quickShapeDrag?.(quickLastSample, feelSettings.angleSnap, quickMagnet);
    },
  );
  let panPointerId: number | null = null;
  let lastPanX = 0;
  let lastPanY = 0;
  /** Zoom-tool drag. A short press still steps zoom; a real rectangle fits. */
  let zoomDrag: { pointerId: number; x: number; y: number; moved: boolean } | null = null;
  /** Screen-aligned selection drag. Corners are mapped to the document on release. */
  let selectDrag: { pointerId: number; x: number; y: number } | null = null;
  let selectMarquee: HTMLDivElement | null = null;
  /** Latest finger position for the rect preview; painted at most once a frame. */
  let selectPaintX = 0;
  let selectPaintY = 0;
  let selectPaintRaf = 0;
  /**
   * Screen-space lasso. The drawn path plus a straight close back to the
   * start stay here until release; the mask is built once on pointer-up.
   */
  let lassoPreview: {
    pointerId: number;
    svg: SVGSVGElement;
    dark: SVGPolylineElement;
    light: SVGPolylineElement;
    committed: string;
    originX: number;
    originY: number;
    lastX: number;
    lastY: number;
    tailX: number;
    tailY: number;
    raf: number;
  } | null = null;
  let zoomMarquee: HTMLElement | null = null;
  /** Live Shift-drag size gesture. Null when the pointer is not resizing. */
  let sizeDrag: { pointerId: number; startX: number; startSize: number } | null = null;
  /**
   * Pointer still held after the size gesture ended (Shift released).
   * Remaining movement must not start a stroke.
   */
  let sizeDragSpentId: number | null = null;
  /**
   * Ring buffer of recent numeric samples to dedupe `pointerrawupdate` vs `pointermove`
   * without allocating per-sample strings at 120–240 Hz.
   */
  const SEEN_CAP = 32;
  const seenT = new Float64Array(SEEN_CAP);
  const seenX = new Float32Array(SEEN_CAP);
  const seenY = new Float32Array(SEEN_CAP);
  const seenP = new Float32Array(SEEN_CAP);
  let seenCount = 0;
  let seenCursor = 0;

  function resetSeenSamples(): void {
    seenCount = 0;
    seenCursor = 0;
  }
  /**
   * Toolbar eyedropper drag, with no long-press arm.
   * A temporary long-press pick uses `armed.picking` instead.
   */
  let toolPicking = false;
  /** Latest sample waiting to be picked. Newer moves replace it while one pick is in flight. */
  let pickQueued: PointerSample | null = null;
  /** True while a pick is waiting on the paint worker. */
  let pickBusy = false;
  /** Resolves when the in-flight pick (if any) has written the colour. */
  let pickDone: Promise<void> = Promise.resolve();

  /**
   * Samples the canvas under the pointer into the engine colour.
   * The paint worker answers on a later turn. A burst of moves keeps only
   * the newest point, and nothing is drawn on top of the canvas.
   */
  function sampleColor(sample: PointerSample): void {
    pickQueued = sample;
    if (pickBusy) return;
    pickBusy = true;
    const picker = engine as BrushEngine & {
      pickColor?(sample: PointerSample): Promise<string | null>;
    };
    const drain = (): void => {
      const next = pickQueued;
      pickQueued = null;
      if (!next) {
        pickBusy = false;
        return;
      }
      const job = picker.pickColor
        ? picker.pickColor(next)
        : Promise.resolve(engine.getParams().color);
      pickDone = job.finally(drain).then(() => undefined);
    };
    drain();
  }

  /** Waits until a queued colour sample has been stored on the engine. */
  function whenPickSettled(): Promise<void> {
    if (!pickBusy) return Promise.resolve();
    const pending = pickDone;
    return pending.then(() => whenPickSettled());
  }

  /** Starts an eyedropper drag from the toolbar tool, with no hold delay. */
  function startToolPick(event: PointerEvent, sample: PointerSample): void {
    toolPicking = true;
    activePointerId = event.pointerId;
    drawing = true;
    sampleColor(sample);
  }

  /** Converts a pointer event into a normalized sample for the engine. */
  function sampleFromEvent(event: PointerEvent): PointerSample {
    const { x, y } = viewport.screenToCanvas(event.clientX, event.clientY);
    const sample: PointerSample = {
      x,
      y,
      pointerType: event.pointerType,
      buttons: event.buttons,
      pointerId: event.pointerId,
    };
    // Device pressure runs through the user's curve (or a full press when off).
    // Preserve explicit 0 on stylus pen-up so lifting the nib tapers cleanly.
    if (event.pointerType === "pen") {
      sample.pressure = event.pressure > 0 ? mapPressure(event.pressure) : 0;
    } else if (event.pressure > 0) {
      sample.pressure = mapPressure(event.pressure);
    }
    if ("tiltX" in event) sample.tiltX = event.tiltX;
    if ("tiltY" in event) sample.tiltY = event.tiltY;
    if (Number.isFinite(event.timeStamp)) sample.time = event.timeStamp;
    return sample;
  }

  /**
   * Applies the persistent selection mode with the usual modifier override:
   * Shift adds, Alt subtracts, and Shift+Alt intersects for this gesture only.
   */
  function effectiveSelectionMode(event: PointerEvent): SelectionMode {
    if (event.shiftKey && event.altKey) return "intersect";
    if (event.altKey) return "subtract";
    if (event.shiftKey) return "add";
    return deps.selectionMode();
  }

  /**
   * Expands one pointer event into every sample the browser coalesced.
   * `pointermove` alone is about one point per frame; the rest of a fast
   * curve is in this list. Without it, libmypaint draws straight chords.
   */
  function samplesFromEvent(event: PointerEvent): PointerSample[] {
    const coalesced = typeof event.getCoalescedEvents === "function" ? event.getCoalescedEvents() : [];
    const events = coalesced.length > 0 ? coalesced : [event];
    return events.map((item) => sampleFromEvent(item));
  }

  /** Tells the host where a paint stroke is, so nearby chrome can fade. */
  function trackPaintDodge(event: PointerEvent): void {
    if (!drawing || !PAINT_DODGE_TOOLS.has(engine.getParams().tool)) return;
    deps.notePaintPoint?.(event.clientX, event.clientY);
  }

  /** Shows chrome that a stroke had faded. Safe to call when nothing is hidden. */
  function clearPaintDodge(): void {
    deps.endPaintDodge?.();
  }

  /** Feeds every coalesced sample into the open stroke, in order. */
  function drawSamples(samples: PointerSample[]): void {
    if (samples.length === 0) return;
    const params = engine.getParams();
    deps.wetOverlay?.begin(samples[0]!, params);
    engine.beginStroke(samples[0]!);
    for (let i = 1; i < samples.length; i += 1) {
      deps.wetOverlay?.move(samples[i]!, params);
      engine.addSample(samples[i]!);
    }
    quickMoved = samples.length > 1;
    quickLastSample = samples[samples.length - 1] ?? null;
  }

  /** Clears the stillness timer and any shape lock for the stroke that just ended. */
  function resetQuickShape(): void {
    if (quickHoldTimer) window.clearTimeout(quickHoldTimer);
    quickHoldTimer = 0;
    quickShaped = false;
    quickHoldPending = false;
    quickHoldFailed = false;
    quickMoved = false;
    quickBuffered = [];
    quickRelease = null;
    quickDragged = false;
    quickMagnet = false;
    quickSnapX = 0;
    quickSnapY = 0;
  }

  /** Ends a shaped stroke that stayed open after pen-up. */
  function commitQuickShape(): void {
    if (!quickPending) return;
    if (quickToolPending) {
      engine.endStroke();
    } else {
      const sample = quickCommitSample ?? quickLastSample ?? undefined;
      engine.endStroke(sample);
    }
    quickPending = false;
    quickToolPending = false;
    quickCommitSample = null;
    resetSeenSamples();
    resetQuickShape();
    activePointerId = null;
    drawing = false;
    deps.commitEdit();
  }

  /** Leaves the shaped stroke open and shows the edit entry. */
  function holdQuickShapeForEdit(sample: PointerSample): void {
    quickPending = true;
    quickToolPending = false;
    quickCommitSample = sample;
    resetSeenSamples();
    activePointerId = null;
    drawing = false;
    quickShaped = false;
    quickMagnet = false;
    deps.onQuickShapePending?.();
  }

  /** CSS-pixel pause slop: pen and finger stay looser than the mouse. */
  function quickHoldSlop(pointerType: string): number {
    return pointerType === "pen" || pointerType === "touch" ? HOLD_SHAPE_SLOP_PEN : HOLD_SHAPE_SLOP_MOUSE;
  }

  /**
   * Restarts the QuickShape hold clock only after the stroke has left the
   * eyedropper slop. Jitter inside the shape slop keeps the same timer.
   */
  function armQuickHold(event: PointerEvent): void {
    if (!feelSettings.quickShape || !quickMoved || quickShaped || quickHoldPending) return;
    if (!LONG_PRESS_PICK_TOOLS.has(engine.getParams().tool)) return;
    quickClientX = event.clientX;
    quickClientY = event.clientY;
    const slop = quickHoldSlop(event.pointerType || quickPointerType);
    const moved = Math.hypot(event.clientX - quickStillX, event.clientY - quickStillY);
    if (quickHoldFailed) {
      // Wait until the pointer actually moves past slop before retrying recognition.
      if (moved < slop) return;
      quickHoldFailed = false;
    }
    if (moved >= slop || quickHoldTimer === 0) {
      quickStillX = event.clientX;
      quickStillY = event.clientY;
      if (quickHoldTimer) window.clearTimeout(quickHoldTimer);
      quickHoldTimer = window.setTimeout(() => {
        quickHoldTimer = 0;
        void tryQuickHold();
      }, feelSettings.quickShapeHoldMs);
    }
  }

  /**
   * Asks the core to recognize the paused stroke and keep the drawn proportions.
   * Failure keeps freehand drawing. A successful snap stays locked until the
   * pointer travels past the unlock distance.
   */
  async function tryQuickHold(): Promise<void> {
    if (!drawing || quickShaped || !engine.quickShapeHold) return;
    quickHoldPending = true;
    let ok = false;
    try {
      ok = Boolean(await engine.quickShapeHold(feelSettings.angleSnap, false));
    } finally {
      quickHoldPending = false;
    }
    const buffered = quickBuffered;
    quickBuffered = [];
    if (ok && (drawing || quickRelease)) {
      quickShaped = true;
      quickDragged = false;
      quickSnapX = quickClientX;
      quickSnapY = quickClientY;
      if (quickShiftHeld && quickRelease == null) {
        engine.quickShapePerfect?.();
      }
    } else if (drawing) {
      quickHoldFailed = true;
      quickStillX = quickClientX;
      quickStillY = quickClientY;
      for (const sample of buffered) engine.addSample(sample);
    }
    const release = quickRelease;
    quickRelease = null;
    if (release) finishQuickStroke(release);
  }

  /** After a hold that finished later than pointer-up, keep a locked shape open for editing. */
  function finishQuickStroke(sample: PointerSample): void {
    if (quickShaped) {
      holdQuickShapeForEdit(sample);
      return;
    }
    engine.endStroke(sample);
    resetSeenSamples();
    resetQuickShape();
    activePointerId = null;
    drawing = false;
    deps.commitEdit();
  }

  /**
   * Keeps the pointer when it slides off the canvas.
   * Capture throws if the pointer is already gone (or the event is synthetic);
   * the stroke still starts, it just won't be tracked outside the canvas.
   */
  function capturePointer(target: EventTarget | null, pointerId: number): void {
    const el = target instanceof Element ? target : canvas;
    try {
      el.setPointerCapture(pointerId);
    } catch {
      // No capture: pointermove still arrives while the pointer is over the canvas.
    }
  }

  /** Removes the in-progress selection rectangle. */
  function clearSelectMarquee(): void {
    if (selectPaintRaf) {
      cancelAnimationFrame(selectPaintRaf);
      selectPaintRaf = 0;
    }
    selectMarquee?.remove();
    selectMarquee = null;
  }

  /** Draws the selection drag as a rectangle aligned to the screen. */
  function paintSelectMarquee(x0: number, y0: number, x1: number, y1: number): void {
    if (!selectMarquee) {
      selectMarquee = document.createElement("div");
      selectMarquee.className = SELECT_MARQUEE_CLASS;
      document.body.appendChild(selectMarquee);
    }
    const inv = 1 / shellScale();
    selectMarquee.style.left = `${Math.min(x0, x1) * inv}px`;
    selectMarquee.style.top = `${Math.min(y0, y1) * inv}px`;
    selectMarquee.style.width = `${Math.abs(x1 - x0) * inv}px`;
    selectMarquee.style.height = `${Math.abs(y1 - y0) * inv}px`;
  }

  /**
   * Schedules the rect preview for this frame.
   * Pointer events can outrun the display; the box still tracks the finger
   * without rewriting layout more than once per frame.
   */
  function queueSelectMarquee(x: number, y: number): void {
    selectPaintX = x;
    selectPaintY = y;
    if (selectPaintRaf || !selectDrag) return;
    const originX = selectDrag.x;
    const originY = selectDrag.y;
    selectPaintRaf = requestAnimationFrame(() => {
      selectPaintRaf = 0;
      if (!selectDrag) return;
      paintSelectMarquee(originX, originY, selectPaintX, selectPaintY);
    });
  }

  /** Drops the lasso preview line. Does not touch the document mask. */
  function clearLassoPreview(): void {
    if (!lassoPreview) return;
    if (lassoPreview.raf) cancelAnimationFrame(lassoPreview.raf);
    lassoPreview.svg.remove();
    lassoPreview = null;
  }

  /** Starts the screen-space lasso at its first point, already closed on itself. */
  function beginLassoPreview(pointerId: number, x: number, y: number): void {
    clearLassoPreview();
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", SELECT_LASSO_PREVIEW_CLASS);
    const dark = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
    dark.setAttribute("class", LASSO_DARK_CLASS);
    const light = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
    light.setAttribute("class", LASSO_LIGHT_CLASS);
    svg.append(dark, light);
    document.body.appendChild(svg);
    const inv = 1 / shellScale();
    lassoPreview = {
      pointerId,
      svg,
      dark,
      light,
      committed: `${x * inv},${y * inv} `,
      originX: x,
      originY: y,
      lastX: x,
      lastY: y,
      tailX: x,
      tailY: y,
      raf: 0,
    };
  }

  /**
   * Extends the lasso toward the finger and closes it with a straight segment
   * back to the start. Samples closer than 2px are skipped; the end of the
   * line still follows the pointer, and the SVG is written once per frame.
   */
  function noteLassoPoint(x: number, y: number): void {
    const preview = lassoPreview;
    if (!preview) return;
    preview.tailX = x;
    preview.tailY = y;
    if (Math.hypot(x - preview.lastX, y - preview.lastY) >= 2) {
      const inv = 1 / shellScale();
      preview.committed += `${x * inv},${y * inv} `;
      preview.lastX = x;
      preview.lastY = y;
    }
    if (preview.raf) return;
    preview.raf = requestAnimationFrame(() => {
      const live = lassoPreview;
      if (!live) return;
      live.raf = 0;
      const inv = 1 / shellScale();
      const spec = `${live.committed}${live.tailX * inv},${live.tailY * inv} ${live.originX * inv},${live.originY * inv}`;
      live.dark.setAttribute("points", spec);
      live.light.setAttribute("points", spec);
    });
  }

  /**
   * Commits a view-aligned selection. The four screen corners become a
   * document quad, so a later canvas rotation carries the same box.
   */
  function finishSelectDrag(event: PointerEvent): void {
    const drag = selectDrag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    selectDrag = null;
    clearSelectMarquee();
    if (event.type === "pointercancel") return;
    // A click (no drag) submits an empty rectangle. Replace mode deselects;
    // the other selection modes treat an empty mask as a no-op.
    const x0 = Math.min(drag.x, event.clientX);
    const y0 = Math.min(drag.y, event.clientY);
    const x1 = Math.max(drag.x, event.clientX);
    const y1 = Math.max(drag.y, event.clientY);
    const corners = [
      viewport.screenToCanvas(x0, y0),
      viewport.screenToCanvas(x1, y0),
      viewport.screenToCanvas(x1, y1),
      viewport.screenToCanvas(x0, y1),
    ];
    if (engine.selectViewRect?.(corners)) deps.commitEdit();
  }

  /** Removes the zoom rectangle overlay. */
  function clearZoomMarquee(): void {
    zoomMarquee?.remove();
    zoomMarquee = null;
    stage.classList.remove("is-zoom-marquee");
  }

  /** Draws the zoom rectangle in client coordinates while the pointer is down. */
  function paintZoomMarquee(x0: number, y0: number, x1: number, y1: number): void {
    if (!zoomMarquee) {
      zoomMarquee = document.createElement("div");
      zoomMarquee.className = ZOOM_MARQUEE_CLASS;
      document.body.appendChild(zoomMarquee);
      stage.classList.add("is-zoom-marquee");
    }
    // The marquee is fixed on <body> (pre-scale CSS px); client coords are visual.
    const inv = 1 / shellScale();
    zoomMarquee.style.left = `${Math.min(x0, x1) * inv}px`;
    zoomMarquee.style.top = `${Math.min(y0, y1) * inv}px`;
    zoomMarquee.style.width = `${Math.abs(x1 - x0) * inv}px`;
    zoomMarquee.style.height = `${Math.abs(y1 - y0) * inv}px`;
  }

  /**
   * Ends a zoom-tool drag. A rectangle at least 8px on both sides fits that
   * region; anything smaller stays the old click-to-zoom.
   */
  function finishZoomDrag(event: PointerEvent): void {
    const drag = zoomDrag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    zoomDrag = null;
    clearZoomMarquee();
    if (event.type === "pointercancel") return;
    const width = Math.abs(event.clientX - drag.x);
    const height = Math.abs(event.clientY - drag.y);
    if (drag.moved && width >= ZOOM_MARQUEE_MIN_PX && height >= ZOOM_MARQUEE_MIN_PX) {
      viewport.fitRect(
        viewport.screenToCanvas(drag.x, drag.y),
        viewport.screenToCanvas(event.clientX, event.clientY),
      );
      deps.noteView();
      return;
    }
    viewport.zoomBy(1.25, { clientX: drag.x, clientY: drag.y });
    deps.noteView();
  }

  /**
   * True when this press should resize instead of paint.
   * Mouse or pen, Shift without other modifiers, dock chrome, diameter tool.
   */
  function canStartShiftSize(event: PointerEvent): boolean {
    if (!deps.canShiftResize?.() || !deps.applyBrushSize) return false;
    if (event.pointerType === "touch") return false;
    if (event.button !== 0) return false;
    if (!event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return false;
    return true;
  }

  /**
   * Maps horizontal travel onto the S-bar log size.
   * Left of the press thins the brush; right thickens it.
   */
  function sizeFromShiftDrag(startSize: number, deltaX: number): number {
    return tToSize(sizeToT(startSize) + deltaX / SHIFT_SIZE_TRAVEL_PX);
  }

  /**
   * Ends the size gesture. When the button is still down, the pointer stays
   * spent until release so a leftover drag does not paint.
   */
  function endSizeDrag(keepSpent: boolean): void {
    if (!sizeDrag) return;
    if (keepSpent) sizeDragSpentId = sizeDrag.pointerId;
    sizeDrag = null;
  }

  /** Shift released while the button is still down: stop resizing, do not paint. */
  function onSizeDragKeyUp(event: KeyboardEvent): void {
    if (event.key !== "Shift" || !sizeDrag) return;
    endSizeDrag(true);
  }

  /**
   * While a snapped shape is still held, Shift perfects the proportions or,
   * after a drag has started, snaps rotation to 15°.
   */
  function onQuickShiftKeyDown(event: KeyboardEvent): void {
    if (event.key !== "Shift") return;
    quickShiftHeld = true;
    if (event.repeat || !quickShaped) return;
    if (!quickDragged) {
      engine.quickShapePerfect?.();
      return;
    }
    quickMagnet = true;
    if (quickLastSample) {
      engine.quickShapeDrag?.(quickLastSample, feelSettings.angleSnap, quickMagnet);
    }
  }

  /** Releasing Shift drops the 15° magnet; later drags stay free unless Shift returns. */
  function onQuickShiftKeyUp(event: KeyboardEvent): void {
    if (event.key !== "Shift") return;
    quickShiftHeld = false;
    if (!quickMagnet) return;
    quickMagnet = false;
    if (quickShaped && quickDragged && quickLastSample) {
      engine.quickShapeDrag?.(quickLastSample, feelSettings.angleSnap, false);
    }
  }

  /** Window blur ends a live size drag and drops a held Shift magnet. */
  function onSizeDragBlur(): void {
    if (quickShiftHeld) {
      quickShiftHeld = false;
      if (quickMagnet) {
        quickMagnet = false;
        if (quickShaped && quickDragged && quickLastSample) {
          engine.quickShapeDrag?.(quickLastSample, feelSettings.angleSnap, false);
        }
      }
    }
    if (!sizeDrag) return;
    endSizeDrag(true);
  }

  /** True when a pointer event carries real stylus pressure (off the 0.5 center value). */
  function isActivePressurePen(event: PointerEvent): boolean {
    if (event.pointerType !== "pen") return false;
    const p = event.pressure;
    return Number.isFinite(p) && p > 0 && Math.abs(p - 0.5) > 0.002;
  }

  /**
   * Commits any unfinished `armed` or active stroke before a rapid next `pointerdown`
   * so overlapping tablet events never silently overwrite and drop short strokes.
   */
  function flushPendingStrokeBeforeDown(): void {
    if (armed) {
      const press = armed;
      window.clearTimeout(press.timer);
      armed = null;
      if (press.picking) {
        engine.setParams({ tool: press.tool });
      } else if (press.samples.length > 0) {
        const samples = press.samples;
        const last = samples[samples.length - 1]!;
        drawing = true;
        if (samples.length > 1) drawSamples(samples);
        else engine.beginStroke(last);
        engine.endStroke(last);
        drawing = false;
        deps.commitEdit();
      }
    }
    if (activePointerId != null && drawing) {
      if (quickHoldTimer) {
        window.clearTimeout(quickHoldTimer);
        quickHoldTimer = 0;
      }
      engine.endStroke(quickLastSample ?? undefined);
      resetSeenSamples();
      resetQuickShape();
      activePointerId = null;
      drawing = false;
      deps.commitEdit();
    }
  }

  /** Drops a pending long-press without sampling or painting. */
  function clearArmed(): void {
    if (!armed) return;
    window.clearTimeout(armed.timer);
    if (armed.picking) engine.setParams({ tool: armed.tool });
    armed = null;
  }

  /**
   * Starts a stroke when the primary pointer presses the canvas.
   * Paint tools wait briefly: a still hold samples colour, movement draws.
   */
  function onPointerDown(event: PointerEvent): void {
    if (deps.isPinching()) return;
    if (deps.quickShapeEditing?.()) return;
    if (quickPending) commitQuickShape();
    resetSeenSamples();
    deps.dismissTransientUi();
    quickPointerType = event.pointerType || "mouse";
    // The highlighted brush is what the user is holding. A pick can leave the
    // engine on the eyedropper while the rail still shows the brush, and then
    // every drag samples colour instead of painting.
    const railTool = deps.paintTool();
    if (railTool && engine.getParams().tool !== railTool) {
      engine.setParams({ tool: railTool });
    }

    // Zoom tool never paints. Alt-click and right-click step out immediately.
    // A plain left drag draws a rectangle and fits it; a click still steps in.
    // Middle-drag falls through to the pan branch below.
    if (stage.dataset.tool === "zoom" && event.button !== 1) {
      event.preventDefault();
      if (event.altKey || event.button === 2) {
        viewport.zoomBy(1 / 1.25, { clientX: event.clientX, clientY: event.clientY });
        deps.noteView();
        return;
      }
      zoomDrag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
      capturePointer(event.currentTarget, event.pointerId);
      return;
    }

    // Space-drag, middle-drag and the hand tool pan instead of painting.
    if (deps.spaceDown() || event.button === 1 || stage.dataset.tool === "hand") {
      event.preventDefault();
      panPointerId = event.pointerId;
      lastPanX = event.clientX;
      lastPanY = event.clientY;
      stage.classList.add("is-panning");
      viewport.beginGesture();
      deps.hideCursor();
      capturePointer(event.currentTarget, event.pointerId);
      return;
    }

    // Box select is a screen rectangle. Its corners become a document-space
    // mask on release, so the outline turns with the canvas afterwards.
    if (event.button === 0 && engine.getParams().tool === "selectRect" && engine.selectViewRect) {
      event.preventDefault();
      engine.setSelectionMode?.(effectiveSelectionMode(event));
      selectDrag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
      queueSelectMarquee(event.clientX, event.clientY);
      capturePointer(event.currentTarget, event.pointerId);
      return;
    }

    // Desktop Shift+left drag changes size and must not start a stroke.
    // Pan, zoom, and box-select already returned above.
    if (canStartShiftSize(event)) {
      event.preventDefault();
      sizeDragSpentId = null;
      sizeDrag = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startSize: engine.getParams().size,
      };
      capturePointer(event.currentTarget, event.pointerId);
      return;
    }

    // Primary contact only. Touch/pen often report button 0; ignore barrel/eraser tips.
    if (event.button !== 0) return;

    // On the full-stage tiled canvas, ignore paint taps outside the document paper.
    const downSample = sampleFromEvent(event);
    if (
      tileCanvas &&
      event.currentTarget === tileCanvas &&
      (downSample.x < 0 || downSample.x > 1 || downSample.y < 0 || downSample.y > 1)
    ) {
      return;
    }

    // Tablets (esp. iPadOS) cancel the pointer for scroll/zoom unless the down
    // is marked handled — touch-action alone is not always enough with capture.
    event.preventDefault();
    flushPendingStrokeBeforeDown();
    capturePointer(event.currentTarget, event.pointerId);
    const tool = engine.getParams().tool;
    resetQuickShape();
    if (pluginToolActive()) {
      // Plugin tools skip the brush long-press gate so the down sample reaches the plugin.
      activePointerId = event.pointerId;
      drawing = true;
      sendPluginPointer("down", downSample);
      offerStrokeSamples("down", [downSample]);
      trackPaintDodge(event);
      return;
    }
    const allowLongPress =
      LONG_PRESS_PICK_TOOLS.has(tool) &&
      feelSettings.longPressEyedropper &&
      (feelSettings.penLongPressEyedropper || !isActivePressurePen(event));
    if (allowLongPress) {
      // Delay the stroke so a still hold can sample colour instead of dotting.
      const sample = downSample;
      const pointerId = event.pointerId;
      armed = {
        pointerId,
        x: event.clientX,
        y: event.clientY,
        tool,
        samples: [sample],
        picking: false,
        timer: window.setTimeout(() => {
          if (!armed || armed.pointerId !== pointerId || armed.picking) return;
          armed.picking = true;
          const latest = armed.samples[armed.samples.length - 1] || sample;
          engine.setParams({ tool: "eyedropper" });
          sampleColor(latest);
        }, HOLD_PICK_MS),
      };
      return;
    }
    if (tool === "eyedropper") {
      // Sidebar eyedropper: sample immediately; no long-press gate.
      startToolPick(event, downSample);
      return;
    }
    activePointerId = event.pointerId;
    drawing = true;
    if (tool === "selectLasso" || tool === "selectWand") {
      engine.setSelectionMode?.(effectiveSelectionMode(event));
    }
    if (tool === "selectLasso") beginLassoPreview(event.pointerId, event.clientX, event.clientY);
    deps.wetOverlay?.begin(downSample, engine.getParams());
    engine.beginStroke(downSample);
    offerStrokeSamples("down", [downSample]);
    trackPaintDodge(event);
  }

  /** Pans the view or grows the zoom rectangle. Returns true when the event was used. */
  function onViewDrag(event: PointerEvent): boolean {
    if (sizeDrag && sizeDrag.pointerId === event.pointerId) {
      if (!event.shiftKey) {
        endSizeDrag(true);
        return true;
      }
      deps.applyBrushSize?.(sizeFromShiftDrag(sizeDrag.startSize, event.clientX - sizeDrag.startX));
      return true;
    }
    if (sizeDragSpentId === event.pointerId) return true;
    if (selectDrag && selectDrag.pointerId === event.pointerId) {
      queueSelectMarquee(event.clientX, event.clientY);
      return true;
    }
    if (zoomDrag && zoomDrag.pointerId === event.pointerId) {
      const width = Math.abs(event.clientX - zoomDrag.x);
      const height = Math.abs(event.clientY - zoomDrag.y);
      if (width >= 4 || height >= 4) zoomDrag.moved = true;
      if (zoomDrag.moved) paintZoomMarquee(zoomDrag.x, zoomDrag.y, event.clientX, event.clientY);
      return true;
    }
    if (panPointerId === event.pointerId) {
      // Client deltas are visual px; panBy wants pre-scale stage px.
      const inv = 1 / shellScale();
      viewport.panBy((event.clientX - lastPanX) * inv, (event.clientY - lastPanY) * inv);
      lastPanX = event.clientX;
      lastPanY = event.clientY;
      return true;
    }
    return false;
  }

  /**
   * Continues a stroke from every coalesced sample in this event.
   * View drags are ignored so a pan does not also paint.
   */
  function onDrawMove(event: PointerEvent): void {
    if (sizeDrag && sizeDrag.pointerId === event.pointerId) return;
    if (sizeDragSpentId === event.pointerId) return;
    if (zoomDrag && zoomDrag.pointerId === event.pointerId) return;
    if (panPointerId === event.pointerId) return;
    if (lassoPreview && lassoPreview.pointerId === event.pointerId) {
      noteLassoPoint(event.clientX, event.clientY);
    }
    if (armed && armed.pointerId === event.pointerId) {
      if (armed.picking) {
        // Drag while picking: keep sampling under the finger.
        // Defer chrome sync to pointer-up so float UI does not thrash every move.
        const latest = sampleFromEvent(event);
        armed.samples.push(latest);
        sampleColor(latest);
        return;
      }
      const incoming = freshSamples(samplesFromEvent(event));
      const coalesced = typeof event.getCoalescedEvents === "function" ? event.getCoalescedEvents() : [];
      const tip = coalesced[coalesced.length - 1] ?? event;
      const moved = Math.hypot(tip.clientX - armed.x, tip.clientY - armed.y);
      const slop = event.pointerType === "pen" ? HOLD_PICK_SLOP_PEN : HOLD_PICK_SLOP;
      const penPressureActive =
        !feelSettings.penLongPressEyedropper && isActivePressurePen(tip);
      if (moved < slop && !penPressureActive) {
        // Keep the samples that a later hold or a short tap should use.
        armed.samples.push(...incoming);
        return;
      }
      window.clearTimeout(armed.timer);
      const samples = armed.samples.concat(incoming);
      armed = null;
      activePointerId = event.pointerId;
      drawing = true;
      drawSamples(samples);
      // Long-press holds the first samples. Plugins still need that down and the moves that followed.
      if (samples.length > 0) {
        offerStrokeSamples("down", [samples[0]!]);
        if (samples.length > 1) offerStrokeSamples("move", samples.slice(1));
      }
      quickStillX = event.clientX;
      quickStillY = event.clientY;
      armQuickHold(event);
      trackPaintDodge(event);
      return;
    }
    if (activePointerId !== event.pointerId) return;
    if (toolPicking || engine.getParams().tool === "eyedropper") {
      // Keep resampling under the tip. The eyedropper does not paint a stroke.
      sampleColor(sampleFromEvent(event));
      return;
    }
    if (quickHoldPending) {
      quickBuffered.push(...freshSamples(samplesFromEvent(event)));
      quickLastSample = sampleFromEvent(event);
      quickClientX = event.clientX;
      quickClientY = event.clientY;
      return;
    }
    if (quickShaped) {
      const sample = sampleFromEvent(event);
      quickLastSample = sample;
      quickClientX = event.clientX;
      quickClientY = event.clientY;
      if (!quickDragged) {
        const unlocked =
          Math.hypot(event.clientX - quickSnapX, event.clientY - quickSnapY) >= QUICK_DRAG_UNLOCK_PX;
        if (!unlocked) {
          trackPaintDodge(event);
          return;
        }
        quickDragged = true;
        if (quickShiftHeld) quickMagnet = true;
      }
      engine.quickShapeDrag?.(sample, feelSettings.angleSnap, quickMagnet);
      trackPaintDodge(event);
      return;
    }
    if (pluginToolActive()) {
      const sample = sampleFromEvent(event);
      sendPluginPointer("move", sample);
      offerStrokeSamples("move", [sample]);
      trackPaintDodge(event);
      return;
    }
    const activeParams = engine.getParams();
    if (SHAPE_PREVIEW_TOOLS.has(activeParams.tool)) {
      // Shapes only depend on start + latest endpoint; skip expanding coalesced sub-events.
      engine.addSample(sampleFromEvent(event));
      trackPaintDodge(event);
      return;
    }
    const rawSamples = samplesFromEvent(event);
    const moved = freshSamples(rawSamples);
    for (const sample of moved) {
      deps.wetOverlay?.move(sample, activeParams);
      engine.addSample(sample);
    }
    offerStrokeSamples("move", moved);
    quickMoved = true;
    quickLastSample =
      moved.length > 0
        ? moved[moved.length - 1]!
        : rawSamples.length > 0
          ? rawSamples[rawSamples.length - 1]!
          : sampleFromEvent(event);
    quickClientX = event.clientX;
    quickClientY = event.clientY;
    armQuickHold(event);
    trackPaintDodge(event);
  }

  /**
   * Drops samples already queued. `pointerrawupdate` and the later `pointermove`
   * can both carry the same coalesced points; compares numerically in a small
   * fixed ring buffer so high-rate pens allocate zero dedupe strings.
   */
  function freshSamples(samples: PointerSample[]): PointerSample[] {
    const fresh: PointerSample[] = [];
    for (const sample of samples) {
      const t = sample.time ?? -1;
      const x = sample.x;
      const y = sample.y;
      const p = sample.pressure ?? -1;
      let dup = false;
      for (let i = 0; i < seenCount; i += 1) {
        if (
          seenT[i] === t &&
          Math.abs(seenX[i]! - x) < 1e-5 &&
          Math.abs(seenY[i]! - y) < 1e-5 &&
          seenP[i] === p
        ) {
          dup = true;
          break;
        }
      }
      if (dup) continue;
      seenT[seenCursor] = t;
      seenX[seenCursor] = x;
      seenY[seenCursor] = y;
      seenP[seenCursor] = p;
      seenCursor = (seenCursor + 1) % SEEN_CAP;
      if (seenCount < SEEN_CAP) seenCount += 1;
      fresh.push(sample);
    }
    return fresh;
  }

  /** Frame-rate move for view drags. Strokes also arrive here when raw events are absent. */
  function onPointerMove(event: PointerEvent): void {
    if (onViewDrag(event)) {
      event.preventDefault();
      return;
    }
    if (drawing || armed) event.preventDefault();
    onDrawMove(event);
  }

  /** High-rate pen samples. The matching pointermove point is ignored by `freshSamples`. */
  function onPointerRaw(event: Event): void {
    onDrawMove(event as PointerEvent);
  }

  /** Ends the active stroke, pan, zoom-tool drag, or Shift size gesture, and reports samples to plugins. */
  function onPointerUp(event: PointerEvent): void {
    clearPaintDodge();
    if (sizeDrag && sizeDrag.pointerId === event.pointerId) {
      endSizeDrag(false);
      sizeDragSpentId = null;
      return;
    }
    if (sizeDragSpentId === event.pointerId) {
      sizeDragSpentId = null;
      return;
    }
    if (lassoPreview && lassoPreview.pointerId === event.pointerId) clearLassoPreview();
    if (selectDrag && selectDrag.pointerId === event.pointerId) {
      finishSelectDrag(event);
      return;
    }
    if (zoomDrag && zoomDrag.pointerId === event.pointerId) {
      finishZoomDrag(event);
      return;
    }
    if (panPointerId === event.pointerId) {
      panPointerId = null;
      stage.classList.remove("is-panning");
      viewport.endGesture();
      deps.noteView();
      return;
    }
    if (armed && armed.pointerId === event.pointerId) {
      const press = armed;
      window.clearTimeout(press.timer);
      armed = null;
      if (press.picking) {
        // Colour stays on a clean release. Wait for the worker pick so the
        // toolbar reads the new colour, then restore the brush.
        const tool = press.tool;
        const cancelled = event.type === "pointercancel";
        void whenPickSettled().then(() => {
          engine.setParams({ tool });
          if (cancelled) return;
          deps.syncToolbar();
          deps.commitEdit();
        });
        return;
      }
      // pointercancel on tablets often replaces pointerup when the browser
      // briefly considered a scroll — still commit the buffered tap/stroke.
      // The whole buffer, not just the last point: a drag that never crossed
      // the slop check on the parent event would otherwise become one dot.
      const samples = press.samples;
      const dot = samples[samples.length - 1];
      if (!dot) return;
      const upSample = sampleFromEvent(event);
      drawing = true;
      if (samples.length > 1) drawSamples(samples);
      else engine.beginStroke(dot);
      engine.endStroke(samples.length > 1 ? upSample : dot);
      // A short tap never leaves the long-press gate, so the sample stream still needs down and up.
      if (samples.length > 0) {
        offerStrokeSamples("down", [samples[0]!]);
        if (samples.length > 1) offerStrokeSamples("move", samples.slice(1));
      }
      offerStrokeSamples(event.type === "pointercancel" ? "cancel" : "up", [upSample]);
      drawing = false;
      deps.commitEdit();
      // Paint strokes already refresh undo via commitEdit; skip full syncToolbar
      // (Vue colour + layers + edge place) which froze float/mobile chrome.
      return;
    }
    if (activePointerId !== event.pointerId) return;
    const endedTool = engine.getParams().tool;
    const wasToolPick = toolPicking;
    if (wasToolPick || endedTool === "eyedropper") {
      // Final sample on release. The toolbar updates once that pick lands.
      const cancelled = event.type === "pointercancel";
      if (!cancelled) sampleColor(sampleFromEvent(event));
      toolPicking = false;
      resetSeenSamples();
      activePointerId = null;
      drawing = false;
      void whenPickSettled().then(() => {
        if (cancelled) return;
        deps.syncToolbar();
        deps.commitEdit();
      });
      return;
    }
    const upSample = sampleFromEvent(event);
    if (quickHoldTimer) {
      window.clearTimeout(quickHoldTimer);
      quickHoldTimer = 0;
    }
    if (quickHoldPending) {
      quickRelease = upSample;
      return;
    }
    if (quickShaped) {
      holdQuickShapeForEdit(upSample);
      clearPaintDodge();
      return;
    }
    if (pluginToolActive()) {
      const phase = event.type === "pointercancel" ? "cancel" : "up";
      sendPluginPointer(phase, upSample);
      offerStrokeSamples(phase, [upSample]);
      resetSeenSamples();
      resetQuickShape();
      activePointerId = null;
      drawing = false;
      deps.commitEdit();
      return;
    }
    deps.wetOverlay?.end();
    engine.endStroke(upSample);
    offerStrokeSamples(event.type === "pointercancel" ? "cancel" : "up", [upSample]);
    resetSeenSamples();
    resetQuickShape();
    activePointerId = null;
    drawing = false;
    if (
      event.type !== "pointercancel" &&
      (endedTool === "line" || endedTool === "rect" || endedTool === "ellipse") &&
      typeof engine.quickShapeSnapshot === "function"
    ) {
      void Promise.resolve(engine.quickShapeSnapshot()).then((snap) => {
        if (snap && !drawing && activePointerId == null && !armed) {
          quickPending = true;
          quickToolPending = true;
          quickCommitSample = null;
          deps.onQuickShapePending?.();
          return;
        }
        deps.commitEdit();
      });
      return;
    }
    deps.commitEdit();
  }

  // passive:false so preventDefault on down actually sticks on touch browsers.
  for (const target of hitTargets) {
    target.addEventListener("pointerdown", onPointerDown, { passive: false });
    target.addEventListener("pointermove", onPointerMove, { passive: false });
    target.addEventListener("pointerrawupdate", onPointerRaw);
    target.addEventListener("pointerup", onPointerUp);
    target.addEventListener("pointercancel", onPointerUp);
  }
  // Capture can fail (the pointer already ended). Without this, a long-press
  // that releases off the canvas leaves the engine on the eyedropper.
  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("pointercancel", onPointerUp);
  window.addEventListener("keyup", onSizeDragKeyUp);
  window.addEventListener("keydown", onQuickShiftKeyDown);
  window.addEventListener("keyup", onQuickShiftKeyUp);
  window.addEventListener("blur", onSizeDragBlur);

  return {
    isDrawing(): boolean {
      return drawing;
    },
    isQuickShapeLocked(): boolean {
      return quickShaped;
    },
    quickShapeDragged(): boolean {
      return quickDragged;
    },
    /** Turns 15° rotation on or off for the locked shape. */
    setQuickMagnet(on: boolean): void {
      quickMagnet = on;
      if (quickShaped && quickDragged && quickLastSample) {
        engine.quickShapeDrag?.(quickLastSample, feelSettings.angleSnap, quickMagnet);
      }
    },
    /** Snaps the locked ellipse, rectangle, or triangle to its regular form. */
    perfectQuickShape(): void {
      if (!quickShaped) return;
      engine.quickShapePerfect?.();
    },
    commitQuickShape,
    isQuickShapePending(): boolean {
      return quickPending;
    },
    /** Drops an in-flight press or stroke because a second finger took over. */
    cancel(): void {
      if (quickPending) commitQuickShape();
      clearArmed();
      resetQuickShape();
      endSizeDrag(false);
      sizeDragSpentId = null;
      if (toolPicking) toolPicking = false;
      if (selectDrag) {
        selectDrag = null;
        clearSelectMarquee();
      }
      clearLassoPreview();
      if (zoomDrag) {
        zoomDrag = null;
        clearZoomMarquee();
      }
      if (activePointerId != null) {
        if (pluginToolActive()) {
          cancelPluginPointer();
        } else {
          deps.wetOverlay?.clear();
          engine.cancelStroke();
        }
      }
      resetSeenSamples();
      activePointerId = null;
      drawing = false;
      clearPaintDodge();
    },
    /** Removes listeners and any zoom overlay. */
    destroy(): void {
      clearArmed();
      resetQuickShape();
      stopAngleSnapWatch();
      endSizeDrag(false);
      sizeDragSpentId = null;
      toolPicking = false;
      zoomDrag = null;
      clearZoomMarquee();
      selectDrag = null;
      clearSelectMarquee();
      clearLassoPreview();
      clearPaintDodge();
      for (const target of hitTargets) {
        target.removeEventListener("pointerdown", onPointerDown);
        target.removeEventListener("pointermove", onPointerMove);
        target.removeEventListener("pointerrawupdate", onPointerRaw);
        target.removeEventListener("pointerup", onPointerUp);
        target.removeEventListener("pointercancel", onPointerUp);
      }
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      window.removeEventListener("keyup", onSizeDragKeyUp);
      window.removeEventListener("keydown", onQuickShiftKeyDown);
      window.removeEventListener("keyup", onQuickShiftKeyUp);
      window.removeEventListener("blur", onSizeDragBlur);
    },
  };
}
