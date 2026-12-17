// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Gallery adapter. Index rules live in Rust. Bytes go through `GalleryByteStore`
 * under `doc/{id}/…` and `draft/{id}`. This class does not open OPFS itself.
 */

import { base64ToBytes, blobFromBase64, bytesToBase64 } from "./bytes";
import {
  applyGallery,
  createHcpcanDraft,
  decodePackageV0,
  decodePackageV1,
  encodePackageV0,
  encodePackageV1,
  hcpcan,
  initGalleryCore,
  psdToHcpd,
  loadGallery,
  queryGallery,
} from "./core";
import { ALLOW_CROSS_FOLDER_COVER } from "./features";
import type { AbccanDocumentV1, AbccanManifestV1, AbccanPackageV0, AbccanPackageV1 } from "./format";
import { openHcpStore } from "./idb-store";
import { migrateOpfsOnce } from "./migrate-opfs";
import {
  draftKey,
  draftViewKey,
  historyKey,
  legacyAbccanKey,
  oplogHeadKey,
  oplogKey,
  projectKey,
  projectViewKey,
  thumbKey,
  type GalleryByteStore,
} from "./store";
import {
  TRASH_FOLDER_ID,
  type AbccanManifestV0,
  type GalleryDocument,
  type GalleryFolder,
  type LibraryIndex,
} from "./types";

/** One parsed line from `doc/{id}/hcpcan` `ops.jsonl`. */
export type HcpcanHistoryLine = {
  rev: number;
  parent: number;
  kind: "stroke" | "layer" | "checkpoint";
  timelapse: boolean;
  payload: object;
};

type ByteEffect = { op: "deleteBytes"; documentId: string };

type Transition = {
  index: LibraryIndex;
  effects: ByteEffect[];
  error?: string;
  folder?: GalleryFolder;
  document?: GalleryDocument;
};

type ThumbMaker = (composite: Blob) => Promise<Blob>;

/** Generates a short unique id with a prefix. The clock stays on this side. */
function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** Stable id for a new document. Existing ids are left unchanged. */
function newDocumentId(): string {
  return crypto.randomUUID();
}

/** Parses every line of the append-only oplog. Redo branches stay in the file. */
function parseOplog(bytes: Uint8Array): HcpcanHistoryLine[] {
  const text = new TextDecoder().decode(bytes);
  const lines: HcpcanHistoryLine[] = [];
  for (const raw of text.split("\n")) {
    const rowText = raw.trim();
    if (!rowText) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(rowText);
    } catch {
      continue;
    }
    if (!parsed || typeof parsed !== "object") continue;
    const row = parsed as Record<string, unknown>;
    const kind = row.kind;
    if (kind !== "stroke" && kind !== "layer" && kind !== "checkpoint") continue;
    const rev = typeof row.rev === "number" ? row.rev : Number(row.rev);
    if (!Number.isFinite(rev)) continue;
    lines.push({
      rev,
      parent: typeof row.parent === "number" ? row.parent : Number(row.parent) || 0,
      kind,
      timelapse: row.timelapse === true,
      payload: row.payload && typeof row.payload === "object" ? (row.payload as object) : {},
    });
  }
  return lines;
}

/** Parent rev of `head`, or 0 when the head is the start of the log. */
function parentOf(lines: HcpcanHistoryLine[], head: number): number {
  if (head === 0) return 0;
  return lines.find((line) => line.rev === head)?.parent ?? 0;
}

/** Newest line that continues from `head`. That is the redo target. */
function latestChild(lines: HcpcanHistoryLine[], head: number): number {
  let best = head;
  for (const line of lines) {
    if (line.parent === head && line.rev > best) best = line.rev;
  }
  return best;
}

/**
 * Lines on the path from the root to `head`. Undone branches stay stored
 * but drop out of replay until redo moves the head back onto them.
 */
function chainFromHead(lines: HcpcanHistoryLine[], head: number | null): HcpcanHistoryLine[] {
  const resolved = head ?? lines.at(-1)?.rev ?? 0;
  if (resolved === 0) return [];
  const byRev = new Map(lines.map((line) => [line.rev, line]));
  const stack: HcpcanHistoryLine[] = [];
  const seen = new Set<number>();
  let cursor = resolved;
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    const line = byRev.get(cursor);
    if (!line) break;
    stack.push(line);
    cursor = line.parent;
  }
  stack.reverse();
  return stack;
}

/** IndexedDB-backed gallery. Mutations go through `hcp-wasm`. */
export class GalleryLibrary {
  private store: GalleryByteStore;
  private index: LibraryIndex;
  private indexRev: number;
  /** Serializes history writes so an undo cannot replace a line still being appended. */
  private historyChain: Promise<void> = Promise.resolve();
  /** Cached oplog tail state per document so appending lines avoids O(N²) JSON re-parses. */
  private oplogCache = new Map<string, { lastRev: number; headRev: number }>();
  private makeThumb: ThumbMaker | null;

  private constructor(
    store: GalleryByteStore,
    index: LibraryIndex,
    indexRev: number,
    makeThumb: ThumbMaker | null,
  ) {
    this.store = store;
    this.index = index;
    this.indexRev = indexRev;
    this.historyChain = Promise.resolve();
    this.makeThumb = makeThumb;
  }

