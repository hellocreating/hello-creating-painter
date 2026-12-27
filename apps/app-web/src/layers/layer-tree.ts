// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

import { LAYER_BLEND_MODES, type LayerBlendMode, type LayerTagColor } from "@hcp/brush-api";
import { LAYER_TAG_COLORS, type LayerView } from "./layer-types";

/** Chinese label for a blend mode; unknown values fall back to 正常. */
export function blendLabel(mode: LayerBlendMode): string {
  return LAYER_BLEND_MODES.find((item) => item.id === mode)?.label ?? "正常";
}

/** CSS variable for a layer's organizational color tag, or null when untagged. */
export function tagColorCss(tag: LayerTagColor): string | null {
  return LAYER_TAG_COLORS.find((item) => item.id === tag)?.cssVar ?? null;
}

/** Children of one parent in the order the engine reports them (bottom → top). */
export function groupChildrenByParent(views: LayerView[]): Map<string, LayerView[]> {
  const map = new Map<string, LayerView[]>();
  for (const view of views) {
    const key = view.parentId || "";
    const bucket = map.get(key);
    if (bucket) bucket.push(view);
    else map.set(key, [view]);
  }
  return map;
}

/** Visible rows top → bottom, expanding groups unless they are folded. */
export function flattenDisplayRows(
  views: LayerView[],
  collapsed: ReadonlySet<string>,
): Array<{ view: LayerView; depth: number }> {
  const byParent = groupChildrenByParent(views);
  const out: Array<{ view: LayerView; depth: number }> = [];
  const walk = (parentId: string, depth: number): void => {
    const children = (byParent.get(parentId) || []).slice().reverse();
    for (const view of children) {
      out.push({ view, depth });
      if (view.kind === "group" && !collapsed.has(view.id)) walk(view.id, depth + 1);
    }
  };
  walk("", 0);
  return out;
}

/** Direct children of one parent, bottom → top, from the current snapshot. */
export function siblingsOfLayer(views: LayerView[], parentId: string): LayerView[] {
  return views.filter((view) => (view.parentId || "") === (parentId || ""));
}

/** Ancestor ids of a layer, used to forbid dropping a group into itself. */
export function layerAncestorIds(views: LayerView[], id: string): string[] {
  const byId = new Map(views.map((view) => [view.id, view]));
  const out: string[] = [];
  let current = byId.get(id);
  while (current?.parentId) {
    out.push(current.parentId);
    current = byId.get(current.parentId);
  }
  return out;
}

/**
 * Selected layers whose ancestor is not also selected.
 * Moving a group already moves its children, so those children stay out.
 */
export function layerSelectionRoots(views: LayerView[], ids: Iterable<string>): string[] {
  const picked = new Set(ids);
  return views
    .filter((view) => picked.has(view.id))
    .filter((view) => !layerAncestorIds(views, view.id).some((ancestor) => picked.has(ancestor)))
    .map((view) => view.id);
}
