// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Marching ants for the document selection.
 *
 * The outline lives on the transformed paper, so pan, zoom, and rotation move it
 * with the drawing. The action bar sits on the stage instead, above the paper
 * clip and the stage badges, so edge popups stay fully visible. The outline
 * comes from the selection mask in Rust, so lasso, magic wand, invert, and
 * combined selections all show their real shape. There is no dimming mask.
 */

import {
  ANTS_DARK_CLASS,
  ANTS_LIGHT_CLASS,
  SELECTION_ACTIONS_BAR_CLASS,
  SELECTION_ACTIONS_BTN_CLASS,
  SELECTION_ANTS_CLASS,
  SELECTION_MODE_POP_CLASS,
  SELECTION_OVERLAY_CLASS,
} from "./selection-tw";
import type { SelectionLoop, SelectionMode, WebBrushEngine } from "@hcp/brush-api";
import { iconHtml } from "../icons";
import { platformHost } from "../platform-host";
import { shellScale } from "../shell-scale";

export type SelectionOverlayHandle = {
  /** Rebuilds the marching ants from the engine; hides them when the selection is empty. */
  sync(): void;
  /** Keeps the action buttons upright after a view change. Does not read the mask. */
  followView(): void;
  /** Tears down the overlay DOM. */
  destroy(): void;
};

type SelectionBounds = { x: number; y: number; width: number; height: number };

/** Selection gesture chosen from the floating style popup. */
export type SelectionStyle = "rect" | "lasso" | "wand";

type SelectionOverlayDeps = {
  /** Transformed paper. The overlay inherits its pan, zoom, and rotation. */
  surface: HTMLElement;
  engine: WebBrushEngine;
  /** Document pixel size; must match the selection mask length. */
  getSize(): { width: number; height: number };
  /** Called after invert / clear so the host can autosave and refresh history. */
  onChanged(): void;
  /** Selection style shown on the style button. Lasso when the rail is not a selection tool. */
  selectionStyle(): SelectionStyle;
  /** Switches the rail to the style chosen from the popup. The current selection stays. */
  onStyle(style: SelectionStyle): void;
  /** Combine mode shown on the mode button and marked in its popup. */
  selectionMode(): SelectionMode;
  /** Applies a combine mode chosen from the popup. */
  onMode(mode: SelectionMode): void;
  /** Called after cut or paste so the host can refresh layer pixels and history. */
  onPixelsChanged(): void;
  /** Kept so paint strokes can still report a busy canvas; the overlay no longer samples it. */
  isBusy?: () => boolean;
};

/** Combine modes offered by the floating menu popup. Labels match the selection tool bar. */
const MODE_CHOICES: { id: SelectionMode; icon: string; label: string; hint: string }[] = [
  { id: "replace", icon: "selection_replace", label: "替换", hint: "替换当前选区" },
  { id: "add", icon: "selection_add", label: "增加", hint: "加入当前选区" },
  { id: "subtract", icon: "selection_subtract", label: "减去", hint: "从当前选区减去" },
  { id: "intersect", icon: "selection_intersect", label: "交集", hint: "只保留重叠部分" },
];

/** One labeled action on the floating selection menu. */
function actionButton(action: string, icon: string, label: string): string {
  return `<button type="button" class="${SELECTION_ACTIONS_BTN_CLASS}" data-sel-action="${action}" title="${label}" aria-label="${label}">${iconHtml(icon)}<span>${label}</span></button>`;
}

/** Looks up the short label and icon for a combine mode. Unknown values fall back to replace. */
function modeChoice(mode: SelectionMode): (typeof MODE_CHOICES)[number] {
  return MODE_CHOICES.find((choice) => choice.id === mode) ?? MODE_CHOICES[0]!;
}

/** Selection styles offered by the floating menu popup. Labels match the selection tool group. */
const STYLE_CHOICES: { id: SelectionStyle; icon: string; label: string; hint: string }[] = [
  { id: "rect", icon: "crop_free", label: "框选", hint: "矩形选区" },
  { id: "lasso", icon: "selection_lasso", label: "套索", hint: "套索选区" },
  { id: "wand", icon: "wand_stars", label: "魔棒", hint: "魔棒选区" },
];

