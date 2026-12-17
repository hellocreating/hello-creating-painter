// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Shared modal-shell behaviour for every dialog surface (design language §4.4).
 *
 * Owns the parts that must behave identically no matter who renders the
 * panel — imperative `ui/dialog.ts` or Vue `SettingsDialog.vue`: Escape to
 * dismiss, a Tab focus trap inside the panel, scroll lock on <html>, and
 * restoring focus to whatever had it before the dialog opened. Rendering,
 * buttons and backdrop click-outside stay with the caller.
 */

const FOCUSABLE =
  "button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])";

/** Selector shared with `ui/dialog.ts` for initial-focus and trap queries. */
export const DIALOG_FOCUSABLE = FOCUSABLE;

export type DialogShellOptions = {
  /** Panel element whose focusables the Tab trap cycles through. */
  dialog: HTMLElement;
  /** Called on Escape; the caller decides what dismissal resolves to. */
  onDismiss: () => void;
  /** Extra key handling that runs before Escape/Tab; return `true` when consumed. */
  onKeyDown?: (event: KeyboardEvent) => boolean | void;
};

export type DialogShell = {
  /** Removes listeners, unlocks scroll and restores pre-dialog focus. Idempotent. */
  release: () => void;
};

/**
 * Attaches Escape/Tab-trap/scroll-lock/focus-restore to a rendered dialog
 * panel. The panel must already be in the DOM. Call `release()` exactly when
 * the panel leaves the DOM (or is about to be removed by the caller).
 */
export function attachDialogShell(options: DialogShellOptions): DialogShell {
  const previousFocus = document.activeElement as HTMLElement | null;
  let released = false;

  /** Escape dismisses; Tab cycles only inside the dialog. */
  function onKeyDown(event: KeyboardEvent): void {
    if (options.onKeyDown?.(event) === true) return;
    if (event.key === "Escape") {
      event.preventDefault();
      options.onDismiss();
      return;
    }
    if (event.key !== "Tab") return;
    const focusables = Array.from(options.dialog.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
      (el) => !el.hasAttribute("disabled"),
    );
    if (!focusables.length) return;
    const index = focusables.indexOf(document.activeElement as HTMLElement);
    const next = event.shiftKey ? index - 1 : index + 1;
    event.preventDefault();
    focusables[(next + focusables.length) % focusables.length]?.focus();
  }

  document.addEventListener("keydown", onKeyDown, true);
  document.documentElement.classList.add("ui-dialog-open");

  return {
    release() {
      if (released) return;
      released = true;
      document.removeEventListener("keydown", onKeyDown, true);
      document.documentElement.classList.remove("ui-dialog-open");
      if (previousFocus?.isConnected) previousFocus.focus();
    },
  };
}
