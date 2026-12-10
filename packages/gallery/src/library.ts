/**
 * OPFS-backed gallery library: folders, documents, trash, recent, abccan v0 I/O.
 */

import { makeThumbBlob, readAbccanV0, writeAbccanV0, type AbccanPackageV0 } from "./abccan-v0";
import {
  clearAbccanDir,
  readAbccanV1,
  writeAbccanV1,
  type AbccanDocumentV1,
  type AbccanManifestV1,
  type AbccanPackageV1,
} from "./abccan-v1";
import { ALLOW_CROSS_FOLDER_COVER } from "./features";
import {
  blobUrlFor,
  ensureDir,
  getDir,
  getOpfsRoot,
  readTextFile,
  removeDir,
  writeTextFile,
} from "./opfs";
import {
  DEFAULT_FOLDER_ID,
  LIBRARY_INDEX_VERSION,
  RECENT_LIMIT,
  TRASH_FOLDER_ID,
  type AbccanManifestV0,
  type GalleryDocument,
  type GalleryFolder,
  type LibraryIndex,
} from "./types";

const INDEX_PATH = "library.json";
/** Autosave drafts live outside every document package so a bad write can't corrupt it. */
const DRAFT_DIR = "drafts";

/** Package path of one document's autosave draft. */
function draftPath(docId: string): string {
  return `${DRAFT_DIR}/${docId}`;
}

/** Creates the default empty library index. */
function emptyIndex(): LibraryIndex {
  const now = new Date().toISOString();
  return {
    version: LIBRARY_INDEX_VERSION,
    folders: [{ id: DEFAULT_FOLDER_ID, name: "全部作品", createdAt: now }],
    documents: [],
    trash: [],
    recent: [],
  };
}

/** Generates a short unique id with a prefix. */
function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** Manages the Web gallery library rooted in OPFS. */
export class GalleryLibrary {
  private root: FileSystemDirectoryHandle;
  private index: LibraryIndex;

  private constructor(root: FileSystemDirectoryHandle, index: LibraryIndex) {
    this.root = root;
    this.index = index;
  }

