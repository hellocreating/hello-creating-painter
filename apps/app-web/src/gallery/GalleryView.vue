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
import {
  BOARD_MENU_DIVIDER_CLASS,
  BOARD_MENU_ITEM_CLASS,
  BOARD_POPOVER_SURFACE_CLASS,
} from "../ui/popover-surface-tw";
import {
  BTN_DANGER_GHOST_CLASS,
  BTN_SEGMENT_ACTIVE_CLASS,
  BTN_SEGMENT_GROUP_CLASS,
  BTN_SEGMENT_ITEM_CLASS,
  MENU_ITEM_ICON_CLASS,
} from "../ui/button-tw";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { platformHost } from "../platform-host";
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

const GALLERY_CARD_MENU_BTN_CLASS =
  "inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border border-[var(--ui-line)] bg-[color-mix(in_srgb,var(--ui-panel)_84%,transparent)] p-0 text-[13px] font-bold leading-none text-[var(--ui-text)] shadow-[var(--ui-shadow-1)] backdrop-blur-[var(--ui-glass-blur)] [transition:background_120ms_ease,opacity_120ms_ease] hover:bg-[var(--ui-panel)]";
const GALLERY_CARD_MENU_CLASS =
  `absolute right-1.5 top-9 z-[12] flex w-[144px] flex-col gap-0.5 p-1.5 text-left ${BOARD_POPOVER_SURFACE_CLASS}`;
const GALLERY_CARD_MENU_DANGER_CLASS =
  `${BTN_DANGER_GHOST_CLASS} flex w-full items-center justify-start gap-2.5 !min-h-[32px] [@media(pointer:coarse)]:!min-h-[40px] [html[data-chrome=float]_&]:!min-h-[40px] !rounded-[9px] !px-2.5 !py-1 text-left text-[13px] font-medium`;

