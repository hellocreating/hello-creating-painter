// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Persistent state for the Brush Library:
 * - Favorite brushes (top-right star on cards + `收藏` category)
 * - User-created custom categories (create, rename, delete, assign brushes)
 * - Built-in category visibility (built-ins can ONLY be hidden, never deleted)
 * - Drag-and-drop ordering of categories and of brushes within each category
 */

import { reactive } from "vue";
import { BUILTIN_BRUSH_CATEGORIES } from "./tool-set";

const STORAGE_KEY = "hcp-brush-library-v1";

export type CustomBrushCategory = {
  id: string;
  label: string;
  brushIds: string[];
};

export type BrushLibraryStoreState = {
  favorites: string[];
  categoryOrder: string[];
  hiddenCategoryIds: string[];
  customCategories: CustomBrushCategory[];
  brushOrders: Record<string, string[]>;
};

const BUILTIN_IDS = new Set([
  ...BUILTIN_BRUSH_CATEGORIES.map((c) => c.id),
  "imported",
]);

function uniqueStrings(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === "string") {
      const s = item.trim();
      if (s && !seen.has(s)) {
        seen.add(s);
        out.push(s);
      }
    }
  }
  return out;
}

function sanitizeState(raw: unknown): BrushLibraryStoreState {
  const src = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const favorites = uniqueStrings(src.favorites);

  const customCategories: CustomBrushCategory[] = [];
  const customIdSet = new Set<string>();
  if (Array.isArray(src.customCategories)) {
    for (const item of src.customCategories) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const id = typeof rec.id === "string" ? rec.id.trim() : "";
      const label = typeof rec.label === "string" ? rec.label.trim() : "";
      if (!id || !label || BUILTIN_IDS.has(id) || customIdSet.has(id)) continue;
      customIdSet.add(id);
      customCategories.push({
        id,
        label,
        brushIds: uniqueStrings(rec.brushIds),
      });
    }
  }

  const validCatIds = new Set<string>([
    ...BUILTIN_BRUSH_CATEGORIES.map((c) => c.id),
    "imported",
    ...customIdSet,
  ]);

  const categoryOrder: string[] = [];
  for (const id of uniqueStrings(src.categoryOrder)) {
    if (validCatIds.has(id) && !categoryOrder.includes(id)) {
      categoryOrder.push(id);
    }
  }
  for (const builtin of BUILTIN_BRUSH_CATEGORIES) {
    if (!categoryOrder.includes(builtin.id)) {
      categoryOrder.push(builtin.id);
    }
  }
  for (const custom of customCategories) {
    if (!categoryOrder.includes(custom.id)) {
      categoryOrder.push(custom.id);
    }
  }
  if (!categoryOrder.includes("imported")) {
    categoryOrder.push("imported");
  }

  // Only built-in categories can be hidden; keep at least one core built-in visible.
  const hiddenRaw = uniqueStrings(src.hiddenCategoryIds).filter((id) => BUILTIN_IDS.has(id));
  const coreVisibleCount = BUILTIN_BRUSH_CATEGORIES.filter((c) => !hiddenRaw.includes(c.id)).length;
  const hiddenCategoryIds =
    coreVisibleCount === 0 && customCategories.length === 0
      ? hiddenRaw.filter((id) => id !== "all")
      : hiddenRaw;

  const brushOrders: Record<string, string[]> = {};
  if (src.brushOrders && typeof src.brushOrders === "object") {
    for (const [k, v] of Object.entries(src.brushOrders as Record<string, unknown>)) {
      const list = uniqueStrings(v);
      if (list.length > 0) brushOrders[k] = list;
    }
  }

  return {
    favorites,
    categoryOrder,
    hiddenCategoryIds,
    customCategories,
    brushOrders,
  };
}

function loadInitial(): BrushLibraryStoreState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return sanitizeState({});
    return sanitizeState(JSON.parse(raw));
  } catch {
    return sanitizeState({});
  }
}

export const brushLibraryStore = reactive<BrushLibraryStoreState>(loadInitial());

let saveTimer: number | null = null;

function persistNow(): void {
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        favorites: brushLibraryStore.favorites,
        categoryOrder: brushLibraryStore.categoryOrder,
        hiddenCategoryIds: brushLibraryStore.hiddenCategoryIds,
        customCategories: brushLibraryStore.customCategories,
        brushOrders: brushLibraryStore.brushOrders,
      }),
    );
  } catch {
    // Private mode / quota exceeded keeps in-memory state for this session.
  }
}

