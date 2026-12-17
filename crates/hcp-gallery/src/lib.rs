// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Gallery index state machine.
//!
//! Folders, document rows, trash, recent list and covers live here. Package
//! bytes stay in `hcp-file`. This crate does not touch the clock, the disk,
//! WASM or a native UI toolkit. The shell passes `allow_cross_folder_cover`
//! and every timestamp.

#![forbid(unsafe_code)]

mod apply;
mod model;
mod query;

pub use apply::apply_command;
pub use model::{
    empty_index, folder_name_taken, load_index, resolve_folder_name, GalleryDocument,
    GalleryFolder, LibraryIndex, PathEffect, Transition, DEFAULT_FOLDER_ID, DEFAULT_FOLDER_NAME,
    FOLDER_COVER_FIELD, LIBRARY_INDEX_VERSION, RECENT_LIMIT, TRASH_FOLDER_ID, UNNAMED_FOLDER_NAME,
};
pub use query::{
    folder_cover, get_document, list_cover_candidates, list_documents, list_recent, query_command,
};

/// Loads `library.json` text into the canonical index JSON the shell stores.
pub fn load_index_json(raw: &str, now: &str) -> String {
    serde_json::to_string(&load_index(raw, now)).unwrap_or_else(|_| "{}".to_string())
}

/// Runs a command. Both `hcp-wasm` and `hcp-ffi` call this and do not reimplement it.
pub fn apply_json(index_json: &str, command_json: &str, allow_cross_folder_cover: bool) -> String {
    let index = match serde_json::from_str::<LibraryIndex>(index_json) {
        Ok(index) => index,
        Err(_) => return error_json("bad_index"),
    };
    let command = match serde_json::from_str::<serde_json::Value>(command_json) {
        Ok(command) => command,
        Err(_) => return error_json("bad_command"),
    };
    let transition = apply_command(&index, &command, allow_cross_folder_cover);
    serde_json::to_string(&transition).unwrap_or_else(|_| error_json("bad_index"))
}

/// Runs a query. Cover rules stay on this side of the ABI.
pub fn query_json(index_json: &str, query_json: &str, allow_cross_folder_cover: bool) -> String {
    let index = match serde_json::from_str::<LibraryIndex>(index_json) {
        Ok(index) => index,
        Err(_) => return serde_json::json!({ "ok": false, "error": "bad_index" }).to_string(),
    };
    let query = match serde_json::from_str::<serde_json::Value>(query_json) {
        Ok(query) => query,
        Err(_) => return serde_json::json!({ "ok": false, "error": "bad_command" }).to_string(),
    };
    query_command(&index, &query, allow_cross_folder_cover).to_string()
}

