/**
 * Gallery / start page: folders, thumb grid, trash, recent, multi-select (Sketchbook + Krita).
 */

import {
  ALLOW_CROSS_FOLDER_COVER,
  DEFAULT_FOLDER_ID,
  GalleryLibrary,
  TRASH_FOLDER_ID,
  type GalleryDocument,
  type GalleryFolder,
} from "@hcp/gallery";
import { iconHtml } from "./icons";
import { bindThemeToggle, themeToggleHtml } from "./ui/theme-toggle";
import { confirmAction } from "./ui/confirm";
import { pickCover, type CoverItem } from "./ui/cover-dialog";
import { notify } from "./ui/feedback";
import { pickFolder } from "./ui/folder-dialog";
import { pickCanvasSize } from "./ui/canvas-size-dialog";
import { askText } from "./ui/text-dialog";

export type GalleryOpenRequest =
  | { kind: "new"; folderId: string; title?: string; width: number; height: number }
  | { kind: "open"; docId: string };

export type GalleryHostOptions = {
  root: HTMLElement;
  library: GalleryLibrary;
  onOpenBoard: (req: GalleryOpenRequest) => void;
};

/**
 * Mounts the gallery UI and returns dispose + refresh helpers.
 */
export async function mountGalleryHost(options: GalleryHostOptions): Promise<{
  dispose: () => void;
  refresh: () => Promise<void>;
}> {
  const { root, library, onOpenBoard } = options;
  let currentFolderId = DEFAULT_FOLDER_ID;
  let selectMode = false;
  const selected = new Set<string>();
  const thumbUrls = new Map<string, string>();
  /** Cover thumbnails of the folder chips; revoked on every re-render. */
  const coverUrls = new Map<string, string>();

  root.innerHTML = galleryLayoutHtml();
  bindThemeToggle(root);

  const folderStrip = root.querySelector<HTMLElement>("[data-folder-strip]");
  const gridEl = root.querySelector<HTMLElement>("[data-doc-grid]");
  const recentEl = root.querySelector<HTMLElement>("[data-recent-list]");
  const selectBtn = root.querySelector<HTMLButtonElement>("[data-select-toggle]");
  const selectionBar = root.querySelector<HTMLElement>("[data-selection-bar]");

  /** Revokes previous thumb object URLs, including folder covers. */
  function clearThumbUrls(): void {
    for (const url of thumbUrls.values()) URL.revokeObjectURL(url);
    thumbUrls.clear();
    for (const url of coverUrls.values()) URL.revokeObjectURL(url);
    coverUrls.clear();
  }

  /** Refreshes folders, grid, and recent from the library index. */
  async function refresh(): Promise<void> {
    clearThumbUrls();
    selected.clear();
    await renderFolders();
    await renderGrid();
    await renderRecent();
    updateSelectionChrome();
  }

  /** Renders the folder chip strip including trash and the trailing add chip. */
  async function renderFolders(): Promise<void> {
    if (!folderStrip) return;
    // Chip markup is rebuilt from scratch, so drop the previous cover URLs.
    for (const url of coverUrls.values()) URL.revokeObjectURL(url);
    coverUrls.clear();

    const folders = library.listFolders();
    const chips: string[] = [];
    for (const folder of folders) {
      const active = folder.id === currentFolderId ? " is-active" : "";
      const cover = library.folderCover(folder.id);
      let art = iconHtml("folder", "gallery-folder-icon");
      let hasCover = "";
      if (cover) {
        const url = await library.thumbObjectUrl(cover);
        if (url) {
          coverUrls.set(folder.id, url);
          art = `<span class="gallery-folder-cover"><img class="gallery-folder-cover-img" src="${url}" alt="" /></span>`;
          hasCover = " has-cover";
        }
      }
      chips.push(`<button type="button" class="gallery-folder-chip${active}${hasCover}" data-folder-id="${folder.id}" title="长按设置封面">
          ${art}
          <span>${escapeHtml(folder.name)}</span>
        </button>`);
    }
    chips.push(`<button type="button" class="gallery-folder-chip" data-folder-id="${TRASH_FOLDER_ID}">
        ${iconHtml("delete", "gallery-folder-icon")}
        <span>回收站</span>
      </button>`);

    folderStrip.innerHTML =
      chips.join("") +
      `<button type="button" class="gallery-folder-chip is-add" data-new-folder-chip aria-label="新建文件夹">
        ${iconHtml("add", "gallery-folder-icon")}<span>新建</span>
      </button>`;
  }

  /** Renders document thumbnails for the current folder or trash. */
  async function renderGrid(): Promise<void> {
    if (!gridEl) return;
    const docs =
      currentFolderId === TRASH_FOLDER_ID
        ? library.listTrash()
        : library.listDocuments(currentFolderId);
    if (!docs.length) {
      gridEl.innerHTML = `<p class="gallery-empty">此文件夹为空。点「新建画布」开始。</p>`;
      return;
    }
    const cards = await Promise.all(docs.map((doc) => renderDocCard(doc)));
    gridEl.innerHTML = cards.join("");
  }

  /** Builds one document card HTML, loading thumb URL when present. */
  async function renderDocCard(doc: GalleryDocument): Promise<string> {
    let thumb = "";
    const url = await library.thumbObjectUrl(doc);
    if (url) {
      thumbUrls.set(doc.id, url);
      thumb = `<img class="gallery-thumb-img" src="${url}" alt="" />`;
    } else {
      thumb = `<div class="gallery-thumb-placeholder">${iconHtml("image", "gallery-thumb-ph-icon")}</div>`;
    }
    const checked = selected.has(doc.id) ? " is-selected" : "";
    const selectMark = selectMode
      ? `<span class="gallery-select-mark" aria-hidden="true">${selected.has(doc.id) ? "✓" : ""}</span>`
      : "";
    return `<button type="button" class="gallery-doc-card${checked}" data-doc-id="${doc.id}">
      ${selectMark}
      <div class="gallery-thumb">${thumb}</div>
      <div class="gallery-doc-meta">
        <span class="gallery-doc-title">${escapeHtml(doc.title)}</span>
        <span class="gallery-doc-time">${escapeHtml(formatTime(doc.updatedAt))}</span>
      </div>
    </button>`;
  }

  /** Renders the recent strip. */
  async function renderRecent(): Promise<void> {
    if (!recentEl) return;
    const recent = library.listRecent();
    if (!recent.length) {
      recentEl.innerHTML = `<p class="gallery-recent-empty">暂无最近打开</p>`;
      return;
    }
    const parts: string[] = [];
    for (const doc of recent) {
      let thumb = `<div class="gallery-thumb-placeholder is-small"></div>`;
      const url = await library.thumbObjectUrl(doc);
      if (url) {
        thumbUrls.set(`recent-${doc.id}`, url);
        thumb = `<img class="gallery-thumb-img" src="${url}" alt="" />`;
      }
      parts.push(`<button type="button" class="gallery-recent-card" data-recent-id="${doc.id}">
        <div class="gallery-thumb is-small">${thumb}</div>
        <span>${escapeHtml(doc.title)}</span>
      </button>`);
    }
    recentEl.innerHTML = parts.join("");
  }

  /** Updates select-mode chrome and action buttons. */
  function updateSelectionChrome(): void {
    selectBtn?.classList.toggle("is-active", selectMode);
    const selectLabel = selectBtn?.querySelector("[data-select-label]");
    if (selectLabel) selectLabel.textContent = selectMode ? "取消选择" : "选择";
    const emptyTrash = root.querySelector<HTMLElement>("[data-empty-trash]");
    if (emptyTrash) emptyTrash.hidden = currentFolderId !== TRASH_FOLDER_ID;
    if (!selectionBar) return;
    const show = selectMode && selected.size > 0;
    selectionBar.classList.toggle("hidden", !show);
    selectionBar.querySelector("[data-sel-count]")!.textContent = String(selected.size);
    const inTrash = currentFolderId === TRASH_FOLDER_ID;
    selectionBar.querySelectorAll<HTMLElement>("[data-sel-trash-only]").forEach((el) => {
      el.classList.toggle("hidden", !inTrash);
    });
    selectionBar.querySelectorAll<HTMLElement>("[data-sel-live-only]").forEach((el) => {
      el.classList.toggle("hidden", inTrash);
    });
  }

  /**
   * Asks for a folder name in-app, creates it, and selects it so the result is
   * visible immediately. Returns the new folder id, or null when cancelled.
   */
  async function createFolderFlow(): Promise<string | null> {
    const name = await askText({
      title: "新建文件夹",
      message: "创建后会出现在文件夹条，并自动选中。",
      label: "文件夹名称",
      placeholder: "例如：速写",
      confirmLabel: "创建",
      validate: (value) => (library.folderNameTaken(value) ? "已有同名文件夹" : null),
    });
    if (name == null) return null;
    try {
      const folder = await library.createFolder(name);
      currentFolderId = folder.id;
      selectMode = false;
      await refresh();
      return folder.id;
    } catch (error) {
      notify(
        `新建文件夹失败：${error instanceof Error ? error.message : String(error)}`,
        "error",
      );
      return null;
    }
  }

  /**
   * Moves the multi-selection into a folder picked (or created) in-app, so no
   * exact name has to be typed from memory.
   */
  async function moveSelectedFlow(): Promise<void> {
    const ids = [...selected];
    if (!ids.length) return;
    const choice = await pickFolder({
      title: `移动 ${ids.length} 个项目`,
      message: "选择目标文件夹，或先新建一个再移动。",
      folders: library.listFolders().map((folder: GalleryFolder) => ({
        id: folder.id,
        name: folder.name,
      })),
      selectedId: currentFolderId,
      confirmLabel: "移动",
      createLabel: "新建文件夹…",
    });
    if (!choice) return;
    const targetId = choice.kind === "pick" ? choice.folderId : await createFolderFlow();
    if (!targetId) return;
    await library.moveDocuments(ids, targetId);
    selected.clear();
    selectMode = false;
    currentFolderId = targetId;
    await refresh();
  }

  /**
   * Opens the cover picker for one folder. Thumbnails are fetched here because
   * only the gallery holds the OPFS handles; URLs are revoked when it closes.
   *
   * Candidate set follows `ALLOW_CROSS_FOLDER_COVER` (default false → this
   * folder only; true → whole live library with folder captions). Flip the
   * flag in `@hcp/gallery` features.ts to enable the dormant path.
   */
  async function openCoverFlow(folderId: string): Promise<void> {
    const folder = library.listFolders().find((f) => f.id === folderId);
    if (!folder) return;
    const docs = library.listCoverCandidates(folderId);
    if (!docs.length) {
      notify(
        ALLOW_CROSS_FOLDER_COVER
          ? "图库里还没有作品，先新建或导入一张再设封面"
          : "此文件夹还没有作品，先新建或导入一张再设封面",
        "info",
      );
      return;
    }
    const folderNames = new Map(
      library.listFolders().map((entry: GalleryFolder) => [entry.id, entry.name]),
    );
    const items: CoverItem[] = [];
    const urls: string[] = [];
    for (const doc of docs) {
      const url = await library.thumbObjectUrl(doc);
      if (url) urls.push(url);
      items.push({
        id: doc.id,
        title: doc.title,
        url,
        // Caption only when the picker can show works from other folders.
        folderName: ALLOW_CROSS_FOLDER_COVER
          ? folderNames.get(doc.folderId) || "未命名文件夹"
          : undefined,
      });
    }
    try {
      const choice = await pickCover({
        title: `「${folder.name}」封面`,
        message: ALLOW_CROSS_FOLDER_COVER
          ? "可从整个图库里选一张作品作为封面。"
          : "选一张作品作为文件夹封面。",
        items,
        selectedId: folder.coverDocId,
        confirmLabel: "设为封面",
      });
      if (!choice) return;
      await library.setFolderCover(folderId, choice.kind === "clear" ? null : choice.id);
      // Only the strip changed; a full refresh would also drop the selection.
      await renderFolders();
    } finally {
      for (const url of urls) URL.revokeObjectURL(url);
    }
  }

  /** Long press on a folder chip opens its cover picker (Sketchbook style). */
  const LONG_PRESS_MS = 500;
  /** Movement beyond this many pixels turns the press into a scroll/drag. */
  const LONG_PRESS_SLOP = 10;
  let pressTimer = 0;
  let pressOrigin: { x: number; y: number } | null = null;
  /** Set once a long press fires, so the release click doesn't switch folders. */
  let suppressFolderClick = false;

  /** Cancels a pending long press (pointer up, leave, or movement). */
  function cancelFolderPress(): void {
    window.clearTimeout(pressTimer);
    pressTimer = 0;
    pressOrigin = null;
  }

  folderStrip?.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    const chip = (event.target as HTMLElement).closest<HTMLElement>("[data-folder-id]");
    const id = chip?.dataset.folderId;
    if (!id || id === TRASH_FOLDER_ID) return;
    cancelFolderPress();
    pressOrigin = { x: event.clientX, y: event.clientY };
      pressTimer = window.setTimeout(() => {
        pressTimer = 0;
        pressOrigin = null;
        suppressFolderClick = true;
        // Safety net: if no release click arrives, don't swallow the next tap.
        window.setTimeout(() => {
          suppressFolderClick = false;
        }, 1500);
        void openCoverFlow(id);
      }, LONG_PRESS_MS);
  });

  folderStrip?.addEventListener("pointermove", (event) => {
    if (!pressOrigin) return;
    const dx = event.clientX - pressOrigin.x;
    const dy = event.clientY - pressOrigin.y;
    if (Math.hypot(dx, dy) > LONG_PRESS_SLOP) cancelFolderPress();
  });

  folderStrip?.addEventListener("pointerup", cancelFolderPress);
  folderStrip?.addEventListener("pointercancel", cancelFolderPress);
  folderStrip?.addEventListener("pointerleave", cancelFolderPress);

  // Desktop equivalent: right-click a folder chip.
  folderStrip?.addEventListener("contextmenu", (event) => {
    const chip = (event.target as HTMLElement).closest<HTMLElement>("[data-folder-id]");
    const id = chip?.dataset.folderId;
    if (!id || id === TRASH_FOLDER_ID) return;
    event.preventDefault();
    cancelFolderPress();
    void openCoverFlow(id);
  });

  folderStrip?.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    if (target.closest("[data-new-folder-chip]")) {
      void createFolderFlow();
      return;
    }
    const btn = target.closest<HTMLElement>("[data-folder-id]");
    const id = btn?.dataset.folderId;
    if (!id) return;
    if (suppressFolderClick) {
      // The click that ends a long press must not also switch folders.
      suppressFolderClick = false;
      return;
    }
    currentFolderId = id;
    selectMode = false;
    selected.clear();
    void refresh();
  });

  gridEl?.addEventListener("click", (event) => {
    const btn = (event.target as HTMLElement).closest<HTMLElement>("[data-doc-id]");
    const id = btn?.dataset.docId;
    if (!id) return;
    if (selectMode) {
      if (selected.has(id)) selected.delete(id);
      else selected.add(id);
      void renderGrid().then(updateSelectionChrome);
      return;
    }
    if (currentFolderId === TRASH_FOLDER_ID) return;
    onOpenBoard({ kind: "open", docId: id });
  });

  recentEl?.addEventListener("click", (event) => {
    const btn = (event.target as HTMLElement).closest<HTMLElement>("[data-recent-id]");
    const id = btn?.dataset.recentId;
    if (!id || selectMode) return;
    onOpenBoard({ kind: "open", docId: id });
  });

  selectBtn?.addEventListener("click", () => {
    selectMode = !selectMode;
    selected.clear();
    void renderGrid().then(updateSelectionChrome);
  });

  root.querySelector("[data-new-doc]")?.addEventListener("click", () => {
    if (currentFolderId === TRASH_FOLDER_ID) {
      currentFolderId = DEFAULT_FOLDER_ID;
    }
    const folderId = currentFolderId;
    void pickCanvasSize().then((size) => {
      if (!size) return;
      onOpenBoard({ kind: "new", folderId, width: size.width, height: size.height });
    });
  });

  root.querySelector("[data-new-folder]")?.addEventListener("click", () => {
    void createFolderFlow();
  });

  root.querySelector("[data-clear-recent]")?.addEventListener("click", () => {
    void library.clearRecent().then(() => refresh());
  });

  root.querySelector("[data-empty-trash]")?.addEventListener("click", () => {
    void confirmAction({
      title: "清空回收站？",
      message: "回收站里的全部作品会被永久删除，无法恢复，也无法撤销。",
      confirmLabel: "清空回收站",
      danger: true,
    }).then((ok) => {
      if (!ok) return;
      void library.emptyTrash().then(() => refresh());
    });
  });

  root.querySelector("[data-sel-trash]")?.addEventListener("click", () => {
    void library.moveToTrash([...selected]).then(() => {
      selected.clear();
      selectMode = false;
      return refresh();
    });
  });

  root.querySelector("[data-sel-restore]")?.addEventListener("click", () => {
    void library.restoreFromTrash([...selected], DEFAULT_FOLDER_ID).then(() => {
      selected.clear();
      selectMode = false;
      currentFolderId = DEFAULT_FOLDER_ID;
      return refresh();
    });
  });

  root.querySelector("[data-sel-delete]")?.addEventListener("click", () => {
    const count = selected.size;
    void confirmAction({
      title: `永久删除 ${count} 个项目？`,
      message: "这些作品会直接从磁盘移除，无法恢复，也无法撤销。",
      confirmLabel: "永久删除",
      danger: true,
    }).then((ok) => {
      if (!ok) return;
      void library.deleteForever([...selected]).then(() => {
        selected.clear();
        selectMode = false;
        return refresh();
      });
    });
  });

  root.querySelector("[data-sel-move]")?.addEventListener("click", () => {
    void moveSelectedFlow();
  });

  const importInput = root.querySelector<HTMLInputElement>("[data-import-file]");
  root.querySelector("[data-import]")?.addEventListener("click", () => importInput?.click());
  importInput?.addEventListener("change", () => {
    const file = importInput.files?.[0];
    importInput.value = "";
    if (!file) return;
    const folderId = currentFolderId === TRASH_FOLDER_ID ? DEFAULT_FOLDER_ID : currentFolderId;
    void library
      .importImageAsDocument({ folderId, file })
      .then(() => refresh())
      .catch((err) => notify(`导入失败：${err instanceof Error ? err.message : String(err)}`, "error"));
  });

  await refresh();

  return {
    refresh,
    dispose: () => {
      clearThumbUrls();
      root.innerHTML = "";
    },
  };
}

