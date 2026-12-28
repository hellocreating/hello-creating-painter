// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * In-place text editing, used for layer names and the document title.
 *
 * Replaces `window.prompt`, which the design language bans (§1.2): a native
 * prompt can't be themed, blocks the canvas, and on mobile it covers the very
 * thing being renamed.
 *
 * Contract: the host element's text is swapped for an `<input>`; Enter or blur
 * commits, Escape cancels and restores the original text. `onCommit` is only
 * called when the trimmed value actually changed and isn't empty.
 */

import { INLINE_EDIT_HOST_CLASS, INLINE_INPUT_CLASS } from "./ui-chrome-tw";

export interface InlineEditOptions {
  /** Current text; the input starts with this value and selects it. */
  value: string;
  /** Receives the trimmed new value. Only called on a real change. */
  onCommit: (next: string) => void;
  /** Extra class on the input, for hosts that have their own sizing. */
  className?: string;
}

/**
 * Swaps `host`'s text for a text input and wires commit/cancel.
 * Re-entrant calls on the same host are ignored so a double-click can't stack inputs.
 */
export function startInlineEdit(host: HTMLElement, options: InlineEditOptions): void {
  if (host.querySelector("input")) return;

  const originalText = host.textContent ?? "";
  const input = document.createElement("input");
  input.type = "text";
  input.className = options.className ? `${INLINE_INPUT_CLASS} ${options.className}` : INLINE_INPUT_CLASS;
  input.value = options.value;
  // Keep the row from collapsing or the canvas from starting a stroke under it.
  input.addEventListener("pointerdown", (event) => event.stopPropagation());

  let settled = false;

  /** Ends editing, optionally keeping the typed value. */
  function finish(commit: boolean): void {
    if (settled) return;
    settled = true;
    const next = input.value.trim();
    input.remove();
    host.classList.remove("is-editing", INLINE_EDIT_HOST_CLASS);

    if (commit && next && next !== options.value) {
      options.onCommit(next);
    } else {
      // Callers re-render on commit; on cancel we must put the old text back.
      host.textContent = originalText;
    }
  }

  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      finish(true);
    } else if (event.key === "Escape") {
      event.preventDefault();
      // Don't let Escape bubble up to the global "exit tool" handler.
      event.stopPropagation();
      finish(false);
    }
  });
  input.addEventListener("blur", () => finish(true));

  host.textContent = "";
  host.classList.add("is-editing", INLINE_EDIT_HOST_CLASS);
  host.append(input);
  input.focus();
  input.select();
}
