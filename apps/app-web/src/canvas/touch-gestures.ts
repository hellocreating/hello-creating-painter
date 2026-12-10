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
   * A two-finger pinch whose finger span changed and which finished inside
   * `QUICK_PINCH_MS`. The host should fit the canvas; the incremental zoom
   * from this gesture is discarded by that fit. A two-finger pan is not a pinch.
   */
  onQuickPinch(): void;
  /**
   * Every finger has lifted. `changed` is true when the gesture moved the view
   * (a slow pinch), so the host can persist it. Taps and quick pinches report
   * `changed: false` because they have their own callbacks.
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
/** A pinch shorter than this, once the finger span has changed, snaps back to fit. */
const QUICK_PINCH_MS = 280;
/**
 * How far the distance between two fingers must change before the gesture
 * counts as a pinch. A two-finger pan keeps that distance, so it must not fit.
 */
const PINCH_SPAN_PX = 10;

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
  /** Finger span when the second finger landed; 0 before a pinch exists. */
  let spanAtPinchStart = 0;
  /** True once the span has changed enough to be a pinch, not a two-finger pan. */
  let spanChanged = false;

  /** Remembers the opening span and flags a real pinch once it changes. */
  function noteSpan(distance: number): void {
    if (spanAtPinchStart <= 0) {
      spanAtPinchStart = distance;
      return;
    }
    if (Math.abs(distance - spanAtPinchStart) >= PINCH_SPAN_PX) spanChanged = true;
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
    noteSpan(pinch.distance);
  }

  /** Clears the per-sequence tap bookkeeping. */
  function resetTapState(): void {
    gestureStartedAt = 0;
    gestureMaxFingers = 0;
    gestureMoved = false;
    spanAtPinchStart = 0;
    spanChanged = false;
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
    pinching = true;
    handlers.onGestureStart();
    beginPinch();
  }

  /** Applies an incremental two-finger pan / zoom / rotate step. */
  function onPointerMove(event: PointerEvent): void {
    const point = points.get(event.pointerId);
    if (!point) return;
    point.x = event.clientX;
    point.y = event.clientY;
    if (!gestureMoved) {
      const travel = Math.hypot(point.x - point.startX, point.y - point.startY);
      if (travel > TAP_SLOP_PX) gestureMoved = true;
    }
    // Three or more fingers park the view; only a pair drives it.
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
   * Ends one finger. When the canvas empties, a short and still multi-finger
   * sequence is reported as a tap before the pinch state resets.
   */
  function onPointerUp(event: PointerEvent): void {
    if (!points.has(event.pointerId)) return;
    // One finger often moves before the other, so a pan looks like a pinch
    // mid-gesture. The span that matters is the one just before a finger lifts.
    if (points.size === 2) noteSpan(readPinch().distance);
    points.delete(event.pointerId);
    if (points.size > 0) {
      if (points.size === 2) {
        // Dropped from three fingers to two: rebase so the view does not jump.
        beginPinch();
      }
      return;
    }

    const elapsed = performance.now() - gestureStartedAt;
    const fingers = gestureMaxFingers;
    const moved = gestureMoved;
    const pinched = spanChanged;
    const tapped =
      !moved &&
      elapsed < TAP_MAX_MS &&
      (fingers === 2 || fingers === 3 || fingers === 4);
    // Only a pinch (the finger span changed) snaps back to fit. A short
    // two-finger pan has also moved, and must keep the view where it landed.
    const quickPinch = !tapped && pinched && fingers === 2 && elapsed < QUICK_PINCH_MS;
    pinching = false;
    pinchRotating = false;
    pinchTravel = 0;
    resetTapState();
    if (tapped) handlers.onTap(fingers);
    else if (quickPinch) handlers.onQuickPinch();
    handlers.onGestureEnd({ changed: moved && !tapped && !quickPinch });
  }

  stage.addEventListener("pointerdown", onPointerDown, true);
  stage.addEventListener("pointermove", onPointerMove, true);
  stage.addEventListener("pointerup", onPointerUp, true);
  stage.addEventListener("pointercancel", onPointerUp, true);

  return {
    isPinching: () => pinching,
    destroy(): void {
      points.clear();
      stage.removeEventListener("pointerdown", onPointerDown, true);
      stage.removeEventListener("pointermove", onPointerMove, true);
      stage.removeEventListener("pointerup", onPointerUp, true);
      stage.removeEventListener("pointercancel", onPointerUp, true);
    },
  };
}
