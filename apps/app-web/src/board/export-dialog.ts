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
  /** MP4 export: mux the attached reference audio track when available. */
  includeAudio: boolean;
  /** Inclusive 0-based export frame range for animation formats. */
  startFrame: number;
  endFrame: number;
  /** PNG sequence ZIP: omit paper & bottom static background layer for alpha export. */
  transparentBackground: boolean;
  /** PNG sequence ZIP: include `markers.json` alongside numbered frames. */
  includeMarkersJson: boolean;
};

export type ExportAnimationMeta = {
  frame: number;
  frameCount?: number;
  hasAudio?: boolean;
  hasMarkers?: boolean;
  tags?: Array<{ id: string; name: string; startFrame: number; endFrame: number }>;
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
  animation?: ExportAnimationMeta,
  extraFormats: { id: ExportFormat; label: string; hint: string }[] = [],
): Promise<ExportChoice | null> {
  const totalFrames = Math.max(1, animation?.frameCount ?? 1);
  let format: ExportFormat = "png";
  const formats = [...FORMATS, ...extraFormats];
  let currentFrameOnly = Boolean(animation);
  let includeAudio = Boolean(animation?.hasAudio);
  let startFrame = 0;
  let endFrame = totalFrames - 1;
  let transparentBackground = false;
  let includeMarkersJson = Boolean(animation?.hasMarkers);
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

  const rangeWrap = document.createElement("div");
  rangeWrap.className = "ui-dialog-field";
  rangeWrap.hidden = true;
  const rangeLabel = document.createElement("label");
  rangeLabel.className = "timelapse-radio";
  const rangeText = document.createElement("span");
  rangeText.textContent = "导出范围";
  const rangeSelect = document.createElement("select");
  rangeSelect.className = "gesture-select";
  const optAll = document.createElement("option");
  optAll.value = "all";
  optAll.textContent = `整段 (1–${totalFrames})`;
  rangeSelect.append(optAll);
  for (const tag of animation?.tags ?? []) {
    const opt = document.createElement("option");
    opt.value = `tag:${tag.id}`;
    opt.textContent = `段落：${tag.name} (${tag.startFrame + 1}–${tag.endFrame + 1})`;
    rangeSelect.append(opt);
  }
  const optCustom = document.createElement("option");
  optCustom.value = "custom";
  optCustom.textContent = "自定义起止帧";
  rangeSelect.append(optCustom);
  rangeLabel.append(rangeText, rangeSelect);

  const customRow = document.createElement("div");
  customRow.className = "timelapse-radio-row";
  customRow.hidden = true;
  const startInput = document.createElement("input");
  startInput.type = "number";
  startInput.min = "1";
  startInput.max = String(totalFrames);
  startInput.value = "1";
  startInput.className = "anim-settings-val anim-settings-num";
  startInput.ariaLabel = "起始帧";
  const endInput = document.createElement("input");
  endInput.type = "number";
  endInput.min = "1";
  endInput.max = String(totalFrames);
  endInput.value = String(totalFrames);
  endInput.className = "anim-settings-val anim-settings-num";
  endInput.ariaLabel = "结束帧";
  const dash = document.createElement("span");
  dash.textContent = "–";
  customRow.append(startInput, dash, endInput);
  rangeWrap.append(rangeLabel, customRow);

  const transparentRow = document.createElement("label");
  transparentRow.className = "timelapse-radio";
  const transparentInput = document.createElement("input");
  transparentInput.type = "checkbox";
  transparentInput.checked = false;
  const transparentText = document.createElement("span");
  transparentText.textContent = "透明背景（自动隐藏底色与背景静态层）";
  transparentRow.append(transparentInput, transparentText);
  transparentRow.hidden = true;

  const markersRow = document.createElement("label");
  markersRow.className = "timelapse-radio";
  const markersInput = document.createElement("input");
  markersInput.type = "checkbox";
  markersInput.checked = Boolean(animation?.hasMarkers);
  const markersText = document.createElement("span");
  markersText.textContent = "附带 markers.json（帧号、毫秒与歌词标记）";
  markersRow.append(markersInput, markersText);
  markersRow.hidden = true;

  /** Syncs selected export frame span from the range dropdown and custom inputs. */
  function syncRangeValues(): void {
    const mode = rangeSelect.value;
    customRow.hidden = mode !== "custom";
    if (mode === "all") {
      startFrame = 0;
      endFrame = totalFrames - 1;
    } else if (mode.startsWith("tag:")) {
      const id = mode.slice(4);
      const tag = (animation?.tags ?? []).find((t) => t.id === id);
      if (tag) {
        startFrame = tag.startFrame;
        endFrame = tag.endFrame;
      }
    } else {
      const s = Math.max(1, Math.min(totalFrames, Number(startInput.value) || 1));
      const e = Math.max(s, Math.min(totalFrames, Number(endInput.value) || totalFrames));
      startFrame = s - 1;
      endFrame = e - 1;
    }
  }

  /** Shows format-specific animation options (still current-frame, Tag range, MP4 audio, transparent PNG ZIP). */
  function syncFrameOption(): void {
    const still = format === "png" || format === "jpg";
    const isAnimFmt = format === "gif" || format === "mp4" || format === "png-zip";
    frameRow.hidden = !animation || !still;
    currentFrameOnly = Boolean(animation) && still && frameInput.checked;
    const zipAll = Boolean(animation) && still && !frameInput.checked;
    frameHint.hidden = !zipAll;
    frameHint.textContent = zipAll ? "将下载包含全部帧的 zip，不含洋葱皮。" : "";
    rangeWrap.hidden = !animation || !isAnimFmt;
    audioRow.hidden = !animation || format !== "mp4";
    includeAudio = Boolean(animation?.hasAudio) && format === "mp4" && audioInput.checked;
    transparentRow.hidden = !animation || format !== "png-zip";
    transparentBackground = Boolean(animation) && format === "png-zip" && transparentInput.checked;
    markersRow.hidden = !animation || format !== "png-zip" || !animation.hasMarkers;
    includeMarkersJson = Boolean(animation?.hasMarkers) && format === "png-zip" && markersInput.checked;
    syncRangeValues();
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
  audioInput.addEventListener("change", () => {
    syncFrameOption();
  });
  rangeSelect.addEventListener("change", () => {
    syncRangeValues();
  });
  startInput.addEventListener("change", () => {
    syncRangeValues();
  });
  endInput.addEventListener("change", () => {
    syncRangeValues();
  });
  transparentInput.addEventListener("change", () => {
    syncFrameOption();
  });
  markersInput.addEventListener("change", () => {
    syncFrameOption();
  });
  body.append(row, hint, frameRow, frameHint, rangeWrap, audioRow, transparentRow, markersRow);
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
      ? {
          format,
          currentFrameOnly,
          frame: animation?.frame ?? 1,
          includeAudio,
          startFrame,
          endFrame,
          transparentBackground,
          includeMarkersJson,
        }
      : null,
  );
}
