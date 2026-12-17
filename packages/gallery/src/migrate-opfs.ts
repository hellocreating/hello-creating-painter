// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * One-time copy of an old OPFS library into the byte store.
 * After this returns, daily saves do not call OPFS again.
 */

import { base64ToBytes, bytesToBase64 } from "./bytes";
import { getDir, getOpfsRoot, isPolicyError, readBlobFile, readTextFile } from "./opfs";
import { draftKey, projectKey, thumbKey, type GalleryByteStore } from "./store";

type IterableDirectory = FileSystemDirectoryHandle & {
  entries(): AsyncIterableIterator<[string, FileSystemHandle]>;
};

type OldDocument = { id?: string; abccanPath?: string };

/**
 * True when this browser is known to block OPFS `getFileHandle`.
 * Huawei Browser and Harmony WebViews raise a security-policy error; probing
 * them still throws, so migration must not touch OPFS at all.
 */
function opfsMigrationBlockedByUa(): boolean {
  if (typeof navigator === "undefined") return true;
  if (!navigator.storage?.getDirectory) return true;
  const ua = navigator.userAgent;
  return /HuaweiBrowser|HUAWEI|HarmonyOS|OpenHarmony|ArkWeb/i.test(ua);
}

/**
 * Probes `getFileHandle` on the page thread only (no worker fallback).
 * Huawei blocks both page and worker; skipping avoids a second throw during boot.
 */
async function opfsFileHandleAllowed(root: FileSystemDirectoryHandle): Promise<boolean> {
  try {
    await root.getFileHandle("__hcp_opfs_probe__", { create: false });
    return true;
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotFoundError") return true;
    if (isPolicyError(error)) return false;
    return false;
  }
}

/**
 * Copies `library.json` and package directories when the new store is empty.
 * OPFS is best-effort: Huawei and some WebViews block `getFileHandle`, and the
 * app already stores new work in IndexedDB, so a blocked migration must not
 * fail startup.
 */
export async function migrateOpfsOnce(store: GalleryByteStore): Promise<string | null> {
  if (opfsMigrationBlockedByUa()) return null;
  try {
    return await migrateOpfsOnceInner(store);
  } catch {
    return null;
  }
}

/** Runs the OPFS → IndexedDB copy. Callers must catch. */
async function migrateOpfsOnceInner(store: GalleryByteStore): Promise<string | null> {
  let root: FileSystemDirectoryHandle;
  try {
    root = await getOpfsRoot();
  } catch {
    return null;
  }
  if (!(await opfsFileHandleAllowed(root))) return null;
  const raw = await readTextFile(root, "library.json");
  if (!raw) return null;
  let index: { documents?: OldDocument[]; trash?: OldDocument[] };
  try {
    index = JSON.parse(raw) as { documents?: OldDocument[]; trash?: OldDocument[] };
  } catch {
    return null;
  }
  const rows = [...(index.documents ?? []), ...(index.trash ?? [])];
  for (const row of rows) {
    if (!row.id || !row.abccanPath) continue;
    const files = await readPackageFiles(root, row.abccanPath);
    if (!files.length) continue;
    await store.write(projectKey(row.id), new TextEncoder().encode(JSON.stringify({ files })), 0);
    const thumb = files.find((file) => file.path === "thumb.png");
    if (!thumb) continue;
    try {
      await store.write(thumbKey(row.id), base64ToBytes(thumb.base64), 0);
    } catch {
      // A broken thumbnail does not block the rest of the library.
    }
  }
  await migrateDrafts(store, root);
  return raw;
}

/** Copies `drafts/{id}` packages onto `draft/{id}` keys. */
async function migrateDrafts(store: GalleryByteStore, root: FileSystemDirectoryHandle): Promise<void> {
  let drafts: FileSystemDirectoryHandle;
  try {
    drafts = await getDir(root, "drafts");
  } catch {
    return;
  }
  for await (const [name, handle] of (drafts as IterableDirectory).entries()) {
    if (handle.kind !== "directory") continue;
    const files = await readPackageFiles(root, `drafts/${name}`);
    if (!files.length) continue;
    await store.write(draftKey(name), new TextEncoder().encode(JSON.stringify({ files })), 0);
  }
}

/** Lists every file under an old package directory as base64. */
async function readPackageFiles(
  root: FileSystemDirectoryHandle,
  packagePath: string,
): Promise<{ path: string; base64: string }[]> {
  let source: FileSystemDirectoryHandle;
  try {
    source = await getDir(root, packagePath);
  } catch {
    return [];
  }
  const files: { path: string; base64: string }[] = [];
  await collectFiles(source, "", files);
  return files;
}

/** Walks one OPFS directory. Missing files are skipped. */
async function collectFiles(
  dir: FileSystemDirectoryHandle,
  prefix: string,
  files: { path: string; base64: string }[],
): Promise<void> {
  for await (const [name, handle] of (dir as IterableDirectory).entries()) {
    const path = prefix ? `${prefix}/${name}` : name;
    if (handle.kind === "directory") {
      await collectFiles(handle as FileSystemDirectoryHandle, path, files);
      continue;
    }
    const blob = await readBlobFile(dir, name);
    if (!blob) continue;
    files.push({ path, base64: bytesToBase64(new Uint8Array(await blob.arrayBuffer())) });
  }
}
