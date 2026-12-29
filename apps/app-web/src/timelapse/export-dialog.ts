// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Timelapse export settings dialog: format, frame count, rate ↔ duration.
 */

import { openDialog } from "../ui/dialog";
import {
  DIALOG_ERROR_CLASS,
  DIALOG_FIELD_CLASS,
  DIALOG_FIELD_LABEL_CLASS,
  DIALOG_INPUT_CLASS,
} from "../ui/ui-chrome-tw";
import {
  TIMELAPSE_DIALOG_CLASS,
  TIMELAPSE_PREVIEW_CLASS,
  TIMELAPSE_RADIO_CLASS,
  TIMELAPSE_RADIO_ROW_CLASS,
} from "../ui/gallery-dialog-tw";
import { TIMELAPSE_FORMATS, type TimelapseFormat } from "./formats";
import {
  formatDurationPreview,
  formatRatePreview,
  resolveTiming,
  type TimingMode,
} from "./timing";

export type TimelapseExportSettings = {
  format: TimelapseFormat;
  frameCount: number;
  mode: TimingMode;
  rate: number;
  duration: number;
};

export type TimelapseExportDialogOptions = {
  /** Max frames = replayable stroke count from history. */
  strokeCount: number;
};

/**
 * Opens the export dialog. Resolves with settings on 生成, or null when cancelled.
 * Returns null immediately when strokeCount is 0 (caller should toast first).
 */
