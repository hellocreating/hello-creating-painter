// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Web gallery library. Rules live in `hcp-gallery` / `hcp-file`; this package
 * keeps the IndexedDB byte store and the wasm call.
 */

export {
  abcbruBlob,
  abcbruBlobAsync,
  createAbcbruPackage,
  createAbcbruPackageAsync,
  parseAbcbru,
  parseAbcbruAsync,
  readAbcbruFile,
  readAbcbruFileAsync,
  serializeAbcbru,
  serializeAbcbruAsync,
  type AbcbruPackageV1,
} from "./abcbru";
export { base64ToBytes, bytesToBase64 } from "./bytes";
export {
  applyGalleryAsync,
  createHcpcanDraft,
  createHcpcanDraftAsync,
  decodeAbcbruAsync,
  decodePackageV0Async,
  decodePackageV1Async,
  encodeAbcbruAsync,
  getGalleryNativeBackend,
  hcpcan,
  hcpcanAsync,
  initGalleryCore,
  isNativeGalleryShell,
  loadGalleryAsync,
  psdToHcpd,
  psdToHcpdAsync,
  putHcpcanAudioAssetBytes,
  putHcpcanAudioAssetBytesAsync,
  putHcpcanDocumentBytes,
  putHcpcanDocumentBytesAsync,
  readHcpcanAudioAssetBytes,
  readHcpcanAudioAssetBytesAsync,
  readHcpcanDocumentBytes,
  readHcpcanDocumentBytesAsync,
  readHcpcanManifest,
  readHcpcanManifestAsync,
  readHcpcanOpsBytes,
  readHcpcanOpsBytesAsync,
  registerGalleryNativeBackend,
  removeHcpcanAudioAssetBytes,
  removeHcpcanAudioAssetBytesAsync,
  type GalleryNativeBackendPort,
  type NativeAutosaveDraftResult,
  type NativeImportStoredResult,
  type NativeOpenMetaResult,
  type NativeSaveProjectResult,
} from "./core";
export { ALLOW_CROSS_FOLDER_COVER } from "./features";
export type {
  AbccanDocumentV1,
  AbccanLayerV1,
  AbccanManifestV1,
  AbccanPackageV0,
  AbccanPackageV1,
} from "./format";
export {
  GalleryLibrary,
  type DocumentOpenState,
  type HcpcanHistoryLine,
  type UndoChunkMeta,
} from "./library";
export {
  deletePlugin,
  listPlugins,
  savePlugin,
  type StoredPlugin,
} from "./plugin-store";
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
