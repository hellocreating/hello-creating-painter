//! Gallery library index for Hello Creating! Painter.
//!
//! Target responsibilities (方针 §6): Library Root, folder tree, recent list,
//! trash semantics, and thumbnail metadata. Document bytes stay in `hcp-file`.
//!
//! Web transitional implementation: TypeScript package `@hcp/gallery` (OPFS).
//! This crate is a placeholder until WASM / native shells share one index format.

#![forbid(unsafe_code)]

/// Index schema version mirrored by the Web OPFS `library.json`.
pub const LIBRARY_INDEX_VERSION: u32 = 1;

/// Optional per-folder cover field (`folders[i].coverDocId`): a live document id
/// used as the folder chip thumbnail. Default Web policy requires the doc to
/// live in that folder; set `ALLOW_CROSS_FOLDER_COVER` in `@hcp/gallery` to
/// allow any live document. Cleared on trash/delete (and on move when
/// cross-folder is off); the Web library owns that invariant today.
pub const FOLDER_COVER_FIELD: &str = "coverDocId";

/// Reserved folder id for the recycle bin (not a user-created folder).
pub const TRASH_FOLDER_ID: &str = "trash";

/// Default folder id created on first library open.
pub const DEFAULT_FOLDER_ID: &str = "f_default";
