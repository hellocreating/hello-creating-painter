/**
 * Left tool rail with Aseprite-style flyouts: the main button applies the
 * group's remembered entry, the 13px chevron below it opens the entry grid.
 * The flyout is a fixed-position floating layer so docks / overflow never clip it.
 */

import { toolIconHtml } from "../icons";
import {
  entryOfGroup,
  findGroup,
  getToolGroups,
  resolveActiveEntryId,
  resolveGroupEntryId,
  type ToolEntry,
  type ToolGroup,
} from "./tool-set";

/** Keeps plugin-authored labels from injecting markup. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Clamps a fixed-position offset into the viewport with an 8px gutter. */
function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

/** One rail cell: single-tool button, or main button plus flyout chevron. */
function groupHtml(group: ToolGroup, activeEntryId: string): string {
  const entry = entryOfGroup(group, resolveGroupEntryId(group.id));
  const active = group.entries.some((item) => item.id === activeEntryId) ? " is-active" : "";
  const label = escapeHtml(entry.label);

  if (group.entries.length <= 1) {
    return `<button type="button" class="tool-rail-btn${active}" data-entry="${entry.id}" data-tooltip="${label}" aria-label="${label}">
      ${toolIconHtml(entry)}
    </button>`;
  }

  const groupLabel = escapeHtml(group.label);
  return `<div class="tool-rail-group" data-group="${group.id}">
      <div class="tool-rail-group-cell">
        <button type="button" class="tool-rail-btn tool-rail-group-main${active}" data-entry="${entry.id}" data-group="${group.id}" data-tooltip="${label}" aria-label="${label}">
          ${toolIconHtml(entry)}
        </button>
        <button type="button" class="tool-rail-flyout-toggle" data-group="${group.id}" data-tooltip="展开${groupLabel}" aria-label="展开${groupLabel}" aria-expanded="false">
          <span class="tool-rail-flyout-caret material-symbols-outlined" aria-hidden="true">arrow_drop_down</span>
        </button>
      </div>
    </div>`;
}

/** Rail markup for the left dock; initial state comes from the stored selection. */
export function renderRailHtml(): string {
  const activeEntryId = resolveActiveEntryId();
  return getToolGroups()
    .map((group) => groupHtml(group, activeEntryId))
    .join("");
}

export type ToolRailOptions = {
  mount: HTMLElement;
  /** Called for both main-button clicks and flyout picks. */
  onSelect: (entryId: string) => void;
};

export type ToolRailHandle = {
  /** Repaints main-button icons and the active accent for the given entry. */
  syncActive(activeEntryId: string): void;
  /** Rebuilds the rail after presets are registered at runtime. */
  refresh(): void;
  /** Opens the flyout of a group (no-op for single-tool groups). */
  open(groupId: string): void;
  close(): void;
  destroy(): void;
};

