// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Gallery page background: one image plus a 0–100 brightness, kept in IndexedDB
 * so a photo does not have to fit in localStorage. Brightness 100 shows the
 * image as stored; 0 hides it and leaves the ordinary gallery background.
 */

import type { GalleryDocument, GalleryLibrary } from "@hcp/gallery";

const DB_NAME = "hcp-gallery-background";
const STORE = "background";
const RECORD_KEY = "current";
const MAX_EDGE = 1920;

export type GalleryBackground = {
  blob: Blob;
  brightness: number;
};

type StoredBackground = {
  blob: Blob;
  brightness: number;
};

let objectUrl = "";

/** Clamps a brightness value onto the 0–100 range used by the slider. */
export function clampBrightness(value: number): number {
  if (!Number.isFinite(value)) return 100;
  return Math.max(0, Math.min(100, Math.round(value)));
}

/** Opens the small preference database used only for the gallery background. */
function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("无法打开图库背景存储"));
  });
}

/** Reads the saved background, or null when none is stored. */
export async function loadGalleryBackground(): Promise<GalleryBackground | null> {
  const db = await openDb();
  try {
    const stored = await new Promise<StoredBackground | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const request = tx.objectStore(STORE).get(RECORD_KEY);
      request.onsuccess = () => resolve(request.result as StoredBackground | undefined);
      request.onerror = () => reject(request.error ?? new Error("无法读取图库背景"));
    });
    if (!stored?.blob) return null;
    return { blob: stored.blob, brightness: clampBrightness(stored.brightness) };
  } finally {
    db.close();
  }
}

/** Writes the background image and brightness, replacing any previous record. */
export async function saveGalleryBackground(record: GalleryBackground): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(
        { blob: record.blob, brightness: clampBrightness(record.brightness) },
        RECORD_KEY,
      );
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("无法保存图库背景"));
    });
  } finally {
    db.close();
  }
}

/** Removes the saved background image. Brightness is discarded with it. */
export async function clearGalleryBackground(): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(RECORD_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("无法清除图库背景"));
    });
  } finally {
    db.close();
  }
}

/**
 * Shrinks a picked picture so the long edge is at most 1920px.
 * Gallery thumbnails are already small and are stored unchanged.
 */
export async function prepareBackgroundBlob(source: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(source);
  const edge = Math.max(bitmap.width, bitmap.height);
  if (edge <= MAX_EDGE && source.size <= 2_000_000) {
    bitmap.close();
    return source;
  }
  const scale = Math.min(1, MAX_EDGE / edge);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    bitmap.close();
    throw new Error("无法处理这张图片");
  }
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
  if (!blob) throw new Error("无法处理这张图片");
  return blob;
}

/** Paints or clears the gallery shell background from the current object URL. */
export function applyGalleryBackground(url: string | null, brightness: number): void {
  const shell = document.querySelector<HTMLElement>(".gallery-shell");
  if (!shell) return;
  if (!url) {
    shell.classList.remove("has-gallery-bg");
    shell.style.removeProperty("--gallery-bg-image");
    shell.style.removeProperty("--gallery-bg-opacity");
    return;
  }
  shell.classList.add("has-gallery-bg");
  shell.style.setProperty("--gallery-bg-image", `url("${url}")`);
  shell.style.setProperty("--gallery-bg-opacity", String(clampBrightness(brightness) / 100));
}

/** Replaces the live object URL and paints the gallery shell. */
export function showGalleryBackground(blob: Blob | null, brightness: number): void {
  if (objectUrl) {
    URL.revokeObjectURL(objectUrl);
    objectUrl = "";
  }
  if (!blob) {
    applyGalleryBackground(null, brightness);
    return;
  }
  objectUrl = URL.createObjectURL(blob);
  applyGalleryBackground(objectUrl, brightness);
}

/**
 * Stores a gallery work's thumbnail as the background. Keeps the current
 * brightness when a background is already saved; a first pick starts at 100.
 */
export async function applyDocumentBackground(
  library: GalleryLibrary,
  doc: GalleryDocument,
): Promise<void> {
  const url = await library.thumbObjectUrl(doc);
  if (!url) throw new Error("这张作品没有预览，换一张再试");
  try {
    const blob = await fetch(url).then((response) => response.blob());
    const prepared = await prepareBackgroundBlob(blob);
    const saved = await loadGalleryBackground();
    const brightness = saved ? saved.brightness : 100;
    await saveGalleryBackground({ blob: prepared, brightness });
    showGalleryBackground(prepared, brightness);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Loads the saved background and paints it. Safe to call when the gallery mounts. */
export async function restoreGalleryBackground(): Promise<GalleryBackground | null> {
  const saved = await loadGalleryBackground();
  showGalleryBackground(saved?.blob ?? null, saved?.brightness ?? 100);
  return saved;
}
