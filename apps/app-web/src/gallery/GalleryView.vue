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
import { bindPluginGallery, pluginCall } from "../plugins/plugin-bridge";
import { setSamplePlugins } from "../plugins/plugin-input";
import { pluginFormats, pluginImportExtensions, pluginSampleIds, refreshPluginEntries } from "../plugins/plugin-state";

const props = defineProps<{ library: GalleryLibrary }>();
const emit = defineEmits<{ (e: "open-board", req: GalleryOpenRequest): void }>();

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
const SELECT_DRAG_SLOP = 6;
/** Distance from the scroller edge that keeps the list moving during a slide. */
const SELECT_EDGE = 64;

/** Pending until the first move picks 划选 or scrolling the list. */
type SelectGesture = "pending" | "select" | "scroll";

type SelectDrag = {
  pointerId: number;
  adding: boolean;
  moved: boolean;
  gesture: SelectGesture;
  startId: string;
  originX: number;
  originY: number;
  lastX: number;
  lastY: number;
};

let selectDrag: SelectDrag | null = null;
let selectScrollRaf = 0;

/** The one vertical scroller under the gallery top bar. */
function galleryScroller(): HTMLElement | null {
  const scroller = document.querySelector(".gallery-scroll");
  return scroller instanceof HTMLElement ? scroller : null;
}

/** True when the gallery list has more content than the viewport. */
function galleryCanScroll(): boolean {
  const scroller = galleryScroller();
  return !!scroller && scroller.scrollHeight > scroller.clientHeight + 1;
}

/** Document id of the card under a viewport point, if the pointer is on one. */
function docIdAt(x: number, y: number): string | null {
  const stack = document.elementsFromPoint(x, y);
  for (const node of stack) {
    if (!(node instanceof Element)) continue;
    const id = node.closest(".gallery-doc-card")?.getAttribute("data-doc-id");
    if (id) return id;
  }
  return null;
}

/** Applies the slide's add-or-remove action to every card the segment crosses. */
function paintSelectDrag(x0: number, y0: number, x1: number, y1: number): void {
  const drag = selectDrag;
  if (!drag) return;
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 10));
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const id = docIdAt(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t);
    if (!id) continue;
    const index = selectedIds.value.indexOf(id);
    if (drag.adding && index < 0) selectedIds.value.push(id);
    if (!drag.adding && index >= 0) selectedIds.value.splice(index, 1);
    selectionAnchorId = id;
  }
}

/** Scrolls the gallery when a 划选 pointer sits on the top or bottom edge. */
function kickSelectScroll(): void {
  if (selectScrollRaf) return;
  const step = (): void => {
    selectScrollRaf = 0;
    const drag = selectDrag;
    if (drag?.gesture !== "select") return;
    const scroller = galleryScroller();
    if (!scroller) return;
    const rect = scroller.getBoundingClientRect();
    let delta = 0;
    if (drag.lastY < rect.top + SELECT_EDGE) delta = -18;
    else if (drag.lastY > rect.bottom - SELECT_EDGE) delta = 18;
    if (!delta) return;
    scroller.scrollTop += delta;
    paintSelectDrag(drag.lastX, drag.lastY, drag.lastX, drag.lastY);
    selectScrollRaf = requestAnimationFrame(step);
  };
  selectScrollRaf = requestAnimationFrame(step);
}

/** Drops slide-select listeners. A finished slide also swallows the trailing click. */
function endSelectDrag(swallowClick: boolean): void {
  window.removeEventListener("pointermove", onSelectPointerMove);
  window.removeEventListener("pointerup", onSelectPointerUp);
  window.removeEventListener("pointercancel", onSelectPointerUp);
  if (selectScrollRaf) cancelAnimationFrame(selectScrollRaf);
  selectScrollRaf = 0;
  const moved = selectDrag?.moved ?? false;
  selectDrag = null;
  if (swallowClick && moved) {
    suppressDocClick = true;
    window.setTimeout(() => {
      suppressDocClick = false;
    }, 0);
  }
}

/**
 * Locks the gesture once it leaves the slop and returns the choice.
 * A vertical move on a scrollable list scrolls. A sideways move, or one that
 * reaches another card first, is 划选 and stays that way.
 */
