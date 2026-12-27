// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

import type { GalleryLibrary } from "@hcp/gallery";
import { pluginCall } from "../plugins/plugin-bridge";
import { notify } from "../ui/feedback";

/** True when the picked file is a project archive rather than a flat picture. */
export function isProjectFile(file: File): boolean {
  return /\.hcpcan$/i.test(file.name);
}

/** True when the picked file should be opened as a layered PSD. */
export function isPsdFile(file: File): boolean {
  return /\.psd$/i.test(file.name);
}

/** Probes a plugin format, then imports it as a new gallery document. */
export async function importPluginFile(
  file: File,
  pluginId: string,
  importerId: string,
  refresh: () => Promise<void>,
): Promise<void> {
  try {
    const bytes = Array.from(new Uint8Array(await file.arrayBuffer()));
    const header = JSON.stringify({
      name: file.name,
      extension: file.name.split(".").pop()?.toLowerCase() ?? "",
      bytes: bytes.slice(0, 64),
    });
    const probed = JSON.parse(
      await pluginCall({
        op: "probe",
        pluginId,
        importerId,
        header,
        sab: new SharedArrayBuffer(8),
      }),
    ) as { ok?: boolean; score?: number; error?: string };
    if (!probed.ok || (probed.score ?? 0) <= 0) {
      notify("这个文件不是该插件格式", "error");
      return;
    }
    const imported = JSON.parse(
      await pluginCall({
        op: "import",
        pluginId,
        importerId,
        data: JSON.stringify(bytes),
        sab: new SharedArrayBuffer(8),
      }),
    ) as { ok?: boolean; error?: string };
    if (!imported.ok) throw new Error(imported.error || "导入失败");
    await refresh();
  } catch (err) {
    notify(`导入失败：${err instanceof Error ? err.message : String(err)}`, "error");
  }
}

/** Imports a PSD, `.hcpcan`, plugin format, or raster image into `folderId`. */
export function importGalleryFile(options: {
  file: File;
  folderId: string;
  library: GalleryLibrary;
  pluginFormats: { kind: string; pluginId: string; id: string; extensions: string[] }[];
  refresh: () => Promise<void>;
  openDoc: (docId: string) => void;
}): void {
  const { file, folderId, library, pluginFormats, refresh, openDoc } = options;
  if (isPsdFile(file)) {
    library
      .importPsdAsDocument({ folderId, file })
      .then(async (doc) => {
        await refresh();
        openDoc(doc.id);
      })
      .catch((err) => notify(`打开失败：${err instanceof Error ? err.message : String(err)}`, "error"));
    return;
  }
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  const importer = pluginFormats.find(
    (format) => format.kind === "importer" && format.extensions.includes(extension),
  );
  if (importer && !isPsdFile(file) && !isProjectFile(file) && !file.type.startsWith("image/")) {
    void importPluginFile(file, importer.pluginId, importer.id, refresh);
    return;
  }
  if (isProjectFile(file)) {
    library
      .importHcpcanAsDocument({ folderId, file })
      .then(async (doc) => {
        await refresh();
        openDoc(doc.id);
      })
      .catch((err) => notify(`打开失败：${err instanceof Error ? err.message : String(err)}`, "error"));
    return;
  }
  library
    .importImageAsDocument({ folderId, file })
    .then(() => refresh())
    .catch((err) => notify(`导入失败：${err instanceof Error ? err.message : String(err)}`, "error"));
}
