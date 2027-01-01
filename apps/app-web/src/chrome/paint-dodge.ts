// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * While a stroke is down, fade a chrome group that the pointer is about to
 * draw through. The group returns when the pointer leaves that zone, or when
 * the stroke ends.
 *
 * Chrome bounding boxes are snapshotted once at stroke start so pointer moves
 * run pure numeric hit-tests with zero per-frame DOM queries or layout reflows.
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
  ".filled-bar.is-on",
  ".symmetry-bar",
  ".symmetry-fold",
  ".canvas-corner",
  ".canvas-zoom-badge",
  ".mobile-corner-left",
  ".mobile-size-bar",
  ".mobile-panel-rail",
];

const SELECTOR_QUERY = GROUP_SELECTORS.join(",");

type Zone = { left: number; top: number; right: number; bottom: number };

type CachedGroup = {
  el: HTMLElement;
  hideZone: Zone;
  showZone: Zone;
};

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
  // Absolute children (the colour puck) do not enlarge a static parent, but
  // fixed-position descendants (e.g. left-rail undo/redo inside #studioCluster)
  // and closed expandable menus must not inflate this group's dodge zone.
  for (const child of el.children) {
    if (!(child instanceof HTMLElement)) continue;
    if (child.hidden || child.hasAttribute("inert") || child.dataset.expand === "closed") continue;
    if (getComputedStyle(child).position === "fixed") continue;
    consider(child.getBoundingClientRect());
  }
  if (right <= left || bottom <= top) return null;
  return { left, top, right, bottom };
}

/** Expands a box by `margin` on every side. */
function grow(box: Zone, margin: number): Zone {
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
  const hidden = new Set<HTMLElement>();
  let cachedGroups: CachedGroup[] | null = null;
  let shellHidden = false;
  let raf = 0;
  let pending: { x: number; y: number } | null = null;

  /** Captures visible chrome boxes once per stroke before any dodge mutations. */
  function snapshotGroups(): void {
    const shell = root.querySelector<HTMLElement>(".hcp-shell");
    shellHidden = shell?.dataset.uiHidden === "true";
    if (shellHidden) {
      cachedGroups = [];
      return;
    }
    const groups: CachedGroup[] = [];
    const nodes = root.querySelectorAll<HTMLElement>(SELECTOR_QUERY);
    for (const el of nodes) {
      const box = contentBox(el);
      if (!box) continue;
      groups.push({
        el,
        hideZone: grow(box, HIDE_MARGIN),
        showZone: grow(box, SHOW_MARGIN),
      });
    }
    cachedGroups = groups;
  }

  /** Fades one group. */
  function hide(el: HTMLElement): void {
    if (hidden.has(el)) return;
    el.dataset.paintDodge = "1";
    hidden.add(el);
  }

  /** Shows one group that this stroke had faded. */
  function show(el: HTMLElement): void {
    if (!hidden.has(el)) return;
    delete el.dataset.paintDodge;
    hidden.delete(el);
  }

  /** Applies the latest pointer position against the cached chrome boxes. */
  function apply(x: number, y: number): void {
    if (!cachedGroups) snapshotGroups();
    if (shellHidden || !cachedGroups) return;
    for (const group of cachedGroups) {
      if (hidden.has(group.el)) {
        if (!contains(group.showZone, x, y)) show(group.el);
      } else if (contains(group.hideZone, x, y)) {
        hide(group.el);
      }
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
      cachedGroups = null;
      shellHidden = false;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      for (const el of [...hidden]) show(el);
    },
  };
}
