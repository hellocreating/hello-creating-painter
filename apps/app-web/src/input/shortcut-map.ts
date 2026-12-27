// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Desktop shortcut map for the still board.
 *
 * Each action keeps two chords. A chord is one key, a modified key, the
 * mouse wheel, or the left/right mouse button. Defaults follow the keys the
 * board already used, which line up with Krita where Krita has the same
 * command (Ctrl on Windows, ⌘ on Mac). The radial palette defaults to the
 * right button, the same canvas input Krita uses to open its popup palette.
 * Overrides live in localStorage and round-trip through a JSON file.
 */

import { reactive } from "vue";

const STORAGE_KEY = "hcp-shortcuts-v1";

/** How the board should treat a matched chord. */
export type ShortcutKind = "trigger" | "hold" | "wheel";

/** One stored chord. `mod` is Ctrl or ⌘, never both required. */
export type ShortcutChord = {
  kind: "key" | "mouse" | "wheel";
  /** Key character or named key (`b`, `Backspace`, ` `). */
  key?: string;
  /** Physical code, used for Space so it does not collide with other keys. */
  code?: string;
  /** 0 left, 2 right. */
  button?: 0 | 2;
  /** Wheel direction. `any` matches both and loses to a specific up/down chord. */
  dir?: "up" | "down" | "any";
  mod: boolean;
  shift: boolean;
  alt: boolean;
};

/** Two bindings for one action. Either slot may be empty. */
export type ShortcutPair = [ShortcutChord | null, ShortcutChord | null];

export type ShortcutAction = {
  id: string;
  category: string;
  label: string;
  kind: ShortcutKind;
  defaults: ShortcutPair;
};

/** Groups shown in the settings page, in display order. */
export const SHORTCUT_CATEGORIES: { id: string; label: string }[] = [
  { id: "file", label: "文件" },
  { id: "edit", label: "编辑" },
  { id: "tool", label: "工具" },
  { id: "brush", label: "笔刷" },
  { id: "view", label: "视图" },
  { id: "color", label: "颜色" },
  { id: "select", label: "选区" },
  { id: "layer", label: "图层" },
  { id: "animation", label: "动画" },
];

function keyChord(
  key: string,
  mods: { mod?: boolean; shift?: boolean; alt?: boolean } = {},
  code?: string,
): ShortcutChord {
  return {
    kind: "key",
    key,
    code,
    mod: mods.mod === true,
    shift: mods.shift === true,
    alt: mods.alt === true,
  };
}

function mouseChord(
  button: 0 | 2,
  mods: { mod?: boolean; shift?: boolean; alt?: boolean } = {},
): ShortcutChord {
  return {
    kind: "mouse",
    button,
    mod: mods.mod === true,
    shift: mods.shift === true,
    alt: mods.alt === true,
  };
}

function wheelChord(
  dir: "up" | "down" | "any",
  mods: { mod?: boolean; shift?: boolean; alt?: boolean } = {},
): ShortcutChord {
  return {
    kind: "wheel",
    dir,
    mod: mods.mod === true,
    shift: mods.shift === true,
    alt: mods.alt === true,
  };
}

const empty: ShortcutPair = [null, null];

/**
 * Basic board commands. Tool letters and layer chords match the previous
 * hardcoded table. Save is ⌘/Ctrl+S and colour swap is X, as in Krita.
 * The popup palette is the right mouse button.
 */
