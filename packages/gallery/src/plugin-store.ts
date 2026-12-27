// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Installed plugin packages. Kept in the `plugins` store of the `hcp`
 * database so artwork blobs stay untouched.
 */

import { openHcpDatabase, PLUGIN_STORE } from "./idb-store";

/** One installed plugin and the bytes needed to enable it again. */
export type StoredPlugin = {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  enabled: boolean;
  error: string;
  installedAt: number;
  permissions: string[];
  commands: { id: string; title: string }[];
  bytes: ArrayBuffer;
};

/** Reads every installed plugin, newest first. */
export async function listPlugins(): Promise<StoredPlugin[]> {
  const db = await openHcpDatabase();
  const rows = await request<StoredPlugin[]>(db, "readonly", (store) => store.getAll());
  return rows.sort((a, b) => b.installedAt - a.installedAt);
}

/** Writes one plugin record, replacing the same id. */
export async function savePlugin(plugin: StoredPlugin): Promise<void> {
  const db = await openHcpDatabase();
  const plain: StoredPlugin = {
    ...plugin,
    permissions: [...plugin.permissions],
    commands: plugin.commands.map((item) => ({ id: item.id, title: item.title })),
    bytes: plugin.bytes.slice(0),
  };
  await request(db, "readwrite", (store) => store.put(plain, plain.id));
}

/** Removes one plugin record. */
export async function deletePlugin(id: string): Promise<void> {
  const db = await openHcpDatabase();
  await request(db, "readwrite", (store) => store.delete(id));
}

function request<T>(
  db: IDBDatabase,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PLUGIN_STORE, mode);
    const req = run(tx.objectStore(PLUGIN_STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("无法读写插件库"));
  });
}
