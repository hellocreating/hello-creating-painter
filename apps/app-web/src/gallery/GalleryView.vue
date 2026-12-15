<script setup lang="ts">
/**
 * Gallery / start page as a Vue component: folder chips, thumbnail grid,
 * recent strip, trash and multi-select. Visual classes match the old DOM
 * gallery so styles.css keeps working unchanged.
 */
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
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
import {
  CANVAS_CHOICE_OPEN_FILE,
  CANVAS_CHOICE_OPEN_IMAGE,
  pickCanvasSize,
} from "../ui/canvas-size-dialog";
import { askText } from "../ui/text-dialog";
import { iconHtml } from "../icons";
import SettingsDialog from "../ui/SettingsDialog.vue";
import type { GalleryOpenRequest } from "./open-request";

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
const projectInput = ref<HTMLInputElement | null>(null);
/** Blocks the click that ends a long-press from also opening the folder. */
let suppressFolderClick = false;

const inTrash = computed(() => currentFolderId.value === TRASH_FOLDER_ID);
const selectionVisible = computed(() => selectMode.value && selectedIds.value.length > 0);

/** Revokes every outstanding object URL. */
function clearUrls(): void {
  for (const url of Object.values(thumbs.value)) URL.revokeObjectURL(url);
  for (const url of Object.values(covers.value)) URL.revokeObjectURL(url);
  thumbs.value = {};
  covers.value = {};
}

/** Reloads folders, documents, recents and their thumbnails. */
async function refresh(): Promise<void> {
  clearUrls();
  const folderList = props.library.listFolders();
  folders.value = folderList;
  docs.value = inTrash.value
    ? props.library.listTrash()
    : props.library.listDocuments(currentFolderId.value);
  recent.value = props.library.listRecent();

  const nextThumbs: Record<string, string> = {};
  const nextCovers: Record<string, string> = {};
  await Promise.all([
    ...docs.value.map(async (doc) => {
      const url = await props.library.thumbObjectUrl(doc);
      if (url) nextThumbs[doc.id] = url;
    }),
    ...recent.value.map(async (doc) => {
      const url = await props.library.thumbObjectUrl(doc);
      if (url) nextThumbs[`recent-${doc.id}`] = url;
    }),
    ...folderList.map(async (folder) => {
      const cover = props.library.folderCover(folder.id);
      if (!cover) return;
      const url = await props.library.thumbObjectUrl(cover);
      if (url) nextCovers[folder.id] = url;
    }),
  ]);
  thumbs.value = nextThumbs;
  covers.value = nextCovers;
}

/** Switches folders, dropping any multi-selection. */
function openFolder(id: string): void {
  if (suppressFolderClick) {
    // The click that ends a long press must not also switch folders.
    suppressFolderClick = false;
    return;
  }
  currentFolderId.value = id;
  selectMode.value = false;
  selectedIds.value = [];
  void refresh();
}

/** Click on a document card: select in select mode, open otherwise. */
function openDocument(doc: GalleryDocument): void {
  if (selectMode.value) {
    const index = selectedIds.value.indexOf(doc.id);
    if (index >= 0) selectedIds.value.splice(index, 1);
    else selectedIds.value.push(doc.id);
    return;
  }
  if (inTrash.value) return;
  emit("open-board", { kind: "open", docId: doc.id });
}

/** Recent strip opens directly, but not while selecting. */
function openRecent(doc: GalleryDocument): void {
  if (selectMode.value) return;
  emit("open-board", { kind: "open", docId: doc.id });
}

/** Toggles multi-select mode. */
function toggleSelectMode(): void {
  selectMode.value = !selectMode.value;
  selectedIds.value = [];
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
  // 打开图片：导入一张位图，成为新文档。
  if (size.presetId === CANVAS_CHOICE_OPEN_IMAGE) {
    importInput.value?.click();
    return;
  }
  // 打开文件：导入 .hcpcan，打开后按工程里的图层还原。
  if (size.presetId === CANVAS_CHOICE_OPEN_FILE) {
    projectInput.value?.click();
    return;
  }
  emit("open-board", { kind: "new", folderId, width: size.width, height: size.height });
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

/** Imports a picked `.hcpcan` and opens it so its layers come back as layers. */
function onImportProject(): void {
  const file = projectInput.value?.files?.[0];
  if (projectInput.value) projectInput.value.value = "";
  if (!file) return;
  const folderId = inTrash.value ? DEFAULT_FOLDER_ID : currentFolderId.value;
  props.library
    .importHcpcanAsDocument({ folderId, file })
    .then(async (doc) => {
      await refresh();
      emit("open-board", { kind: "open", docId: doc.id });
    })
    .catch((err) => notify(`打开失败：${err instanceof Error ? err.message : String(err)}`, "error"));
}

/** Imports a picked image file as a new document. */
function onImportFile(): void {
  const file = importInput.value?.files?.[0];
  if (importInput.value) importInput.value.value = "";
  if (!file) return;
  const folderId = inTrash.value ? DEFAULT_FOLDER_ID : currentFolderId.value;
  props.library
    .importImageAsDocument({ folderId, file })
    .then(() => refresh())
    .catch((err) => notify(`导入失败：${err instanceof Error ? err.message : String(err)}`, "error"));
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

/** Long press on a folder chip opens its cover picker (Sketchbook style). */
const LONG_PRESS_MS = 500;
/** Movement beyond this many pixels turns the press into a scroll/drag. */
const LONG_PRESS_SLOP = 10;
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

onMounted(() => {
  void refresh();
});

onBeforeUnmount(() => {
  cancelFolderPress();
  clearUrls();
});

defineExpose({ refresh });
</script>

<template>
  <div class="gallery-shell hcp-shell">
    <header class="gallery-topbar">
      <div class="gallery-topbar-left">
        <h1>Hello Creating! Painter</h1>
        <p class="gallery-subtitle">图库</p>
      </div>
      <div class="gallery-topbar-right">
        <SettingsDialog />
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
          accept="image/png,image/jpeg,image/webp"
          @change="onImportFile"
        />
        <input
          ref="projectInput"
          type="file"
          class="hidden"
          accept=".hcpcan,application/zip"
          @change="onImportProject"
        />
      </div>
    </header>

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
      <button type="button" class="gallery-folder-chip" @click="openFolder(TRASH_FOLDER_ID)">
        <span class="gallery-folder-icon" v-html="iconHtml('delete')"></span>
        <span>回收站</span>
      </button>
      <button type="button" class="gallery-folder-chip is-add" aria-label="新建文件夹" @click="createFolderFlow">
        <span class="gallery-folder-icon" v-html="iconHtml('add')"></span><span>新建</span>
      </button>
    </div>

    <div class="gallery-doc-grid">
      <p v-if="!docs.length" class="gallery-empty">此文件夹为空。点「新建画布」开始。</p>
      <button
        v-for="doc in docs"
        :key="doc.id"
        type="button"
        class="gallery-doc-card"
        :class="{ 'is-selected': selectedIds.includes(doc.id) }"
        @click="openDocument(doc)"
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

    <div class="gallery-selection-bar" :class="{ hidden: !selectionVisible }">
      <span>已选 <strong>{{ selectedIds.length }}</strong></span>
      <button v-if="!inTrash" type="button" class="ws-btn" @click="moveSelectedFlow">
        <span class="ws-btn-icon" v-html="iconHtml('drive_file_move')"></span><span>移动到…</span>
      </button>
      <button v-if="!inTrash" type="button" class="ws-btn" @click="trashSelected">
        <span class="ws-btn-icon" v-html="iconHtml('delete')"></span><span>移入回收站</span>
      </button>
      <template v-else>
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
