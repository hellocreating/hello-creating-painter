// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Gallery page background: one image, a 0–100 brightness, and a placement.
 * Scale 1 fits the image inside the page, so a different aspect ratio can
 * leave empty margins. Offset moves that fitted image. Records stay in
 * IndexedDB so a photo does not have to fit in localStorage.
 */

import type { GalleryDocument, GalleryLibrary } from "@hcp/gallery";

const DB_NAME = "hcp-gallery-background";
const STORE = "background";
const RECORD_KEY = "current";
const BRIGHTNESS_KEY = "brightness";
const MAX_EDGE = 1920;

export type GalleryBackgroundPlacement = {
  scale: number;
  offsetX: number;
  offsetY: number;
};

export type GalleryBackground = {
  blob: Blob;
  brightness: number;
  scale: number;
  offsetX: number;
  offsetY: number;
};

type StoredBackground = {
  blob: Blob;
  brightness: number;
  scale?: number;
  offsetX?: number;
  offsetY?: number;
};

const DEFAULT_PLACEMENT: GalleryBackgroundPlacement = { scale: 1, offsetX: 0, offsetY: 0 };

let objectUrl = "";
let livePlacement: GalleryBackgroundPlacement = { ...DEFAULT_PLACEMENT };

/** Clamps a brightness value onto the 0–100 range used by the slider. */
export function clampBrightness(value: number): number {
  if (!Number.isFinite(value)) return 100;
  return Math.max(0, Math.min(100, Math.round(value)));
}

/** Clamps background scale. 1 fits the image inside the page; smaller leaves more margin. */
export function clampBackgroundScale(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.max(0.25, Math.min(4, Math.round(value * 100) / 100));
}

/** Clamps a background offset in CSS pixels. */
export function clampBackgroundOffset(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(-4000, Math.min(4000, Math.round(value)));
}

/** Normalizes a saved or edited placement. */
export function normalizePlacement(placement: Partial<GalleryBackgroundPlacement> | null | undefined): GalleryBackgroundPlacement {
  return {
    scale: clampBackgroundScale(placement?.scale ?? 1),
    offsetX: clampBackgroundOffset(placement?.offsetX ?? 0),
    offsetY: clampBackgroundOffset(placement?.offsetY ?? 0),
  };
}

/** The placement currently painted on the gallery. */
export function getGalleryBackgroundPlacement(): GalleryBackgroundPlacement {
  return { ...livePlacement };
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

/**
 * Reads the last background brightness. The value stays after the image is
 * cleared, and falls back to the image record for backgrounds saved earlier.
 */
export async function loadRememberedGalleryBackgroundBrightness(): Promise<number> {
  const db = await openDb();
  try {
    const remembered = await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const request = tx.objectStore(STORE).get(BRIGHTNESS_KEY);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("无法读取图库背景亮度"));
    });
    if (typeof remembered === "number") return clampBrightness(remembered);
    const stored = await new Promise<StoredBackground | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const request = tx.objectStore(STORE).get(RECORD_KEY);
      request.onsuccess = () => resolve(request.result as StoredBackground | undefined);
      request.onerror = () => reject(request.error ?? new Error("无法读取图库背景"));
    });
    return stored?.blob ? clampBrightness(stored.brightness) : 100;
  } finally {
    db.close();
  }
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
    const placement = normalizePlacement(stored);
    return { blob: stored.blob, brightness: clampBrightness(stored.brightness), ...placement };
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
      const placement = normalizePlacement(record);
      const brightness = clampBrightness(record.brightness);
      tx.objectStore(STORE).put(
        {
          blob: record.blob,
          brightness,
          scale: placement.scale,
          offsetX: placement.offsetX,
          offsetY: placement.offsetY,
        },
        RECORD_KEY,
      );
      tx.objectStore(STORE).put(brightness, BRIGHTNESS_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("无法保存图库背景"));
    });
  } finally {
    db.close();
  }
}

/** Removes the saved background image and keeps the last brightness value. */
export async function clearGalleryBackground(): Promise<void> {
  const brightness = await loadRememberedGalleryBackgroundBrightness();
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(brightness, BRIGHTNESS_KEY);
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
export function applyGalleryBackground(
  url: string | null,
  brightness: number,
  placement: GalleryBackgroundPlacement = livePlacement,
): void {
  const shell = document.querySelector<HTMLElement>(".gallery-shell");
  if (!shell) return;
  if (!url) {
    shell.classList.remove("has-gallery-bg");
    shell.style.removeProperty("--gallery-bg-image");
    shell.style.removeProperty("--gallery-bg-opacity");
    shell.style.removeProperty("--gallery-bg-scale");
    shell.style.removeProperty("--gallery-bg-x");
    shell.style.removeProperty("--gallery-bg-y");
    livePlacement = { ...DEFAULT_PLACEMENT };
    return;
  }
  livePlacement = normalizePlacement(placement);
  shell.classList.add("has-gallery-bg");
  shell.style.setProperty("--gallery-bg-image", `url("${url}")`);
  shell.style.setProperty("--gallery-bg-opacity", String(clampBrightness(brightness) / 100));
  shell.style.setProperty("--gallery-bg-scale", String(livePlacement.scale));
  shell.style.setProperty("--gallery-bg-x", `${livePlacement.offsetX}px`);
  shell.style.setProperty("--gallery-bg-y", `${livePlacement.offsetY}px`);
}

/** Replaces the live object URL and paints the gallery shell. */
export function showGalleryBackground(
  blob: Blob | null,
  brightness: number,
  placement: GalleryBackgroundPlacement = livePlacement,
): void {
  if (objectUrl) {
    URL.revokeObjectURL(objectUrl);
    objectUrl = "";
  }
  if (!blob) {
    applyGalleryBackground(null, brightness);
    return;
  }
  objectUrl = URL.createObjectURL(blob);
  applyGalleryBackground(objectUrl, brightness, placement);
}

/** Moves and scales the live background without writing storage. */
export function previewGalleryBackgroundPlacement(placement: GalleryBackgroundPlacement): void {
  const shell = document.querySelector<HTMLElement>(".gallery-shell");
  if (!shell || !objectUrl) return;
  livePlacement = normalizePlacement(placement);
  shell.style.setProperty("--gallery-bg-scale", String(livePlacement.scale));
  shell.style.setProperty("--gallery-bg-x", `${livePlacement.offsetX}px`);
  shell.style.setProperty("--gallery-bg-y", `${livePlacement.offsetY}px`);
}

/** Writes the current placement beside the stored image. */
export async function saveGalleryBackgroundPlacement(placement: GalleryBackgroundPlacement): Promise<void> {
  const saved = await loadGalleryBackground();
  if (!saved) return;
  const next = normalizePlacement(placement);
  await saveGalleryBackground({ ...saved, ...next });
  previewGalleryBackgroundPlacement(next);
}

/**
 * Stores a gallery work's thumbnail as the background. Reuses the last
 * brightness, including a value kept after the previous image was cleared.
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
    const brightness = await loadRememberedGalleryBackgroundBrightness();
    const placement = { ...DEFAULT_PLACEMENT };
    await saveGalleryBackground({ blob: prepared, brightness, ...placement });
    showGalleryBackground(prepared, brightness, placement);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Loads the saved background and paints it. Safe to call when the gallery mounts. */
export async function restoreGalleryBackground(): Promise<GalleryBackground | null> {
  const saved = await loadGalleryBackground();
  showGalleryBackground(
    saved?.blob ?? null,
    saved?.brightness ?? 100,
    saved ? normalizePlacement(saved) : DEFAULT_PLACEMENT,
  );
  return saved;
}
