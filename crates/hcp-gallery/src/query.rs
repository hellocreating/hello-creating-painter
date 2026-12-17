// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Read-only views. Cover eligibility is applied here so callers never reimplement it.

use serde_json::{json, Value};

use crate::model::{folder_name_taken, resolve_folder_name, GalleryDocument, LibraryIndex};

/// Answers one query. `allow_cross_folder_cover` changes which covers count as present.
pub fn query_command(index: &LibraryIndex, query: &Value, allow_cross_folder_cover: bool) -> Value {
    let Some(op) = query.get("op").and_then(Value::as_str) else {
        return json!({ "ok": false, "error": "bad_command" });
    };
    match op {
        "listFolders" => json!({ "ok": true, "folders": index.folders }),
        "listDocuments" => {
            let folder_id = query.get("folderId").and_then(Value::as_str).unwrap_or("");
            json!({ "ok": true, "documents": list_documents(index, folder_id) })
        }
        "listTrash" => {
            let mut docs = index.trash.clone();
            sort_by_updated(&mut docs);
            json!({ "ok": true, "documents": docs })
        }
        "getDocument" => {
            let doc_id = query.get("docId").and_then(Value::as_str).unwrap_or("");
            json!({ "ok": true, "document": get_document(index, doc_id) })
        }
        "folderCover" => {
            let folder_id = query.get("folderId").and_then(Value::as_str).unwrap_or("");
            json!({
                "ok": true,
                "document": folder_cover(index, folder_id, allow_cross_folder_cover)
            })
        }
        "listCoverCandidates" => {
            let folder_id = query.get("folderId").and_then(Value::as_str).unwrap_or("");
            json!({
                "ok": true,
                "documents": list_cover_candidates(index, folder_id, allow_cross_folder_cover)
            })
        }
        "listRecent" => json!({ "ok": true, "documents": list_recent(index) }),
        "folderNameTaken" => {
            let name = query.get("name").and_then(Value::as_str).unwrap_or("");
            json!({
                "ok": true,
                "taken": folder_name_taken(index, name),
                "name": resolve_folder_name(name)
            })
        }
        _ => json!({ "ok": false, "error": "bad_command" }),
    }
}

/// Live documents in one folder, newest `updatedAt` first.
pub fn list_documents(index: &LibraryIndex, folder_id: &str) -> Vec<GalleryDocument> {
    let mut docs: Vec<GalleryDocument> = index
        .documents
        .iter()
        .filter(|doc| doc.folder_id == folder_id)
        .cloned()
        .collect();
    sort_by_updated(&mut docs);
    docs
}

/// Cover document, or `None` when the id is missing or not allowed in this folder.
pub fn folder_cover(
    index: &LibraryIndex,
    folder_id: &str,
    allow_cross_folder_cover: bool,
) -> Option<GalleryDocument> {
    let folder = index.folders.iter().find(|folder| folder.id == folder_id)?;
    let cover_id = folder.cover_doc_id.as_deref()?;
    let doc = index.documents.iter().find(|doc| doc.id == cover_id)?.clone();
    if !allow_cross_folder_cover && doc.folder_id != folder_id {
        return None;
    }
    Some(doc)
}

/// Documents the cover picker may offer. The switch selects this folder or the whole library.
pub fn list_cover_candidates(
    index: &LibraryIndex,
    folder_id: &str,
    allow_cross_folder_cover: bool,
) -> Vec<GalleryDocument> {
    if allow_cross_folder_cover {
        let mut docs = index.documents.clone();
        sort_by_updated(&mut docs);
        docs
    } else {
        list_documents(index, folder_id)
    }
}

/// Recent documents that are still in the live list, in stored order.
pub fn list_recent(index: &LibraryIndex) -> Vec<GalleryDocument> {
    index
        .recent
        .iter()
        .filter_map(|id| index.documents.iter().find(|doc| doc.id == *id).cloned())
        .collect()
}

/// Live row, otherwise the trash row with the same id.
pub fn get_document(index: &LibraryIndex, doc_id: &str) -> Option<GalleryDocument> {
    index
        .documents
        .iter()
        .chain(index.trash.iter())
        .find(|doc| doc.id == doc_id)
        .cloned()
}

fn sort_by_updated(docs: &mut [GalleryDocument]) {
    docs.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
}
