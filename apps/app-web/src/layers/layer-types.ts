// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Shared types for the layer strip (Vue) and the board controller.
 * Rows are rendered from a snapshot the host pushes onto the bridge; every
 * intent goes back through `LayerOps` callbacks the host registers.
 */
import type { LayerBlendMode } from "@hcp/brush-api";

export type LayerView = {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  /** 0..1, matching the engine's layer model. */
  opacity: number;
  /** PNG data URL previewing the layer's own pixels; null when unavailable. */
  thumbnail: string | null;
  /** Paint layer or organisational group. */
  kind: "paint" | "group";
  /** Owning group id; empty for root layers. */
  parentId: string;
  blend: LayerBlendMode;
  /** Whether a paintable mask is attached (paint layers only). */
  maskEnabled: boolean;
};

/** Strip-level commands; the secondary menu reuses the same union. */
export type LayerAction = "add" | "up" | "down" | "merge" | "clear" | "delete";

/** Engine features the panel may use; false hides the matching controls. */
export type LayerPanelCapabilities = {
  groups: boolean;
  blend: boolean;
  masks: boolean;
};

/** Intents the layer strip forwards; the board controller owns the effects. */
export type LayerOps = {
  /**
   * A row was picked. `keepOpen` is set when the tap came from the preview
   * (the user is inspecting that layer), so mobile drawers stay expanded.
   */
  select(id: string, keepOpen: boolean): void;
  toggleVisible(id: string): void;
  toggleLock(id: string): void;
  /** New layer name from the in-place rename field (never called when cancelled). */
  rename(id: string, name: string): void;
  /** Committed opacity in percent (0..100) for one layer. */
  opacityCommit(id: string, percent: number): void;
  /** Adds an empty group and selects it. */
  createGroup(): void;
  /** Creates a group and moves this root layer into it (the "wrap" command). */
  wrapInGroup(id: string): void;
  /** Moves a layer out of its group, or dissolves the group when `id` is one. */
  unparent(id: string): void;
  blend(id: string, mode: LayerBlendMode): void;
  toggleMask(id: string): void;
  toggleMaskEditing(id: string): void;
  action(action: LayerAction): void;
  /**
   * Absolute placement from drag-and-drop. `ids` is one layer, or the roots of
   * a Shift-selection (ancestors omitted when a descendant is also selected).
   * Omitted when the engine has no `insertLayer`, which also disables dragging.
   */
  move?(ids: string[], parentId: string, index: number): void;
};
