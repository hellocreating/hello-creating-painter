/**
 * Web gallery library (OPFS) — transitional stand-in for Rust hcp-gallery.
 */

export { makeThumbBlob, readAbccanV0, writeAbccanV0, type AbccanPackageV0 } from "./abccan-v0";
export {
  clearAbccanDir,
  readAbccanV1,
  writeAbccanV1,
  type AbccanDocumentV1,
  type AbccanLayerV1,
  type AbccanManifestV1,
  type AbccanPackageV1,
} from "./abccan-v1";
export {
  abcbruBlob,
  createAbcbruPackage,
  parseAbcbru,
  readAbcbruFile,
  serializeAbcbru,
  type AbcbruPackageV1,
} from "./abcbru";
export { ALLOW_CROSS_FOLDER_COVER } from "./features";
export { GalleryLibrary } from "./library";
export {
  DEFAULT_FOLDER_ID,
  LIBRARY_INDEX_VERSION,
  RECENT_LIMIT,
  TRASH_FOLDER_ID,
  type AbccanManifestV0,
  type GalleryDocument,
  type GalleryFolder,
  type LibraryIndex,
} from "./types";
