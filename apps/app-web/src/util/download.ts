/**
 * Browser download helpers for in-memory exports (`保存` stays separate: the
 * gallery owns documents, this is only for user-requested file exports).
 */

/** Triggers a download of `blob` under `fileName` and revokes the URL later. */
export function downloadBlob(blob: Blob, fileName: string): void {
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
