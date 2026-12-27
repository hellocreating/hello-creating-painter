// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/**
 * IndexedDB backend for the web library. Database name `hcp`.
 * One store holds the index JSON. Another holds blobs keyed by the gallery keys.
 */

import type { BatchBlobOp, GalleryByteStore, StoredBytes } from "./store";
import { hasTauriStore, openTauriStore } from "./tauri-store";

const DB_NAME = "hcp";
const DB_VERSION = 2;
const INDEX_STORE = "index";
const BLOB_STORE = "blobs";
export const PLUGIN_STORE = "plugins";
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

/**
 * Opens the `hcp` database once and reuses the live handle across transactions.
 * If another branch already upgraded the shared browser DB past `DB_VERSION`,
 * reopen without a version so the existing stores stay readable instead of
 * failing boot with `VersionError`.
 */
export function openHcpDatabase(): Promise<IDBDatabase> {
  if (cachedDb) return cachedDb;
  cachedDb = openDbAt(DB_VERSION)
    .catch((error) => {
      if (error instanceof DOMException && error.name === "VersionError") {
        return openDbAt(undefined);
      }
      throw error;
    })
    .catch((error) => {
      cachedDb = null;
      throw storageError(error);
    });
  return cachedDb;
}

/** One `indexedDB.open` attempt; omitted `version` adopts the browser's current DB version. */
function openDbAt(version: number | undefined): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = version === undefined ? indexedDB.open(DB_NAME) : indexedDB.open(DB_NAME, version);
    } catch (error) {
      reject(error);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(INDEX_STORE)) db.createObjectStore(INDEX_STORE);
      if (!db.objectStoreNames.contains(BLOB_STORE)) db.createObjectStore(BLOB_STORE);
      if (!db.objectStoreNames.contains(PLUGIN_STORE)) db.createObjectStore(PLUGIN_STORE);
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
    request.onerror = () => reject(request.error);
  });
}

/** Runs one read-write or readonly transaction and surfaces quota errors. */
function transaction<T>(store: string, mode: IDBTransactionMode, run: (objectStore: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openHcpDatabase().then(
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

/**
 * Library byte store. Inside Tauri Mobile it uses native device-filesystem
 * storage (`app_data_dir/hcp`); ordinary web browsers keep IndexedDB.
 */
export function openHcpStore(): Promise<GalleryByteStore> {
  if (hasTauriStore()) {
    return openTauriStore();
  }
  return openHcpDatabase().then(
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
      readMany(keys: string[]) {
        const unique = [...new Set(keys)];
        if (unique.length === 0) return Promise.resolve({});
        return openHcpDatabase().then(
          (db) =>
            new Promise<Record<string, StoredBytes | null>>((resolve, reject) => {
              const tx = db.transaction(BLOB_STORE, "readonly");
              const objectStore = tx.objectStore(BLOB_STORE);
              const out: Record<string, StoredBytes | null> = {};
              let settled = false;
              const fail = (err: unknown) => {
                if (settled) return;
                settled = true;
                reject(storageError(err));
              };
              tx.onerror = () => fail(tx.error);
              tx.onabort = () => fail(tx.error);
              tx.oncomplete = () => {
                if (settled) return;
                settled = true;
                resolve(out);
              };
              for (const key of unique) {
                const req = objectStore.get(key) as IDBRequest<BlobRow | undefined>;
                req.onsuccess = () => {
                  const row = req.result;
                  out[key] = row ? { bytes: new Uint8Array(row.bytes), rev: row.rev } : null;
                };
                req.onerror = () => fail(req.error);
              }
            }),
        );
      },
      write(key: string, bytes: Uint8Array, rev: number) {
        const next = rev + 1;
        const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        const row: BlobRow = { bytes: copy, rev: next };
        return transaction(BLOB_STORE, "readwrite", (objectStore) => objectStore.put(row, key)).then(() => next);
      },
      writeBatch(ops: BatchBlobOp[]) {
        if (ops.length === 0) return Promise.resolve({});
        return openHcpDatabase().then(
          (db) =>
            new Promise<Record<string, number>>((resolve, reject) => {
              const tx = db.transaction(BLOB_STORE, "readwrite");
              const objectStore = tx.objectStore(BLOB_STORE);
              const nextRevs: Record<string, number> = {};
              let settled = false;
              const fail = (err: unknown) => {
                if (settled) return;
                settled = true;
                reject(storageError(err));
              };
              tx.onerror = () => fail(tx.error);
              tx.onabort = () => fail(tx.error);
              tx.oncomplete = () => {
                if (settled) return;
                settled = true;
                resolve(nextRevs);
              };
              for (const op of ops) {
                if (op.op === "delete") {
                  const req = objectStore.delete(op.key);
                  req.onerror = () => fail(req.error);
                } else {
                  const next = op.rev + 1;
                  const copy = op.bytes.buffer.slice(
                    op.bytes.byteOffset,
                    op.bytes.byteOffset + op.bytes.byteLength,
                  ) as ArrayBuffer;
                  const row: BlobRow = { bytes: copy, rev: next };
                  nextRevs[op.key] = next;
                  const req = objectStore.put(row, op.key);
                  req.onerror = () => fail(req.error);
                }
              }
            }),
        );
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

