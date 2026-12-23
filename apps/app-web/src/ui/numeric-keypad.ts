// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Built-in numeric keypad for float chrome.
 *
 * Phone and tablet number fields use this pad instead of the system keyboard.
 * Desktop dock fields stay native. Plugin code can still open the same pad on
 * desktop through {@link promptNumericKeypad}.
 */

/** Attribute marked on a field while the built-in pad owns its edits. */
const BOUND_ATTR = "data-numeric-keypad";

type KeypadSession = {
  input: HTMLInputElement;
  allowDecimal: boolean;
  allowNegative: boolean;
  caret: number;
  previousReadOnly: boolean;
  previousInputMode: string;
  previousType: string;
  onCommit: (() => void) | null;
};

let pad: HTMLElement | null = null;
let session: KeypadSession | null = null;
let promptRoot: HTMLElement | null = null;

/** True on the phone/tablet float chrome, where the built-in pad replaces the system keyboard. */
export function floatKeypadActive(): boolean {
  return document.documentElement.dataset.chrome === "float";
}

/** True when a pointer landed on the pad or the plugin prompt that owns it. */
export function isNumericKeypadTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest("#numericKeypad, .numeric-keypad-prompt"));
}

/**
 * Binds one numeric field to the pad when the float chrome is active.
 * Desktop dock leaves the field alone so it can still be typed directly.
 * Safe to call more than once on the same input.
 */
export function bindNumericKeypad(input: HTMLInputElement): void {
  if (!floatKeypadActive()) return;
  if (input.getAttribute(BOUND_ATTR) === "1") return;
  input.setAttribute(BOUND_ATTR, "1");
  input.setAttribute("inputmode", "none");
  input.autocomplete = "off";
  input.addEventListener("pointerdown", onBoundPointerDown);
  input.addEventListener("focus", onBoundFocus);
  input.addEventListener("keydown", onBoundKeyDown);
}

/**
 * Opens the pad for a plugin request and resolves with the entered number.
 * Escape cancels and returns null. A tap outside the pad commits the value.
 * Unlike field binding, this opens on desktop too.
 */
export function promptNumericKeypad(options: {
  value?: number | string;
  min?: number;
  max?: number;
  integer?: boolean;
}): Promise<number | null> {
  closeSession(false);
  return new Promise((resolve) => {
    const root = document.createElement("div");
    root.className = "numeric-keypad-prompt";
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-label", "数字输入");
    const input = document.createElement("input");
    input.className = "numeric-keypad-prompt-input";
    input.type = "text";
    input.inputMode = "none";
    input.value = options.value == null ? "" : String(options.value);
    if (options.min != null) input.dataset.min = String(options.min);
    if (options.max != null) input.dataset.max = String(options.max);
    root.append(input);
    document.body.append(root);
    promptRoot = root;

    /** Finishes the plugin prompt and removes its temporary field. */
    const finish = (value: number | null): void => {
      root.remove();
      if (promptRoot === root) promptRoot = null;
      resolve(value);
    };

    openSession(input, {
      allowDecimal: options.integer !== true,
      allowNegative: options.min == null || options.min < 0,
      onCommit: () => {
        const raw = input.value.trim();
        if (!raw || raw === "-" || raw === "." || raw === "-.") {
          finish(null);
          return;
        }
        let next = Number(raw);
        if (!Number.isFinite(next)) {
          finish(null);
          return;
        }
        if (options.integer) next = Math.round(next);
        if (options.min != null) next = Math.max(options.min, next);
        if (options.max != null) next = Math.min(options.max, next);
        finish(next);
      },
    });

    root.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      closeSession(false);
      finish(null);
    });
  });
}

/** Creates the shared pad once and wires its keys. */
function ensurePad(): HTMLElement {
  if (pad) return pad;
  const root = document.createElement("div");
  root.id = "numericKeypad";
  root.className = "numeric-keypad";
  root.hidden = true;
  root.setAttribute("role", "group");
  root.setAttribute("aria-label", "数字键盘");
  const keys: Array<{ label: string; action: string; aria: string }> = [
    { label: "7", action: "7", aria: "7" },
    { label: "8", action: "8", aria: "8" },
    { label: "9", action: "9", aria: "9" },
    { label: "⌫", action: "delete", aria: "删除" },
    { label: "4", action: "4", aria: "4" },
    { label: "5", action: "5", aria: "5" },
    { label: "6", action: "6", aria: "6" },
    { label: "清空", action: "clear", aria: "清空" },
    { label: "1", action: "1", aria: "1" },
    { label: "2", action: "2", aria: "2" },
    { label: "3", action: "3", aria: "3" },
    { label: "‹", action: "left", aria: "左移" },
    { label: ".", action: ".", aria: "小数点" },
    { label: "0", action: "0", aria: "0" },
    { label: "-", action: "-", aria: "负号" },
    { label: "›", action: "right", aria: "右移" },
  ];
  for (const key of keys) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "numeric-keypad-key";
    button.dataset.key = key.action;
    button.textContent = key.label;
    button.setAttribute("aria-label", key.aria);
    button.tabIndex = -1;
    root.append(button);
  }
  root.addEventListener("pointerdown", (event) => {
    // Apply on pointerdown: preventing the default keeps the field focused, and
    // some touch browsers then skip the later click.
    event.preventDefault();
    event.stopPropagation();
    const button = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>("[data-key]");
    if (!button?.dataset.key) return;
    applyKey(button.dataset.key);
    session?.input.focus({ preventScroll: true });
    placeCaret();
  });
  document.body.append(root);
  document.addEventListener("pointerdown", onDocumentPointerDown, true);
  pad = root;
  return root;
}