export const SHORTCUT_ACTIONS: ShortcutAction[] = [
  { id: "file.save", category: "file", label: "保存", kind: "trigger", defaults: [keyChord("s", { mod: true }), null] },
  { id: "edit.undo", category: "edit", label: "撤销", kind: "trigger", defaults: [keyChord("z", { mod: true }), null] },
  {
    id: "edit.redo",
    category: "edit",
    label: "重做",
    kind: "trigger",
    defaults: [keyChord("z", { mod: true, shift: true }), keyChord("y", { mod: true })],
  },
  { id: "edit.copy", category: "edit", label: "复制选区", kind: "trigger", defaults: [keyChord("c", { mod: true }), null] },
  { id: "edit.cut", category: "edit", label: "剪切选区", kind: "trigger", defaults: [keyChord("x", { mod: true }), null] },
  { id: "edit.paste", category: "edit", label: "粘贴选区", kind: "trigger", defaults: [keyChord("v", { mod: true }), null] },
  { id: "tool.brush", category: "tool", label: "画笔", kind: "trigger", defaults: [keyChord("b"), null] },
  { id: "tool.eraser", category: "tool", label: "橡皮", kind: "trigger", defaults: [keyChord("e"), null] },
  { id: "tool.fill", category: "tool", label: "填充", kind: "trigger", defaults: [keyChord("g"), null] },
  { id: "tool.gradient", category: "tool", label: "渐变", kind: "trigger", defaults: empty },
  { id: "tool.eyedropper", category: "tool", label: "吸管", kind: "trigger", defaults: [keyChord("i"), null] },
  { id: "tool.line", category: "tool", label: "直线", kind: "trigger", defaults: [keyChord("l"), null] },
  { id: "tool.rect", category: "tool", label: "矩形", kind: "trigger", defaults: [keyChord("r"), null] },
  { id: "tool.ellipse", category: "tool", label: "圆形", kind: "trigger", defaults: [keyChord("o"), null] },
  { id: "tool.selectRect", category: "tool", label: "矩形选区", kind: "trigger", defaults: [keyChord("m"), null] },
  { id: "tool.selectLasso", category: "tool", label: "套索", kind: "trigger", defaults: empty },
  { id: "tool.selectWand", category: "tool", label: "魔棒", kind: "trigger", defaults: empty },
  { id: "tool.hand", category: "tool", label: "抓手", kind: "trigger", defaults: [keyChord("v"), null] },
  { id: "tool.zoom", category: "tool", label: "缩放工具", kind: "trigger", defaults: [keyChord("z"), null] },
  { id: "brush.smaller", category: "brush", label: "缩小笔刷", kind: "trigger", defaults: [keyChord("["), null] },
  { id: "brush.larger", category: "brush", label: "放大笔刷", kind: "trigger", defaults: [keyChord("]"), null] },
  {
    id: "view.zoomIn",
    category: "view",
    label: "放大",
    kind: "trigger",
    defaults: [keyChord("="), keyChord("+", { shift: true })],
  },
  {
    id: "view.zoomOut",
    category: "view",
    label: "缩小",
    kind: "trigger",
    defaults: [keyChord("-"), keyChord("_", { shift: true })],
  },
  { id: "view.fit", category: "view", label: "适配画布", kind: "trigger", defaults: [keyChord("0"), null] },
  { id: "view.actual", category: "view", label: "实际像素", kind: "trigger", defaults: [keyChord("1"), null] },
  {
    id: "view.wheel",
    category: "view",
    label: "滚轮缩放",
    kind: "wheel",
    defaults: [wheelChord("any"), wheelChord("any", { shift: true })],
  },
  {
    id: "view.panHold",
    category: "view",
    label: "按住平移",
    kind: "hold",
    defaults: [keyChord(" ", {}, "Space"), null],
  },
  { id: "view.popup", category: "view", label: "呼出轮盘", kind: "trigger", defaults: [mouseChord(2), null] },
  { id: "color.swap", category: "color", label: "交换前景色与背景色", kind: "trigger", defaults: [keyChord("x"), null] },
  { id: "select.all", category: "select", label: "全选", kind: "trigger", defaults: [keyChord("a", { mod: true }), null] },
  {
    id: "select.clear",
    category: "select",
    label: "取消选区",
    kind: "trigger",
    defaults: [keyChord("d", { mod: true }), keyChord("Escape")],
  },
  {
    id: "select.invert",
    category: "select",
    label: "反选",
    kind: "trigger",
    defaults: [keyChord("i", { mod: true, shift: true }), null],
  },
  {
    id: "layer.add",
    category: "layer",
    label: "新建图层",
    kind: "trigger",
    defaults: [keyChord("n", { mod: true, shift: true }), null],
  },
  {
    id: "layer.mergeDown",
    category: "layer",
    label: "向下合并",
    kind: "trigger",
    defaults: [keyChord("e", { mod: true, shift: true }), null],
  },
  {
    id: "layer.delete",
    category: "layer",
    label: "删除图层",
    kind: "trigger",
    defaults: [keyChord("Backspace", { mod: true, shift: true }), keyChord("Delete", { mod: true, shift: true })],
  },
  { id: "animation.prev", category: "animation", label: "上一帧", kind: "trigger", defaults: [keyChord("ArrowLeft"), null] },
  { id: "animation.next", category: "animation", label: "下一帧", kind: "trigger", defaults: [keyChord("ArrowRight"), null] },
];

const ACTION_BY_ID = new Map(SHORTCUT_ACTIONS.map((action) => [action.id, action]));

/** Live bindings. The board reads this on each event; the settings page renders it. */
export const shortcutBindings = reactive<Record<string, ShortcutPair>>(loadBindings());

/** True while ⌘ should be drawn instead of Ctrl. */
function usesCommandGlyph(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Mac|iPhone|iPad|iPod/.test(navigator.userAgent);
}

/** Reads a stored map, falling back to defaults for anything missing or broken. */
function loadBindings(): Record<string, ShortcutPair> {
  const next = defaultBindings();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return next;
    const parsed = JSON.parse(raw) as { bindings?: Record<string, unknown> };
    applyParsed(next, parsed.bindings);
  } catch {
    /* keep defaults */
  }
  return next;
}

