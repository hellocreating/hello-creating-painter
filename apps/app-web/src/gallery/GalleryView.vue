<!--
SPDX-FileCopyrightText: 2026 baitang_bt
SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
/**
 * Gallery / start page as a Vue component: folder chips, thumbnail grid,
 * recent strip, trash and multi-select. Visual classes match the old DOM
 * gallery so styles.css keeps working unchanged.
 */
import { WS_BTN_ICON_CLASS } from "../ui/ui-tw";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import {
  ALLOW_CROSS_FOLDER_COVER,
  DEFAULT_FOLDER_ID,
  TRASH_FOLDER_ID,
  type GalleryDocument,
  type GalleryFolder,
  type GalleryLibrary,
} from "@hcp/gallery";
import { confirmAction } from "../ui/confirm";
import { pickCover, type CoverItem } from "../ui/cover-dialog";
import { notify } from "../ui/feedback";
import { pickFolder } from "../ui/folder-dialog";
import { CANVAS_CHOICE_OPEN_FILE, pickCanvasSize } from "../ui/canvas-size-dialog";
import { askText } from "../ui/text-dialog";
import { iconHtml } from "../icons";
import SettingsDialog from "../ui/SettingsDialog.vue";
import {
  applyDocumentBackground,
  clampBackgroundScale,
  getGalleryBackgroundPlacement,
  previewGalleryBackgroundPlacement,
  restoreGalleryBackground,
  saveGalleryBackgroundPlacement,
} from "./gallery-background";
import { backgroundAdjustActive, endBackgroundAdjust } from "./gallery-background-adjust";
import { backgroundPickActive, endBackgroundPick } from "./gallery-background-pick";
import type { GalleryOpenRequest } from "./open-request";
import { bindPluginGallery } from "../plugins/plugin-bridge";
import { createGallerySelectDrag } from "./gallery-select-drag";
import { importGalleryFile } from "./gallery-import";
import { setSamplePlugins } from "../plugins/plugin-input";
import { pluginFormats, pluginImportExtensions, pluginSampleIds, refreshPluginEntries } from "../plugins/plugin-state";

const props = defineProps<{ library: GalleryLibrary }>();
const emit = defineEmits<{ (e: "open-board", req: GalleryOpenRequest): void }>();

const GALLERY_SHELL_CLASS =
  "gallery-shell hcp-shell relative isolate flex h-full min-h-0 flex-col overflow-hidden bg-[var(--ui-bg)] p-0 text-[var(--ui-text)] overscroll-none select-none before:pointer-events-none before:absolute before:inset-0 before:-z-10 before:origin-center before:bg-[length:contain] before:bg-center before:bg-no-repeat before:content-[''] before:[background-image:var(--gallery-bg-image,none)] before:opacity-[var(--gallery-bg-opacity,1)] before:[transform:translate(var(--gallery-bg-x,0px),var(--gallery-bg-y,0px))_scale(var(--gallery-bg-scale,1))]";
const GALLERY_THUMB_PAPER_CLASS =
  "gallery-thumb-paper grid aspect-[var(--doc-ar,4/3)] h-auto w-[min(100%,calc(var(--thumb-slot-h)*var(--doc-w,4)/var(--doc-h,3)))] place-items-center overflow-hidden rounded-[var(--ui-radius-card)] border border-[var(--ui-line)] [background-color:var(--ui-checker-bg)] [background-image:linear-gradient(45deg,var(--ui-checker)_25%,transparent_25%),linear-gradient(-45deg,var(--ui-checker)_25%,transparent_25%),linear-gradient(45deg,transparent_75%,var(--ui-checker)_75%),linear-gradient(-45deg,transparent_75%,var(--ui-checker)_75%)] [background-size:16px_16px] [background-position:0_0,0_8px,8px_-8px,-8px_0]";
const GALLERY_FOLDER_CHIP_CLASS =
  "gallery-folder-chip inline-flex cursor-pointer select-none items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--ui-line)] bg-[color-mix(in_srgb,var(--ui-panel-2)_5%,transparent)] px-3 py-2 text-[length:var(--ui-font-sm)] text-inherit backdrop-blur-[var(--ui-glass-blur)] backdrop-saturate-[140%] [-webkit-touch-callout:none] [-webkit-user-select:none]";
const GALLERY_BAR_CLASS =
  "gallery-bg-pick-bar fixed left-2 right-2 mx-auto w-fit bottom-[calc(16px+env(safe-area-inset-bottom))] z-[var(--ui-z-float)] flex max-w-[calc(100vw-16px)] flex-wrap items-center justify-center gap-2 rounded-[14px] border border-[var(--ui-line)] bg-[color-mix(in_srgb,var(--ui-panel)_92%,transparent)] px-3 py-2 text-[length:var(--ui-font-sm)] shadow-[var(--ui-shadow-2)] backdrop-blur-[var(--ui-glass-blur)] backdrop-saturate-[140%] [html[data-chrome=float]_&]:!bottom-[calc(80px+env(safe-area-inset-bottom))]";
const GALLERY_TOP_BTN_CLASS =
  "ws-btn inline-flex min-h-[34px] cursor-pointer items-center justify-center gap-1.5 !rounded-[10px] !border !border-transparent !bg-[color-mix(in_srgb,var(--ui-panel-3)_82%,transparent)] px-3 text-[13px] font-medium text-[var(--ui-text)] !shadow-none [transition:background_120ms_ease,color_120ms_ease] hover:!bg-[var(--ui-panel-3)] active:!shadow-none";
