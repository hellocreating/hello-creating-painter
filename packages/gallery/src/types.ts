/**
 * Gallery index types for the Web OPFS library (aligns with future hcp-gallery).
 */

export const LIBRARY_INDEX_VERSION = 1;
export const TRASH_FOLDER_ID = "trash";
export const DEFAULT_FOLDER_ID = "f_default";
export const RECENT_LIMIT = 24;

export type GalleryFolder = {
  id: string;
  name: string;
  createdAt: string;
  /**
   * Live document id used as the folder's cover thumbnail (Sketchbook-style
   * album art). With `ALLOW_CROSS_FOLDER_COVER === false` (default) the doc
   * must live in this folder and is cleared when it leaves; with the flag on
   * any live document may be used and only trash/delete clears the cover.
   */
  coverDocId?: string;
};

export type GalleryDocument = {
  id: string;
  folderId: string;
  title: string;
  updatedAt: string;
  width: number;
  height: number;
  /** Relative OPFS path to the .abccan package directory. */
  abccanPath: string;
};

export type LibraryIndex = {
  version: number;
  folders: GalleryFolder[];
  documents: GalleryDocument[];
  trash: GalleryDocument[];
  recent: string[];
};

export type AbccanManifestV0 = {
  format: "abccan";
  version: 0;
  width: number;
  height: number;
  title: string;
  background: string;
  engineHint?: string;
  savedAt: string;
};
