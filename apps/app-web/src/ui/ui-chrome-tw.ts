// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/** Tailwind utility bundles for shared dialog, toast, progress, and inline-edit chrome. */

export const INLINE_INPUT_CLASS =
  "ui-inline-input w-full min-w-0 rounded-[var(--ui-radius-control)] border border-[var(--ui-accent)] bg-[var(--ui-panel-2)] px-[var(--ui-space-1)] py-0 text-[var(--ui-text)] [font:inherit] outline-none";
export const INLINE_EDIT_HOST_CLASS = "overflow-visible!";

export const TOAST_HOST_CLASS =
  "ui-toast-host pointer-events-none fixed left-1/2 top-[38%] bottom-auto z-[var(--ui-z-tooltip)] flex -translate-x-1/2 -translate-y-1/2 flex-col items-center";
export const TOAST_CANVAS_SHIFT_CLASS = "translate-y-0!";
export const TOAST_ENTER_CLASS =
  "translate-y-[6px] opacity-0 [transition:opacity_var(--ui-spring-snug),transform_var(--ui-spring-snug)]";
export const TOAST_LEAVE_CLASS = "opacity-0 [transition:opacity_var(--ui-dur-fast)_var(--ui-ease)]";
export const TOAST_BASE_CLASS =
  "ui-toast pointer-events-auto flex max-w-[min(420px,calc(100vw-32px))] items-center gap-[var(--ui-space-3)] rounded-[var(--ui-radius-control)] border border-[var(--ui-line-strong)] bg-[var(--ui-panel)] p-[var(--ui-space-3)_var(--ui-space-4)] text-[length:var(--ui-font-sm)] text-[var(--ui-text)] shadow-[var(--ui-shadow-2)]";
export const TOAST_ICON_CLASS =
  "ui-toast-icon inline-flex leading-none [&_svg]:h-[18px] [&_svg]:w-[18px]";
export const TOAST_TEXT_CLASS = "ui-toast-text min-w-0";
export const TOAST_CLOSE_CLASS =
  "ui-toast-close inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-[var(--ui-radius-control)] border-0 bg-transparent p-0 text-[var(--ui-muted)] hover:bg-[var(--ui-panel-3)] hover:text-[var(--ui-text)] [&_svg]:h-[18px] [&_svg]:w-[18px]";
export const TOAST_OK_CLASS = "text-[var(--ui-ok)]";
export const TOAST_WARN_CLASS = "text-[var(--ui-warn)]";
export const TOAST_ERROR_CLASS = "text-[var(--ui-danger)]";

export const DIALOG_BACKDROP_CLASS =
  "ui-dialog-backdrop fixed inset-0 z-[calc(var(--ui-z-modal)+2)] grid place-items-center bg-[var(--ui-scrim)] p-[var(--ui-space-5)] [@media(max-height:520px)]:!px-[var(--ui-space-4)] [@media(max-height:520px)]:!py-[var(--ui-space-2)]";
export const DIALOG_CLASS =
  "ui-dialog w-[min(360px,100%)] rounded-[var(--ui-radius-card)] border border-[var(--ui-line-strong)] bg-[var(--ui-panel)] p-[var(--ui-space-5)] text-[var(--ui-text)] shadow-[var(--ui-shadow-3)]";
export const DIALOG_TITLE_CLASS =
  "ui-dialog-title m-0 mb-[var(--ui-space-3)] text-[length:var(--ui-font-lg)] font-bold [.ui-dialog-canvas-size_&]:[@media(max-height:520px)]:!mb-[var(--ui-space-2)]";
export const DIALOG_MESSAGE_CLASS =
  "ui-dialog-message m-0 mb-[var(--ui-space-5)] text-[length:var(--ui-font-sm)] leading-[1.55] text-[var(--ui-muted)]";
export const DIALOG_FIELD_CLASS = "ui-dialog-field mb-[var(--ui-space-5)] block";
export const DIALOG_FIELD_LABEL_CLASS =
  "ui-dialog-field-label mb-[var(--ui-space-2)] block text-[length:var(--ui-font-sm)] text-[var(--ui-muted)]";
export const DIALOG_INPUT_CLASS =
  "ui-dialog-input min-h-[var(--ui-hit-touch)] w-full rounded-[var(--ui-radius-card)] border border-[var(--ui-line-strong)] bg-[var(--ui-panel-2)] px-[var(--ui-space-3)] py-0 text-[length:var(--ui-font-md)] text-[var(--ui-text)] [font-family:inherit] outline-none focus:border-[var(--ui-accent)] focus:shadow-[inset_0_0_0_1px_var(--ui-accent)]";
export const DIALOG_ERROR_CLASS =
  "ui-dialog-error mb-0 mt-[var(--ui-space-2)] text-[length:var(--ui-font-sm)] text-[var(--ui-danger)]";
export const DIALOG_ACTIONS_CLASS =
  "ui-dialog-actions flex flex-wrap justify-end gap-[var(--ui-space-3)] [.ui-dialog-canvas-size_&]:flex-none";

export const PROGRESS_DIALOG_CLASS = "ui-dialog-progress w-[min(360px,calc(100vw-32px))]!";
export const PROGRESS_TRACK_CLASS =
  "ui-progress-track mx-0 mb-[var(--ui-space-2)] mt-[var(--ui-space-3)] h-2.5 overflow-hidden rounded-full border border-[var(--ui-line)] bg-[var(--ui-panel-2)]";
export const PROGRESS_FILL_CLASS =
  "ui-progress-fill h-full w-0 rounded-[inherit] bg-[var(--ui-accent)] [transition:width_120ms_linear]";
export const PROGRESS_PERCENT_CLASS =
  "ui-progress-percent m-0 text-right text-[length:var(--ui-font-sm)] text-[var(--ui-muted)]";