function scheduleSave(): void {
  if (saveTimer !== null) return;
  saveTimer = window.setTimeout(() => {
    saveTimer = null;
    persistNow();
  }, 120);
}

/** True when `catId` is a built-in category (cannot be deleted, only hidden). */
export function isBuiltinBrushCategory(catId: string): boolean {
  return BUILTIN_IDS.has(catId);
}

/** True when `entryId` is starred as a favorite brush. */
export function isFavoriteBrush(entryId: string): boolean {
  return brushLibraryStore.favorites.includes(entryId);
}

/** Toggles favorite status of `entryId` and syncs the `favorites` order list. */
export function toggleFavoriteBrush(entryId: string): boolean {
  if (!entryId) return false;
  const idx = brushLibraryStore.favorites.indexOf(entryId);
  if (idx >= 0) {
    brushLibraryStore.favorites.splice(idx, 1);
    if (brushLibraryStore.brushOrders.favorites) {
      brushLibraryStore.brushOrders.favorites = brushLibraryStore.brushOrders.favorites.filter(
        (id) => id !== entryId,
      );
    }
    persistNow();
    return false;
  }
  brushLibraryStore.favorites.push(entryId);
  const favOrder = brushLibraryStore.brushOrders.favorites;
  if (favOrder && !favOrder.includes(entryId)) {
    favOrder.push(entryId);
  }
  persistNow();
  return true;
}

/** Adds `entryId` to favorites if not already starred. */
export function addFavoriteBrush(entryId: string): void {
  if (!entryId || isFavoriteBrush(entryId)) return;
  toggleFavoriteBrush(entryId);
}

/** Hides or shows a built-in category; refuses to hide the last visible category. */
export function setBrushCategoryHidden(catId: string, hidden: boolean): boolean {
  if (!isBuiltinBrushCategory(catId)) return false;
  if (!hidden) {
    const idx = brushLibraryStore.hiddenCategoryIds.indexOf(catId);
    if (idx >= 0) {
      brushLibraryStore.hiddenCategoryIds.splice(idx, 1);
      persistNow();
    }
    return true;
  }
  if (brushLibraryStore.hiddenCategoryIds.includes(catId)) return true;

  // Ensure at least one visible category remains.
  const remainingBuiltins = BUILTIN_BRUSH_CATEGORIES.filter(
    (c) => c.id !== catId && !brushLibraryStore.hiddenCategoryIds.includes(c.id),
  );
  if (remainingBuiltins.length === 0 && brushLibraryStore.customCategories.length === 0) {
    return false;
  }
  brushLibraryStore.hiddenCategoryIds.push(catId);
  persistNow();
  return true;
}

/** Validates a category name for creation or rename. Returns an error message or null. */
export function validateBrushCategoryName(name: string, ignoreCatId?: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "请输入分类名称";
  if (trimmed.length > 16) return "分类名称最多 16 个字符";
  for (const builtin of BUILTIN_BRUSH_CATEGORIES) {
    if (builtin.id !== ignoreCatId && builtin.label === trimmed) {
      return "与默认分类重名";
    }
  }
  if (trimmed === "导入" && ignoreCatId !== "imported") return "与默认分类重名";
  for (const custom of brushLibraryStore.customCategories) {
    if (custom.id !== ignoreCatId && custom.label === trimmed) {
      return "已存在同名分类";
    }
  }
  return null;
}

