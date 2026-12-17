// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * IndexedDB backend for the web library. Database name `hcp`.
 * One store holds the index JSON. Another holds blobs keyed by the gallery keys.
 */

import type { GalleryByteStore, StoredBytes } from "./store";

const DB_NAME = "hcp";
const DB_VERSION = 1;
const INDEX_STORE = "index";
const BLOB_STORE = "blobs";
const INDEX_KEY = "library";

type IndexRow = { json: string; rev: number };
type BlobRow = { bytes: ArrayBuffer; rev: number };

/** Turns a storage failure into a message the shell can show. Does not switch backends. */
function storageError(error: unknown): Error {
  if (error instanceof DOMException) {
    if (error.name === "QuotaExceededError") {
      return new Error("存储空间不足，请导出或删除作品后再保存");
    }
    if (error.name === "SecurityError" || error.name === "InvalidStateError") {
      return new Error("浏览器不允许保存图库，隐私模式或已禁止本地存储");
    }
  }
  return error instanceof Error ? error : new Error(String(error));
}

let cachedDb: Promise<IDBDatabase> | null = null;

/** Opens the `hcp` database once and reuses the live handle across transactions. */
function openDb(): Promise<IDBDatabase> {
  if (cachedDb) return cachedDb;
  cachedDb = new Promise<IDBDatabase>((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (error) {
      cachedDb = null;
      reject(storageError(error));
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(INDEX_STORE)) db.createObjectStore(INDEX_STORE);
      if (!db.objectStoreNames.contains(BLOB_STORE)) db.createObjectStore(BLOB_STORE);
    };
    request.onsuccess = () => {
      const db = request.result;
      const drop = () => {
        cachedDb = null;
      };
      db.onclose = drop;
      db.onversionchange = () => {
        db.close();
        drop();
      };
      resolve(db);
    };
    request.onerror = () => {
      cachedDb = null;
      reject(storageError(request.error));
    };
  });
  return cachedDb;
}

/** Runs one read-write or readonly transaction and surfaces quota errors. */
function transaction<T>(store: string, mode: IDBTransactionMode, run: (objectStore: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(store, mode);
        const request = run(tx.objectStore(store));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(storageError(request.error));
        tx.onerror = () => reject(storageError(tx.error));
        tx.onabort = () => reject(storageError(tx.error));
      }),
  );
}

/** Web library store. Callers keep the revision they last read. */
export function openHcpStore(): Promise<GalleryByteStore> {
  return openDb().then(
    () => ({
      readIndex() {
        return transaction<IndexRow | undefined>(INDEX_STORE, "readonly", (objectStore) => objectStore.get(INDEX_KEY)).then(
          (row) => (row ? { json: row.json, rev: row.rev } : null),
        );
      },
      writeIndex(json: string, rev: number) {
        const next = rev + 1;
        const row: IndexRow = { json, rev: next };
        return transaction(INDEX_STORE, "readwrite", (objectStore) => objectStore.put(row, INDEX_KEY)).then(() => next);
      },
      read(key: string) {
        return transaction<BlobRow | undefined>(BLOB_STORE, "readonly", (objectStore) => objectStore.get(key)).then(
          (row): StoredBytes | null => (row ? { bytes: new Uint8Array(row.bytes), rev: row.rev } : null),
        );
      },
      write(key: string, bytes: Uint8Array, rev: number) {
        const next = rev + 1;
        const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        const row: BlobRow = { bytes: copy, rev: next };
        return transaction(BLOB_STORE, "readwrite", (objectStore) => objectStore.put(row, key)).then(() => next);
      },
      delete(key: string) {
        return transaction(BLOB_STORE, "readwrite", (objectStore) => objectStore.delete(key)).then(() => undefined);
      },
    }),
    (error: unknown) => {
      throw storageError(error);
    },
  );
}