/** A full default map, copied so later edits cannot mutate the catalog. */
function defaultBindings(): Record<string, ShortcutPair> {
  const next: Record<string, ShortcutPair> = {};
  for (const action of SHORTCUT_ACTIONS) {
    next[action.id] = clonePair(action.defaults);
  }
  return next;
}

function clonePair(pair: ShortcutPair): ShortcutPair {
  return [pair[0] ? { ...pair[0] } : null, pair[1] ? { ...pair[1] } : null];
}

/** Writes the current map. A blocked store leaves the in-memory map usable. */
function persist(): void {
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ format: "hcp-shortcuts", version: 1, bindings: shortcutBindings }),
    );
  } catch {
    /* private mode */
  }
}

/** Copies recognized chords from a parsed object onto `target`. */
function applyParsed(target: Record<string, ShortcutPair>, bindings: Record<string, unknown> | undefined): void {
  if (!bindings || typeof bindings !== "object") return;
  for (const action of SHORTCUT_ACTIONS) {
    const raw = bindings[action.id];
    if (!Array.isArray(raw)) continue;
    target[action.id] = [parseChord(raw[0]), parseChord(raw[1])];
  }
}

/** Accepts one chord object or returns null for empty / unknown shapes. */
function parseChord(value: unknown): ShortcutChord | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const mod = raw.mod === true;
  const shift = raw.shift === true;
  const alt = raw.alt === true;
  if (raw.kind === "key" && typeof raw.key === "string" && raw.key.length > 0 && raw.key.length < 32) {
    return {
      kind: "key",
      key: raw.key.length === 1 ? raw.key.toLowerCase() : raw.key,
      code: typeof raw.code === "string" ? raw.code : undefined,
      mod,
      shift,
      alt,
    };
  }
  if (raw.kind === "mouse" && (raw.button === 0 || raw.button === 2)) {
    return { kind: "mouse", button: raw.button, mod, shift, alt };
  }
  if (raw.kind === "wheel" && (raw.dir === "up" || raw.dir === "down" || raw.dir === "any")) {
    return { kind: "wheel", dir: raw.dir, mod, shift, alt };
  }
  return null;
}

/** True when two chords would fire on the same input. */
export function chordsEqual(a: ShortcutChord, b: ShortcutChord): boolean {
  if (a.kind !== b.kind || a.mod !== b.mod || a.shift !== b.shift || a.alt !== b.alt) return false;
  if (a.kind === "key") return a.key === b.key && (a.code ?? "") === (b.code ?? "");
  if (a.kind === "mouse") return a.button === b.button;
  return a.dir === b.dir;
}

/**
 * Finds the action bound to `chord`.
 * A wheel-up/down chord wins over a wheel chord that accepts either direction.
 */
export function findShortcut(chord: ShortcutChord): ShortcutAction | null {
  let anyWheel: ShortcutAction | null = null;
  for (const action of SHORTCUT_ACTIONS) {
    const pair = shortcutBindings[action.id];
    if (!pair) continue;
    for (const slot of pair) {
      if (!slot || slot.kind !== chord.kind || slot.mod !== chord.mod || slot.shift !== chord.shift || slot.alt !== chord.alt) {
        continue;
      }
      if (chord.kind === "wheel" && slot.kind === "wheel") {
        if (slot.dir === chord.dir) return action;
        if (slot.dir === "any") anyWheel = anyWheel ?? action;
        continue;
      }
      if (chordsEqual(slot, chord)) return action;
    }
  }
  return anyWheel;
}

/** Label of another slot that already owns `chord`, or null when it is free. */
export function bindingConflict(actionId: string, slot: 0 | 1, chord: ShortcutChord): string | null {
  for (const action of SHORTCUT_ACTIONS) {
    const pair = shortcutBindings[action.id];
    if (!pair) continue;
    for (let index = 0; index < 2; index += 1) {
      if (action.id === actionId && index === slot) continue;
      const existing = pair[index];
      if (existing && chordsEqual(existing, chord)) return action.label;
    }
  }
  return null;
}

/**
 * Stores one slot. Returns the conflicting action label and changes nothing
 * when that chord is already taken.
 */
export function setShortcutSlot(actionId: string, slot: 0 | 1, chord: ShortcutChord | null): string | null {
  const action = ACTION_BY_ID.get(actionId);
  if (!action) return "未知操作";
  if (chord) {
    const conflict = bindingConflict(actionId, slot, chord);
    if (conflict) return conflict;
  }
  const pair = shortcutBindings[actionId] ?? clonePair(action.defaults);
  pair[slot] = chord;
  shortcutBindings[actionId] = [pair[0], pair[1]];
  persist();
  return null;
}

