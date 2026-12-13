<script setup lang="ts">
/**
 * Root shell: boots the gallery core, then switches between the Vue gallery
 * and the still board. The board keeps its canvas controller; it mounts into
 * the ref below and disposes when the user returns to the gallery.
 */
import { onMounted, ref, shallowRef } from "vue";
import { GalleryLibrary, initGalleryCore } from "@hcp/gallery";
import GalleryView from "./gallery/GalleryView.vue";
import type { GalleryOpenRequest } from "./gallery/open-request";
import { mountBoardHost } from "./board-host";
import { makeThumbBlob } from "./gallery/thumb";
import { engineIdFromLocation } from "./engine-registry";
import { hydrateBrushPresets } from "./tools/tool-set";
import { notify } from "./ui/feedback";

const engineId = engineIdFromLocation();

const ready = ref(false);
const bootError = ref("");
const mode = ref<"gallery" | "board">("gallery");
const boardEl = ref<HTMLElement | null>(null);
const library = shallowRef<GalleryLibrary | null>(null);

let disposeBoard: (() => void) | null = null;

/** Tears down the board and shows the gallery. */
function showGallery(): void {
  if (disposeBoard) {
    disposeBoard();
    disposeBoard = null;
  }
  // The controller leaves its markup behind; drop it so hidden DOM never lingers.
  if (boardEl.value) boardEl.value.innerHTML = "";
  mode.value = "gallery";
}

/** Opens the still board for a new or existing gallery document. */
async function openBoard(req: GalleryOpenRequest): Promise<void> {
  const lib = library.value;
  if (!lib) return;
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

  if (req.kind === "new") {
    width = req.width;
    height = req.height;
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

  mode.value = "board";
  // Wait one tick so the mount div is in the document.
  await Promise.resolve();
  const root = boardEl.value;
  if (!root) return;
  disposeBoard = await mountBoardHost({
    root,
    engineId,
    library: lib,
    documentId,
    folderId,
    title,
    width,
    height,
    openExisting,
    onCloseToGallery: () => {
      const url = new URL(window.location.href);
      url.searchParams.delete("doc");
      window.history.replaceState({}, "", url);
      showGallery();
    },
  });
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

onMounted(() => {
  boot().catch((error) => {
    bootError.value = `启动失败：${error instanceof Error ? error.message : String(error)}`;
    console.error(error);
  });
});
</script>

<template>
  <p v-if="bootError" class="boot-error">{{ bootError }}</p>
  <template v-else-if="ready && library">
    <GalleryView v-show="mode === 'gallery'" :library="library" @open-board="openBoard" />
    <div v-show="mode === 'board'" ref="boardEl" class="board-mount"></div>
  </template>
</template>