function lockSelectGesture(drag: SelectDrag, x: number, y: number): "select" | "scroll" {
  const dx = x - drag.originX;
  const dy = y - drag.originY;
  const under = docIdAt(x, y);
  const stillOnStart = under === null || under === drag.startId;
  const vertical = Math.abs(dy) > Math.abs(dx);
  const gesture = galleryCanScroll() && vertical && stillOnStart ? "scroll" : "select";
  drag.gesture = gesture;
  drag.moved = true;
  if (gesture === "select") paintSelectDrag(drag.originX, drag.originY, x, y);
  return gesture;
}

/** Tracks the pointer. Scroll gestures move the list; 划选 paints the cards it crosses. */
function onSelectPointerMove(event: PointerEvent): void {
  const drag = selectDrag;
  if (!drag || event.pointerId !== drag.pointerId) return;
  const x = event.clientX;
  const y = event.clientY;
  if (drag.gesture === "pending") {
    if (Math.hypot(x - drag.originX, y - drag.originY) < SELECT_DRAG_SLOP) return;
    const gesture = lockSelectGesture(drag, x, y);
    if (gesture === "scroll" && event.pointerType === "mouse") {
      const scroller = galleryScroller();
      if (scroller) scroller.scrollTop += drag.originY - y;
    }
  } else if (drag.gesture === "select") {
    paintSelectDrag(drag.lastX, drag.lastY, x, y);
  } else if (event.pointerType === "mouse") {
    const scroller = galleryScroller();
    if (scroller) scroller.scrollTop += drag.lastY - y;
  }
  drag.lastX = x;
  drag.lastY = y;
  if (drag.gesture === "select") kickSelectScroll();
}

/** Ends the slide. The click that follows a drag must not flip the last card. */
function onSelectPointerUp(event: PointerEvent): void {
  if (!selectDrag || event.pointerId !== selectDrag.pointerId) return;
  endSelectDrag(true);
}

