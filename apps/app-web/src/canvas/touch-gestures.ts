// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Multi-touch gesture layer for the canvas stage.
 *
 * Owns every touch that lands on the stage *before* it reaches the brush:
 *
 * - Two fingers: pinch zoom + drag pan + twist rotate (rotation arms only
 *   after 3°, so a plain pan cannot slowly tilt the artwork).
 * - Two / three / four finger tap (< 300 ms, each finger travelling < 10 px)
 *   reports a discrete gesture: undo, redo, toggle chrome.
 *
 * The brush itself only listens on the canvas for `pointerdown`; once a second
 * finger lands this module asks the host to cancel the in-flight stroke, so a
 * finger never leaves a stray dot behind. Pinch math lives here so the host
 * keeps only policy ("what does a two-finger tap mean"), not gesture state.
 */

/** Finger counts the host can bind to a discrete action. */
export type TouchTapFingers = 2 | 3 | 4;
/** Cardinal directions recognized for multi-finger swipe shortcuts. */
export type TouchSwipeDir = "up" | "down" | "left" | "right";
/** Customizable 2- and 3-finger gesture keys emitted by `onGesture`. */
export type RecognizedTouchGesture =
  | "two-tap"
  | "two-double-tap"
  | "two-swipe-up"
  | "two-swipe-down"
  | "two-swipe-left"
  | "two-swipe-right"
  | "three-tap"
  | "three-double-tap"
  | "three-swipe-up"
  | "three-swipe-down"
  | "three-swipe-left"
  | "three-swipe-right";

export type TouchGestureHandlers = {
  /**
   * A second finger landed: drop the in-flight stroke and dismiss transient
   * UI (layer menus, popup palettes). Also called when a third finger lands.
   */
  onGestureStart(): void;
  /**
   * True when a locked quick shape should take the second finger instead of
   * starting a pinch. Unlocked strokes still cancel.
   */
  holdsQuickShape?(): boolean;
  /** Second finger landed or lifted while a quick shape owns the gesture. */
  onQuickShapeFinger?(down: boolean): void;
  /**
   * Incremental pinch step for the current frame. `scale` is the distance
   * ratio, `rotation` is the twist since the last step (already 0 until the
   * 3° arm threshold is crossed), `clientX/Y` is the two-finger midpoint.
   */
  onPinch(change: {
    dx: number;
    dy: number;
    scale: number;
    rotation: number;
    clientX: number;
    clientY: number;
  }): void;
  /** A clean multi-finger tap was recognised. */
  onTap(fingers: TouchTapFingers): void;
  /**
   * Optional predicate returning true when double-tap for `fingers` has a
   * binding. When false (default), single tap fires with 0 ms delay.
   */
  shouldWaitForDoubleTap?(fingers: 2 | 3): boolean;
  /** Optional predicate returning true when a swipe direction is bound. */
  shouldRecognizeSwipe?(fingers: 2 | 3, dir: TouchSwipeDir): boolean;
  /** Optional callback for customizable 2/3-finger tap, double-tap, or swipe. */
  onGesture?(gesture: RecognizedTouchGesture): void;
  /**
   * Every finger has lifted. `changed` is true when the gesture moved the view,
   * so the host can persist that zoom, pan, and rotation. A tap reports
   * `changed: false` because it has its own callback.
   */
  onGestureEnd(info: { changed: boolean }): void;
};

export type TouchGestureHandle = {
  /** True while two or more fingers are down; single-finger painting stops. */
  isPinching(): boolean;
  /** Removes every listener installed by the module. */
  destroy(): void;
};

/** Longest press still counted as a tap. */
const TAP_MAX_MS = 300;
/** Furthest any finger may travel and still count as a tap (CSS px). */
const TAP_SLOP_PX = 10;
/** Window to wait for a second multi-finger tap when double-tap is bound. */
const DOUBLE_TAP_MAX_MS = 280;
/** Minimum straight-line travel (CSS px) to qualify as a multi-finger swipe. */
const SWIPE_MIN_PX = 60;
/** Maximum duration (ms) for a flick to count as a swipe instead of a pan. */
const SWIPE_MAX_MS = 320;
/** Dominant axis displacement must exceed cross axis by this factor. */
const SWIPE_AXIS_RATIO = 1.6;
/** Maximum two-finger spacing change (CSS px) still allowed for a 2-finger swipe. */
const SWIPE_MAX_PINCH_DELTA_PX = 18;
/** Twist (radians) before rotation is considered intentional; 3°. */
const ROTATION_ARM_RAD = 0.052;

