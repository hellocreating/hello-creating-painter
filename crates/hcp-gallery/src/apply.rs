//! Index transitions. Each command takes a caller-supplied timestamp and returns path effects.

use serde_json::Value;

use crate::model::{
    folder_name_taken, resolve_folder_name, GalleryDocument, GalleryFolder, LibraryIndex,
    PathEffect, Transition, DEFAULT_FOLDER_ID, RECENT_LIMIT, TRASH_FOLDER_ID,
};

/// Applies one JSON command. `allow_cross_folder_cover` is the product switch from the shell.
pub fn apply_command(
    index: &LibraryIndex,
    command: &Value,
    allow_cross_folder_cover: bool,
) -> Transition {
    let Some(op) = command.get("op").and_then(Value::as_str) else {
        return reject(index, "bad_command");
    };
    match op {
        "createFolder" => create_folder(index, command),
        "renameFolder" => rename_folder(index, command),
        "setCover" => set_cover(index, command, allow_cross_folder_cover),
        "createDocument" => create_document(index, command),
        "updateDocument" => update_document(index, command),
        "moveToTrash" => move_to_trash(index, command),
        "restore" => restore(index, command),
        "deleteForever" => delete_forever(index, command),
        "emptyTrash" => {
            let ids: Vec<String> = index.trash.iter().map(|doc| doc.id.clone()).collect();
            delete_ids(index, &ids)
        }
        "moveDocuments" => move_documents(index, command, allow_cross_folder_cover),
        "touchRecent" => touch_recent(index, command),
        "clearRecent" => {
            let mut next = index.clone();
            next.recent.clear();
            ok(next, Vec::new(), None, None)
        }
        _ => reject(index, "bad_command"),
    }
}

/// Creates a folder. Duplicate resolved names leave the index unchanged.
fn create_folder(index: &LibraryIndex, command: &Value) -> Transition {
    let Some(id) = text(command, "id") else {
        return reject(index, "bad_command");
    };
    let Some(now) = text(command, "now") else {
        return reject(index, "bad_command");
    };
    let name = resolve_folder_name(command.get("name").and_then(Value::as_str).unwrap_or(""));
    if index.folders.iter().any(|folder| folder.name == name) || folder_name_taken(index, &name) {
        return reject(index, "duplicate_folder_name");
    }
    let folder = GalleryFolder {
        id,
        name,
        created_at: now,
        cover_doc_id: None,
    };
    let mut next = index.clone();
    next.folders.push(folder.clone());
    ok(next, Vec::new(), Some(folder), None)
}

/// Renames a user folder. The default folder and unknown ids are left as they are.
fn rename_folder(index: &LibraryIndex, command: &Value) -> Transition {
    let Some(folder_id) = text(command, "folderId") else {
        return reject(index, "bad_command");
    };
    if folder_id == DEFAULT_FOLDER_ID {
        return ok(index.clone(), Vec::new(), None, None);
    }
    let Some(name) = command.get("name").and_then(Value::as_str) else {
        return reject(index, "bad_command");
    };
    let trimmed = name.trim();
    let mut next = index.clone();
    let Some(folder) = next.folders.iter_mut().find(|folder| folder.id == folder_id) else {
        return ok(index.clone(), Vec::new(), None, None);
    };
    if !trimmed.is_empty() {
        folder.name = trimmed.to_string();
    }
    ok(next, Vec::new(), None, None)
}

/// Sets or clears a folder cover. Trash and, when the switch is off, other folders are refused.
fn set_cover(index: &LibraryIndex, command: &Value, allow_cross: bool) -> Transition {
    let Some(folder_id) = text(command, "folderId") else {
        return reject(index, "bad_command");
    };
    if !index.folders.iter().any(|folder| folder.id == folder_id) {
        return ok(index.clone(), Vec::new(), None, None);
    }
    let doc_id = command.get("docId").and_then(|value| match value {
        Value::Null => Some(None),
        Value::String(id) => Some(Some(id.clone())),
        _ => None,
    });
    let Some(doc_id) = doc_id else {
        return reject(index, "bad_command");
    };
    if let Some(id) = doc_id.as_deref() {
        let Some(doc) = index.documents.iter().find(|doc| doc.id == id) else {
            return ok(index.clone(), Vec::new(), None, None);
        };
        if !allow_cross && doc.folder_id != folder_id {
            return ok(index.clone(), Vec::new(), None, None);
        }
    }
    let mut next = index.clone();
    if let Some(folder) = next.folders.iter_mut().find(|folder| folder.id == folder_id) {
        folder.cover_doc_id = doc_id.filter(|id| !id.is_empty());
    }
    ok(next, Vec::new(), None, None)
}

