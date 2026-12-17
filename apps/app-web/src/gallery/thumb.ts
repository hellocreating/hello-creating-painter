// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Gallery thumbnail. The shared codec never touches a canvas, so the web shell
 * draws the preview and hands the PNG bytes to the library.
 */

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