type TouchPoint = {
  x: number;
  y: number;
  /** Where this finger landed, used for the tap slop check. */
  startX: number;
  startY: number;
};

/**
 * Installs the touch gesture layer on `stage` (capture phase, so it runs
 * before the canvas pointer handlers) and returns a handle for the host.
 */
export function createTouchGestures(
  stage: HTMLElement,
  handlers: TouchGestureHandlers,
): TouchGestureHandle {
  const points = new Map<number, TouchPoint>();

  let pinching = false;
  /** True while the second finger is editing a locked quick shape, not pinching. */
  let quickShapeFinger = false;
  /** Suppresses the two-finger undo tap after a quick-shape second finger. */
  let quickShapeGesture = false;
  let pinchDistance = 1;
  let pinchAngle = 0;
  let pinchMidX = 0;
  let pinchMidY = 0;
  /** Accumulated twist since the current two-finger baseline. */
  let pinchTravel = 0;
  let pinchRotating = false;

  /** Timeline of the current touch sequence, for tap and swipe recognition. */
  let gestureStartedAt = 0;
  let gestureMaxFingers = 0;
  let gestureMoved = false;
  let swipeStartMidX = 0;
  let swipeStartMidY = 0;
  let swipeStartDist = 0;
  let lastEndX = 0;
  let lastEndY = 0;
  const endSamples = new Map<number, { x: number; y: number }>();
  let pendingTapTimer = 0;
  let pendingTapFingers: 2 | 3 | null = null;

  /** Cancels a queued single tap waiting to see if a double tap follows. */
  function clearPendingTap(): void {
    if (pendingTapTimer) {
      window.clearTimeout(pendingTapTimer);
      pendingTapTimer = 0;
    }
    pendingTapFingers = null;
  }

  /** Emits a single or double tap for 2/3 fingers with 0 ms delay by default. */
  function dispatchTap(fingers: TouchTapFingers): void {
    if (fingers === 4) {
      handlers.onTap(4);
      return;
    }
    if (!handlers.onGesture) {
      handlers.onTap(fingers);
      return;
    }
    if (pendingTapFingers === fingers && pendingTapTimer) {
      clearPendingTap();
      handlers.onGesture(fingers === 2 ? "two-double-tap" : "three-double-tap");
      return;
    }
    if (handlers.shouldWaitForDoubleTap?.(fingers)) {
      clearPendingTap();
      pendingTapFingers = fingers;
      pendingTapTimer = window.setTimeout(() => {
        const queued = pendingTapFingers;
        clearPendingTap();
        if (queued) handlers.onGesture?.(queued === 2 ? "two-tap" : "three-tap");
      }, DOUBLE_TAP_MAX_MS);
      return;
    }
    clearPendingTap();
    handlers.onGesture(fingers === 2 ? "two-tap" : "three-tap");
  }

  /** Computes a cardinal swipe direction when movement matches a fast flick. */
  function detectSwipeDir(fingers: 2 | 3, elapsed: number, dx: number, dy: number): TouchSwipeDir | null {
    if (!handlers.onGesture || elapsed > SWIPE_MAX_MS) return null;
    const ax = Math.abs(dx);
    const ay = Math.abs(dy);
    if (Math.max(ax, ay) < SWIPE_MIN_PX) return null;
    if (fingers === 2 && pinchRotating) return null;
    if (fingers === 2 && swipeStartDist > 0 && Math.abs(pinchDistance - swipeStartDist) > SWIPE_MAX_PINCH_DELTA_PX) {
      return null;
    }
    let dir: TouchSwipeDir | null = null;
    if (ax >= ay * SWIPE_AXIS_RATIO) dir = dx > 0 ? "right" : "left";
    else if (ay >= ax * SWIPE_AXIS_RATIO) dir = dy > 0 ? "down" : "up";
    if (!dir) return null;
    if (handlers.shouldRecognizeSwipe && !handlers.shouldRecognizeSwipe(fingers, dir)) return null;
    return dir;
  }

  /** Samples both fingers into distance / angle / midpoint. */
  function readPinch(): { distance: number; angle: number; midX: number; midY: number } {
    const [a, b] = [...points.values()];
    return {
      distance: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)),
      angle: Math.atan2(b.y - a.y, b.x - a.x),
      midX: (a.x + b.x) / 2,
      midY: (a.y + b.y) / 2,
    };
  }

  /** Records the pinch baseline right after the second finger lands. */
  function beginPinch(): void {
    const pinch = readPinch();
    pinchDistance = pinch.distance;
    pinchAngle = pinch.angle;
    pinchMidX = pinch.midX;
    pinchMidY = pinch.midY;
    pinchTravel = 0;
    pinchRotating = false;
  }

  /** Clears the per-sequence tap bookkeeping. */
  function resetTapState(): void {
    gestureStartedAt = 0;
    gestureMaxFingers = 0;
    gestureMoved = false;
    swipeStartMidX = 0;
    swipeStartMidY = 0;
    swipeStartDist = 0;
    endSamples.clear();
  }

  /** Capture-phase bookkeeping: the second finger cancels the stroke. */
  function onPointerDown(event: PointerEvent): void {
    if (event.pointerType !== "touch") return;
    points.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
      startX: event.clientX,
      startY: event.clientY,
    });
    if (!gestureStartedAt) gestureStartedAt = performance.now();
    gestureMaxFingers = Math.max(gestureMaxFingers, points.size);
    if (points.size < 2) return;
    if (handlers.holdsQuickShape?.()) {
      quickShapeFinger = true;
      quickShapeGesture = true;
      handlers.onQuickShapeFinger?.(true);
      return;
    }
    pinching = true;
    handlers.onGestureStart();
    beginPinch();
    if (points.size === 2) {
      swipeStartMidX = pinchMidX;
      swipeStartMidY = pinchMidY;
      swipeStartDist = pinchDistance;
    } else if (points.size === 3) {
      const all = [...points.values()];
      swipeStartMidX = all.reduce((s, p) => s + p.startX, 0) / all.length;
      swipeStartMidY = all.reduce((s, p) => s + p.startY, 0) / all.length;
      swipeStartDist = 0;
    }
  }

  /**
   * True once a touchmove has delivered every finger together.
   * Pointer events arrive one finger at a time, so using them for the
   * midpoint makes a two-finger drag move the canvas at about half speed
   * whenever the second finger's event is late or dropped.
   */
  let positionsFromTouch = false;

  /** Sends one pinch step from the current two-finger sample. */
  function emitPinch(): void {
    if (!pinching || points.size !== 2) return;
    const pinch = readPinch();
    let delta = pinch.angle - pinchAngle;
    if (delta > Math.PI) delta -= Math.PI * 2;
    if (delta < -Math.PI) delta += Math.PI * 2;
    pinchTravel += delta;
    if (!pinchRotating && Math.abs(pinchTravel) > ROTATION_ARM_RAD) {
      pinchRotating = true;
    }
    handlers.onPinch({
      dx: pinch.midX - pinchMidX,
      dy: pinch.midY - pinchMidY,
      scale: pinch.distance / pinchDistance,
      rotation: pinchRotating ? delta : 0,
      clientX: pinch.midX,
      clientY: pinch.midY,
    });
    pinchDistance = pinch.distance;
    pinchAngle = pinch.angle;
    pinchMidX = pinch.midX;
    pinchMidY = pinch.midY;
  }

  /**
   * Writes every finger from one touchmove, then pans once.
   * `touch.identifier` matches the pointer id for a touch contact.
   */
  function onTouchMove(event: TouchEvent): void {
    if (quickShapeFinger || !pinching || points.size !== 2) return;
    let matched = false;
    for (let i = 0; i < event.touches.length; i += 1) {
      const touch = event.touches.item(i);
      if (!touch) continue;
      const point = points.get(touch.identifier);
      if (!point) continue;
      matched = true;
      point.x = touch.clientX;
      point.y = touch.clientY;
      if (Math.hypot(point.x - point.startX, point.y - point.startY) > TAP_SLOP_PX) {
        gestureMoved = true;
      }
    }
    if (!matched) return;
    positionsFromTouch = true;
    event.preventDefault();
    emitPinch();
  }

  /** Applies an incremental two-finger pan / zoom / rotate step. */
  function onPointerMove(event: PointerEvent): void {
    const point = points.get(event.pointerId);
    if (!point) return;
    if (!gestureMoved) {
      const travel = Math.hypot(event.clientX - point.startX, event.clientY - point.startY);
      if (travel > TAP_SLOP_PX) gestureMoved = true;
    }
    // touchmove already sampled both fingers for this gesture.
    if (event.pointerType === "touch" && positionsFromTouch) return;
    point.x = event.clientX;
    point.y = event.clientY;
    // Three or more fingers park the view; only a pair drives it.
    if (quickShapeFinger || !pinching || points.size !== 2) return;
    emitPinch();
  }

  /**
   * Ends one finger. When the canvas empties, a short and still multi-finger
   * sequence is reported as a tap before the pinch state resets.
   */
  function onPointerUp(event: PointerEvent): void {
    const ending = points.get(event.pointerId);
    if (!ending) return;
    endSamples.set(event.pointerId, { x: event.clientX, y: event.clientY });
    lastEndX = event.clientX;
    lastEndY = event.clientY;
    points.delete(event.pointerId);
    if (quickShapeFinger) {
      if (points.size < 2) {
        quickShapeFinger = false;
        handlers.onQuickShapeFinger?.(false);
      }
      if (points.size > 0) return;
    } else if (points.size > 0) {
      if (points.size === 2) {
        // Dropped from three fingers to two: rebase so the view does not jump.
        beginPinch();
      }
      return;
    }

    const elapsed = performance.now() - gestureStartedAt;
    const fingers = gestureMaxFingers;
    const moved = gestureMoved;
    const tapped =
      !quickShapeGesture &&
      !moved &&
      elapsed < TAP_MAX_MS &&
      (fingers === 2 || fingers === 3 || fingers === 4);
    let swipeDir: TouchSwipeDir | null = null;
    if (!tapped && !quickShapeGesture && moved && (fingers === 2 || fingers === 3) && endSamples.size > 0) {
      const vals = [...endSamples.values()];
      const endMidX = vals.reduce((s, p) => s + p.x, 0) / vals.length;
      const endMidY = vals.reduce((s, p) => s + p.y, 0) / vals.length;
      swipeDir = detectSwipeDir(fingers, elapsed, endMidX - swipeStartMidX, endMidY - swipeStartMidY);
      void lastEndX;
      void lastEndY;
    }
    pinching = false;
    quickShapeFinger = false;
    quickShapeGesture = false;
    pinchRotating = false;
    pinchTravel = 0;
    positionsFromTouch = false;
    resetTapState();
    if (tapped) dispatchTap(fingers);
    else if (swipeDir && (fingers === 2 || fingers === 3)) {
      handlers.onGesture?.(`${fingers === 2 ? "two" : "three"}-swipe-${swipeDir}`);
    }
    // A finished pinch keeps its zoom. Fitting stays on the zoom badge and the 0 key.
    handlers.onGestureEnd({ changed: moved && !tapped && !swipeDir });
  }

  stage.addEventListener("pointerdown", onPointerDown, true);
  stage.addEventListener("pointermove", onPointerMove, true);
  stage.addEventListener("pointerup", onPointerUp, true);
  stage.addEventListener("pointercancel", onPointerUp, true);
  stage.addEventListener("touchmove", onTouchMove, { capture: true, passive: false });

  return {
    isPinching: () => pinching,
    destroy(): void {
      clearPendingTap();
      points.clear();
      stage.removeEventListener("pointerdown", onPointerDown, true);
      stage.removeEventListener("pointermove", onPointerMove, true);
      stage.removeEventListener("pointerup", onPointerUp, true);
      stage.removeEventListener("pointercancel", onPointerUp, true);
      stage.removeEventListener("touchmove", onTouchMove, true);
    },
  };
}
