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

  /** Timeline of the current touch sequence, for tap recognition. */
  let gestureStartedAt = 0;
  let gestureMaxFingers = 0;
  let gestureMoved = false;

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
    if (!points.has(event.pointerId)) return;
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
    pinching = false;
    quickShapeFinger = false;
    quickShapeGesture = false;
    pinchRotating = false;
    pinchTravel = 0;
    positionsFromTouch = false;
    resetTapState();
    if (tapped) handlers.onTap(fingers);
    // A finished pinch keeps its zoom. Fitting stays on the zoom badge and the 0 key.
    handlers.onGestureEnd({ changed: moved && !tapped });
  }

  stage.addEventListener("pointerdown", onPointerDown, true);
  stage.addEventListener("pointermove", onPointerMove, true);
  stage.addEventListener("pointerup", onPointerUp, true);
  stage.addEventListener("pointercancel", onPointerUp, true);
  stage.addEventListener("touchmove", onTouchMove, { capture: true, passive: false });

  return {
    isPinching: () => pinching,
    destroy(): void {
      points.clear();
      stage.removeEventListener("pointerdown", onPointerDown, true);
      stage.removeEventListener("pointermove", onPointerMove, true);
      stage.removeEventListener("pointerup", onPointerUp, true);
      stage.removeEventListener("pointercancel", onPointerUp, true);
      stage.removeEventListener("touchmove", onTouchMove, true);
    },
  };
}
