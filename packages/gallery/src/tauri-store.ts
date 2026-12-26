// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Native device-filesystem `GalleryByteStore` backed by Tauri v2 Rust commands.
 * Stores `index.json` and `blobs/<key>` under `<app_data_dir>/hcp/`, replacing
 * IndexedDB completely inside Tauri Mobile builds.
 */

import type { BatchBlobOp, GalleryByteStore, StoredBytes, StoredIndex } from "./store";

type TauriInvoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

type TauriWindow = {
  __TAURI_INTERNALS__?: {
    invoke?: TauriInvoke;
  };
};

/** Returns true when running inside a Tauri WebView with IPC invoke available. */
export function hasTauriStore(): boolean {
  if (typeof window === "undefined") return false;
  return typeof (window as unknown as TauriWindow).__TAURI_INTERNALS__?.invoke === "function";
}

/** Invokes one Tauri backend command with strict presence checking. */
function invokeTauri<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const invoke = (window as unknown as TauriWindow).__TAURI_INTERNALS__?.invoke;
  if (typeof invoke !== "function") {
    return Promise.reject(new Error("Tauri invoke unavailable"));
  }
  return invoke<T>(cmd, args);
}

/** Opens the native device-filesystem gallery store via Tauri commands. */
export function openTauriStore(): Promise<GalleryByteStore> {
  const store: GalleryByteStore = {
    readIndex(): Promise<StoredIndex | null> {
      return invokeTauri<StoredIndex | null>("hcp_store_read_index");
    },
    writeIndex(json: string, rev: number): Promise<number> {
      return invokeTauri<number>("hcp_store_write_index", { json, rev });
    },
    async read(key: string): Promise<StoredBytes | null> {
      const row = await invokeTauri<{ bytes: number[]; rev: number } | null>("hcp_store_read", { key });
      if (!row) return null;
      return { bytes: new Uint8Array(row.bytes), rev: row.rev };
    },
    async readMany(keys: string[]): Promise<Record<string, StoredBytes | null>> {
      const unique = [...new Set(keys)];
      const out: Record<string, StoredBytes | null> = {};
      await Promise.all(
        unique.map(async (key) => {
          out[key] = await store.read(key);
        }),
      );
      return out;
    },
    write(key: string, bytes: Uint8Array, rev: number): Promise<number> {
      return invokeTauri<number>("hcp_store_write", {
        key,
        bytes: Array.from(bytes),
        rev,
      });
    },
    async writeBatch(ops: BatchBlobOp[]): Promise<Record<string, number>> {
      const revs: Record<string, number> = {};
      for (const item of ops) {
        if (item.op === "write") {
          revs[item.key] = await store.write(item.key, item.bytes, item.rev);
        } else {
          await store.delete(item.key);
        }
      }
      return revs;
    },
    delete(key: string): Promise<void> {
      return invokeTauri<void>("hcp_store_delete", { key });
    },
  };
  return Promise.resolve(store);
}
