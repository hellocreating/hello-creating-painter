/**
 * Brush library panel: category column plus stroke-preview cards.
 * Opens from the brush tool's second click and from the chrome "笔刷库" button.
 * Only lists brushes the app actually has — no store catalog.
 */

import { iconHtml } from "../icons";
import { findGroup, type ToolEntry } from "./tool-set";

type BrushCategory = {
  id: string;
  label: string;
  /** Entry ids that belong here. Empty means every brush. */
  ids: string[] | null;
};

const CATEGORIES: BrushCategory[] = [
  { id: "all", label: "全部", ids: null },
  { id: "round", label: "圆头", ids: ["core.brush.round"] },
  { id: "pencil", label: "铅笔", ids: ["core.brush.pencil"] },
  { id: "marker", label: "马克笔", ids: ["core.brush.marker"] },
  { id: "calligraphy", label: "毛笔", ids: ["core.brush.calligraphy"] },
  { id: "fx", label: "特效", ids: ["core.brush.glow", "core.brush.spray"] },
];

export type BrushLibraryOptions = {
  /** Selects the brush and applies it to the engine. */
  onSelect: (entryId: string) => void;
  /** Current brush diameter, shown on every card. */
  getSize: () => number;
  /** Opens the existing brush-package file picker. */
  onImport: () => void;
  /** Writes the chosen brushes after the user picks a save location. */
  onExport: (entryIds: string[]) => Promise<void>;
  /** Entry that should appear selected when the panel opens. */
  getActiveEntryId: () => string;
};

export type BrushLibraryHandle = {
  /** Shows the panel, or leaves it open and refreshes the cards. */
  open(): void;
  /** Hides the panel. */
  close(): void;
  /** Opens when closed and closes when open. */
  toggle(): void;
  /** Opens the library in multi-select mode so the user can export a subset. */
  startExport(): void;
  /** Repaints cards after a brush package is imported. */
  refresh(): void;
};

/** Every brush entry, including ones imported after startup. */
function brushEntries(): ToolEntry[] {
  return findGroup("brush")?.entries ?? [];
}

/** Category id for a brush that is not one of the built-in faces. */
function categoryOf(entry: ToolEntry): string {
  const known = CATEGORIES.find((category) => category.ids?.includes(entry.id));
  return known?.id ?? "imported";
}

/** Draws one white stroke whose width follows the brush's thinning. */
function paintStroke(canvas: HTMLCanvasElement, entry: ToolEntry): void {
  const width = 220;
  const height = 56;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const thinning = entry.dynamics?.thinning ?? 0.35;
  const opacity = entry.dynamics?.opacity ?? 1;
  const base = entry.tool === "spray" ? 2.2 : entry.tool === "glow" ? 7 : 4.5;
  const ink = getComputedStyle(document.body).color;
  ctx.strokeStyle = ink;
  ctx.fillStyle = ink;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.globalAlpha = entry.tool === "glow" ? Math.min(opacity, 0.72) : opacity;
  const steps = 42;
  if (entry.tool === "spray") {
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps;
      const x = 18 + t * (width - 36);
      const y = height / 2 + Math.sin(t * Math.PI * 2) * 12;
      const radius = base + (1 - thinning) * 5 * Math.sin(t * Math.PI);
      ctx.globalAlpha = 0.22;
      ctx.beginPath();
      ctx.arc(x, y, radius + 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 0.8;
      ctx.beginPath();
      ctx.arc(x, y, Math.max(0.8, radius * 0.35), 0, Math.PI * 2);
      ctx.fill();
    }
    return;
  }
  ctx.beginPath();
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const x = 18 + t * (width - 36);
    const y = height / 2 + Math.sin(t * Math.PI * 2) * 12;
    const pressure = 0.25 + 0.75 * Math.sin(t * Math.PI);
    ctx.lineWidth = Math.max(1.2, base * (1 - thinning * (1 - pressure)) * 2.4);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
}

