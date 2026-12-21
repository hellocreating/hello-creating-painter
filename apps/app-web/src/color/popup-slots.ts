// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Desktop radial-palette slots.
 *
 * A slot is either a tool group, which keeps showing that group's last tool,
 * or one brush entry. Phones and tablets do not read this list. Missing or
 * broken storage falls back to the seven non-view groups.
 */

import { ref } from "vue";
import { entryOfGroup, findEntry, findGroup, getToolGroups, type ToolEntry } from "../tools/tool-set";

const STORAGE_KEY = "hcp-popup-slots-v1";
const STORAGE_FORMAT = "hcp-popup-slots";
const STORAGE_VERSION = 1;

/** Fewest slots the wheel can keep. */
export const POPUP_SLOT_MIN = 1;
/** Most slots the wheel can keep before the ring gets cramped. */
export const POPUP_SLOT_MAX = 10;

/** One wheel slot: a remembered group tool, or one fixed brush. */
export type PopupSlot =
  | { kind: "group"; groupId: string }
  | { kind: "entry"; entryId: string };

/** A slot ready to draw and click. */
export type ResolvedPopupSlot = {
  entry: ToolEntry;
  entryId: string;
};

/** Choices the slot editor lists, split into tool groups and brushes. */
export type PopupSlotChoices = {
  tools: { kind: "group"; groupId: string; label: string }[];
  brushes: { kind: "entry"; entryId: string; label: string }[];
};

/** The seven non-view groups, in the same order the wheel used before. */
export function defaultPopupSlots(): PopupSlot[] {
  return getToolGroups()
    .filter((group) => group.id !== "view")
    .map((group) => ({ kind: "group" as const, groupId: group.id }));
}

/** True when this slot still points at a group or brush the wheel can open. */
function isKnownSlot(slot: PopupSlot): boolean {
  if (slot.kind === "group") {
    const group = findGroup(slot.groupId);
    return Boolean(group && group.id !== "view");
  }
  const group = findGroup("brush");
  return Boolean(group?.entries.some((entry) => entry.id === slot.entryId) && findEntry(slot.entryId));
}

/** Drops unknown slots, later copies of the same function, and lists outside the allowed count. */
function sanitizeSlots(raw: unknown): PopupSlot[] | null {
  if (!Array.isArray(raw)) return null;
  const slots: PopupSlot[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const record = item as { kind?: unknown; groupId?: unknown; entryId?: unknown };
    let slot: PopupSlot | null = null;
    if (record.kind === "group" && typeof record.groupId === "string") {
      slot = { kind: "group", groupId: record.groupId };
    } else if (record.kind === "entry" && typeof record.entryId === "string") {
      slot = { kind: "entry", entryId: record.entryId };
    }
    if (!slot || !isKnownSlot(slot)) continue;
    const key = popupSlotValue(slot);
    if (seen.has(key)) continue;
    seen.add(key);
    slots.push(slot);
  }
  if (slots.length > POPUP_SLOT_MAX) slots.length = POPUP_SLOT_MAX;
  if (slots.length < POPUP_SLOT_MIN) return null;
  return slots;
}

/** Reads the saved slot list, or the default seven groups. */
function loadPopupSlots(): PopupSlot[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultPopupSlots();
    const parsed = JSON.parse(raw) as { format?: unknown; version?: unknown; slots?: unknown };
    if (parsed.format !== STORAGE_FORMAT || parsed.version !== STORAGE_VERSION) return defaultPopupSlots();
    const slots = sanitizeSlots(parsed.slots) ?? defaultPopupSlots();
    if (Array.isArray(parsed.slots) && parsed.slots.length !== slots.length) savePopupSlots(slots);
    return slots;
  } catch {
    return defaultPopupSlots();
  }
}

/** Writes the current slot list. Private mode keeps the in-memory list. */
function savePopupSlots(slots: PopupSlot[]): void {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ format: STORAGE_FORMAT, version: STORAGE_VERSION, slots }),
    );
  } catch {
    // Private mode / quota: the wheel still follows the in-memory list.
  }
}

/** Live slot list. Settings edits and the desktop wheel share this ref. */
export const popupSlots = ref<PopupSlot[]>(loadPopupSlots());

/** Replaces the live list and stores it. Invalid lists are ignored. */
export function setPopupSlots(slots: PopupSlot[]): void {
  const next = sanitizeSlots(slots);
  if (!next) return;
  popupSlots.value = next;
  savePopupSlots(next);
}

/** Restores the seven group slots and stores that default. */
export function resetPopupSlots(): void {
  const next = defaultPopupSlots();
  popupSlots.value = next;
  savePopupSlots(next);
}