const GALLERY_TOP_DANGER_BTN_CLASS =
  "ws-btn ws-btn-danger inline-flex min-h-[34px] cursor-pointer items-center justify-center gap-1.5 !rounded-[10px] !border !border-transparent !bg-[color-mix(in_srgb,var(--ui-danger)_14%,transparent)] px-3 text-[13px] font-medium !text-[var(--ui-danger)] !shadow-none [transition:background_120ms_ease,color_120ms_ease] hover:!bg-[color-mix(in_srgb,var(--ui-danger)_22%,transparent)] hover:!shadow-none focus-visible:!shadow-none active:!bg-[color-mix(in_srgb,var(--ui-danger)_28%,transparent)] active:!shadow-none";
const GALLERY_TOP_ACTIVE_BTN_CLASS =
  "!border-transparent !bg-[color-mix(in_srgb,var(--ui-accent)_16%,transparent)] !font-semibold !text-[var(--ui-accent)] hover:!bg-[color-mix(in_srgb,var(--ui-accent)_22%,transparent)] hover:!shadow-none focus-visible:!shadow-none active:!shadow-none";
const GALLERY_NEW_PRIMARY_CLASS =
  "ws-btn gallery-new-primary !rounded-[10px] !border-transparent !shadow-none [html[data-chrome=dock]_&]:!border-transparent [html[data-chrome=dock]_&]:!bg-[var(--ui-accent)] [html[data-chrome=dock]_&]:!font-semibold [html[data-chrome=dock]_&]:!text-[var(--ui-on-accent)] [html[data-chrome=dock]_&]:hover:!bg-[var(--ui-accent-strong)] [html[data-chrome=float]_&]:fixed [html[data-chrome=float]_&]:bottom-[calc(16px+env(safe-area-inset-bottom))] [html[data-chrome=float]_&]:right-[calc(16px+env(safe-area-inset-right))] [html[data-chrome=float]_&]:z-[var(--ui-z-float)] [html[data-chrome=float]_&]:h-[52px] [html[data-chrome=float]_&]:w-[52px] [html[data-chrome=float]_&]:justify-center [html[data-chrome=float]_&]:!rounded-full [html[data-chrome=float]_&]:border-none [html[data-chrome=float]_&]:p-0 [html[data-chrome=float]_&]:!bg-[var(--ui-accent)] [html[data-chrome=float]_&]:!text-[var(--ui-on-accent)] [html[data-chrome=float]_&]:!shadow-[var(--ui-shadow-2)]";

function folderChipActive(active: boolean): Record<string, boolean> {
  return {
    "is-active": active,
    "!border-[var(--ui-accent)] shadow-[inset_0_0_0_1px_var(--ui-accent)]": active,
    "[[data-selecting='1']_&]:!border-[var(--ui-on-accent)] [[data-bg-picking='1']_&]:!border-[var(--ui-on-accent)] [[data-selecting='1']_&]:shadow-[inset_0_0_0_1px_var(--ui-on-accent)] [[data-bg-picking='1']_&]:shadow-[inset_0_0_0_1px_var(--ui-on-accent)]":
      active,
  };
}

const currentFolderId = ref(DEFAULT_FOLDER_ID);
const selectMode = ref(false);
const selectedIds = ref<string[]>([]);
const folders = ref<GalleryFolder[]>([]);
const docs = ref<GalleryDocument[]>([]);
const recent = ref<GalleryDocument[]>([]);
/** Object URLs by document id (and `recent-<id>`), revoked on every refresh. */
const thumbs = ref<Record<string, string>>({});
/** Folder cover object URLs by folder id. */
const covers = ref<Record<string, string>>({});
const importInput = ref<HTMLInputElement | null>(null);
/** Built-in formats first, then extensions claimed by enabled plugin importers. */
const importAccept = computed(() => {
  const extra = pluginImportExtensions().map((extension) => `.${extension}`);
  return [".hcpcan", ".psd", "image/vnd.adobe.photoshop", "image/png", "image/jpeg", "image/webp", ...extra].join(",");
});
/** Blocks the click that ends a long-press from also opening the folder. */
let suppressFolderClick = false;
/** Blocks the click that ends a slide-select from toggling the last card. */
let suppressDocClick = false;
/** Blocks the click that ends a rename long-press from opening the board. */
let suppressDocRenameClick = false;
let docPressTimer = 0;
let docPressOrigin: { x: number; y: number } | null = null;
/** Long press on a folder chip opens its cover picker; on a card it renames. */
const LONG_PRESS_MS = 500;
/** Movement beyond this many pixels turns the press into a scroll/drag. */
const LONG_PRESS_SLOP = 10;
/** Card where a shift-click range starts. */
let selectionAnchorId: string | null = null;
/** Scale shown on the background placement bar, as a percent. */
const adjustScalePercent = ref(100);
/** Active background drag, or null when the pointer is up. */
let adjustDrag: { pointerId: number; x: number; y: number; offsetX: number; offsetY: number } | null = null;

const inTrash = computed(() => currentFolderId.value === TRASH_FOLDER_ID);
const selectionVisible = computed(() => selectMode.value);
const allVisibleSelected = computed(() => {
  const ids = docs.value.map((doc) => doc.id);
  return ids.length > 0 && ids.every((id) => selectedIds.value.includes(id));
});

/** Revokes every outstanding object URL (deduplicated when shared across cards/recents/covers). */
function clearUrls(): void {
  const seen = new Set<string>();
  for (const url of Object.values(thumbs.value)) seen.add(url);
  for (const url of Object.values(covers.value)) seen.add(url);
  for (const url of seen) URL.revokeObjectURL(url);
  thumbs.value = {};
  covers.value = {};
}