/** Creates a new user category and appends it to the ordered nav list. */
export function createBrushCategory(label: string, initialBrushIds: string[] = []): CustomBrushCategory | null {
  const trimmed = label.trim();
  if (validateBrushCategoryName(trimmed)) return null;
  const id = `user.${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const cat: CustomBrushCategory = {
    id,
    label: trimmed,
    brushIds: uniqueStrings(initialBrushIds),
  };
  brushLibraryStore.customCategories.push(cat);
  // Insert right before `imported` (or at the end).
  const impIdx = brushLibraryStore.categoryOrder.indexOf("imported");
  if (impIdx >= 0) {
    brushLibraryStore.categoryOrder.splice(impIdx, 0, id);
  } else {
    brushLibraryStore.categoryOrder.push(id);
  }
  persistNow();
  return cat;
}

/** Renames a user-created category. Built-in categories cannot be renamed. */
export function renameBrushCategory(catId: string, nextLabel: string): boolean {
  if (isBuiltinBrushCategory(catId)) return false;
  const trimmed = nextLabel.trim();
  if (validateBrushCategoryName(trimmed, catId)) return false;
  const target = brushLibraryStore.customCategories.find((c) => c.id === catId);
  if (!target) return false;
  target.label = trimmed;
  persistNow();
  return true;
}

/** Deletes a user-created category. Built-in categories can NEVER be deleted. */
export function deleteBrushCategory(catId: string): boolean {
  if (isBuiltinBrushCategory(catId)) return false;
  const idx = brushLibraryStore.customCategories.findIndex((c) => c.id === catId);
  if (idx < 0) return false;
  brushLibraryStore.customCategories.splice(idx, 1);
  brushLibraryStore.categoryOrder = brushLibraryStore.categoryOrder.filter((id) => id !== catId);
  delete brushLibraryStore.brushOrders[catId];
  persistNow();
  return true;
}

/** Checks whether `entryId` belongs to a user-created category `catId`. */
export function isBrushInCustomCategory(catId: string, entryId: string): boolean {
  const cat = brushLibraryStore.customCategories.find((c) => c.id === catId);
  return Boolean(cat?.brushIds.includes(entryId));
}

/** Adds or removes `entryId` in a user-created category `catId`. */
export function setBrushInCustomCategory(catId: string, entryId: string, present: boolean): boolean {
  const cat = brushLibraryStore.customCategories.find((c) => c.id === catId);
  if (!cat || !entryId) return false;
  const has = cat.brushIds.includes(entryId);
  if (present && !has) {
    cat.brushIds.push(entryId);
    const ord = brushLibraryStore.brushOrders[catId];
    if (ord && !ord.includes(entryId)) ord.push(entryId);
    persistNow();
  } else if (!present && has) {
    cat.brushIds = cat.brushIds.filter((id) => id !== entryId);
    if (brushLibraryStore.brushOrders[catId]) {
      brushLibraryStore.brushOrders[catId] = brushLibraryStore.brushOrders[catId].filter(
        (id) => id !== entryId,
      );
    }
    persistNow();
  }
  return true;
}

/** Reorders `draggedCatId` to sit just before `beforeCatId` (`null` = append at end). */
export function moveBrushCategory(draggedCatId: string, beforeCatId: string | null): void {
  if (!draggedCatId || draggedCatId === beforeCatId) return;
  const next = brushLibraryStore.categoryOrder.filter((id) => id !== draggedCatId);
  if (!beforeCatId) {
    next.push(draggedCatId);
  } else {
    const idx = next.indexOf(beforeCatId);
    next.splice(idx < 0 ? next.length : idx, 0, draggedCatId);
  }
  brushLibraryStore.categoryOrder = next;
  persistNow();
}

/** Sorts `entryIds` according to any persisted custom order for `catId`. */
export function sortBrushesForCategory<T extends { id: string }>(catId: string, entries: T[]): T[] {
  const saved = brushLibraryStore.brushOrders[catId];
  if (!saved || saved.length === 0) return entries;
  const rank = new Map<string, number>();
  saved.forEach((id, i) => rank.set(id, i));
  return [...entries].sort((a, b) => {
    const ra = rank.get(a.id);
    const rb = rank.get(b.id);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return 0;
  });
}

/**
 * Reorders `draggedEntryId` inside `catId` before `beforeEntryId` (`null` = end),
 * using `currentIds` as the baseline visible list in that category.
 */
export function moveBrushInCategory(
  catId: string,
  draggedEntryId: string,
  beforeEntryId: string | null,
  currentIds: string[],
): void {
  if (!catId || !draggedEntryId || draggedEntryId === beforeEntryId) return;
  const base = uniqueStrings([
    ...currentIds,
    ...(brushLibraryStore.brushOrders[catId] ?? []),
  ]).filter((id) => currentIds.includes(id));
  const without = base.filter((id) => id !== draggedEntryId);
  if (!beforeEntryId) {
    without.push(draggedEntryId);
  } else {
    const idx = without.indexOf(beforeEntryId);
    without.splice(idx < 0 ? without.length : idx, 0, draggedEntryId);
  }
  brushLibraryStore.brushOrders[catId] = without;
  if (catId === "favorites") {
    const rest = brushLibraryStore.favorites.filter((id) => !without.includes(id));
    brushLibraryStore.favorites = [...without, ...rest];
  } else {
    const custom = brushLibraryStore.customCategories.find((c) => c.id === catId);
    if (custom) {
      const rest = custom.brushIds.filter((id) => !without.includes(id));
      custom.brushIds = [...without, ...rest];
    }
  }
  scheduleSave();
  persistNow();
}