/** Opens the pad when a bound field is pressed. */
function onBoundPointerDown(event: PointerEvent): void {
  const input = event.currentTarget;
  if (!(input instanceof HTMLInputElement) || input.readOnly || input.disabled) return;
  openForInput(input);
}

/** Opens the pad when a bound field receives focus. */
function onBoundFocus(event: FocusEvent): void {
  const input = event.currentTarget;
  if (!(input instanceof HTMLInputElement) || input.disabled) return;
  if (input.readOnly && session?.input !== input) return;
  openForInput(input);
}

/** Lets a hardware keyboard edit the bound field while the system pad stays closed. */
function onBoundKeyDown(event: KeyboardEvent): void {
  if (!session || session.input !== event.currentTarget) return;
  if (event.key === "Backspace") {
    event.preventDefault();
    applyKey("delete");
    return;
  }
  if (event.key === "ArrowLeft") {
    event.preventDefault();
    applyKey("left");
    return;
  }
  if (event.key === "ArrowRight") {
    event.preventDefault();
    applyKey("right");
    return;
  }
  if (event.key === "Escape") {
    event.preventDefault();
    closeSession(true);
    return;
  }
  if (event.key.length === 1) {
    event.preventDefault();
    applyKey(event.key);
  }
}

/** Commits and closes when the pointer lands outside the pad and the field. */
function onDocumentPointerDown(event: PointerEvent): void {
  if (!session || !pad || pad.hidden) return;
  const target = event.target;
  if (!(target instanceof Node)) return;
  if (pad.contains(target) || session.input.contains(target)) return;
  if (promptRoot?.contains(target)) return;
  closeSession(true);
}

/** True when two rectangles share any area. */
function rectsOverlap(
  a: { left: number; top: number; right: number; bottom: number },
  b: { left: number; top: number; right: number; bottom: number },
): boolean {
  return !(a.right < b.left || a.left > b.right || a.bottom < b.top || a.top > b.bottom);
}

/** Visible numeric fill-ins the pad should leave uncovered, including the field being edited. */
function keypadKeepClearRects(active: HTMLInputElement): DOMRect[] {
  const rects: DOMRect[] = [];
  for (const input of document.querySelectorAll<HTMLInputElement>("input[data-numeric-keypad='1'], input[type='number']")) {
    if (input.disabled) continue;
    const style = getComputedStyle(input);
    if (style.display === "none" || style.visibility === "hidden") continue;
    const rect = input.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) continue;
    rects.push(rect);
  }
  rects.push(active.getBoundingClientRect());
  return rects;
}

/** True when `box` stays inside the viewport margin and covers none of `keepClear`. */
function padSlotFits(
  box: { left: number; top: number },
  size: { width: number; height: number },
  keepClear: DOMRect[],
): boolean {
  const margin = 8;
  if (box.left < margin || box.top < margin) return false;
  if (box.left + size.width > window.innerWidth - margin) return false;
  if (box.top + size.height > window.innerHeight - margin) return false;
  const padBox = {
    left: box.left,
    top: box.top,
    right: box.left + size.width,
    bottom: box.top + size.height,
  };
  return keepClear.every((field) => !rectsOverlap(padBox, field));
}

/** Starts a session for a field, switching it to text so the caret can move. */
function openForInput(input: HTMLInputElement): void {
  if (session?.input === input) {
    placePad(input);
    return;
  }
  const step = Number(input.step || "1");
  const min = input.min === "" ? null : Number(input.min);
  openSession(input, {
    // `step="any"` is how plugin number fields ask for a decimal keypad.
    allowDecimal: input.step === "any" || (Number.isFinite(step) && step > 0 && step < 1),
    allowNegative: min == null || !Number.isFinite(min) || min < 0,
    onCommit: null,
  });
}