  /**
   * Opens the IndexedDB library. An empty store copies an old OPFS library once.
   * `makeThumb` is the shell's canvas thumbnail; the package codec never draws one.
   */
  static async open(options: { makeThumb?: ThumbMaker } = {}): Promise<GalleryLibrary> {
    await initGalleryCore();
    const store = await openHcpStore();
    const now = new Date().toISOString();
    let saved = await store.readIndex();
    if (!saved) {
      // Old OPFS libraries are optional. A browser that blocks OPFS still boots.
      const migrated = await migrateOpfsOnce(store).catch(() => null);
      if (migrated) {
        const json = loadGallery(migrated, now);
        const rev = await store.writeIndex(json, 0);
        saved = { json, rev };
      }
    }
    const index = JSON.parse(loadGallery(saved?.json ?? "", now)) as LibraryIndex;
    const lib = new GalleryLibrary(store, index, saved?.rev ?? 0, options.makeThumb ?? null);
    if (!saved) await lib.persist();
    return lib;
  }

  /** True when Rust would reject this folder name. The dialog shows the message. */
  folderNameTaken(name: string): boolean {
    const answer = this.query({ op: "folderNameTaken", name }) as { taken?: boolean };
    return Boolean(answer.taken);
  }

  /** Snapshot of folders (excludes virtual trash). */
  listFolders(): GalleryFolder[] {
    const answer = this.query({ op: "listFolders" }) as { folders: GalleryFolder[] };
    return answer.folders;
  }

  /** Creates a user folder and returns it. Duplicate names throw. */
  async createFolder(name: string): Promise<GalleryFolder> {
    const result = await this.transition({
      op: "createFolder",
      id: newId("f"),
      name,
      now: new Date().toISOString(),
    });
    if (!result.folder) throw new Error("新建文件夹失败");
    return result.folder;
  }

  /** Renames a non-default folder. */
  async renameFolder(folderId: string, name: string): Promise<void> {
    await this.transition({ op: "renameFolder", folderId, name });
  }

  /**
   * Sets or clears the folder's cover thumbnail.
   * Eligibility is decided by Rust from `ALLOW_CROSS_FOLDER_COVER`.
   */
  async setFolderCover(folderId: string, docId: string | null): Promise<void> {
    await this.transition({ op: "setCover", folderId, docId });
  }

  /** Document currently used as a folder cover, or null when unset or not allowed. */
  folderCover(folderId: string): GalleryDocument | null {
    const answer = this.query({ op: "folderCover", folderId }) as { document: GalleryDocument | null };
    return answer.document;
  }

  /** Live documents the cover picker may offer for this folder. */
  listCoverCandidates(folderId: string): GalleryDocument[] {
    const answer = this.query({ op: "listCoverCandidates", folderId }) as {
      documents: GalleryDocument[];
    };
    return answer.documents;
  }

  /** Lists documents in a normal folder. */
  listDocuments(folderId: string): GalleryDocument[] {
    const answer = this.query({ op: "listDocuments", folderId }) as { documents: GalleryDocument[] };
    return answer.documents;
  }

  /** Lists trash documents. */
  listTrash(): GalleryDocument[] {
    const answer = this.query({ op: "listTrash" }) as { documents: GalleryDocument[] };
    return answer.documents;
  }

  /** Finds a live or trash document by id. */
  getDocument(docId: string): GalleryDocument | null {
    const answer = this.query({ op: "getDocument", docId }) as { document: GalleryDocument | null };
    return answer.document;
  }

  /** Registers a new empty document. Its id stays fixed for the life of the work. */
  async createDocument(options: {
    folderId: string;
    title?: string;
    width: number;
    height: number;
  }): Promise<GalleryDocument> {
    const result = await this.transition({
      op: "createDocument",
      id: newDocumentId(),
      folderId: options.folderId,
      title: options.title?.trim() || `未命名 ${new Date().toLocaleString("zh-CN")}`,
      width: options.width,
      height: options.height,
      now: new Date().toISOString(),
    });
    if (!result.document) throw new Error("新建作品失败");
    return result.document;
  }

  /**
   * Flat-engine fallback: keeps a PNG thumb and updates the index.
   * Does not write `.abccan`; prefers an existing `.hcpcan` and only stores thumb.
   */
  async saveDocumentComposite(options: {
    docId: string;
    title?: string;
    width: number;
    height: number;
    background: string;
    engineHint?: string;
    composite: Blob;
  }): Promise<GalleryDocument> {
    const doc = this.getDocument(options.docId);
    if (!doc || doc.folderId === TRASH_FOLDER_ID) {
      throw new Error(`document not found: ${options.docId}`);
    }
    const thumb = await this.thumbOf(options.composite);
    await this.putBytes(thumbKey(doc.id), new Uint8Array(await thumb.arrayBuffer()));
    // Ensure a project archive exists even without an HCPD snapshot.
    await this.ensureProjectArchive(doc.id, options.width, options.height, options.background);
    const savedAt = new Date().toISOString();
    const result = await this.transition({
      op: "updateDocument",
      docId: doc.id,
      title: options.title?.trim() || doc.title,
      width: options.width,
      height: options.height,
      now: savedAt,
      touchRecent: true,
    });
    if (!result.document) throw new Error(`document not found: ${options.docId}`);
    return result.document;
  }

  /** Loads a v0 package for callers that only want the flattened image. */
  async loadDocumentPackage(docId: string): Promise<AbccanPackageV0 | null> {
    const bundle = await this.loadDocumentBundle(docId);
    return bundle?.kind === "v0" ? bundle.pack : null;
  }

