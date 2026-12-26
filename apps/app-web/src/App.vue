<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
/**
 * Root shell: boots the gallery core, then switches between the Vue gallery
 * and the still board. BoardView owns the workspace markup; the board
 * controller (board-host.ts) attaches to it once it is mounted.
 */
import { nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import { GalleryLibrary, initGalleryCore } from "@hcp/gallery";
import GalleryView from "./gallery/GalleryView.vue";
import type { GalleryOpenRequest } from "./gallery/open-request";
import BoardView from "./board/BoardView.vue";
import { createBoardBridge, type BoardBridge } from "./board/board-ui";
import { mountBoardHost } from "./board-host";
import { makeThumbBlob } from "./gallery/thumb";
import { engineIdFromLocation } from "./engine-registry";
import { hydrateBrushPresets } from "./tools/tool-set";
import { notify } from "./ui/feedback";
import { isStatusDebugEnabled } from "./util/debug";
import { platformHost } from "./platform-host";

const engineId = engineIdFromLocation();
const debugStatus = isStatusDebugEnabled();

const ready = ref(false);
const bootError = ref("");
const mode = ref<"gallery" | "board">("gallery");
const boardTitle = ref("未命名");
const boardView = ref<InstanceType<typeof BoardView> | null>(null);
const galleryView = ref<InstanceType<typeof GalleryView> | null>(null);
const bridge = shallowRef<BoardBridge | null>(null);
const library = shallowRef<GalleryLibrary | null>(null);

let disposeBoard: (() => void) | null = null;
let disposeAndroidHandlers: (() => void) | null = null;
/** Bumped on every open; a stale async open disposes itself instead of leaking. */
let openSeq = 0;

/**
 * Leaves the board cleanly without reloading the page: tears down the board
 * session, cleans `?doc=` from the URL, switches back to the kept-alive gallery,
 * and refreshes thumbnails/titles/recent order from the live in-memory library.
 */
function returnToGallery(): void {
  openSeq += 1;
  if (disposeBoard) {
    disposeBoard();
    disposeBoard = null;
  }
  bridge.value = null;
  const url = new URL(window.location.href);
  url.searchParams.delete("doc");
  window.history.replaceState({}, "", url);
  mode.value = "gallery";
  void galleryView.value?.refresh();
}

/** Opens the still board for a new or existing gallery document. */
async function openBoard(req: GalleryOpenRequest): Promise<void> {
  const lib = library.value;
  if (!lib) return;
  const seq = ++openSeq;
  if (disposeBoard) {
    disposeBoard();
    disposeBoard = null;
  }

  let documentId: string;
  let folderId: string;
  let title: string | undefined;
  let openExisting = false;
  let width = 1920;
  let height = 1080;
  let animation = false;

  if (req.kind === "new") {
    width = req.width;
    height = req.height;
    animation = Boolean(req.animation);
    const doc = await lib.createDocument({
      folderId: req.folderId,
      title: req.title,
      width,
      height,
    });
    documentId = doc.id;
    folderId = doc.folderId;
    title = doc.title;
  } else {
    const doc = lib.getDocument(req.docId);
    if (!doc) {
      notify("找不到该作品，已返回图库", "warn");
      return;
    }
    documentId = doc.id;
    folderId = doc.folderId;
    title = doc.title;
    width = doc.width || width;
    height = doc.height || height;
    openExisting = true;
    const url = new URL(window.location.href);
    url.searchParams.set("doc", documentId);
    window.history.replaceState({}, "", url);
  }

  boardTitle.value = title || "未命名";
  // A fresh bridge per session: selection memory and size start from storage.
  bridge.value = createBoardBridge();
  mode.value = "board";
  // BoardView renders the markup the controller expects; wait for the mount.
  await nextTick();
  const root = boardView.value?.rootEl;
  if (!root || !bridge.value) return;
  const dispose = await mountBoardHost({
    root,
    bridge: bridge.value,
    engineId,
    library: lib,
    documentId,
    folderId,
    title,
    width,
    height,
    openExisting,
    animation,
    onCloseToGallery: () => {
      returnToGallery();
    },
  });
  // A newer open started while this one was mounting: tear down immediately
  // instead of overwriting disposeBoard and leaking this session's widgets.
  if (seq !== openSeq) {
    dispose();
    return;
  }
  disposeBoard = dispose;
}

/** Boots gallery, or deep-links ?doc= into the board. */
async function boot(): Promise<void> {
  await initGalleryCore();
  hydrateBrushPresets();
  const lib = await GalleryLibrary.open({ makeThumb: makeThumbBlob });
  library.value = lib;
  ready.value = true;
  const docId = new URLSearchParams(window.location.search).get("doc");
  if (docId && lib.getDocument(docId)) {
    await openBoard({ kind: "open", docId });
  }
}

/**
 * ICP footer stays on the gallery (homepage). The board is an in-app
 * workspace — hiding the strip there frees canvas height without dropping
 * the 主页备案号 required by the filing rules.
 */
watch(
  mode,
  (next) => {
    document.documentElement.dataset.appMode = next;
  },
  { immediate: true },
);

/** Reloads the page so a failed wasm instantiate can fetch the current module. */
function reloadApp(): void {
  window.location.reload();
}

/** Handles Android system back button: dismisses open dialogs first, then returns to gallery. */
function handleAndroidBack(): boolean {
  const hasModal = document.querySelector(
    ".settings-backdrop, .ui-dialog-backdrop, .layer-props-popover, [role='dialog'], [role='alertdialog']",
  );
  if (hasModal) {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    return true;
  }
  if (mode.value === "board") {
    returnToGallery();
    return true;
  }
  return false;
}

/** Flushes active autosave drafts when Android moves the activity into the background. */
function handleAndroidPause(): void {
  window.dispatchEvent(new Event("pagehide"));
}

onMounted(() => {
  disposeAndroidHandlers = platformHost.registerLifecycle({
    onBack: handleAndroidBack,
    onPause: handleAndroidPause,
  });
  boot().catch((error) => {
    bootError.value = `启动失败：${error instanceof Error ? error.message : String(error)}`;
    console.error(error);
  });
});

onBeforeUnmount(() => {
  disposeAndroidHandlers?.();
  disposeAndroidHandlers = null;
});
</script>

<template>
  <div v-if="bootError" class="boot-error">
    <p>{{ bootError }}</p>
    <button type="button" class="boot-retry" @click="reloadApp">重新加载</button>
  </div>
  <template v-else-if="ready && library">
    <GalleryView ref="galleryView" v-show="mode === 'gallery'" :library="library" @open-board="openBoard" />
    <BoardView
      v-if="mode === 'board' && bridge"
      ref="boardView"
      :engine-id="engineId"
      :debug-status="debugStatus"
      :bridge="bridge"
    />
  </template>
</template>

<style scoped>
.boot-error {
  margin: 24px;
  color: var(--ui-text);
}
.boot-retry {
  display: block;
  margin-top: 12px;
  padding: 6px 12px;
  border: 0;
  border-radius: 6px;
  background: var(--ui-accent);
  color: var(--ui-on-accent);
  cursor: pointer;
}
</style>
