// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

import type { ComputedRef, Ref } from "vue";
import { setScaledDragImage } from "../shell-scale";
import {
  addFavoriteBrush,
  isBuiltinBrushCategory,
  moveBrushCategory,
  moveBrushInCategory,
  setBrushInCustomCategory,
} from "./brush-library-store";

export type BrushLibraryDragKind = "category" | "brush";
export type CategoryDropTarget = { id: string; mode: "before" | "after" | "into" };
export type BrushDropTarget = { id: string; after: boolean };

/** Computes the target ID to insert before, or `null` to append at the end. */
export function insertBeforeAnchor(ids: string[], targetId: string, after: boolean): string | null {
  if (!after) return targetId;
  const idx = ids.indexOf(targetId);
  return idx >= 0 ? (ids[idx + 1] ?? null) : null;
}

/** Manages HTML5 drag-and-drop reordering and drop commits for `BrushLibrary.vue`. */
export function createBrushLibraryDrag(options: {
  dragKind: Ref<BrushLibraryDragKind | null>;
  draggingId: Ref<string | null>;
  catDrop: Ref<CategoryDropTarget | null>;
  brushDrop: Ref<BrushDropTarget | null>;
  categoryId: Ref<string>;
  exportMode: Ref<boolean>;
  preferTouchReorder: Ref<boolean>;
  canReorderBrushes: ComputedRef<boolean>;
  displayedCategoryIds: ComputedRef<string[]>;
  visibleEntryIds: ComputedRef<string[]>;
  canDropBrushIntoCategory: (catId: string) => boolean;
}) {
  const {
    dragKind,
    draggingId,
    catDrop,
    brushDrop,
    categoryId,
    exportMode,
    preferTouchReorder,
    canReorderBrushes,
    displayedCategoryIds,
    visibleEntryIds,
    canDropBrushIntoCategory,
  } = options;

  function commitDrop(): void {
    const kind = dragKind.value;
    const dragged = draggingId.value;
    const cTarget = catDrop.value;
    const bTarget = brushDrop.value;
    dragKind.value = null;
    draggingId.value = null;
    catDrop.value = null;
    brushDrop.value = null;
    if (!kind || !dragged) return;

    if (kind === "category" && cTarget && cTarget.mode !== "into" && cTarget.id !== dragged) {
      moveBrushCategory(
        dragged,
        insertBeforeAnchor(displayedCategoryIds.value, cTarget.id, cTarget.mode === "after"),
      );
      return;
    }

    if (kind === "brush") {
      if (cTarget && cTarget.mode === "into") {
        if (cTarget.id === "favorites") {
          addFavoriteBrush(dragged);
        } else if (!isBuiltinBrushCategory(cTarget.id)) {
          setBrushInCustomCategory(cTarget.id, dragged, true);
        }
        return;
      }
      if (bTarget && bTarget.id !== dragged && canReorderBrushes.value) {
        moveBrushInCategory(
          categoryId.value,
          dragged,
          insertBeforeAnchor(visibleEntryIds.value, bTarget.id, bTarget.after),
          visibleEntryIds.value,
        );
      }
    }
  }

  function onCategoryDragStart(catId: string, event: DragEvent): void {
    if (exportMode.value || preferTouchReorder.value) {
      event.preventDefault();
      return;
    }
    dragKind.value = "category";
    draggingId.value = catId;
    catDrop.value = null;
    brushDrop.value = null;
    event.dataTransfer?.setData("text/plain", `cat:${catId}`);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
    if (event.currentTarget instanceof HTMLElement) {
      setScaledDragImage(event, event.currentTarget);
    }
  }

  function onBrushDragStart(entryId: string, event: DragEvent): void {
    if (!canReorderBrushes.value || preferTouchReorder.value) {
      event.preventDefault();
      return;
    }
    dragKind.value = "brush";
    draggingId.value = entryId;
    catDrop.value = null;
    brushDrop.value = null;
    event.dataTransfer?.setData("text/plain", `brush:${entryId}`);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
    if (event.currentTarget instanceof HTMLElement) {
      setScaledDragImage(event, event.currentTarget);
    }
  }

  function onCategoryDragOver(catId: string, event: DragEvent): void {
    if (!draggingId.value) return;
    if (dragKind.value === "category") {
      if (catId === draggingId.value) return;
      event.preventDefault();
      const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
      const after = event.clientY > rect.top + rect.height / 2;
      catDrop.value = { id: catId, mode: after ? "after" : "before" };
      brushDrop.value = null;
      return;
    }
    if (dragKind.value === "brush" && canDropBrushIntoCategory(catId)) {
      event.preventDefault();
      catDrop.value = { id: catId, mode: "into" };
      brushDrop.value = null;
    }
  }

  function onCategoryDragLeave(catId: string): void {
    if (catDrop.value?.id === catId) catDrop.value = null;
  }

  function onCategoryDrop(catId: string, event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    if (!catDrop.value || catDrop.value.id !== catId) return;
    commitDrop();
  }

  function onBrushDragOver(entryId: string, event: DragEvent): void {
    if (dragKind.value !== "brush" || !draggingId.value || !canReorderBrushes.value) return;
    if (entryId === draggingId.value) return;
    event.preventDefault();
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const after = event.clientY > rect.top + rect.height / 2;
    brushDrop.value = { id: entryId, after };
    catDrop.value = null;
  }

  function onBrushDragLeave(entryId: string): void {
    if (brushDrop.value?.id === entryId) brushDrop.value = null;
  }

  function onBrushDrop(entryId: string, event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    if (!brushDrop.value || brushDrop.value.id !== entryId) return;
    commitDrop();
  }

  function onDragEnd(): void {
    dragKind.value = null;
    draggingId.value = null;
    catDrop.value = null;
    brushDrop.value = null;
  }

  return {
    commitDrop,
    onBrushDragLeave,
    onBrushDragOver,
    onBrushDragStart,
    onBrushDrop,
    onCategoryDragLeave,
    onCategoryDragOver,
    onCategoryDragStart,
    onCategoryDrop,
    onDragEnd,
  };
}
