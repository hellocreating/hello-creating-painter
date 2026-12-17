// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! `.abccan` v0 and v1 as a relative-path → bytes table.
//!
//! `document` bytes and PNG bytes are copied as-is. This module never parses
//! strokes and never reserializes the document body.

use std::collections::BTreeMap;

use serde_json::{json, Value};

use crate::gzip::{gunzip_bytes, gzip_bytes, GZIP_THRESHOLD};

pub const ABCCAN_FORMAT_ID: &str = "abccan";
pub const ABCCAN_V0: u32 = 0;
pub const ABCCAN_V1: u32 = 1;
const DOCUMENT_PLAIN: &str = "document.json";
const DOCUMENT_GZIP: &str = "document.json.gz";

/// One file inside a package directory. `path` is relative and uses `/`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MemFile {
    pub path: String,
    pub bytes: Vec<u8>,
}

/// Files produced by an encoder, plus a sibling path the shell should delete.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EncodedPackage {
    pub files: Vec<MemFile>,
    pub remove: Option<String>,
}

/// Decoded v1 body. `document` is the exact uncompressed byte string.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DecodedV1 {
    pub manifest: Vec<u8>,
    pub document: Vec<u8>,
    pub composite: Option<Vec<u8>>,
    pub thumb: Option<Vec<u8>>,
}

/// Decoded v0 body. All three files are required.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DecodedV0 {
    pub manifest: Vec<u8>,
    pub composite: Vec<u8>,
    pub thumb: Vec<u8>,
}

/// Layer preview the shell already decoded. The path `layers/{id}.png` is chosen here.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LayerPng {
    pub id: String,
    pub bytes: Vec<u8>,
}

/// Places a v0 package: `manifest.json`, `composite.png`, `thumb.png`.
pub fn encode_v0(manifest: &[u8], composite: &[u8], thumb: &[u8]) -> Result<EncodedPackage, String> {
    require_manifest(manifest, 0)?;
    Ok(EncodedPackage {
        files: vec![
            MemFile { path: "manifest.json".to_string(), bytes: manifest.to_vec() },
            MemFile { path: "composite.png".to_string(), bytes: composite.to_vec() },
            MemFile { path: "thumb.png".to_string(), bytes: thumb.to_vec() },
        ],
        remove: None,
    })
}

/// Reads a v0 package. Incomplete or wrong-version tables return an error.
pub fn decode_v0(files: &[MemFile]) -> Result<DecodedV0, String> {
    let manifest = required(files, "manifest.json")?;
    require_manifest(&manifest, 0)?;
    Ok(DecodedV0 {
        manifest,
        composite: required(files, "composite.png")?,
        thumb: required(files, "thumb.png")?,
    })
}

/// Places a v1 package. The document bytes are gzipped only past `GZIP_THRESHOLD`.
///
/// `draft` omits previews. Layer PNGs are stored at `layers/{id}.png` and listed
/// on the manifest; the document body itself is not rewritten.
pub fn encode_v1(
    manifest: &[u8],
    document: &[u8],
    composite: Option<&[u8]>,
    thumb: Option<&[u8]>,
    layers: &[LayerPng],
    draft: bool,
) -> Result<EncodedPackage, String> {
    require_manifest(manifest, 1)?;
    let gzipped = document.len() >= GZIP_THRESHOLD;
    let document_name = if gzipped { DOCUMENT_GZIP } else { DOCUMENT_PLAIN };
    let document_bytes = if gzipped { gzip_bytes(document)? } else { document.to_vec() };
    let mut value: Value = serde_json::from_slice(manifest).map_err(|err| err.to_string())?;
    {
        let object = value.as_object_mut().ok_or("manifest 不是对象")?;
        object.insert("documentFile".to_string(), json!(document_name));
        if !draft {
            let layer_names: Vec<String> = layers
                .iter()
                .filter_map(|layer| layer_path(&layer.id))
                .filter_map(|path| path.rsplit('/').next().map(str::to_string))
                .collect();
            if !layer_names.is_empty() {
                object.insert("layerFiles".to_string(), json!(layer_names));
            }
        }
    }
    let mut files = vec![MemFile {
        path: document_name.to_string(),
        bytes: document_bytes,
    }];
    if !draft {
        for layer in layers {
            let Some(path) = layer_path(&layer.id) else {
                continue;
            };
            files.push(MemFile { path, bytes: layer.bytes.clone() });
        }
        if let Some(bytes) = composite {
            files.push(MemFile { path: "composite.png".to_string(), bytes: bytes.to_vec() });
        }
        if let Some(bytes) = thumb {
            files.push(MemFile { path: "thumb.png".to_string(), bytes: bytes.to_vec() });
        }
    }
    let manifest_bytes = serde_json::to_vec_pretty(&value).map_err(|err| err.to_string())?;
    files.insert(0, MemFile { path: "manifest.json".to_string(), bytes: manifest_bytes });
    Ok(EncodedPackage {
        files,
        remove: Some(if gzipped { DOCUMENT_PLAIN } else { DOCUMENT_GZIP }.to_string()),
    })
}

/// Reads a v1 package and returns the document bytes before gzip, unchanged.
pub fn decode_v1(files: &[MemFile]) -> Result<DecodedV1, String> {
    let manifest = required(files, "manifest.json")?;
    let value: Value = serde_json::from_slice(&manifest).map_err(|err| err.to_string())?;
    if value.get("format").and_then(Value::as_str) != Some(ABCCAN_FORMAT_ID) || value.get("version").and_then(Value::as_u64) != Some(1)
    {
        return Err("不是 abccan v1".to_string());
    }
    let name = value.get("documentFile").and_then(Value::as_str).unwrap_or(DOCUMENT_PLAIN);
    let stored = required(files, name)?;
    let document = if name.ends_with(".gz") { gunzip_bytes(&stored)? } else { stored };
    Ok(DecodedV1 {
        manifest,
        document,
        composite: optional(files, "composite.png"),
        thumb: optional(files, "thumb.png"),
    })
}

/// Looks up a relative path. Later duplicates win so a rewritten file replaces the old one.
pub fn file_map(files: &[MemFile]) -> BTreeMap<String, Vec<u8>> {
    files.iter().map(|file| (file.path.clone(), file.bytes.clone())).collect()
}

fn require_manifest(manifest: &[u8], version: u64) -> Result<(), String> {
    let value: Value = serde_json::from_slice(manifest).map_err(|err| err.to_string())?;
    if value.get("format").and_then(Value::as_str) != Some(ABCCAN_FORMAT_ID) {
        return Err("format 不是 abccan".to_string());
    }
    if value.get("version").and_then(Value::as_u64) != Some(version) {
        return Err(format!("不是 abccan v{version}"));
    }
    Ok(())
}

fn required(files: &[MemFile], path: &str) -> Result<Vec<u8>, String> {
    optional(files, path).ok_or_else(|| format!("缺少 {path}"))
}

fn optional(files: &[MemFile], path: &str) -> Option<Vec<u8>> {
    files.iter().rev().find(|file| file.path == path).map(|file| file.bytes.clone())
}

/// Rejects ids that could escape the package directory.
fn layer_path(id: &str) -> Option<String> {
    if id.is_empty() || id.contains('/') || id.contains('\\') || id.contains("..") {
        return None;
    }
    Some(format!("layers/{id}.png"))
}
