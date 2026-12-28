// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Shared modal chrome (design language §4.4, level L3) for every dialog.
 *
 * Native `alert/confirm/prompt` are banned (§1.2): they block the compositor,
 * ignore theme tokens, and on mobile cover the very thing being edited. This
 * module owns the backdrop and themed buttons, so `confirmAction`, `askText`
 * and `pickFolder` only supply body + labels. Escape/Tab-trap/scroll-lock/
 * focus-restore come from `ui/dialog-shell.ts`, shared with SettingsDialog.
 */
import { UI_BTN_CLASS, UI_DIALOG_BTN_CLASS } from "./ui-tw";
import { attachDialogShell, DIALOG_FOCUSABLE } from "./dialog-shell";
import { mountExpandOpen, setExpandOpen } from "./expand-motion";
import {
  DIALOG_ACTIONS_CLASS,
  DIALOG_BACKDROP_CLASS,
  DIALOG_CLASS,
  DIALOG_MESSAGE_CLASS,
  DIALOG_TITLE_CLASS,
} from "./ui-chrome-tw";

export type DialogButton = {
  label: string;
  /** Value resolved when pressed; also identifies the button to `trigger`. */
  value: string;
  primary?: boolean;
  danger?: boolean;
};

export type DialogOptions = {
  title: string;
  /** One-line explanation shown under the title. */
  message?: string;
  /** Inputs / lists inserted between the message and the action row. */
  body?: HTMLElement;
  buttons: DialogButton[];
  /** Destructive prompts use `alertdialog` so screen readers interrupt. */
  role?: "dialog" | "alertdialog";
  /**
   * Runs before a button press resolves. Return `false` to keep the dialog
   * open (validation failure); the caller shows its own error text.
   */
  onAction?: (value: string) => boolean | void;
  /** Extra key handling that runs before Escape/Tab; return `true` when consumed. */
  onKeyDown?: (event: KeyboardEvent) => boolean | void;
  /** Extra class on the dialog panel, for pickers that need more than 360px. */
  className?: string;
};

export type DialogHandle = {
  /** Resolves with the pressed button value, or `null` on any dismissal. */
  result: Promise<string | null>;
  dialog: HTMLElement;
  /** Fires a button as if clicked (used for Enter submission). */
  trigger: (value: string) => void;
};

/**
 * Opens a modal and resolves with the pressed button value.
 * Only one dialog exists at a time; a second call resolves `null` immediately
 * so a double click can't stack backdrops.
 */
export function openDialog(options: DialogOptions): DialogHandle {
  if (document.querySelector(".ui-dialog-backdrop")) {
    return { result: Promise.resolve(null), dialog: document.createElement("div"), trigger: () => {} };
  }

  const backdrop = document.createElement("div");
  backdrop.className = DIALOG_BACKDROP_CLASS;

  const dialog = document.createElement("div");
  dialog.className = options.className ? `${DIALOG_CLASS} ${options.className}` : DIALOG_CLASS;
  dialog.setAttribute("role", options.role ?? "dialog");
  dialog.setAttribute("aria-modal", "true");
  // Kind classes applied in mountExpandOpen / setExpandOpen.

  const titleId = `ui-dialog-title-${Date.now()}`;
  dialog.setAttribute("aria-labelledby", titleId);

  const title = document.createElement("h2");
  title.className = DIALOG_TITLE_CLASS;
  title.id = titleId;
  title.textContent = options.title;
  dialog.append(title);

  if (options.message) {
    const message = document.createElement("p");
    const messageId = `ui-dialog-message-${Date.now()}`;
    message.className = DIALOG_MESSAGE_CLASS;
    message.id = messageId;
    message.textContent = options.message;
    dialog.setAttribute("aria-describedby", messageId);
    dialog.append(message);
  }

  if (options.body) dialog.append(options.body);

  const actions = document.createElement("div");
  actions.className = DIALOG_ACTIONS_CLASS;

  const buttonEls = options.buttons.map((spec) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = [UI_BTN_CLASS, UI_DIALOG_BTN_CLASS, spec.primary ? "is-primary" : "", spec.danger ? "is-danger" : ""]
      .filter(Boolean)
      .join(" ");
    button.textContent = spec.label;
    button.dataset.dialogValue = spec.value;
    button.addEventListener("click", () => trigger(spec.value));
    actions.append(button);
    return button;
  });

  dialog.append(actions);
  backdrop.append(dialog);

  let settle: (value: string | null) => void = () => {};
  const result = new Promise<string | null>((resolve) => {
    settle = resolve;
  });
  let settled = false;
  let shell: ReturnType<typeof attachDialogShell>;

  /** Fires a button by value, honouring `onAction`'s veto. */
  function trigger(value: string): void {
    if (settled) return;
    if (options.onAction?.(value) === false) return;
    finish(value);
  }

  /** Tears the dialog down after the leave motion, then resolves once. */
  function finish(value: string | null): void {
    if (settled) return;
    settled = true;
    shell.release();
    setExpandOpen(dialog, false, "modal");
    setExpandOpen(backdrop, false, "scrim", {
      afterClosed: () => {
        backdrop.remove();
        settle(value);
      },
    });
  }

  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop) finish(null);
  });

  document.body.append(backdrop);
  mountExpandOpen(backdrop, "scrim");
  mountExpandOpen(dialog, "modal");
  shell = attachDialogShell({
    dialog,
    onDismiss: () => finish(null),
    onKeyDown: options.onKeyDown,
  });

  // Field first; otherwise the safe (non-primary) button, so a stray Enter
  // cancels a destructive prompt instead of accepting it.
  const bodyFocusable = options.body?.querySelector<HTMLElement>(DIALOG_FOCUSABLE);
  const safeIndex = options.buttons.findIndex((spec) => !spec.primary);
  const safeButton = buttonEls[safeIndex >= 0 ? safeIndex : 0];
  (bodyFocusable ?? safeButton)?.focus();

  return { result, dialog, trigger };
}
