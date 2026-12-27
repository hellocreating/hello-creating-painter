// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Mobile / tablet toolbar placement preference (`left` rail vs Procreate-style
 * `top` bar) and horizontal item flow direction (`ltr` / `rtl`) for top mode.
 *
 * Only applies when `<html data-chrome="float">`; desktop dock chrome ignores
 * and clears these attributes so its future Krita-style layout stays separate.
 */

export type ToolbarPlacement = "left" | "top";
export type TopToolbarDirection = "ltr" | "rtl";

export type ToolbarLayoutState = {
  placement: ToolbarPlacement;
  topDirection: TopToolbarDirection;
};

const STORAGE_KEY = "hcp-toolbar-layout-v1";

const DEFAULT_STATE: ToolbarLayoutState = {
  placement: "left",
  topDirection: "rtl",
};

/** Validates raw persisted data and falls back to defaults for unknown values. */
function sanitize(raw: unknown): ToolbarLayoutState {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_STATE };
  const record = raw as { placement?: unknown; topDirection?: unknown };
  const placement: ToolbarPlacement = record.placement === "top" ? "top" : "left";
  const topDirection: TopToolbarDirection = record.topDirection === "ltr" ? "ltr" : "rtl";
  return { placement, topDirection };
}

/** Reads the saved toolbar layout from localStorage. */
export function loadToolbarLayout(): ToolbarLayoutState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STATE };
    return sanitize(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_STATE };
  }
}

/** Persists toolbar layout preferences in localStorage. */
export function saveToolbarLayout(state: ToolbarLayoutState): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Private browsing keeps the preference in memory for this session.
  }
}

/** Writes or clears `data-toolbar` and `data-toolbar-dir` on `<html>`. */
export function applyToolbarLayout(state: ToolbarLayoutState): void {
  const root = document.documentElement;
  if (root.dataset.chrome !== "float") {
    delete root.dataset.toolbar;
    delete root.dataset.toolbarDir;
    return;
  }
  if (root.dataset.toolbar !== state.placement) {
    root.dataset.toolbar = state.placement;
  }
  if (root.dataset.toolbarDir !== state.topDirection) {
    root.dataset.toolbarDir = state.topDirection;
  }
}
