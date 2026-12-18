// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Still-image dock collapse. The right panel folds to a strip, and that choice
 * is remembered for the still studio only. The left tool rail stays open.
 */

import { iconHtml } from "../icons";

const STORAGE_KEY = "hcp-studio-still";

type StillStudio = {
  rightCollapsed: boolean;
};

/** Reads the remembered right-dock fold, or the dock open. */
function readStudio(): StillStudio {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { rightCollapsed: false };
    const parsed = JSON.parse(raw) as Partial<StillStudio>;
    return { rightCollapsed: parsed.rightCollapsed === true };
  } catch {
    return { rightCollapsed: false };
  }
}

/** Persists the fold. Private mode keeps it only on the element. */
function writeStudio(state: StillStudio): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // The attributes still apply for this session.
  }
}

/** Updates the right collapse button so its label matches the fold it will reveal. */
function syncButton(button: HTMLButtonElement | null, collapsed: boolean): void {
  if (!button) return;
  const label = collapsed ? "展开右栏" : "收起右栏";
  button.setAttribute("aria-label", label);
  button.title = label;
  button.setAttribute("aria-expanded", collapsed ? "false" : "true");
  const icon = button.querySelector(".dock-collapse-icon");
  if (icon) icon.innerHTML = iconHtml(collapsed ? "chevron_left" : "chevron_right");
}

/** Writes the attributes the workspace grid reads, and refreshes the right button. */
function applyStudio(workspace: HTMLElement, state: StillStudio): void {
  // A remembered left fold would hide the tools with no button left to reopen them.
  workspace.dataset.dockLeft = "open";
  workspace.dataset.dockRight = state.rightCollapsed ? "collapsed" : "open";
  syncButton(
    workspace.querySelector<HTMLButtonElement>('[data-dock-collapse="right"]'),
    state.rightCollapsed,
  );
}

/** Stage box before a fold, so the host can keep the paper on the same screen pixels. */
export type DockToggleBefore = {
  stage: DOMRect;
};

/** Reads the canvas stage box used to compensate pan after a dock fold. */
function readStageBox(workspace: HTMLElement): DOMRect {
  const stage = workspace.querySelector<HTMLElement>("#dockCenter");
  return (stage ?? workspace).getBoundingClientRect();
}

/**
 * Applies the remembered fold and toggles it from the dock buttons.
 * `onToggle` receives the pre-fold stage rect so the canvas can stay screen-fixed.
 */
export function mountDockCollapse(
  workspace: HTMLElement,
  onToggle: (before: DockToggleBefore) => void,
): () => void {
  let state = readStudio();
  applyStudio(workspace, state);

  /** Flips the dock named on the clicked button and asks the host to relayout. */
  const onClick = (event: MouseEvent): void => {
    const button = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>(
      "[data-dock-collapse]",
    );
    if (!button || !workspace.contains(button)) return;
    const side = button.dataset.dockCollapse;
    if (side === "right") state = { ...state, rightCollapsed: !state.rightCollapsed };
    else return;
    const before = { stage: readStageBox(workspace) };
    writeStudio(state);
    applyStudio(workspace, state);
    onToggle(before);
  };

  workspace.addEventListener("click", onClick);
  return () => {
    workspace.removeEventListener("click", onClick);
  };
}