  /** Opens (or initializes) the OPFS gallery library. */
  static async open(): Promise<GalleryLibrary> {
    const root = await getOpfsRoot();
    const raw = await readTextFile(root, INDEX_PATH);
    let index = emptyIndex();
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as LibraryIndex;
        if (parsed?.version === LIBRARY_INDEX_VERSION && Array.isArray(parsed.folders)) {
          index = {
            version: LIBRARY_INDEX_VERSION,
            folders: parsed.folders,
            documents: parsed.documents || [],
            trash: parsed.trash || [],
            recent: parsed.recent || [],
          };
          if (!index.folders.some((f) => f.id === DEFAULT_FOLDER_ID)) {
            index.folders.unshift({
              id: DEFAULT_FOLDER_ID,
              name: "全部作品",
              createdAt: new Date().toISOString(),
            });
          }
        }
      } catch {
        index = emptyIndex();
      }
    }
    const lib = new GalleryLibrary(root, index);
    await lib.persist();
    return lib;
  }

  /** Snapshot of folders (excludes virtual trash). */
  listFolders(): GalleryFolder[] {
    return this.index.folders.map((f) => ({ ...f }));
  }

  /** Creates a user folder and returns it. */
  async createFolder(name: string): Promise<GalleryFolder> {
    const folder: GalleryFolder = {
      id: newId("f"),
      name: name.trim() || "未命名文件夹",
      createdAt: new Date().toISOString(),
    };
    this.index.folders.push(folder);
    await this.persist();
    return { ...folder };
  }

  /** Renames a non-default folder. */
  async renameFolder(folderId: string, name: string): Promise<void> {
    if (folderId === DEFAULT_FOLDER_ID) return;
    const folder = this.index.folders.find((f) => f.id === folderId);
    if (!folder) return;
    folder.name = name.trim() || folder.name;
    await this.persist();
  }

  /**
   * Sets or clears the folder's cover thumbnail.
   * `null` removes the cover. With `ALLOW_CROSS_FOLDER_COVER` off (default) the
   * document must live in that folder; with it on, any live document works.
   * Trash items are never accepted either way.
   */
  async setFolderCover(folderId: string, docId: string | null): Promise<void> {
    const folder = this.index.folders.find((f) => f.id === folderId);
    if (!folder) return;
    if (docId === null) {
      delete folder.coverDocId;
      await this.persist();
      return;
    }
    const doc = this.index.documents.find((d) => d.id === docId);
    if (!doc) return;
    if (!ALLOW_CROSS_FOLDER_COVER && doc.folderId !== folderId) return;
    folder.coverDocId = docId;
    await this.persist();
  }

  /**
   * Document currently used as a folder cover, or null when unset/missing.
   * Same-folder mode also treats an out-of-folder cover as missing so a stale
   * cross-folder id left over from a flag flip cannot paint the chip.
   */
  folderCover(folderId: string): GalleryDocument | null {
    const folder = this.index.folders.find((f) => f.id === folderId);
    if (!folder?.coverDocId) return null;
    const doc = this.index.documents.find((d) => d.id === folder.coverDocId);
    if (!doc) return null;
    if (!ALLOW_CROSS_FOLDER_COVER && doc.folderId !== folderId) return null;
    return { ...doc };
  }

  /**
   * Live documents eligible as cover candidates for `folderId`.
   * Same-folder mode → only that folder; cross-folder mode → whole library.
   */
  listCoverCandidates(folderId: string): GalleryDocument[] {
    if (ALLOW_CROSS_FOLDER_COVER) {
      return this.index.documents
        .map((d) => ({ ...d }))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    }
    return this.listDocuments(folderId);
  }

  /** Lists documents in a normal folder. */
  listDocuments(folderId: string): GalleryDocument[] {
    return this.index.documents
      .filter((d) => d.folderId === folderId)
      .map((d) => ({ ...d }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  /** Lists trash documents. */
  listTrash(): GalleryDocument[] {
    return this.index.trash.map((d) => ({ ...d })).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  /** Finds a live or trash document by id. */
  getDocument(docId: string): GalleryDocument | null {
    const live = this.index.documents.find((d) => d.id === docId);
    if (live) return { ...live };
    const trashed = this.index.trash.find((d) => d.id === docId);
    return trashed ? { ...trashed } : null;
  }

  /**
   * Registers a new empty document entry and package path (no pixels yet).
   * Caller should saveComposite after first paint or on create with blank export.
   */
  async createDocument(options: {
    folderId: string;
    title?: string;
    width: number;
    height: number;
  }): Promise<GalleryDocument> {
    const folderId =
      this.index.folders.some((f) => f.id === options.folderId) ? options.folderId : DEFAULT_FOLDER_ID;
    const id = newId("d");
    const now = new Date().toISOString();
    const abccanPath = `folders/${folderId}/${id}.abccan`;
    const doc: GalleryDocument = {
      id,
      folderId,
      title: options.title?.trim() || `未命名 ${new Date().toLocaleString("zh-CN")}`,
      updatedAt: now,
      width: options.width,
      height: options.height,
      abccanPath,
    };
    this.index.documents.push(doc);
    await this.persist();
    return { ...doc };
  }

  /** Writes composite/thumb package and updates the document record. */
  async saveDocumentComposite(options: {
    docId: string;
    title?: string;
    width: number;
    height: number;
    background: string;
    engineHint?: string;
    composite: Blob;
  }): Promise<GalleryDocument> {
    const doc = this.index.documents.find((d) => d.id === options.docId);
    if (!doc) throw new Error(`document not found: ${options.docId}`);
    const thumb = await makeThumbBlob(options.composite);
    const manifest: AbccanManifestV0 = {
      format: "abccan",
      version: 0,
      width: options.width,
      height: options.height,
      title: options.title?.trim() || doc.title,
      background: options.background,
      savedAt: new Date().toISOString(),
    };
    if (options.engineHint) manifest.engineHint = options.engineHint;
    const pack: AbccanPackageV0 = { manifest, composite: options.composite, thumb };
    await writeAbccanV0(this.root, doc.abccanPath, pack);
    doc.title = manifest.title;
    doc.width = options.width;
    doc.height = options.height;
    doc.updatedAt = manifest.savedAt;
    await this.touchRecent(doc.id);
    await this.persist();
    return { ...doc };
  }

  /**
   * Loads a v0 package for opening in the board.
   * Kept for callers that only want the flattened image; the board itself uses
   * `loadDocumentBundle` so it can prefer v1.
   */
  async loadDocumentPackage(docId: string): Promise<AbccanPackageV0 | null> {
    const doc = this.getDocument(docId);
    if (!doc) return null;
    return readAbccanV0(this.root, doc.abccanPath);
  }

  /**
   * Writes a v1 package (layers + strokes) and refreshes the index row.
   * Falls back to nothing when the caller has no snapshot; use
   * `saveDocumentComposite` for engines that cannot serialize.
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
    const doc = this.index.documents.find((d) => d.id === options.docId);
    if (!doc) throw new Error(`document not found: ${options.docId}`);
    const manifest: AbccanManifestV1 = {
      format: "abccan",
      version: 1,
      width: options.width,
      height: options.height,
      title: options.title?.trim() || doc.title,
      background: options.background,
      savedAt: new Date().toISOString(),
      // Filled in by the writer once it knows whether gzip was used.
      documentFile: "document.json",
    };
    if (options.engineHint) manifest.engineHint = options.engineHint;
    const composite = options.composite ?? null;
    const thumb = composite ? await makeThumbBlob(composite) : null;
    await writeAbccanV1(this.root, doc.abccanPath, {
      manifest,
      document: options.document,
      composite,
      thumb,
    });
    doc.title = manifest.title;
    doc.width = options.width;
    doc.height = options.height;
    doc.updatedAt = manifest.savedAt;
    await this.touchRecent(doc.id);
    await this.persist();
    return { ...doc };
  }

  /**
   * Reads either format for the board. v1 wins when present; a v0 package
   * reports `flat: true` so the UI can say the file predates layer support.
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
    return this.loadBundleAt(doc.abccanPath);
  }

  /** Writes an autosave draft for `docId` (document only, no previews). */
  async saveDraft(
    docId: string,
    options: { title: string; document: AbccanDocumentV1; savedAt: string; engineHint?: string },
  ): Promise<void> {
    const manifest: AbccanManifestV1 = {
      format: "abccan",
      version: 1,
      width: options.document.width,
      height: options.document.height,
      title: options.title,
      background: options.document.background,
      savedAt: options.savedAt,
      documentFile: "document.json",
    };
    if (options.engineHint) manifest.engineHint = options.engineHint;
    await writeAbccanV1(
      this.root,
      draftPath(docId),
      { manifest, document: options.document, composite: null, thumb: null },
      { draft: true },
    );
  }

  /** Reads the draft left by an interrupted session, if any. */
  async readDraft(docId: string): Promise<AbccanPackageV1 | null> {
    return readAbccanV1(this.root, draftPath(docId));
  }

  /** Drops a draft after a successful save or an explicit discard. */
  async clearDraft(docId: string): Promise<void> {
    await clearAbccanDir(this.root, draftPath(docId));
  }

  /** Object URL for thumb.png (revoke when done). */
  async thumbObjectUrl(doc: GalleryDocument): Promise<string | null> {
    return blobUrlFor(this.root, `${doc.abccanPath}/thumb.png`);
  }

  /** Soft-deletes documents into trash (moves package path bookkeeping). */
  async moveToTrash(docIds: string[]): Promise<void> {
    for (const id of docIds) {
      const idx = this.index.documents.findIndex((d) => d.id === id);
      if (idx < 0) continue;
      const [doc] = this.index.documents.splice(idx, 1);
      const trashPath = `trash/${doc.id}.abccan`;
      await this.relocatePackage(doc.abccanPath, trashPath);
      doc.abccanPath = trashPath;
      doc.folderId = TRASH_FOLDER_ID;
      doc.updatedAt = new Date().toISOString();
      this.index.trash.push(doc);
      this.index.recent = this.index.recent.filter((r) => r !== id);
      this.forgetCover(id);
    }
    await this.persist();
  }

  /** Restores trash items into a target folder. */
  async restoreFromTrash(docIds: string[], targetFolderId: string): Promise<void> {
    const folderId = this.index.folders.some((f) => f.id === targetFolderId)
      ? targetFolderId
      : DEFAULT_FOLDER_ID;
    for (const id of docIds) {
      const idx = this.index.trash.findIndex((d) => d.id === id);
      if (idx < 0) continue;
      const [doc] = this.index.trash.splice(idx, 1);
      const livePath = `folders/${folderId}/${doc.id}.abccan`;
      await this.relocatePackage(doc.abccanPath, livePath);
      doc.abccanPath = livePath;
      doc.folderId = folderId;
      doc.updatedAt = new Date().toISOString();
      this.index.documents.push(doc);
    }
    await this.persist();
  }

  /** Permanently deletes trash entries and their packages. */
  async deleteForever(docIds: string[]): Promise<void> {
    for (const id of docIds) {
      const idx = this.index.trash.findIndex((d) => d.id === id);
      if (idx < 0) continue;
      const [doc] = this.index.trash.splice(idx, 1);
      await removeDir(this.root, doc.abccanPath);
      this.forgetCover(id);
    }
    await this.persist();
  }

  /** Empties the entire trash. */
  async emptyTrash(): Promise<void> {
    const ids = this.index.trash.map((d) => d.id);
    await this.deleteForever(ids);
  }

  /** Moves live documents into another folder (rewrites package paths). */
  async moveDocuments(docIds: string[], targetFolderId: string): Promise<void> {
    if (targetFolderId === TRASH_FOLDER_ID) {
      await this.moveToTrash(docIds);
      return;
    }
    if (!this.index.folders.some((f) => f.id === targetFolderId)) return;
    for (const id of docIds) {
      const doc = this.index.documents.find((d) => d.id === id);
      if (!doc || doc.folderId === targetFolderId) continue;
      const nextPath = `folders/${targetFolderId}/${doc.id}.abccan`;
      await this.relocatePackage(doc.abccanPath, nextPath);
      doc.abccanPath = nextPath;
      doc.folderId = targetFolderId;
      doc.updatedAt = new Date().toISOString();
      // Same-folder covers must die when the doc leaves; cross-folder covers
      // stay (the chip still points at a live document elsewhere).
      if (!ALLOW_CROSS_FOLDER_COVER) this.forgetCover(id);
    }
    await this.persist();
  }

  /** Records a document as recently opened/saved. */
  async touchRecent(docId: string): Promise<void> {
    if (!this.index.documents.some((d) => d.id === docId)) return;
    this.index.recent = [docId, ...this.index.recent.filter((id) => id !== docId)].slice(
      0,
      RECENT_LIMIT,
    );
    await this.persist();
  }

  /** Recent documents that still exist (ordered). */
  listRecent(): GalleryDocument[] {
    const out: GalleryDocument[] = [];
    for (const id of this.index.recent) {
      const doc = this.index.documents.find((d) => d.id === id);
      if (doc) out.push({ ...doc });
    }
    return out;
  }

  /** Clears the recent list without deleting files. */
  async clearRecent(): Promise<void> {
    this.index.recent = [];
    await this.persist();
  }

  /**
   * Imports an external PNG/JPEG into the library as a new v0 document.
   */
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
    const composite = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/png"),
    );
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

  /** Persists library.json. */
  private async persist(): Promise<void> {
    await writeTextFile(this.root, INDEX_PATH, JSON.stringify(this.index, null, 2));
  }

  /**
   * Drops every folder cover pointing at `docId`.
   * Used when the document leaves the live library (trash / delete); not when
   * it merely changes folders under `ALLOW_CROSS_FOLDER_COVER`.
   */
  private forgetCover(docId: string): void {
    for (const folder of this.index.folders) {
      if (folder.coverDocId === docId) delete folder.coverDocId;
    }
  }

  /** Moves an abccan package directory by rewriting files (copy + remove). */
  private async relocatePackage(fromPath: string, toPath: string): Promise<void> {
    if (fromPath === toPath) return;
    const pack = await this.loadBundleAt(fromPath);
    if (pack?.kind === "v1") {
      // Copy the whole directory: v1 packages carry layer files that a
      // re-serialization would have to decode and re-encode.
      await this.copyPackageDir(fromPath, toPath);
    } else if (pack?.kind === "v0") {
      await writeAbccanV0(this.root, toPath, pack.pack);
    }
    await removeDir(this.root, fromPath);
  }

  /** Reads a package at an explicit path, preferring v1 over v0. */
  private async loadBundleAt(
    packagePath: string,
  ): Promise<
    | { kind: "v1"; pack: AbccanPackageV1 }
    | { kind: "v0"; pack: AbccanPackageV0; flat: true }
    | null
  > {
    const v1 = await readAbccanV1(this.root, packagePath);
    if (v1) return { kind: "v1", pack: v1 };
    const v0 = await readAbccanV0(this.root, packagePath);
    return v0 ? { kind: "v0", pack: v0, flat: true } : null;
  }

  /** Recursively copies one package directory into another path. */
  private async copyPackageDir(fromPath: string, toPath: string): Promise<void> {
    let source: FileSystemDirectoryHandle;
    try {
      source = await getDir(this.root, fromPath);
    } catch {
      return;
    }
    const target = await ensureDir(this.root, toPath);
    await copyDirectory(source, target);
  }
}

/** OPFS directory iteration; the DOM lib omits async iterables without a lib flag. */
type IterableDirectory = FileSystemDirectoryHandle & {
  entries(): AsyncIterableIterator<[string, FileSystemHandle]>;
};

/** Recursively copies files and subdirectories between OPFS handles. */
async function copyDirectory(
  source: FileSystemDirectoryHandle,
  target: FileSystemDirectoryHandle,
): Promise<void> {
  for await (const [name, handle] of (source as IterableDirectory).entries()) {
    if (handle.kind === "directory") {
      const child = await target.getDirectoryHandle(name, { create: true });
      await copyDirectory(handle as FileSystemDirectoryHandle, child);
      continue;
    }
    const file = await (handle as FileSystemFileHandle).getFile();
    const out = await target.getFileHandle(name, { create: true });
    const writable = await out.createWritable();
    await writable.write(file);
    await writable.close();
  }
}