fn error_json(error: &str) -> String {
    serde_json::json!({
        "index": empty_index(""),
        "effects": [],
        "error": error
    })
    .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    fn load(raw: &str) -> Value {
        serde_json::from_str(&load_index_json(raw, "t0")).unwrap()
    }

    fn apply(index: &Value, command: Value, allow: bool) -> Value {
        serde_json::from_str(&apply_json(&index.to_string(), &command.to_string(), allow)).unwrap()
    }

    fn query(index: &Value, query: Value, allow: bool) -> Value {
        serde_json::from_str(&query_json(&index.to_string(), &query.to_string(), allow)).unwrap()
    }

    fn index_of(transition: &Value) -> Value {
        transition["index"].clone()
    }

    fn cover_id(index: &Value, folder_id: &str) -> Option<String> {
        index["folders"]
            .as_array()
            .unwrap()
            .iter()
            .find(|folder| folder["id"] == folder_id)
            .and_then(|folder| folder["coverDocId"].as_str().map(str::to_string))
    }

    #[test]
    fn create_folder_and_reject_duplicate_names() {
        let mut index = load("");
        let created = apply(
            &index,
            json!({"op":"createFolder","id":"f_a","name":"  速写  ","now":"t1"}),
            false,
        );
        assert!(created["error"].is_null());
        assert_eq!(created["folder"]["name"], "速写");
        index = index_of(&created);

        let blank = apply(
            &index,
            json!({"op":"createFolder","id":"f_b","name":"   ","now":"t2"}),
            false,
        );
        assert_eq!(blank["folder"]["name"], "未命名文件夹");
        index = index_of(&blank);

        let again = apply(
            &index,
            json!({"op":"createFolder","id":"f_c","name":"速写","now":"t3"}),
            false,
        );
        assert_eq!(again["error"], "duplicate_folder_name");
        assert_eq!(again["index"]["folders"].as_array().unwrap().len(), index["folders"].as_array().unwrap().len());

        let unnamed = apply(
            &index,
            json!({"op":"createFolder","id":"f_d","name":"","now":"t4"}),
            false,
        );
        assert_eq!(unnamed["error"], "duplicate_folder_name");
        assert_eq!(query(&index, json!({"op":"folderNameTaken","name":" 速写 "}), false)["taken"], true);
    }

    #[test]
    fn trash_clears_cover_and_recent() {
        let mut index = load("");
        index = index_of(&apply(
            &index,
            json!({"op":"createDocument","id":"d1","folderId":"f_default","title":"画","width":8,"height":8,"now":"t1"}),
            false,
        ));
        index = index_of(&apply(
            &index,
            json!({"op":"setCover","folderId":"f_default","docId":"d1"}),
            false,
        ));
        index = index_of(&apply(&index, json!({"op":"touchRecent","docId":"d1"}), false));
        let trashed = apply(
            &index,
            json!({"op":"moveToTrash","docIds":["d1"],"now":"t2"}),
            true,
        );
        index = index_of(&trashed);
        assert!(cover_id(&index, "f_default").is_none());
        assert!(index["recent"].as_array().unwrap().is_empty());
        assert!(trashed["effects"].as_array().unwrap().is_empty());
        assert!(query(&index, json!({"op":"folderCover","folderId":"f_default"}), true)["document"].is_null());
    }

    #[test]
    fn move_clears_cover_only_when_cross_folder_is_off() {
        let mut index = load("");
        index = index_of(&apply(
            &index,
            json!({"op":"createFolder","id":"f_b","name":"乙","now":"t1"}),
            false,
        ));
        index = index_of(&apply(
            &index,
            json!({"op":"createDocument","id":"d1","folderId":"f_default","title":"画","width":1,"height":1,"now":"t1"}),
            false,
        ));
        index = index_of(&apply(
            &index,
            json!({"op":"setCover","folderId":"f_default","docId":"d1"}),
            false,
        ));
        let moved = apply(
            &index,
            json!({"op":"moveDocuments","docIds":["d1"],"folderId":"f_b","now":"t2"}),
            false,
        );
        assert!(cover_id(&index_of(&moved), "f_default").is_none());
        assert!(moved["effects"].as_array().unwrap().is_empty());

        let kept = apply(
            &index,
            json!({"op":"moveDocuments","docIds":["d1"],"folderId":"f_b","now":"t2"}),
            true,
        );
        assert_eq!(cover_id(&index_of(&kept), "f_default").as_deref(), Some("d1"));
    }

    #[test]
    fn opening_keeps_the_cover() {
        let mut index = load("");
        index = index_of(&apply(
            &index,
            json!({"op":"createDocument","id":"d1","folderId":"f_default","title":"画","width":1,"height":1,"now":"t1"}),
            false,
        ));
        index = index_of(&apply(
            &index,
            json!({"op":"setCover","folderId":"f_default","docId":"d1"}),
            false,
        ));
        index = index_of(&apply(&index, json!({"op":"touchRecent","docId":"d1"}), false));
        let cover = query(&index, json!({"op":"folderCover","folderId":"f_default"}), false);
        assert_eq!(cover["document"]["id"], "d1");
        assert_eq!(cover_id(&index, "f_default").as_deref(), Some("d1"));
    }

    #[test]
    fn dirty_cover_reads_as_empty() {
        let index = json!({
            "version": 1,
            "folders": [
                {"id":"f_default","name":"全部作品","createdAt":"t0","coverDocId":"missing"},
                {"id":"f_b","name":"乙","createdAt":"t0","coverDocId":"d1"}
            ],
            "documents": [
                {"id":"d1","folderId":"f_default","title":"画","updatedAt":"t1","width":1,"height":1}
            ],
            "trash": [],
            "recent": []
        });
        assert!(query(&index, json!({"op":"folderCover","folderId":"f_default"}), false)["document"].is_null());
        assert!(query(&index, json!({"op":"folderCover","folderId":"f_b"}), false)["document"].is_null());
        assert_eq!(query(&index, json!({"op":"folderCover","folderId":"f_b"}), true)["document"]["id"], "d1");
    }

    #[test]
    fn recent_list_caps_at_twenty_four() {
        let mut index = load("");
        for n in 1..=25 {
            index = index_of(&apply(
                &index,
                json!({
                    "op":"createDocument",
                    "id": format!("d{n}"),
                    "folderId":"f_default",
                    "title": format!("画{n}"),
                    "width": 1,
                    "height": 1,
                    "now": format!("t{n:02}")
                }),
                false,
            ));
            index = index_of(&apply(
                &index,
                json!({"op":"touchRecent","docId": format!("d{n}")}),
                false,
            ));
        }
        let recent = query(&index, json!({"op":"listRecent"}), false);
        let docs = recent["documents"].as_array().unwrap();
        assert_eq!(docs.len(), 24);
        assert_eq!(docs[0]["id"], "d25");
        assert!(docs.iter().all(|doc| doc["id"] != "d1"));
        assert_eq!(index["recent"].as_array().unwrap().len(), 24);
    }

    #[test]
    fn emptying_trash_names_the_document_bytes() {
        let mut index = load("");
        index = index_of(&apply(
            &index,
            json!({"op":"createDocument","id":"d1","folderId":"f_default","title":"画","width":1,"height":1,"now":"t1"}),
            false,
        ));
        index = index_of(&apply(
            &index,
            json!({"op":"moveToTrash","docIds":["d1"],"now":"t2"}),
            false,
        ));
        let emptied = apply(&index, json!({"op":"emptyTrash"}), false);
        assert!(index_of(&emptied)["trash"].as_array().unwrap().is_empty());
        assert_eq!(emptied["effects"][0]["op"], "deleteBytes");
        assert_eq!(emptied["effects"][0]["documentId"], "d1");
    }

    #[test]
    fn default_folder_cannot_be_renamed() {
        let index = load("");
        let renamed = apply(
            &index,
            json!({"op":"renameFolder","folderId":"f_default","name":"别的"}),
            false,
        );
        assert_eq!(index_of(&renamed)["folders"][0]["name"], "全部作品");
    }
}