/** Wires rail clicks, flyout lifecycle and viewport-aware positioning. */
export function createToolRail(options: ToolRailOptions): ToolRailHandle {
  const { mount } = options;
  let flyout: HTMLElement | null = null;
  let openWrap: HTMLElement | null = null;
  let openGroupId: string | null = null;
  let reposition: (() => void) | null = null;

  /** Places the flyout beside the rail cell, clamped to the viewport. */
  function positionFlyout(el: HTMLElement, wrap: HTMLElement): void {
    const rect = wrap.getBoundingClientRect();
    el.style.position = "fixed";
    const swapped = document
      .getElementById("collabWorkspace")
      ?.classList.contains("is-sides-swapped");
    const preferredLeft = swapped ? rect.left - el.offsetWidth - 2 : rect.right + 2;
    el.style.left = `${Math.round(
      clamp(preferredLeft, 8, window.innerWidth - el.offsetWidth - 8),
    )}px`;
    // Top-aligned with the rail cell so the list reads as its own column.
    el.style.top = `${Math.round(
      clamp(rect.top, 8, window.innerHeight - el.offsetHeight - 8),
    )}px`;
    el.style.zIndex = "2000";
  }

  /** Closes the flyout, optionally returning focus to its chevron. */
  function closeFlyout(restoreFocus = false): void {
    if (reposition) {
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
      reposition = null;
    }
    const wrap = openWrap;
    const groupId = openGroupId;
    wrap?.classList.remove("is-flyout-open");
    const toggle = groupId
      ? mount.querySelector<HTMLElement>(`.tool-rail-flyout-toggle[data-group="${groupId}"]`)
      : null;
    toggle?.setAttribute("aria-expanded", "false");
    flyout?.remove();
    flyout = null;
    openWrap = null;
    openGroupId = null;
    if (restoreFocus) toggle?.focus();
  }

  /** Builds and shows the entry grid for one group. */
  function openFlyout(groupId: string): void {
    closeFlyout();
    const group = findGroup(groupId);
    if (!group || group.entries.length <= 1) return;
    const wrap = mount.querySelector<HTMLElement>(`.tool-rail-group[data-group="${groupId}"]`);
    if (!wrap) return;

    const activeId = resolveGroupEntryId(groupId);
    const el = document.createElement("div");
    el.className = "tool-rail-flyout is-column";
    el.setAttribute("role", "menu");
    el.setAttribute("aria-label", group.label);

    group.entries.forEach((entry) => {
      el.appendChild(flyoutItem(entry, entry.id === activeId));
    });

    document.body.appendChild(el);
    positionFlyout(el, wrap);
    wrap.classList.add("is-flyout-open");
    const toggle = wrap.querySelector<HTMLElement>(".tool-rail-flyout-toggle");
    toggle?.setAttribute("aria-expanded", "true");

    flyout = el;
    openWrap = wrap;
    openGroupId = groupId;
    reposition = () => positionFlyout(el, wrap);
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);

    const focusTarget =
      el.querySelector<HTMLElement>(".tool-rail-flyout-item.is-active") ||
      el.querySelector<HTMLElement>(".tool-rail-flyout-item");
    focusTarget?.focus();
  }

  /** One selectable grid cell: icon above a 10px label. */
  function flyoutItem(entry: ToolEntry, isActive: boolean): HTMLButtonElement {
    const item = document.createElement("button");
    item.type = "button";
    item.className = `tool-rail-flyout-item has-label${isActive ? " is-active" : ""}`;
    item.dataset.entry = entry.id;
    item.setAttribute("role", "menuitem");
    item.setAttribute("aria-label", entry.label);
    item.setAttribute("data-tooltip", entry.label);
    item.innerHTML = `<span class="tool-rail-flyout-icon-wrap">${toolIconHtml(
      entry,
      "tool-rail-flyout-icon",
    )}</span><span class="tool-rail-flyout-label">${escapeHtml(entry.label)}</span>`;
    item.addEventListener("click", (event) => {
      event.stopPropagation();
      options.onSelect(entry.id);
      closeFlyout(true);
    });
    return item;
  }

  /** Chevron click toggles the matching flyout. */
  function toggleFlyout(groupId: string): void {
    if (openGroupId === groupId) {
      closeFlyout(true);
      return;
    }
    openFlyout(groupId);
  }

  const onMountClick = (event: MouseEvent): void => {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    const toggle = target.closest<HTMLButtonElement>(".tool-rail-flyout-toggle");
    if (toggle?.dataset.group) {
      event.preventDefault();
      toggleFlyout(toggle.dataset.group);
      return;
    }
    const btn = target.closest<HTMLButtonElement>(".tool-rail-btn[data-entry]");
    if (btn?.dataset.entry) {
      closeFlyout();
      options.onSelect(btn.dataset.entry);
    }
  };

  const onDocPointer = (event: PointerEvent): void => {
    if (!flyout) return;
    const target = event.target as Node | null;
    if (!target) return;
    if (flyout.contains(target) || openWrap?.contains(target)) return;
    closeFlyout();
  };

  const onDocKey = (event: KeyboardEvent): void => {
    if (event.key !== "Escape" || !flyout) return;
    event.preventDefault();
    event.stopPropagation();
    closeFlyout(true);
  };

  mount.addEventListener("click", onMountClick);
  document.addEventListener("pointerdown", onDocPointer, true);
  document.addEventListener("keydown", onDocKey, true);

  return {
    syncActive(activeEntryId: string): void {
      mount
        .querySelectorAll<HTMLButtonElement>(".tool-rail-btn[data-group]")
        .forEach((btn) => {
          const groupId = btn.dataset.group;
          if (!groupId) return;
          const group = findGroup(groupId);
          if (!group) return;
          const entry = entryOfGroup(group, resolveGroupEntryId(groupId));
          // syncActive runs on every stroke end, so only touch the DOM when the
          // group's remembered entry actually changed.
          if (btn.dataset.entry !== entry.id) {
            btn.innerHTML = toolIconHtml(entry);
            btn.dataset.entry = entry.id;
            btn.dataset.tooltip = entry.label;
            btn.setAttribute("aria-label", entry.label);
          }
          btn.classList.toggle(
            "is-active",
            group.entries.some((item) => item.id === activeEntryId),
          );
        });
      mount
        .querySelectorAll<HTMLButtonElement>(".tool-rail-btn[data-entry]:not([data-group])")
        .forEach((btn) => {
          btn.classList.toggle("is-active", btn.dataset.entry === activeEntryId);
        });
    },
    open(groupId: string): void {
      openFlyout(groupId);
    },
    /** Rebuilds every cell; custom presets only appear after this. */
    refresh(): void {
      closeFlyout();
      mount.innerHTML = renderRailHtml();
    },
    close(): void {
      closeFlyout();
    },
    destroy(): void {
      closeFlyout();
      mount.removeEventListener("click", onMountClick);
      document.removeEventListener("pointerdown", onDocPointer, true);
      document.removeEventListener("keydown", onDocKey, true);
    },
  };
}
