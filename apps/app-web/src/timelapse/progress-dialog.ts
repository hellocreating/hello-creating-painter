/**
 * Blocking progress modal shown while a timelapse video is encoding.
 */

import { attachDialogShell, type DialogShell } from "../ui/dialog-shell";

export type TimelapseProgressHandle = {
  /** Updates the label and fills the bar (`ratio` is 0..1 overall). */
  setProgress: (message: string, ratio: number) => void;
  /** Tears down the modal and restores focus. */
  close: () => void;
};

/**
 * Opens a non-dismissible progress dialog. Caller must `close()` when finished.
 * Escape and backdrop clicks are ignored so a long encode is not aborted mid-way.
 */
export function openTimelapseProgressDialog(): TimelapseProgressHandle {
  const backdrop = document.createElement("div");
  backdrop.className = "ui-dialog-backdrop";

  const dialog = document.createElement("div");
  dialog.className = "ui-dialog ui-dialog-timelapse-progress";
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  dialog.setAttribute("aria-busy", "true");

  const titleId = `timelapse-progress-title-${Date.now()}`;
  dialog.setAttribute("aria-labelledby", titleId);

  const title = document.createElement("h2");
  title.className = "ui-dialog-title";
  title.id = titleId;
  title.textContent = "生成延时摄影";

  const message = document.createElement("p");
  message.className = "ui-dialog-message";
  message.id = `${titleId}-msg`;
  message.textContent = "准备中…";
  dialog.setAttribute("aria-describedby", message.id);

  const track = document.createElement("div");
  track.className = "timelapse-progress-track";
  track.setAttribute("role", "progressbar");
  track.setAttribute("aria-valuemin", "0");
  track.setAttribute("aria-valuemax", "100");
  track.setAttribute("aria-valuenow", "0");
  track.setAttribute("aria-labelledby", message.id);

  const fill = document.createElement("div");
  fill.className = "timelapse-progress-fill";
  fill.style.width = "0%";
  track.append(fill);

  const percent = document.createElement("p");
  percent.className = "timelapse-progress-percent";
  percent.textContent = "0%";

  dialog.append(title, message, track, percent);
  backdrop.append(dialog);
  document.body.append(backdrop);

  let shell: DialogShell | null = attachDialogShell({
    dialog,
    // Encoding cannot be cancelled yet; swallow Escape.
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
