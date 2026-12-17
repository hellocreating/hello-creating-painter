// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Format picker for downloading the open painting.
 */

import { openDialog } from "../ui/dialog";

export type ExportFormat = "png" | "jpg" | "hcpcan" | "psd";

const FORMATS: { id: ExportFormat; label: string; hint: string }[] = [
  { id: "png", label: "PNG", hint: "合成图，保留透明" },
  { id: "jpg", label: "JPG", hint: "合成图，文件更小" },
  { id: "hcpcan", label: "HCPCAN", hint: "工程文件，含图层" },
  { id: "psd", label: "PSD", hint: "Photoshop 可读的分层文件" },
];

/**
 * Asks which file format to download.
 * Resolves with the chosen format, or null when the dialog is cancelled.
 */
export function openExportFormatDialog(): Promise<ExportFormat | null> {
  let format: ExportFormat = "png";
  const body = document.createElement("div");
  body.className = "ui-dialog-field";

  const row = document.createElement("div");
  row.className = "timelapse-radio-row";
  row.setAttribute("role", "radiogroup");
  row.setAttribute("aria-label", "导出格式");

  const hint = document.createElement("p");
  hint.className = "timelapse-preview";
  hint.textContent = FORMATS[0]!.hint;

  for (const info of FORMATS) {
    const label = document.createElement("label");
    label.className = "timelapse-radio";
    const input = document.createElement("input");
    input.type = "radio";
    input.name = "export-format";
    input.value = info.id;
    input.checked = info.id === format;
    input.addEventListener("change", () => {
      if (!input.checked) return;
      format = info.id;
      hint.textContent = info.hint;
    });
    const text = document.createElement("span");
    text.textContent = info.label;
    label.append(input, text);
    row.append(label);
  }
  body.append(row, hint);

  const dialog = openDialog({
    title: "导出",
    message: "选择要下载的文件格式。",
    body,
    className: "ui-dialog-timelapse",
    buttons: [
      { label: "取消", value: "cancel" },
      { label: "导出", value: "export", primary: true },
    ],
  });
  return dialog.result.then((value) => (value === "export" ? format : null));
}