/** True when another slot already uses this tool group or brush. */
export function popupSlotTaken(slot: PopupSlot, exceptIndex = -1): boolean {
  const value = popupSlotValue(slot);
  return popupSlots.value.some((item, index) => index !== exceptIndex && popupSlotValue(item) === value);
}

/** Replaces one slot when the new content is known, the index exists, and no other slot already uses it. */
export function replacePopupSlot(index: number, slot: PopupSlot): boolean {
  if (index < 0 || index >= popupSlots.value.length || !isKnownSlot(slot)) return false;
  if (popupSlotTaken(slot, index)) return false;
  const next = popupSlots.value.map((item, itemIndex) => (itemIndex === index ? slot : item));
  setPopupSlots(next);
  return true;
}

/** Moves the slot at `from` to `to`, shifting the slots between them. */
export function reorderPopupSlot(from: number, to: number): void {
  if (from === to) return;
  if (from < 0 || to < 0 || from >= popupSlots.value.length || to >= popupSlots.value.length) return;
  const next = popupSlots.value.slice();
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  setPopupSlots(next);
}

/** Removes one slot unless only the minimum remains. */
export function removePopupSlot(index: number): void {
  if (popupSlots.value.length <= POPUP_SLOT_MIN) return;
  if (index < 0 || index >= popupSlots.value.length) return;
  setPopupSlots(popupSlots.value.filter((_, itemIndex) => itemIndex !== index));
}

/** First tool group or brush that is not already bound to a slot. */
function firstFreePopupSlot(): PopupSlot | null {
  const choices = listPopupSlotChoices();
  for (const tool of choices.tools) {
    const slot: PopupSlot = { kind: "group", groupId: tool.groupId };
    if (!popupSlotTaken(slot)) return slot;
  }
  for (const brush of choices.brushes) {
    const slot: PopupSlot = { kind: "entry", entryId: brush.entryId };
    if (!popupSlotTaken(slot)) return slot;
  }
  return null;
}

/** Appends one unused function when the list is still under the maximum. */
export function addPopupSlot(): boolean {
  if (popupSlots.value.length >= POPUP_SLOT_MAX) return false;
  const slot = firstFreePopupSlot();
  if (!slot) return false;
  setPopupSlots([...popupSlots.value, slot]);
  return true;
}

/** Tool groups and every current brush, including brushes imported later. */
export function listPopupSlotChoices(): PopupSlotChoices {
  const tools = getToolGroups()
    .filter((group) => group.id !== "view")
    .map((group) => ({ kind: "group" as const, groupId: group.id, label: group.label }));
  const brushes = (findGroup("brush")?.entries ?? []).map((entry) => ({
    kind: "entry" as const,
    entryId: entry.id,
    label: entry.label,
  }));
  return { tools, brushes };
}

/**
 * Turns saved slots into the entry each sector shows and selects.
 * Group slots follow `groupEntries`. Missing ids are skipped; an empty
 * result falls back to the default seven groups.
 */
export function resolvePopupSlots(groupEntries: Record<string, string>): ResolvedPopupSlot[] {
  const resolved: ResolvedPopupSlot[] = [];
  for (const slot of popupSlots.value) {
    if (slot.kind === "group") {
      const group = findGroup(slot.groupId);
      if (!group || group.id === "view") continue;
      const entry = entryOfGroup(group, groupEntries[group.id]);
      resolved.push({ entry, entryId: entry.id });
      continue;
    }
    const entry = findEntry(slot.entryId);
    if (!entry || !isKnownSlot(slot)) continue;
    resolved.push({ entry, entryId: entry.id });
  }
  if (resolved.length) return resolved;
  return defaultPopupSlots().flatMap((slot) => {
    if (slot.kind !== "group") return [];
    const group = findGroup(slot.groupId);
    if (!group) return [];
    const entry = entryOfGroup(group, groupEntries[group.id]);
    return [{ entry, entryId: entry.id }];
  });
}

/** Stable select value for one slot. */
export function popupSlotValue(slot: PopupSlot): string {
  return slot.kind === "group" ? `group:${slot.groupId}` : `entry:${slot.entryId}`;
}

/** Parses a select value back into a slot, or null when it is unknown. */
export function popupSlotFromValue(value: string): PopupSlot | null {
  if (value.startsWith("group:")) {
    const slot: PopupSlot = { kind: "group", groupId: value.slice("group:".length) };
    return isKnownSlot(slot) ? slot : null;
  }
  if (value.startsWith("entry:")) {
    const slot: PopupSlot = { kind: "entry", entryId: value.slice("entry:".length) };
    return isKnownSlot(slot) ? slot : null;
  }
  return null;
}