  /**
   * Default save: writes `.hcpcan` with `document.hcpd` from the core snapshot.
   * Stops writing `.abccan`. Optional composite becomes the thumb only.
   */
  async saveDocumentSnapshot(options: {
    docId: string;
    title?: string;
    width: number;
    height: number;
    background: string;
    engineHint?: string;
    document: AbccanDocumentV1;
    composite?: Blob;
  }): Promise<GalleryDocument> {
    const doc = this.getDocument(options.docId);
    if (!doc || doc.folderId === TRASH_FOLDER_ID) {
      throw new Error(`document not found: ${options.docId}`);
    }
    const hcpd = hcpdBase64FromDocument(options.document);
    if (!hcpd) throw new Error("snapshot missing core-history-v1");
    const zipBase64 = await this.writeProjectDocument(
      doc.id,
      options.width,
      options.height,
      options.background,
      hcpd,
    );
    await this.writeView(projectViewKey(doc.id), options.document.view);
    const stored = base64ToBytes(zipBase64);
    const docSha = await sha256Hex(stored);
    await this.appendHistory(doc.id, "checkpoint", { docSha256: docSha }, false);
    if (options.composite) {
      const thumb = await this.thumbOf(options.composite);
      await this.putBytes(thumbKey(doc.id), new Uint8Array(await thumb.arrayBuffer()));
    }
    // RELEASE: remove abccan auto-purge before public launch
    await this.store.delete(legacyAbccanKey(doc.id));
    const savedAt = new Date().toISOString();
    const title = options.title?.trim() || doc.title;
    const result = await this.transition({
      op: "updateDocument",
      docId: doc.id,
      title,
      width: options.width,
      height: options.height,
      now: savedAt,
      touchRecent: true,
    });
    if (!result.document) throw new Error(`document not found: ${options.docId}`);
    return result.document;
  }

  /**
   * Opens the default `.hcpcan` project. Falls back to legacy `.abccan` under
   * `doc/{id}/psd`, migrates it, then deletes the old bytes.
   */
  async loadDocumentBundle(
    docId: string,
  ): Promise<
    | { kind: "v1"; pack: AbccanPackageV1 }
    | { kind: "v0"; pack: AbccanPackageV0; flat: true }
    | null
  > {
    const doc = this.getDocument(docId);
    if (!doc) return null;
    const hcp = await this.loadHcpcanAsPackage(projectKey(doc.id), doc.id);
    if (hcp) {
      await this.attachView(hcp, projectViewKey(doc.id));
      return { kind: "v1", pack: hcp };
    }

    // RELEASE: remove abccan auto-purge before public launch
    const legacy = await this.loadBundleAt(legacyAbccanKey(doc.id));
    if (!legacy) return null;
    await this.migrateLegacyAbccan(doc.id, legacy);
    const again = await this.loadHcpcanAsPackage(projectKey(doc.id), doc.id);
    if (again) return { kind: "v1", pack: again };
    return legacy;
  }

  /** Writes an autosave draft as `.hcpcan` (document.hcpd only, no thumb). */
  async saveDraft(
    docId: string,
    options: { title: string; document: AbccanDocumentV1; savedAt: string; engineHint?: string },
  ): Promise<void> {
    const hcpd = hcpdBase64FromDocument(options.document);
    if (!hcpd) throw new Error("draft missing core-history-v1");
    const zipBytes = createHcpcanDraft(
      docId,
      options.document.width,
      options.document.height,
      options.document.background,
      base64ToBytes(hcpd),
    );
    if (!zipBytes.length) throw new Error("草稿打包失败");
    await this.putBytes(draftKey(docId), zipBytes);
    await this.writeView(draftViewKey(docId), options.document.view);
  }

  /**
   * Stores a pre-packed (or raw `HCPD`) draft directly without base64/JSON overhead.
   * Callers that zipped on a dedicated worker pass `zipBytes`; otherwise falls back to binary wasm.
   */
  async saveDraftRaw(
    docId: string,
    options: {
      width: number;
      height: number;
      background: string;
      hcpdBytes?: Uint8Array;
      zipBytes?: Uint8Array;
      view?: AbccanDocumentV1["view"];
    },
  ): Promise<void> {
    const zipBytes =
      options.zipBytes && options.zipBytes.length > 0
        ? options.zipBytes
        : options.hcpdBytes && options.hcpdBytes.length > 0
          ? createHcpcanDraft(docId, options.width, options.height, options.background, options.hcpdBytes)
          : null;
    if (!zipBytes || !zipBytes.length) throw new Error("草稿打包失败");
    await this.putBytes(draftKey(docId), zipBytes);
    await this.writeView(draftViewKey(docId), options.view);
  }

  /** Reads the draft left by an interrupted session, if any. */
  async readDraft(docId: string): Promise<AbccanPackageV1 | null> {
    const pack = await this.loadHcpcanAsPackage(draftKey(docId), docId);
    if (pack) await this.attachView(pack, draftViewKey(docId));
    return pack;
  }

  /**
   * Appends one operation to `doc/{id}/hcpcan`.
   * Creates the archive on the first line. Earlier lines are not rewritten.
   */
  async appendHistory(
    docId: string,
    kind: "stroke" | "layer" | "checkpoint",
    payload: object,
    timelapse: boolean,
  ): Promise<void> {
    return this.appendHistoryBatch(docId, [{ kind, payload, timelapse }]);
  }

  /**
   * Appends several lines with one zip read and one zip write.
   * Used to coalesce a short burst of strokes off the pen-up path.
   */
  async appendHistoryBatch(
    docId: string,
    lines: { kind: "stroke" | "layer" | "checkpoint"; payload: object; timelapse: boolean }[],
  ): Promise<void> {
    if (lines.length === 0) return;
    return this.enqueueHistory(() => this.writeHistoryLines(docId, lines));
  }

  /** Moves the history head. `-1` undoes and `1` redoes. A missing log is ignored. */
  async stepHistory(docId: string, direction: -1 | 1): Promise<void> {
    return this.enqueueHistory(() => this.moveHistoryHead(docId, direction));
  }

