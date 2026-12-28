// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Themed single-line text prompt: the replacement for `window.prompt`.
 *
 * Used where the app needs one short string (folder name, …). Validation runs
 * inline and keeps the dialog open with the reason, so the user never loses
 * what they typed.
 */

import { openDialog } from "./dialog";
import {
  DIALOG_ERROR_CLASS,
  DIALOG_FIELD_CLASS,
  DIALOG_FIELD_LABEL_CLASS,
  DIALOG_INPUT_CLASS,
} from "./ui-chrome-tw";

export type TextDialogOptions = {
  title: string;
  message?: string;
  /** Visible field label; also the input's accessible name. */
  label?: string;
  /** Initial input value; selected on open so typing replaces it. */
  value?: string;
  placeholder?: string;
  /** Verb on the accept button, e.g. "创建". Never "确定". */
  confirmLabel: string;
  cancelLabel?: string;
  /** Returns a problem description, or a falsy value when the input is fine. */
  validate?: (value: string) => string | null | undefined;
  /** Shown when the field is empty. Defaults to the name prompt. */
  emptyMessage?: string;
};

/**
 * Opens the prompt and resolves with the trimmed text, or `null` when the user
 * cancels (Escape, backdrop, cancel button). An empty input is never accepted.
 */
export function askText(options: TextDialogOptions): Promise<string | null> {
  const field = document.createElement("div");
  field.className = DIALOG_FIELD_CLASS;

  const inputId = `ui-dialog-input-${Date.now()}`;

  const label = document.createElement("label");
  label.className = DIALOG_FIELD_LABEL_CLASS;
  label.htmlFor = inputId;
  label.textContent = options.label ?? "名称";

  const input = document.createElement("input");
  input.type = "text";
  input.id = inputId;
  input.className = DIALOG_INPUT_CLASS;
  input.value = options.value ?? "";
  if (options.placeholder) input.placeholder = options.placeholder;
  input.autocomplete = "off";
  input.spellcheck = false;

  // Error text sits outside the <label>, otherwise it would leak into the
  // input's accessible name and screen readers would announce it twice.
  const error = document.createElement("p");
  error.className = DIALOG_ERROR_CLASS;
  error.setAttribute("role", "alert");
  error.hidden = true;

  field.append(label, input, error);

  const handle = openDialog({
    title: options.title,
    message: options.message,
    body: field,
    buttons: [
      { label: options.cancelLabel ?? "取消", value: "cancel" },
      { label: options.confirmLabel, value: "accept", primary: true },
    ],
    onAction: (value) => {
      if (value !== "accept") return true;
      const text = input.value.trim();
      const problem = text ? options.validate?.(text) : (options.emptyMessage ?? "请输入名称");
      if (!problem) return true;
      error.textContent = problem;
      error.hidden = false;
      input.focus();
      input.select();
      return false;
    },
  });

  // IME composition must not submit a half-typed Chinese name.
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    handle.trigger("accept");
  });

  // Clear a stale validation message as soon as the value changes.
  input.addEventListener("input", () => {
    error.hidden = true;
  });

  input.focus();
  input.select();

  return handle.result.then((value) => (value === "accept" ? input.value.trim() : null));
}
