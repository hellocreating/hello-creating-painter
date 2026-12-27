// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Browser download helpers for in-memory exports (`保存` stays separate: the
 * gallery owns documents, this is only for user-requested file exports).
 */

import { platformHost } from "../platform-host";

type SaveHandle = {
  createWritable: () => Promise<{ write: (data: Blob) => Promise<void>; close: () => Promise<void> }>;
};

/** True when the user dismissed the save or share sheet. */
function isCancel(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError";
}

/** File-picker label for one export. Omitted calls keep the brush-pack filter. */
export type SaveFileKind = {
  description: string;
  mime: string;
  extension: string;
};

/**
 * Asks where to put `blob`. Desktop Chromium opens a save dialog; Safari and
 * iOS open the share sheet (Files). Other browsers fall back to a download.
 * Returns false when the user cancels.
 */
export async function saveBlobAs(blob: Blob, fileName: string, kind?: SaveFileKind): Promise<boolean> {
  const description = kind?.description ?? "HCP 笔刷包";
  const mime = kind?.mime ?? "application/octet-stream";
  const extension = kind?.extension ?? ".abcbru";
  if (platformHost.hasNativeFileDialog()) {
    return platformHost.saveFile(blob, fileName, mime);
  }
  const picker = (window as unknown as { showSaveFilePicker?: (options: unknown) => Promise<SaveHandle> })
    .showSaveFilePicker;
  if (typeof picker === "function") {
    try {
      const handle = await picker({
        suggestedName: fileName,
        types: [{ description, accept: { [mime]: [extension] } }],
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return true;
    } catch (err) {
      if (isCancel(err)) return false;
      throw err;
    }
  }

  const file = new File([blob], fileName, { type: mime });
  const canShare = navigator.canShare?.({ files: [file] }) === true;
  if (canShare && navigator.share) {
    try {
      await navigator.share({ files: [file], title: fileName });
      return true;
    } catch (err) {
      if (isCancel(err)) return false;
      throw err;
    }
  }

  downloadBlob(blob, fileName);
  return true;
}

/** Triggers a download of `blob` under `fileName` and revokes the URL later. */
export function downloadBlob(blob: Blob, fileName: string): void {
  if (platformHost.hasNativeFileDialog()) {
    void platformHost.saveFile(blob, fileName, blob.type || "application/octet-stream");
    return;
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = "noopener";
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Revoking immediately can cancel the download in Safari; one second is safe.
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