  /**
   * Reads every `.hcpcan` operation line for a document.
   * Missing archives return an empty list; corrupt lines are skipped.
   */
  async readHistory(docId: string): Promise<HcpcanHistoryLine[]> {
    const log = await this.store.read(oplogKey(docId));
    if (log && log.bytes.length > 0) {
      const lines = parseOplog(log.bytes);
      return chainFromHead(lines, await this.readOplogHead(docId));
    }
    const key = historyKey(docId);
    const current = await this.store.read(key);
    if (!current) return [];
    const response = JSON.parse(
      hcpcan(JSON.stringify({ op: "read", zipBase64: bytesToBase64(current.bytes) })),
    ) as { ok?: boolean; error?: string; ops?: string; head?: number };
    if (!response.ok || typeof response.ops !== "string") {
      throw new Error(response.error || "操作记录读取失败");
    }
    const lines: HcpcanHistoryLine[] = [];
    for (const raw of response.ops.split("\n")) {
      const text = raw.trim();
      if (!text) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        continue;
      }
      if (!parsed || typeof parsed !== "object") continue;
      const row = parsed as Record<string, unknown>;
      const kind = row.kind;
      if (kind !== "stroke" && kind !== "layer" && kind !== "checkpoint") continue;
      const rev = typeof row.rev === "number" ? row.rev : Number(row.rev);
      if (!Number.isFinite(rev)) continue;
      lines.push({
        rev,
        parent: typeof row.parent === "number" ? row.parent : Number(row.parent) || 0,
        kind,
        timelapse: row.timelapse === true,
        payload: row.payload && typeof row.payload === "object" ? (row.payload as object) : {},
      });
    }
    return lines;
  }

  /** Runs one history write after the previous one has finished. */
  private enqueueHistory(work: () => Promise<void>): Promise<void> {
    const run = this.historyChain.then(work, work);
    this.historyChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /** Appends lines to the oplog file without re-parsing prior JSON lines on every pen-up. */
  private async writeHistoryLines(
    docId: string,
    lines: { kind: "stroke" | "layer" | "checkpoint"; payload: object; timelapse: boolean }[],
  ): Promise<void> {
    const key = oplogKey(docId);
    const current = await this.store.read(key);
    let cached = this.oplogCache.get(docId);
    if (!cached) {
      const existing = current ? parseOplog(current.bytes) : [];
      const lastRev = existing.reduce((max, line) => Math.max(max, line.rev), 0);
      const headRev = (await this.readOplogHead(docId)) ?? existing.at(-1)?.rev ?? 0;
      cached = { lastRev, headRev };
      this.oplogCache.set(docId, cached);
    }
    let parent = cached.headRev;
    let rev = cached.lastRev;
    const encoded = lines.map((line) => {
      rev += 1;
      const row = JSON.stringify({
        rev,
        parent,
        kind: line.kind,
        timelapse: line.timelapse,
        payload: line.payload,
      });
      parent = rev;
      return row;
    });
    const encoder = new TextEncoder();
    const prevBytes = current?.bytes;
    const needsNewline = Boolean(
      prevBytes && prevBytes.length > 0 && prevBytes[prevBytes.length - 1] !== 0x0a,
    );
    const tailBytes = encoder.encode(`${needsNewline ? "\n" : ""}${encoded.join("\n")}\n`);
    let nextBytes: Uint8Array;
    if (prevBytes && prevBytes.length > 0) {
      nextBytes = new Uint8Array(prevBytes.length + tailBytes.length);
      nextBytes.set(prevBytes, 0);
      nextBytes.set(tailBytes, prevBytes.length);
    } else {
      nextBytes = tailBytes;
    }
    await this.store.write(key, nextBytes, current?.rev ?? 0);
    await this.putBytes(oplogHeadKey(docId), encoder.encode(String(rev)));
    cached.lastRev = rev;
    cached.headRev = rev;
  }

  /** Reads the oplog head. Missing means “follow every stored line”. */
  private async readOplogHead(docId: string): Promise<number | null> {
    const stored = await this.store.read(oplogHeadKey(docId));
    if (!stored) return null;
    const text = new TextDecoder().decode(stored.bytes).trim();
    const value = Number(text);
    return Number.isFinite(value) ? value : null;
  }

  /** Moves `head` without changing lines already stored. */
  private async moveHistoryHead(docId: string, direction: -1 | 1): Promise<void> {
    const log = await this.store.read(oplogKey(docId));
    if (log && log.bytes.length > 0) {
      const lines = parseOplog(log.bytes);
      if (lines.length === 0) return;
      const current = (await this.readOplogHead(docId)) ?? lines[lines.length - 1]!.rev;
      const next = direction < 0 ? parentOf(lines, current) : latestChild(lines, current);
      await this.putBytes(oplogHeadKey(docId), new TextEncoder().encode(String(next)));
      const lastRev = lines.reduce((max, line) => Math.max(max, line.rev), 0);
      this.oplogCache.set(docId, { lastRev, headRev: next });
      return;
    }
    const key = historyKey(docId);
    const current = await this.store.read(key);
    if (!current) return;
    const stepped = parseHcpcan(hcpcan(JSON.stringify({
      op: "step",
      zipBase64: bytesToBase64(current.bytes),
      direction,
    })));
    await this.putBytes(key, base64ToBytes(stepped.zipBase64));
  }

  /**
   * Stores pan, zoom, and rotation next to an archive.
   * The `.hcpcan` zip only keeps pixels, so the view has its own key.
   */
  private async writeView(key: string, view: AbccanDocumentV1["view"]): Promise<void> {
    if (!view || !Number.isFinite(view.scale)) {
      await this.store.delete(key);
      return;
    }
    const payload = JSON.stringify({
      scale: view.scale,
      panX: Number.isFinite(view.panX) ? view.panX : 0,
      panY: Number.isFinite(view.panY) ? view.panY : 0,
      rotation: Number.isFinite(view.rotation) ? view.rotation : 0,
    });
    await this.putBytes(key, new TextEncoder().encode(payload));
  }

  /** Puts a stored view onto a loaded package when the sidecar is valid. */
  private async attachView(pack: AbccanPackageV1, key: string): Promise<void> {
    const stored = await this.store.read(key);
    if (!stored) return;
    try {
      const view = JSON.parse(new TextDecoder().decode(stored.bytes)) as AbccanDocumentV1["view"];
      if (view && Number.isFinite(view.scale)) pack.document.view = view;
    } catch {
      // A bad sidecar leaves the package at its fitted view.
    }
  }

  /** Drops a draft after a successful save or an explicit discard. */
  async clearDraft(docId: string): Promise<void> {
    await this.store.delete(draftKey(docId));
    await this.store.delete(draftViewKey(docId));
  }

  /** Object URL for the stored thumbnail (revoke when done). */
  async thumbObjectUrl(doc: GalleryDocument): Promise<string | null> {
    const stored = await this.store.read(thumbKey(doc.id));
    if (!stored) return null;
    const buffer = new ArrayBuffer(stored.bytes.byteLength);
    new Uint8Array(buffer).set(stored.bytes);
    return URL.createObjectURL(new Blob([buffer], { type: "image/png" }));
  }

  /** Soft-deletes documents. Their bytes stay until a permanent delete. */
  async moveToTrash(docIds: string[]): Promise<void> {
    await this.transition({ op: "moveToTrash", docIds, now: new Date().toISOString() });
  }

  /** Restores trash items into a target folder. */
  async restoreFromTrash(docIds: string[], targetFolderId: string): Promise<void> {
    await this.transition({
      op: "restore",
      docIds,
      folderId: targetFolderId,
      now: new Date().toISOString(),
    });
  }

  /** Permanently deletes trash entries and the bytes stored under those ids. */
  async deleteForever(docIds: string[]): Promise<void> {
    await this.transition({ op: "deleteForever", docIds });
  }

  /** Empties the entire trash. */
  async emptyTrash(): Promise<void> {
    await this.transition({ op: "emptyTrash" });
  }

  /** Moves live documents into another folder, or into trash when asked. */
  async moveDocuments(docIds: string[], targetFolderId: string): Promise<void> {
    await this.transition({
      op: "moveDocuments",
      docIds,
      folderId: targetFolderId,
      now: new Date().toISOString(),
    });
  }

  /** Records a document as recently opened or saved. */
  async touchRecent(docId: string): Promise<void> {
    await this.transition({ op: "touchRecent", docId });
  }

  /** Recent documents that still exist, in stored order. */
  listRecent(): GalleryDocument[] {
    const answer = this.query({ op: "listRecent" }) as { documents: GalleryDocument[] };
    return answer.documents;
  }

  /** Clears the recent list without deleting files. */
  async clearRecent(): Promise<void> {
    await this.transition({ op: "clearRecent" });
  }

  /** Imports an external PNG/JPEG into the library as a new v0 document. */
  async importImageAsDocument(options: {
    folderId: string;
    file: File;
    title?: string;
  }): Promise<GalleryDocument> {
    const bitmap = await createImageBitmap(options.file);
    const width = bitmap.width;
    const height = bitmap.height;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      bitmap.close();
      throw new Error("2d context unavailable");
    }
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    const composite = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!composite) throw new Error("import toBlob failed");
    const doc = await this.createDocument({
      folderId: options.folderId,
      title: options.title || options.file.name.replace(/\.[^.]+$/, "") || "导入图像",
      width,
      height,
    });
    return this.saveDocumentComposite({
      docId: doc.id,
      title: doc.title,
      width,
      height,
      background: "#ffffff",
      composite,
    });
  }

  /**
   * Copies an external `.hcpcan` into a new library document.
   * Layer pixels stay inside `document.hcpd`, so opening the board restores
   * the layer stack instead of a flattened image.
   */
  async importHcpcanAsDocument(options: {
    folderId: string;
    file: File;
    title?: string;
  }): Promise<GalleryDocument> {
    const name = options.file.name;
    if (!/\.hcpcan$/i.test(name)) {
      throw new Error("请选择 .hcpcan 工程");
    }
    const bytes = new Uint8Array(await options.file.arrayBuffer());
    if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
      throw new Error("这个文件不是 .hcpcan 工程");
    }
    let read: { ok?: boolean; error?: string; manifest?: string; documentBase64?: string };
    try {
      read = JSON.parse(
        hcpcan(JSON.stringify({ op: "read", zipBase64: bytesToBase64(bytes) })),
      ) as typeof read;
    } catch (error) {
      throw new Error(`打不开这个 .hcpcan：${error instanceof Error ? error.message : String(error)}`);
    }
    if (!read.ok || !read.manifest) throw new Error(read.error || "打不开这个 .hcpcan");
    if (!read.documentBase64) throw new Error("这个工程里没有图层数据");
    let manifest: { canvas?: { width?: number; height?: number } };
    try {
      manifest = JSON.parse(read.manifest) as typeof manifest;
    } catch {
      throw new Error("工程清单损坏");
    }
    const fromHeader = hcpdPixelSize(read.documentBase64);
    const width = manifest.canvas?.width || fromHeader?.width || 0;
    const height = manifest.canvas?.height || fromHeader?.height || 0;
    if (width < 1 || height < 1) throw new Error("工程尺寸无效");
    const doc = await this.createDocument({
      folderId: options.folderId,
      title: options.title?.trim() || name.replace(/\.hcpcan$/i, "") || "导入工程",
      width,
      height,
    });
    await this.putBytes(projectKey(doc.id), bytes);
    return doc;
  }

  /**
   * Opens a PSD as a new gallery document. Each Photoshop layer becomes its own
   * layer inside `document.hcpd`; the board then restores that stack.
   */
  async importPsdAsDocument(options: {
    folderId: string;
    file: File;
    title?: string;
  }): Promise<GalleryDocument> {
    const name = options.file.name;
    const bytes = new Uint8Array(await options.file.arrayBuffer());
    if (bytes.length < 4 || bytes[0] !== 0x38 || bytes[1] !== 0x42 || bytes[2] !== 0x50 || bytes[3] !== 0x53) {
      throw new Error("这个文件不是 PSD");
    }
    let hcpd: Uint8Array;
    try {
      hcpd = psdToHcpd(bytes);
    } catch (error) {
      throw new Error(psdOpenError(error));
    }
    const size = hcpdPixelSize(bytesToBase64(hcpd));
    if (!size) throw new Error("这个 PSD 里没有可用的图层");
    const doc = await this.createDocument({
      folderId: options.folderId,
      title: options.title?.trim() || name.replace(/\.psd$/i, "") || "导入 PSD",
      width: size.width,
      height: size.height,
    });
    const created = JSON.parse(
      hcpcan(JSON.stringify({
        op: "create",
        documentId: doc.id,
        width: size.width,
        height: size.height,
        background: "#ffffff",
        documentBase64: bytesToBase64(hcpd),
      })),
    ) as { ok?: boolean; error?: string; zipBase64?: string };
    if (!created.ok || !created.zipBase64) {
      throw new Error(created.error || "写不进工程文件");
    }
    await this.putBytes(projectKey(doc.id), base64ToBytes(created.zipBase64));
    return doc;
  }

  /** Asks Rust a read-only question about the current index. */
  private query(command: object): object {
    const raw = queryGallery(JSON.stringify(this.index), JSON.stringify(command), ALLOW_CROSS_FOLDER_COVER);
    const answer = JSON.parse(raw) as { ok?: boolean; error?: string };
    if (answer.ok === false) throw new Error(answer.error || "图库查询失败");
    return answer;
  }

  /**
   * Applies a command. Byte deletes run before the new index is stored,
   * so a failed delete does not drop the row while the bytes remain.
   */
  private async transition(command: object): Promise<Transition> {
    const raw = applyGallery(JSON.stringify(this.index), JSON.stringify(command), ALLOW_CROSS_FOLDER_COVER);
    const result = JSON.parse(raw) as Transition;
    if (result.error === "duplicate_folder_name") throw new Error("已有同名文件夹");
    if (result.error === "document_not_found") {
      const docId = (command as { docId?: string }).docId ?? "";
      throw new Error(`document not found: ${docId}`);
    }
    if (result.error) throw new Error(result.error);
    await this.applyEffects(result.effects ?? []);
    this.index = result.index;
    await this.persist();
    return result;
  }

  /** Deletes the bytes Rust named. Folder moves do not come through here. */
  private async applyEffects(effects: ByteEffect[]): Promise<void> {
    for (const effect of effects) {
      if (effect.op === "deleteBytes") await this.deleteDocumentBytes(effect.documentId);
    }
  }

  /** Removes the project, legacy abccan, thumbnail, and draft for one document. */
  private async deleteDocumentBytes(documentId: string): Promise<void> {
    await this.store.delete(projectKey(documentId));
    // RELEASE: remove abccan auto-purge before public launch
    await this.store.delete(legacyAbccanKey(documentId));
    await this.store.delete(thumbKey(documentId));
    await this.store.delete(draftKey(documentId));
    await this.store.delete(draftViewKey(documentId));
    await this.store.delete(projectViewKey(documentId));
  }

  /** Persists the index JSON and bumps its revision. */
  private async persist(): Promise<void> {
    this.indexRev = await this.store.writeIndex(JSON.stringify(this.index), this.indexRev);
  }

  /** Uses the shell thumbnail callback. Saving a composite without one is a setup error. */
  private async thumbOf(composite: Blob): Promise<Blob> {
    if (!this.makeThumb) throw new Error("缩略图要由壳画好再交给图库");
    return this.makeThumb(composite);
  }

  /**
   * Splits inline layer data-URLs into bytes. Rust assigns `layers/{id}.png`.
   * The document JSON is stringified once and then stored as opaque bytes.
   */
  private async v1Request(
    manifest: AbccanManifestV1,
    document: AbccanDocumentV1,
    composite: Blob | null,
    thumb: Blob | null,
    draft: boolean,
  ): Promise<string> {
    const layers: { id: string; base64: string }[] = [];
    const jsonLayers = [];
    for (const layer of document.layers) {
      const { png, ...rest } = layer;
      jsonLayers.push(rest);
      if (!png || draft) continue;
      const bytes = await dataUrlToBytes(png);
      if (bytes) layers.push({ id: layer.id, base64: bytesToBase64(bytes) });
    }
    const body = JSON.stringify({ ...document, layers: jsonLayers });
    return JSON.stringify({
      manifest: JSON.stringify(manifest),
      documentBase64: bytesToBase64(new TextEncoder().encode(body)),
      compositeBase64: composite ? bytesToBase64(new Uint8Array(await composite.arrayBuffer())) : null,
      thumbBase64: thumb ? bytesToBase64(new Uint8Array(await thumb.arrayBuffer())) : null,
      layers,
      draft,
    });
  }

  /** Stores the file table Rust returned under one key, plus a thumbnail when present. */
  private async writePackage(key: string, responseJson: string): Promise<Uint8Array> {
    const response = JSON.parse(responseJson) as {
      ok: boolean;
      error?: string;
      files?: { path: string; base64: string }[];
    };
    if (!response.ok || !response.files) throw new Error(response.error || "作品包编码失败");
    const bytes = new TextEncoder().encode(JSON.stringify({ files: response.files }));
    await this.putBytes(key, bytes);
    const thumb = response.files.find((file) => file.path === "thumb.png");
    const documentId = documentIdFromKey(key);
    if (thumb && documentId) {
      await this.putBytes(thumbKey(documentId), base64ToBytes(thumb.base64));
    }
    return bytes;
  }

  /** Reads a stored package, preferring v1 over v0. */
  private async loadBundleAt(
    key: string,
  ): Promise<
    | { kind: "v1"; pack: AbccanPackageV1 }
    | { kind: "v0"; pack: AbccanPackageV0; flat: true }
    | null
  > {
    const stored = await this.store.read(key);
    if (!stored) return null;
    let files: { path: string; base64: string }[];
    try {
      const parsed = JSON.parse(new TextDecoder().decode(stored.bytes)) as {
        files?: { path: string; base64: string }[];
      };
      files = parsed.files ?? [];
    } catch {
      return null;
    }
    if (!files.length) return null;
    const request = JSON.stringify({ files });
    const v1 = JSON.parse(decodePackageV1(request)) as {
      ok: boolean;
      manifest?: string;
      documentBase64?: string;
      compositeBase64?: string | null;
      thumbBase64?: string | null;
    };
    if (v1.ok && v1.manifest && v1.documentBase64) {
      const document = JSON.parse(new TextDecoder().decode(base64ToBytes(v1.documentBase64))) as AbccanDocumentV1;
      if (!Array.isArray(document.layers)) return null;
      return {
        kind: "v1",
        pack: {
          manifest: JSON.parse(v1.manifest) as AbccanManifestV1,
          document,
          composite: blobFromBase64(v1.compositeBase64),
          thumb: blobFromBase64(v1.thumbBase64),
        },
      };
    }
    const v0 = JSON.parse(decodePackageV0(request)) as {
      ok: boolean;
      manifest?: string;
      compositeBase64?: string;
      thumbBase64?: string;
    };
    if (!v0.ok || !v0.manifest || !v0.compositeBase64 || !v0.thumbBase64) return null;
    const composite = blobFromBase64(v0.compositeBase64);
    const thumb = blobFromBase64(v0.thumbBase64);
    if (!composite || !thumb) return null;
    return {
      kind: "v0",
      flat: true,
      pack: {
        manifest: JSON.parse(v0.manifest) as AbccanManifestV0,
        composite,
        thumb,
      },
    };
  }

  /** Writes bytes and stores the revision the backend returns. */
  private async putBytes(key: string, bytes: Uint8Array): Promise<void> {
    const current = await this.store.read(key);
    await this.store.write(key, bytes, current?.rev ?? 0);
  }

  /** Creates an empty `.hcpcan` when the project archive is missing. */
  private async ensureProjectArchive(
    docId: string,
    width: number,
    height: number,
    background: string,
  ): Promise<string> {
    const key = projectKey(docId);
    const current = await this.store.read(key);
    if (current) return bytesToBase64(current.bytes);
    const created = parseHcpcan(
      hcpcan(
        JSON.stringify({
          op: "create",
          documentId: docId,
          width,
          height,
          background,
        }),
      ),
    );
    await this.putBytes(key, base64ToBytes(created.zipBase64));
    return created.zipBase64;
  }

  /** Writes `document.hcpd` into the project `.hcpcan` and returns the new zip base64. */
  private async writeProjectDocument(
    docId: string,
    width: number,
    height: number,
    background: string,
    documentBase64: string,
  ): Promise<string> {
    const zipBase64 = await this.ensureProjectArchive(docId, width, height, background);
    const saved = parseHcpcan(
      hcpcan(
        JSON.stringify({
          op: "putDocument",
          zipBase64,
          documentBase64,
        }),
      ),
    );
    await this.putBytes(projectKey(docId), base64ToBytes(saved.zipBase64));
    return saved.zipBase64;
  }

  /**
   * Reads a `.hcpcan` zip and rebuilds a board-facing package whose strokes
   * carry `core-history-v1` from `document.hcpd`.
   */
  private async loadHcpcanAsPackage(key: string, docId: string): Promise<AbccanPackageV1 | null> {
    const stored = await this.store.read(key);
    if (!stored) return null;
    // Legacy abccan was JSON `{ files: [...] }`; hcpcan is a raw zip.
    if (stored.bytes.length >= 2 && stored.bytes[0] === 0x7b) {
      return null;
    }
    let read: {
      ok?: boolean;
      manifest?: string;
      documentBase64?: string;
      head?: number;
    };
    try {
      read = JSON.parse(
        hcpcan(JSON.stringify({ op: "read", zipBase64: bytesToBase64(stored.bytes) })),
      ) as typeof read;
    } catch {
      return null;
    }
    if (!read.ok || !read.manifest || !read.documentBase64) return null;
    let manifestJson: {
      canvas?: { width?: number; height?: number; background?: string };
      documentId?: string;
    };
    try {
      manifestJson = JSON.parse(read.manifest) as typeof manifestJson;
    } catch {
      return null;
    }
    const width = manifestJson.canvas?.width ?? 0;
    const height = manifestJson.canvas?.height ?? 0;
    const background = manifestJson.canvas?.background ?? "#ffffff";
    const document: AbccanDocumentV1 = {
      version: 1,
      width,
      height,
      background,
      activeLayerId: "",
      layers: [],
      strokes: [{ kind: "core-history-v1", data: read.documentBase64 }],
    };
    const thumbStored = await this.store.read(thumbKey(docId));
    return {
      manifest: {
        format: "abccan",
        version: 1,
        width,
        height,
        title: this.getDocument(docId)?.title ?? "",
        background,
        savedAt: new Date().toISOString(),
        documentFile: "document.hcpd",
      },
      document,
      composite: null,
      thumb: thumbStored ? blobFromBytes(thumbStored.bytes) : null,
    };
  }

  /**
   * Decodes legacy abccan at `doc/{id}/psd`, writes `.hcpcan`, deletes the old key.
   * // RELEASE: remove abccan auto-purge before public launch
   */
  private async migrateLegacyAbccan(
    docId: string,
    legacy:
      | { kind: "v1"; pack: AbccanPackageV1 }
      | { kind: "v0"; pack: AbccanPackageV0; flat: true },
  ): Promise<void> {
    if (legacy.kind === "v1") {
      const hcpd = hcpdBase64FromDocument(legacy.pack.document);
      if (hcpd) {
        await this.writeProjectDocument(
          docId,
          legacy.pack.document.width,
          legacy.pack.document.height,
          legacy.pack.document.background,
          hcpd,
        );
      } else {
        await this.ensureProjectArchive(
          docId,
          legacy.pack.document.width,
          legacy.pack.document.height,
          legacy.pack.document.background,
        );
      }
      if (legacy.pack.thumb) {
        await this.putBytes(thumbKey(docId), new Uint8Array(await legacy.pack.thumb.arrayBuffer()));
      }
    } else {
      await this.ensureProjectArchive(
        docId,
        legacy.pack.manifest.width,
        legacy.pack.manifest.height,
        legacy.pack.manifest.background,
      );
      if (legacy.pack.thumb) {
        await this.putBytes(thumbKey(docId), new Uint8Array(await legacy.pack.thumb.arrayBuffer()));
      }
    }
    await this.store.delete(legacyAbccanKey(docId));
  }
}