/** Starts a press on a card. The first real move chooses 划选 or list scrolling. */
function onDocPointerDown(event: PointerEvent, doc: GalleryDocument): void {
  if (!selectMode.value || event.button !== 0) return;
  endSelectDrag(false);
  selectDrag = {
    pointerId: event.pointerId,
    adding: !selectedIds.value.includes(doc.id),
    moved: false,
    gesture: "pending",
    startId: doc.id,
    originX: event.clientX,
    originY: event.clientY,
    lastX: event.clientX,
    lastY: event.clientY,
  };
  window.addEventListener("pointermove", onSelectPointerMove);
  window.addEventListener("pointerup", onSelectPointerUp);
  window.addEventListener("pointercancel", onSelectPointerUp);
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

/** True when the picked file is a project archive rather than a flat picture. */
function isProjectFile(file: File): boolean {
  return /\.hcpcan$/i.test(file.name);
}

/** True when the picked file should be opened as a layered PSD. */
function isPsdFile(file: File): boolean {
  return /\.psd$/i.test(file.name);
}

/**
 * Imports whatever the merged picker returned.
 * A picture becomes a new gallery document. `.hcpcan` and `.psd` open with their layers.
 */
function onImportFile(): void {
  const file = importInput.value?.files?.[0];
  if (importInput.value) importInput.value.value = "";
  if (!file) return;
  const folderId = inTrash.value ? DEFAULT_FOLDER_ID : currentFolderId.value;
  if (isPsdFile(file)) {
    props.library
      .importPsdAsDocument({ folderId, file })
      .then(async (doc) => {
        await refresh();
        emit("open-board", { kind: "open", docId: doc.id });
      })
      .catch((err) => notify(`打开失败：${err instanceof Error ? err.message : String(err)}`, "error"));
    return;
  }
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  const importer = pluginFormats.value.find(
    (format) => format.kind === "importer" && format.extensions.includes(extension),
  );
  if (importer && !isPsdFile(file) && !isProjectFile(file) && !file.type.startsWith("image/")) {
    void importPluginFile(file, folderId, importer.pluginId, importer.id);
    return;
  }
  if (isProjectFile(file)) {
    props.library
      .importHcpcanAsDocument({ folderId, file })
      .then(async (doc) => {
        await refresh();
        emit("open-board", { kind: "open", docId: doc.id });
      })
      .catch((err) => notify(`打开失败：${err instanceof Error ? err.message : String(err)}`, "error"));
    return;
  }
  props.library
    .importImageAsDocument({ folderId, file })
    .then(() => refresh())
    .catch((err) => notify(`导入失败：${err instanceof Error ? err.message : String(err)}`, "error"));
}

/** Probes a plugin format, then imports it as a new gallery document. */
async function importPluginFile(file: File, folderId: string, pluginId: string, importerId: string): Promise<void> {
  try {
    const bytes = Array.from(new Uint8Array(await file.arrayBuffer()));
    const header = JSON.stringify({
      name: file.name,
      extension: file.name.split(".").pop()?.toLowerCase() ?? "",
      bytes: bytes.slice(0, 64),
    });
    const probed = JSON.parse(
      await pluginCall({
        op: "probe",
        pluginId,
        importerId,
        header,
        sab: new SharedArrayBuffer(8),
      }),
    ) as { ok?: boolean; score?: number; error?: string };
    if (!probed.ok || (probed.score ?? 0) <= 0) {
      notify("这个文件不是该插件格式", "error");
      return;
    }
    const imported = JSON.parse(
      await pluginCall({
        op: "import",
        pluginId,
        importerId,
        data: JSON.stringify(bytes),
        sab: new SharedArrayBuffer(8),
      }),
    ) as { ok?: boolean; error?: string };
    if (!imported.ok) throw new Error(imported.error || "导入失败");
    await refresh();
  } catch (err) {
    notify(`导入失败：${err instanceof Error ? err.message : String(err)}`, "error");
  }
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
    class="gallery-shell hcp-shell"
    :data-bg-picking="backgroundPickActive ? '1' : undefined"
    :data-bg-adjusting="backgroundAdjustActive ? '1' : undefined"
    :data-selecting="selectMode ? '1' : undefined"
  >
    <header class="gallery-topbar">
      <div class="gallery-topbar-left">
        <h1>Hello Creating! Painter</h1>
        <p class="gallery-subtitle">图库</p>
      </div>
      <div class="gallery-topbar-right">
        <SettingsDialog :library="library" />
        <button type="button" class="ws-btn" data-tooltip="清除最近" aria-label="清除最近" @click="library.clearRecent().then(refresh)">
          <span class="ws-btn-icon" v-html="iconHtml('history')"></span><span>清除最近</span>
        </button>
        <button v-show="inTrash" type="button" class="ws-btn ws-btn-danger" data-tooltip="清空回收站" aria-label="清空回收站" @click="emptyTrashFlow">
          <span class="ws-btn-icon" v-html="iconHtml('delete_forever')"></span><span>清空回收站</span>
        </button>
        <button type="button" class="ws-btn" :class="{ 'is-active': selectMode }" data-tooltip="选择" aria-label="选择" @click="toggleSelectMode">
          <span class="ws-btn-icon" v-html="iconHtml('checklist')"></span><span>{{ selectMode ? "取消选择" : "选择" }}</span>
        </button>
        <button type="button" class="ws-btn gallery-new-primary" data-tooltip="新建画布" aria-label="新建画布" @click="newDocumentFlow">
          <span class="ws-btn-icon" v-html="iconHtml('add')"></span><span>新建画布</span>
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

    <div class="gallery-scroll">
    <section class="gallery-recent-block">
      <div class="gallery-section-head">最近打开</div>
      <div class="gallery-recent-list">
        <p v-if="!recent.length" class="gallery-recent-empty">暂无最近打开</p>
        <button
          v-for="doc in recent"
          :key="doc.id"
          type="button"
          class="gallery-recent-card"
          @click="openRecent(doc)"
        >
          <div class="gallery-thumb is-small">
            <div class="gallery-thumb-paper" :style="thumbPaperStyle(doc)">
              <img v-if="thumbs[`recent-${doc.id}`]" class="gallery-thumb-img" :src="thumbs[`recent-${doc.id}`]" alt="" />
              <div v-else class="gallery-thumb-placeholder"></div>
            </div>
          </div>
          <span>{{ doc.title }}</span>
        </button>
      </div>
    </section>

    <div class="gallery-folder-strip">
      <button
        v-for="folder in folders"
        :key="folder.id"
        type="button"
        class="gallery-folder-chip"
        :class="{ 'is-active': folder.id === currentFolderId, 'has-cover': covers[folder.id] }"
        title="长按设置封面"
        @click="openFolder(folder.id)"
        @pointerdown="onFolderPointerDown($event, folder.id)"
        @pointermove="onFolderPointerMove"
        @pointerup="cancelFolderPress"
        @pointercancel="cancelFolderPress"
        @pointerleave="cancelFolderPress"
        @contextmenu="onFolderContextMenu($event, folder.id)"
      >
        <span v-if="covers[folder.id]" class="gallery-folder-cover">
          <img class="gallery-folder-cover-img" :src="covers[folder.id]" alt="" />
        </span>
        <span v-else class="gallery-folder-icon" v-html="iconHtml('folder')"></span>
        <span>{{ folder.name }}</span>
      </button>
      <button
        type="button"
        class="gallery-folder-chip"
        :class="{ 'is-active': inTrash }"
        @click="openFolder(TRASH_FOLDER_ID)"
      >
        <span class="gallery-folder-icon" v-html="iconHtml('delete')"></span>
        <span>回收站</span>
      </button>
      <button type="button" class="gallery-folder-chip is-add" aria-label="新建文件夹" @click="createFolderFlow">
        <span class="gallery-folder-icon" v-html="iconHtml('add')"></span><span>新建</span>
      </button>
    </div>

    <div class="gallery-doc-grid" :class="{ 'is-selecting': selectMode }">
      <p v-if="!docs.length" class="gallery-empty">此文件夹为空。点「新建画布」开始。</p>
      <button
        v-for="doc in docs"
        :key="doc.id"
        type="button"
        class="gallery-doc-card"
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
        <span v-if="selectMode" class="gallery-select-mark" aria-hidden="true">{{ selectedIds.includes(doc.id) ? "✓" : "" }}</span>
        <div class="gallery-thumb">
          <div class="gallery-thumb-paper" :style="thumbPaperStyle(doc)">
            <img v-if="thumbs[doc.id]" class="gallery-thumb-img" :src="thumbs[doc.id]" alt="" />
            <div v-else class="gallery-thumb-placeholder">
              <span class="gallery-thumb-ph-icon" v-html="iconHtml('image')"></span>
            </div>
          </div>
        </div>
        <div class="gallery-doc-meta">
          <span class="gallery-doc-title">{{ doc.title }}</span>
          <span class="gallery-doc-time">{{ formatTime(doc.updatedAt) }}</span>
        </div>
      </button>
    </div>
    </div>

    <div v-if="backgroundPickActive" class="gallery-bg-pick-bar">
      <span>点一张作品作为图库背景</span>
      <button type="button" class="ws-btn" @click="endBackgroundPick">取消</button>
    </div>

    <div
      v-if="backgroundAdjustActive"
      class="gallery-bg-adjust-layer"
      @pointerdown="onAdjustPointerDown"
      @pointermove="onAdjustPointerMove"
      @pointerup="onAdjustPointerUp"
      @pointercancel="onAdjustPointerUp"
      @wheel.prevent="onAdjustWheel"
    ></div>
    <div v-if="backgroundAdjustActive" class="gallery-bg-pick-bar gallery-bg-adjust-bar">
      <span>拖动移动背景，滚轮缩放</span>
      <label class="gallery-bg-adjust-scale">
        <span>缩放</span>
        <input
          type="range"
          min="25"
          max="400"
          step="1"
          :value="adjustScalePercent"
          aria-label="背景缩放"
          @input="onAdjustScaleInput"
        />
        <span>{{ adjustScalePercent }}</span>
      </label>
      <button type="button" class="ws-btn" @click="finishBackgroundAdjust">完成</button>
    </div>

    <div class="gallery-selection-bar" :class="{ hidden: !selectionVisible }">
      <span>已选 <strong>{{ selectedIds.length }}</strong></span>
      <button v-if="docs.length" type="button" class="ws-btn" @click="selectAllVisible">
        {{ allVisibleSelected ? "取消全选" : "全选" }}
      </button>
      <button v-if="!inTrash && selectedIds.length === 1" type="button" class="ws-btn" @click="renameSelectedFlow">
        <span class="ws-btn-icon" v-html="iconHtml('edit')"></span><span>重命名</span>
      </button>
      <button v-if="!inTrash && selectedIds.length" type="button" class="ws-btn" @click="moveSelectedFlow">
        <span class="ws-btn-icon" v-html="iconHtml('drive_file_move')"></span><span>移动到…</span>
      </button>
      <button v-if="!inTrash && selectedIds.length" type="button" class="ws-btn" @click="trashSelected">
        <span class="ws-btn-icon" v-html="iconHtml('delete')"></span><span>移入回收站</span>
      </button>
      <template v-else-if="selectedIds.length">
        <button type="button" class="ws-btn" @click="restoreSelected">
          <span class="ws-btn-icon" v-html="iconHtml('restore_from_trash')"></span><span>恢复</span>
        </button>
        <button type="button" class="ws-btn" @click="deleteSelectedForever">
          <span class="ws-btn-icon" v-html="iconHtml('delete_forever')"></span><span>永久删除</span>
        </button>
      </template>
    </div>
  </div>
</template>
