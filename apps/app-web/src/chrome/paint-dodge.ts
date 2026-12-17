// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * While a stroke is down, fade a chrome group that the pointer is about to
 * draw through. The group returns when the pointer leaves that zone, or when
 * the stroke ends.
 */

/** How close the pointer must be before a group fades. */
const HIDE_MARGIN = 28;
/** Must clear a slightly larger zone before the group fades back in. */
const SHOW_MARGIN = 40;

/** Each match is its own group. A zero-size node (display:none) is ignored. */
const GROUP_SELECTORS = [
  "#dockLeft",
  "#dockRight",
  ".collab-topbar",
  ".studio-cluster",
  ".mobile-palette",
  ".mobile-palette-puck",
  ".tolerance-bar.is-on",
  ".canvas-corner",
  ".canvas-zoom-badge",
  ".mobile-corner-left",
  ".mobile-size-bar",
  ".mobile-panel-rail",
];

type Zone = { left: number; top: number; right: number; bottom: number };

export type PaintDodge = {
  /** Pointer moved during a paint stroke. Client pixels. */
  note(clientX: number, clientY: number): void;
  /** Stroke ended or was cancelled. Shows every group again. */
  end(): void;
};

/** True when the point lies inside the zone. */
function contains(zone: Zone, x: number, y: number): boolean {
  return x >= zone.left && x <= zone.right && y >= zone.top && y <= zone.bottom;
}

/** Union of an element's own box and any visible descendants. */
function contentBox(el: HTMLElement): Zone | null {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  const consider = (rect: DOMRect): void => {
    if (rect.width < 1 || rect.height < 1) return;
    left = Math.min(left, rect.left);
    top = Math.min(top, rect.top);
    right = Math.max(right, rect.right);
    bottom = Math.max(bottom, rect.bottom);
  };
  consider(el.getBoundingClientRect());
  // Absolute children (the colour puck) do not enlarge a static parent.
  for (const child of el.children) {
    if (child instanceof HTMLElement) consider(child.getBoundingClientRect());
  }
  if (right <= left || bottom <= top) return null;
  return { left, top, right, bottom };
}

/** Box around a chrome group, grown by `margin` on every side. */
function expanded(el: HTMLElement, margin: number): Zone | null {
  const box = contentBox(el);
  if (!box) return null;
  return {
    left: box.left - margin,
    top: box.top - margin,
    right: box.right + margin,
    bottom: box.bottom + margin,
  };
}

/**
 * Watches chrome under `root` and toggles `data-paint-dodge` on the groups
 * a stroke runs into. Does nothing while the whole shell is already hidden.
 */
export function createPaintDodge(root: ParentNode): PaintDodge {
  const hidden = new Map<HTMLElement, Zone>();
  let raf = 0;
  let pending: { x: number; y: number } | null = null;

  /** Fades one group and remembers the zone that keeps it hidden. */
  function hide(el: HTMLElement, zone: Zone): void {
    el.dataset.paintDodge = "1";
    hidden.set(el, zone);
  }

  /** Shows one group that this stroke had faded. */
  function show(el: HTMLElement): void {
    delete el.dataset.paintDodge;
    hidden.delete(el);
  }

  /** Applies the latest pointer position to every chrome group. */
  function apply(x: number, y: number): void {
    const shell = root.querySelector<HTMLElement>(".hcp-shell");
    if (shell?.dataset.uiHidden === "true") return;
    const nodes = root.querySelectorAll<HTMLElement>(GROUP_SELECTORS.join(","));
    const seen = new Set<HTMLElement>();
    for (const el of nodes) {
      seen.add(el);
      const stay = hidden.get(el);
      if (stay) {
        if (!contains(stay, x, y)) show(el);
        continue;
      }
      const near = expanded(el, HIDE_MARGIN);
      if (!near || !contains(near, x, y)) continue;
      const keep = expanded(el, SHOW_MARGIN) ?? near;
      hide(el, keep);
    }
    for (const el of hidden.keys()) {
      if (!seen.has(el)) show(el);
    }
  }

  return {
    note(clientX: number, clientY: number): void {
      pending = { x: clientX, y: clientY };
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const point = pending;
        if (!point) return;
        apply(point.x, point.y);
      });
    },
    end(): void {
      pending = null;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      for (const el of [...hidden.keys()]) show(el);
    },
  };
}
