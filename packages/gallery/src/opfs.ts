/**
 * Small OPFS helpers for reading/writing files and directories under the library root.
 * A SecurityError from the page thread is retried in a worker: that is the error
 * Chrome and Safari raise when the page itself may not call `getFileHandle`.
 */

type WorkerResponse = {
  id: number;
  ok: boolean;
  missing?: boolean;
  data?: ArrayBuffer;
  message?: string;
};

let worker: Worker | null = null;
let requestId = 0;
const pending = new Map<number, (response: WorkerResponse) => void>();

/**
 * True when the browser blocked an OPFS call.
 * Huawei and some WebViews throw a plain Error, not a DOMException.
 */
function isPolicyError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error instanceof DOMException) {
    if (error.name === "SecurityError" || error.name === "NotAllowedError") return true;
  }
  const message = error.message.toLowerCase();
  return message.includes("security policy") || message.includes("getfilehandle");
}

/** One path segment that `getFileHandle` will accept. */
function assertSegment(part: string): void {
  if (part === "." || part === ".." || part.includes("\\") || part.includes("\0") || part.includes("/")) {
    throw new Error(`非法文件名：${part}`);
  }
}

/** Worker that repeats an OPFS read or write after the page thread is refused. */
function opfsWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("./opfs-worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
    const resolve = pending.get(event.data.id);
    if (!resolve) return;
    pending.delete(event.data.id);
    resolve(event.data);
  };
  return worker;
}

/** Sends one read or write to the OPFS worker and waits for its reply. */
function callWorker(
  dir: FileSystemDirectoryHandle,
  op: "read" | "write",
  path: string,
  data?: ArrayBuffer,
): Promise<WorkerResponse> {
  const id = ++requestId;
  const reply = new Promise<WorkerResponse>((resolve) => {
    pending.set(id, resolve);
  });
  opfsWorker().postMessage({ id, op, dir, path, data }, data ? [data] : []);
  return reply;
}

/** Returns the browser origin-private file system root. */
export async function getOpfsRoot(): Promise<FileSystemDirectoryHandle> {
  if (!navigator.storage?.getDirectory) {
    throw new Error("此浏览器不支持 OPFS（navigator.storage.getDirectory）");
  }
  return navigator.storage.getDirectory();
}

/** Gets or creates a nested directory from a slash-separated path. */
export async function ensureDir(
  root: FileSystemDirectoryHandle,
  path: string,
): Promise<FileSystemDirectoryHandle> {
  const parts = path.split("/").filter(Boolean);
  let dir = root;
  for (const part of parts) {
    assertSegment(part);
    dir = await dir.getDirectoryHandle(part, { create: true });
  }
  return dir;
}

/** Resolves an existing nested directory; throws if missing. */
export async function getDir(
  root: FileSystemDirectoryHandle,
  path: string,
): Promise<FileSystemDirectoryHandle> {
  const parts = path.split("/").filter(Boolean);
  let dir = root;
  for (const part of parts) {
    assertSegment(part);
    dir = await dir.getDirectoryHandle(part, { create: false });
  }
  return dir;
}

/** Writes UTF-8 text into a file under root (creates parents). */
export async function writeTextFile(
  root: FileSystemDirectoryHandle,
  path: string,
  text: string,
): Promise<void> {
  try {
    const { dir, name } = await splitParent(root, path, true);
    const handle = await dir.getFileHandle(name, { create: true });
    const writable = await handle.createWritable();
    await writable.write(text);
    await writable.close();
  } catch (error) {
    if (!isPolicyError(error)) throw error;
    const encoded = new TextEncoder().encode(text);
    const copy = encoded.buffer.slice(encoded.byteOffset, encoded.byteOffset + encoded.byteLength);
    const response = await callWorker(root, "write", path, copy);
    if (!response.ok) throw new Error(response.message || "无法写入图库文件");
  }
}

