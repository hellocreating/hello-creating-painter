// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * View-only broadcast safe-area (90% action / 80% title) and rule-of-thirds overlay.
 *
 * Mounted on the transformed paper surface so guides follow pan, zoom, and rotation.
 * Never written into document pixels and never included in exports.
 */

const STORAGE_KEY = "hcp-view-guides-v1";

export type ViewGuidesState = {
  safeArea: boolean;
  thirds: boolean;
};

export type SafeAreaOverlayHandle = {
  state(): ViewGuidesState;
  setSafeArea(on: boolean): void;
  setThirds(on: boolean): void;
  sync(): void;
  destroy(): void;
};

type SafeAreaOverlayDeps = {
  surface: HTMLElement;
  getSize(): { width: number; height: number };
  getScale(): number;
};

/** Restores persisted view guide toggles from localStorage. */
function loadGuidesState(): ViewGuidesState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { safeArea: false, thirds: false };
    const parsed = JSON.parse(raw) as Partial<ViewGuidesState>;
    return {
      safeArea: Boolean(parsed.safeArea),
      thirds: Boolean(parsed.thirds),
    };
  } catch {
    return { safeArea: false, thirds: false };
  }
}

/** Saves view guide toggles to localStorage. */
function saveGuidesState(state: ViewGuidesState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Private browsing or storage quota errors do not block live guides.
  }
}

/** Creates an SVG element in the SVG namespace. */
function svgEl<K extends keyof SVGElementTagNameMap>(tag: K): SVGElementTagNameMap[K] {
  return document.createElementNS("http://www.w3.org/2000/svg", tag);
}

/**
 * Mounts view-only safe-area and rule-of-thirds guides onto `surface`.
 */
export function createSafeAreaOverlay(deps: SafeAreaOverlayDeps): SafeAreaOverlayHandle {
  const current: ViewGuidesState = loadGuidesState();

  const root = document.createElement("div");
  root.className = "view-guides-overlay";
  root.hidden = true;

  const svg = svgEl("svg");
  svg.setAttribute("class", "view-guides-svg");
  const actionRect = svgEl("rect");
  actionRect.setAttribute("class", "view-guide-safe-action");
  const titleRect = svgEl("rect");
  titleRect.setAttribute("class", "view-guide-safe-title");
  const thirdsGroup = svgEl("g");
  thirdsGroup.setAttribute("class", "view-guide-thirds");
  const v1 = svgEl("line");
  const v2 = svgEl("line");
  const h1 = svgEl("line");
  const h2 = svgEl("line");
  thirdsGroup.append(v1, v2, h1, h2);

  svg.append(actionRect, titleRect, thirdsGroup);
  root.appendChild(svg);
  deps.surface.appendChild(root);

  /** Updates SVG coordinates and zoom-compensated stroke widths. */
  function sync(): void {
    const active = current.safeArea || current.thirds;
    root.hidden = !active;
    if (!active) return;
    const { width, height } = deps.getSize();
    if (width <= 0 || height <= 0) return;
    const scale = Math.max(0.05, deps.getScale());
    const strokeW = 1 / scale;
    const dash = `${6 / scale} ${4 / scale}`;

    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);

    actionRect.style.display = current.safeArea ? "" : "none";
    titleRect.style.display = current.safeArea ? "" : "none";
    if (current.safeArea) {
      // 90% action safe (5% margin on each edge)
      actionRect.setAttribute("x", String(width * 0.05));
      actionRect.setAttribute("y", String(height * 0.05));
      actionRect.setAttribute("width", String(width * 0.9));
      actionRect.setAttribute("height", String(height * 0.9));
      actionRect.setAttribute("stroke-width", String(strokeW));
      actionRect.setAttribute("stroke-dasharray", dash);

      // 80% title / subtitle safe (10% margin on each edge)
      titleRect.setAttribute("x", String(width * 0.1));
      titleRect.setAttribute("y", String(height * 0.1));
      titleRect.setAttribute("width", String(width * 0.8));
      titleRect.setAttribute("height", String(height * 0.8));
      titleRect.setAttribute("stroke-width", String(strokeW));
      titleRect.setAttribute("stroke-dasharray", dash);
    }

    thirdsGroup.style.display = current.thirds ? "" : "none";
    if (current.thirds) {
      const x1 = width / 3;
      const x2 = (width * 2) / 3;
      const y1 = height / 3;
      const y2 = (height * 2) / 3;
      v1.setAttribute("x1", String(x1));
      v1.setAttribute("y1", "0");
      v1.setAttribute("x2", String(x1));
      v1.setAttribute("y2", String(height));
      v2.setAttribute("x1", String(x2));
      v2.setAttribute("y1", "0");
      v2.setAttribute("x2", String(x2));
      v2.setAttribute("y2", String(height));
      h1.setAttribute("x1", "0");
      h1.setAttribute("y1", String(y1));
      h1.setAttribute("x2", String(width));
      h1.setAttribute("y2", String(y1));
      h2.setAttribute("x1", "0");
      h2.setAttribute("y1", String(y2));
      h2.setAttribute("x2", String(width));
      h2.setAttribute("y2", String(y2));
      thirdsGroup.setAttribute("stroke-width", String(strokeW));
    }
  }

  sync();

  return {
    state: () => ({ ...current }),
    setSafeArea(on: boolean): void {
      current.safeArea = Boolean(on);
      saveGuidesState(current);
      sync();
    },
    setThirds(on: boolean): void {
      current.thirds = Boolean(on);
      saveGuidesState(current);
      sync();
    },
    sync,
    destroy(): void {
      root.remove();
    },
  };
}
