// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Byte store the web gallery uses. Native shells keep the same keys as
 * relative paths. This file does not open IndexedDB.
 */

/** One stored blob plus the revision written with it. */
export type StoredBytes = {
  bytes: Uint8Array;
  rev: number;
};

/** The library index JSON plus the revision of that write. */
export type StoredIndex = {
  json: string;
  rev: number;
};

/** One write or delete inside an atomic blob batch. */
export type BatchBlobOp =
  | { op: "write"; key: string; bytes: Uint8Array; rev: number }
  | { op: "delete"; key: string };

/**
 * Reads and writes library bytes by key.
 * `rev` is the revision the caller last observed. A successful write stores
 * `rev + 1` and returns it. Conflict handling is left for a later sync pass.
 */
export interface GalleryByteStore {
  /** Reads the index record. `null` when the library has never been saved. */
  readIndex(): Promise<StoredIndex | null>;
  /** Replaces the index JSON and bumps its revision. */
  writeIndex(json: string, rev: number): Promise<number>;
  /** Reads one blob. `null` when the key is absent. */
  read(key: string): Promise<StoredBytes | null>;
  /** Optional single-transaction multi-key read. */
  readMany?(keys: string[]): Promise<Record<string, StoredBytes | null>>;
  /** Writes one blob and bumps its revision. */
  write(key: string, bytes: Uint8Array, rev: number): Promise<number>;
  /** Optional single-transaction atomic batch write/delete; returns next rev per written key. */
  writeBatch?(ops: BatchBlobOp[]): Promise<Record<string, number>>;
  /** Removes one blob. Missing keys are fine. */
  delete(key: string): Promise<void>;
}

/**
 * Default project file: `.hcpcan` zip (manifest + ops + document.hcpd).
 * Same path as the operation log — one archive per document.
 */
export function projectKey(documentId: string): string {
  return `doc/${documentId}/hcpcan`;
}

/** Alias of {@link projectKey}; kept for call sites that say “history”. */
export function historyKey(documentId: string): string {
  return projectKey(documentId);
}

/** Append-only operation log. Strokes land here instead of rewriting the project zip. */
export function oplogKey(documentId: string): string {
  return `doc/${documentId}/oplog`;
}

/** Integer head of {@link oplogKey}, ASCII decimal. Missing means the last line. */
export function oplogHeadKey(documentId: string): string {
  return `doc/${documentId}/oplog-head`;
}

/**
 * Legacy abccan bytes from before hcpcan became the default save format.
 * // RELEASE: remove abccan auto-purge before public launch
 */
export function legacyAbccanKey(documentId: string): string {
  return `doc/${documentId}/psd`;
}

/** Thumbnail PNG for one document. */
export function thumbKey(documentId: string): string {
  return `doc/${documentId}/thumb`;
}

/** Autosave draft for one document. Not part of trash bookkeeping. */
export function draftKey(documentId: string): string {
  return `draft/${documentId}`;
}

/** Pan, zoom, and rotation stored beside a project archive. */
export function projectViewKey(documentId: string): string {
  return `doc/${documentId}/view`;
}

/** Pan, zoom, and rotation stored beside an autosave draft. */
export function draftViewKey(documentId: string): string {
  return `draft/${documentId}/view`;
}

/** Immutable cold undo chunk (`HCPU` v1) spilled out of RAM. */
export function undoChunkKey(documentId: string, chunkId: number): string {
  return `doc/${documentId}/undo/${chunkId}`;
}

/** JSON metadata index of spilled cold undo chunks for one document. */
export function undoMetaKey(documentId: string): string {
  return `doc/${documentId}/undo-meta`;
}
