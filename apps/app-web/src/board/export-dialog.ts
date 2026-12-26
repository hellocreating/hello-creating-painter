// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Format picker for downloading the open painting.
 */

import { openDialog } from "../ui/dialog";

export type StillExportFormat = "png" | "jpg" | "hcpcan" | "psd";
export type ExportFormat = StillExportFormat | "gif" | "mp4" | "png-zip";

export type ExportChoice = {
  format: ExportFormat;
  /** Animation still export: only the frame currently selected. */
  currentFrameOnly: boolean;
  frame: number;
  /** MP4 export: mux the attached reference audio track when available. */
  includeAudio: boolean;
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
 * Animation PNG and JPG can stay on the selected frame, or export every frame as a zip.
 * Resolves with the choice, or null when the dialog is cancelled.
 */
export function openExportFormatDialog(animation?: { frame: number; hasAudio?: boolean }): Promise<ExportChoice | null> {
  let format: ExportFormat = "png";
  let currentFrameOnly = Boolean(animation);
  let includeAudio = Boolean(animation?.hasAudio);
  const body = document.createElement("div");
  body.className = "ui-dialog-field";

  const row = document.createElement("div");
  row.className = "timelapse-radio-row";
  row.setAttribute("role", "radiogroup");
  row.setAttribute("aria-label", "导出格式");

  const hint = document.createElement("p");
  hint.className = "timelapse-preview";
  hint.textContent = FORMATS[0]!.hint;

  const frameRow = document.createElement("label");
  frameRow.className = "timelapse-radio";
  const frameInput = document.createElement("input");
  frameInput.type = "checkbox";
  frameInput.checked = true;
  const frameText = document.createElement("span");
  frameText.textContent = "仅导出当前选中的帧";
  frameRow.append(frameInput, frameText);
  frameRow.hidden = !animation;

  const frameHint = document.createElement("p");
  frameHint.className = "timelapse-preview";
  frameHint.hidden = true;

  const audioRow = document.createElement("label");
  audioRow.className = "timelapse-radio";
  const audioInput = document.createElement("input");
  audioInput.type = "checkbox";
  audioInput.checked = Boolean(animation?.hasAudio);
  audioInput.disabled = !animation?.hasAudio;
  const audioText = document.createElement("span");
  audioText.textContent = animation?.hasAudio ? "包含参考音频" : "包含参考音频（未导入音频）";
  audioRow.append(audioInput, audioText);
  audioRow.hidden = true;

  /** Shows format-specific animation options (still current-frame vs MP4 audio mux). */
  function syncFrameOption(): void {
    const still = format === "png" || format === "jpg";
    frameRow.hidden = !animation || !still;
    currentFrameOnly = Boolean(animation) && still && frameInput.checked;
    const zipAll = Boolean(animation) && still && !frameInput.checked;
    frameHint.hidden = !zipAll;
    frameHint.textContent = zipAll ? "将下载包含全部帧的 zip，不含洋葱皮。" : "";
    audioRow.hidden = !animation || format !== "mp4";
    includeAudio = Boolean(animation?.hasAudio) && format === "mp4" && audioInput.checked;
  }

  for (const info of FORMATS) {
    if (info.animationOnly && !animation) continue;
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
  audioInput.addEventListener("change", () => {
    syncFrameOption();
  });
  body.append(row, hint, frameRow, frameHint, audioRow);
  syncFrameOption();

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
  return dialog.result.then((value) =>
    value === "export"
      ? { format, currentFrameOnly, frame: animation?.frame ?? 1, includeAudio }
      : null,
  );
}