const currentFolderId = ref(DEFAULT_FOLDER_ID);
const selectMode = ref(false);
const selectedIds = ref<string[]>([]);
const folders = ref<GalleryFolder[]>([]);
const folderCounts = ref<Record<string, number>>({});
const docs = ref<GalleryDocument[]>([]);
const recent = ref<GalleryDocument[]>([]);
const openCardMenuId = ref<string | null>(null);
const subFolders = computed(() => folders.value.filter((f) => f.id !== DEFAULT_FOLDER_ID));
const currentFolder = computed(() => folders.value.find((f) => f.id === currentFolderId.value) ?? null);
const isRootFolder = computed(() => currentFolderId.value === DEFAULT_FOLDER_ID);
/** Object URLs by document id (and `recent-<id>`), revoked on every refresh. */
const thumbs = ref<Record<string, string>>({});
/** Folder cover object URLs by folder id. */
const covers = ref<Record<string, string>>({});
const importInput = ref<HTMLInputElement | null>(null);
/** Built-in formats first, then extensions claimed by enabled plugin importers. */
const importAccept = computed(() => {
  if (platformHost.isNativeShell()) return "*/*";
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
  openCardMenuId.value = null;
  const folderList = props.library.listFolders();
  folders.value = folderList;
  const nextCounts: Record<string, number> = {};
  for (const folder of folderList) {
    nextCounts[folder.id] = props.library.listDocuments(folder.id).length;
  }
  folderCounts.value = nextCounts;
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

/** Toggles the overflow menu on a folder stack or artwork card. */
function toggleCardMenu(id: string): void {
  openCardMenuId.value = openCardMenuId.value === id ? null : id;
}

/** Moves one document directly from its card menu into a chosen folder. */
async function moveSingleDoc(doc: GalleryDocument): Promise<void> {
  openCardMenuId.value = null;
  const choice = await pickFolder({
    title: `移动「${doc.title}」到`,
    message: "选择目标文件夹，或先新建一个再移动。",
    folders: props.library.listFolders().map((folder) => ({ id: folder.id, name: folder.name })),
    selectedId: doc.folderId,
    confirmLabel: "移动",
    createLabel: "新建文件夹…",
  });
  if (!choice) return;
  const targetId = choice.kind === "pick" ? choice.folderId : await createFolderFlow();
  if (!targetId) return;
  await props.library.moveDocuments([doc.id], targetId);
  await refresh();
}

/** Moves one document directly to Trash from its card menu. */
async function trashSingleDoc(doc: GalleryDocument): Promise<void> {
  openCardMenuId.value = null;
  await props.library.moveToTrash([doc.id]);
  await refresh();
}

/** Restores one trashed document directly from its card menu. */
async function restoreSingleDoc(doc: GalleryDocument): Promise<void> {
  openCardMenuId.value = null;
  await props.library.restoreFromTrash([doc.id], DEFAULT_FOLDER_ID);
  await refresh();
}

/** Permanently deletes one trashed document after confirmation. */
async function deleteSingleDocForever(doc: GalleryDocument): Promise<void> {
  openCardMenuId.value = null;
  const ok = await confirmAction({
    title: "永久删除",
    message: `确定要永久删除「${doc.title}」吗？删除后无法恢复。`,
    confirmLabel: "永久删除",
    danger: true,
  });
  if (!ok) return;
  await props.library.deleteForever([doc.id]);
  await refresh();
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
      <div class="gallery-topbar-left flex min-w-0 items-center gap-3">
        <template v-if="isRootFolder || inTrash">
          <div class="min-w-0">
            <h1 class="m-0 truncate text-[length:var(--ui-font-xl)] font-bold tracking-[-0.01em]">图库</h1>
          </div>
          <div :class="[BTN_SEGMENT_GROUP_CLASS, 'shrink-0']" role="tablist" aria-label="图库视图">
            <button
              type="button"
              role="tab"
              :class="[BTN_SEGMENT_ITEM_CLASS, !inTrash ? BTN_SEGMENT_ACTIVE_CLASS : '']"
              :aria-selected="!inTrash"
              @click="openFolder(DEFAULT_FOLDER_ID)"
            >
              全部
            </button>
            <button
              type="button"
              role="tab"
              :class="[BTN_SEGMENT_ITEM_CLASS, inTrash ? BTN_SEGMENT_ACTIVE_CLASS : '']"
              :aria-selected="inTrash"
              @click="openFolder(TRASH_FOLDER_ID)"
            >
              回收站
            </button>
          </div>
        </template>
        <template v-else>
          <button
            type="button"
            :class="[GALLERY_TOP_BTN_CLASS, 'shrink-0 !px-2.5']"
            aria-label="返回图库"
            @click="openFolder(DEFAULT_FOLDER_ID)"
          >
            <span :class="WS_BTN_ICON_CLASS" v-html="iconHtml('arrow_back')"></span><span>图库</span>
          </button>
          <h1 class="m-0 truncate text-[length:var(--ui-font-lg)] font-bold">{{ currentFolder?.name || "文件夹" }}</h1>
          <button
            type="button"
            :class="[GALLERY_TOP_BTN_CLASS, 'shrink-0 !min-h-[28px] !px-2.5 !text-[12px]']"
            @click="openCoverFlow(currentFolderId)"
          >
            设封面
          </button>
        </template>
      </div>
      <div class="gallery-topbar-right flex min-w-0 flex-nowrap justify-end gap-1.5 overflow-x-auto [html[data-chrome=float]_&_.ws-btn>span:not(.ws-btn-icon)]:hidden [html[data-chrome=float]_&_.ws-btn]:!h-[44px] [html[data-chrome=float]_&_.ws-btn]:!w-[44px] [html[data-chrome=float]_&_.ws-btn]:!justify-center [html[data-chrome=float]_&_.ws-btn]:!p-0 [html[data-chrome=float]_&_.ws-btn_.ws-btn-icon]:!mr-0 [html[data-chrome=float]_&_.ws-btn_.ws-btn-icon]:!inline-flex [html[data-chrome=float]_&_.ws-btn_.ws-btn-icon]:!items-center [html[data-chrome=float]_&_.ws-btn_.ws-btn-icon]:!justify-center [html[data-chrome=float]_&_.ws-btn_.ws-btn-icon]:!text-[0px] [html[data-chrome=float]_&_.ws-btn_.ws-btn-icon]:!leading-[0] [html[data-chrome=float]_&_.ws-btn_.ws-btn-icon]:!align-middle [html[data-chrome=float]_&_.ws-btn-icon_svg]:!h-[22px] [html[data-chrome=float]_&_.ws-btn-icon_svg]:!w-[22px]">
        <button
          v-if="!inTrash"
          type="button"
          :class="GALLERY_TOP_BTN_CLASS"
          data-tooltip="新建文件夹"
          aria-label="新建文件夹"
          @click="createFolderFlow"
        >
          <span :class="WS_BTN_ICON_CLASS" v-html="iconHtml('create_new_folder')"></span><span>新建文件夹</span>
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
          <span :class="WS_BTN_ICON_CLASS" v-html="iconHtml('checklist')"></span><span>{{ selectMode ? "完成" : "选择" }}</span>
        </button>
        <SettingsDialog :library="library" rounded />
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

    <div class="gallery-scroll min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain [touch-action:pan-y]" @click="openCardMenuId = null">
    <section v-if="isRootFolder && recent.length" class="gallery-recent-block px-4 pb-1 pt-2.5">
      <div class="gallery-section-head mb-2 flex items-center justify-between text-[length:var(--ui-font-sm)] text-[var(--ui-muted)]">
        <span>最近打开</span>
        <button
          type="button"
          class="cursor-pointer rounded-[7px] border-0 bg-transparent px-2 py-0.5 text-[12px] text-[var(--ui-muted)] [transition:background_120ms_ease,color_120ms_ease] hover:bg-[var(--ui-hover)] hover:text-[var(--ui-text)]"
          @click.stop="library.clearRecent().then(refresh)"
        >
          清除
        </button>
      </div>
      <div class="gallery-recent-list flex gap-2.5 overflow-x-auto overflow-y-hidden pb-2">
        <button
          v-for="doc in recent"
          :key="doc.id"
          type="button"
          class="gallery-recent-card flex w-[136px] shrink-0 cursor-pointer flex-col gap-0 border-none bg-transparent p-0 text-center text-[length:var(--ui-font-xs)] text-inherit"
          @click="openRecent(doc)"
        >
          <div class="gallery-thumb flex h-[var(--thumb-slot-h)] w-full items-center justify-center overflow-visible bg-transparent [--thumb-slot-h:104px]">
            <div :class="GALLERY_THUMB_PAPER_CLASS" :style="thumbPaperStyle(doc)">
              <img v-if="thumbs[`recent-${doc.id}`]" class="gallery-thumb-img block h-full w-full object-cover" :src="thumbs[`recent-${doc.id}`]" alt="" />
              <div v-else class="gallery-thumb-placeholder grid h-full w-full place-items-center text-[var(--ui-muted)]"></div>
            </div>
          </div>
          <span class="block overflow-hidden text-ellipsis whitespace-nowrap px-1 pt-2 text-[length:var(--ui-font-sm)] font-semibold">{{ doc.title }}</span>
        </button>
      </div>
    </section>

    <div
      class="gallery-doc-grid grid grid-cols-[repeat(auto-fill,minmax(164px,1fr))] content-start gap-4 p-4 [html[data-handset='1']_&]:!grid-cols-2"
      :class="{ 'is-selecting': selectMode }"
    >
      <!-- Procreate-style Stack folder cards rendered ahead of artworks in the root gallery. -->
      <template v-if="isRootFolder">
        <div
          v-for="folder in subFolders"
          :key="folder.id"
          class="gallery-folder-stack relative flex flex-col items-stretch text-center"
        >
          <button
            type="button"
            class="group relative flex w-full cursor-pointer flex-col items-stretch border-none bg-transparent p-0 text-center text-inherit"
            :aria-label="`打开文件夹 ${folder.name}`"
            @click="openFolder(folder.id)"
            @pointerdown="onFolderPointerDown($event, folder.id)"
            @pointermove="onFolderPointerMove"
            @pointerup="cancelFolderPress"
            @pointercancel="cancelFolderPress"
            @pointerleave="cancelFolderPress"
            @contextmenu="onFolderContextMenu($event, folder.id)"
          >
            <div class="relative flex h-[148px] w-full items-center justify-center px-2 pt-2">
              <div class="relative aspect-[4/3] w-full max-w-[176px]">
                <div class="pointer-events-none absolute inset-x-2 -top-2 h-full rounded-[12px] border border-[var(--ui-line)] bg-[var(--ui-panel-2)] opacity-60 [transform:rotate(-3deg)]"></div>
                <div class="pointer-events-none absolute inset-x-1 -top-1 h-full rounded-[12px] border border-[var(--ui-line)] bg-[var(--ui-panel-2)] opacity-85 [transform:rotate(2deg)]"></div>
                <div class="relative grid h-full w-full place-items-center overflow-hidden rounded-[12px] border border-[var(--ui-line-strong)] bg-[var(--ui-panel)] shadow-[var(--ui-shadow-1)] [transition:transform_140ms_ease] group-hover:scale-[1.015]">
                  <img v-if="covers[folder.id]" class="block h-full w-full object-cover" :src="covers[folder.id]" alt="" />
                  <div v-else class="flex flex-col items-center gap-1 text-[var(--ui-muted)]">
                    <span class="inline-flex [&_svg]:h-7 [&_svg]:w-7" v-html="iconHtml('folder')"></span>
                  </div>
                  <span class="absolute bottom-1.5 right-1.5 rounded-full bg-[color-mix(in_srgb,var(--ui-bg)_78%,transparent)] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[var(--ui-text)] backdrop-blur-sm">
                    {{ folderCounts[folder.id] ?? 0 }}
                  </span>
                </div>
              </div>
            </div>
            <div class="flex flex-col items-center gap-0.5 px-1 pt-2">
              <span class="max-w-full overflow-hidden text-ellipsis whitespace-nowrap text-[length:var(--ui-font-sm)] font-semibold">{{ folder.name }}</span>
              <span class="text-[length:var(--ui-font-xs)] text-[var(--ui-muted)]">堆叠 · {{ folderCounts[folder.id] ?? 0 }} 件</span>
            </div>
          </button>
          <button
            v-if="!selectMode"
            type="button"
            :class="[GALLERY_CARD_MENU_BTN_CLASS, 'absolute right-3 top-3 z-[3]']"
            aria-label="文件夹操作"
            @pointerdown.stop
            @click.stop="toggleCardMenu(`folder:${folder.id}`)"
          >
            ···
          </button>
          <div
            v-if="openCardMenuId === `folder:${folder.id}`"
            :class="GALLERY_CARD_MENU_CLASS"
            role="menu"
            @pointerdown.stop
            @click.stop
          >
            <button type="button" role="menuitem" :class="BOARD_MENU_ITEM_CLASS" @click="openCardMenuId = null; openFolder(folder.id)">
              <span :class="MENU_ITEM_ICON_CLASS" v-html="iconHtml('folder')"></span><span>打开</span>
            </button>
            <button type="button" role="menuitem" :class="BOARD_MENU_ITEM_CLASS" @click="openCardMenuId = null; void openCoverFlow(folder.id)">
              <span :class="MENU_ITEM_ICON_CLASS" v-html="iconHtml('image')"></span><span>设置封面</span>
            </button>
          </div>
        </div>
      </template>

      <p v-if="!docs.length && (!isRootFolder || !subFolders.length)" class="gallery-empty col-span-full mx-4 my-6 text-center text-[length:var(--ui-font-md)] text-[var(--ui-muted)]">
        {{ inTrash ? "回收站为空。" : "此文件夹为空。点「新建画布」开始。" }}
      </p>

      <div
        v-for="doc in docs"
        :key="doc.id"
        class="gallery-doc-wrap relative flex flex-col items-stretch"
      >
        <button
          type="button"
          class="gallery-doc-card relative flex w-full cursor-pointer flex-col items-stretch border-none bg-transparent p-0 text-center text-inherit [.is-selecting_&]:[touch-action:pan-y]"
          :data-doc-id="doc.id"
          :class="{ 'is-selected': selectedIds.includes(doc.id) }"
          @pointerdown="onDocRenamePointerDown($event, doc)"
          @pointermove="onDocRenamePointerMove"
          @pointerup="cancelDocPress"
          @pointercancel="cancelDocPress"
          @contextmenu="onDocContextMenu($event, doc)"
          @click="openDocument(doc, $event)"
        >
          <span
            v-if="selectMode"
            class="gallery-select-mark absolute left-2 top-2 z-[var(--ui-z-raised)] grid h-6 w-6 place-items-center rounded-full border-2 text-[12px] font-bold [transition:background_120ms_ease,border-color_120ms_ease]"
            :class="selectedIds.includes(doc.id) ? 'border-[var(--ui-accent)] bg-[var(--ui-accent)] text-[var(--ui-on-accent)]' : 'border-white/80 bg-black/35 text-transparent'"
            aria-hidden="true"
          >✓</span>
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
        <button
          v-if="!selectMode && !backgroundPickActive"
          type="button"
          :class="[GALLERY_CARD_MENU_BTN_CLASS, 'absolute right-2 top-2 z-[3]']"
          aria-label="作品操作"
          @pointerdown.stop
          @click.stop="toggleCardMenu(`doc:${doc.id}`)"
        >
          ···
        </button>
        <div
          v-if="openCardMenuId === `doc:${doc.id}`"
          :class="GALLERY_CARD_MENU_CLASS"
          role="menu"
          @pointerdown.stop
          @click.stop
        >
          <template v-if="!inTrash">
            <button type="button" role="menuitem" :class="BOARD_MENU_ITEM_CLASS" @click="openCardMenuId = null; void renameDocumentFlow(doc)">
              <span :class="MENU_ITEM_ICON_CLASS" v-html="iconHtml('edit')"></span><span>重命名</span>
            </button>
            <button type="button" role="menuitem" :class="BOARD_MENU_ITEM_CLASS" @click="void moveSingleDoc(doc)">
              <span :class="MENU_ITEM_ICON_CLASS" v-html="iconHtml('drive_file_move')"></span><span>移动到…</span>
            </button>
            <div :class="BOARD_MENU_DIVIDER_CLASS" role="separator"></div>
            <button type="button" role="menuitem" :class="GALLERY_CARD_MENU_DANGER_CLASS" @click="void trashSingleDoc(doc)">
              <span class="inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center [&_svg]:block [&_svg]:h-[17px] [&_svg]:w-[17px]" v-html="iconHtml('delete')"></span><span>移入回收站</span>
            </button>
          </template>
          <template v-else>
            <button type="button" role="menuitem" :class="BOARD_MENU_ITEM_CLASS" @click="void restoreSingleDoc(doc)">
              <span :class="MENU_ITEM_ICON_CLASS" v-html="iconHtml('restore_from_trash')"></span><span>恢复</span>
            </button>
            <div :class="BOARD_MENU_DIVIDER_CLASS" role="separator"></div>
            <button type="button" role="menuitem" :class="GALLERY_CARD_MENU_DANGER_CLASS" @click="void deleteSingleDocForever(doc)">
              <span class="inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center [&_svg]:block [&_svg]:h-[17px] [&_svg]:w-[17px]" v-html="iconHtml('delete_forever')"></span><span>永久删除</span>
            </button>
          </template>
        </div>
      </div>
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
