// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Forwards gallery and package calls to `hcp-wasm`.
 * The wasm-bindgen exports call the same Rust functions as `hcp-ffi`.
 */

import init, {
  file_decode_abcbru,
  file_hcpcan,
  file_hcpcan_create_draft,
  file_hcpcan_last_sha256,
  file_hcpcan_put_audio_asset_bytes,
  file_hcpcan_put_document_bytes,
  file_hcpcan_read_audio_asset_bytes,
  file_hcpcan_read_document_bytes,
  file_hcpcan_read_manifest,
  file_hcpcan_read_ops_bytes,
  file_hcpcan_remove_audio_asset_bytes,
  file_psd,
  file_psd_last_error,
  file_psd_to_hcpd,
  file_decode_v0,
  file_decode_v1,
  file_encode_abcbru,
  file_encode_v0,
  file_encode_v1,
  gallery_apply,
  gallery_load,
  gallery_query,
} from "./wasm/hcp_wasm.js";
import wasmUrl from "./wasm/hcp_wasm_bg.wasm?url";

/** Result returned by native zero-byte direct draft autosave. */
export type NativeAutosaveDraftResult = {
  rev: number;
  draftBlobRev: number;
  viewBlobRev?: number | null;
  width: number;
  height: number;
  skipped?: boolean;
};

/** Result returned by native zero-byte direct manual project save. */
export type NativeSaveProjectResult = {
  rev: number;
  docSha256: string;
  width: number;
  height: number;
  projectBlobRev: number;
  viewBlobRev?: number | null;
  thumbBlobRev?: number | null;
};

/** Metadata returned by native open without transferring project/draft zip bytes. */
export type NativeOpenMetaResult = {
  projectMeta: { width: number; height: number; background: string; savedAt: string; head: number | null } | null;
  projectViewJson: string | null;
  draftMeta: { width: number; height: number; background: string; savedAt: string; head: number | null } | null;
  draftViewJson: string | null;
  maxOplogRev: number;
  oplogBlobRev?: number | null;
  hasAudio: boolean;
  hasLegacyAbccan: boolean;
};

/** Result returned after importing stored HCPD/zip state directly inside Rust. */
export type NativeImportStoredResult = {
  ok: boolean;
  width: number;
  height: number;
  docEpoch: number;
};

/** Dependency-inversion port injected by native shells to replace WASM gallery/draft calls. */
export type GalleryNativeBackendPort = {
  loadGallery: (raw: string, now: string) => Promise<string>;
  applyGallery: (indexJson: string, commandJson: string, allowCross: boolean) => Promise<string>;
  exportNativeDraft: () => Promise<Uint8Array>;
  exportNativeState: () => Promise<Uint8Array>;
  createHcpcanDraft: (
    docId: string,
    width: number,
    height: number,
    background: string,
    hcpdBytes: Uint8Array,
    savedAt: string,
    head: number,
  ) => Promise<Uint8Array>;
  putHcpcanDocumentBytes: (args: {
    existingZip?: Uint8Array | null;
    docId: string;
    width: number;
    height: number;
    background: string;
    savedAt: string;
    head?: number | null;
    opsBytes?: Uint8Array | null;
    hcpdBytes: Uint8Array;
  }) => Promise<{ zip: Uint8Array; docSha256: string }>;
  readHcpcanManifest: (zip: Uint8Array) => Promise<string>;
  readHcpcanDocumentBytes: (zip: Uint8Array) => Promise<Uint8Array>;
  readHcpcanOpsBytes: (zip: Uint8Array) => Promise<Uint8Array>;
  putHcpcanAudioAssetBytes: (
    existingZip: Uint8Array,
    assetPath: string,
    bytes: Uint8Array,
  ) => Promise<Uint8Array>;
  removeHcpcanAudioAssetBytes: (existingZip: Uint8Array) => Promise<Uint8Array>;
  readHcpcanAudioAssetBytes: (zip: Uint8Array, assetPath?: string) => Promise<Uint8Array>;
  hcpcan?: (requestJson: string) => Promise<string>;
  decodePackageV0?: (requestJson: string) => Promise<string>;
  decodePackageV1?: (requestJson: string) => Promise<string>;
  autosaveNativeDraft?: (args: {
    docId: string;
    background: string;
    savedAt: string;
    draftBlobRev?: number | null;
    viewJson?: string | null;
    viewBlobRev?: number | null;
    expectedDocEpoch?: number | null;
  }) => Promise<NativeAutosaveDraftResult>;
  saveNativeProject?: (args: {
    docId: string;
    background: string;
    savedAt: string;
    projectBlobRev?: number | null;
    viewJson?: string | null;
    viewBlobRev?: number | null;
    thumbBlobRev?: number | null;
    audioMode?: "none" | "set" | "clear";
    audioAssetPath?: string | null;
    audioBytes?: Uint8Array | null;
  }) => Promise<NativeSaveProjectResult>;
  loadNativeOpenMeta?: (docId: string) => Promise<NativeOpenMetaResult>;
  importNativeStoredState?: (key: string) => Promise<NativeImportStoredResult>;
  readNativeStoredAudio?: (key: string, assetPath?: string) => Promise<Uint8Array>;
  psdToHcpd?: (bytes: Uint8Array) => Promise<Uint8Array>;
  encodeAbcbru?: (requestJson: string) => Promise<string>;
  decodeAbcbru?: (text: string) => Promise<string>;
};