/** Turns a PSD decoder failure into a sentence the gallery can show. */
function psdOpenError(error: unknown): string {
  const code = error instanceof Error ? error.message : String(error);
  if (code.includes("unsupported_mode")) return "只支持 8 位 RGB 的 PSD";
  if (code.includes("bad_version")) return "不支持 PSB 大文档，请另存为 PSD";
  if (code.includes("bad_size") || code.includes("尺寸")) return "PSD 的边长需要在 1 到 8192 之间";
  if (code.includes("unsupported_compression") || code.includes("bad_zip") || code.includes("bad_rle")) {
    return "这个 PSD 的压缩方式打不开";
  }
  if (code.includes("bad_magic")) return "这个文件不是 PSD";
  return "打不开这个 PSD";
}

/**
 * Reads width and height from an HCPD blob when the zip manifest omitted them.
 * Layout is magic, version byte, then two little-endian u32s.
 */
function hcpdPixelSize(documentBase64: string): { width: number; height: number } | null {
  const bytes = base64ToBytes(documentBase64);
  if (bytes.length < 13) return null;
  if (bytes[0] !== 0x48 || bytes[1] !== 0x43 || bytes[2] !== 0x50 || bytes[3] !== 0x44) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(5, true);
  const height = view.getUint32(9, true);
  if (width < 1 || height < 1) return null;
  return { width, height };
}

