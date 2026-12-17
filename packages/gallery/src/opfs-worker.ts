// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * OPFS calls that the page thread is not allowed to make.
 * Some browsers throw SecurityError from `getFileHandle` on the page, and the
 * same call is allowed inside a worker. The page keeps its own directory handle.
 */

type Request = {
  id: number;
  op: "write" | "read";
  dir: FileSystemDirectoryHandle;
  path: string;
  data?: ArrayBuffer;
};

type Response = {
  id: number;
  ok: boolean;
  missing?: boolean;
  data?: ArrayBuffer;
  message?: string;
};

const ctx = self as unknown as DedicatedWorkerGlobalScope;

/** Rejects `.` and `..` so a path cannot climb out of the library directory. */
function segments(path: string): string[] {
  const parts = path.split("/").filter(Boolean);
  for (const part of parts) {
    if (part === "." || part === ".." || part.includes("\\") || part.includes("\0")) {
      throw new Error(`非法文件名：${part}`);
    }
  }
  return parts;
}

/** Walks to the parent directory of `path`, creating parents when `create` is set. */
async function parentDir(
  root: FileSystemDirectoryHandle,
  path: string,
  create: boolean,
): Promise<{ dir: FileSystemDirectoryHandle; name: string }> {
  const parts = segments(path);
  if (parts.length === 0) throw new Error("empty path");
  const name = parts[parts.length - 1];
  let dir = root;
  for (const part of parts.slice(0, -1)) {
    dir = await dir.getDirectoryHandle(part, { create });
  }
  return { dir, name };
}

/** Writes one file under `dir`, creating parent directories. */
async function writeFile(dir: FileSystemDirectoryHandle, path: string, data: ArrayBuffer): Promise<void> {
  const parent = await parentDir(dir, path, true);
  const handle = await parent.dir.getFileHandle(parent.name, { create: true });
  const writable = await handle.createWritable();
  await writable.write(data);
  await writable.close();
}

/** Reads one file. `missing` is set when the path is not there. */
async function readFile(
  dir: FileSystemDirectoryHandle,
  path: string,
): Promise<{ missing: boolean; data?: ArrayBuffer }> {
  try {
    const parent = await parentDir(dir, path, false);
    const handle = await parent.dir.getFileHandle(parent.name, { create: false });
    const file = await handle.getFile();
    return { missing: false, data: await file.arrayBuffer() };
  } catch (error) {
    if (error instanceof DOMException && (error.name === "NotFoundError" || error.name === "TypeMismatchError")) {
      return { missing: true };
    }
    throw error;
  }
}

ctx.onmessage = (event: MessageEvent<Request>) => {
  const message = event.data;
  void (async () => {
    try {
      if (message.op === "write") {
        await writeFile(message.dir, message.path, message.data ?? new ArrayBuffer(0));
        const response: Response = { id: message.id, ok: true };
        ctx.postMessage(response);
        return;
      }
      const read = await readFile(message.dir, message.path);
      const response: Response = { id: message.id, ok: true, missing: read.missing, data: read.data };
      ctx.postMessage(response, read.data ? [read.data] : []);
    } catch (error) {
      const response: Response = {
        id: message.id,
        ok: false,
        message: error instanceof Error ? error.message : String(error),
      };
      ctx.postMessage(response);
    }
  })();
};
