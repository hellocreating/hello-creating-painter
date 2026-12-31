// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Gallery adapter. Index rules live in Rust. Bytes go through `GalleryByteStore`
 * under `doc/{id}/…` and `draft/{id}`. This class does not open OPFS itself.
 */

import { base64ToBytes, blobFromBase64, bytesToBase64 } from "./bytes";
import {
  applyGalleryAsync,
  createHcpcanDraftAsync,
  decodePackageV0Async,
  decodePackageV1Async,
  getGalleryNativeBackend,
  hcpcanAsync,
  initGalleryCore,
  loadGalleryAsync,
  psdToHcpdAsync,
  putHcpcanDocumentBytesAsync,
  queryGallery,
  readHcpcanDocumentBytesAsync,
  readHcpcanManifestAsync,
  readHcpcanOpsBytesAsync,
  type NativeOpenMetaResult,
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
  undoChunkKey,
  undoMetaKey,
  type BatchBlobOp,
  type GalleryByteStore,
  type StoredBytes,
} from "./store";
import {
  TRASH_FOLDER_ID,
  type AbccanManifestV0,
  type GalleryDocument,
  type GalleryFolder,
  type LibraryIndex,
} from "./types";

/** Metadata for one immutable cold undo chunk (`HCPU` v1). */
export type UndoChunkMeta = {
  chunkId: number;
  stepCount: number;
  firstRev: number;
  lastRev: number;
};

/** One parsed line from `doc/{id}/hcpcan` `ops.jsonl`. */
export type HcpcanHistoryLine = {
  rev: number;
  parent: number;
  kind: "stroke" | "layer" | "checkpoint";
  timelapse: boolean;
  payload: object;
};