/** Reloads folders, documents, recents and their thumbnails in one batched IDB read. */
async function refresh(): Promise<void> {
  clearUrls();
  const folderList = props.library.listFolders();
  folders.value = folderList;
  docs.value = inTrash.value
    ? props.library.listTrash()
    : props.library.listDocuments(currentFolderId.value);
  recent.value = props.library.listRecent();

  const coverDocs = folderList.map((folder) => ({
    folderId: folder.id,
    cover: props.library.folderCover(folder.id),
  }));
  const neededIds: string[] = [];
  for (const doc of docs.value) neededIds.push(doc.id);
  for (const doc of recent.value) neededIds.push(doc.id);
  for (const entry of coverDocs) {
    if (entry.cover) neededIds.push(entry.cover.id);
  }

  const byDocId = await props.library.readThumbUrls(neededIds);
  const nextThumbs: Record<string, string> = {};
  const nextCovers: Record<string, string> = {};
  for (const doc of docs.value) {
    const url = byDocId[doc.id];
    if (url) nextThumbs[doc.id] = url;
  }
  for (const doc of recent.value) {
    const url = byDocId[doc.id];
    if (url) nextThumbs[`recent-${doc.id}`] = url;
  }
  for (const entry of coverDocs) {
    if (!entry.cover) continue;
    const url = byDocId[entry.cover.id];
    if (url) nextCovers[entry.folderId] = url;
  }
  thumbs.value = nextThumbs;
  covers.value = nextCovers;
}

/** Switches folders, dropping any multi-selection. Trash works cannot become the background. */
function openFolder(id: string): void {
  if (backgroundPickActive.value && id === TRASH_FOLDER_ID) {
    notify("回收站里的作品不能设为背景", "info");
    return;
  }
  if (suppressFolderClick) {
    // The click that ends a long press must not also switch folders.
    suppressFolderClick = false;
    return;
  }
  currentFolderId.value = id;
  selectMode.value = false;
  selectedIds.value = [];
  selectionAnchorId = null;
  void refresh();
}

/** Adds or removes one document from the current selection. */
function toggleDocSelected(id: string): void {
  const index = selectedIds.value.indexOf(id);
  if (index >= 0) selectedIds.value.splice(index, 1);
  else selectedIds.value.push(id);
}

/** Selects every visible card between two ids, keeping cards outside that span. */
function selectRange(fromId: string, toId: string): void {
  const ids = docs.value.map((doc) => doc.id);
  const from = ids.indexOf(fromId);
  const to = ids.indexOf(toId);
  if (from < 0 || to < 0) return;
  const start = Math.min(from, to);
  const end = Math.max(from, to);
  const next = new Set(selectedIds.value);
  for (const id of ids.slice(start, end + 1)) next.add(id);
  selectedIds.value = [...next];
}

/** Selects every card in the open folder, or clears them when they are already all on. */
function selectAllVisible(): void {
  const ids = docs.value.map((doc) => doc.id);
  selectedIds.value = allVisibleSelected.value ? [] : [...ids];
  selectionAnchorId = ids[0] ?? null;
}

/** Uses the clicked work as the gallery background and leaves pick mode. */
async function pickBackground(doc: GalleryDocument): Promise<void> {
  if (doc.folderId === TRASH_FOLDER_ID || inTrash.value) {
    notify("回收站里的作品不能设为背景", "info");
    return;
  }
  try {
    await applyDocumentBackground(props.library, doc);
    endBackgroundPick();
    notify("已设为图库背景", "info");
  } catch (error) {
    notify(`导入失败：${error instanceof Error ? error.message : String(error)}`, "error");
  }
}

/** Click on a document card: pick a background, select, or open. */
function openDocument(doc: GalleryDocument, event?: MouseEvent): void {
  if (suppressDocClick) {
    suppressDocClick = false;
    return;
  }
  if (suppressDocRenameClick) {
    suppressDocRenameClick = false;
    return;
  }
  if (backgroundPickActive.value) {
    void pickBackground(doc);
    return;
  }
  if (selectMode.value) {
    if (event?.shiftKey && selectionAnchorId) {
      selectRange(selectionAnchorId, doc.id);
      return;
    }
    toggleDocSelected(doc.id);
    selectionAnchorId = doc.id;
    return;
  }
  if (inTrash.value) return;
  emit("open-board", { kind: "open", docId: doc.id });
}

/** Recent strip opens directly, or sets the background while picking. */
function openRecent(doc: GalleryDocument): void {
  if (backgroundPickActive.value) {
    void pickBackground(doc);
    return;
  }
  if (selectMode.value) return;
  emit("open-board", { kind: "open", docId: doc.id });
}

/** Movement before a press counts as a slide instead of a click. */
const { endSelectDrag, onDocPointerDown: startSelectDrag } = createGallerySelectDrag({
  selectMode,
  selectedIds,
  onAnchor: (id) => {
    selectionAnchorId = id;
  },
  onSuppressClick: (suppress) => {
    suppressDocClick = suppress;
  },
});

function onDocPointerDown(event: PointerEvent, doc: GalleryDocument): void {
  startSelectDrag(event, doc.id);
}

/** Asks for a new artwork name and writes it to the library index. */
async function renameDocumentFlow(doc: GalleryDocument): Promise<void> {
  if (inTrash.value || doc.folderId === TRASH_FOLDER_ID) return;
  const name = await askText({
    title: "重命名作品",
    message: "新名称会显示在图库里。",
    label: "作品名称",
    value: doc.title,
    confirmLabel: "保存",
    validate: (value) => (value.trim() ? null : "名称不能为空"),
  });
  if (name == null) return;
  try {
    await props.library.renameDocument(doc.id, name);
    await refresh();
  } catch (error) {
    notify(`重命名失败：${error instanceof Error ? error.message : String(error)}`, "error");
  }
}

/** Renames the single selected artwork from the selection bar. */
function renameSelectedFlow(): void {
  if (selectedIds.value.length !== 1) return;
  const doc = docs.value.find((entry) => entry.id === selectedIds.value[0]);
  if (doc) void renameDocumentFlow(doc);
}

/** Cancels a pending artwork long-press. */
function cancelDocPress(): void {
  window.clearTimeout(docPressTimer);
  docPressTimer = 0;
  docPressOrigin = null;
}