let nativeBackend: GalleryNativeBackendPort | null = null;

/** Registers the single-point native backend port (called once by the host shell). */
export function registerGalleryNativeBackend(port: GalleryNativeBackendPort | null): void {
  nativeBackend = port;
}

/** Returns the injected native backend port when running on a native shell. */
export function getGalleryNativeBackend(): GalleryNativeBackendPort | null {
  return nativeBackend;
}

/** True when a native backend port has been injected to replace WASM. */
export function isNativeGalleryShell(): boolean {
  return nativeBackend !== null;
}

let starting: Promise<void> | null = null;
let ready = false;

/**
 * Loads the wasm module once on Web. When a native backend port is registered,
 * skips WASM completely so native WebViews never invoke `WebAssembly.instantiateStreaming`.
 */
export function initGalleryCore(): Promise<void> {
  if (ready) return Promise.resolve();
  if (nativeBackend !== null) {
    ready = true;
    return Promise.resolve();
  }
  starting ??= init(wasmUrl).then(
    () => {
      ready = true;
    },
    (error: unknown) => {
      starting = null;
      throw error;
    },
  );
  return starting;
}

/** Throws when a gallery call runs before `initGalleryCore`. */
function assertReady(): void {
  if (!ready) throw new Error("图库核心还没初始化");
}

/** Applies one index command and returns the JSON transition. */
export function applyGallery(indexJson: string, commandJson: string, allowCross: boolean): string {
  assertReady();
  return gallery_apply(indexJson, commandJson, allowCross);
}

/** Async gallery transition: routes to the injected native backend port when present, else WASM. */
export async function applyGalleryAsync(indexJson: string, commandJson: string, allowCross: boolean): Promise<string> {
  assertReady();
  if (nativeBackend) {
    return nativeBackend.applyGallery(indexJson, commandJson, allowCross);
  }
  return gallery_apply(indexJson, commandJson, allowCross);
}