/** Reads a UTF-8 text file; returns null if missing. */
export async function readTextFile(
  root: FileSystemDirectoryHandle,
  path: string,
): Promise<string | null> {
  try {
    const { dir, name } = await splitParent(root, path, false);
    const handle = await dir.getFileHandle(name, { create: false });
    const file = await handle.getFile();
    return file.text();
  } catch (error) {
    if (!isPolicyError(error)) return null;
    try {
      const response = await callWorker(root, "read", path);
      if (!response.ok) {
        // Worker blocked too (Huawei): treat as missing so migration can skip.
        if (isPolicyError(new Error(response.message || ""))) return null;
        throw new Error(response.message || "无法读取图库文件");
      }
      if (response.missing || !response.data) return null;
      return new TextDecoder().decode(response.data);
    } catch (workerError) {
      if (isPolicyError(workerError)) return null;
      throw workerError;
    }
  }
}

/** Writes binary bytes to a file under root. */
export async function writeBlobFile(
  root: FileSystemDirectoryHandle,
  path: string,
  blob: Blob,
): Promise<void> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  try {
    const { dir, name } = await splitParent(root, path, true);
    const handle = await dir.getFileHandle(name, { create: true });
    const writable = await handle.createWritable();
    await writable.write(bytes);
    await writable.close();
  } catch (error) {
    if (!isPolicyError(error)) throw error;
    const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    const response = await callWorker(root, "write", path, copy);
    if (!response.ok) throw new Error(response.message || "无法写入图库文件");
  }
}

/** Reads a file as Blob; returns null if missing. */
export async function readBlobFile(
  root: FileSystemDirectoryHandle,
  path: string,
): Promise<Blob | null> {
  try {
    const { dir, name } = await splitParent(root, path, false);
    const handle = await dir.getFileHandle(name, { create: false });
    return handle.getFile();
  } catch (error) {
    if (!isPolicyError(error)) return null;
    try {
      const response = await callWorker(root, "read", path);
      if (!response.ok) {
        if (isPolicyError(new Error(response.message || ""))) return null;
        throw new Error(response.message || "无法读取图库文件");
      }
      if (response.missing || !response.data) return null;
      return new Blob([response.data]);
    } catch (workerError) {
      if (isPolicyError(workerError)) return null;
      throw workerError;
    }
  }
}

/** Removes a file if it exists. */
export async function removeFile(
  root: FileSystemDirectoryHandle,
  path: string,
): Promise<void> {
  try {
    const { dir, name } = await splitParent(root, path, false);
    await dir.removeEntry(name);
  } catch {
    /* missing ok */
  }
}

/** Recursively removes a directory if it exists. */
export async function removeDir(
  root: FileSystemDirectoryHandle,
  path: string,
): Promise<void> {
  try {
    const parts = path.split("/").filter(Boolean);
    if (parts.length === 0) return;
    const name = parts[parts.length - 1];
    const parentPath = parts.slice(0, -1).join("/");
    const parent = parentPath ? await getDir(root, parentPath) : root;
    await parent.removeEntry(name, { recursive: true });
  } catch {
    /* missing ok */
  }
}

/** Builds an object URL for a blob file path (caller must revoke). */
export async function blobUrlFor(
  root: FileSystemDirectoryHandle,
  path: string,
): Promise<string | null> {
  const blob = await readBlobFile(root, path);
  if (!blob) return null;
  return URL.createObjectURL(blob);
}

/** Splits path into parent directory handle and file name. */
async function splitParent(
  root: FileSystemDirectoryHandle,
  path: string,
  create: boolean,
): Promise<{ dir: FileSystemDirectoryHandle; name: string }> {
  const parts = path.split("/").filter(Boolean);
  if (parts.length === 0) throw new Error("empty path");
  for (const part of parts) assertSegment(part);
  const name = parts[parts.length - 1];
  const parentParts = parts.slice(0, -1);
  let dir = root;
  for (const part of parentParts) {
    dir = await dir.getDirectoryHandle(part, { create });
  }
  return { dir, name };
}
