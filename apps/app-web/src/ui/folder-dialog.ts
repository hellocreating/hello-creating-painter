// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Folder chooser for "move to folder" flows.
 *
 * Lists the live folders as a radio group so the user picks instead of typing
 * an exact name, and can hand control back to the caller ("create" result) to
 * make a new folder first — the flow then repeats the move automatically.
 */

import { openDialog, type DialogButton } from "./dialog";
import { FOLDER_LIST_CLASS, FOLDER_OPTION_CLASS } from "./gallery-dialog-tw";

export type FolderDialogOption = {
  id: string;
  name: string;
};

export type FolderDialogOptions = {
  title: string;
  message?: string;
  folders: FolderDialogOption[];
  /** Checked on open; falls back to the first folder. */
  selectedId?: string;
  /** Verb on the accept button, e.g. "移动". */
  confirmLabel: string;
  /** Optional extra action, e.g. "新建文件夹…". */
  createLabel?: string;
};

export type FolderDialogResult =
  | { kind: "pick"; folderId: string }
  | { kind: "create" }
  | null;

/**
 * Opens the picker. Resolves with the chosen folder id, a "create" request, or
 * `null` when dismissed. Enter on a row confirms, matching the text dialog.
 */
export function pickFolder(options: FolderDialogOptions): Promise<FolderDialogResult> {
  const list = document.createElement("div");
  list.className = FOLDER_LIST_CLASS;
  list.setAttribute("role", "radiogroup");
  list.setAttribute("aria-label", "目标文件夹");

  const group = `ui-folder-group-${Date.now()}`;
  // A stale `selectedId` (e.g. the trash id) must still leave one row checked,
  // otherwise Enter / 确认 would silently do nothing.
  const hasSelected = Boolean(
    options.selectedId && options.folders.some((folder) => folder.id === options.selectedId),
  );
  options.folders.forEach((folder, index) => {
    const row = document.createElement("label");
    row.className = FOLDER_OPTION_CLASS;

    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = group;
    radio.value = folder.id;
    radio.checked = hasSelected ? folder.id === options.selectedId : index === 0;

    const name = document.createElement("span");
    name.textContent = folder.name;

    row.append(radio, name);
    list.append(row);
  });

  const buttons: DialogButton[] = [];
  if (options.createLabel) buttons.push({ label: options.createLabel, value: "create" });
  buttons.push({ label: "取消", value: "cancel" });
  buttons.push({ label: options.confirmLabel, value: "accept", primary: true });

  let pickedId = "";
  const handle = openDialog({
    title: options.title,
    message: options.message,
    body: list,
    buttons,
    onAction: (value) => {
      if (value !== "accept") return true;
      const checked = list.querySelector<HTMLInputElement>("input:checked");
      if (!checked) return false;
      pickedId = checked.value;
      return true;
    },
  });

  // Focus the pre-checked row, not the first one: arrow keys start from there.
  list.querySelector<HTMLInputElement>("input:checked")?.focus();

  // Radios have no form here, so Enter would otherwise do nothing.
  list.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    handle.trigger("accept");
  });

  return handle.result.then((value) => {
    if (value === "accept" && pickedId) return { kind: "pick", folderId: pickedId };
    if (value === "create") return { kind: "create" };
    return null;
  });
}
