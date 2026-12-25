// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Local font storage (IndexedDB) and dynamic `FontFace` lifecycle manager.
 *
 * Keeps server-downloaded catalog fonts distinct from user-imported fonts
 * so "Delete all downloaded fonts" in Settings preserves user imports.
 */

import type { FontCatalogEntry, FontLanguage } from "./font-catalog";

export type FontOrigin = "downloaded" | "imported";

export type StoredFontMeta = {
  id: string;
  family: string;
  label: string;
  origin: FontOrigin;
  languages: FontLanguage[];
  sizeBytes: number;
  addedAt: string;
};

type StoredFontRecord = StoredFontMeta & {
  bytes: ArrayBuffer;
};

const DB_NAME = "hcp-fonts";
const DB_VERSION = 1;
const STORE_NAME = "fonts";
const MAX_IMPORT_BYTES = 40 * 1024 * 1024;
const ALLOWED_EXTS = new Set(["ttf", "otf", "woff2"]);

const loadedFaces = new Map<string, FontFace>();

/** Opens (or creates) the IndexedDB font store. */
function openFontDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("无法打开字体存储"));
  });
}

/** Lists metadata for all locally stored fonts (without loading binary blobs). */
export async function listStoredFonts(): Promise<StoredFontMeta[]> {
  const db = await openFontDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => {
      const records = (req.result as StoredFontRecord[]) ?? [];
      resolve(
        records.map(({ bytes: _bytes, ...meta }) => meta),
      );
    };
    req.onerror = () => reject(req.error ?? new Error("读取字体列表失败"));
  });
}

/** Returns count and total byte usage of server-downloaded fonts. */
export async function getDownloadedFontUsage(): Promise<{ count: number; totalBytes: number }> {
  const all = await listStoredFonts();
  const downloaded = all.filter((item) => item.origin === "downloaded");
  return {
    count: downloaded.length,
    totalBytes: downloaded.reduce((sum, item) => sum + item.sizeBytes, 0),
  };
}

/** Saves one font binary and its metadata into IndexedDB. */
export async function saveFontRecord(meta: StoredFontMeta, bytes: ArrayBuffer): Promise<void> {
  const db = await openFontDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const record: StoredFontRecord = { ...meta, bytes };
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("保存字体失败，可能存储空间已满"));
  });
}

/** Loads one font binary record from IndexedDB. */
async function loadFontRecord(id: string): Promise<StoredFontRecord | null> {
  const db = await openFontDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const req = tx.objectStore(STORE_NAME).get(id);
    req.onsuccess = () => resolve((req.result as StoredFontRecord | undefined) ?? null);
    req.onerror = () => reject(req.error ?? new Error("读取字体失败"));
  });
}

/** Removes one font from IndexedDB and unregisters its live `FontFace`. */
export async function deleteStoredFont(id: string): Promise<void> {
  unloadFontFace(id);
  const db = await openFontDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("删除字体失败"));
  });
}

/**
 * Deletes every server-downloaded font from IndexedDB and unregisters its `FontFace`.
 * User-imported local fonts are intentionally preserved.
 */
export async function deleteAllDownloadedFonts(): Promise<number> {
  const all = await listStoredFonts();
  const targets = all.filter((item) => item.origin === "downloaded");
  for (const item of targets) {
    await deleteStoredFont(item.id);
  }
  return targets.length;
}

/** Unregisters one loaded `FontFace` from `document.fonts`. */
export function unloadFontFace(id: string): void {
  const face = loadedFaces.get(id);
  if (face) {
    document.fonts.delete(face);
    loadedFaces.delete(id);
  }
}

/** Ensures a locally stored font is registered into `document.fonts` and ready to render. */
export async function ensureFontLoaded(id: string): Promise<string | null> {
  if (!id || id === "system") return null;
  const cached = loadedFaces.get(id);
  if (cached) return cached.family;
  const record = await loadFontRecord(id);
  if (!record) return null;
  const face = new FontFace(record.family, record.bytes);
  await face.load();
  document.fonts.add(face);
  loadedFaces.set(id, face);
  return face.family;
}

/**
 * Downloads a catalog font on demand with progress reporting and persists it locally.
 */
export async function downloadCatalogFont(
  entry: FontCatalogEntry,
  onProgress?: (loaded: number, total: number) => void,
): Promise<StoredFontMeta> {
  const res = await fetch(entry.url);
  if (!res.ok) throw new Error(`下载失败（HTTP ${res.status}）`);
  const total = Number(res.headers.get("content-length")) || entry.sizeBytes;
  const reader = res.body?.getReader();
  let buffer: ArrayBuffer;
  if (reader) {
    const chunks: Uint8Array[] = [];
    let loaded = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.byteLength;
      onProgress?.(loaded, total);
    }
    const merged = new Uint8Array(loaded);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    buffer = merged.buffer;
  } else {
    buffer = await res.arrayBuffer();
    onProgress?.(buffer.byteLength, buffer.byteLength);
  }
  const meta: StoredFontMeta = {
    id: entry.id,
    family: entry.family,
    label: entry.label,
    origin: "downloaded",
    languages: entry.languages,
    sizeBytes: buffer.byteLength,
    addedAt: new Date().toISOString(),
  };
  await saveFontRecord(meta, buffer);
  await ensureFontLoaded(meta.id);
  return meta;
}

/**
 * Validates and imports a user-selected local font file (`.ttf` / `.otf` / `.woff2`).
 */
export async function importLocalFont(file: File): Promise<StoredFontMeta> {
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (!ALLOWED_EXTS.has(ext)) {
    throw new Error("仅支持导入 .ttf、.otf 或 .woff2 字体文件");
  }
  if (file.size > MAX_IMPORT_BYTES) {
    throw new Error("字体文件超过 40 MB 上限");
  }
  const bytes = await file.arrayBuffer();
  const baseName = file.name.replace(/\.[^.]+$/, "").trim() || "自定义字体";
  const id = `user-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const family = `HCPUser-${id}`;
  const meta: StoredFontMeta = {
    id,
    family,
    label: baseName,
    origin: "imported",
    languages: ["zh", "en", "ja"],
    sizeBytes: bytes.byteLength,
    addedAt: new Date().toISOString(),
  };
  await saveFontRecord(meta, bytes);
  await ensureFontLoaded(meta.id);
  return meta;
}