/** Long-press an artwork to rename it. Select mode keeps the press for 划选. */
function onDocRenamePointerDown(event: PointerEvent, doc: GalleryDocument): void {
  onDocPointerDown(event, doc);
  if (backgroundPickActive.value || selectMode.value || inTrash.value || event.button !== 0) return;
  cancelDocPress();
  docPressOrigin = { x: event.clientX, y: event.clientY };
  docPressTimer = window.setTimeout(() => {
    docPressTimer = 0;
    docPressOrigin = null;
    suppressDocRenameClick = true;
    window.setTimeout(() => {
      suppressDocRenameClick = false;
    }, 1500);
    void renameDocumentFlow(doc);
  }, LONG_PRESS_MS);
}

/** A dragged finger cancels the artwork rename press. */
function onDocRenamePointerMove(event: PointerEvent): void {
  if (!docPressOrigin) return;
  const dx = event.clientX - docPressOrigin.x;
  const dy = event.clientY - docPressOrigin.y;
  if (Math.hypot(dx, dy) > LONG_PRESS_SLOP) cancelDocPress();
}

/** Desktop right-click renames an artwork. */
function onDocContextMenu(event: MouseEvent, doc: GalleryDocument): void {
  if (backgroundPickActive.value || selectMode.value || inTrash.value) return;
  event.preventDefault();
  cancelDocPress();
  void renameDocumentFlow(doc);
}

/** Toggles multi-select mode. Background picking owns the next click, so selecting waits. */
function toggleSelectMode(): void {
  if (backgroundPickActive.value) return;
  selectMode.value = !selectMode.value;
  selectedIds.value = [];
  selectionAnchorId = null;
  endSelectDrag(false);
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
    validate: (value) => (props.library.folderNameTaken(value) ? "已有同名文件夹" : null),
  });
  if (name == null) return null;
  try {
    const folder = await props.library.createFolder(name);
    currentFolderId.value = folder.id;
    selectMode.value = false;
    selectedIds.value = [];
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

/** New canvas: pick a size, then open a fresh board in the current folder. */
async function newDocumentFlow(): Promise<void> {
  const folderId = inTrash.value ? DEFAULT_FOLDER_ID : currentFolderId.value;
  const size = await pickCanvasSize();
  if (!size) return;
  // 打开文件：同一个选择器里可以是图片、.hcpcan 或 .psd。
  if (size.presetId === CANVAS_CHOICE_OPEN_FILE) {
    importInput.value?.click();
    return;
  }
  emit("open-board", {
    kind: "new",
    folderId,
    width: size.width,
    height: size.height,
    animation: Boolean(size.animation),
  });
}

/** Moves the multi-selection into a folder picked (or created) in-app. */
async function moveSelectedFlow(): Promise<void> {
  const ids = [...selectedIds.value];
  if (!ids.length) return;
  const choice = await pickFolder({
    title: `移动 ${ids.length} 个项目`,
    message: "选择目标文件夹，或先新建一个再移动。",
    folders: props.library.listFolders().map((folder) => ({ id: folder.id, name: folder.name })),
    selectedId: currentFolderId.value,
    confirmLabel: "移动",
    createLabel: "新建文件夹…",
  });
  if (!choice) return;
  const targetId = choice.kind === "pick" ? choice.folderId : await createFolderFlow();
  if (!targetId) return;
  await props.library.moveDocuments(ids, targetId);
  selectedIds.value = [];
  selectMode.value = false;
  currentFolderId.value = targetId;
  await refresh();
}

/** Sends the selection to the trash. */
async function trashSelected(): Promise<void> {
  await props.library.moveToTrash([...selectedIds.value]);
  selectedIds.value = [];
  selectMode.value = false;
  await refresh();
}

/** Restores the selection from trash into the default folder. */
async function restoreSelected(): Promise<void> {
  await props.library.restoreFromTrash([...selectedIds.value], DEFAULT_FOLDER_ID);
  selectedIds.value = [];
  selectMode.value = false;
  currentFolderId.value = DEFAULT_FOLDER_ID;
  await refresh();
}

/** Permanently deletes the selection after a danger confirm. */
async function deleteSelectedForever(): Promise<void> {
  const count = selectedIds.value.length;
  const ok = await confirmAction({
    title: `永久删除 ${count} 个项目？`,
    message: "这些作品会直接从磁盘移除，无法恢复，也无法撤销。",
    confirmLabel: "永久删除",
    danger: true,
  });
  if (!ok) return;
  await props.library.deleteForever([...selectedIds.value]);
  selectedIds.value = [];
  selectMode.value = false;
  await refresh();
}

/** Empties the whole trash after a danger confirm. */
async function emptyTrashFlow(): Promise<void> {
  const ok = await confirmAction({
    title: "清空回收站？",
    message: "回收站里的全部作品会被永久删除，无法恢复，也无法撤销。",
    confirmLabel: "清空回收站",
    danger: true,
  });
  if (!ok) return;
  await props.library.emptyTrash();
  await refresh();
}

/**
 * Imports whatever the merged picker returned.
 * A picture becomes a new gallery document. `.hcpcan` and `.psd` open with their layers.
 */
function onImportFile(): void {
  const file = importInput.value?.files?.[0];
  if (importInput.value) importInput.value.value = "";
  if (!file) return;
  importGalleryFile({
    file,
    folderId: inTrash.value ? DEFAULT_FOLDER_ID : currentFolderId.value,
    library: props.library,
    pluginFormats: pluginFormats.value,
    refresh,
    openDoc: (docId) => emit("open-board", { kind: "open", docId }),
  });
}

/**
 * Opens the cover picker for one folder. Thumbnails are fetched here because
 * only the gallery holds the OPFS handles; URLs are revoked when it closes.
 */
async function openCoverFlow(folderId: string): Promise<void> {
  const folder = folders.value.find((entry) => entry.id === folderId);
  if (!folder) return;
  const candidates = props.library.listCoverCandidates(folderId);
  if (!candidates.length) {
    notify(
      ALLOW_CROSS_FOLDER_COVER
        ? "图库里还没有作品，先新建或导入一张再设封面"
        : "此文件夹还没有作品，先新建或导入一张再设封面",
      "info",
    );
    return;
  }
  const folderNames = new Map(folders.value.map((entry) => [entry.id, entry.name]));
  const items: CoverItem[] = [];
  const urls: string[] = [];
  for (const doc of candidates) {
    const url = await props.library.thumbObjectUrl(doc);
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
    await props.library.setFolderCover(folderId, choice.kind === "clear" ? null : choice.id);
    await refresh();
  } finally {
    for (const url of urls) URL.revokeObjectURL(url);
  }
}

/** Folder long-press timer and the pointer origin that started it. */
let pressTimer = 0;
let pressOrigin: { x: number; y: number } | null = null;

/** Cancels a pending long press (pointer up, leave, or movement). */
function cancelFolderPress(): void {
  window.clearTimeout(pressTimer);
  pressTimer = 0;
  pressOrigin = null;
}

/** Starts the long-press timer for one folder chip. */
function onFolderPointerDown(event: PointerEvent, folderId: string): void {
  if (event.button !== 0 || folderId === TRASH_FOLDER_ID) return;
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
    void openCoverFlow(folderId);
  }, LONG_PRESS_MS);
}

