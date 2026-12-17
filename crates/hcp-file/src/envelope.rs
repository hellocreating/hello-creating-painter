// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! JSON envelopes shared by `hcp-ffi` and `hcp-wasm`.
//!
//! Binary fields travel as standard base64 so a single pointer/length buffer
//! can carry a whole package. The bytes underneath are still opaque.

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde_json::{json, Value};

use crate::abccan::{decode_v0, decode_v1, encode_v0, encode_v1, EncodedPackage, LayerPng, MemFile};
use crate::abcbru::{decode_abcbru, encode_abcbru};

/// Encodes a v0 package described by manifest text plus base64 PNGs.
pub fn encode_v0_json(request: &str) -> String {
    let value = match serde_json::from_str::<Value>(request) {
        Ok(value) => value,
        Err(err) => return fail(&err.to_string()),
    };
    let manifest = value.get("manifest").and_then(Value::as_str).unwrap_or("");
    let composite = match decode_field(&value, "compositeBase64") {
        Ok(bytes) => bytes,
        Err(err) => return fail(&err),
    };
    let thumb = match decode_field(&value, "thumbBase64") {
        Ok(bytes) => bytes,
        Err(err) => return fail(&err),
    };
    match encode_v0(manifest.as_bytes(), &composite, &thumb) {
        Ok(package) => package_json(&package),
        Err(err) => fail(&err),
    }
}

/// Decodes a v0 file table. `ok` is false when the table is not a v0 package.
pub fn decode_v0_json(request: &str) -> String {
    let files = match files_from_request(request) {
        Ok(files) => files,
        Err(err) => return fail(&err),
    };
    match decode_v0(&files) {
        Ok(decoded) => json!({
            "ok": true,
            "manifest": String::from_utf8_lossy(&decoded.manifest),
            "compositeBase64": STANDARD.encode(decoded.composite),
            "thumbBase64": STANDARD.encode(decoded.thumb)
        })
        .to_string(),
        Err(err) => fail(&err),
    }
}

/// Encodes a v1 package. `documentBase64` is stored byte-for-byte (or gzipped).
pub fn encode_v1_json(request: &str) -> String {
    let value = match serde_json::from_str::<Value>(request) {
        Ok(value) => value,
        Err(err) => return fail(&err.to_string()),
    };
    let manifest = value.get("manifest").and_then(Value::as_str).unwrap_or("");
    let document = match decode_field(&value, "documentBase64") {
        Ok(bytes) => bytes,
        Err(err) => return fail(&err),
    };
    let composite = match decode_optional(&value, "compositeBase64") {
        Ok(bytes) => bytes,
        Err(err) => return fail(&err),
    };
    let thumb = match decode_optional(&value, "thumbBase64") {
        Ok(bytes) => bytes,
        Err(err) => return fail(&err),
    };
    let layers = match layer_pngs(&value) {
        Ok(layers) => layers,
        Err(err) => return fail(&err),
    };
    let draft = value.get("draft").and_then(Value::as_bool).unwrap_or(false);
    match encode_v1(
        manifest.as_bytes(),
        &document,
        composite.as_deref(),
        thumb.as_deref(),
        &layers,
        draft,
    ) {
        Ok(package) => package_json(&package),
        Err(err) => fail(&err),
    }
}

/// Decodes a v1 file table. The document field is the uncompressed original bytes.
pub fn decode_v1_json(request: &str) -> String {
    let files = match files_from_request(request) {
        Ok(files) => files,
        Err(err) => return fail(&err),
    };
    match decode_v1(&files) {
        Ok(decoded) => json!({
            "ok": true,
            "manifest": String::from_utf8_lossy(&decoded.manifest),
            "documentBase64": STANDARD.encode(decoded.document),
            "compositeBase64": decoded.composite.as_ref().map(|bytes| STANDARD.encode(bytes)),
            "thumbBase64": decoded.thumb.as_ref().map(|bytes| STANDARD.encode(bytes))
        })
        .to_string(),
        Err(err) => fail(&err),
    }
}

/// Builds pretty `.abcbru` text from `{ "presets": [...], "name"?: "..." }`.
pub fn encode_abcbru_json(request: &str) -> String {
    let value = match serde_json::from_str::<Value>(request) {
        Ok(value) => value,
        Err(_) => return fail("文件不是有效的 JSON"),
    };
    let Some(presets) = value.get("presets").and_then(Value::as_array) else {
        return fail("笔刷包缺少 presets 数组");
    };
    let name = value.get("name").and_then(Value::as_str);
    match encode_abcbru(presets, name) {
        Ok(text) => json!({ "ok": true, "text": text }).to_string(),
        Err(err) => fail(&err),
    }
}

/// Validates `.abcbru` file text. `text` is the file itself, not an envelope.
pub fn decode_abcbru_json(text: &str) -> String {
    match decode_abcbru(text) {
        Ok(pretty) => json!({ "ok": true, "text": pretty }).to_string(),
        Err(err) => fail(&err),
    }
}

fn package_json(package: &EncodedPackage) -> String {
    let files: Vec<Value> = package
        .files
        .iter()
        .map(|file| json!({ "path": file.path, "base64": STANDARD.encode(&file.bytes) }))
        .collect();
    json!({ "ok": true, "files": files, "remove": package.remove }).to_string()
}

fn files_from_request(request: &str) -> Result<Vec<MemFile>, String> {
    let value: Value = serde_json::from_str(request).map_err(|err| err.to_string())?;
    let entries = value.get("files").and_then(Value::as_array).ok_or("缺少 files")?;
    entries
        .iter()
        .map(|entry| {
            let path = entry.get("path").and_then(Value::as_str).ok_or("文件缺少 path")?.to_string();
            let text = entry.get("base64").and_then(Value::as_str).ok_or("文件缺少 base64")?;
            let bytes = STANDARD.decode(text).map_err(|err| err.to_string())?;
            Ok(MemFile { path, bytes })
        })
        .collect()
}

fn layer_pngs(value: &Value) -> Result<Vec<LayerPng>, String> {
    let Some(entries) = value.get("layers").and_then(Value::as_array) else {
        return Ok(Vec::new());
    };
    entries
        .iter()
        .map(|entry| {
            let id = entry.get("id").and_then(Value::as_str).unwrap_or("").to_string();
            let text = entry.get("base64").and_then(Value::as_str).ok_or("图层缺少 base64")?;
            let bytes = STANDARD.decode(text).map_err(|err| err.to_string())?;
            Ok(LayerPng { id, bytes })
        })
        .collect()
}

fn decode_field(value: &Value, key: &str) -> Result<Vec<u8>, String> {
    let text = value.get(key).and_then(Value::as_str).ok_or_else(|| format!("缺少 {key}"))?;
    STANDARD.decode(text).map_err(|err| err.to_string())
}

fn decode_optional(value: &Value, key: &str) -> Result<Option<Vec<u8>>, String> {
    match value.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(_) => decode_field(value, key).map(Some),
    }
}

fn fail(error: &str) -> String {
    json!({ "ok": false, "error": error }).to_string()
}
