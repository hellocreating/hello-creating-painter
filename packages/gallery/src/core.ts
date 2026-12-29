// SPDX-FileCopyrightText: 2026 baitang_bt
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

let starting: Promise<void> | null = null;
let ready = false;

/**
 * Loads the wasm module once. Later calls wait for the same startup.
 * A failed instantiate is forgotten so the next call can try the file again.
 */
export function initGalleryCore(): Promise<void> {
  if (ready) return Promise.resolve();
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

/** Runs one index query and returns the JSON answer. */
export function queryGallery(indexJson: string, queryJson: string, allowCross: boolean): string {
  assertReady();
  return gallery_query(indexJson, queryJson, allowCross);
}

/** Parses stored `library.json` text into a canonical index. */
export function loadGallery(raw: string, now: string): string {
  assertReady();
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

/** Creates, appends, steps, or reads an `.hcpcan` archive. */
export function hcpcan(requestJson: string): string {
  assertReady();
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