/** A dragged finger cancels the long press. */
function onFolderPointerMove(event: PointerEvent): void {
  if (!pressOrigin) return;
  const dx = event.clientX - pressOrigin.x;
  const dy = event.clientY - pressOrigin.y;
  if (Math.hypot(dx, dy) > LONG_PRESS_SLOP) cancelFolderPress();
}

/** Desktop equivalent of the long press: right-click a folder chip. */
function onFolderContextMenu(event: MouseEvent, folderId: string): void {
  if (folderId === TRASH_FOLDER_ID) return;
  event.preventDefault();
  cancelFolderPress();
  void openCoverFlow(folderId);
}

/** Formats an ISO timestamp for card captions. */
function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString("zh-CN");
  } catch {
    return iso;
  }
}

/**
 * CSS vars for a preview "paper" that keeps the document's canvas ratio
 * (画世界 Pro style: silhouette follows the work, not a fixed landscape box).
 */
function thumbPaperStyle(doc: GalleryDocument): Record<string, string> {
  const w = Math.max(1, doc.width || 4);
  const h = Math.max(1, doc.height || 3);
  return {
    "--doc-ar": `${w} / ${h}`,
    "--doc-w": String(w),
    "--doc-h": String(h),
  };
}

/** Escape leaves background picking, or finishes background placement. */
function onBackgroundPickKey(event: KeyboardEvent): void {
  if (event.key !== "Escape") return;
  if (backgroundPickActive.value) endBackgroundPick();
  if (backgroundAdjustActive.value) void finishBackgroundAdjust();
}

/** Starts a drag that moves the gallery background. */
function onAdjustPointerDown(event: PointerEvent): void {
  if (event.button !== 0) return;
  const placement = getGalleryBackgroundPlacement();
  adjustDrag = {
    pointerId: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    offsetX: placement.offsetX,
    offsetY: placement.offsetY,
  };
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
}

/** Moves the background with the active drag. */
function onAdjustPointerMove(event: PointerEvent): void {
  if (!adjustDrag || event.pointerId !== adjustDrag.pointerId) return;
  previewGalleryBackgroundPlacement({
    ...getGalleryBackgroundPlacement(),
    offsetX: adjustDrag.offsetX + (event.clientX - adjustDrag.x),
    offsetY: adjustDrag.offsetY + (event.clientY - adjustDrag.y),
  });
}

/** Saves the background position when the drag ends. */
function onAdjustPointerUp(event: PointerEvent): void {
  if (!adjustDrag || event.pointerId !== adjustDrag.pointerId) return;
  adjustDrag = null;
  void saveGalleryBackgroundPlacement(getGalleryBackgroundPlacement());
}

/** Wheel zoom while placing the background. */
function onAdjustWheel(event: WheelEvent): void {
  const placement = getGalleryBackgroundPlacement();
  const next = clampBackgroundScale(placement.scale + (event.deltaY < 0 ? 0.05 : -0.05));
  adjustScalePercent.value = Math.round(next * 100);
  void saveGalleryBackgroundPlacement({ ...placement, scale: next });
}

/** Scale slider on the placement bar. */
function onAdjustScaleInput(event: Event): void {
  const next = clampBackgroundScale(Number((event.target as HTMLInputElement).value) / 100);
  adjustScalePercent.value = Math.round(next * 100);
  void saveGalleryBackgroundPlacement({ ...getGalleryBackgroundPlacement(), scale: next });
}

/** Saves the current placement and leaves background adjustment. */
async function finishBackgroundAdjust(): Promise<void> {
  adjustDrag = null;
  await saveGalleryBackgroundPlacement(getGalleryBackgroundPlacement());
  endBackgroundAdjust();
}

/** Entering pick mode drops multi-select and leaves the trash, which cannot supply a background. */
watch(backgroundPickActive, (active) => {
  if (!active) return;
  selectMode.value = false;
  selectedIds.value = [];
  selectionAnchorId = null;
  if (currentFolderId.value === TRASH_FOLDER_ID) {
    currentFolderId.value = DEFAULT_FOLDER_ID;
    void refresh();
  }
});

/** Placement mode shows the current scale and drops multi-select. */
watch(backgroundAdjustActive, (active) => {
  if (!active) return;
  selectMode.value = false;
  selectedIds.value = [];
  selectionAnchorId = null;
  adjustScalePercent.value = Math.round(getGalleryBackgroundPlacement().scale * 100);
});

