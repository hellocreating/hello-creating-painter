// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Shared types for the layer strip (Vue) and the board controller.
 * Rows are rendered from a snapshot the host pushes onto the bridge; every
 * intent goes back through `LayerOps` callbacks the host registers.
 */
import type { LayerBlendMode, LayerTagColor } from "@hcp/brush-api";
import type { LayerFilterPayload } from "../engine/core-engine";

export type { LayerFilterPayload };

/** Metadata for the 8 organizational layer color tags (0 = none). */
export const LAYER_TAG_COLORS: ReadonlyArray<{
  id: LayerTagColor;
  label: string;
  cssVar: string | null;
}> = [
  { id: 0, label: "无颜色", cssVar: null },
  { id: 1, label: "红色", cssVar: "var(--ui-tag-red)" },
  { id: 2, label: "橙色", cssVar: "var(--ui-tag-orange)" },
  { id: 3, label: "黄色", cssVar: "var(--ui-tag-yellow)" },
  { id: 4, label: "绿色", cssVar: "var(--ui-tag-green)" },
  { id: 5, label: "青色", cssVar: "var(--ui-tag-cyan)" },
  { id: 6, label: "蓝色", cssVar: "var(--ui-tag-blue)" },
  { id: 7, label: "紫色", cssVar: "var(--ui-tag-purple)" },
];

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
  /** Whether painting/fills preserve existing per-pixel alpha. */
  alphaLock: boolean;
  /** Whether effective alpha is clipped to the nearest non-clipping layer below. */
  clipping: boolean;
  /** Whether fill / magic-wand sample this layer as their boundary reference. */
  reference: boolean;
  /** Organizational color tag (`0` = none, `1..=7` = red..purple). */
  tagColor: LayerTagColor;
  /** Whether this layer is visible on canvas but skipped during all exports. */
  excludeFromExport: boolean;
};

/** Strip-level commands; the properties popover reuses the same union. */
export type LayerAction = "add" | "up" | "down" | "merge" | "clear" | "delete";

/** Engine features the panel may use; false hides the matching controls. */
export type LayerPanelCapabilities = {
  groups: boolean;
  blend: boolean;
  masks: boolean;
};

/** Intents the layer strip & properties popover forward; the board controller owns the effects. */
export type LayerOps = {
  /**
   * A row was picked. `keepOpen` is set when the tap came from the preview or gear
   * (the user is inspecting that layer), so mobile drawers stay expanded.
   */
  select(id: string, keepOpen: boolean): void;
  toggleVisible(id: string): void;
  toggleLock(id: string): void;
  toggleAlphaLock?(id: string): void;
  toggleClipping?(id: string): void;
  toggleReference?(id: string): void;
  toggleExcludeFromExport?(id: string): void;
  setTagColor?(id: string, tag: LayerTagColor): void;
  /** New layer name from the in-place rename field (never called when cancelled). */
  rename(id: string, name: string): void;
  /** Live opacity preview in percent (0..100) while dragging the slider. */
  opacityPreview?(id: string, percent: number): void;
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
  duplicate?(id: string): void;
  fill?(id: string): void;
  flip?(id: string, axis: "horizontal" | "vertical"): void;
  invert?(id: string): void;
  selectAlpha?(id: string): void;
  stampVisible?(): void;
  deleteHidden?(): void;
  /** Merges the current multi-selection into its lowest layer. */
  mergeSelected?(ids: string[]): void;
  filterBegin?(id: string): Promise<boolean>;
  filterPreview?(payload: LayerFilterPayload): void;
  /** Puts the pre-filter pixels back on screen and leaves the session open. */
  filterShowOriginal?(): void;
  filterCommit?(label: string): void;
  filterCancel?(): void;
  action(action: LayerAction): void;
  /**
   * Absolute placement from drag-and-drop. `ids` is one layer, or the roots of
   * a Shift-selection (ancestors omitted when a descendant is also selected).
   * Omitted when the engine has no `insertLayer`, which also disables dragging.
   */
  move?(ids: string[], parentId: string, index: number): void;
};
