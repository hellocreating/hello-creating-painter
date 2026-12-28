// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Folder cover picker (Sketchbook-style album art).
 *
 * Shows candidate documents as a thumbnail grid; the chosen document becomes
 * the folder chip's cover. With `ALLOW_CROSS_FOLDER_COVER` the host may pass
 * items from every live folder (optional `folderName` caption). Thumbnail
 * object URLs are created by the caller and revoked there.
 */

import { openDialog } from "./dialog";
import {
  COVER_CAPTION_CLASS,
  COVER_CELL_CLASS,
  COVER_FOLDER_CLASS,
  COVER_FRAME_CLASS,
  COVER_GRID_CLASS,
  COVER_PLACEHOLDER_CLASS,
  COVER_RADIO_CLASS,
} from "./gallery-dialog-tw";

export type CoverItem = {
  id: string;
  title: string;
  /** Object URL for the thumbnail, or null when the package has no preview. */
  url: string | null;
  /** Owning folder name when picking across the library. */
  folderName?: string;
};

export type CoverDialogOptions = {
  title: string;
  message?: string;
  items: CoverItem[];
  /** Pre-selected document; enables the "移除封面" action. */
  selectedId?: string;
  /** Verb on the accept button, e.g. "设为封面". */
  confirmLabel: string;
};

export type CoverDialogResult = { kind: "pick"; id: string } | { kind: "clear" } | null;

/**
 * Opens the grid and resolves with the picked document, a "clear" request, or
 * `null` when dismissed. Arrow keys move between thumbnails, Enter confirms.
 */
export function pickCover(options: CoverDialogOptions): Promise<CoverDialogResult> {
  const grid = document.createElement("div");
  grid.className = COVER_GRID_CLASS;
  grid.setAttribute("role", "listbox");
  grid.setAttribute("aria-label", "封面作品");

  const radios = new Map<string, HTMLInputElement>();
  const cells = new Map<string, HTMLElement>();
  const group = `ui-cover-group-${Date.now()}`;

  for (const item of options.items) {
    const cell = document.createElement("label");
    cell.className = COVER_CELL_CLASS;

    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = group;
    radio.value = item.id;
    radio.className = COVER_RADIO_CLASS;
    radio.checked = item.id === options.selectedId;
    radio.setAttribute("role", "option");
    radio.setAttribute("aria-selected", String(radio.checked));

    const frame = document.createElement("span");
    frame.className = COVER_FRAME_CLASS;
    if (item.url) {
      const img = document.createElement("img");
      img.src = item.url;
      img.alt = "";
      frame.append(img);
    } else {
      const placeholder = document.createElement("span");
      placeholder.className = COVER_PLACEHOLDER_CLASS;
      placeholder.textContent = "无预览";
      frame.append(placeholder);
    }

    const caption = document.createElement("span");
    caption.className = COVER_CAPTION_CLASS;
    caption.textContent = item.title;

    cell.append(radio, frame, caption);
    if (item.folderName) {
      const folder = document.createElement("span");
      folder.className = COVER_FOLDER_CLASS;
      folder.textContent = item.folderName;
      cell.append(folder);
    }
    cell.classList.toggle("is-selected", radio.checked);
    grid.append(cell);

    radios.set(item.id, radio);
    cells.set(item.id, cell);
  }

  /** Keeps the visual selection in sync with the radio group. */
  function syncSelection(): void {
    for (const [id, cell] of cells) {
      const checked = radios.get(id)?.checked ?? false;
      cell.classList.toggle("is-selected", checked);
      radios.get(id)?.setAttribute("aria-selected", String(checked));
    }
  }

  grid.addEventListener("change", syncSelection);

  const buttons = [
    { label: "取消", value: "cancel" },
    ...(options.selectedId ? [{ label: "移除封面", value: "clear" }] : []),
    { label: options.confirmLabel, value: "accept", primary: true },
  ];

  let pickedId = "";
  const handle = openDialog({
    title: options.title,
    message: options.message,
    body: grid,
    buttons,
    onAction: (value) => {
      if (value !== "accept") return true;
      const checked = grid.querySelector<HTMLInputElement>("input:checked");
      if (!checked) return false;
      pickedId = checked.value;
      return true;
    },
  });

  grid.querySelector<HTMLInputElement>("input:checked")?.focus();

  // Radios live outside a form, so Enter needs an explicit accept.
  grid.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    handle.trigger("accept");
  });

  return handle.result.then((value) => {
    if (value === "accept" && pickedId) return { kind: "pick", id: pickedId };
    if (value === "clear") return { kind: "clear" };
    return null;
  });
}
