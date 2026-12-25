// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Session symmetry for the open board.
 * The host owns the snapshot. Nothing is written to localStorage or `.hcpcan`.
 */

export type SymmetryMode = "axis" | "radial";

export type SymmetrySnapshot = {
  /** Paint copies are on. Closing the bar does not clear this. */
  enabled: boolean;
  /** Parameter bar is folded to the single corner button. */
  collapsed: boolean;
  /** Handles are visible and canvas drags on them move the axis. */
  editing: boolean;
  mode: SymmetryMode;
  /** Centre x, normalized 0..1. */
  cx: number;
  /** Centre y, normalized 0..1. */
  cy: number;
  /** Axis angle in radians. 0 is vertical. */
  angle: number;
  /** Radial line count, 2..12. */
  count: number;
  /** True while the angle handle is being dragged. */
  rotating: boolean;
};

export type EngineSymmetry = {
  enabled: boolean;
  mode: SymmetryMode;
  cx: number;
  cy: number;
  angle: number;
  count: number;
};

type Listener = (snapshot: SymmetrySnapshot) => void;

const DEFAULTS: SymmetrySnapshot = {
  enabled: false,
  collapsed: false,
  editing: false,
  mode: "axis",
  cx: 0.5,
  cy: 0.5,
  angle: 0,
  count: 6,
  rotating: false,
};

const STORAGE_KEY = "hcp-symmetry-state-v1";

function loadPersisted(): SymmetrySnapshot {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw) as Partial<SymmetrySnapshot>;
    return {
      enabled: Boolean(parsed.enabled),
      collapsed: Boolean(parsed.collapsed),
      editing: Boolean(parsed.editing),
      mode: parsed.mode === "radial" ? "radial" : "axis",
      cx: clamp01(typeof parsed.cx === "number" ? parsed.cx : DEFAULTS.cx),
      cy: clamp01(typeof parsed.cy === "number" ? parsed.cy : DEFAULTS.cy),
      angle: typeof parsed.angle === "number" && Number.isFinite(parsed.angle) ? parsed.angle : 0,
      count: typeof parsed.count === "number" && Number.isFinite(parsed.count)
        ? Math.min(12, Math.max(2, Math.round(parsed.count)))
        : DEFAULTS.count,
      rotating: false,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

function savePersisted(state: SymmetrySnapshot): void {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        enabled: state.enabled,
        collapsed: state.collapsed,
        editing: state.editing,
        mode: state.mode,
        cx: state.cx,
        cy: state.cy,
        angle: state.angle,
        count: state.count,
      }),
    );
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

let snapshot: SymmetrySnapshot = loadPersisted();
const listeners = new Set<Listener>();

/** Returns a copy of the current symmetry snapshot. */
export function symmetrySnapshot(): SymmetrySnapshot {
  return { ...snapshot };
}

/** Fields the paint engine needs. Collapsed UI still paints copies. */
export function engineSymmetry(): EngineSymmetry {
  return {
    enabled: snapshot.enabled,
    mode: snapshot.mode,
    cx: snapshot.cx,
    cy: snapshot.cy,
    angle: snapshot.angle,
    count: snapshot.count,
  };
}

/** Subscribes to symmetry changes. Returns an unsubscribe function. */
export function onSymmetryChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Restores the last persisted symmetry state when a board session opens or leaves. */
export function resetSymmetry(): void {
  snapshot = loadPersisted();
  emit(false);
}

/**
 * Shelf tap: off opens single-axis edit at the canvas centre;
 * on turns symmetry fully off.
 */
export function toggleSymmetry(): void {
  if (snapshot.enabled) {
    snapshot = { ...DEFAULTS };
  } else {
    snapshot = {
      ...DEFAULTS,
      enabled: true,
      collapsed: false,
      editing: true,
      mode: "axis",
      cx: 0.5,
      cy: 0.5,
      angle: 0,
      count: 6,
    };
  }
  emit();
}

/** Folds the parameter bar and hides the guides. Paint copies stay on. */
export function collapseSymmetry(): void {
  if (!snapshot.enabled) return;
  snapshot = { ...snapshot, collapsed: true, rotating: false };
  emit();
}

/** Brings the parameter bar and guides back with the previous axis. */
export function expandSymmetry(): void {
  if (!snapshot.enabled) return;
  snapshot = { ...snapshot, collapsed: false };
  emit();
}

/** Switches single-axis mirror and rotational copies. */
export function setSymmetryMode(mode: SymmetryMode): void {
  if (!snapshot.enabled) return;
  snapshot = { ...snapshot, mode };
  emit();
}

/** Shows or hides the centre and angle handles. */
export function setSymmetryEditing(editing: boolean): void {
  if (!snapshot.enabled) return;
  snapshot = { ...snapshot, editing, rotating: editing ? snapshot.rotating : false };
  emit();
}

/** Sets the radial line count, clamped to 2..12. */
export function setSymmetryCount(count: number): void {
  if (!snapshot.enabled) return;
  const next = Math.min(12, Math.max(2, Math.round(count)));
  snapshot = { ...snapshot, count: next };
  emit();
}

/** Resets the symmetry centre to the canvas middle and angle to vertical (0 rad). */
export function resetSymmetryTransform(): void {
  if (!snapshot.enabled) return;
  snapshot = { ...snapshot, cx: 0.5, cy: 0.5, angle: 0, rotating: false };
  emit();
}

/** Moves the symmetry centre. Values outside the canvas are clamped. */
export function setSymmetryCenter(cx: number, cy: number): void {
  if (!snapshot.enabled) return;
  snapshot = {
    ...snapshot,
    cx: clamp01(cx),
    cy: clamp01(cy),
  };
  emit();
}

/** Sets the axis angle in radians. */
export function setSymmetryAngle(angle: number, rotating = false): void {
  if (!snapshot.enabled) return;
  snapshot = {
    ...snapshot,
    angle: Number.isFinite(angle) ? angle : snapshot.angle,
    rotating,
  };
  emit();
}

/** Ends an angle drag and hides the degree readout. */
export function endSymmetryRotate(): void {
  if (!snapshot.rotating) return;
  snapshot = { ...snapshot, rotating: false };
  emit();
}

/** Clamps a normalized coordinate into 0..1. */
function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return Math.min(1, Math.max(0, value));
}

/** Notifies listeners with a fresh snapshot copy and optionally persists it. */
function emit(persist = true): void {
  if (persist) savePersisted(snapshot);
  const next = symmetrySnapshot();
  for (const listener of listeners) listener(next);
}