/// Inserts a live document row. Unknown folders fall back to the default folder.
fn create_document(index: &LibraryIndex, command: &Value) -> Transition {
    let Some(id) = text(command, "id") else {
        return reject(index, "bad_command");
    };
    let Some(now) = text(command, "now") else {
        return reject(index, "bad_command");
    };
    let requested = command.get("folderId").and_then(Value::as_str).unwrap_or("");
    let folder_id = if index.folders.iter().any(|folder| folder.id == requested) {
        requested.to_string()
    } else {
        DEFAULT_FOLDER_ID.to_string()
    };
    let title = command
        .get("title")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    let title = if title.is_empty() { "未命名" } else { title };
    let width = command.get("width").and_then(Value::as_u64).unwrap_or(0) as u32;
    let height = command.get("height").and_then(Value::as_u64).unwrap_or(0) as u32;
    let doc = GalleryDocument {
        abccan_path: format!("folders/{folder_id}/{id}.abccan"),
        id,
        folder_id,
        title: title.to_string(),
        updated_at: now,
        width,
        height,
    };
    let mut next = index.clone();
    next.documents.push(doc.clone());
    ok(next, Vec::new(), None, Some(doc))
}

/// Updates a live document after a save and optionally records it as recent.
fn update_document(index: &LibraryIndex, command: &Value) -> Transition {
    let Some(doc_id) = text(command, "docId") else {
        return reject(index, "bad_command");
    };
    let Some(now) = text(command, "now") else {
        return reject(index, "bad_command");
    };
    if !index.documents.iter().any(|doc| doc.id == doc_id) {
        return reject(index, "document_not_found");
    }
    let title = command.get("title").and_then(Value::as_str).unwrap_or("").trim();
    let width = command.get("width").and_then(Value::as_u64).unwrap_or(0) as u32;
    let height = command.get("height").and_then(Value::as_u64).unwrap_or(0) as u32;
    let touch = command.get("touchRecent").and_then(Value::as_bool).unwrap_or(false);
    let mut next = index.clone();
    let doc = next.documents.iter_mut().find(|doc| doc.id == doc_id).expect("checked");
    if !title.is_empty() {
        doc.title = title.to_string();
    }
    doc.width = width;
    doc.height = height;
    doc.updated_at = now;
    let snapshot = doc.clone();
    if touch {
        push_recent(&mut next, &doc_id);
    }
    ok(next, Vec::new(), None, Some(snapshot))
}

/// Moves live documents into the trash, drops their covers, and asks the shell to move bytes.
fn move_to_trash(index: &LibraryIndex, command: &Value) -> Transition {
    let Some(now) = text(command, "now") else {
        return reject(index, "bad_command");
    };
    let Some(ids) = string_list(command, "docIds") else {
        return reject(index, "bad_command");
    };
    let mut next = index.clone();
    let mut effects = Vec::new();
    for id in ids {
        let Some(pos) = next.documents.iter().position(|doc| doc.id == id) else {
            continue;
        };
        let mut doc = next.documents.remove(pos);
        let trash_path = format!("trash/{}.abccan", doc.id);
        if doc.abccan_path != trash_path {
            effects.push(PathEffect::MovePackage {
                from: doc.abccan_path.clone(),
                to: trash_path.clone(),
            });
        }
        doc.abccan_path = trash_path;
        doc.folder_id = TRASH_FOLDER_ID.to_string();
        doc.updated_at = now.clone();
        next.trash.push(doc);
        next.recent.retain(|recent_id| recent_id != &id);
        forget_cover(&mut next, &id);
    }
    ok(next, effects, None, None)
}

/// Restores trash rows into a real folder and asks the shell to move the packages back.
fn restore(index: &LibraryIndex, command: &Value) -> Transition {
    let Some(now) = text(command, "now") else {
        return reject(index, "bad_command");
    };
    let Some(ids) = string_list(command, "docIds") else {
        return reject(index, "bad_command");
    };
    let requested = command.get("folderId").and_then(Value::as_str).unwrap_or("");
    let folder_id = if index.folders.iter().any(|folder| folder.id == requested) {
        requested.to_string()
    } else {
        DEFAULT_FOLDER_ID.to_string()
    };
    let mut next = index.clone();
    let mut effects = Vec::new();
    for id in ids {
        let Some(pos) = next.trash.iter().position(|doc| doc.id == id) else {
            continue;
        };
        let mut doc = next.trash.remove(pos);
        let live_path = format!("folders/{folder_id}/{}.abccan", doc.id);
        if doc.abccan_path != live_path {
            effects.push(PathEffect::MovePackage {
                from: doc.abccan_path.clone(),
                to: live_path.clone(),
            });
        }
        doc.abccan_path = live_path;
        doc.folder_id = folder_id.clone();
        doc.updated_at = now.clone();
        next.documents.push(doc);
    }
    ok(next, effects, None, None)
}

