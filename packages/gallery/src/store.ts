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
  /** Writes one blob and bumps its revision. */
  write(key: string, bytes: Uint8Array, rev: number): Promise<number>;
  /** Removes one blob. Missing keys are fine. */
  delete(key: string): Promise<void>;
}

/** Project bytes for one document. Not a Photoshop file until that encoder exists. */
export function projectKey(documentId: string): string {
  return `doc/${documentId}/psd`;
}

/** Operation record for one document. Unused until the history encoder lands. */
export function historyKey(documentId: string): string {
  return `doc/${documentId}/hcpcan`;
}

/** Thumbnail PNG for one document. */
export function thumbKey(documentId: string): string {
  return `doc/${documentId}/thumb`;
}

/** Autosave draft for one document. Not part of trash bookkeeping. */
export function draftKey(documentId: string): string {
  return `draft/${documentId}`;
}
