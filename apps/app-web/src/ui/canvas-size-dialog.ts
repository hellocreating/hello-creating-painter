// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * New-canvas size picker.
 *
 * Left column is the category list (Krita's new-image dialog). The right side
 * is a grid of size cards (画世界 Pro), not a vertical list. 自定义 edits pixels, with a remembered size, a ratio lock,
 * and a scale. New canvases start as still paintings.
 */

import { CANVAS_SIZE_CATEGORIES, type CanvasPreset } from "../gallery/canvas-presets";
import { iconHtml } from "../icons";
import { openDialog } from "./dialog";
import {
  CANVAS_SIZE_ASPECT_CLASS,
  CANVAS_SIZE_CARD_CLASS,
  CANVAS_SIZE_CARD_SELECTED_CLASS,
  CANVAS_SIZE_CLASS,
  CANVAS_SIZE_CUSTOM_CLASS,
  CANVAS_SIZE_DETAIL_CLASS,
  CANVAS_SIZE_FIELD_CLASS,
  CANVAS_SIZE_FIELDS_CLASS,
  CANVAS_SIZE_GRID_CLASS,
  CANVAS_SIZE_LATER_CLASS,
  CANVAS_SIZE_LOCK_CLASS,
  CANVAS_SIZE_LOCK_ON_CLASS,
  CANVAS_SIZE_NAME_CLASS,
  CANVAS_SIZE_NAV_BTN_CLASS,
  CANVAS_SIZE_NAV_CLASS,
  CANVAS_SIZE_NAV_DIVIDER_CLASS,
  CANVAS_SIZE_ON_CLASS,
  CANVAS_SIZE_OPEN_FILE_CLASS,
  CANVAS_SIZE_OPEN_FILE_ICON_CLASS,
  CANVAS_SIZE_RESERVED_CLASS,
  CANVAS_SIZE_SCALES_CLASS,
  CANVAS_SIZE_SCALE_CLASS,
  CANVAS_SIZE_SWITCHES_CLASS,
  CANVAS_SIZE_UNIT_CLASS,
  DIALOG_CANVAS_SIZE_CONTENT_CLASS,
} from "./gallery-dialog-tw";

const CUSTOM_SIZE_KEY = "hcp.canvas-size-custom";
const SIZE_MIN = 1;
const SIZE_MAX = 8192;
const SCALE_STEPS = [0.25, 0.5, 1, 1.5, 2, 3, 4] as const;

type CustomMemory = {
  baseWidth: number;
  baseHeight: number;
  scale: number;
  lock: boolean;
};

/** Keeps a pixel size inside the document limit. */
function clampSize(value: number): number {
  if (!Number.isFinite(value)) return SIZE_MIN;
  return Math.min(SIZE_MAX, Math.max(SIZE_MIN, Math.round(value)));
}

/** Label for a scale step, e.g. 0.5 → "1/2", 2 → "2×". */
function scaleLabel(scale: number): string {
  if (scale === 0.25) return "1/4";
  if (scale === 0.5) return "1/2";
  if (scale === 1.5) return "1.5×";
  return `${scale}×`;
}

/** True when a category can be opened. 自定义 has a form instead of cards. */
function categoryReady(category: { id: string; presets?: CanvasPreset[] }): boolean {
  return category.id === "custom" || Boolean(category.presets?.length);
}

/** Pixel size of a base at a scale, shrunk so neither side passes the limit. */
function pixelsAtScale(baseWidth: number, baseHeight: number, scale: number): { width: number; height: number } {
  const fit = Math.min(scale, SIZE_MAX / baseWidth, SIZE_MAX / baseHeight);
  const used = fit > 0 ? fit : scale;
  return {
    width: clampSize(baseWidth * used),
    height: clampSize(baseHeight * used),
  };
}

/** Last custom size, or the first preset when nothing has been stored. */
function loadCustomMemory(): CustomMemory {
  const fallback = CANVAS_SIZE_CATEGORIES.find((category) => category.presets?.length)?.presets?.[0];
  const base: CustomMemory = {
    baseWidth: fallback?.width ?? 1640,
    baseHeight: fallback?.height ?? 922,
    scale: 1,
    lock: false,
  };
  try {
    const raw = localStorage.getItem(CUSTOM_SIZE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<CustomMemory>;
    const scale = SCALE_STEPS.find((step) => step === parsed.scale) ?? 1;
    const baseWidth = clampSize(Number(parsed.baseWidth));
    const baseHeight = clampSize(Number(parsed.baseHeight));
    if (!Number.isFinite(Number(parsed.baseWidth)) || !Number.isFinite(Number(parsed.baseHeight))) return base;
    return { baseWidth, baseHeight, scale, lock: Boolean(parsed.lock) };
  } catch {
    return base;
  }
}

/** Stores the custom form so the next new canvas starts from it. */
function saveCustomMemory(memory: CustomMemory): void {
  try {
    localStorage.setItem(CUSTOM_SIZE_KEY, JSON.stringify(memory));
  } catch {
    // Private mode can reject the write; the open dialog still uses the values.
  }
}

export type CanvasSizeChoice = {
  presetId: string;
  width: number;
  height: number;
  /** Kept so older callers can still read the field. New canvases stay still. */
  animation?: boolean;
};

/** Sentinel presetId resolved when the user picks 打开文件 instead of a size. */
export const CANVAS_CHOICE_OPEN_FILE = "open-file";

/**
 * Opens the picker. Resolves with the chosen pixel size, or `null` when
 * dismissed. Enter on a card confirms the current selection. 打开文件 is an
 * action row, not a size grid: it resolves immediately so the caller can
 * open one picker for a picture or a project file.
 */
export function pickCanvasSize(): Promise<CanvasSizeChoice | null> {
  const root = document.createElement("div");
  root.className = CANVAS_SIZE_CLASS;

  const nav = document.createElement("div");
  nav.className = CANVAS_SIZE_NAV_CLASS;
  nav.setAttribute("role", "tablist");
  nav.setAttribute("aria-label", "画布分类");

  const panel = document.createElement("div");
  panel.className = CANVAS_SIZE_GRID_CLASS;
  panel.setAttribute("role", "radiogroup");
  panel.setAttribute("aria-label", "画布尺寸");

  root.append(nav, panel);

  const firstReady = CANVAS_SIZE_CATEGORIES.find((category) => category.presets?.length);
  let categoryId = firstReady?.id ?? "";
  let selected: CanvasPreset | null = firstReady?.presets?.[0] ?? null;
  let chosen: CanvasSizeChoice | null = null;
  let memory = loadCustomMemory();
  /** A preset clicked in this dialog should fill 自定义 once, at 1×. */
  let presetPicked = false;
  let seededFromPreset = false;
  /** Wired after `openDialog`; grid builders run before the handle exists. */
  let confirmDialog: (value: string) => void = () => {};

  /** Writes the custom form so the next open, or a later preset click, can reuse it. */
  function rememberCustom(): void {
    saveCustomMemory(memory);
  }

  /** Copies a preset into the custom base at 1×, keeping the ratio lock. */
  function adoptPreset(preset: CanvasPreset): void {
    memory = { ...memory, baseWidth: preset.width, baseHeight: preset.height, scale: 1 };
    rememberCustom();
  }

  /** Current custom pixels after the scale step. */
  function customPixels(): { width: number; height: number } {
    return pixelsAtScale(memory.baseWidth, memory.baseHeight, memory.scale);
  }

  /** Paints either the size cards or the custom width/height form. */
  function renderPanel(): void {
    if (categoryId === "custom") renderCustom();
    else renderGrid();
  }

  /** Builds the custom size form: pixels, ratio lock, and scale. */
  function renderCustom(): void {
    panel.className = CANVAS_SIZE_CUSTOM_CLASS;
    panel.removeAttribute("role");
    panel.removeAttribute("aria-label");
    panel.replaceChildren();
    const pixels = customPixels();

    const fields = document.createElement("div");
    fields.className = CANVAS_SIZE_FIELDS_CLASS;

    const widthInput = numberField("宽度", "width", pixels.width, (next) => {
      const height = memory.lock
        ? clampSize(next * (memory.baseHeight / memory.baseWidth))
        : pixelsAtScale(memory.baseWidth, memory.baseHeight, memory.scale).height;
      memory = {
        ...memory,
        baseWidth: next / memory.scale,
        baseHeight: height / memory.scale,
      };
      rememberCustom();
      refreshCustomReadout();
    });
    const heightInput = numberField("高度", "height", pixels.height, (next) => {
      const width = memory.lock
        ? clampSize(next * (memory.baseWidth / memory.baseHeight))
        : pixelsAtScale(memory.baseWidth, memory.baseHeight, memory.scale).width;
      memory = {
        ...memory,
        baseWidth: width / memory.scale,
        baseHeight: next / memory.scale,
      };
      rememberCustom();
      refreshCustomReadout();
    });
    fields.append(widthInput, heightInput);

    const lock = document.createElement("button");
    lock.type = "button";
    lock.className = memory.lock ? `${CANVAS_SIZE_LOCK_CLASS} ${CANVAS_SIZE_LOCK_ON_CLASS} is-on` : CANVAS_SIZE_LOCK_CLASS;
    lock.setAttribute("aria-pressed", memory.lock ? "true" : "false");
    const lockIcon = document.createElement("span");
    lockIcon.className = "inline-flex h-4 w-4 items-center justify-center [&_svg]:block [&_svg]:h-3.5 [&_svg]:w-3.5";
    lockIcon.innerHTML = iconHtml(memory.lock ? "lock" : "lock_open");
    const lockText = document.createElement("span");
    lockText.textContent = memory.lock ? "已锁定比例" : "锁定比例";
    lock.append(lockIcon, lockText);
    lock.addEventListener("click", () => {
      memory = { ...memory, lock: !memory.lock };
      rememberCustom();
      renderCustom();
    });

    const switches = document.createElement("div");
    switches.className = CANVAS_SIZE_SWITCHES_CLASS;
    switches.append(lock);

    const scales = document.createElement("div");
    scales.className = CANVAS_SIZE_SCALES_CLASS;
    scales.setAttribute("role", "group");
    scales.setAttribute("aria-label", "倍数");
    for (const step of SCALE_STEPS) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = step === memory.scale ? `${CANVAS_SIZE_SCALE_CLASS} ${CANVAS_SIZE_ON_CLASS} is-on` : CANVAS_SIZE_SCALE_CLASS;
      button.setAttribute("aria-pressed", step === memory.scale ? "true" : "false");
      button.textContent = scaleLabel(step);
      button.addEventListener("click", () => {
        memory = { ...memory, scale: step };
        rememberCustom();
        renderCustom();
      });
      scales.append(button);
    }

    const hint = document.createElement("p");
    hint.className = CANVAS_SIZE_DETAIL_CLASS;
    const shown = customPixels();
    hint.textContent = `${shown.width}×${shown.height} px`;

    panel.append(fields, switches, scales, hint);
  }

  /** Updates the pixel readout and the field that was not being edited. */
  function refreshCustomReadout(): void {
    const shown = customPixels();
    const hint = panel.querySelector(".canvas-size-detail");
    if (hint) hint.textContent = `${shown.width}×${shown.height} px`;
    for (const input of panel.querySelectorAll<HTMLInputElement>(".canvas-size-field input")) {
      if (input === document.activeElement) continue;
      input.value = input.dataset.side === "height" ? String(shown.height) : String(shown.width);
    }
  }

  /**
   * One labeled pixel field. Commits on change and blur so a half-typed
   * number is not rewritten while the caret is still in the box.
   */
  function numberField(
    labelText: string,
    side: "width" | "height",
    value: number,
    commit: (next: number) => void,
  ): HTMLLabelElement {
    const label = document.createElement("label");
    label.className = CANVAS_SIZE_FIELD_CLASS;
    const caption = document.createElement("span");
    caption.textContent = labelText;
    const input = document.createElement("input");
    input.type = "number";
    input.min = String(SIZE_MIN);
    input.max = String(SIZE_MAX);
    input.step = "1";
    input.inputMode = "numeric";
    input.value = String(value);
    input.dataset.side = side;
    input.setAttribute("aria-label", labelText);
    const apply = (): void => {
      const next = clampSize(Number(input.value));
      if (next === value && input.value === String(value)) return;
      input.value = String(next);
      commit(next);
    };
    input.addEventListener("change", apply);
    input.addEventListener("blur", apply);
    const unit = document.createElement("span");
    unit.className = CANVAS_SIZE_UNIT_CLASS;
    unit.textContent = "px";
    label.append(caption, input, unit);
    return label;
  }

  /** Paints the card grid for the active category and marks the current size. */
  function renderGrid(): void {
    panel.className = CANVAS_SIZE_GRID_CLASS;
    panel.setAttribute("role", "radiogroup");
    panel.setAttribute("aria-label", "画布尺寸");
    panel.replaceChildren();
    const category = CANVAS_SIZE_CATEGORIES.find((item) => item.id === categoryId);
    const presets = category?.presets ?? [];
    for (const preset of presets) {
      const card = document.createElement("button");
      card.type = "button";
      const isSelected = selected?.id === preset.id;
      card.className = isSelected ? `${CANVAS_SIZE_CARD_CLASS} ${CANVAS_SIZE_CARD_SELECTED_CLASS} is-selected` : CANVAS_SIZE_CARD_CLASS;
      card.setAttribute("role", "radio");
      card.setAttribute("aria-checked", isSelected ? "true" : "false");
      card.title = `${preset.width}×${preset.height} px`;
      card.dataset.presetId = preset.id;

      const aspect = document.createElement("span");
      aspect.className = CANVAS_SIZE_ASPECT_CLASS;
      aspect.setAttribute("aria-hidden", "true");
      const mark = document.createElement("i");
      const long = Math.max(preset.width, preset.height);
      mark.style.width = `${Math.round((preset.width / long) * 18)}px`;
      mark.style.height = `${Math.round((preset.height / long) * 18)}px`;
      aspect.append(mark);

      const name = document.createElement("span");
      name.className = CANVAS_SIZE_NAME_CLASS;
      name.textContent = preset.label;

      const detail = document.createElement("span");
      detail.className = CANVAS_SIZE_DETAIL_CLASS;
      detail.textContent = preset.detail;

      card.append(aspect, name, detail);
      card.addEventListener("click", () => {
        selected = preset;
        presetPicked = true;
        seededFromPreset = false;
        renderGrid();
      });
      card.addEventListener("dblclick", () => {
        selected = preset;
        confirmDialog("accept");
      });
      panel.append(card);
    }
  }

  let reservedMarked = false;
  let openFileCategory: { id: string; label: string } | null = null;
  for (const category of CANVAS_SIZE_CATEGORIES) {
    // 打开文件是独立动作项，放到导航底部并用分隔线区分，不伪装成 Tab。
    if (category.id === CANVAS_CHOICE_OPEN_FILE) {
      openFileCategory = { id: category.id, label: category.label };
      continue;
    }
    const button = document.createElement("button");
    button.type = "button";
    button.className = CANVAS_SIZE_NAV_BTN_CLASS;
    button.setAttribute("role", "tab");
    button.dataset.categoryId = category.id;
    const ready = categoryReady(category);
    button.setAttribute("aria-selected", category.id === categoryId ? "true" : "false");
    button.disabled = !ready;
    if (!ready) {
      button.title = "稍后加入";
      if (!reservedMarked) {
        button.classList.add("is-reserved-first", ...CANVAS_SIZE_RESERVED_CLASS.split(" "));
        reservedMarked = true;
      }
    }

    const label = document.createElement("span");
    label.textContent = category.label;
    button.append(label);
    if (!ready) {
      const later = document.createElement("span");
      later.className = CANVAS_SIZE_LATER_CLASS;
      later.textContent = "稍后";
      button.append(later);
    }
    button.addEventListener("click", () => {
      if (!ready) return;
      categoryId = category.id;
      const stillHere = category.presets?.some((preset) => preset.id === selected?.id);
      if (category.id === "custom" && presetPicked && selected && !seededFromPreset) {
        memory = { ...memory, baseWidth: selected.width, baseHeight: selected.height, scale: 1 };
        seededFromPreset = true;
      }
      if (!stillHere) selected = category.presets?.[0] ?? null;
      for (const tab of nav.querySelectorAll<HTMLButtonElement>(".canvas-size-nav-btn")) {
        tab.setAttribute("aria-selected", tab.dataset.categoryId === categoryId ? "true" : "false");
      }
      renderPanel();
    });
    nav.append(button);
  }

  if (openFileCategory) {
    const divider = document.createElement("div");
    divider.className = CANVAS_SIZE_NAV_DIVIDER_CLASS;
    divider.setAttribute("aria-hidden", "true");
    const actionBtn = document.createElement("button");
    actionBtn.type = "button";
    actionBtn.className = CANVAS_SIZE_OPEN_FILE_CLASS;
    const icon = document.createElement("span");
    icon.className = CANVAS_SIZE_OPEN_FILE_ICON_CLASS;
    icon.innerHTML = iconHtml("folder");
    const text = document.createElement("span");
    text.textContent = openFileCategory.label;
    actionBtn.append(icon, text);
    const presetId = openFileCategory.id;
    actionBtn.addEventListener("click", () => {
      chosen = { presetId, width: 0, height: 0, animation: false };
      confirmDialog("accept");
    });
    nav.append(divider, actionBtn);
  }

  renderPanel();

  const handle = openDialog({
    title: "新建画布",
    className: DIALOG_CANVAS_SIZE_CONTENT_CLASS,
    body: root,
    buttons: [
      { label: "取消", value: "cancel" },
      { label: "创建", value: "accept", primary: true },
    ],
    onAction: (value) => {
      if (value !== "accept") return true;
      // 动作行已放好哨兵值，不要被默认选中预设覆盖。
      if (chosen?.presetId === CANVAS_CHOICE_OPEN_FILE) return true;
      if (categoryId === "custom") {
        const size = customPixels();
        chosen = { presetId: "custom", width: size.width, height: size.height, animation: false };
        rememberCustom();
        return size.width >= SIZE_MIN && size.height >= SIZE_MIN;
      }
      if (!selected) return false;
      adoptPreset(selected);
      chosen = {
        presetId: selected.id,
        width: selected.width,
        height: selected.height,
        animation: false,
      };
      return true;
    },
    onKeyDown: (event) => {
      if (event.key !== "Enter") return false;
      const target = event.target as HTMLElement | null;
      if (target?.closest(".canvas-size-nav, [data-dialog-value='cancel']")) return false;
      if (target instanceof HTMLInputElement) target.blur();
      event.preventDefault();
      handle.trigger("accept");
      return true;
    },
  });
  confirmDialog = (value) => handle.trigger(value);

  return handle.result.then((value) => (value === "accept" ? chosen : null));
}