/** Restores one action's two default chords and drops them from any other action that used them. */
export function resetShortcutAction(actionId: string): void {
  const action = ACTION_BY_ID.get(actionId);
  if (!action) return;
  for (const chord of action.defaults) {
    if (!chord) continue;
    for (const other of SHORTCUT_ACTIONS) {
      if (other.id === actionId) continue;
      const pair = shortcutBindings[other.id];
      if (!pair) continue;
      let changed = false;
      const next: ShortcutPair = [pair[0], pair[1]];
      for (let index = 0; index < 2; index += 1) {
        const slot = next[index];
        if (slot && chordsEqual(slot, chord)) {
          next[index] = null;
          changed = true;
        }
      }
      if (changed) shortcutBindings[other.id] = next;
    }
  }
  shortcutBindings[actionId] = clonePair(action.defaults);
  persist();
}

/** Restores every action to its default chords. */
export function resetAllShortcuts(): void {
  const next = defaultBindings();
  for (const action of SHORTCUT_ACTIONS) shortcutBindings[action.id] = next[action.id];
  persist();
}

/** JSON text of the current map, suitable for a downloaded file. */
export function exportShortcutJson(): string {
  return JSON.stringify({ format: "hcp-shortcuts", version: 1, bindings: shortcutBindings }, null, 2);
}

/**
 * Replaces the current map with a previously exported file.
 * Returns an error message, or null when the file was applied.
 */
export function importShortcutJson(text: string): string | null {
  let parsed: { format?: unknown; version?: unknown; bindings?: Record<string, unknown> };
  try {
    parsed = JSON.parse(text) as { format?: unknown; version?: unknown; bindings?: Record<string, unknown> };
  } catch {
    return "这不是 JSON 文件";
  }
  if (parsed.format !== "hcp-shortcuts" || parsed.version !== 1) return "不是本应用的键位文件";
  const next = defaultBindings();
  applyParsed(next, parsed.bindings);
  for (const action of SHORTCUT_ACTIONS) shortcutBindings[action.id] = next[action.id];
  persist();
  return null;
}

/** Builds a key chord from a keydown, ignoring bare modifier keys. */
export function chordFromKeyboardEvent(event: KeyboardEvent): ShortcutChord | null {
  if (event.key === "Control" || event.key === "Shift" || event.key === "Alt" || event.key === "Meta") return null;
  const named = event.key.length !== 1;
  return {
    kind: "key",
    key: named ? event.key : event.key.toLowerCase(),
    code: event.code === "Space" ? "Space" : undefined,
    mod: event.ctrlKey || event.metaKey,
    shift: event.shiftKey,
    alt: event.altKey,
  };
}

/** Builds a mouse chord from the left or right button. Other buttons are ignored. */
export function chordFromMouseEvent(event: MouseEvent): ShortcutChord | null {
  if (event.button !== 0 && event.button !== 2) return null;
  return {
    kind: "mouse",
    button: event.button,
    mod: event.ctrlKey || event.metaKey,
    shift: event.shiftKey,
    alt: event.altKey,
  };
}

/** Builds a wheel chord. Horizontal-only trackpad pans stay a wheel event with a vertical sign when present. */
export function chordFromWheelEvent(event: WheelEvent): ShortcutChord | null {
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : 0;
  if (delta === 0 && event.deltaX === 0) return null;
  const dir = delta < 0 ? "up" : delta > 0 ? "down" : "any";
  return {
    kind: "wheel",
    dir,
    mod: event.ctrlKey || event.metaKey,
    shift: event.shiftKey,
    alt: event.altKey,
  };
}

/** Short label for a chord button. */
export function formatChord(chord: ShortcutChord | null): string {
  if (!chord) return "未设置";
  const parts: string[] = [];
  if (chord.mod) parts.push(usesCommandGlyph() ? "⌘" : "Ctrl");
  if (chord.alt) parts.push(usesCommandGlyph() ? "⌥" : "Alt");
  if (chord.shift) parts.push("Shift");
  if (chord.kind === "mouse") parts.push(chord.button === 0 ? "左键" : "右键");
  else if (chord.kind === "wheel") parts.push(chord.dir === "up" ? "滚轮上" : chord.dir === "down" ? "滚轮下" : "滚轮");
  else parts.push(formatKey(chord));
  return parts.join("+");
}

function formatKey(chord: ShortcutChord): string {
  if (chord.code === "Space" || chord.key === " ") return "Space";
  if (!chord.key) return "";
  if (chord.key === "ArrowLeft") return "←";
  if (chord.key === "ArrowRight") return "→";
  if (chord.key === "ArrowUp") return "↑";
  if (chord.key === "ArrowDown") return "↓";
  if (chord.key.length === 1) return chord.key.toUpperCase();
  return chord.key;
}
