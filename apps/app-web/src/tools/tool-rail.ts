/**
 * Left tool rail. The first click on a group applies its remembered entry.
 * A second click on the group that is already current opens the entry grid.
 * The flyout is a fixed-position floating layer so docks never clip it.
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

/**
 * One rail cell. Groups with several entries get a corner mark; the whole
 * button is the hit target, and a second click opens the flyout.
 */
function groupHtml(group: ToolGroup, activeEntryId: string): string {
  const entry = entryOfGroup(group, resolveGroupEntryId(group.id));
  const active = group.entries.some((item) => item.id === activeEntryId) ? " is-active" : "";
  const label = escapeHtml(entry.label);

  if (group.entries.length <= 1) {
    return `<button type="button" class="tool-rail-btn${active}" data-entry="${entry.id}" data-tooltip="${label}" aria-label="${label}">
      ${toolIconHtml(entry)}
    </button>`;
  }

  return `<div class="tool-rail-group" data-group="${group.id}">
      <button type="button" class="tool-rail-btn tool-rail-group-main${active}" data-entry="${entry.id}" data-group="${group.id}" data-tooltip="${label}" aria-label="${label}" aria-haspopup="menu" aria-expanded="false">
        ${toolIconHtml(entry)}
      </button>
    </div>`;
}

/** Groups that stay on the rail. Everything else is placed by the chrome shelf. */
const FIXED_RAIL_GROUPS = new Set(["brush", "eraser"]);

/** Rail markup for the left dock; initial state comes from the stored selection. */
export function renderRailHtml(): string {
  const activeEntryId = resolveActiveEntryId();
  return getToolGroups()
    .filter((group) => FIXED_RAIL_GROUPS.has(group.id))
    .map((group) => groupHtml(group, activeEntryId))
    .join("");
}

export type ToolRailOptions = {
  mount: HTMLElement;
  /** Called for both main-button clicks and flyout picks. */
  onSelect: (entryId: string) => void;
  /** Second click on the brush group opens the brush library instead of a flyout. */
  onOpenLibrary?: () => void;
};

export type ToolRailHandle = {
  /** Repaints main-button icons and the active accent for the given entry. */
  syncActive(activeEntryId: string): void;
  /** Rebuilds the rail after presets are registered at runtime. */
  refresh(): void;
  /** Opens the flyout of a group. `anchor` is the button the menu should sit beside. */
  open(groupId: string, anchor?: HTMLElement): void;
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

  /** Closes the flyout, optionally returning focus to the group button. */
  function closeFlyout(restoreFocus = false): void {
    if (reposition) {
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
      reposition = null;
    }
    const wrap = openWrap;
    const groupId = openGroupId;
    wrap?.classList.remove("is-flyout-open");
    const toggle =
      (groupId
        ? mount.querySelector<HTMLElement>(`.tool-rail-group-main[data-group="${groupId}"]`)
        : null) ?? (wrap?.hasAttribute("aria-expanded") ? wrap : null);
    toggle?.setAttribute("aria-expanded", "false");
    flyout?.remove();
    flyout = null;
    openWrap = null;
    openGroupId = null;
    if (restoreFocus) toggle?.focus();
  }

  /** Builds and shows the entry grid for one group, beside `anchor` when given. */
  function openFlyout(groupId: string, anchor?: HTMLElement): void {
    closeFlyout();
    const group = findGroup(groupId);
    if (!group || group.entries.length <= 1) return;
    const wrap = anchor ?? mount.querySelector<HTMLElement>(`.tool-rail-group[data-group="${groupId}"]`);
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
    const toggle = wrap.querySelector<HTMLElement>(".tool-rail-group-main") ?? wrap;
    toggle.setAttribute("aria-expanded", "true");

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

  /**
   * First click selects the group's remembered tool. A click on the group
   * that is already current opens or closes its flyout instead.
   */
  const onMountClick = (event: MouseEvent): void => {
    if (document.documentElement.dataset.layoutEdit === "1") {
      event.preventDefault();
      return;
    }
    const target = event.target as HTMLElement | null;
    if (!target) return;
    const btn = target.closest<HTMLButtonElement>(".tool-rail-btn[data-entry]");
    if (!btn?.dataset.entry) return;
    const groupId = btn.dataset.group;
    if (groupId) {
      const group = findGroup(groupId);
      const activeId = resolveActiveEntryId();
      const already = Boolean(group?.entries.some((item) => item.id === activeId));
      if (already && (group?.entries.length ?? 0) > 1) {
        event.preventDefault();
        if (groupId === "brush" && options.onOpenLibrary) {
          closeFlyout();
          options.onOpenLibrary();
          return;
        }
        if (openGroupId === groupId) closeFlyout(true);
        else openFlyout(groupId);
        return;
      }
    }
    closeFlyout();
    options.onSelect(btn.dataset.entry);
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
    open(groupId: string, anchor?: HTMLElement): void {
      openFlyout(groupId, anchor);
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