/** Shows the pad and takes over editing for one input. */
function openSession(
  input: HTMLInputElement,
  options: { allowDecimal: boolean; allowNegative: boolean; onCommit: (() => void) | null },
): void {
  if (session && session.input !== input) closeSession(true);
  const root = ensurePad();
  session = {
    input,
    allowDecimal: options.allowDecimal,
    allowNegative: options.allowNegative,
    caret: input.value.length,
    previousReadOnly: input.readOnly,
    previousInputMode: input.inputMode,
    previousType: input.type,
    onCommit: options.onCommit,
  };
  // Number inputs cannot expose a caret, so the pad edits a text field.
  if (input.type === "number") input.type = "text";
  input.inputMode = "none";
  input.readOnly = true;
  root.hidden = false;
  placePad(input);
  input.focus({ preventScroll: true });
  placeCaret();
}

/** Places the pad beside the field, then below or above it, without covering the number. */
function placePad(input: HTMLInputElement): void {
  const root = ensurePad();
  const rect = input.getBoundingClientRect();
  const size = { width: root.offsetWidth || 220, height: root.offsetHeight || 196 };
  const gap = 8;
  const candidates = [
    { left: rect.right + gap, top: rect.top },
    { left: rect.left - size.width - gap, top: rect.top },
    { left: rect.left, top: rect.bottom + gap },
    { left: rect.right - size.width, top: rect.bottom + gap },
    { left: rect.left, top: rect.top - size.height - gap },
    { left: window.innerWidth - size.width - gap, top: window.innerHeight - size.height - gap },
  ];
  const keepClear = keypadKeepClearRects(input);
  const chosen =
    candidates.find((box) => padSlotFits(box, size, keepClear)) ?? {
      left: Math.max(gap, Math.min(rect.left, window.innerWidth - size.width - gap)),
      top: Math.max(gap, window.innerHeight - size.height - gap),
    };
  root.style.left = `${Math.round(chosen.left)}px`;
  root.style.top = `${Math.round(chosen.top)}px`;
}

/** Applies one pad key to the current field. */
function applyKey(key: string): void {
  if (!session) return;
  if (key === "delete") {
    deleteBeforeCaret();
    return;
  }
  if (key === "clear") {
    session.input.value = "";
    session.caret = 0;
    publishValue();
    return;
  }
  if (key === "left") {
    session.caret = Math.max(0, session.caret - 1);
    placeCaret();
    return;
  }
  if (key === "right") {
    session.caret = Math.min(session.input.value.length, session.caret + 1);
    placeCaret();
    return;
  }
  insertText(key);
}

/** Inserts a digit, decimal point, or leading minus at the caret. */
function insertText(text: string): void {
  if (!session) return;
  if (text === "." && (!session.allowDecimal || session.input.value.includes("."))) return;
  if (text === "-") {
    if (!session.allowNegative || session.caret !== 0 || session.input.value.startsWith("-")) return;
  } else if (text !== "." && !/^[0-9]$/.test(text)) {
    return;
  }
  const value = session.input.value;
  session.input.value = value.slice(0, session.caret) + text + value.slice(session.caret);
  session.caret += text.length;
  publishValue();
}

/** Deletes the character before the caret. Does nothing at the start. */
function deleteBeforeCaret(): void {
  if (!session || session.caret <= 0) return;
  const value = session.input.value;
  session.input.value = value.slice(0, session.caret - 1) + value.slice(session.caret);
  session.caret -= 1;
  publishValue();
}

/** Writes the caret back to the field and notifies listeners of the new text. */
function publishValue(): void {
  if (!session) return;
  placeCaret();
  session.input.dispatchEvent(new Event("input", { bubbles: true }));
  // Field handlers may flip readOnly while syncing; keep the system keyboard closed.
  if (session) {
    session.input.readOnly = true;
    session.input.inputMode = "none";
  }
}

/** Shows the caret at the session index. Readonly fields still accept a selection range. */
function placeCaret(): void {
  if (!session) return;
  const input = session.input;
  const caret = Math.max(0, Math.min(session.caret, input.value.length));
  session.caret = caret;
  try {
    input.setSelectionRange(caret, caret);
  } catch {
    // Some field types reject selection; the stored caret still drives edits.
  }
}

/**
 * Closes the pad and restores the field.
 * `commit` fires the field's normal change handler. Clear is not an undo:
 * an emptied field stays empty until that handler applies its own empty rule.
 */
function closeSession(commit: boolean): void {
  if (!session) return;
  const current = session;
  session = null;
  if (pad) pad.hidden = true;
  current.input.readOnly = current.previousReadOnly;
  current.input.inputMode = current.previousInputMode;
  if (current.previousType === "number") current.input.type = "number";
  if (commit) {
    current.input.dispatchEvent(new Event("change", { bubbles: true }));
    current.onCommit?.();
  }
  current.input.blur();
}