/** Pulls HCPD base64 out of a snapshot's `core-history-v1` stroke entry. */
function hcpdBase64FromDocument(document: AbccanDocumentV1): string | null {
  const strokes = document.strokes;
  if (!Array.isArray(strokes)) return null;
  for (const row of strokes) {
    if (!row || typeof row !== "object") continue;
    const entry = row as { kind?: unknown; data?: unknown };
    if (entry.kind === "core-history-v1" && typeof entry.data === "string" && entry.data) {
      return entry.data;
    }
  }
  return null;
}

/** Reads a successful `.hcpcan` envelope. */
function parseHcpcan(responseJson: string): { zipBase64: string } {
  const response = JSON.parse(responseJson) as { ok?: boolean; error?: string; zipBase64?: string };
  if (!response.ok || !response.zipBase64) throw new Error(response.error || "操作记录写入失败");
  return { zipBase64: response.zipBase64 };
}

/** Hex sha256 of the bytes stored as the project file. */
async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** `doc/{id}/hcpcan` or legacy `doc/{id}/psd` yields the document id. */
function documentIdFromKey(key: string): string | null {
  const match = /^doc\/([^/]+)\/(hcpcan|psd)$/.exec(key);
  return match?.[1] ?? null;
}

/** Copies bytes into a PNG blob for thumbnails. */
function blobFromBytes(bytes: Uint8Array): Blob {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return new Blob([buffer], { type: "image/png" });
}

/** Turns a data URL into PNG bytes. Unusable URLs are skipped. */
async function dataUrlToBytes(dataUrl: string): Promise<Uint8Array | null> {
  try {
    const blob = await (await fetch(dataUrl)).blob();
    return new Uint8Array(await blob.arrayBuffer());
  } catch {
    return null;
  }
}
