/**
 * New-canvas size picker.
 *
 * Left column is the category list (Krita's new-image dialog). The right side
 * is a grid of size cards (画世界 Pro), not a vertical list. Categories
 * without presets stay in the list as disabled rows so 自定义 / 动画 can be
 * filled in later without moving the others.
 */

import { CANVAS_SIZE_CATEGORIES, type CanvasPreset } from "../gallery/canvas-presets";
import { openDialog } from "./dialog";

export type CanvasSizeChoice = {
  presetId: string;
  width: number;
  height: number;
};

/** Sentinel presetId resolved when the user picks 打开图片 instead of a size. */
export const CANVAS_CHOICE_OPEN_IMAGE = "open-image";

/** Sentinel presetId resolved when the user picks 打开文件 instead of a size. */
export const CANVAS_CHOICE_OPEN_FILE = "open-file";

/**
 * Opens the picker. Resolves with the chosen pixel size, or `null` when
 * dismissed. Enter on a card confirms the current selection. 打开图片 and
 * 打开文件 are action rows, not size grids: each resolves immediately with
 * its sentinel so the caller can open a file picker.
 */
export function pickCanvasSize(): Promise<CanvasSizeChoice | null> {
  const root = document.createElement("div");
  root.className = "canvas-size";

  const nav = document.createElement("div");
  nav.className = "canvas-size-nav";
  nav.setAttribute("role", "tablist");
  nav.setAttribute("aria-label", "画布分类");

  const panel = document.createElement("div");
  panel.className = "canvas-size-grid";
  panel.setAttribute("role", "radiogroup");
  panel.setAttribute("aria-label", "画布尺寸");

  root.append(nav, panel);

  const firstReady = CANVAS_SIZE_CATEGORIES.find((category) => category.presets?.length);
  let categoryId = firstReady?.id ?? "";
  let selected: CanvasPreset | null = firstReady?.presets?.[0] ?? null;
  let chosen: CanvasSizeChoice | null = null;
  /** Wired after `openDialog`; grid builders run before the handle exists. */
  let confirmDialog: (value: string) => void = () => {};

  /** Paints the card grid for the active category and marks the current size. */
  function renderGrid(): void {
    panel.replaceChildren();
    const category = CANVAS_SIZE_CATEGORIES.find((item) => item.id === categoryId);
    const presets = category?.presets ?? [];
    for (const preset of presets) {
      const card = document.createElement("button");
      card.type = "button";
      const isSelected = selected?.id === preset.id;
      card.className = isSelected ? "canvas-size-card is-selected" : "canvas-size-card";
      card.setAttribute("role", "radio");
      card.setAttribute("aria-checked", isSelected ? "true" : "false");
      card.title = `${preset.width}×${preset.height} px`;
      card.dataset.presetId = preset.id;

      const aspect = document.createElement("span");
      aspect.className = "canvas-size-aspect";
      aspect.setAttribute("aria-hidden", "true");
      const mark = document.createElement("i");
      const long = Math.max(preset.width, preset.height);
      mark.style.width = `${Math.round((preset.width / long) * 18)}px`;
      mark.style.height = `${Math.round((preset.height / long) * 18)}px`;
      aspect.append(mark);

      const name = document.createElement("span");
      name.className = "canvas-size-name";
      name.textContent = preset.label;

      const detail = document.createElement("span");
      detail.className = "canvas-size-detail";
      detail.textContent = preset.detail;

      card.append(aspect, name, detail);
      card.addEventListener("click", () => {
        selected = preset;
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
  for (const category of CANVAS_SIZE_CATEGORIES) {
    // 打开图片 / 打开文件是动作行：点击即出文件选择，不切换分类。
    if (category.id === CANVAS_CHOICE_OPEN_IMAGE || category.id === CANVAS_CHOICE_OPEN_FILE) {
      const actionBtn = document.createElement("button");
      actionBtn.type = "button";
      actionBtn.className = "canvas-size-nav-btn";
      actionBtn.setAttribute("role", "tab");
      actionBtn.setAttribute("aria-selected", "false");
      actionBtn.textContent = category.label;
      const presetId = category.id;
      actionBtn.addEventListener("click", () => {
        chosen = { presetId, width: 0, height: 0 };
        confirmDialog("accept");
      });
      nav.append(actionBtn);
      continue;
    }
    const button = document.createElement("button");
    button.type = "button";
    button.className = "canvas-size-nav-btn";
    button.setAttribute("role", "tab");
    button.dataset.categoryId = category.id;
    const ready = Boolean(category.presets?.length);
    button.setAttribute("aria-selected", category.id === categoryId ? "true" : "false");
    button.disabled = !ready;
    if (!ready) {
      button.title = "稍后加入";
      if (!reservedMarked) {
        button.classList.add("is-reserved-first");
        reservedMarked = true;
      }
    }

    const label = document.createElement("span");
    label.textContent = category.label;
    button.append(label);
    if (!ready) {
      const later = document.createElement("span");
      later.className = "canvas-size-later";
      later.textContent = "稍后";
      button.append(later);
    }
    button.addEventListener("click", () => {
      if (!ready) return;
      categoryId = category.id;
      const stillHere = category.presets?.some((preset) => preset.id === selected?.id);
      if (!stillHere) selected = category.presets?.[0] ?? null;
      for (const tab of nav.querySelectorAll<HTMLButtonElement>(".canvas-size-nav-btn")) {
        tab.setAttribute("aria-selected", tab.dataset.categoryId === categoryId ? "true" : "false");
      }
      renderGrid();
    });
    nav.append(button);
  }

  renderGrid();

  const handle = openDialog({
    title: "新建画布",
    className: "ui-dialog-canvas-size",
    body: root,
    buttons: [
      { label: "取消", value: "cancel" },
      { label: "创建", value: "accept", primary: true },
    ],
    onAction: (value) => {
      if (value !== "accept") return true;
      // 动作行已放好哨兵值，不要被默认选中预设覆盖。
      if (
        chosen?.presetId === CANVAS_CHOICE_OPEN_IMAGE ||
        chosen?.presetId === CANVAS_CHOICE_OPEN_FILE
      ) {
        return true;
      }
      if (!selected) return false;
      chosen = { presetId: selected.id, width: selected.width, height: selected.height };
      return true;
    },
    onKeyDown: (event) => {
      if (event.key !== "Enter") return false;
      const target = event.target as HTMLElement | null;
      if (target?.closest(".canvas-size-nav, [data-dialog-value='cancel']")) return false;
      event.preventDefault();
      handle.trigger("accept");
      return true;
    },
  });
  confirmDialog = (value) => handle.trigger(value);

  return handle.result.then((value) => (value === "accept" ? chosen : null));
}
