// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/** Standard base64 for the JSON envelopes `hcp-wasm` and `hcp-ffi` share. */

/**
 * Encodes bytes as standard base64.
 * Uses 8 KiB chunks with `chunks.push` + `join("")` to avoid quadratic string
 * concatenation and JS argument-stack overflow on mobile WebViews.
 */
export function bytesToBase64(bytes: Uint8Array): string {
  const chunks: string[] = [];
  const size = 0x2000;
  for (let offset = 0; offset < bytes.length; offset += size) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + size)));
  }
  return btoa(chunks.join(""));
}

/** Decodes standard base64 into bytes. */
export function base64ToBytes(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** Wraps decoded bytes in a blob the OPFS helpers can write. */
export function blobFromBase64(text: string | null | undefined): Blob | null {
  if (!text) return null;
  const bytes = base64ToBytes(text);
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return new Blob([buffer]);
}
