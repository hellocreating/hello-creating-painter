// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Blocking confirmation dialog (design language §4.4, level L3) and the
 * replacement for `window.confirm`.
 *
 * Only for actions that lose data *and* can't be undone. Native `confirm()` is
 * banned because it freezes the page, ignores theme tokens and has no visible
 * cancel affordance on mobile.
 *
 * Modal chrome (backdrop, focus trap, Escape, buttons) lives in `dialog.ts`;
 * this module only supplies the destructive copy pair.
 */

import { openDialog } from "./dialog";

export interface ConfirmOptions {
  /** Short question, e.g. "删除图层「线稿」？" */
  title: string;
  /** What happens, including that it cannot be undone. */
  message: string;
  /** Verb on the confirm button, e.g. "删除". Never "确定". */
  confirmLabel: string;
  cancelLabel?: string;
  /** Paints the confirm button in the danger colour. */
  danger?: boolean;
  /** Extra class on the dialog shell, for local styling of one confirm. */
  className?: string;
}

/**
 * Opens the dialog and resolves `true` when confirmed.
 * Resolves `false` on cancel, Escape, backdrop click, or if another dialog is
 * already open (one dialog at a time keeps focus handling unambiguous).
 * `className` is copied onto the dialog shell when one prompt needs its own style.
 */
export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  return openDialog({
    title: options.title,
    message: options.message,
    className: options.className,
    role: "alertdialog",
    buttons: [
      { label: options.cancelLabel ?? "取消", value: "cancel" },
      { label: options.confirmLabel, value: "accept", primary: true, danger: options.danger },
    ],
  }).result.then((value) => value === "accept");
}