/** Pure-TS synchronous read-only query evaluator for native shells (zero WASM), matching `hcp-gallery`. */
function queryGalleryNativeSync(indexJson: string, queryJson: string, allowCross: boolean): string {
  let parsedIndex: unknown;
  try {
    parsedIndex = JSON.parse(indexJson || "{}");
  } catch {
    return JSON.stringify({ ok: false, error: "bad_index" });
  }
  if (!parsedIndex || typeof parsedIndex !== "object" || Array.isArray(parsedIndex)) {
    return JSON.stringify({ ok: false, error: "bad_index" });
  }
  let parsedQuery: unknown;
  try {
    parsedQuery = JSON.parse(queryJson || "{}");
  } catch {
    return JSON.stringify({ ok: false, error: "bad_command" });
  }
  if (!parsedQuery || typeof parsedQuery !== "object" || Array.isArray(parsedQuery)) {
    return JSON.stringify({ ok: false, error: "bad_command" });
  }

  type FolderRec = { id: string; name: string; createdAt?: string; coverDocId?: string | null };
  type DocRec = {
    id: string;
    folderId: string;
    title?: string;
    updatedAt?: string;
    width?: number;
    height?: number;
  };
  const idx = parsedIndex as {
    folders?: FolderRec[];
    documents?: DocRec[];
    trash?: DocRec[];
    recent?: string[];
  };
  const folders = Array.isArray(idx.folders) ? idx.folders : [];
  const documents = Array.isArray(idx.documents) ? idx.documents : [];
  const trash = Array.isArray(idx.trash) ? idx.trash : [];
  const recent = Array.isArray(idx.recent) ? idx.recent : [];
  const cmd = parsedQuery as { op?: unknown; name?: unknown; folderId?: unknown; docId?: unknown };
  const op = typeof cmd.op === "string" ? cmd.op : "";
  if (!op) {
    return JSON.stringify({ ok: false, error: "bad_command" });
  }

  const byUpdatedDesc = (a: DocRec, b: DocRec): number => {
    const ua = a.updatedAt ?? "";
    const ub = b.updatedAt ?? "";
    if (ub < ua) return -1;
    if (ub > ua) return 1;
    return 0;
  };

  switch (op) {
    case "folderNameTaken": {
      const rawName = typeof cmd.name === "string" ? cmd.name : "";
      const trimmed = rawName.trim();
      const resolved = trimmed.length === 0 ? "未命名文件夹" : trimmed;
      const taken = folders.some((f) => f.name === resolved);
      return JSON.stringify({ ok: true, taken, name: resolved });
    }
    case "listFolders":
      return JSON.stringify({ ok: true, folders });
    case "listDocuments": {
      const folderId = typeof cmd.folderId === "string" ? cmd.folderId : "";
      const list = documents.filter((d) => d.folderId === folderId).sort(byUpdatedDesc);
      return JSON.stringify({ ok: true, documents: list });
    }
    case "listTrash": {
      const list = [...trash].sort(byUpdatedDesc);
      return JSON.stringify({ ok: true, documents: list });
    }
    case "listRecent": {
      const byId = new Map(documents.map((d) => [d.id, d]));
      const list: DocRec[] = [];
      for (const id of recent) {
        const doc = byId.get(id);
        if (doc) list.push(doc);
      }
      return JSON.stringify({ ok: true, documents: list });
    }
    case "getDocument": {
      const docId = typeof cmd.docId === "string" ? cmd.docId : "";
      const doc = documents.find((d) => d.id === docId) ?? trash.find((d) => d.id === docId) ?? null;
      return JSON.stringify({ ok: true, document: doc });
    }
    case "folderCover": {
      const folderId = typeof cmd.folderId === "string" ? cmd.folderId : "";
      const folder = folders.find((f) => f.id === folderId);
      const coverId = folder?.coverDocId;
      let doc: DocRec | null = null;
      if (coverId) {
        const found = documents.find((d) => d.id === coverId) ?? null;
        if (found && (allowCross || found.folderId === folderId)) {
          doc = found;
        }
      }
      return JSON.stringify({ ok: true, document: doc });
    }
    case "listCoverCandidates": {
      const folderId = typeof cmd.folderId === "string" ? cmd.folderId : "";
      const list = allowCross
        ? [...documents].sort(byUpdatedDesc)
        : documents.filter((d) => d.folderId === folderId).sort(byUpdatedDesc);
      return JSON.stringify({ ok: true, documents: list });
    }
    default:
      return JSON.stringify({ ok: false, error: "bad_command" });
  }
}