/** Looks up the short label and icon for a selection style. Unknown values fall back to lasso. */
function styleChoice(style: SelectionStyle): (typeof STYLE_CHOICES)[number] {
  return STYLE_CHOICES.find((choice) => choice.id === style) ?? STYLE_CHOICES[1]!;
}

/**
 * Mounts the selection outline on `surface` and the action bar on the stage.
 * Returns sync/destroy handles.
 */
export function createSelectionOverlay(deps: SelectionOverlayDeps): SelectionOverlayHandle {
  const { surface, engine, getSize, onChanged, selectionStyle, onStyle, selectionMode, onMode, onPixelsChanged } = deps;
  /** Stage around the paper. The floating menu is clipped by this box, not by the paper. */
  const stage = surface.parentElement ?? surface;
  const root = document.createElement("div");
  root.className = SELECTION_OVERLAY_CLASS;
  root.hidden = true;

  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", SELECTION_ANTS_CLASS);
  const antsDark = document.createElementNS("http://www.w3.org/2000/svg", "path");
  antsDark.setAttribute("class", ANTS_DARK_CLASS);
  const antsLight = document.createElementNS("http://www.w3.org/2000/svg", "path");
  antsLight.setAttribute("class", ANTS_LIGHT_CLASS);
  svg.append(antsDark, antsLight);
  root.appendChild(svg);

  const bar = document.createElement("div");
  bar.className = SELECTION_ACTIONS_BAR_CLASS;
  bar.innerHTML = [
    actionButton("style", "selection_lasso", "套索"),
    actionButton("mode", "selection_replace", "替换"),
    actionButton("invert", "invert_colors", "反选"),
    actionButton("copy", "selection_copy", "复制"),
    actionButton("cut", "selection_cut", "剪切"),
    actionButton("clear", "deselect", "取消"),
    actionButton("paste", "selection_paste", "粘贴"),
  ].join("");
  const pasteButton = bar.querySelector<HTMLElement>('[data-sel-action="paste"]');
  if (pasteButton) pasteButton.hidden = true;
  const styleButton = bar.querySelector<HTMLButtonElement>('[data-sel-action="style"]');
  if (styleButton) {
    styleButton.classList.add("has-flyout");
    styleButton.setAttribute("aria-haspopup", "menu");
    styleButton.setAttribute("aria-expanded", "false");
  }
  const modeButton = bar.querySelector<HTMLButtonElement>('[data-sel-action="mode"]');
  if (modeButton) {
    modeButton.classList.add("has-flyout");
    modeButton.setAttribute("aria-haspopup", "menu");
    modeButton.setAttribute("aria-expanded", "false");
  }
  const stylePop = document.createElement("div");
  stylePop.className = SELECTION_MODE_POP_CLASS;
  stylePop.hidden = true;
  stylePop.setAttribute("role", "menu");
  stylePop.setAttribute("aria-label", "选区样式");
  stylePop.innerHTML = STYLE_CHOICES.map(
    (choice) =>
      `<button type="button" class="${SELECTION_ACTIONS_BTN_CLASS}" role="menuitemradio" data-sel-style="${choice.id}" title="${choice.hint}" aria-label="${choice.hint}">${iconHtml(choice.icon)}<span>${choice.label}</span></button>`,
  ).join("");
  bar.appendChild(stylePop);
  const modePop = document.createElement("div");
  modePop.className = SELECTION_MODE_POP_CLASS;
  modePop.hidden = true;
  modePop.setAttribute("role", "menu");
  modePop.setAttribute("aria-label", "选区模式");
  modePop.innerHTML = MODE_CHOICES.map(
    (choice) =>
      `<button type="button" class="${SELECTION_ACTIONS_BTN_CLASS}" role="menuitemradio" data-sel-mode="${choice.id}" title="${choice.hint}" aria-label="${choice.hint}">${iconHtml(choice.icon)}<span>${choice.label}</span></button>`,
  ).join("");
  bar.appendChild(modePop);
  bar.hidden = true;
  stage.appendChild(bar);
  surface.appendChild(root);

  let bounds: SelectionBounds | null = null;
  let outline: SelectionLoop[] | null = null;
  let docW = 0;
  let docH = 0;
  let cachedSurfaceW = 0;
  let cachedSurfaceH = 0;
  /** True while the action bar sits below the selection, so the mode popup can open the other way. */
  let barBelow = true;

  /** Hides the overlay, closes both popups, and drops the last bounds. */
  function clear(): void {
    bounds = null;
    outline = null;
    closeStylePop();
    closeModePop();
    root.hidden = true;
    bar.hidden = true;
    platformHost.scheduleUiOverlayRefresh();
  }

  /** Paints the style button and popup from the selection tool the host currently holds. */
  function syncStyle(): void {
    const choice = styleChoice(selectionStyle());
    if (styleButton) {
      styleButton.title = choice.hint;
      styleButton.setAttribute("aria-label", choice.hint);
      styleButton.innerHTML = `${iconHtml(choice.icon)}<span>${choice.label}</span>`;
    }
    for (const item of stylePop.querySelectorAll<HTMLElement>("[data-sel-style]")) {
      const active = item.dataset.selStyle === choice.id;
      item.classList.toggle("is-active", active);
      item.setAttribute("aria-checked", active ? "true" : "false");
    }
  }

  /** Closes the style popup and marks the style button collapsed. */
  function closeStylePop(): void {
    stylePop.hidden = true;
    styleButton?.setAttribute("aria-expanded", "false");
    styleButton?.classList.remove("is-open");
  }

  /**
   * Stage rectangle the floating menu must stay inside.
   * The paper can end inside the stage, and a popup that leaves the paper is
   * still fully visible on the stage margin. Viewport pixels, shell scale included.
   */
  function visibleClip(): { left: number; right: number; top: number; bottom: number } | null {
    const box = stage.getBoundingClientRect();
    const margin = 6 * shellScale();
    const clip = {
      left: box.left + margin,
      right: box.right - margin,
      top: box.top + margin,
      bottom: box.bottom - margin,
    };
    if (clip.right <= clip.left || clip.bottom <= clip.top) return null;
    return clip;
  }

  /** Screen shift that brings `box` fully inside the visible paper, or pins it if it cannot fit. */
  function shiftIntoClip(
    box: DOMRect,
    clip: { left: number; right: number; top: number; bottom: number },
  ): { dx: number; dy: number } {
    let dx = 0;
    let dy = 0;
    if (box.left < clip.left) dx = clip.left - box.left;
    if (box.right + dx > clip.right) dx = clip.right - box.right;
    if (box.width > clip.right - clip.left) dx = clip.left - box.left;
    if (box.top < clip.top) dy = clip.top - box.top;
    if (box.bottom + dy > clip.bottom) dy = clip.bottom - box.bottom;
    if (box.height > clip.bottom - clip.top) dy = clip.top - box.top;
    return { dx, dy };
  }

  /**
   * Moves the menu back inside the stage after it was placed on the selection.
   * The paper can extend past the stage, and the fitted paper leaves a margin,
   * so the stage box is the visible limit.
   */
  function clampBar(): void {
    const clip = visibleClip();
    if (!clip) return;
    const { dx, dy } = shiftIntoClip(bar.getBoundingClientRect(), clip);
    if (dx === 0 && dy === 0) return;
    const scale = shellScale();
    const left = (Number.parseFloat(bar.style.left) || 0) + dx / scale;
    const top = (Number.parseFloat(bar.style.top) || 0) + dy / scale;
    bar.style.left = `${left}px`;
    bar.style.top = `${top}px`;
  }

  /**
   * Places one popup on its button.
   * It opens toward the selection, flips when that side would leave the stage,
   * and slides sideways when the stage edge would cut it off.
   */
  function placePop(pop: HTMLElement, button: HTMLButtonElement | null): void {
    if (pop.hidden || !button) return;
    pop.classList.toggle("is-below", !barBelow);
    pop.style.left = `${button.offsetLeft + button.offsetWidth / 2}px`;
    const clip = visibleClip();
    if (!clip) return;
    const box = pop.getBoundingClientRect();
    const clipped = box.top < clip.top || box.bottom > clip.bottom;
    if (clipped) pop.classList.toggle("is-below");
    const shift = shiftIntoClip(pop.getBoundingClientRect(), clip);
    if (shift.dx === 0) return;
    const left = Number.parseFloat(pop.style.left) || 0;
    pop.style.left = `${left + shift.dx / shellScale()}px`;
  }

  /**
   * Keeps an open style or mode popup fully inside the stage.
   * A vertical miss moves the bar, because the popup is anchored to the bar.
   */
  function fitOpenPopups(): void {
    placePop(stylePop, styleButton);
    placePop(modePop, modeButton);
    const clip = visibleClip();
    const open = !stylePop.hidden ? stylePop : !modePop.hidden ? modePop : null;
    if (!clip || !open) return;
    const { dy } = shiftIntoClip(open.getBoundingClientRect(), clip);
    if (dy === 0) return;
    const top = (Number.parseFloat(bar.style.top) || 0) + dy / shellScale();
    bar.style.top = `${top}px`;
    clampBar();
    placePop(stylePop, styleButton);
    placePop(modePop, modeButton);
  }

  /** Opens the style popup, or closes it when it is already open. */
  function toggleStylePop(): void {
    if (!stylePop.hidden) {
      closeStylePop();
      return;
    }
    closeModePop();
    syncStyle();
    stylePop.hidden = false;
    styleButton?.setAttribute("aria-expanded", "true");
    styleButton?.classList.add("is-open");
    placePop(stylePop, styleButton);
  }

  /** Paints the mode button and popup from the combine mode the host currently stores. */
  function syncMode(): void {
    const choice = modeChoice(selectionMode());
    if (modeButton) {
      modeButton.title = choice.hint;
      modeButton.setAttribute("aria-label", choice.hint);
      modeButton.innerHTML = `${iconHtml(choice.icon)}<span>${choice.label}</span>`;
    }
    for (const item of modePop.querySelectorAll<HTMLElement>("[data-sel-mode]")) {
      const active = item.dataset.selMode === choice.id;
      item.classList.toggle("is-active", active);
      item.setAttribute("aria-checked", active ? "true" : "false");
    }
  }

  /** Closes the mode popup and marks the mode button collapsed. */
  function closeModePop(): void {
    modePop.hidden = true;
    modeButton?.setAttribute("aria-expanded", "false");
    modeButton?.classList.remove("is-open");
  }

  /** Opens the mode popup, or closes it when it is already open. */
  function toggleModePop(): void {
    if (!modePop.hidden) {
      closeModePop();
      return;
    }
    closeStylePop();
    syncMode();
    modePop.hidden = false;
    modeButton?.setAttribute("aria-expanded", "true");
    modeButton?.classList.add("is-open");
    placePop(modePop, modeButton);
  }

  /** Reads the surface transform the viewport just wrote. No layout. */
  function readSurfaceSpin(): { ratio: number; rotation: number } {
    const transform = surface.style.transform;
    const scale = /scale\(([-\d.eE]+)\)/.exec(transform);
    const rotate = /rotate\(([-\d.eE]+)rad\)/.exec(transform);
    const ratio = scale ? Number(scale[1]) : 1;
    const rotation = rotate ? Number(rotate[1]) : 0;
    return {
      ratio: ratio > 0 && Number.isFinite(ratio) ? ratio : 1,
      rotation: Number.isFinite(rotation) ? rotation : 0,
    };
  }

  /** Builds one SVG path from every closed outline loop. */
  function outlinePath(loops: SelectionLoop[]): string {
    return loops
      .map((points) => {
        const head = points[0];
        if (!head) return "";
        return `M${head.x},${head.y}${points
          .slice(1)
          .map((point) => `L${point.x},${point.y}`)
          .join("")}Z`;
      })
      .filter(Boolean)
      .join(" ");
  }

  /** Writes the selection outline into both dash strokes. */
  function placeAnts(loops: SelectionLoop[]): void {
    svg.setAttribute("viewBox", `0 0 ${docW} ${docH}`);
    const spec = outlinePath(loops);
    for (const shape of [antsDark, antsLight]) {
      shape.setAttribute("d", spec);
    }
  }

  /** Four corners of an axis-aligned box, clockwise from the top left. */
  function boundsOutline(box: SelectionBounds): { x: number; y: number }[] {
    return [
      { x: box.x, y: box.y },
      { x: box.x + box.width, y: box.y },
      { x: box.x + box.width, y: box.y + box.height },
      { x: box.x, y: box.y + box.height },
    ];
  }

  /** Maps a document point into the unrotated surface, then into screen space. */
  function toScreen(
    point: { x: number; y: number },
    width: number,
    height: number,
    rotation: number,
  ): { x: number; y: number } {
    const lx = (point.x / docW - 0.5) * width;
    const ly = (point.y / docH - 0.5) * height;
    return {
      x: lx * Math.cos(rotation) - ly * Math.sin(rotation),
      y: lx * Math.sin(rotation) + ly * Math.cos(rotation),
    };
  }

  /**
   * Places the menu under the screen-space center of the selection bounds.
   * The menu stays upright and unscaled on the stage. It flips above the
   * selection when the stage below is too short, then shifts so the buttons
   * and any open popup stay inside the stage.
   */
  function placeBar(): void {
    if (!bounds || docW <= 0 || docH <= 0) return;
    const { ratio, rotation } = readSurfaceSpin();
    const width = cachedSurfaceW || surface.clientWidth || 1;
    const height = cachedSurfaceH || surface.clientHeight || 1;
    cachedSurfaceW = width;
    cachedSurfaceH = height;
    const corners = boundsOutline(bounds).map((point) => toScreen(point, width, height, rotation));
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const corner of corners) {
      minX = Math.min(minX, corner.x);
      maxX = Math.max(maxX, corner.x);
      minY = Math.min(minY, corner.y);
      maxY = Math.max(maxY, corner.y);
    }
    const scale = shellScale();
    const stageBox = stage.getBoundingClientRect();
    const surfaceBox = surface.getBoundingClientRect();
    const centerX = (surfaceBox.left + surfaceBox.width / 2 - stageBox.left) / scale;
    const centerY = (surfaceBox.top + surfaceBox.height / 2 - stageBox.top) / scale;
    const gap = 8;
    const barH = bar.offsetHeight || 52;
    const selBottom = centerY + maxY * ratio;
    const selTop = centerY + minY * ratio;
    const clip = visibleClip();
    const clipBottom = clip ? (clip.bottom - stageBox.top) / scale : stageBox.height / scale;
    const below = selBottom + gap + barH <= clipBottom;
    barBelow = below;
    const anchorX = centerX + ((minX + maxX) / 2) * ratio;
    const anchorY = below ? selBottom : selTop;
    bar.style.left = `${anchorX}px`;
    bar.style.top = `${anchorY}px`;
    const shift = below ? `${gap}px` : `calc(-100% - ${gap}px)`;
    bar.style.transform = `translate(-50%, ${shift})`;
    clampBar();
    fitOpenPopups();
    platformHost.scheduleUiOverlayRefresh();
  }

  /** Shows paste only while the session clipboard can land on this canvas. */
  function syncPaste(): void {
    if (!pasteButton) return;
    pasteButton.hidden = !engine.hasSelectionClipboard?.();
  }

  /** Waits for the engine job, then refreshes the overlay and host chrome. */
  function afterCommand(pixels: boolean): void {
    const idle = (engine as { whenIdle?: () => Promise<void> }).whenIdle?.();
    void Promise.resolve(idle).then(() => {
      sync();
      if (pixels) onPixelsChanged();
      else onChanged();
    });
  }

  /** Runs one floating bar action immediately (used by both pointerdown and keyboard/fallback click). */
  function handleBarInteraction(event: Event): void {
    const targetEl = event.target as HTMLElement | null;
    if (!targetEl) return;
    const styleItem = targetEl.closest<HTMLElement>("[data-sel-style]");
    if (styleItem) {
      event.preventDefault();
      event.stopPropagation();
      const style = styleItem.dataset.selStyle;
      if (style === "rect" || style === "lasso" || style === "wand") {
        onStyle(style);
        syncStyle();
      }
      closeStylePop();
      return;
    }
    const modeItem = targetEl.closest<HTMLElement>("[data-sel-mode]");
    if (modeItem) {
      event.preventDefault();
      event.stopPropagation();
      const mode = modeItem.dataset.selMode;
      if (mode === "replace" || mode === "add" || mode === "subtract" || mode === "intersect") {
        onMode(mode);
        syncMode();
      }
      closeModePop();
      return;
    }
    const target = targetEl.closest<HTMLElement>("[data-sel-action]");
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();
    const action = target.dataset.selAction;
    if (action === "style") {
      toggleStylePop();
      return;
    }
    if (action === "mode") {
      toggleModePop();
      return;
    }
    closeStylePop();
    closeModePop();
    if (action === "invert") {
      if (!engine.invertSelection?.()) return;
      afterCommand(false);
      return;
    }
    if (action === "clear") {
      if (!engine.clearSelection?.()) return;
      afterCommand(false);
      return;
    }
    if (action === "copy") {
      if (!engine.copySelection?.()) return;
      afterCommand(false);
      return;
    }
    if (action === "cut") {
      if (!engine.cutSelection?.()) return;
      afterCommand(true);
      return;
    }
    if (action === "paste") {
      if (!engine.pasteSelection?.()) return;
      afterCommand(true);
    }
  }

  let lastBarPointerDownAt = -1;
  // Stop pointerdown from bubbling into `stage` (touch gestures / proximity-hide)
  // and execute immediately on primary pointerdown so rapid taps never drop.
  bar.addEventListener("pointerdown", (event) => {
    event.stopPropagation();
    if (event.button !== 0 || !event.isPrimary) return;
    lastBarPointerDownAt = performance.now();
    handleBarInteraction(event);
  });

  bar.addEventListener("click", (event) => {
    event.stopPropagation();
    if (lastBarPointerDownAt >= 0 && performance.now() - lastBarPointerDownAt < 500) {
      lastBarPointerDownAt = -1;
      return;
    }
    handleBarInteraction(event);
  });

  /** Rebuilds mask state from the engine and shows or hides the overlay. */
  function sync(): void {
    if (!engine.hasSelection?.()) {
      clear();
      return;
    }
    const nextBounds = engine.selectionBounds?.() ?? null;
    const size = getSize();
    if (!nextBounds || size.width < 1 || size.height < 1) {
      clear();
      return;
    }
    bounds = nextBounds;
    docW = size.width;
    docH = size.height;
    cachedSurfaceW = surface.clientWidth || 0;
    cachedSurfaceH = surface.clientHeight || 0;
    outline = engine.selectionOutline?.() ?? [boundsOutline(bounds)];
    root.hidden = false;
    bar.hidden = false;
    syncPaste();
    syncStyle();
    syncMode();
    placeAnts(outline);
    placeBar();
  }

  /** Repositions the buttons after pan, zoom, or rotation. */
  function followView(): void {
    if (root.hidden || !bounds) return;
    placeBar();
  }

  /** Closes an open popup when the press lands outside its button and menu. */
  function onDocPointer(event: PointerEvent): void {
    const target = event.target as Node | null;
    if (!stylePop.hidden) {
      if (!(target && (stylePop.contains(target) || styleButton?.contains(target)))) closeStylePop();
    }
    if (!modePop.hidden) {
      if (!(target && (modePop.contains(target) || modeButton?.contains(target)))) closeModePop();
    }
  }

  /** Closes an open popup on Escape before the same key clears the selection. */
  function onDocKey(event: KeyboardEvent): void {
    if (event.key !== "Escape" || (stylePop.hidden && modePop.hidden)) return;
    event.preventDefault();
    event.stopPropagation();
    closeStylePop();
    closeModePop();
  }

  document.addEventListener("pointerdown", onDocPointer, true);
  document.addEventListener("keydown", onDocKey, true);

  return {
    sync,
    followView,
    destroy() {
      document.removeEventListener("pointerdown", onDocPointer, true);
      document.removeEventListener("keydown", onDocKey, true);
      root.remove();
      bar.remove();
    },
  };
}
