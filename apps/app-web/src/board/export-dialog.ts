// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Format picker for downloading the open painting.
 */

import { openDialog } from "../ui/dialog";
import { mountUiSwitch } from "../ui/ui-switch";
import { DIALOG_FIELD_CLASS } from "../ui/ui-chrome-tw";
import {
  TIMELAPSE_DIALOG_CLASS,
  TIMELAPSE_PREVIEW_CLASS,
  TIMELAPSE_RADIO_CLASS,
  TIMELAPSE_RADIO_ROW_CLASS,
} from "../ui/gallery-dialog-tw";

export type StillExportFormat = "png" | "jpg" | "hcpcan" | "psd";
export type ExportFormat = StillExportFormat | "gif" | "mp4" | "png-zip" | `plugin:${string}`;

export type ExportChoice = {
  format: ExportFormat;
  /** Animation still export: only the frame currently selected. */
  currentFrameOnly: boolean;
  frame: number;
};

const FORMATS: { id: ExportFormat; label: string; hint: string; animationOnly?: boolean }[] = [
  { id: "png", label: "PNG", hint: "合成图，保留透明" },
  { id: "jpg", label: "JPG", hint: "合成图，文件更小" },
  { id: "hcpcan", label: "HCPCAN", hint: "工程文件，含图层" },
  { id: "psd", label: "PSD", hint: "Photoshop 可读的分层文件" },
  { id: "gif", label: "GIF", hint: "循环动图，保留透明", animationOnly: true },
  { id: "mp4", label: "MP4", hint: "视频文件，兼容性好", animationOnly: true },
  { id: "png-zip", label: "序列帧 ZIP", hint: "逐帧 PNG 打包下载", animationOnly: true },
];

/**
 * Asks which file format to download.
 * Animation documents can limit PNG and JPG to the selected frame.
 * Resolves with the choice, or null when the dialog is cancelled.
 */
export function openExportFormatDialog(
  animation?: { frame: number },
  extraFormats: { id: ExportFormat; label: string; hint: string }[] = [],
): Promise<ExportChoice | null> {
  let format: ExportFormat = "png";
  const formats = [...FORMATS, ...extraFormats];
  let currentFrameOnly = Boolean(animation);
  const body = document.createElement("div");
  body.className = DIALOG_FIELD_CLASS;

  const row = document.createElement("div");
  row.className = TIMELAPSE_RADIO_ROW_CLASS;
  row.setAttribute("role", "radiogroup");
  row.setAttribute("aria-label", "导出格式");

  const hint = document.createElement("p");
  hint.className = TIMELAPSE_PREVIEW_CLASS;
  hint.textContent = formats[0]!.hint;

  const frameRow = document.createElement("label");
  frameRow.className = TIMELAPSE_RADIO_CLASS;
  const frameInput = document.createElement("input");
  frameInput.type = "checkbox";
  frameInput.checked = true;
  frameInput.setAttribute("aria-label", "仅导出当前选中的帧");
  const frameText = document.createElement("span");
  frameText.textContent = "仅导出当前选中的帧";
  frameRow.append(frameInput, frameText);
  mountUiSwitch(frameInput);
  frameRow.hidden = !animation;

  /** Shows the current-frame option only for still image formats on an animation. */
  function syncFrameOption(): void {
    const still = format === "png" || format === "jpg";
    frameRow.hidden = !animation || !still;
    currentFrameOnly = Boolean(animation) && still && frameInput.checked;
  }

  for (const info of formats) {
    if ("animationOnly" in info && info.animationOnly && !animation) continue;
    const label = document.createElement("label");
    label.className = TIMELAPSE_RADIO_CLASS;
    const input = document.createElement("input");
    input.type = "radio";
    input.name = "export-format";
    input.value = info.id;
    input.checked = info.id === format;
    input.addEventListener("change", () => {
      if (!input.checked) return;
      format = info.id;
      hint.textContent = info.hint;
      syncFrameOption();
    });
    const text = document.createElement("span");
    text.textContent = info.label;
    label.append(input, text);
    row.append(label);
  }
  frameInput.addEventListener("change", () => {
    syncFrameOption();
  });
  body.append(row, hint, frameRow);
  syncFrameOption();

  const dialog = openDialog({
    title: "导出",
    message: "选择要下载的文件格式。",
    body,
    className: TIMELAPSE_DIALOG_CLASS,
    buttons: [
      { label: "取消", value: "cancel" },
      { label: "导出", value: "export", primary: true },
    ],
  });
  return dialog.result.then((value) =>
    value === "export"
      ? { format, currentFrameOnly, frame: animation?.frame ?? 1 }
      : null,
  );
}