onMounted(() => {
  void refresh();
  void restoreGalleryBackground();
  window.addEventListener("keydown", onBackgroundPickKey);
  bindPluginGallery({
    folders: () => props.library.listFolders().map((folder) => ({ id: folder.id, name: folder.name })),
    documents: (folder) => {
      const folderId = folder || currentFolderId.value;
      return props.library.listDocuments(folderId).map((doc) => ({
        id: doc.id,
        title: doc.title,
        folder: doc.folderId,
      }));
    },
    thumbnail: async (id) => {
      const doc = props.library.getDocument(id);
      if (!doc) return [];
      const url = await props.library.thumbObjectUrl(doc);
      if (!url) return [];
      const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
      URL.revokeObjectURL(url);
      return Array.from(bytes);
    },
    create: async (width, height, title) => {
      const doc = await props.library.createDocument({
        folderId: currentFolderId.value,
        title,
        width,
        height,
      });
      return { id: doc.id, width: doc.width, height: doc.height, title: doc.title };
    },
  });
  void refreshPluginEntries().then(() => {
    setSamplePlugins([...pluginSampleIds.value]);
  });
});

onBeforeUnmount(() => {
  bindPluginGallery(null);
  window.removeEventListener("keydown", onBackgroundPickKey);
  endBackgroundPick();
  if (backgroundAdjustActive.value) void finishBackgroundAdjust();
  cancelFolderPress();
  cancelDocPress();
  endSelectDrag(false);
  clearUrls();
});

defineExpose({ refresh });
</script>

