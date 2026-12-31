// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

import {
  EXPAND_FOLD_CLASS,
  EXPAND_MODAL_CLASS,
  EXPAND_POPOVER_CLASS,
  EXPAND_SCRIM_CLASS,
  EXPAND_SHEET_CLASS,
  EXPAND_SHEET_FROM_RIGHT_CLASS,
} from "./expand-motion-tw";

/**
 * Imperative expand / collapse for chrome that is not Vue-owned.
 * Sets data-expand and kind classes; waits for leave transition before
 * optional hide / unmount so display:none never kills the animation.
 *
 * Open and close are a pair: whenever you add an enter motion, also wire the
 * matching leave (CSS closed state + keep parents from clipping until
 * `afterClosed`), unless a product note explicitly asks for open-only.
 */

export type ExpandKind = "sheet" | "popover" | "fold" | "modal" | "scrim";

/** CSS class names for each expand kind (also used by Vue templates). */
export const EXPAND_KIND_CLASS: Record<ExpandKind, string> = {
  sheet: EXPAND_SHEET_CLASS,
  popover: EXPAND_POPOVER_CLASS,
  fold: EXPAND_FOLD_CLASS,
  modal: EXPAND_MODAL_CLASS,
  scrim: EXPAND_SCRIM_CLASS,
};

/** Vue <Transition> name for each kind. */
export const EXPAND_TRANSITION_NAME: Record<
  Exclude<ExpandKind, "fold">,
  string
> = {
  sheet: "ui-expand-sheet",
  popover: "ui-expand-popover",
  modal: "ui-expand-modal",
  scrim: "ui-expand-scrim",
};

/** Soft timeout so a missing transitionend still clears the leave path. */
const LEAVE_FALLBACK_MS = 320;

type LeaveWaiter = {
  cancel: () => void;
  done: Promise<void>;
};

const leaveWaiters = new WeakMap<HTMLElement, LeaveWaiter>();

/**
 * Applies kind classes once so callers can toggle data-expand without
 * re-listing modifiers. Idempotent.
 */
export function ensureExpandClasses(
  el: HTMLElement,
  kind: ExpandKind,
  extraClass?: string,
): void {
  const extras = extraClass?.split(/\s+/).filter(Boolean) ?? [];
  const fromRightSheet = kind === "sheet" && extras.includes("is-from-right");
  const tokens = (fromRightSheet ? EXPAND_SHEET_FROM_RIGHT_CLASS : EXPAND_KIND_CLASS[kind]).split(/\s+/);
  for (const part of tokens) {
    if (part) el.classList.add(part);
  }
  if (extraClass) {
    for (const part of extras) {
      if (part) el.classList.add(part);
    }
  }
}

/** Reads whether the element is currently marked open. */
export function isExpandOpen(el: HTMLElement): boolean {
  return el.dataset.expand === "open";
}

/**
 * Opens or closes an expand surface. When closing with `afterClosed`, waits
 * for the leave transition (or a fallback timeout) before calling it so the
 * caller can remove/hide the node after motion finishes.
 */
export function setExpandOpen(
  el: HTMLElement,
  open: boolean,
  kind: ExpandKind,
  options?: {
    /** Extra kind modifier, e.g. `is-from-right` for sheets. */
    extraClass?: string;
    /** Runs after the leave animation when `open` is false. */
    afterClosed?: () => void;
  },
): void {
  ensureExpandClasses(el, kind, options?.extraClass);
  cancelLeaveWaiter(el);

  if (open) {
    el.hidden = false;
    el.dataset.expand = "open";
    return;
  }

  el.dataset.expand = "closed";
  if (!options?.afterClosed) return;

  const waiter = waitForLeave(el);
  leaveWaiters.set(el, waiter);
  void waiter.done.then(() => {
    leaveWaiters.delete(el);
    options.afterClosed?.();
  });
}

/** Cancels any pending leave waiter on the element. */
function cancelLeaveWaiter(el: HTMLElement): void {
  const pending = leaveWaiters.get(el);
  if (!pending) return;
  pending.cancel();
  leaveWaiters.delete(el);
}

/**
 * Resolves when opacity/transform/visibility transitions on `el` finish,
 * or after LEAVE_FALLBACK_MS — whichever comes first.
 */
function waitForLeave(el: HTMLElement): LeaveWaiter {
  let settled = false;
  let timer = 0;
  let resolve!: () => void;
  const done = new Promise<void>((r) => {
    resolve = r;
  });

  /** Finishes the waiter once; safe to call from timeout or transitionend. */
  function finish(): void {
    if (settled) return;
    settled = true;
    window.clearTimeout(timer);
    el.removeEventListener("transitionend", onEnd);
    resolve();
  }

  /** Ignores bubbled child transitions; only the expand root counts. */
  function onEnd(event: TransitionEvent): void {
    if (event.target !== el) return;
    const prop = event.propertyName;
    if (
      prop !== "opacity" &&
      prop !== "transform" &&
      prop !== "visibility" &&
      prop !== "grid-template-rows"
    ) {
      return;
    }
    finish();
  }

  const durations = window
    .getComputedStyle(el)
    .transitionDuration.split(",")
    .map((part) => Number.parseFloat(part) || 0);
  if (durations.every((d) => d <= 0)) {
    return {
      done: Promise.resolve(),
      cancel: () => undefined,
    };
  }

  el.addEventListener("transitionend", onEnd);
  timer = window.setTimeout(finish, LEAVE_FALLBACK_MS);

  return {
    done,
    cancel: finish,
  };
}

/**
 * Mounts a node open with one frame of closed state so the enter transition
 * runs (needed when the element is inserted already intended-open).
 */
export function mountExpandOpen(
  el: HTMLElement,
  kind: ExpandKind,
  options?: { extraClass?: string },
): void {
  ensureExpandClasses(el, kind, options?.extraClass);
  el.hidden = false;
  el.dataset.expand = "closed";
  // Double rAF: first applies closed styles, second flips to open.
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      if (!el.isConnected) return;
      el.dataset.expand = "open";
    });
  });
}