/** Builds and positions the library; selection writes through `onSelect`. */
export function createBrushLibrary(options: BrushLibraryOptions): BrushLibraryHandle {
  let panel: HTMLDivElement | null = null;
  let categoryId = "all";
  let query = "";
  let exportMode = false;
  const picked = new Set<string>();

  /** Places the panel just to the right of the tool dock. */
  function place(el: HTMLElement): void {
    const dock = document.getElementById("dockLeft");
    const rect = dock?.getBoundingClientRect();
    const width = Math.min(380, window.innerWidth - 16);
    el.style.width = `${width}px`;
    const dockOpen = Boolean(rect && rect.width > 40);
    let left = (dockOpen ? rect!.right : 56) + 8;
    if (left + width > window.innerWidth - 8) left = Math.max(8, window.innerWidth - width - 8);
    el.style.left = `${Math.round(left)}px`;
    el.style.top = "52px";
  }

  /** Categories that currently contain at least one brush, plus 全部. */
  function visibleCategories(entries: ToolEntry[]): BrushCategory[] {
    const imported = entries.some((entry) => categoryOf(entry) === "imported");
    const list = imported
      ? [...CATEGORIES, { id: "imported", label: "导入", ids: null }]
      : CATEGORIES;
    return list.filter((category) => {
      if (category.id === "all" || category.id === "imported") return true;
      return entries.some((entry) => category.ids?.includes(entry.id));
    });
  }

  /** Brushes in the current category whose name matches the search box. */
  function visibleEntries(entries: ToolEntry[]): ToolEntry[] {
    const needle = query.trim().toLowerCase();
    return entries.filter((entry) => {
      if (categoryId === "imported" && categoryOf(entry) !== "imported") return false;
      const category = CATEGORIES.find((item) => item.id === categoryId);
      if (category?.ids && !category.ids.includes(entry.id)) return false;
      if (!needle) return true;
      return entry.label.toLowerCase().includes(needle);
    });
  }

  /** Fills the panel body from the live brush list. */
  function render(): void {
    if (!panel) return;
    const entries = brushEntries();
    const categories = visibleCategories(entries);
    if (!categories.some((category) => category.id === categoryId)) categoryId = "all";
    const activeId = options.getActiveEntryId();
    const sizeLabel = `${Math.round(options.getSize())}`;
    panel.replaceChildren();

    const head = document.createElement("div");
    head.className = "brush-library-head";
    head.innerHTML = `<strong>${exportMode ? "导出笔刷" : "笔刷库"}</strong><button type="button" class="brush-library-close" aria-label="关闭笔刷库">${iconHtml("close")}</button>`;
    head.querySelector("button")?.addEventListener("click", () => close());

    const search = document.createElement("input");
    search.type = "search";
    search.className = "brush-library-search";
    search.placeholder = "搜索笔刷";
    search.value = query;
    search.setAttribute("aria-label", "搜索笔刷");
    search.addEventListener("input", () => {
      query = search.value;
      render();
      panel?.querySelector<HTMLInputElement>(".brush-library-search")?.focus();
    });

    const body = document.createElement("div");
    body.className = "brush-library-body";

    const nav = document.createElement("div");
    nav.className = "brush-library-nav";
    nav.setAttribute("role", "tablist");
    for (const category of categories) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `brush-library-cat${category.id === categoryId ? " is-active" : ""}`;
      button.textContent = category.label;
      button.setAttribute("role", "tab");
      button.setAttribute("aria-selected", category.id === categoryId ? "true" : "false");
      button.addEventListener("click", () => {
        categoryId = category.id;
        render();
      });
      nav.appendChild(button);
    }

    const list = document.createElement("div");
    list.className = "brush-library-list";
    const shown = visibleEntries(entries);
    if (shown.length === 0) {
      const empty = document.createElement("p");
      empty.className = "brush-library-empty";
      empty.textContent = "没有匹配的笔刷";
      list.appendChild(empty);
    }
    for (const entry of shown) {
      const pickedOn = exportMode && picked.has(entry.id);
      const card = document.createElement("button");
      card.type = "button";
      card.className = `brush-library-card${exportMode ? (pickedOn ? " is-picked" : "") : entry.id === activeId ? " is-active" : ""}`;
      card.setAttribute("aria-label", entry.label);
      card.setAttribute("aria-pressed", pickedOn ? "true" : "false");
      const canvas = document.createElement("canvas");
      canvas.className = "brush-library-stroke";
      const meta = document.createElement("span");
      meta.className = "brush-library-meta";
      meta.innerHTML = `<span class="brush-library-name"></span><span class="brush-library-size"></span>`;
      meta.querySelector(".brush-library-name")!.textContent = entry.label;
      meta.querySelector(".brush-library-size")!.textContent = sizeLabel;
      card.append(canvas, meta);
      if (exportMode) {
        const mark = document.createElement("span");
        mark.className = "brush-library-check";
        mark.innerHTML = iconHtml(pickedOn ? "check_circle" : "circle");
        card.append(mark);
      }
      card.addEventListener("click", () => {
        if (exportMode) {
          if (picked.has(entry.id)) picked.delete(entry.id);
          else picked.add(entry.id);
          render();
          return;
        }
        options.onSelect(entry.id);
        render();
      });
      list.appendChild(card);
      paintStroke(canvas, entry);
    }

    body.append(nav, list);

    const foot = document.createElement("div");
    foot.className = "brush-library-foot";
    if (exportMode) {
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "brush-library-import";
      cancel.textContent = "取消";
      cancel.addEventListener("click", () => {
        exportMode = false;
        picked.clear();
        render();
      });
      const confirm = document.createElement("button");
      confirm.type = "button";
      confirm.className = "brush-library-import";
      confirm.disabled = picked.size === 0;
      confirm.innerHTML = `${iconHtml("download")}<span>导出 ${picked.size} 个</span>`;
      confirm.addEventListener("click", () => {
        const ids = [...picked];
        if (!ids.length) return;
        void options.onExport(ids)
          .then(() => {
            exportMode = false;
            picked.clear();
            if (panel) render();
          })
          .catch(() => {
            if (panel) render();
          });
      });
      foot.append(cancel, confirm);
    } else {
      const importBtn = document.createElement("button");
      importBtn.type = "button";
      importBtn.className = "brush-library-import";
      importBtn.innerHTML = `${iconHtml("upload")}<span>导入笔刷</span>`;
      importBtn.addEventListener("click", () => options.onImport());
      const exportBtn = document.createElement("button");
      exportBtn.type = "button";
      exportBtn.className = "brush-library-import";
      exportBtn.innerHTML = `${iconHtml("download")}<span>导出笔刷</span>`;
      exportBtn.addEventListener("click", () => {
        exportMode = true;
        picked.clear();
        render();
      });
      foot.append(importBtn, exportBtn);
    }

    panel.append(head, search, body, foot);
    place(panel);
  }

  /** Removes the panel and its outside-pointer listener. */
  function close(): void {
    exportMode = false;
    picked.clear();
    panel?.remove();
    panel = null;
    document.removeEventListener("pointerdown", onPointerDown, true);
    document.removeEventListener("keydown", onKey, true);
    window.removeEventListener("resize", onResize);
  }

  /** Closes the panel when the pointer lands outside it and its opener. */
  function onPointerDown(event: PointerEvent): void {
    const target = event.target;
    if (!(target instanceof Element) || !panel) return;
    if (panel.contains(target)) return;
    if (target.closest("[data-chrome-id='library']")) return;
    if (target.closest('.tool-rail-group[data-group="brush"]')) return;
    close();
  }

  /** Escape closes the library without leaving layout edit. */
  function onKey(event: KeyboardEvent): void {
    if (event.key !== "Escape" || !panel) return;
    event.preventDefault();
    event.stopPropagation();
    close();
  }

  /** Keeps the panel beside the dock when the window changes size. */
  function onResize(): void {
    if (panel) place(panel);
  }

  /** Creates the panel if needed and paints the current brushes. */
  function open(): void {
    if (!panel) {
      panel = document.createElement("div");
      panel.className = "brush-library";
      panel.setAttribute("role", "dialog");
      panel.setAttribute("aria-label", "笔刷库");
      document.body.appendChild(panel);
      document.addEventListener("pointerdown", onPointerDown, true);
      document.addEventListener("keydown", onKey, true);
      window.addEventListener("resize", onResize);
    }
    render();
  }

  return {
    open,
    close,
    /** Opens the library, or closes it when the chrome button is pressed again. */
    toggle(): void {
      if (panel) close();
      else open();
    },
    /** Shows the library and turns card clicks into export checkboxes. */
    startExport(): void {
      exportMode = true;
      picked.clear();
      open();
    },
    /** Repaints an open panel after the brush list changes. */
    refresh(): void {
      if (panel) render();
    },
  };
}