/** Gallery shell markup. */
function galleryLayoutHtml(): string {
  return `
  <div class="gallery-shell hcp-shell">
    <header class="gallery-topbar">
      <div class="gallery-topbar-left">
        <h1>Hello Creating! Painter</h1>
        <p class="gallery-subtitle">图库</p>
      </div>
      <div class="gallery-topbar-right">
        ${themeToggleHtml()}
        <button type="button" class="ws-btn" data-clear-recent>${iconHtml("history", "ws-btn-icon")}<span>清除最近</span></button>
        <button type="button" class="ws-btn" data-new-folder>${iconHtml("create_new_folder", "ws-btn-icon")}<span>新建文件夹</span></button>
        <button type="button" class="ws-btn" data-import>${iconHtml("upload", "ws-btn-icon")}<span>导入图片</span></button>
        <button type="button" class="ws-btn" data-empty-trash hidden>${iconHtml("delete_forever", "ws-btn-icon")}<span>清空回收站</span></button>
        <button type="button" class="ws-btn" data-select-toggle>${iconHtml("checklist", "ws-btn-icon")}<span data-select-label>选择</span></button>
        <button type="button" class="ws-btn gallery-new-primary" data-new-doc>${iconHtml("add", "ws-btn-icon")}<span>新建画布</span></button>
        <input type="file" class="hidden" data-import-file accept="image/png,image/jpeg,image/webp" />
      </div>
    </header>

    <section class="gallery-recent-block">
      <div class="gallery-section-head">最近打开</div>
      <div class="gallery-recent-list" data-recent-list></div>
    </section>

    <div class="gallery-folder-strip" data-folder-strip></div>

    <div class="gallery-doc-grid" data-doc-grid></div>

    <div class="gallery-selection-bar hidden" data-selection-bar>
      <span>已选 <strong data-sel-count>0</strong></span>
      <button type="button" class="ws-btn" data-sel-live-only data-sel-move>${iconHtml("drive_file_move", "ws-btn-icon")}<span>移动到…</span></button>
      <button type="button" class="ws-btn" data-sel-live-only data-sel-trash>${iconHtml("delete", "ws-btn-icon")}<span>移入回收站</span></button>
      <button type="button" class="ws-btn" data-sel-trash-only data-sel-restore>${iconHtml("restore_from_trash", "ws-btn-icon")}<span>恢复</span></button>
      <button type="button" class="ws-btn" data-sel-trash-only data-sel-delete>${iconHtml("delete_forever", "ws-btn-icon")}<span>永久删除</span></button>
    </div>
  </div>`;
}

/** Escapes text for HTML insertion. */
function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** Formats an ISO timestamp for card captions. */
function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString("zh-CN");
  } catch {
    return iso;
  }
}
