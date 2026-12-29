// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Blocking progress modal for long main-thread work (save, leave board, encode).
 * Escape and backdrop clicks are ignored so the caller owns completion.
 */

import { attachDialogShell, type DialogShell } from "./dialog-shell";
import {
  DIALOG_BACKDROP_CLASS,
  DIALOG_CLASS,
  DIALOG_MESSAGE_CLASS,
  DIALOG_TITLE_CLASS,
  PROGRESS_DIALOG_CLASS,
  PROGRESS_FILL_CLASS,
  PROGRESS_PERCENT_CLASS,
  PROGRESS_TRACK_CLASS,
} from "./ui-chrome-tw";

export type ProgressDialogHandle = {
  /** Updates the label and fills the bar (`ratio` is 0..1 overall). */
  setProgress: (message: string, ratio: number) => void;
  /** Tears down the modal and restores focus. */
  close: () => void;
};

export type ProgressDialogOptions = {
  /** Dialog title, e.g. "保存作品" or "返回图库". */
  title: string;
  /** Initial status line under the title. */
  message?: string;
};

/**
 * Opens a non-dismissible progress dialog. Caller must `close()` when finished.
 */
export function openProgressDialog(options: ProgressDialogOptions): ProgressDialogHandle {
  const backdrop = document.createElement("div");
  backdrop.className = DIALOG_BACKDROP_CLASS;

  const dialog = document.createElement("div");
  dialog.className = `${DIALOG_CLASS} ${PROGRESS_DIALOG_CLASS}`;
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  dialog.setAttribute("aria-busy", "true");

  const titleId = `ui-progress-title-${Date.now()}`;
  dialog.setAttribute("aria-labelledby", titleId);

  const title = document.createElement("h2");
  title.className = DIALOG_TITLE_CLASS;
  title.id = titleId;
  title.textContent = options.title;

  const message = document.createElement("p");
  message.className = DIALOG_MESSAGE_CLASS;
  message.id = `${titleId}-msg`;
  message.textContent = options.message ?? "准备中…";
  dialog.setAttribute("aria-describedby", message.id);

  const track = document.createElement("div");
  track.className = PROGRESS_TRACK_CLASS;
  track.setAttribute("role", "progressbar");
  track.setAttribute("aria-valuemin", "0");
  track.setAttribute("aria-valuemax", "100");
  track.setAttribute("aria-valuenow", "0");
  track.setAttribute("aria-labelledby", message.id);

  const fill = document.createElement("div");
  fill.className = PROGRESS_FILL_CLASS;
  fill.style.width = "0%";
  track.append(fill);

  const percent = document.createElement("p");
  percent.className = PROGRESS_PERCENT_CLASS;
  percent.textContent = "0%";

  dialog.append(title, message, track, percent);
  backdrop.append(dialog);
  document.body.append(backdrop);

  let shell: DialogShell | null = attachDialogShell({
    dialog,
    // Long work cannot be cancelled yet; swallow Escape.
    onDismiss: () => undefined,
  });

  dialog.tabIndex = -1;
  dialog.focus();

  /** Clamps ratio and paints the bar + percent label. */
  function setProgress(label: string, ratio: number): void {
    const clamped = Math.min(1, Math.max(0, Number.isFinite(ratio) ? ratio : 0));
    const pct = Math.round(clamped * 100);
    message.textContent = label;
    fill.style.width = `${pct}%`;
    percent.textContent = `${pct}%`;
    track.setAttribute("aria-valuenow", String(pct));
  }

  /** Removes the modal once; safe to call more than once. */
  function close(): void {
    shell?.release();
    shell = null;
    backdrop.remove();
  }

  return { setProgress, close };
}

/**
 * Yields two animation frames so a freshly opened progress dialog can paint
 * before the next synchronous or awaitable heavy step.
 */
export function yieldForProgressPaint(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => resolve());
    });
  });
}
