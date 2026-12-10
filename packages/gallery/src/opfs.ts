/**
 * Small OPFS helpers for reading/writing files and directories under the library root.
 */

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
  const { dir, name } = await splitParent(root, path, true);
  const handle = await dir.getFileHandle(name, { create: true });
  const writable = await handle.createWritable();
  await writable.write(text);
  await writable.close();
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
  } catch {
    return null;
  }
}

/** Writes binary bytes to a file under root. */
export async function writeBlobFile(
  root: FileSystemDirectoryHandle,
  path: string,
  blob: Blob,
): Promise<void> {
  const { dir, name } = await splitParent(root, path, true);
  const handle = await dir.getFileHandle(name, { create: true });
  const writable = await handle.createWritable();
  await writable.write(blob);
  await writable.close();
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
  } catch {
    return null;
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
  const name = parts[parts.length - 1];
  const parentParts = parts.slice(0, -1);
  let dir = root;
  for (const part of parentParts) {
    dir = await dir.getDirectoryHandle(part, { create });
  }
  return { dir, name };
}
