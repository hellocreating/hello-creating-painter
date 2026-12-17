// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Persistent tool selection: last entry per tool group plus the globally
 * active entry. Storage is best-effort so private mode / blocked localStorage
 * degrades to an in-memory session instead of throwing.
 */

const STORAGE_KEY = "hcp-tool-variants-v1";

type StoredState = {
  /** groupId -> last chosen entryId. */
  groups: Record<string, string>;
  /** Entry currently applied to the engine. */
  active: string;
};

const EMPTY_STATE: StoredState = { groups: {}, active: "" };

let cached: StoredState | null = null;

/** Reads the stored state once; malformed payloads are discarded. */
function load(): StoredState {
  if (cached) return cached;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === "object") {
      const groups = parsed.groups && typeof parsed.groups === "object" ? parsed.groups : {};
      cached = {
        groups: { ...groups } as Record<string, string>,
        active: typeof parsed.active === "string" ? parsed.active : "",
      };
      return cached;
    }
  } catch {
    // Corrupt JSON or unavailable storage: fall back to a fresh session.
  }
  cached = { ...EMPTY_STATE, groups: {} };
  return cached;
}

/** Pending disk flush; memory state is already updated by the setters. */
let saveTimer: number | null = null;

/** Writes the cached state back; failures are non-fatal. */
function persistNow(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(load()));
  } catch {
    // Quota / private mode: keep the in-memory copy only.
  }
}

/**
 * Coalesces tool-switch writes so rapid rail taps do not sync-write
 * localStorage on every click (main-thread jank on mobile).
 */
function save(): void {
  if (saveTimer != null) return;
  saveTimer = window.setTimeout(() => {
    saveTimer = null;
    persistNow();
  }, 250);
}

/** Last entry chosen inside a group, or "" when never chosen. */
export function getGroupEntryId(groupId: string): string {
  return load().groups[groupId] || "";
}

/** Remembers the entry that a group's main button should apply next. */
export function setGroupEntryId(groupId: string, entryId: string): void {
  if (!groupId || !entryId) return;
  const state = load();
  if (state.groups[groupId] === entryId) return;
  state.groups[groupId] = entryId;
  save();
}

/** Entry last applied to the engine, or "" on a fresh profile. */
export function getActiveEntryId(): string {
  return load().active;
}

/** Persists the entry that is now driving the engine. */
export function setActiveEntryId(entryId: string): void {
  if (!entryId) return;
  const state = load();
  if (state.active === entryId) return;
  state.active = entryId;
  save();
}