/** Fast binary open payload returned by `GalleryLibrary.loadOpenState`. */
export type DocumentOpenState =
  | {
      kind: "hcpcan";
      title: string;
      width: number;
      height: number;
      background: string;
      projectZip: Uint8Array;
      projectSavedAt: string;
      projectView?: AbccanDocumentV1["view"];
      /** Manifest head of the saved project, or null when the package has none. */
      projectHead: number | null;
      draftZip: Uint8Array | null;
      draftSavedAt: string;
      draftView?: AbccanDocumentV1["view"];
      /** Manifest head of the autosave draft, or null when there is no draft. */
      draftHead: number | null;
      /** Highest oplog rev known for this document, including ops stored only inside the zip. */
      maxOplogRev: number;
      /** True when metadata came directly from Rust without loading project/draft zips into JS. */
      nativeDirect?: boolean;
      /** True when a saved project archive exists on disk (used when `nativeDirect` is true). */
      hasProject?: boolean;
      /** True when an autosave draft exists on disk (used when `nativeDirect` is true). */
      hasDraft?: boolean;
      /** True when an embedded reference audio asset exists in the project/draft archive. */
      hasAudio?: boolean;
    }
  | { kind: "v1"; pack: AbccanPackageV1 }
  | { kind: "v0"; pack: AbccanPackageV0; flat: true };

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
  /**
   * Last observed blob revisions by key, preserving the strict `rev + 1` cloud-sync
   * contract without re-reading multi-MB blobs before every write.
   */
  private blobRevCache = new Map<string, number>();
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
        const json = await loadGalleryAsync(migrated, now);
        const rev = await store.writeIndex(json, 0);
        saved = { json, rev };
      }
    }
    const index = JSON.parse(await loadGalleryAsync(saved?.json ?? "", now)) as LibraryIndex;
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
   * Renames a document in the library index. The board reads this title on the
   * next open. Width and height stay as they are, because updateDocument writes
   * both fields and would otherwise clear them.
   */
  async renameDocument(docId: string, name: string): Promise<GalleryDocument> {
    const doc = this.getDocument(docId);
    if (!doc || doc.folderId === TRASH_FOLDER_ID) {
      throw new Error(`document not found: ${docId}`);
    }
    const title = name.trim();
    if (!title) throw new Error("作品名不能为空");
    const result = await this.transition({
      op: "updateDocument",
      docId: doc.id,
      title,
      width: doc.width,
      height: doc.height,
      now: new Date().toISOString(),
      touchRecent: false,
    });
    if (!result.document) throw new Error(`document not found: ${docId}`);
    return result.document;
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
   * Reads existing project zip + oplog head in a single IDB transaction, priming
   * `blobRevCache` for project, view, and thumb keys before a fast off-main save.
   */
  async readProjectSaveContext(docId: string): Promise<{
    existingZip: Uint8Array | null;
    head: number | null;
    opsBytes: Uint8Array;
    maxRev: number;
  }> {
    const pKey = projectKey(docId);
    const vKey = projectViewKey(docId);
    const tKey = thumbKey(docId);
    const hKey = oplogHeadKey(docId);
    const oKey = oplogKey(docId);
    const rows = await this.readBlobs([pKey, vKey, tKey, hKey, oKey]);
    const proj = rows[pKey];
    const headRow = rows[hKey];
    let head: number | null = this.oplogCache.get(docId)?.headRev ?? null;
    if (head == null && headRow) {
      const parsed = Number(new TextDecoder().decode(headRow.bytes).trim());
      if (Number.isFinite(parsed)) head = parsed;
    }
    const existingZip =
      proj && proj.bytes.length >= 2 && proj.bytes[0] === 0x50 && proj.bytes[1] === 0x4b
        ? proj.bytes
        : null;
    const opsBytes = rows[oKey]?.bytes ?? new Uint8Array();
    const maxRev = parseOplog(opsBytes).reduce((max, line) => Math.max(max, line.rev), 0);
    return { existingZip, head, opsBytes, maxRev };
  }

  /**
   * Fast binary save: stores a pre-packed `.hcpcan` zip, view sidecar, and 256px
   * thumbnail PNG in ONE batched IDB transaction (preserving strict `rev + 1`),
   * deletes stale drafts/legacy abccan, records a `checkpoint` with matching
   * `docSha256`, and updates the index.
   */
  async saveDocumentFast(options: {
    docId: string;
    title?: string;
    width: number;
    height: number;
    background: string;
    zipBytes: Uint8Array;
    docSha256: string;
    view?: AbccanDocumentV1["view"];
    thumbBytes?: Uint8Array | null;
    savedAt: string;
  }): Promise<GalleryDocument> {
    const doc = this.getDocument(options.docId);
    if (!doc || doc.folderId === TRASH_FOLDER_ID) {
      throw new Error(`document not found: ${options.docId}`);
    }
    const viewBytes = encodeViewBytes(options.view);
    const ops: Array<{ op: "write"; key: string; bytes: Uint8Array } | { op: "delete"; key: string }> = [
      { op: "write", key: projectKey(doc.id), bytes: options.zipBytes },
      viewBytes
        ? { op: "write", key: projectViewKey(doc.id), bytes: viewBytes }
        : { op: "delete", key: projectViewKey(doc.id) },
      { op: "delete", key: draftKey(doc.id) },
      { op: "delete", key: draftViewKey(doc.id) },
      // RELEASE: remove abccan auto-purge before public launch
      { op: "delete", key: legacyAbccanKey(doc.id) },
    ];
    if (options.thumbBytes && options.thumbBytes.length > 0) {
      ops.push({ op: "write", key: thumbKey(doc.id), bytes: options.thumbBytes });
    }
    await this.applyBlobBatch(ops);
    const docSha = options.docSha256 || (await sha256Hex(options.zipBytes));
    await this.appendCheckpoint(doc.id, docSha);
    const title = options.title?.trim() || doc.title;
    const result = await this.transition({
      op: "updateDocument",
      docId: doc.id,
      title,
      width: options.width,
      height: options.height,
      now: options.savedAt,
      touchRecent: true,
    });
    if (!result.document) throw new Error(`document not found: ${options.docId}`);
    return result.document;
  }

  /** True when zero-byte native direct draft autosave is wired by the host shell. */
  canSaveNativeDraftDirect(): boolean {
    return typeof getGalleryNativeBackend()?.autosaveNativeDraft === "function";
  }

  /**
   * Zero-byte native direct autosave: Rust exports HCPD, packs the draft zip,
   * and persists it in the native store without crossing WebView.
   */
  async saveNativeDraftDirect(
    docId: string,
    options: {
      background: string;
      savedAt?: string;
      view?: AbccanDocumentV1["view"];
      expectedDocEpoch?: number | null;
    },
  ): Promise<void> {
    const backend = getGalleryNativeBackend();
    if (typeof backend?.autosaveNativeDraft !== "function") {
      throw new Error("原生自动保存通道不可用");
    }
    const savedAt = options.savedAt || new Date().toISOString();
    const viewBytes = encodeViewBytes(options.view);
    const viewJson = viewBytes ? new TextDecoder().decode(viewBytes) : null;
    const dKey = draftKey(docId);
    const dvKey = draftViewKey(docId);
    const res = await backend.autosaveNativeDraft({
      docId,
      background: options.background,
      savedAt,
      draftBlobRev: this.blobRevCache.get(dKey) ?? null,
      viewJson,
      viewBlobRev: this.blobRevCache.get(dvKey) ?? null,
      expectedDocEpoch: options.expectedDocEpoch ?? null,
    });
    if (!res.skipped) {
      this.blobRevCache.set(dKey, res.draftBlobRev);
      if (res.viewBlobRev != null) {
        this.blobRevCache.set(dvKey, res.viewBlobRev);
      } else {
        this.blobRevCache.delete(dvKey);
      }
    }
  }

  /** True when zero-byte native direct manual project save is wired by the host shell. */
  canSaveNativeProjectDirect(): boolean {
    return typeof getGalleryNativeBackend()?.saveNativeProject === "function";
  }

  /**
   * Zero-byte native direct manual save: Rust exports HCPD & thumb PNG, packs
   * `doc/{id}/hcpcan`, writes view/thumb, deletes stale drafts, and updates the index.
   */
  async saveNativeProjectDirect(options: {
    docId: string;
    title?: string;
    background: string;
    savedAt?: string;
    view?: AbccanDocumentV1["view"];
    audioMode?: "none" | "set" | "clear";
    audioAssetPath?: string | null;
    audioBytes?: Uint8Array | null;
  }): Promise<GalleryDocument> {
    const doc = this.getDocument(options.docId);
    if (!doc || doc.folderId === TRASH_FOLDER_ID) {
      throw new Error(`document not found: ${options.docId}`);
    }
    const backend = getGalleryNativeBackend();
    if (typeof backend?.saveNativeProject !== "function") {
      throw new Error("原生工程保存通道不可用");
    }
    const savedAt = options.savedAt || new Date().toISOString();
    const viewBytes = encodeViewBytes(options.view);
    const viewJson = viewBytes ? new TextDecoder().decode(viewBytes) : null;
    const pKey = projectKey(doc.id);
    const pvKey = projectViewKey(doc.id);
    const tKey = thumbKey(doc.id);
    const res = await backend.saveNativeProject({
      docId: doc.id,
      background: options.background,
      savedAt,
      projectBlobRev: this.blobRevCache.get(pKey) ?? null,
      viewJson,
      viewBlobRev: this.blobRevCache.get(pvKey) ?? null,
      thumbBlobRev: this.blobRevCache.get(tKey) ?? null,
      audioMode: options.audioMode ?? "none",
      audioAssetPath: options.audioAssetPath ?? null,
      audioBytes: options.audioBytes ?? null,
    });
    this.blobRevCache.set(pKey, res.projectBlobRev);
    if (res.viewBlobRev != null) {
      this.blobRevCache.set(pvKey, res.viewBlobRev);
    } else {
      this.blobRevCache.delete(pvKey);
    }
    if (res.thumbBlobRev != null) {
      this.blobRevCache.set(tKey, res.thumbBlobRev);
    }
    this.blobRevCache.delete(draftKey(doc.id));
    this.blobRevCache.delete(draftViewKey(doc.id));
    this.blobRevCache.delete(legacyAbccanKey(doc.id));
    await this.appendCheckpoint(doc.id, res.docSha256);
    const title = options.title?.trim() || doc.title;
    const result = await this.transition({
      op: "updateDocument",
      docId: doc.id,
      title,
      width: res.width || doc.width,
      height: res.height || doc.height,
      now: savedAt,
      touchRecent: true,
    });
    if (!result.document) throw new Error(`document not found: ${options.docId}`);
    return result.document;
  }

  /**
   * Native open metadata loader: fetches project/draft manifest & view metadata
   * directly from Rust without loading multi-MB zip bytes into WebView.
   */
  async loadOpenMetaNative(docId: string): Promise<DocumentOpenState | null> {
    const doc = this.getDocument(docId);
    if (!doc) return null;
    const backend = getGalleryNativeBackend();
    if (typeof backend?.loadNativeOpenMeta !== "function") return null;
    const meta = await backend.loadNativeOpenMeta(doc.id);
    if (!meta.projectMeta && !meta.draftMeta && meta.hasLegacyAbccan) {
      return null;
    }
    return this.buildNativeOpenState(doc, meta);
  }

  private buildNativeOpenState(doc: GalleryDocument, meta: NativeOpenMetaResult): DocumentOpenState | null {
    if (meta.oplogBlobRev != null) {
      this.blobRevCache.set(oplogKey(doc.id), meta.oplogBlobRev);
    }
    if (!meta.projectMeta && !meta.draftMeta) return null;
    const hasProject = Boolean(meta.projectMeta);
    const hasDraft = Boolean(meta.draftMeta);
    const primary = meta.projectMeta ?? meta.draftMeta!;
    return {
      kind: "hcpcan",
      nativeDirect: true,
      hasProject,
      hasDraft,
      hasAudio: meta.hasAudio,
      title: doc.title,
      width: primary.width || doc.width,
      height: primary.height || doc.height,
      background: primary.background || "#ffffff",
      projectZip: new Uint8Array(),
      projectSavedAt: meta.projectMeta?.savedAt || (hasProject ? doc.updatedAt || "" : ""),
      projectView: decodeViewStr(meta.projectViewJson),
      projectHead: meta.projectMeta?.head ?? null,
      draftZip: hasDraft ? new Uint8Array() : null,
      draftSavedAt: meta.draftMeta?.savedAt || "",
      draftView: decodeViewStr(meta.draftViewJson),
      draftHead: meta.draftMeta?.head ?? null,
      maxOplogRev: meta.maxOplogRev || 0,
    };
  }

  /**
   * Fast binary open: reads project zip, view, draft zip, and draft view in ONE
   * IDB transaction and parses ONLY `manifest.json` (~200 bytes) on the main thread.
   * `document.hcpd` stays untouched so `paint-worker` can inflate and import it off-main.
   * Falls back to legacy `.abccan` migration when no `.hcpcan` exists yet.
   */
  async loadOpenState(docId: string): Promise<DocumentOpenState | null> {
    const doc = this.getDocument(docId);
    if (!doc) return null;
    const backend = getGalleryNativeBackend();
    if (typeof backend?.loadNativeOpenMeta === "function") {
      const meta = await backend.loadNativeOpenMeta(doc.id);
      if (meta.projectMeta || meta.draftMeta || !meta.hasLegacyAbccan) {
        return this.buildNativeOpenState(doc, meta);
      }
    }
    const pKey = projectKey(doc.id);
    const pvKey = projectViewKey(doc.id);
    const dKey = draftKey(doc.id);
    const dvKey = draftViewKey(doc.id);
    const rows = await this.readBlobs([pKey, pvKey, dKey, dvKey]);
    const projStored = rows[pKey];
    const draftStored = rows[dKey];
    const projectView = decodeViewBytes(rows[pvKey]?.bytes);
    const draftView = decodeViewBytes(rows[dvKey]?.bytes);

    let draftZip: Uint8Array | null = null;
    let draftSavedAt = "";
    let draftMeta: Awaited<ReturnType<typeof parseManifestMetaAsync>> = null;
    if (draftStored && isZipBytes(draftStored.bytes)) {
      draftMeta = await parseManifestMetaAsync(draftStored.bytes);
      if (draftMeta) {
        draftZip = draftStored.bytes;
        draftSavedAt = draftMeta.savedAt || "";
      }
    }

    if (projStored && isZipBytes(projStored.bytes)) {
      const projMeta = await parseManifestMetaAsync(projStored.bytes);
      if (projMeta) {
        return {
          kind: "hcpcan",
          title: doc.title,
          width: projMeta.width || doc.width,
          height: projMeta.height || doc.height,
          background: projMeta.background || "#ffffff",
          projectZip: projStored.bytes,
          projectSavedAt: projMeta.savedAt || doc.updatedAt || "",
          projectView,
          draftZip,
          draftSavedAt,
          draftView,
          ...(await this.historyCursor(doc.id, projStored.bytes, draftZip, projMeta.head, draftMeta?.head ?? null)),
        };
      }
    }

    // RELEASE: remove abccan auto-purge before public launch
    const legacy = await this.loadBundleAt(legacyAbccanKey(doc.id));
    if (legacy) {
      await this.migrateLegacyAbccan(doc.id, legacy);
      const migrated = await this.readBlob(pKey);
      if (migrated && isZipBytes(migrated.bytes)) {
        const meta = await parseManifestMetaAsync(migrated.bytes);
        if (meta) {
          return {
            kind: "hcpcan",
            title: doc.title,
            width: meta.width || doc.width,
            height: meta.height || doc.height,
            background: meta.background || "#ffffff",
            projectZip: migrated.bytes,
            projectSavedAt: meta.savedAt || doc.updatedAt || "",
            projectView,
            draftZip,
            draftSavedAt,
            draftView,
            ...(await this.historyCursor(doc.id, migrated.bytes, draftZip, meta.head, draftMeta?.head ?? null)),
          };
        }
      }
      return legacy;
    }

    // Never manually saved yet, but an autosave draft exists from an interrupted session.
    if (draftZip && draftMeta) {
      return {
        kind: "hcpcan",
        title: doc.title,
        width: draftMeta.width || doc.width,
        height: draftMeta.height || doc.height,
        background: draftMeta.background || "#ffffff",
        projectZip: new Uint8Array(),
        projectSavedAt: "",
        projectView,
        draftZip,
        draftSavedAt,
        draftView,
        ...(await this.historyCursor(doc.id, null, draftZip, null, draftMeta.head ?? null)),
      };
    }

    return null;
  }

  /**
   * Reads oplog head and max rev for an open document.
   * When the IDB oplog is empty, copies `ops.jsonl` out of the project or draft zip.
   */
  private async historyCursor(
    docId: string,
    projectZip: Uint8Array | null,
    draftZip: Uint8Array | null,
    projectHead: number | null,
    draftHead: number | null,
  ): Promise<{ projectHead: number | null; draftHead: number | null; maxOplogRev: number }> {
    let log = await this.store.read(oplogKey(docId));
    if ((!log || log.bytes.length === 0) && (projectZip || draftZip)) {
      const source = draftZip && draftZip.length > 0 ? draftZip : projectZip;
      const ops = source ? await readHcpcanOpsBytesAsync(source) : new Uint8Array();
      if (ops.length > 0) {
        await this.putBytes(oplogKey(docId), ops);
        log = { bytes: ops, rev: 0 };
      }
    }
    const lines = log && log.bytes.length > 0 ? parseOplog(log.bytes) : [];
    const maxOplogRev = lines.reduce((max, line) => Math.max(max, line.rev > 0 ? line.rev : 0), 0);
    return { projectHead, draftHead, maxOplogRev };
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
    const hcpdB64 = hcpdBase64FromDocument(options.document);
    const nativeBackend = getGalleryNativeBackend();
    const savedAt = new Date().toISOString();
    const ctx = await this.readProjectSaveContext(doc.id);
    let hcpdBytes: Uint8Array;
    if (hcpdB64) {
      hcpdBytes = base64ToBytes(hcpdB64);
    } else if (nativeBackend) {
      const exported =
        typeof nativeBackend.exportNativeState === "function"
          ? await nativeBackend.exportNativeState()
          : await nativeBackend.exportNativeDraft();
      if (!exported.length) throw new Error("原生画布导出为空");
      hcpdBytes = exported;
    } else {
      throw new Error("snapshot missing core-history-v1");
    }
    const packed = await putHcpcanDocumentBytesAsync({
      existingZip: ctx.existingZip,
      docId: doc.id,
      width: options.width,
      height: options.height,
      background: options.background,
      savedAt,
      head: ctx.head,
      opsBytes: ctx.opsBytes,
      hcpdBytes,
    });
    const thumbBytes = options.composite
      ? new Uint8Array(await (await this.thumbOf(options.composite)).arrayBuffer())
      : null;
    return this.saveDocumentFast({
      docId: doc.id,
      title: options.title,
      width: options.width,
      height: options.height,
      background: options.background,
      zipBytes: packed.zip,
      docSha256: packed.docSha256,
      view: options.document.view,
      thumbBytes,
      savedAt,
    });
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
    const nativeBackend = getGalleryNativeBackend();
    let hcpdBytes: Uint8Array;
    if (hcpd) {
      hcpdBytes = base64ToBytes(hcpd);
    } else if (nativeBackend) {
      hcpdBytes = await nativeBackend.exportNativeDraft();
      if (!hcpdBytes.length) return;
    } else {
      throw new Error("draft missing core-history-v1");
    }
    const zipBytes = await createHcpcanDraftAsync(
      docId,
      options.document.width,
      options.document.height,
      options.document.background,
      hcpdBytes,
      options.savedAt,
      0,
    );
    if (!zipBytes.length) throw new Error("草稿打包失败");
    const viewBytes = encodeViewBytes(options.document.view);
    await this.applyBlobBatch([
      { op: "write", key: draftKey(docId), bytes: zipBytes },
      viewBytes
        ? { op: "write", key: draftViewKey(docId), bytes: viewBytes }
        : { op: "delete", key: draftViewKey(docId) },
    ]);
  }

  /**
   * Stores a pre-packed (or raw `HCPD`) draft directly without base64/JSON overhead.
   * Callers that zipped on a dedicated worker pass `zipBytes`; otherwise falls back to binary port/wasm.
   */
  async saveDraftRaw(
    docId: string,
    options: {
      width: number;
      height: number;
      background: string;
      savedAt?: string;
      hcpdBytes?: Uint8Array;
      zipBytes?: Uint8Array;
      view?: AbccanDocumentV1["view"];
      head?: number;
    },
  ): Promise<void> {
    const savedAt = options.savedAt || new Date().toISOString();
    const zipBytes =
      options.zipBytes && options.zipBytes.length > 0
        ? options.zipBytes
        : options.hcpdBytes && options.hcpdBytes.length > 0
          ? await createHcpcanDraftAsync(
              docId,
              options.width,
              options.height,
              options.background,
              options.hcpdBytes,
              savedAt,
              options.head ?? 0,
            )
          : null;
    if (!zipBytes || !zipBytes.length) throw new Error("草稿打包失败");
    const viewBytes = encodeViewBytes(options.view);
    await this.applyBlobBatch([
      { op: "write", key: draftKey(docId), bytes: zipBytes },
      viewBytes
        ? { op: "write", key: draftViewKey(docId), bytes: viewBytes }
        : { op: "delete", key: draftViewKey(docId) },
    ]);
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
   * Appends edits whose `rev` and `parent` came from the document cursor.
   * The oplog head becomes the last committed rev.
   */
  async appendHistoryCommitted(
    docId: string,
    lines: {
      rev: number;
      parent: number;
      kind: "stroke" | "layer";
      timelapse: boolean;
      payload: object;
    }[],
  ): Promise<void> {
    if (lines.length === 0) return;
    return this.enqueueHistory(() => this.writeHistoryLines(docId, lines));
  }

  /** Sets the oplog head to the document revision after undo, redo, open, or discard. */
  async setHistoryHead(docId: string, headRev: number): Promise<void> {
    return this.enqueueHistory(async () => {
      const head = Number.isFinite(headRev) ? Math.max(0, Math.trunc(headRev)) : 0;
      await this.putBytes(oplogHeadKey(docId), new TextEncoder().encode(String(head)));
      const cached = this.oplogCache.get(docId);
      if (cached) cached.headRev = head;
      else this.oplogCache.set(docId, { lastRev: head, headRev: head });
    });
  }

  /** Records a save checkpoint without moving the document revision head. */
  private async appendCheckpoint(docId: string, docSha256: string): Promise<void> {
    return this.enqueueHistory(() =>
      this.writeHistoryLines(docId, [
        {
          rev: -Date.now(),
          parent: this.oplogCache.get(docId)?.headRev ?? 0,
          kind: "checkpoint",
          timelapse: false,
          payload: { docSha256 },
        },
      ]),
    );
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
    const [opsBytes, meta] = await Promise.all([
      readHcpcanOpsBytesAsync(current.bytes),
      parseManifestMetaAsync(current.bytes),
    ]);
    if (!meta) {
      throw new Error("操作记录读取失败");
    }
    if (opsBytes.length > 0) {
      await this.putBytes(oplogKey(docId), opsBytes);
    }
    const parsedLines = parseOplog(opsBytes);
    const head = (await this.readOplogHead(docId)) ?? meta.head;
    return chainFromHead(parsedLines, head);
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
    lines: {
      kind: "stroke" | "layer" | "checkpoint";
      payload: object;
      timelapse: boolean;
      rev?: number;
      parent?: number;
    }[],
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
    let head = cached.headRev;
    const encoded = lines.map((line) => {
      const committed = typeof line.rev === "number" && Number.isFinite(line.rev);
      if (committed) {
        rev = line.rev!;
        parent = typeof line.parent === "number" && Number.isFinite(line.parent) ? line.parent : parent;
      } else {
        rev += 1;
      }
      const row = JSON.stringify({
        rev,
        parent,
        kind: line.kind,
        timelapse: line.timelapse,
        payload: line.payload,
      });
      if (line.kind !== "checkpoint" && rev > 0) head = rev;
      parent = rev > 0 ? rev : parent;
      if (rev > cached.lastRev) cached.lastRev = rev;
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
    const nextRev = await this.store.write(key, nextBytes, current?.rev ?? 0);
    this.blobRevCache.set(key, nextRev);
    await this.putBytes(oplogHeadKey(docId), encoder.encode(String(head)));
    cached.headRev = head;
  }

  /** Reads the oplog head. Missing means “follow every stored line”. */
  private async readOplogHead(docId: string): Promise<number | null> {
    const stored = await this.readBlob(oplogHeadKey(docId));
    if (!stored) return null;
    const text = new TextDecoder().decode(stored.bytes).trim();
    const value = Number(text);
    return Number.isFinite(value) ? value : null;
  }

  /** Moves `head` without changing lines already stored. */
  private async moveHistoryHead(docId: string, direction: -1 | 1): Promise<void> {
    let log = await this.store.read(oplogKey(docId));
    if (!log || log.bytes.length === 0) {
      const current = await this.store.read(historyKey(docId));
      if (!current) return;
      const [opsBytes, meta] = await Promise.all([
        readHcpcanOpsBytesAsync(current.bytes),
        parseManifestMetaAsync(current.bytes),
      ]);
      if (opsBytes.length === 0) return;
      await this.putBytes(oplogKey(docId), opsBytes);
      log = { bytes: opsBytes, rev: this.blobRevCache.get(oplogKey(docId)) ?? 0 };
      if ((await this.readOplogHead(docId)) == null && meta?.head != null) {
        await this.putBytes(oplogHeadKey(docId), new TextEncoder().encode(String(meta.head)));
      }
    }
    const lines = parseOplog(log.bytes);
    if (lines.length === 0) return;
    const current = (await this.readOplogHead(docId)) ?? lines[lines.length - 1]!.rev;
    const next = direction < 0 ? parentOf(lines, current) : latestChild(lines, current);
    await this.putBytes(oplogHeadKey(docId), new TextEncoder().encode(String(next)));
    const lastRev = lines.reduce((max, line) => Math.max(max, line.rev), 0);
    this.oplogCache.set(docId, { lastRev, headRev: next });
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
    await this.applyBlobBatch([
      { op: "delete", key: draftKey(docId) },
      { op: "delete", key: draftViewKey(docId) },
    ]);
  }

  /** Object URL for the stored thumbnail (revoke when done). */
  async thumbObjectUrl(doc: GalleryDocument): Promise<string | null> {
    const stored = await this.readBlob(thumbKey(doc.id));
    if (!stored) return null;
    const buffer = new ArrayBuffer(stored.bytes.byteLength);
    new Uint8Array(buffer).set(stored.bytes);
    return URL.createObjectURL(new Blob([buffer], { type: "image/png" }));
  }

  /**
   * Batch-reads unique thumbnail PNGs in ONE IDB transaction and returns
   * `docId -> objectURL`. Callers must revoke each unique URL when refreshing.
   */
  async readThumbUrls(docIds: string[]): Promise<Record<string, string>> {
    const unique = [...new Set(docIds)];
    if (!unique.length) return {};
    const keys = unique.map((id) => thumbKey(id));
    const rows = await this.readBlobs(keys);
    const out: Record<string, string> = {};
    for (const id of unique) {
      const stored = rows[thumbKey(id)];
      if (!stored || !stored.bytes.byteLength) continue;
      const buffer = new ArrayBuffer(stored.bytes.byteLength);
      new Uint8Array(buffer).set(stored.bytes);
      out[id] = URL.createObjectURL(new Blob([buffer], { type: "image/png" }));
    }
    return out;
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
    const manifestText = await readHcpcanManifestAsync(bytes);
    if (!manifestText) throw new Error("打不开这个 .hcpcan");
    const hcpdBytes = await readHcpcanDocumentBytesAsync(bytes);
    if (!hcpdBytes.length) throw new Error("这个工程里没有图层数据");
    let manifest: { canvas?: { width?: number; height?: number } };
    try {
      manifest = JSON.parse(manifestText) as typeof manifest;
    } catch {
      throw new Error("工程清单损坏");
    }
    const fromHeader = hcpdPixelSizeBytes(hcpdBytes);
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
    const ops = await readHcpcanOpsBytesAsync(bytes);
    if (ops.length > 0) await this.putBytes(oplogKey(doc.id), ops);
    const importedHead = (await parseManifestMetaAsync(bytes))?.head;
    if (importedHead != null) {
      await this.putBytes(oplogHeadKey(doc.id), new TextEncoder().encode(String(importedHead)));
    }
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
      hcpd = await psdToHcpdAsync(bytes);
    } catch (error) {
      throw new Error(psdOpenError(error));
    }
    const size = hcpdPixelSizeBytes(hcpd);
    if (!size) throw new Error("这个 PSD 里没有可用的图层");
    const doc = await this.createDocument({
      folderId: options.folderId,
      title: options.title?.trim() || name.replace(/\.psd$/i, "") || "导入 PSD",
      width: size.width,
      height: size.height,
    });
    const packed = await putHcpcanDocumentBytesAsync({
      docId: doc.id,
      width: size.width,
      height: size.height,
      background: "#ffffff",
      savedAt: doc.updatedAt,
      head: 0,
      hcpdBytes: hcpd,
    });
    await this.putBytes(projectKey(doc.id), packed.zip);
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
    const raw = await applyGalleryAsync(JSON.stringify(this.index), JSON.stringify(command), ALLOW_CROSS_FOLDER_COVER);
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

  /** Writes one immutable cold undo chunk (`HCPU` v1) and updates `undo-meta`. */
  async writeUndoChunk(docId: string, meta: UndoChunkMeta, bytes: Uint8Array): Promise<void> {
    const existing = await this.readUndoMeta(docId);
    const nextMeta = [...existing.filter((item) => item.chunkId !== meta.chunkId), meta].sort(
      (a, b) => a.chunkId - b.chunkId,
    );
    const metaBytes = new TextEncoder().encode(JSON.stringify(nextMeta));
    await this.applyBlobBatch([
      { op: "write", key: undoChunkKey(docId, meta.chunkId), bytes },
      { op: "write", key: undoMetaKey(docId), bytes: metaBytes },
    ]);
  }

  /** Reads one immutable cold undo chunk (`HCPU` v1). */
  async readUndoChunk(docId: string, chunkId: number): Promise<Uint8Array | null> {
    const stored = await this.readBlob(undoChunkKey(docId, chunkId));
    return stored?.bytes ?? null;
  }

  /** Reads the spilled cold undo chunk metadata list for a document. */
  async readUndoMeta(docId: string): Promise<UndoChunkMeta[]> {
    const stored = await this.readBlob(undoMetaKey(docId));
    if (!stored?.bytes.length) return [];
    try {
      const parsed = JSON.parse(new TextDecoder().decode(stored.bytes));
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (item): item is UndoChunkMeta =>
          Boolean(item) &&
          typeof item.chunkId === "number" &&
          typeof item.stepCount === "number" &&
          typeof item.firstRev === "number" &&
          typeof item.lastRev === "number",
      );
    } catch {
      return [];
    }
  }

  /** Removes the project, legacy abccan, thumbnail, draft, oplog, and cold undo chunks. */
  private async deleteDocumentBytes(documentId: string): Promise<void> {
    const chunks = await this.readUndoMeta(documentId);
    const ops: Array<{ op: "write"; key: string; bytes: Uint8Array } | { op: "delete"; key: string }> = [
      { op: "delete", key: projectKey(documentId) },
      // RELEASE: remove abccan auto-purge before public launch
      { op: "delete", key: legacyAbccanKey(documentId) },
      { op: "delete", key: thumbKey(documentId) },
      { op: "delete", key: draftKey(documentId) },
      { op: "delete", key: draftViewKey(documentId) },
      { op: "delete", key: projectViewKey(documentId) },
      { op: "delete", key: oplogKey(documentId) },
      { op: "delete", key: oplogHeadKey(documentId) },
      { op: "delete", key: undoMetaKey(documentId) },
    ];
    for (const chunk of chunks) {
      ops.push({ op: "delete", key: undoChunkKey(documentId, chunk.chunkId) });
    }
    await this.applyBlobBatch(ops);
    this.oplogCache.delete(documentId);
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
    const v1 = JSON.parse(await decodePackageV1Async(request)) as {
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
    const v0 = JSON.parse(await decodePackageV0Async(request)) as {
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

  /** Reads one blob and records its revision in `blobRevCache`. */
  private async readBlob(key: string): Promise<StoredBytes | null> {
    const stored = await this.store.read(key);
    if (stored) this.blobRevCache.set(key, stored.rev);
    else this.blobRevCache.delete(key);
    return stored;
  }

  /** Reads several blobs in one IDB transaction when supported and primes `blobRevCache`. */
  private async readBlobs(keys: string[]): Promise<Record<string, StoredBytes | null>> {
    const unique = [...new Set(keys)];
    if (!unique.length) return {};
    const out = this.store.readMany
      ? await this.store.readMany(unique)
      : Object.fromEntries(await Promise.all(unique.map(async (k) => [k, await this.store.read(k)])));
    for (const key of unique) {
      const row = out[key] ?? null;
      if (row) this.blobRevCache.set(key, row.rev);
      else this.blobRevCache.delete(key);
    }
    return out;
  }

  /** Writes bytes using cached revision when known, keeping strict `rev + 1` without re-reading MB blobs. */
  private async putBytes(key: string, bytes: Uint8Array, knownRev?: number): Promise<void> {
    let rev = knownRev ?? this.blobRevCache.get(key);
    if (rev == null) {
      const current = await this.store.read(key);
      rev = current?.rev ?? 0;
    }
    const next = await this.store.write(key, bytes, rev);
    this.blobRevCache.set(key, next);
  }

  /**
   * Executes multiple blob writes/deletes in a single IDB transaction when supported,
   * fetching any uncached revisions first so `rev` remains strictly monotonic.
   */
  private async applyBlobBatch(
    ops: Array<{ op: "write"; key: string; bytes: Uint8Array } | { op: "delete"; key: string }>,
  ): Promise<void> {
    if (!ops.length) return;
    const missingRevKeys: string[] = [];
    for (const op of ops) {
      if (op.op === "write" && !this.blobRevCache.has(op.key)) {
        missingRevKeys.push(op.key);
      }
    }
    if (missingRevKeys.length > 0) {
      await this.readBlobs(missingRevKeys);
    }
    const resolved: BatchBlobOp[] = ops.map((op) =>
      op.op === "delete"
        ? op
        : { op: "write", key: op.key, bytes: op.bytes, rev: this.blobRevCache.get(op.key) ?? 0 },
    );
    if (this.store.writeBatch) {
      const nextRevs = await this.store.writeBatch(resolved);
      for (const op of resolved) {
        if (op.op === "delete") this.blobRevCache.delete(op.key);
        else if (nextRevs[op.key] != null) this.blobRevCache.set(op.key, nextRevs[op.key]!);
      }
      return;
    }
    for (const op of resolved) {
      if (op.op === "delete") {
        await this.store.delete(op.key);
        this.blobRevCache.delete(op.key);
      } else {
        const next = await this.store.write(op.key, op.bytes, op.rev);
        this.blobRevCache.set(op.key, next);
      }
    }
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
      await hcpcanAsync(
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
      await hcpcanAsync(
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
    const stored = await this.readBlob(key);
    if (!stored) return null;
    // Legacy abccan was JSON `{ files: [...] }`; hcpcan is a raw zip.
    if (stored.bytes.length >= 2 && stored.bytes[0] === 0x7b) {
      return null;
    }
    const meta = await parseManifestMetaAsync(stored.bytes);
    if (!meta) return null;
    const hcpdBytes = await readHcpcanDocumentBytesAsync(stored.bytes);
    if (!hcpdBytes.length) return null;
    const doc = this.getDocument(docId);
    const width = meta.width || doc?.width || 0;
    const height = meta.height || doc?.height || 0;
    const background = meta.background || "#ffffff";
    const document: AbccanDocumentV1 = {
      version: 1,
      width,
      height,
      background,
      activeLayerId: "",
      layers: [],
      strokes: [{ kind: "core-history-v1", data: bytesToBase64(hcpdBytes) }],
    };
    return {
      manifest: {
        format: "abccan",
        version: 1,
        width,
        height,
        title: doc?.title ?? "",
        background,
        savedAt: meta.savedAt || doc?.updatedAt || "",
        documentFile: "document.hcpd",
      },
      document,
      composite: null,
      thumb: null,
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

/** Checks the 2-byte PKZIP local header signature. */
function isZipBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
}

/** Reads ONLY `manifest.json` from a `.hcpcan` archive (sub-millisecond, no `document.hcpd` inflate). */
async function parseManifestMetaAsync(
  zipBytes: Uint8Array,
): Promise<{ width: number; height: number; background: string; savedAt: string; head: number | null } | null> {
  let raw: string;
  try {
    raw = await readHcpcanManifestAsync(zipBytes);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as {
      canvas?: { width?: number; height?: number; background?: string };
      savedAt?: string;
      head?: number;
    };
    const head = typeof parsed.head === "number" && Number.isFinite(parsed.head) ? parsed.head : null;
    return {
      width: Number(parsed.canvas?.width) || 0,
      height: Number(parsed.canvas?.height) || 0,
      background: typeof parsed.canvas?.background === "string" ? parsed.canvas.background : "#ffffff",
      savedAt: typeof parsed.savedAt === "string" ? parsed.savedAt : "",
      head,
    };
  } catch {
    return null;
  }
}

/** Encodes a viewport sidecar into UTF-8 JSON bytes, or null when invalid. */
function encodeViewBytes(view: AbccanDocumentV1["view"]): Uint8Array | null {
  if (!view || !Number.isFinite(view.scale)) return null;
  return new TextEncoder().encode(
    JSON.stringify({
      scale: view.scale,
      panX: Number.isFinite(view.panX) ? view.panX : 0,
      panY: Number.isFinite(view.panY) ? view.panY : 0,
      rotation: Number.isFinite(view.rotation) ? view.rotation : 0,
    }),
  );
}

/** Decodes a stored viewport sidecar, returning undefined when absent or malformed. */
function decodeViewBytes(bytes: Uint8Array | undefined): AbccanDocumentV1["view"] | undefined {
  if (!bytes || !bytes.length) return undefined;
  return decodeViewStr(new TextDecoder().decode(bytes));
}

/** Decodes a viewport sidecar JSON string, returning undefined when absent or malformed. */
function decodeViewStr(raw: string | null | undefined): AbccanDocumentV1["view"] | undefined {
  if (!raw) return undefined;
  try {
    const view = JSON.parse(raw) as AbccanDocumentV1["view"];
    if (view && Number.isFinite(view.scale)) return view;
  } catch {
    // Ignore malformed sidecars and fall back to fitted view.
  }
  return undefined;
}

/** Reads width and height directly from raw HCPD bytes. */
function hcpdPixelSizeBytes(bytes: Uint8Array): { width: number; height: number } | null {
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

/** Turns a data URL into PNG bytes. Unusable URLs are skipped. */
async function dataUrlToBytes(dataUrl: string): Promise<Uint8Array | null> {
  try {
    const blob = await (await fetch(dataUrl)).blob();
    return new Uint8Array(await blob.arrayBuffer());
  } catch {
    return null;
  }
}