/** Runs one index query and returns the JSON answer. */
export function queryGallery(indexJson: string, queryJson: string, allowCross: boolean): string {
  assertReady();
  if (isNativeGalleryShell()) {
    return queryGalleryNativeSync(indexJson, queryJson, allowCross);
  }
  return gallery_query(indexJson, queryJson, allowCross);
}

/** Parses stored `library.json` text into a canonical index. */
export function loadGallery(raw: string, now: string): string {
  assertReady();
  return gallery_load(raw, now);
}

/** Async gallery load: routes to the injected native backend port when present, else WASM. */
export async function loadGalleryAsync(raw: string, now: string): Promise<string> {
  assertReady();
  if (nativeBackend) {
    return nativeBackend.loadGallery(raw, now);
  }
  return gallery_load(raw, now);
}

/** Encodes a v0 package envelope. */
export function encodePackageV0(requestJson: string): string {
  assertReady();
  return file_encode_v0(requestJson);
}

/** Decodes a v0 file table envelope. */
export function decodePackageV0(requestJson: string): string {
  assertReady();
  return file_decode_v0(requestJson);
}

/** Encodes a v1 package envelope. */
export function encodePackageV1(requestJson: string): string {
  assertReady();
  return file_encode_v1(requestJson);
}

/** Decodes a v1 file table envelope. */
export function decodePackageV1(requestJson: string): string {
  assertReady();
  return file_decode_v1(requestJson);
}

/** Async v0 file table decode: routes to the injected native backend port when present, else WASM. */
export async function decodePackageV0Async(requestJson: string): Promise<string> {
  assertReady();
  if (nativeBackend?.decodePackageV0) {
    return nativeBackend.decodePackageV0(requestJson);
  }
  return file_decode_v0(requestJson);
}

/** Async v1 file table decode: routes to the injected native backend port when present, else WASM. */
export async function decodePackageV1Async(requestJson: string): Promise<string> {
  assertReady();
  if (nativeBackend?.decodePackageV1) {
    return nativeBackend.decodePackageV1(requestJson);
  }
  return file_decode_v1(requestJson);
}

/** Encodes an `.abcbru` package envelope. */
export function encodeAbcbru(requestJson: string): string {
  assertReady();
  return file_encode_abcbru(requestJson);
}

/** Decodes `.abcbru` file text. */
export function decodeAbcbru(text: string): string {
  assertReady();
  return file_decode_abcbru(text);
}

/** Async `.abcbru` package encode: routes to the injected native backend port when present, else WASM. */
export async function encodeAbcbruAsync(requestJson: string): Promise<string> {
  assertReady();
  if (nativeBackend?.encodeAbcbru) {
    return nativeBackend.encodeAbcbru(requestJson);
  }
  return file_encode_abcbru(requestJson);
}

/** Async `.abcbru` package decode: routes to the injected native backend port when present, else WASM. */
export async function decodeAbcbruAsync(text: string): Promise<string> {
  assertReady();
  if (nativeBackend?.decodeAbcbru) {
    return nativeBackend.decodeAbcbru(text);
  }
  return file_decode_abcbru(text);
}

/** Creates, appends, steps, or reads an `.hcpcan` archive. */
export function hcpcan(requestJson: string): string {
  assertReady();
  return file_hcpcan(requestJson);
}

/** Async `.hcpcan` archive command: routes to the injected native backend port when present, else WASM. */
export async function hcpcanAsync(requestJson: string): Promise<string> {
  assertReady();
  if (nativeBackend?.hcpcan) {
    return nativeBackend.hcpcan(requestJson);
  }
  return file_hcpcan(requestJson);
}

/** Creates a draft `.hcpcan` zip directly from raw `HCPD` bytes without base64/JSON. */
export function createHcpcanDraft(
  docId: string,
  width: number,
  height: number,
  background: string,
  hcpdBytes: Uint8Array,
  savedAt = "",
  head = 0,
): Uint8Array {
  assertReady();
  const headRev = head > 0 ? BigInt(Math.trunc(head)) : 0n;
  return file_hcpcan_create_draft(docId, width, height, background, savedAt, headRev, hcpdBytes);
}

