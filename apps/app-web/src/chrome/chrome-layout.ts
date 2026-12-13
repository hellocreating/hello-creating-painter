/**
 * Flexible tool-dock buttons. Brush and eraser stay on the tool rail and cannot
 * be shelved. Everything else can sit on the rail or inside the shelf button,
 * and that choice plus the order is remembered on this browser.
 */

import { iconHtml, toolIconHtml } from "../icons";
import { entryOfGroup, findGroup, resolveGroupEntryId } from "../tools/tool-set";

const STORAGE_KEY = "hcp-chrome-layout";

export type ChromeItemId =
  | "library"
  | "size"
  | "color"
  | "layers"
  | "fill"
  | "eyedropper"
  | "line"
  | "shape"
  | "view";

type ChromeKind = "widget" | "tool";

type ChromeItem = {
  id: ChromeItemId;
  label: string;
  icon: string;
  kind: ChromeKind;
};

/** Widgets and non-basic tools, in the default rail order. */
const ITEMS: ChromeItem[] = [
  { id: "library", label: "笔刷库", icon: "bookmarks", kind: "widget" },
  { id: "fill", label: "填充", icon: "format_color_fill", kind: "tool" },
  { id: "eyedropper", label: "吸管", icon: "colorize", kind: "tool" },
  { id: "line", label: "直线", icon: "timeline", kind: "tool" },
  { id: "shape", label: "形状", icon: "crop_square", kind: "tool" },
  { id: "view", label: "视图", icon: "pan_tool", kind: "tool" },
  { id: "size", label: "粗细", icon: "tune", kind: "widget" },
  { id: "color", label: "调色", icon: "palette", kind: "widget" },
  { id: "layers", label: "图层", icon: "layers", kind: "widget" },
];

const DEFAULT_ORDER: ChromeItemId[] = ITEMS.map((item) => item.id);
const DEFAULT_SHELVED: ChromeItemId[] = ["color", "layers"];

type LayoutState = {
  order: ChromeItemId[];
  shelved: ChromeItemId[];
};

export type ChromeLayoutOptions = {
  mount: HTMLElement;
  /** Entry currently driving the engine, used to accent the matching button. */
  getActiveEntryId: () => string;
  /** Selects a tool entry (fill, shape, view, and the single-entry tools). */
  onSelectTool: (entryId: string) => void;
  /** Opens a multi-entry flyout beside the button that was clicked. */
  onOpenFlyout: (groupId: string, anchor: HTMLElement) => void;
  onOpenLibrary: () => void;
  onOpenColor: () => void;
  onOpenLayers: () => void;
  getSize: () => number;
  /** Writes the shared brush size. The dock sliders stay the source of truth. */
  onSetSize: (size: number) => void;
};

export type ChromeLayoutHandle = {
  /** Repaints accents after the active tool changes. */
  syncActive(entryId: string): void;
  /** Updates the size card when the brush diameter changes elsewhere. */
  syncSize(): void;
  /** Layout-edit mode: buttons can be reordered and shelved, not activated. */
  setEditing(editing: boolean): void;
  close(): void;
};

/** True when this id is one of the flexible chrome buttons. */
function isChromeId(value: string): value is ChromeItemId {
  return ITEMS.some((item) => item.id === value);
}

/** Drops unknown ids and appends any item the saved layout does not mention. */
function sanitize(raw: unknown): LayoutState {
  const order: ChromeItemId[] = [];
  const source = raw && typeof raw === "object" ? (raw as { order?: unknown; shelved?: unknown }) : {};
  if (Array.isArray(source.order)) {
    for (const id of source.order) {
      if (typeof id === "string" && isChromeId(id) && !order.includes(id)) order.push(id);
    }
  }
  for (const id of DEFAULT_ORDER) {
    if (!order.includes(id)) order.push(id);
  }
  const shelved: ChromeItemId[] = [];
  const shelvedSource = Array.isArray(source.shelved) ? source.shelved : DEFAULT_SHELVED;
  for (const id of shelvedSource) {
    if (typeof id === "string" && isChromeId(id) && !shelved.includes(id)) shelved.push(id);
  }
  return { order, shelved };
}

/** Reads the saved arrangement, or the default with color and layers shelved. */
function loadLayout(): LayoutState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return sanitize({ order: DEFAULT_ORDER, shelved: DEFAULT_SHELVED });
    return sanitize(JSON.parse(raw));
  } catch {
    return sanitize({ order: DEFAULT_ORDER, shelved: DEFAULT_SHELVED });
  }
}