<template>
  <div
    :class="GALLERY_SHELL_CLASS"
    :data-bg-picking="backgroundPickActive ? '1' : undefined"
    :data-bg-adjusting="backgroundAdjustActive ? '1' : undefined"
    :data-selecting="selectMode ? '1' : undefined"
  >
    <header class="gallery-topbar flex shrink-0 items-center justify-between gap-3 border-b border-[var(--ui-line)] px-4 pb-3 pt-[calc(12px+var(--hcp-safe-top))]">
      <div class="gallery-topbar-left">
        <h1 class="m-0 text-[length:var(--ui-font-xl)]">Hello Creating! Painter</h1>
        <p class="gallery-subtitle mb-0 mt-0.5 text-[length:var(--ui-font-sm)] text-[var(--ui-muted)]">图库</p>
      </div>
      <div class="gallery-topbar-right flex min-w-0 flex-nowrap justify-end gap-1.5 overflow-x-auto [html[data-chrome=float]_&_.ws-btn>span:not(.ws-btn-icon)]:hidden [html[data-chrome=float]_&_.ws-btn]:!h-[44px] [html[data-chrome=float]_&_.ws-btn]:!w-[44px] [html[data-chrome=float]_&_.ws-btn]:!justify-center [html[data-chrome=float]_&_.ws-btn]:!p-0 [html[data-chrome=float]_&_.ws-btn_.ws-btn-icon]:!mr-0 [html[data-chrome=float]_&_.ws-btn_.ws-btn-icon]:!inline-flex [html[data-chrome=float]_&_.ws-btn_.ws-btn-icon]:!items-center [html[data-chrome=float]_&_.ws-btn_.ws-btn-icon]:!justify-center [html[data-chrome=float]_&_.ws-btn_.ws-btn-icon]:!text-[0px] [html[data-chrome=float]_&_.ws-btn_.ws-btn-icon]:!leading-[0] [html[data-chrome=float]_&_.ws-btn_.ws-btn-icon]:!align-middle [html[data-chrome=float]_&_.ws-btn-icon_svg]:!h-[22px] [html[data-chrome=float]_&_.ws-btn-icon_svg]:!w-[22px]">
        <SettingsDialog :library="library" rounded />
        <button type="button" :class="GALLERY_TOP_BTN_CLASS" data-tooltip="清除最近" aria-label="清除最近" @click="library.clearRecent().then(refresh)">
          <span :class="WS_BTN_ICON_CLASS" v-html="iconHtml('history')"></span><span>清除最近</span>
        </button>
        <button
          v-show="inTrash"
          type="button"
          :class="GALLERY_TOP_DANGER_BTN_CLASS"
          data-tooltip="清空回收站"
          aria-label="清空回收站"
          @click="emptyTrashFlow"
        >
          <span :class="WS_BTN_ICON_CLASS" v-html="iconHtml('delete_forever')"></span><span>清空回收站</span>
        </button>
        <button
          type="button"
          :class="[GALLERY_TOP_BTN_CLASS, selectMode ? GALLERY_TOP_ACTIVE_BTN_CLASS : '']"
          data-tooltip="选择"
          aria-label="选择"
          @click="toggleSelectMode"
        >
          <span :class="WS_BTN_ICON_CLASS" v-html="iconHtml('checklist')"></span><span>{{ selectMode ? "取消选择" : "选择" }}</span>
        </button>
        <button
          type="button"
          :class="GALLERY_NEW_PRIMARY_CLASS"
          data-tooltip="新建画布"
          aria-label="新建画布"
          @click="newDocumentFlow"
        >
          <span :class="WS_BTN_ICON_CLASS" v-html="iconHtml('add')"></span><span class="[html[data-chrome=float]_&]:hidden">新建画布</span>
        </button>
        <input
          ref="importInput"
          type="file"
          class="hidden"
          :accept="importAccept"
          @change="onImportFile"
        />
      </div>
    </header>

    <div class="gallery-scroll min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain [touch-action:pan-y]">
    <section class="gallery-recent-block px-4 pb-1 pt-2.5">
      <div class="gallery-section-head mb-2 text-[length:var(--ui-font-sm)] text-[var(--ui-muted)]">最近打开</div>
      <div class="gallery-recent-list flex gap-2.5 overflow-x-auto overflow-y-hidden pb-2">
        <p v-if="!recent.length" class="gallery-recent-empty mx-4 my-3 text-[length:var(--ui-font-md)] text-[var(--ui-muted)]">暂无最近打开</p>
        <button
          v-for="doc in recent"
          :key="doc.id"
          type="button"
          class="gallery-recent-card flex w-[140px] shrink-0 cursor-pointer flex-col gap-0 border-none bg-transparent p-0 text-center text-[length:var(--ui-font-xs)] text-inherit"
          @click="openRecent(doc)"
        >
          <div class="gallery-thumb flex h-[var(--thumb-slot-h)] w-full items-center justify-center overflow-visible bg-transparent [--thumb-slot-h:112px]">
            <div :class="GALLERY_THUMB_PAPER_CLASS" :style="thumbPaperStyle(doc)">
              <img v-if="thumbs[`recent-${doc.id}`]" class="gallery-thumb-img block h-full w-full object-cover" :src="thumbs[`recent-${doc.id}`]" alt="" />
              <div v-else class="gallery-thumb-placeholder grid h-full w-full place-items-center text-[var(--ui-muted)]"></div>
            </div>
          </div>
          <span class="block overflow-hidden text-ellipsis whitespace-nowrap px-1 pt-2 text-[length:var(--ui-font-sm)] font-semibold">{{ doc.title }}</span>
        </button>
      </div>
    </section>

    <div class="gallery-folder-strip sticky top-0 z-[2] flex gap-2 overflow-x-auto overflow-y-hidden border-b border-[var(--ui-line)] bg-[var(--ui-bg)] px-4 py-2 [.has-gallery-bg_&]:bg-[color-mix(in_srgb,var(--ui-bg)_80%,transparent)] [.has-gallery-bg_&]:backdrop-blur-[var(--ui-glass-blur)] [.has-gallery-bg_&]:backdrop-saturate-[140%] [[data-selecting='1']_&]:!border-b-[var(--ui-accent)] [[data-bg-picking='1']_&]:!border-b-[var(--ui-accent)] [[data-selecting='1']_&]:!bg-[var(--ui-accent)] [[data-bg-picking='1']_&]:!bg-[var(--ui-accent)] [[data-selecting='1']_&]:[backdrop-filter:none]! [[data-bg-picking='1']_&]:[backdrop-filter:none]!">
      <button
        v-for="folder in folders"
        :key="folder.id"
        type="button"
        :class="[GALLERY_FOLDER_CHIP_CLASS, folderChipActive(folder.id === currentFolderId)]"
        title="长按设置封面"
        @click="openFolder(folder.id)"
        @pointerdown="onFolderPointerDown($event, folder.id)"
        @pointermove="onFolderPointerMove"
        @pointerup="cancelFolderPress"
        @pointercancel="cancelFolderPress"
        @pointerleave="cancelFolderPress"
        @contextmenu="onFolderContextMenu($event, folder.id)"
      >
        <span v-if="covers[folder.id]" class="gallery-folder-cover h-[22px] w-[22px] shrink-0 overflow-hidden rounded-[calc(var(--ui-radius-control)/2)] border border-[var(--ui-line-strong)] bg-[var(--ui-bg)]">
          <img class="gallery-folder-cover-img block h-full w-full object-cover" :src="covers[folder.id]" alt="" />
        </span>
        <span v-else class="gallery-folder-icon text-[length:var(--ui-icon-sm)]" v-html="iconHtml('folder')"></span>
        <span>{{ folder.name }}</span>
      </button>
      <button
        type="button"
        :class="[GALLERY_FOLDER_CHIP_CLASS, folderChipActive(inTrash)]"
        @click="openFolder(TRASH_FOLDER_ID)"
      >
        <span class="gallery-folder-icon text-[length:var(--ui-icon-sm)]" v-html="iconHtml('delete')"></span>
        <span>回收站</span>
      </button>
      <button
        type="button"
        :class="[GALLERY_FOLDER_CHIP_CLASS, 'border-dashed !text-[var(--ui-muted)] hover:!border-[var(--ui-accent)] hover:!text-[var(--ui-text)]']"
        aria-label="新建文件夹"
        @click="createFolderFlow"
      >
        <span class="gallery-folder-icon text-[length:var(--ui-icon-sm)]" v-html="iconHtml('add')"></span><span>新建</span>
      </button>
    </div>

    <div
      class="gallery-doc-grid grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] content-start gap-3 p-4 [html[data-handset='1']_&]:!grid-cols-2"
      :class="{ 'is-selecting': selectMode }"
    >
      <p v-if="!docs.length" class="gallery-empty mx-4 my-3 text-[length:var(--ui-font-md)] text-[var(--ui-muted)]">此文件夹为空。点「新建画布」开始。</p>
      <button
        v-for="doc in docs"
        :key="doc.id"
        type="button"
        class="gallery-doc-card relative flex cursor-pointer flex-col items-stretch border-none bg-transparent p-0 text-center text-inherit [.is-selecting_&]:[touch-action:pan-y]"
        :data-doc-id="doc.id"
        :class="{ 'is-selected': selectedIds.includes(doc.id) }"
        title="长按或右键重命名"
        @pointerdown="onDocRenamePointerDown($event, doc)"
        @pointermove="onDocRenamePointerMove"
        @pointerup="cancelDocPress"
        @pointercancel="cancelDocPress"
        @contextmenu="onDocContextMenu($event, doc)"
        @click="openDocument(doc, $event)"
      >
        <span v-if="selectMode" class="gallery-select-mark absolute left-1.5 top-1.5 z-[var(--ui-z-raised)] grid h-[22px] w-[22px] place-items-center border border-[var(--ui-text)] bg-[var(--ui-scrim)] text-[length:var(--ui-font-sm)]" aria-hidden="true">{{ selectedIds.includes(doc.id) ? "✓" : "" }}</span>
        <div class="gallery-thumb flex h-[var(--thumb-slot-h)] w-full items-center justify-center overflow-visible bg-transparent [--thumb-slot-h:148px]">
          <div
            :class="[GALLERY_THUMB_PAPER_CLASS, selectedIds.includes(doc.id) ? 'outline outline-2 outline-offset-2 outline-[var(--ui-accent)]' : '']"
            :style="thumbPaperStyle(doc)"
          >
            <img v-if="thumbs[doc.id]" class="gallery-thumb-img block h-full w-full object-cover" :src="thumbs[doc.id]" alt="" />
            <div v-else class="gallery-thumb-placeholder grid h-full w-full place-items-center text-[var(--ui-muted)]">
              <span class="gallery-thumb-ph-icon text-[length:var(--ui-icon-xl)]" v-html="iconHtml('image')"></span>
            </div>
          </div>
        </div>
        <div class="gallery-doc-meta flex flex-col items-center gap-0.5 px-1 pt-2">
          <span class="gallery-doc-title max-w-full overflow-hidden text-ellipsis whitespace-nowrap text-[length:var(--ui-font-sm)] font-semibold">{{ doc.title }}</span>
          <span class="gallery-doc-time text-[length:var(--ui-font-xs)] text-[var(--ui-muted)]">{{ formatTime(doc.updatedAt) }}</span>
        </div>
      </button>
    </div>
    </div>

    <div v-if="backgroundPickActive" :class="GALLERY_BAR_CLASS">
      <span class="whitespace-nowrap">点一张作品作为图库背景</span>
      <button type="button" :class="GALLERY_TOP_BTN_CLASS" @click="endBackgroundPick">取消</button>
    </div>

    <div
      v-if="backgroundAdjustActive"
      class="gallery-bg-adjust-layer fixed inset-0 z-[var(--ui-z-float)] cursor-grab [touch-action:none]"
      @pointerdown="onAdjustPointerDown"
      @pointermove="onAdjustPointerMove"
      @pointerup="onAdjustPointerUp"
      @pointercancel="onAdjustPointerUp"
      @wheel.prevent="onAdjustWheel"
    ></div>
    <div v-if="backgroundAdjustActive" :class="[GALLERY_BAR_CLASS, '!z-[calc(var(--ui-z-float)+1)]']">
      <span class="whitespace-nowrap">拖动移动背景，滚轮缩放</span>
      <label class="gallery-bg-adjust-scale flex items-center gap-1.5">
        <span class="whitespace-nowrap">缩放</span>
        <input
          type="range"
          min="25"
          max="400"
          step="1"
          class="w-[120px]"
          :value="adjustScalePercent"
          aria-label="背景缩放"
          @input="onAdjustScaleInput"
        />
        <span>{{ adjustScalePercent }}</span>
      </label>
      <button type="button" :class="[GALLERY_TOP_BTN_CLASS, '!bg-[var(--ui-accent)] !font-semibold !text-[var(--ui-on-accent)] hover:!bg-[var(--ui-accent-strong)]']" @click="finishBackgroundAdjust">完成</button>
    </div>

    <div :class="[GALLERY_BAR_CLASS, '[html[data-chrome=float]_&_.ws-btn]:!h-auto [html[data-chrome=float]_&_.ws-btn]:!flex-col [html[data-chrome=float]_&_.ws-btn]:!justify-center [html[data-chrome=float]_&_.ws-btn]:!gap-1 [html[data-chrome=float]_&_.ws-btn]:!px-2.5 [html[data-chrome=float]_&_.ws-btn]:!py-1.5 [html[data-chrome=float]_&_.ws-btn]:!text-[11px] [html[data-chrome=float]_&_.ws-btn_.ws-btn-icon]:!mr-0', { hidden: !selectionVisible }]">
      <span class="whitespace-nowrap">已选 <strong>{{ selectedIds.length }}</strong></span>
      <button v-if="docs.length" type="button" :class="GALLERY_TOP_BTN_CLASS" @click="selectAllVisible">
        <span :class="WS_BTN_ICON_CLASS" v-html="iconHtml(allVisibleSelected ? 'deselect' : 'checklist')"></span><span>{{ allVisibleSelected ? "取消全选" : "全选" }}</span>
      </button>
      <button v-if="!inTrash && selectedIds.length === 1" type="button" :class="GALLERY_TOP_BTN_CLASS" @click="renameSelectedFlow">
        <span :class="WS_BTN_ICON_CLASS" v-html="iconHtml('edit')"></span><span>重命名</span>
      </button>
      <button v-if="!inTrash && selectedIds.length" type="button" :class="GALLERY_TOP_BTN_CLASS" @click="moveSelectedFlow">
        <span :class="WS_BTN_ICON_CLASS" v-html="iconHtml('drive_file_move')"></span><span>移动到…</span>
      </button>
      <button v-if="!inTrash && selectedIds.length" type="button" :class="GALLERY_TOP_DANGER_BTN_CLASS" @click="trashSelected">
        <span :class="WS_BTN_ICON_CLASS" v-html="iconHtml('delete')"></span><span>移入回收站</span>
      </button>
      <template v-else-if="selectedIds.length">
        <button type="button" :class="GALLERY_TOP_BTN_CLASS" @click="restoreSelected">
          <span :class="WS_BTN_ICON_CLASS" v-html="iconHtml('restore_from_trash')"></span><span>恢复</span>
        </button>
        <button type="button" :class="GALLERY_TOP_DANGER_BTN_CLASS" @click="deleteSelectedForever">
          <span :class="WS_BTN_ICON_CLASS" v-html="iconHtml('delete_forever')"></span><span>永久删除</span>
        </button>
      </template>
    </div>
  </div>
</template>