/** Binary project save: updates `manifest.json` + replaces `document.hcpd` without base64. */
export function putHcpcanDocumentBytes(options: {
  existingZip?: Uint8Array | null;
  docId: string;
  width: number;
  height: number;
  background: string;
  savedAt: string;
  head?: number | null;
  opsBytes?: Uint8Array | null;
  hcpdBytes: Uint8Array;
}): { zip: Uint8Array; docSha256: string } {
  assertReady();
  const existing = options.existingZip ?? new Uint8Array();
  const head = options.head != null && options.head >= 0 ? BigInt(Math.trunc(options.head)) : -1n;
  const ops = options.opsBytes && options.opsBytes.length > 0 ? options.opsBytes : new Uint8Array();
  const zip = file_hcpcan_put_document_bytes(
    existing,
    options.docId,
    options.width,
    options.height,
    options.background,
    options.savedAt,
    head,
    ops,
    options.hcpdBytes,
  );
  if (!zip.length) throw new Error("写入工程包失败");
  return { zip, docSha256: file_hcpcan_last_sha256() };
}

/** Extracts ONLY `document.hcpd` from a `.hcpcan` zip without inflating `ops.jsonl`. */
export function readHcpcanDocumentBytes(zip: Uint8Array): Uint8Array {
  assertReady();
  return file_hcpcan_read_document_bytes(zip);
}

/** Extracts ONLY `manifest.json` from a `.hcpcan` zip without inflating `document.hcpd`. */
export function readHcpcanManifest(zip: Uint8Array): string {
  assertReady();
  return file_hcpcan_read_manifest(zip);
}

/** Extracts ONLY `ops.jsonl` from a `.hcpcan` zip. Missing logs return empty bytes. */
export function readHcpcanOpsBytes(zip: Uint8Array): Uint8Array {
  assertReady();
  return file_hcpcan_read_ops_bytes(zip);
}

/** Replaces any `audio/*` member in a `.hcpcan` zip with the given reference audio asset. */
export function putHcpcanAudioAssetBytes(existingZip: Uint8Array, assetPath: string, bytes: Uint8Array): Uint8Array {
  assertReady();
  return file_hcpcan_put_audio_asset_bytes(existingZip, assetPath, bytes);
}

/** Removes all `audio/*` members from a `.hcpcan` zip while keeping other members intact. */
export function removeHcpcanAudioAssetBytes(existingZip: Uint8Array): Uint8Array {
  assertReady();
  return file_hcpcan_remove_audio_asset_bytes(existingZip);
}

/** Reads an `audio/*` member from a `.hcpcan` zip (empty `assetPath` reads the first entry). */
export function readHcpcanAudioAssetBytes(zip: Uint8Array, assetPath = ""): Uint8Array {
  assertReady();
  return file_hcpcan_read_audio_asset_bytes(zip, assetPath);
}

/** Async draft creation: routes to the injected native backend port when present, else WASM. */
export async function createHcpcanDraftAsync(
  docId: string,
  width: number,
  height: number,
  background: string,
  hcpdBytes: Uint8Array,
  savedAt = "",
  head = 0,
): Promise<Uint8Array> {
  assertReady();
  if (nativeBackend) {
    return nativeBackend.createHcpcanDraft(docId, width, height, background, hcpdBytes, savedAt, head);
  }
  return createHcpcanDraft(docId, width, height, background, hcpdBytes, savedAt, head);
}