/// Permanently removes trash rows and asks the shell to delete their directories.
fn delete_forever(index: &LibraryIndex, command: &Value) -> Transition {
    let Some(ids) = string_list(command, "docIds") else {
        return reject(index, "bad_command");
    };
    delete_ids(index, &ids)
}

/// Deletes the given trash ids. Live documents are ignored.
fn delete_ids(index: &LibraryIndex, ids: &[String]) -> Transition {
    let mut next = index.clone();
    let mut effects = Vec::new();
    for id in ids {
        let Some(pos) = next.trash.iter().position(|doc| doc.id == *id) else {
            continue;
        };
        let doc = next.trash.remove(pos);
        effects.push(PathEffect::DeletePackage { path: doc.abccan_path });
        forget_cover(&mut next, id);
    }
    ok(next, effects, None, None)
}

/// Moves live documents between folders. Targeting trash delegates to `move_to_trash`.
fn move_documents(index: &LibraryIndex, command: &Value, allow_cross: bool) -> Transition {
    let Some(now) = text(command, "now") else {
        return reject(index, "bad_command");
    };
    let Some(ids) = string_list(command, "docIds") else {
        return reject(index, "bad_command");
    };
    let Some(target) = text(command, "folderId") else {
        return reject(index, "bad_command");
    };
    if target == TRASH_FOLDER_ID {
        return move_to_trash(
            index,
            &serde_json::json!({ "op": "moveToTrash", "docIds": ids, "now": now }),
        );
    }
    if !index.folders.iter().any(|folder| folder.id == target) {
        return ok(index.clone(), Vec::new(), None, None);
    }
    let mut next = index.clone();
    let mut effects = Vec::new();
    for id in ids {
        let Some(current) = next.documents.iter().find(|doc| doc.id == id) else {
            continue;
        };
        if current.folder_id == target {
            continue;
        }
        let next_path = format!("folders/{target}/{}.abccan", current.id);
        if current.abccan_path != next_path {
            effects.push(PathEffect::MovePackage {
                from: current.abccan_path.clone(),
                to: next_path.clone(),
            });
        }
        if let Some(doc) = next.documents.iter_mut().find(|doc| doc.id == id) {
            doc.abccan_path = next_path;
            doc.folder_id = target.clone();
            doc.updated_at = now.clone();
        }
        // Same-folder covers die when the document leaves. Cross-folder covers stay.
        if !allow_cross {
            forget_cover(&mut next, &id);
        }
    }
    ok(next, effects, None, None)
}

/// Puts a live document at the front of the recent list. Missing and trash ids do nothing.
fn touch_recent(index: &LibraryIndex, command: &Value) -> Transition {
    let Some(doc_id) = text(command, "docId") else {
        return reject(index, "bad_command");
    };
    if !index.documents.iter().any(|doc| doc.id == doc_id) {
        return ok(index.clone(), Vec::new(), None, None);
    }
    let mut next = index.clone();
    push_recent(&mut next, &doc_id);
    ok(next, Vec::new(), None, None)
}

/// Inserts `doc_id` at the front and keeps at most `RECENT_LIMIT` live-oriented ids.
fn push_recent(index: &mut LibraryIndex, doc_id: &str) {
    index.recent.retain(|id| id != doc_id);
    index.recent.insert(0, doc_id.to_string());
    index.recent.truncate(RECENT_LIMIT);
}

/// Clears every folder cover that points at `doc_id`.
fn forget_cover(index: &mut LibraryIndex, doc_id: &str) {
    for folder in &mut index.folders {
        if folder.cover_doc_id.as_deref() == Some(doc_id) {
            folder.cover_doc_id = None;
        }
    }
}

fn text(command: &Value, key: &str) -> Option<String> {
    command.get(key).and_then(Value::as_str).map(str::to_string).filter(|value| !value.is_empty())
}

fn string_list(command: &Value, key: &str) -> Option<Vec<String>> {
    command.get(key).and_then(Value::as_array).map(|items| {
        items.iter().filter_map(|item| item.as_str().map(str::to_string)).collect()
    })
}

fn ok(
    index: LibraryIndex,
    effects: Vec<PathEffect>,
    folder: Option<GalleryFolder>,
    document: Option<GalleryDocument>,
) -> Transition {
    Transition {
        index,
        effects,
        error: None,
        folder,
        document,
    }
}

fn reject(index: &LibraryIndex, error: &str) -> Transition {
    Transition {
        index: index.clone(),
        effects: Vec::new(),
        error: Some(error.to_string()),
        folder: None,
        document: None,
    }
}