/** Persists the arrangement. Private mode keeps it for this session only. */
function saveLayout(state: LayoutState): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // The in-memory order still applies until reload.
  }
}

/** Item record for an id that sanitize already checked. */
function itemOf(id: ChromeItemId): ChromeItem {
  const item = ITEMS.find((entry) => entry.id === id);
  if (!item) throw new Error(`unknown chrome item ${id}`);
  return item;
}

/** Icon markup: tools follow their current entry, widgets use a fixed glyph. */
function itemIcon(item: ChromeItem): string {
  if (item.kind === "tool") {
    const group = findGroup(item.id);
    if (group) return toolIconHtml(entryOfGroup(group, resolveGroupEntryId(group.id)), "tool-rail-icon");
  }
  return iconHtml(item.icon, "tool-rail-icon");
}

/** Builds the shelf, the size card, and drag-to-reorder while editing. */
export function createChromeLayout(options: ChromeLayoutOptions): ChromeLayoutHandle {
  let state = loadLayout();
  let editing = false;
  let shelfOpen = false;
  let sizeOpen = false;
  let shelfEl: HTMLElement | null = null;
  let sizeEl: HTMLElement | null = null;
  let draggingId: ChromeItemId | null = null;

  /** Moves `id` to sit just before `before`, and sets whether it is shelved. */
  function moveItem(id: ChromeItemId, before: ChromeItemId | null, shelved: boolean): void {
    state.order = state.order.filter((item) => item !== id);
    if (!before) state.order.push(id);
    else {
      const index = state.order.indexOf(before);
      state.order.splice(index < 0 ? state.order.length : index, 0, id);
    }
    state.shelved = state.shelved.filter((item) => item !== id);
    if (shelved) state.shelved.push(id);
    saveLayout(state);
    render();
  }

  /** Puts an item into the shelf or back onto the rail without changing its order. */
  function setShelved(id: ChromeItemId, shelved: boolean): void {
    state.shelved = state.shelved.filter((item) => item !== id);
    if (shelved) state.shelved.push(id);
    saveLayout(state);
    render();
  }

  /** Closes the shelf menu and the size card. */
  function closePopovers(): void {
    shelfEl?.remove();
    sizeEl?.remove();
    shelfEl = null;
    sizeEl = null;
    shelfOpen = false;
    sizeOpen = false;
    options.mount.querySelectorAll<HTMLElement>("[aria-expanded='true']").forEach((el) => {
      el.setAttribute("aria-expanded", "false");
    });
  }

  /** Runs the action a button stands for. Ignored while the layout is being edited. */
  function activate(item: ChromeItem, anchor: HTMLElement): void {
    if (editing) return;
    if (item.kind === "widget") {
      if (item.id === "library") options.onOpenLibrary();
      else if (item.id === "size") toggleSize(anchor);
      else if (item.id === "color") options.onOpenColor();
      else if (item.id === "layers") options.onOpenLayers();
      return;
    }
    const group = findGroup(item.id);
    if (!group) return;
    const active = options.getActiveEntryId();
    const already = group.entries.some((entry) => entry.id === active);
    if (already && group.entries.length > 1) {
      options.onOpenFlyout(item.id, anchor);
      return;
    }
    closePopovers();
    options.onSelectTool(entryOfGroup(group, resolveGroupEntryId(group.id)).id);
  }

  /** One rail or shelf row: the action button plus a shelve control while editing. */
  function buildRow(item: ChromeItem, shelved: boolean): HTMLElement {
    const row = document.createElement("div");
    row.className = `chrome-row${shelved ? " is-shelved" : ""}`;
    row.dataset.chromeId = item.id;
    row.draggable = editing;

    const button = document.createElement("button");
    button.type = "button";
    button.className = "tool-rail-btn chrome-btn";
    button.dataset.chromeId = item.id;
    button.innerHTML = shelved
      ? `${itemIcon(item)}<span class="chrome-label">${item.label}</span>`
      : itemIcon(item);
    button.setAttribute("aria-label", item.label);
    button.dataset.tooltip = item.label;
    if (item.id === "size" || item.id === "library") button.setAttribute("aria-expanded", "false");
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      activate(item, button);
    });

    const fold = document.createElement("button");
    fold.type = "button";
    fold.className = "chrome-fold";
    fold.textContent = shelved ? "放出" : "收纳";
    fold.setAttribute("aria-label", shelved ? `放出${item.label}` : `收纳${item.label}`);
    fold.addEventListener("click", (event) => {
      event.stopPropagation();
      event.preventDefault();
      setShelved(item.id, !shelved);
    });

    row.append(button, fold);
    row.addEventListener("dragstart", (event) => {
      if (!editing) {
        event.preventDefault();
        return;
      }
      draggingId = item.id;
      event.dataTransfer?.setData("text/plain", item.id);
      if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
    });
    row.addEventListener("dragover", (event) => {
      if (!editing || !draggingId) return;
      event.preventDefault();
      row.classList.add("is-drop");
    });
    row.addEventListener("dragleave", () => row.classList.remove("is-drop"));
    row.addEventListener("drop", (event) => {
      event.preventDefault();
      event.stopPropagation();
      row.classList.remove("is-drop");
      const id = draggingId;
      draggingId = null;
      if (!id || id === item.id) return;
      moveItem(id, item.id, shelved);
    });
    return row;
  }

  /** Highlights the tool button that owns the active entry. */
  function syncActive(entryId: string): void {
    options.mount.querySelectorAll<HTMLButtonElement>(".chrome-btn").forEach((button) => {
      const id = button.dataset.chromeId;
      if (!id || !isChromeId(id)) return;
      const item = itemOf(id);
      if (item.kind === "tool") {
        const group = findGroup(id);
        const entry = group ? entryOfGroup(group, resolveGroupEntryId(group.id)) : null;
        if (entry && button.dataset.entry !== entry.id) {
          const shelved = button.querySelector(".chrome-label");
          button.innerHTML = itemIcon(item);
          if (shelved) {
            const label = document.createElement("span");
            label.className = "chrome-label";
            label.textContent = item.label;
            button.appendChild(label);
          }
          button.dataset.entry = entry.id;
        }
        button.classList.toggle("is-active", Boolean(group?.entries.some((entry) => entry.id === entryId)));
      } else {
        button.classList.remove("is-active");
      }
    });
    shelfEl?.querySelectorAll<HTMLButtonElement>(".chrome-btn").forEach((button) => {
      const id = button.dataset.chromeId;
      if (!id || !isChromeId(id)) return;
      const group = findGroup(id);
      button.classList.toggle("is-active", Boolean(group?.entries.some((entry) => entry.id === entryId)));
    });
  }

  /** Writes the current diameter into an open size card. */
  function syncSize(): void {
    if (!sizeEl) return;
    const size = options.getSize();
    const px = Math.max(1, Math.round(size));
    const readout = sizeEl.querySelector("[data-size-readout]");
    if (readout) readout.textContent = `${px}px`;
    const range = sizeEl.querySelector("input");
    if (range && document.activeElement !== range) range.value = String(size);
    const dot = sizeEl.querySelector<HTMLElement>(".size-card-dot");
    if (dot) {
      const diameter = Math.max(6, Math.min(72, px));
      dot.style.width = `${diameter}px`;
      dot.style.height = `${diameter}px`;
    }
  }

  /** Shows or hides the diameter card next to the size button. */
  function toggleSize(anchor: HTMLElement): void {
    if (sizeOpen) {
      closePopovers();
      return;
    }
    closePopovers();
    sizeOpen = true;
    anchor.setAttribute("aria-expanded", "true");
    const card = document.createElement("div");
    card.className = "size-card chrome-popover";
    card.innerHTML = `<div class="size-card-readout" data-size-readout></div><div class="size-card-preview"><span class="size-card-dot"></span></div><input type="range" min="1" max="128" step="1" aria-label="笔刷粗细" />`;
    const range = card.querySelector("input");
    range?.addEventListener("input", () => {
      const size = Number(range.value);
      if (!Number.isFinite(size)) return;
      options.onSetSize(size);
      syncSize();
    });
    document.body.appendChild(card);
    sizeEl = card;
    placePopover(card, anchor);
    syncSize();
  }

  /** Positions a popover to the right of its button, clamped to the window. */
  function placePopover(el: HTMLElement, anchor: HTMLElement): void {
    const rect = anchor.getBoundingClientRect();
    const width = el.offsetWidth || 180;
    let left = rect.right + 8;
    if (left + width > window.innerWidth - 8) left = Math.max(8, rect.left - width - 8);
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(Math.max(8, Math.min(rect.top, window.innerHeight - el.offsetHeight - 8)))}px`;
  }

  /** Opens the shelf menu. In edit mode it stays open so items can be dragged out. */
  function toggleShelf(anchor: HTMLElement): void {
    if (shelfOpen && !editing) {
      closePopovers();
      return;
    }
    if (shelfOpen) return;
    closePopovers();
    shelfOpen = true;
    anchor.setAttribute("aria-expanded", "true");
    const menu = document.createElement("div");
    menu.className = "chrome-shelf chrome-popover";
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", "收纳的按钮");
    const shelved = state.order.filter((id) => state.shelved.includes(id));
    if (shelved.length === 0) {
      const empty = document.createElement("p");
      empty.className = "chrome-shelf-empty";
      empty.textContent = editing ? "把按钮拖到这里收纳" : "没有收纳的按钮";
      menu.appendChild(empty);
    }
    const grid = document.createElement("div");
    grid.className = "chrome-shelf-grid";
    for (const id of shelved) grid.appendChild(buildRow(itemOf(id), true));
    menu.appendChild(grid);
    menu.addEventListener("dragover", (event) => {
      if (!editing) return;
      event.preventDefault();
    });
    menu.addEventListener("drop", (event) => {
      if (!editing || !draggingId) return;
      event.preventDefault();
      const id = draggingId;
      draggingId = null;
      moveItem(id, null, true);
    });
    document.body.appendChild(menu);
    shelfEl = menu;
    placePopover(menu, anchor);
  }

  /** Rebuilds the rail strip from the saved order. */
  function render(): void {
    const wasShelf = shelfOpen;
    const wasSize = sizeOpen;
    closePopovers();
    options.mount.replaceChildren();
    const out = state.order.filter((id) => !state.shelved.includes(id));
    for (const id of out) options.mount.appendChild(buildRow(itemOf(id), false));

    if (state.shelved.length > 0 || editing) {
      const shelfBtn = document.createElement("button");
      shelfBtn.type = "button";
      shelfBtn.className = "tool-rail-btn chrome-shelf-btn";
      shelfBtn.dataset.chromeShelf = "1";
      shelfBtn.innerHTML = iconHtml("apps", "tool-rail-icon");
      shelfBtn.setAttribute("aria-label", "收纳");
      shelfBtn.dataset.tooltip = "收纳";
      shelfBtn.setAttribute("aria-expanded", "false");
      shelfBtn.setAttribute("aria-haspopup", "menu");
      shelfBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        toggleShelf(shelfBtn);
      });
      shelfBtn.addEventListener("dragover", (event) => {
        if (!editing) return;
        event.preventDefault();
        shelfBtn.classList.add("is-drop");
      });
      shelfBtn.addEventListener("dragleave", () => shelfBtn.classList.remove("is-drop"));
      shelfBtn.addEventListener("drop", (event) => {
        event.preventDefault();
        shelfBtn.classList.remove("is-drop");
        const id = draggingId;
        draggingId = null;
        if (!id) return;
        moveItem(id, null, true);
      });
      options.mount.appendChild(shelfBtn);
      if (wasShelf || editing) toggleShelf(shelfBtn);
    }
    if (wasSize && !editing) {
      const sizeBtn = options.mount.querySelector<HTMLElement>("[data-chrome-id='size'] .chrome-btn");
      if (sizeBtn) toggleSize(sizeBtn);
    }
    syncActive(options.getActiveEntryId());
  }

  /** Closes popovers when the pointer lands outside them. */
  function onPointerDown(event: PointerEvent): void {
    if (editing) return;
    const target = event.target;
    if (!(target instanceof Node)) return;
    if (shelfEl?.contains(target) || sizeEl?.contains(target)) return;
    if (target instanceof Element && target.closest("#chromeShelfMount")) return;
    closePopovers();
  }

  document.addEventListener("pointerdown", onPointerDown, true);
  render();

  return {
    syncActive,
    syncSize,
    /** Turns drag-and-shelve on. Painting stays blocked by the host. */
    setEditing(next: boolean): void {
      editing = next;
      if (next) {
        sizeEl?.remove();
        sizeEl = null;
        sizeOpen = false;
      }
      render();
    },
    /** Drops listeners when the board host is torn down. */
    close(): void {
      closePopovers();
      document.removeEventListener("pointerdown", onPointerDown, true);
    },
  };
}