/** Async binary project save: routes to the injected native backend port when present, else WASM. */
export async function putHcpcanDocumentBytesAsync(options: {
  existingZip?: Uint8Array | null;
  docId: string;
  width: number;
  height: number;
  background: string;
  savedAt: string;
  head?: number | null;
  opsBytes?: Uint8Array | null;
  hcpdBytes: Uint8Array;
}): Promise<{ zip: Uint8Array; docSha256: string }> {
  assertReady();
  if (nativeBackend) {
    const res = await nativeBackend.putHcpcanDocumentBytes({
      existingZip: options.existingZip ?? new Uint8Array(),
      docId: options.docId,
      width: options.width,
      height: options.height,
      background: options.background,
      savedAt: options.savedAt,
      head: options.head != null && options.head >= 0 ? Math.trunc(options.head) : null,
      opsBytes: options.opsBytes && options.opsBytes.length > 0 ? options.opsBytes : new Uint8Array(),
      hcpdBytes: options.hcpdBytes,
    });
    if (!res.zip.length) throw new Error("写入工程包失败");
    return res;
  }
  return putHcpcanDocumentBytes(options);
}

/** Async `document.hcpd` extraction: routes to the injected native backend port when present, else WASM. */
export async function readHcpcanDocumentBytesAsync(zip: Uint8Array): Promise<Uint8Array> {
  assertReady();
  if (nativeBackend) {
    return nativeBackend.readHcpcanDocumentBytes(zip);
  }
  return readHcpcanDocumentBytes(zip);
}

/** Async `manifest.json` extraction: routes to the injected native backend port when present, else WASM. */
export async function readHcpcanManifestAsync(zip: Uint8Array): Promise<string> {
  assertReady();
  if (nativeBackend) {
    return nativeBackend.readHcpcanManifest(zip);
  }
  return readHcpcanManifest(zip);
}

/** Async `ops.jsonl` extraction: routes to the injected native backend port when present, else WASM. */
export async function readHcpcanOpsBytesAsync(zip: Uint8Array): Promise<Uint8Array> {
  assertReady();
  if (nativeBackend) {
    return nativeBackend.readHcpcanOpsBytes(zip);
  }
  return readHcpcanOpsBytes(zip);
}

/** Async `audio/*` write/replace: routes to the injected native backend port when present, else WASM. */
export async function putHcpcanAudioAssetBytesAsync(
  existingZip: Uint8Array,
  assetPath: string,
  bytes: Uint8Array,
): Promise<Uint8Array> {
  assertReady();
  if (nativeBackend) {
    return nativeBackend.putHcpcanAudioAssetBytes(existingZip, assetPath, bytes);
  }
  return putHcpcanAudioAssetBytes(existingZip, assetPath, bytes);
}

/** Async `audio/*` removal: routes to the injected native backend port when present, else WASM. */
export async function removeHcpcanAudioAssetBytesAsync(existingZip: Uint8Array): Promise<Uint8Array> {
  assertReady();
  if (nativeBackend) {
    return nativeBackend.removeHcpcanAudioAssetBytes(existingZip);
  }
  return removeHcpcanAudioAssetBytes(existingZip);
}

/** Async `audio/*` read: routes to the injected native backend port when present, else WASM. */
export async function readHcpcanAudioAssetBytesAsync(zip: Uint8Array, assetPath = ""): Promise<Uint8Array> {
  assertReady();
  if (nativeBackend) {
    return nativeBackend.readHcpcanAudioAssetBytes(zip, assetPath);
  }
  return readHcpcanAudioAssetBytes(zip, assetPath);
}

/** Encodes or decodes a PSD subset for import/export (not default save). */
export function filePsd(requestJson: string): string {
  assertReady();
  return file_psd(requestJson);
}

/** Decodes a PSD into HCPD bytes. Layers stay separate. Throws on a file we cannot read. */
export function psdToHcpd(bytes: Uint8Array): Uint8Array {
  assertReady();
  const out = file_psd_to_hcpd(bytes);
  if (!out.length) throw new Error(file_psd_last_error() || "打不开这个 PSD");
  return out;
}

/** Async PSD decode into HCPD bytes: routes to the injected native backend port when present, else WASM. */
export async function psdToHcpdAsync(bytes: Uint8Array): Promise<Uint8Array> {
  assertReady();
  if (nativeBackend?.psdToHcpd) {
    const out = await nativeBackend.psdToHcpd(bytes);
    if (!out.length) throw new Error("打不开这个 PSD");
    return out;
  }
  return psdToHcpd(bytes);
}
