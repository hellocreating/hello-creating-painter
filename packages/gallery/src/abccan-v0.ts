/**
 * Minimal .abccan v0 package I/O (manifest + composite.png + thumb.png).
 * Does not restore stroke/layer stacks — composite only.
 */

import {
  ensureDir,
  readBlobFile,
  readTextFile,
  writeBlobFile,
  writeTextFile,
} from "./opfs";
import type { AbccanManifestV0 } from "./types";

export type AbccanPackageV0 = {
  manifest: AbccanManifestV0;
  composite: Blob;
  thumb: Blob;
};

/** Writes a v0 package directory under the OPFS library root. */
export async function writeAbccanV0(
  root: FileSystemDirectoryHandle,
  packageDir: string,
  pack: AbccanPackageV0,
): Promise<void> {
  await ensureDir(root, packageDir);
  await writeTextFile(root, `${packageDir}/manifest.json`, JSON.stringify(pack.manifest, null, 2));
  await writeBlobFile(root, `${packageDir}/composite.png`, pack.composite);
  await writeBlobFile(root, `${packageDir}/thumb.png`, pack.thumb);
}

/** Reads a v0 package; returns null if incomplete. */
export async function readAbccanV0(
  root: FileSystemDirectoryHandle,
  packageDir: string,
): Promise<AbccanPackageV0 | null> {
  const raw = await readTextFile(root, `${packageDir}/manifest.json`);
  const composite = await readBlobFile(root, `${packageDir}/composite.png`);
  const thumb = await readBlobFile(root, `${packageDir}/thumb.png`);
  if (!raw || !composite || !thumb) return null;
  let manifest: AbccanManifestV0;
  try {
    manifest = JSON.parse(raw) as AbccanManifestV0;
  } catch {
    return null;
  }
  if (manifest.format !== "abccan" || manifest.version !== 0) return null;
  return { manifest, composite, thumb };
}

/** Builds a thumbnail PNG blob from a composite image blob. */
export async function makeThumbBlob(composite: Blob, maxEdge = 256): Promise<Blob> {
  const bitmap = await createImageBitmap(composite);
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    bitmap.close();
    throw new Error("2d context unavailable for thumb");
  }
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("thumb toBlob failed");
  return blob;
}
