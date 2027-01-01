// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Installed plugin packages. Kept in the `plugins` store of the `hcp`
 * database so artwork blobs stay untouched.
 */

import { bytesToBase64 } from "./bytes";
import { openHcpDatabase, PLUGIN_STORE } from "./idb-store";
import { hasTauriStore, openTauriStore } from "./tauri-store";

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

type StoredPluginMeta = Omit<StoredPlugin, "bytes"> & {
  /** Legacy inline base64 fallback if package bytes were ever stored inline. */
  bytesBase64?: string;
};

const TAURI_PLUGINS_INDEX_KEY = "plugins/index";

function tauriPluginBytesKey(id: string): string {
  return `plugins/pkg/${encodeURIComponent(id)}`;
}

let tauriPluginWriteChain: Promise<void> = Promise.resolve();

function serializeTauriLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = tauriPluginWriteChain.then(fn, fn);
  tauriPluginWriteChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function readTauriPluginMetas(): Promise<{ metas: StoredPluginMeta[]; rev: number }> {
  const store = await openTauriStore();
  const row = await store.read(TAURI_PLUGINS_INDEX_KEY);
  if (!row || row.bytes.byteLength === 0) {
    return { metas: [], rev: row?.rev ?? 0 };
  }
  try {
    const parsed = JSON.parse(new TextDecoder().decode(row.bytes)) as unknown;
    if (!Array.isArray(parsed)) return { metas: [], rev: row.rev };
    return { metas: parsed as StoredPluginMeta[], rev: row.rev };
  } catch {
    return { metas: [], rev: row.rev };
  }
}

async function writeTauriPluginMetas(metas: StoredPluginMeta[], rev: number): Promise<void> {
  const store = await openTauriStore();
  const encoded = new TextEncoder().encode(JSON.stringify(metas));
  await store.write(TAURI_PLUGINS_INDEX_KEY, encoded, rev);
}

/** Reads every installed plugin, newest first. */
export async function listPlugins(): Promise<StoredPlugin[]> {
  if (hasTauriStore()) {
    const store = await openTauriStore();
    const { metas } = await readTauriPluginMetas();
    const loaded = await Promise.all(
      metas.map(async (meta): Promise<StoredPlugin | null> => {
        const pkg = await store.read(tauriPluginBytesKey(meta.id));
        let buf: ArrayBuffer;
        if (pkg && pkg.bytes.byteLength > 0) {
          buf = pkg.bytes.buffer.slice(
            pkg.bytes.byteOffset,
            pkg.bytes.byteOffset + pkg.bytes.byteLength,
          ) as ArrayBuffer;
        } else {
          return null;
        }
        return {
          id: meta.id,
          name: meta.name,
          version: meta.version,
          author: meta.author ?? "",
          description: meta.description ?? "",
          enabled: Boolean(meta.enabled),
          error: meta.error ?? "",
          installedAt: Number(meta.installedAt) || 0,
          permissions: Array.isArray(meta.permissions) ? [...meta.permissions] : [],
          commands: Array.isArray(meta.commands)
            ? meta.commands.map((item) => ({ id: item.id, title: item.title }))
            : [],
          bytes: buf,
        };
      }),
    );
    return loaded
      .filter((item): item is StoredPlugin => item !== null)
      .sort((a, b) => b.installedAt - a.installedAt);
  }
  const db = await openHcpDatabase();
  const rows = await request<StoredPlugin[]>(db, "readonly", (store) => store.getAll());
  return rows.sort((a, b) => b.installedAt - a.installedAt);
}

/** Writes one plugin record, replacing the same id. */
export async function savePlugin(plugin: StoredPlugin): Promise<void> {
  const plain: StoredPlugin = {
    ...plugin,
    permissions: [...plugin.permissions],
    commands: plugin.commands.map((item) => ({ id: item.id, title: item.title })),
    bytes: plugin.bytes.slice(0),
  };
  if (hasTauriStore()) {
    await serializeTauriLock(async () => {
      const store = await openTauriStore();
      const pkgKey = tauriPluginBytesKey(plain.id);
      const existingPkg = await store.read(pkgKey);
      const pkgBytes = new Uint8Array(plain.bytes);
      // Skip rewriting package zip bytes when only toggling enabled/error metadata on an unchanged archive
      if (
        !existingPkg ||
        existingPkg.bytes.byteLength !== pkgBytes.byteLength ||
        bytesToBase64(existingPkg.bytes.subarray(0, 64)) !== bytesToBase64(pkgBytes.subarray(0, 64)) ||
        bytesToBase64(existingPkg.bytes.subarray(Math.max(0, existingPkg.bytes.byteLength - 64))) !==
          bytesToBase64(pkgBytes.subarray(Math.max(0, pkgBytes.byteLength - 64)))
      ) {
        await store.write(pkgKey, pkgBytes, existingPkg?.rev ?? 0);
      }
      const { metas, rev } = await readTauriPluginMetas();
      const nextMeta: StoredPluginMeta = {
        id: plain.id,
        name: plain.name,
        version: plain.version,
        author: plain.author,
        description: plain.description,
        enabled: plain.enabled,
        error: plain.error,
        installedAt: plain.installedAt,
        permissions: plain.permissions,
        commands: plain.commands,
      };
      const filtered = metas.filter((item) => item.id !== plain.id);
      filtered.push(nextMeta);
      await writeTauriPluginMetas(filtered, rev);
    });
    return;
  }
  const db = await openHcpDatabase();
  await request(db, "readwrite", (store) => store.put(plain, plain.id));
}

/** Removes one plugin record. */
export async function deletePlugin(id: string): Promise<void> {
  if (hasTauriStore()) {
    await serializeTauriLock(async () => {
      const store = await openTauriStore();
      const { metas, rev } = await readTauriPluginMetas();
      const filtered = metas.filter((item) => item.id !== id);
      await writeTauriPluginMetas(filtered, rev);
      await store.delete(tauriPluginBytesKey(id)).catch(() => {});
    });
    return;
  }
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
