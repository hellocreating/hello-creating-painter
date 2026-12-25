// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Symmetry guides on the transformed paper.
 * Lines and handles follow pan, zoom, and rotation with the drawing.
 */

import {
  endSymmetryRotate,
  onSymmetryChange,
  setSymmetryAngle,
  setSymmetryCenter,
  symmetrySnapshot,
  type SymmetrySnapshot,
} from "./symmetry-state";

export type SymmetryOverlayHandle = {
  /** Starts a handle drag when the press hits the centre or angle knob. */
  beginDrag(sample: { x: number; y: number }, scale: number): boolean;
  /** Moves the active handle. */
  drag(sample: { x: number; y: number }): void;
  /** Ends the handle drag. */
  endDrag(): void;
  /** Rebuilds guides from the session snapshot. */
  sync(): void;
  /** Tears down the overlay DOM and the state subscription. */
  destroy(): void;
};

type SymmetryOverlayDeps = {
  surface: HTMLElement;
  getSize(): { width: number; height: number };
  getScale(): number;
};

/** Screen pixels used as the handle hit radius, converted with the current zoom. */
const HANDLE_HIT_PX = 16;

/**
 * Mounts dashed symmetry guides on `surface`.
 * Handles stay pointer-transparent; the canvas pointer session hit-tests them.
 */
export function createSymmetryOverlay(deps: SymmetryOverlayDeps): SymmetryOverlayHandle {
  const root = document.createElement("div");
  root.className = "symmetry-overlay";
  root.hidden = true;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "symmetry-guides");
  const lines = document.createElementNS("http://www.w3.org/2000/svg", "g");
  const center = document.createElementNS("http://www.w3.org/2000/svg", "circle");
  center.setAttribute("class", "symmetry-handle symmetry-handle-center");
  const angle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
  angle.setAttribute("class", "symmetry-handle symmetry-handle-angle");
  const angleIcon = document.createElementNS("http://www.w3.org/2000/svg", "path");
  angleIcon.setAttribute("class", "symmetry-handle-rotate-icon");
  angleIcon.setAttribute("d", "M 3.2 -3.8 A 4.8 4.8 0 1 0 4.5 1.5 M 3.2 -3.8 L 3.4 -1.0 M 3.2 -3.8 L 0.5 -3.1");
  angleIcon.setAttribute("fill", "none");
  angleIcon.setAttribute("stroke", "#4f8cff");
  angleIcon.setAttribute("stroke-width", "1.5");
  angleIcon.setAttribute("stroke-linecap", "round");
  angleIcon.setAttribute("stroke-linejoin", "round");
  const readout = document.createElementNS("http://www.w3.org/2000/svg", "text");
  readout.setAttribute("class", "symmetry-readout");
  svg.append(lines, center, angle, angleIcon, readout);
  root.appendChild(svg);
  deps.surface.appendChild(root);

  let drag: "center" | "angle" | null = null;
  const stop = onSymmetryChange(() => sync());

  /** Document-pixel centre of the current axis. */
  function centerPx(snap: SymmetrySnapshot, width: number, height: number): { x: number; y: number } {
    return { x: snap.cx * width, y: snap.cy * height };
  }

  /** Angle-handle position, a short way along the axis from the centre. */
  function anglePx(snap: SymmetrySnapshot, width: number, height: number): { x: number; y: number } {
    const origin = centerPx(snap, width, height);
    const dist = Math.max(48, Math.min(width, height) * 0.18);
    return {
      x: origin.x + Math.sin(snap.angle) * dist,
      y: origin.y + Math.cos(snap.angle) * dist,
    };
  }

  /** Rebuilds the dashed lines and handles from the current snapshot. */
  function sync(): void {
    const snap = symmetrySnapshot();
    const { width, height } = deps.getSize();
    const visible = snap.enabled && !snap.collapsed && width > 0 && height > 0;
    root.hidden = !visible;
    if (!visible) return;
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    svg.setAttribute("width", String(width));
    svg.setAttribute("height", String(height));
    const origin = centerPx(snap, width, height);
    const span = Math.hypot(width, height);
    const count = snap.mode === "radial" ? snap.count : 1;
    const step = snap.mode === "radial" ? Math.PI / snap.count : 0;
    lines.replaceChildren();
    for (let i = 0; i < count; i += 1) {
      const turn = snap.angle + step * i;
      const dx = Math.sin(turn) * span;
      const dy = Math.cos(turn) * span;
      const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      line.setAttribute("x1", String(origin.x - dx));
      line.setAttribute("y1", String(origin.y - dy));
      line.setAttribute("x2", String(origin.x + dx));
      line.setAttribute("y2", String(origin.y + dy));
      lines.appendChild(line);
    }
    const scale = Math.max(0.05, deps.getScale());
    const radius = 7 / scale;
    center.setAttribute("cx", String(origin.x));
    center.setAttribute("cy", String(origin.y));
    center.setAttribute("r", String(radius));
    const knob = anglePx(snap, width, height);
    const angleRadius = 10 / scale;
    angle.setAttribute("cx", String(knob.x));
    angle.setAttribute("cy", String(knob.y));
    angle.setAttribute("r", String(angleRadius));
    angleIcon.setAttribute("transform", `translate(${knob.x} ${knob.y}) scale(${1 / scale})`);
    const showHandles = snap.editing;
    center.style.display = showHandles ? "" : "none";
    angle.style.display = showHandles ? "" : "none";
    angleIcon.style.display = showHandles ? "" : "none";
    if (snap.rotating) {
      const degrees = Math.round((snap.angle * 180) / Math.PI);
      readout.textContent = `旋转 ${degrees}°`;
      readout.setAttribute("x", String(knob.x + 12 / scale));
      readout.setAttribute("y", String(knob.y - 10 / scale));
      readout.style.fontSize = `${12 / scale}px`;
      readout.style.display = "";
    } else {
      readout.style.display = "none";
    }
  }

  /** True when a normalized point is inside the screen-sized handle. */
  function hits(sample: { x: number; y: number }, point: { x: number; y: number }, width: number, height: number): boolean {
    const scale = Math.max(0.05, deps.getScale());
    const dx = sample.x * width - point.x;
    const dy = sample.y * height - point.y;
    return Math.hypot(dx, dy) <= HANDLE_HIT_PX / scale;
  }

  sync();

  return {
    beginDrag(sample, _scale) {
      const snap = symmetrySnapshot();
      if (!snap.enabled || snap.collapsed || !snap.editing) return false;
      const { width, height } = deps.getSize();
      if (hits(sample, anglePx(snap, width, height), width, height)) {
        drag = "angle";
        return true;
      }
      if (hits(sample, centerPx(snap, width, height), width, height)) {
        drag = "center";
        return true;
      }
      return false;
    },
    drag(sample) {
      if (!drag) return;
      if (drag === "center") {
        setSymmetryCenter(sample.x, sample.y);
        return;
      }
      const { width, height } = deps.getSize();
      const snap = symmetrySnapshot();
      const origin = centerPx(snap, width, height);
      const dx = sample.x * width - origin.x;
      const dy = sample.y * height - origin.y;
      if (Math.hypot(dx, dy) < 1) return;
      setSymmetryAngle(Math.atan2(dx, dy), true);
    },
    endDrag() {
      drag = null;
      endSymmetryRotate();
    },
    sync,
    destroy() {
      stop();
      root.remove();
    },
  };
}