export function openTimelapseExportDialog(
  options: TimelapseExportDialogOptions,
): Promise<TimelapseExportSettings | null> {
  const strokeCount = Math.max(0, Math.floor(options.strokeCount));
  if (strokeCount <= 0) return Promise.resolve(null);

  /** Default strokes/sec when the user exports with 每秒笔画数. */
  const DEFAULT_RATE = 60;
  /** Default final length when the user exports with 最终时长. */
  const DEFAULT_DURATION_SEC = 30;

  let format: TimelapseFormat = "webm";
  let frameCount = strokeCount;
  let mode: TimingMode = "rate";
  let rate = DEFAULT_RATE;
  let duration = DEFAULT_DURATION_SEC;

  const body = document.createElement("div");
  body.className = `${DIALOG_FIELD_CLASS} timelapse-export-body`;

  // —— format ——
  const formatField = document.createElement("div");
  formatField.className = DIALOG_FIELD_CLASS;
  const formatLabel = document.createElement("span");
  formatLabel.className = DIALOG_FIELD_LABEL_CLASS;
  formatLabel.textContent = "格式";
  const formatRow = document.createElement("div");
  formatRow.className = TIMELAPSE_RADIO_ROW_CLASS;
  formatRow.setAttribute("role", "radiogroup");
  formatRow.setAttribute("aria-label", "导出格式");
  for (const info of TIMELAPSE_FORMATS) {
    const label = document.createElement("label");
    label.className = TIMELAPSE_RADIO_CLASS;
    const input = document.createElement("input");
    input.type = "radio";
    input.name = "timelapse-format";
    input.value = info.id;
    input.checked = info.id === format;
    input.addEventListener("change", () => {
      if (input.checked) format = info.id;
    });
    const text = document.createElement("span");
    text.textContent = info.label;
    label.append(input, text);
    formatRow.append(label);
  }
  formatField.append(formatLabel, formatRow);

  // —— frame count ——
  const framesField = document.createElement("div");
  framesField.className = DIALOG_FIELD_CLASS;
  const framesLabel = document.createElement("label");
  framesLabel.className = DIALOG_FIELD_LABEL_CLASS;
  framesLabel.htmlFor = "timelapse-frames";
  framesLabel.textContent = `帧数（最多 ${strokeCount}）`;
  const framesInput = document.createElement("input");
  framesInput.type = "number";
  framesInput.id = "timelapse-frames";
  framesInput.className = DIALOG_INPUT_CLASS;
  framesInput.min = "1";
  framesInput.max = String(strokeCount);
  framesInput.step = "1";
  framesInput.value = String(frameCount);
  framesField.append(framesLabel, framesInput);

  // —— timing mode ——
  const modeField = document.createElement("div");
  modeField.className = DIALOG_FIELD_CLASS;
  const modeLabel = document.createElement("span");
  modeLabel.className = DIALOG_FIELD_LABEL_CLASS;
  modeLabel.textContent = "时长";
  const modeRow = document.createElement("div");
  modeRow.className = TIMELAPSE_RADIO_ROW_CLASS;
  modeRow.setAttribute("role", "radiogroup");
  modeRow.setAttribute("aria-label", "定时模式");

  const rateRadio = makeModeRadio("rate", "每秒笔画数", true);
  const durationRadio = makeModeRadio("duration", "最终时长", false);
  modeRow.append(rateRadio.label, durationRadio.label);
  modeField.append(modeLabel, modeRow);

  // —— rate / duration inputs ——
  const rateField = document.createElement("div");
  rateField.className = DIALOG_FIELD_CLASS;
  const rateLabel = document.createElement("label");
  rateLabel.className = DIALOG_FIELD_LABEL_CLASS;
  rateLabel.htmlFor = "timelapse-rate";
  rateLabel.textContent = "每秒笔画数";
  const rateInput = document.createElement("input");
  rateInput.type = "number";
  rateInput.id = "timelapse-rate";
  rateInput.className = DIALOG_INPUT_CLASS;
  rateInput.min = "0.01";
  rateInput.step = "0.1";
  rateInput.value = String(rate);
  const ratePreview = document.createElement("p");
  ratePreview.className = TIMELAPSE_PREVIEW_CLASS;
  rateField.append(rateLabel, rateInput, ratePreview);

  const durationField = document.createElement("div");
  durationField.className = DIALOG_FIELD_CLASS;
  const durationLabel = document.createElement("label");
  durationLabel.className = DIALOG_FIELD_LABEL_CLASS;
  durationLabel.htmlFor = "timelapse-duration";
  durationLabel.textContent = "最终时长（秒）";
  const durationInput = document.createElement("input");
  durationInput.type = "number";
  durationInput.id = "timelapse-duration";
  durationInput.className = DIALOG_INPUT_CLASS;
  durationInput.min = "0.01";
  durationInput.step = "0.1";
  durationInput.value = duration.toFixed(1);
  const durationPreview = document.createElement("p");
  durationPreview.className = TIMELAPSE_PREVIEW_CLASS;
  durationField.append(durationLabel, durationInput, durationPreview);

  const error = document.createElement("p");
  error.className = DIALOG_ERROR_CLASS;
  error.setAttribute("role", "alert");
  error.hidden = true;

  body.append(formatField, framesField, modeField, rateField, durationField, error);

  /** Reads numeric fields and refreshes which side is editable vs preview. */
  function syncUi(): void {
    const rawFrames = Number(framesInput.value);
    frameCount = Number.isFinite(rawFrames)
      ? Math.min(strokeCount, Math.max(1, Math.floor(rawFrames)))
      : strokeCount;
    if (String(frameCount) !== framesInput.value) framesInput.value = String(frameCount);

    if (mode === "rate") {
      const rawRate = Number(rateInput.value);
      rate = Number.isFinite(rawRate) && rawRate > 0 ? rawRate : DEFAULT_RATE;
      const resolved = resolveTiming({ mode: "rate", frameCount, rate, duration });
      rate = resolved.rate;
      duration = resolved.duration;
      rateInput.readOnly = false;
      rateInput.disabled = false;
      durationInput.readOnly = true;
      durationInput.disabled = true;
      rateInput.value = String(rate);
      durationInput.value = duration.toFixed(2);
      ratePreview.textContent = "";
      durationPreview.textContent = `导出时长 ${formatDurationPreview(duration)}`;
    } else {
      const rawDuration = Number(durationInput.value);
      duration =
        Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : DEFAULT_DURATION_SEC;
      const resolved = resolveTiming({ mode: "duration", frameCount, rate, duration });
      rate = resolved.rate;
      duration = resolved.duration;
      rateInput.readOnly = true;
      rateInput.disabled = true;
      durationInput.readOnly = false;
      durationInput.disabled = false;
      durationInput.value = String(duration);
      rateInput.value = rate.toFixed(2);
      durationPreview.textContent = "";
      ratePreview.textContent = `每秒笔画数 ${formatRatePreview(rate)}`;
    }
  }

  /**
   * Switches timing mode. Entering 最终时长 seeds 30s; entering 每秒笔画数
   * seeds 60 strokes/s.
   */
  function setMode(next: TimingMode): void {
    if (next === mode) return;
    syncUi();
    mode = next;
    if (next === "duration") {
      duration = DEFAULT_DURATION_SEC;
      rate = resolveTiming({ mode: "duration", frameCount, rate, duration }).rate;
    } else {
      rate = DEFAULT_RATE;
      duration = resolveTiming({ mode: "rate", frameCount, rate, duration }).duration;
    }
    rateRadio.input.checked = mode === "rate";
    durationRadio.input.checked = mode === "duration";
    rateInput.value = String(rate);
    durationInput.value = String(duration);
    syncUi();
  }

  rateRadio.input.addEventListener("change", () => {
    if (rateRadio.input.checked) setMode("rate");
  });
  durationRadio.input.addEventListener("change", () => {
    if (durationRadio.input.checked) setMode("duration");
  });
  framesInput.addEventListener("input", syncUi);
  rateInput.addEventListener("input", syncUi);
  durationInput.addEventListener("input", syncUi);

  syncUi();

  const handle = openDialog({
    title: "延时摄影",
    message: "从绘画历史生成视频。无可回放笔画时无法导出。",
    body,
    className: TIMELAPSE_DIALOG_CLASS,
    buttons: [
      { label: "取消", value: "cancel" },
      { label: "生成", value: "generate", primary: true },
    ],
    onAction: (value) => {
      if (value !== "generate") return true;
      syncUi();
      if (frameCount < 1 || frameCount > strokeCount) {
        error.textContent = `帧数须在 1～${strokeCount} 之间`;
        error.hidden = false;
        framesInput.focus();
        return false;
      }
      if (mode === "rate" && !(rate > 0)) {
        error.textContent = "请输入有效的每秒笔画数";
        error.hidden = false;
        rateInput.focus();
        return false;
      }
      if (mode === "duration" && !(duration > 0)) {
        error.textContent = "请输入有效的最终时长";
        error.hidden = false;
        durationInput.focus();
        return false;
      }
      error.hidden = true;
      return true;
    },
  });

  return handle.result.then((value) => {
    if (value !== "generate") return null;
    syncUi();
    return { format, frameCount, mode, rate, duration };
  });
}

/** Builds one labeled radio for the timing-mode group. */
function makeModeRadio(
  value: TimingMode,
  caption: string,
  checked: boolean,
): { label: HTMLLabelElement; input: HTMLInputElement } {
  const label = document.createElement("label");
  label.className = TIMELAPSE_RADIO_CLASS;
  const input = document.createElement("input");
  input.type = "radio";
  input.name = "timelapse-timing-mode";
  input.value = value;
  input.checked = checked;
  const text = document.createElement("span");
  text.textContent = caption;
  label.append(input, text);
  return { label, input };
}
