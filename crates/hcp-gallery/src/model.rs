// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Index records stored in `library.json`. No clock and no filesystem.

use serde::{Deserialize, Serialize};

/// Index schema version written into `library.json`.
pub const LIBRARY_INDEX_VERSION: u32 = 1;

/// Optional per-folder cover field name (`coverDocId`).
pub const FOLDER_COVER_FIELD: &str = "coverDocId";

/// Reserved folder id for the recycle bin. Not a user-created folder.
pub const TRASH_FOLDER_ID: &str = "trash";

/// Folder created the first time a library is opened.
pub const DEFAULT_FOLDER_ID: &str = "f_default";

/// Display name of the default folder.
pub const DEFAULT_FOLDER_NAME: &str = "全部作品";

/// Name used when the caller submits a blank folder title.
pub const UNNAMED_FOLDER_NAME: &str = "未命名文件夹";

/// How many document ids the recent list keeps.
pub const RECENT_LIMIT: usize = 24;

/// One user folder. `cover_doc_id` points at a live document, not a copied image.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GalleryFolder {
    pub id: String,
    pub name: String,
    pub created_at: String,
    /// Live document used as the folder chip. Absent when the folder has no cover.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cover_doc_id: Option<String>,
}

/// One document row. Bytes live under `doc/{id}/…` in the shell, not in this struct.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GalleryDocument {
    pub id: String,
    pub folder_id: String,
    pub title: String,
    pub updated_at: String,
    pub width: u32,
    pub height: u32,
}

/// Whole library index. Trash is a separate list, not a folder row.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryIndex {
    pub version: u32,
    pub folders: Vec<GalleryFolder>,
    #[serde(default)]
    pub documents: Vec<GalleryDocument>,
    #[serde(default)]
    pub trash: Vec<GalleryDocument>,
    #[serde(default)]
    pub recent: Vec<String>,
}

/// What the shell must do to stored bytes after a successful command.
/// Moving between folders and the trash does not move bytes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum PathEffect {
    /// Delete `doc/{id}/psd`, `hcpcan`, `thumb`, and `draft/{id}`.
    DeleteBytes {
        #[serde(rename = "documentId")]
        document_id: String,
    },
}

/// Result of one index command. `error` is set when the index was left unchanged.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Transition {
    pub index: LibraryIndex,
    pub effects: Vec<PathEffect>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub folder: Option<GalleryFolder>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub document: Option<GalleryDocument>,
}

/// Builds the index a new library starts from, using the caller's timestamp.
pub fn empty_index(now: &str) -> LibraryIndex {
    LibraryIndex {
        version: LIBRARY_INDEX_VERSION,
        folders: vec![GalleryFolder {
            id: DEFAULT_FOLDER_ID.to_string(),
            name: DEFAULT_FOLDER_NAME.to_string(),
            created_at: now.to_string(),
            cover_doc_id: None,
        }],
        documents: Vec::new(),
        trash: Vec::new(),
        recent: Vec::new(),
    }
}

/// Parses `library.json`. A missing or unreadable file becomes an empty index.
pub fn load_index(raw: &str, now: &str) -> LibraryIndex {
    let mut index = serde_json::from_str::<LibraryIndex>(raw).ok().filter(|index| {
        index.version == LIBRARY_INDEX_VERSION && !index.folders.is_empty()
    });
    // Version mismatch and garbage both fall back to a fresh library.
    let Some(index) = index.as_mut() else {
        return empty_index(now);
    };
    if !index.folders.iter().any(|folder| folder.id == DEFAULT_FOLDER_ID) {
        index.folders.insert(
            0,
            GalleryFolder {
                id: DEFAULT_FOLDER_ID.to_string(),
                name: DEFAULT_FOLDER_NAME.to_string(),
                created_at: now.to_string(),
                cover_doc_id: None,
            },
        );
    }
    for folder in &mut index.folders {
        if folder.cover_doc_id.as_deref().is_some_and(str::is_empty) {
            folder.cover_doc_id = None;
        }
    }
    index.clone()
}

/// Blank titles become「未命名文件夹」. Comparison uses that resolved name.
pub fn resolve_folder_name(name: &str) -> String {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        UNNAMED_FOLDER_NAME.to_string()
    } else {
        trimmed.to_string()
    }
}

/// True when a folder already uses the name `create_folder` would store.
pub fn folder_name_taken(index: &LibraryIndex, name: &str) -> bool {
    let resolved = resolve_folder_name(name);
    index.folders.iter().any(|folder| folder.name == resolved)
}
