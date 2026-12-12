/**
 * Web shell entry: gallery first, then still board for a library document.
 */

import "./styles.css";
import { GalleryLibrary, initGalleryCore } from "@hcp/gallery";
import { mountBoardHost } from "./board-host";
import { makeThumbBlob } from "./gallery/thumb";
import { engineIdFromLocation } from "./engine-registry";
import { mountGalleryHost, type GalleryOpenRequest } from "./gallery-host";
import { initShellPlatform } from "./platform";
import { hydrateBrushPresets } from "./tools/tool-set";
import { notify } from "./ui/feedback";

// Theme and platform must be tagged before the first shell renders, otherwise
// the platform token overrides and color-scheme arrive a frame late.
initShellPlatform();

const appRoot = document.querySelector<HTMLElement>("#app");
if (!appRoot) {
  throw new Error("#app root missing");
}
const root: HTMLElement = appRoot;

const engineId = engineIdFromLocation();

let disposeBoard: (() => void) | null = null;
let galleryApi: { dispose: () => void; refresh: () => Promise<void> } | null = null;
let library: GalleryLibrary | null = null;

/**
 * Shows the gallery and tears down any active board.
 */
async function showGallery(): Promise<void> {
  if (disposeBoard) {
    disposeBoard();
    disposeBoard = null;
  }
  const lib = library ?? (await GalleryLibrary.open({ makeThumb: makeThumbBlob }));
  library = lib;
  if (galleryApi) {
    await galleryApi.refresh();
    return;
  }
  galleryApi = await mountGalleryHost({
    root,
    library: lib,
    onOpenBoard: (req) => {
      void openBoard(req);
    },
  });
}

/**
 * Opens the still board for a new or existing gallery document.
 */
async function openBoard(req: GalleryOpenRequest): Promise<void> {
  const lib = library ?? (await GalleryLibrary.open({ makeThumb: makeThumbBlob }));
  library = lib;
  if (galleryApi) {
    galleryApi.dispose();
    galleryApi = null;
  }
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
      await showGallery();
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
      void showGallery();
    },
  });
}

/**
 * Boots gallery, or deep-links ?doc= into the board.
 */
async function boot(): Promise<void> {
  await initGalleryCore();
  hydrateBrushPresets();
  library = await GalleryLibrary.open({ makeThumb: makeThumbBlob });
  const docId = new URLSearchParams(window.location.search).get("doc");
  if (docId && library.getDocument(docId)) {
    await openBoard({ kind: "open", docId });
    return;
  }
  await showGallery();
}

boot().catch((error) => {
  root.textContent = `启动失败：${error instanceof Error ? error.message : String(error)}`;
  console.error(error);
});
