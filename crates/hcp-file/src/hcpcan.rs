// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

//! `.hcpcan` operation log.
//!
//! A zip of `manifest.json` (rewritten) and `ops.jsonl` (append-only).
//! Undo and redo change `head` and leave every existing line as it was.

use std::io::{Read, Write};

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use flate2::read::DeflateDecoder;
use flate2::write::DeflateEncoder;
use flate2::Compression;
use serde_json::{json, Value};

const MANIFEST_NAME: &str = "manifest.json";
const OPS_NAME: &str = "ops.jsonl";
/// Current document snapshot (HCPD bytes) rewritten on save.
const DOCUMENT_NAME: &str = "document.hcpd";
/// Directory prefix for optional embedded reference audio assets.
const AUDIO_PREFIX: &str = "audio/";
/// Plugin document data. Missing on files saved before plugins wrote this block.
const PLUGIN_DATA_NAME: &str = "plugin-data.json";

/// Builds a draft `.hcpcan` zip directly from raw `HCPD` bytes without base64/JSON
/// overhead, using fast deflate so autosave stays off the critical path.
pub fn create_draft_zip_bytes(
    document_id: &str,
    width: u32,
    height: u32,
    background: &str,
    saved_at: &str,
    head: u64,
    document: &[u8],
) -> Result<Vec<u8>, String> {
    if document_id.is_empty() {
        return Err("missing_documentId".to_string());
    }
    let mut manifest = json!({
        "format": "hcpcan",
        "version": 1,
        "documentId": document_id,
        "canvas": { "width": width, "height": height, "background": background },
        "head": head,
        "saved": { "rev": head, "docSha256": sha256_hex(document) }
    });
    if !saved_at.is_empty() {
        manifest["savedAt"] = json!(saved_at);
    }
    let plugin = plugin_data_for_save(Some(document), None);
    encode_zip_with_compression(
        &manifest.to_string(),
        OpsPayload::Plain(b""),
        Some(document),
        &[],
        plugin.as_deref(),
        Compression::fast(),
    )
}

/// Binary project save: updates `manifest.json` + replaces `document.hcpd` with fast deflate
/// while either packing `ops_override` (live `ops.jsonl` bytes) or copying any existing `ops.jsonl`
/// member verbatim (no base64, no inflating old `document.hcpd`).
/// Returns `(zip_bytes, doc_sha256)`.
#[allow(clippy::too_many_arguments)]
pub fn put_document_bytes(
    existing_zip: &[u8],
    document_id: &str,
    width: u32,
    height: u32,
    background: &str,
    saved_at: &str,
    head_override: Option<u64>,
    ops_override: Option<&[u8]>,
    document: &[u8],
) -> Result<(Vec<u8>, String), String> {
    if document_id.is_empty() {
        return Err("missing_documentId".to_string());
    }
    let (mut manifest, raw_ops, raw_audio) = if existing_zip.is_empty() {
        (
            json!({
                "format": "hcpcan",
                "version": 1,
                "documentId": document_id,
                "canvas": { "width": width, "height": height, "background": background },
                "head": head_override.unwrap_or(0)
            }),
            None,
            Vec::new(),
        )
    } else {
        let members = scan_zip_members(existing_zip)?;
        let manifest_raw = members.manifest.ok_or_else(|| "missing_manifest".to_string())?;
        let manifest_bytes = inflate(manifest_raw.method, manifest_raw.stored, manifest_raw.uncomp_size)?;
        let manifest_text = String::from_utf8(manifest_bytes).map_err(|err| err.to_string())?;
        let manifest = serde_json::from_str::<Value>(&manifest_text).map_err(|err| err.to_string())?;
        (manifest, members.ops, members.audio)
    };

    let head = head_override.unwrap_or_else(|| manifest.get("head").and_then(Value::as_u64).unwrap_or(0));
    let hash = sha256_hex(document);
    manifest["format"] = json!("hcpcan");
    manifest["version"] = json!(1);
    manifest["documentId"] = json!(document_id);
    manifest["canvas"] = json!({ "width": width, "height": height, "background": background });
    manifest["head"] = json!(head);
    manifest["saved"] = json!({ "rev": head, "docSha256": hash });
    if !saved_at.is_empty() {
        manifest["savedAt"] = json!(saved_at);
    }

    let ops_payload = match ops_override {
        Some(ops) if !ops.is_empty() => OpsPayload::Plain(ops),
        _ => match raw_ops {
            Some(raw) => OpsPayload::Raw(raw),
            None => OpsPayload::Plain(b""),
        },
    };
    let audio_payloads: Vec<AudioPayload<'_>> = raw_audio
        .into_iter()
        .map(|(name, raw)| AudioPayload::Raw(name, raw))
        .collect();
    let previous = if existing_zip.is_empty() { None } else { Some(existing_zip) };
    let plugin = plugin_data_for_save(Some(document), previous);
    let zip = encode_zip_with_compression(
        &manifest.to_string(),
        ops_payload,
        Some(document),
        &audio_payloads,
        plugin.as_deref(),
        Compression::fast(),
    )?;
    Ok((zip, hash))
}

/// Reads `plugin-data.json`. Archives without that member return `{}`.
pub fn read_plugin_data_bytes(zip: &[u8]) -> Result<Vec<u8>, String> {
    let members = scan_zip_members(zip)?;
    let Some(raw) = members.plugin_data else {
        return Ok(b"{}".to_vec());
    };
    inflate(raw.method, raw.stored, raw.uncomp_size)
}

/// Extracts and inflates ONLY `document.hcpd` from a `.hcpcan` archive.
pub fn read_document_bytes(zip: &[u8]) -> Result<Vec<u8>, String> {
    let members = scan_zip_members(zip)?;
    let doc = members.document.ok_or_else(|| "missing_document".to_string())?;
    inflate(doc.method, doc.stored, doc.uncomp_size)
}

/// Extracts and inflates ONLY `ops.jsonl` from a `.hcpcan` archive (`Ok(empty)` if absent).
pub fn read_ops_bytes(zip: &[u8]) -> Result<Vec<u8>, String> {
    let members = scan_zip_members(zip)?;
    let Some(ops) = members.ops else {
        return Ok(Vec::new());
    };
    inflate(ops.method, ops.stored, ops.uncomp_size)
}

/// Extracts and inflates ONLY `manifest.json` from a `.hcpcan` archive.
pub fn read_manifest_json(zip: &[u8]) -> Result<String, String> {
    let members = scan_zip_members(zip)?;
    let manifest = members.manifest.ok_or_else(|| "missing_manifest".to_string())?;
    let bytes = inflate(manifest.method, manifest.stored, manifest.uncomp_size)?;
    String::from_utf8(bytes).map_err(|err| err.to_string())
}

/// Validates an embedded reference audio path under `audio/<name>`.
fn validate_audio_path(asset_path: &str) -> Result<&str, String> {
    if !asset_path.starts_with(AUDIO_PREFIX) || asset_path.len() <= AUDIO_PREFIX.len() {
        return Err("bad_audio_path".to_string());
    }
    let tail = &asset_path[AUDIO_PREFIX.len()..];
    if tail.contains('/') || tail.contains('\\') || tail.contains("..") {
        return Err("bad_audio_path".to_string());
    }
    Ok(asset_path)
}

/// Replaces any `audio/*` member in a `.hcpcan` archive with a single reference audio asset.
/// Keeps `manifest.json`, `ops.jsonl`, and `document.hcpd` verbatim without re-inflating them.
pub fn put_audio_asset_bytes(existing_zip: &[u8], asset_path: &str, bytes: &[u8]) -> Result<Vec<u8>, String> {
    let path = validate_audio_path(asset_path)?;
    let members = scan_zip_members(existing_zip)?;
    let manifest_raw = members.manifest.ok_or_else(|| "missing_manifest".to_string())?;
    let manifest_bytes = inflate(manifest_raw.method, manifest_raw.stored, manifest_raw.uncomp_size)?;
    let manifest_text = String::from_utf8(manifest_bytes).map_err(|err| err.to_string())?;
    let ops_payload = match members.ops {
        Some(raw) => OpsPayload::Raw(raw),
        None => OpsPayload::Plain(b""),
    };
    let doc_payload = members.document.map(DocPayload::Raw);
    let plugin = read_plugin_data_bytes(existing_zip).ok();
    encode_zip_raw_doc(
        &manifest_text,
        ops_payload,
        doc_payload,
        &[AudioPayload::Plain(path, bytes)],
        plugin.as_deref(),
        Compression::fast(),
    )
}

/// Removes all `audio/*` members from a `.hcpcan` archive while keeping other members verbatim.
pub fn remove_audio_asset_bytes(existing_zip: &[u8]) -> Result<Vec<u8>, String> {
    let members = scan_zip_members(existing_zip)?;
    let manifest_raw = members.manifest.ok_or_else(|| "missing_manifest".to_string())?;
    let manifest_bytes = inflate(manifest_raw.method, manifest_raw.stored, manifest_raw.uncomp_size)?;
    let manifest_text = String::from_utf8(manifest_bytes).map_err(|err| err.to_string())?;
    let ops_payload = match members.ops {
        Some(raw) => OpsPayload::Raw(raw),
        None => OpsPayload::Plain(b""),
    };
    let doc_payload = members.document.map(DocPayload::Raw);
    let plugin = read_plugin_data_bytes(existing_zip).ok();
    encode_zip_raw_doc(&manifest_text, ops_payload, doc_payload, &[], plugin.as_deref(), Compression::fast())
}

/// Reads an optional `audio/*` member from a `.hcpcan` archive.
/// If `asset_path` is `None`, returns the first `audio/*` entry if one exists.
pub fn read_audio_asset_bytes(
    zip: &[u8],
    asset_path: Option<&str>,
) -> Result<Option<(String, Vec<u8>)>, String> {
    let members = scan_zip_members(zip)?;
    let found = match asset_path {
        Some(path) => members.audio.into_iter().find(|(name, _)| *name == path),
        None => members.audio.into_iter().next(),
    };
    let Some((name, raw)) = found else {
        return Ok(None);
    };
    let bytes = inflate(raw.method, raw.stored, raw.uncomp_size)?;
    Ok(Some((name.to_string(), bytes)))
}

/// Runs one history command and returns a JSON envelope. `zipBase64` is the new archive.
pub fn hcpcan_json(request: &str) -> String {
    let value = match serde_json::from_str::<Value>(request) {
        Ok(value) => value,
        Err(err) => return fail(&err.to_string()),
    };
    let op = value.get("op").and_then(Value::as_str).unwrap_or("");
    let result = match op {
        "create" => create_archive(&value),
        "append" => append_archive(&value),
        "step" => step_archive(&value),
        "read" => read_archive(&value),
        "putDocument" => put_document(&value),
        _ => Err("bad_command".to_string()),
    };
    match result {
        Ok(body) => body.to_string(),
        Err(err) => fail(&err),
    }
}

/// Builds an empty log for one document. `head` starts at 0.
/// Optional `documentBase64` seeds `document.hcpd` for the first save.
fn create_archive(value: &Value) -> Result<Value, String> {
    let document_id = text(value, "documentId")?;
    let width = value.get("width").and_then(Value::as_u64).unwrap_or(0);
    let height = value.get("height").and_then(Value::as_u64).unwrap_or(0);
    let background = value.get("background").and_then(Value::as_str).unwrap_or("#ffffff");
    let document = optional_document(value)?;
    let mut manifest = json!({
        "format": "hcpcan",
        "version": 1,
        "documentId": document_id,
        "canvas": { "width": width, "height": height, "background": background },
        "head": 0
    });
    if let Some(ref bytes) = document {
        manifest["saved"] = json!({ "rev": 0, "docSha256": sha256_hex(bytes) });
    }
    let plugin = plugin_data_for_save(document.as_deref(), None);
    let zip = encode_zip(&manifest.to_string(), b"", document.as_deref(), plugin.as_deref())?;
    Ok(json!({
        "ok": true,
        "zipBase64": STANDARD.encode(zip),
        "head": 0
    }))
}

/// Appends one line. Previous `ops.jsonl` bytes stay a prefix of the new file.
/// Optional `documentBase64` replaces `document.hcpd` (typical on checkpoint/save).
fn append_archive(value: &Value) -> Result<Value, String> {
    let zip = decode_field(value, "zipBase64")?;
    let (manifest_text, ops, existing_doc) = decode_zip(&zip)?;
    let mut manifest = serde_json::from_str::<Value>(&manifest_text).map_err(|err| err.to_string())?;
    let kind = text(value, "kind")?;
    if kind != "stroke" && kind != "layer" && kind != "checkpoint" {
        return Err("bad_kind".to_string());
    }
    let mut payload = value.get("payload").cloned().unwrap_or_else(|| json!({}));
    let timelapse = value.get("timelapse").and_then(Value::as_bool).unwrap_or(false);
    let head = manifest.get("head").and_then(Value::as_u64).unwrap_or(0);
    let rev = max_rev(&ops) + 1;
    let document = match optional_document(value)? {
        Some(bytes) => Some(bytes),
        None => existing_doc,
    };
    if kind == "checkpoint" {
        if let Some(ref bytes) = document {
            let hash = sha256_hex(bytes);
            if payload.get("docSha256").is_none() && payload.get("psdSha256").is_none() {
                payload["docSha256"] = json!(hash);
            }
            let hash = payload
                .get("docSha256")
                .or_else(|| payload.get("psdSha256"))
                .and_then(Value::as_str)
                .unwrap_or(&hash)
                .to_string();
            manifest["saved"] = json!({ "rev": rev, "docSha256": hash });
        } else {
            let hash = payload
                .get("docSha256")
                .or_else(|| payload.get("psdSha256"))
                .and_then(Value::as_str)
                .unwrap_or("");
            manifest["saved"] = json!({ "rev": rev, "docSha256": hash });
        }
    }
    let line = json!({
        "rev": rev,
        "parent": head,
        "kind": kind,
        "timelapse": timelapse,
        "payload": payload
    });
    let mut next_ops = ops.clone();
    if !next_ops.is_empty() && !next_ops.ends_with(b"\n") {
        next_ops.push(b'\n');
    }
    next_ops.extend(line.to_string().as_bytes());
    next_ops.push(b'\n');
    // The bytes that were already stored are still the leading bytes.
    if !next_ops.starts_with(&ops) {
        return Err("ops_rewritten".to_string());
    }
    manifest["head"] = json!(rev);
    let plugin = plugin_data_for_save(document.as_deref(), Some(&zip));
    let zip = encode_zip(&manifest.to_string(), &next_ops, document.as_deref(), plugin.as_deref())?;
    Ok(json!({
        "ok": true,
        "zipBase64": STANDARD.encode(zip),
        "head": rev,
        "rev": rev
    }))
}

/// Moves `head` to its parent (`direction` -1) or to the latest child (`direction` 1).
/// `ops.jsonl` and `document.hcpd` are copied through unchanged.
fn step_archive(value: &Value) -> Result<Value, String> {
    let zip = decode_field(value, "zipBase64")?;
    let (manifest_text, ops, document) = decode_zip(&zip)?;
    let mut manifest = serde_json::from_str::<Value>(&manifest_text).map_err(|err| err.to_string())?;
    let head = manifest.get("head").and_then(Value::as_u64).unwrap_or(0);
    let direction = value.get("direction").and_then(Value::as_i64).unwrap_or(0);
    let next = if direction < 0 {
        parent_of(&ops, head).unwrap_or(head)
    } else if direction > 0 {
        latest_child(&ops, head).unwrap_or(head)
    } else {
        head
    };
    manifest["head"] = json!(next);
    let plugin = plugin_data_for_save(document.as_deref(), Some(&zip));
    let zip = encode_zip(&manifest.to_string(), &ops, document.as_deref(), plugin.as_deref())?;
    let (_again, ops_again, _) = decode_zip(&zip)?;
    if ops_again != ops {
        return Err("ops_rewritten".to_string());
    }
    Ok(json!({
        "ok": true,
        "zipBase64": STANDARD.encode(zip),
        "head": next
    }))
}

/// Returns the manifest text, raw `ops.jsonl`, and optional `document.hcpd`.
fn read_archive(value: &Value) -> Result<Value, String> {
    let zip = decode_field(value, "zipBase64")?;
    let (manifest_text, ops, document) = decode_zip(&zip)?;
    let manifest = serde_json::from_str::<Value>(&manifest_text).map_err(|err| err.to_string())?;
    let head = manifest.get("head").and_then(Value::as_u64).unwrap_or(0);
    let mut body = json!({
        "ok": true,
        "manifest": manifest_text,
        "ops": String::from_utf8_lossy(&ops),
        "head": head
    });
    if let Some(bytes) = document {
        body["documentBase64"] = json!(STANDARD.encode(bytes));
    }
    Ok(body)
}

/// Rewrites `document.hcpd` without appending an op or inflating the previous snapshot.
fn put_document(value: &Value) -> Result<Value, String> {
    let zip = decode_field(value, "zipBase64")?;
    let members = scan_zip_members(&zip)?;
    let manifest_raw = members.manifest.ok_or_else(|| "missing_manifest".to_string())?;
    let manifest_bytes = inflate(manifest_raw.method, manifest_raw.stored, manifest_raw.uncomp_size)?;
    let manifest_text = String::from_utf8(manifest_bytes).map_err(|err| err.to_string())?;
    let mut manifest = serde_json::from_str::<Value>(&manifest_text).map_err(|err| err.to_string())?;
    let document = optional_document(value)?.ok_or_else(|| "missing_documentBase64".to_string())?;
    let head = manifest.get("head").and_then(Value::as_u64).unwrap_or(0);
    let hash = sha256_hex(&document);
    manifest["saved"] = json!({ "rev": head, "docSha256": hash });
    let ops_payload = match members.ops {
        Some(raw) => OpsPayload::Raw(raw),
        None => OpsPayload::Plain(b""),
    };
    let audio_payloads: Vec<AudioPayload<'_>> = members
        .audio
        .into_iter()
        .map(|(name, raw)| AudioPayload::Raw(name, raw))
        .collect();
    let plugin = plugin_data_for_save(Some(&document), Some(&zip));
    let zip = encode_zip_with_compression(
        &manifest.to_string(),
        ops_payload,
        Some(&document),
        &audio_payloads,
        plugin.as_deref(),
        Compression::fast(),
    )?;
    Ok(json!({
        "ok": true,
        "zipBase64": STANDARD.encode(zip),
        "head": head,
        "docSha256": hash
    }))
}

/// Highest `rev` in the log. Unreadable lines are ignored and left in place.
fn max_rev(ops: &[u8]) -> u64 {
    let text = String::from_utf8_lossy(ops);
    text.lines()
        .filter_map(|line| serde_json::from_str::<Value>(line).ok())
        .filter_map(|line| line.get("rev").and_then(Value::as_u64))
        .max()
        .unwrap_or(0)
}

/// Parent rev of the line whose `rev` is `head`.
fn parent_of(ops: &[u8], head: u64) -> Option<u64> {
    if head == 0 {
        return None;
    }
    let text = String::from_utf8_lossy(ops);
    for line in text.lines() {
        let Ok(value) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        if value.get("rev").and_then(Value::as_u64) == Some(head) {
            return Some(value.get("parent").and_then(Value::as_u64).unwrap_or(0));
        }
    }
    None
}

/// Newest line that names `head` as its parent. That is the redo target.
fn latest_child(ops: &[u8], head: u64) -> Option<u64> {
    let text = String::from_utf8_lossy(ops);
    let mut best: Option<u64> = None;
    for line in text.lines() {
        let Ok(value) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        if value.get("parent").and_then(Value::as_u64) != Some(head) {
            continue;
        }
        let Some(rev) = value.get("rev").and_then(Value::as_u64) else {
            continue;
        };
        if best.is_none_or(|current| rev > current) {
            best = Some(rev);
        }
    }
    best
}

fn text(value: &Value, key: &str) -> Result<String, String> {
    value
        .get(key)
        .and_then(Value::as_str)
        .filter(|text| !text.is_empty())
        .map(str::to_string)
        .ok_or_else(|| format!("missing_{key}"))
}

fn decode_field(value: &Value, key: &str) -> Result<Vec<u8>, String> {
    let text = value.get(key).and_then(Value::as_str).ok_or_else(|| format!("missing_{key}"))?;
    STANDARD.decode(text).map_err(|err| err.to_string())
}

/// Optional `documentBase64` field for HCPD snapshot bytes.
fn optional_document(value: &Value) -> Result<Option<Vec<u8>>, String> {
    match value.get("documentBase64").and_then(Value::as_str) {
        Some(text) if !text.is_empty() => STANDARD.decode(text).map(Some).map_err(|err| err.to_string()),
        _ => Ok(None),
    }
}

/// Hex SHA-256 of document bytes for `manifest.saved.docSha256`.
fn sha256_hex(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(bytes);
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn fail(error: &str) -> String {
    json!({ "ok": false, "error": error }).to_string()
}

/// Raw zip member slice captured without inflating.
struct RawMember<'a> {
    method: u16,
    crc: u32,
    uncomp_size: usize,
    stored: &'a [u8],
}

/// Locators for known `.hcpcan` members inside a zip slice.
struct ScannedMembers<'a> {
    manifest: Option<RawMember<'a>>,
    ops: Option<RawMember<'a>>,
    document: Option<RawMember<'a>>,
    audio: Vec<(&'a str, RawMember<'a>)>,
    plugin_data: Option<RawMember<'a>>,
}

/// Either uncompressed `ops.jsonl` bytes to deflate, or an existing zip member copied verbatim.
enum OpsPayload<'a> {
    Plain(&'a [u8]),
    Raw(RawMember<'a>),
}

/// Either uncompressed `document.hcpd` bytes or an existing zip member copied verbatim.
enum DocPayload<'a> {
    Plain(&'a [u8]),
    Raw(RawMember<'a>),
}

/// Either an uncompressed `audio/*` asset or an existing zip member copied verbatim.
enum AudioPayload<'a> {
    Plain(&'a str, &'a [u8]),
    Raw(&'a str, RawMember<'a>),
}

/// Writes manifest, ops, and optional document snapshot. `ops` keeps its newlines.
fn encode_zip(manifest: &str, ops: &[u8], document: Option<&[u8]>, plugin_data: Option<&[u8]>) -> Result<Vec<u8>, String> {
    encode_zip_with_compression(manifest, OpsPayload::Plain(ops), document, &[], plugin_data, Compression::fast())
}

/// Plugin data to store beside a snapshot. Real HCPD supplies it; older or foreign bytes keep the previous block.
fn plugin_data_for_save(document: Option<&[u8]>, previous_zip: Option<&[u8]>) -> Option<Vec<u8>> {
    if let Some(bytes) = document {
        if let Some(json) = hcp_document::plugin_data_json_from_snapshot(bytes) {
            return Some(json.into_bytes());
        }
    }
    let zip = previous_zip?;
    read_plugin_data_bytes(zip).ok()
}

/// Writes a `.hcpcan` zip using the caller-selected deflate compression level.
fn encode_zip_with_compression(
    manifest: &str,
    ops: OpsPayload<'_>,
    document: Option<&[u8]>,
    audio: &[AudioPayload<'_>],
    plugin_data: Option<&[u8]>,
    level: Compression,
) -> Result<Vec<u8>, String> {
    encode_zip_raw_doc(manifest, ops, document.map(DocPayload::Plain), audio, plugin_data, level)
}

/// Core `.hcpcan` zip writer supporting raw passthrough for ops, document, and audio members.
fn encode_zip_raw_doc(
    manifest: &str,
    ops: OpsPayload<'_>,
    document: Option<DocPayload<'_>>,
    audio: &[AudioPayload<'_>],
    plugin_data: Option<&[u8]>,
    level: Compression,
) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    let mut central = Vec::new();
    let mut count = 0u16;
    write_member(&mut out, &mut central, &mut count, MANIFEST_NAME, manifest.as_bytes(), level)?;
    match ops {
        OpsPayload::Plain(bytes) => {
            write_member(&mut out, &mut central, &mut count, OPS_NAME, bytes, level)?;
        }
        OpsPayload::Raw(raw) => {
            write_raw_member(&mut out, &mut central, &mut count, OPS_NAME, raw);
        }
    }
    match document {
        Some(DocPayload::Plain(bytes)) => {
            write_member(&mut out, &mut central, &mut count, DOCUMENT_NAME, bytes, level)?;
        }
        Some(DocPayload::Raw(raw)) => {
            write_raw_member(&mut out, &mut central, &mut count, DOCUMENT_NAME, raw);
        }
        None => {}
    }
    for entry in audio {
        match entry {
            AudioPayload::Plain(name, bytes) => {
                write_member(&mut out, &mut central, &mut count, name, bytes, level)?;
            }
            AudioPayload::Raw(name, raw) => {
                write_raw_member(&mut out, &mut central, &mut count, name, RawMember {
                    method: raw.method,
                    crc: raw.crc,
                    uncomp_size: raw.uncomp_size,
                    stored: raw.stored,
                });
            }
        }
    }
    if let Some(bytes) = plugin_data {
        write_member(&mut out, &mut central, &mut count, PLUGIN_DATA_NAME, bytes, level)?;
    }
    let central_offset = out.len() as u32;
    out.extend_from_slice(&central);
    let central_size = central.len() as u32;
    push_u32(&mut out, 0x0605_4b50);
    push_u16(&mut out, 0);
    push_u16(&mut out, 0);
    push_u16(&mut out, count);
    push_u16(&mut out, count);
    push_u32(&mut out, central_size);
    push_u32(&mut out, central_offset);
    push_u16(&mut out, 0);
    Ok(out)
}

/// Appends an already-compressed zip member verbatim without decompressing or recompressing.
fn write_raw_member(
    out: &mut Vec<u8>,
    central: &mut Vec<u8>,
    count: &mut u16,
    name: &str,
    raw: RawMember<'_>,
) {
    let offset = out.len() as u32;
    let name_bytes = name.as_bytes();
    push_u32(out, 0x0403_4b50);
    push_u16(out, 20);
    push_u16(out, 0);
    push_u16(out, raw.method);
    push_u16(out, 0);
    push_u16(out, 0);
    push_u32(out, raw.crc);
    push_u32(out, raw.stored.len() as u32);
    push_u32(out, raw.uncomp_size as u32);
    push_u16(out, name_bytes.len() as u16);
    push_u16(out, 0);
    out.extend_from_slice(name_bytes);
    out.extend_from_slice(raw.stored);

    push_u32(central, 0x0201_4b50);
    push_u16(central, 20);
    push_u16(central, 20);
    push_u16(central, 0);
    push_u16(central, raw.method);
    push_u16(central, 0);
    push_u16(central, 0);
    push_u32(central, raw.crc);
    push_u32(central, raw.stored.len() as u32);
    push_u32(central, raw.uncomp_size as u32);
    push_u16(central, name_bytes.len() as u16);
    push_u16(central, 0);
    push_u16(central, 0);
    push_u16(central, 0);
    push_u16(central, 0);
    push_u32(central, 0);
    push_u32(central, offset);
    central.extend_from_slice(name_bytes);
    *count += 1;
}

/// Appends one local file and its central-directory entry.
fn write_member(
    out: &mut Vec<u8>,
    central: &mut Vec<u8>,
    count: &mut u16,
    name: &str,
    bytes: &[u8],
    level: Compression,
) -> Result<(), String> {
    let (method, stored) = compress(bytes, level)?;
    let offset = out.len() as u32;
    let crc = crc32(bytes);
    let name_bytes = name.as_bytes();
    push_u32(out, 0x0403_4b50);
    push_u16(out, 20);
    push_u16(out, 0);
    push_u16(out, method);
    push_u16(out, 0);
    push_u16(out, 0);
    push_u32(out, crc);
    push_u32(out, stored.len() as u32);
    push_u32(out, bytes.len() as u32);
    push_u16(out, name_bytes.len() as u16);
    push_u16(out, 0);
    out.extend_from_slice(name_bytes);
    out.extend_from_slice(&stored);

    push_u32(central, 0x0201_4b50);
    push_u16(central, 20);
    push_u16(central, 20);
    push_u16(central, 0);
    push_u16(central, method);
    push_u16(central, 0);
    push_u16(central, 0);
    push_u32(central, crc);
    push_u32(central, stored.len() as u32);
    push_u32(central, bytes.len() as u32);
    push_u16(central, name_bytes.len() as u16);
    push_u16(central, 0);
    push_u16(central, 0);
    push_u16(central, 0);
    push_u16(central, 0);
    push_u32(central, 0);
    push_u32(central, offset);
    central.extend_from_slice(name_bytes);
    *count += 1;
    Ok(())
}

/// Deflates when that is smaller. Otherwise stores the bytes as they are.
fn compress(bytes: &[u8], level: Compression) -> Result<(u16, Vec<u8>), String> {
    let mut encoder = DeflateEncoder::new(Vec::new(), level);
    encoder.write_all(bytes).map_err(|err| err.to_string())?;
    let deflated = encoder.finish().map_err(|err| err.to_string())?;
    if deflated.len() < bytes.len() {
        Ok((8, deflated))
    } else {
        Ok((0, bytes.to_vec()))
    }
}

/// Scans zip local file headers without inflating any member payloads.
fn scan_zip_members(zip: &[u8]) -> Result<ScannedMembers<'_>, String> {
    let mut manifest = None;
    let mut ops = None;
    let mut document = None;
    let mut audio = Vec::new();
    let mut plugin_data = None;
    let mut offset = 0usize;
    while offset + 4 <= zip.len() {
        let sig = u32::from_le_bytes(zip[offset..offset + 4].try_into().unwrap());
        if sig != 0x0403_4b50 {
            break;
        }
        if offset + 30 > zip.len() {
            return Err("truncated_zip".to_string());
        }
        let method = u16::from_le_bytes(zip[offset + 8..offset + 10].try_into().unwrap());
        let crc = u32::from_le_bytes(zip[offset + 14..offset + 18].try_into().unwrap());
        let comp_size = u32::from_le_bytes(zip[offset + 18..offset + 22].try_into().unwrap()) as usize;
        let uncomp_size = u32::from_le_bytes(zip[offset + 22..offset + 26].try_into().unwrap()) as usize;
        let name_len = u16::from_le_bytes(zip[offset + 26..offset + 28].try_into().unwrap()) as usize;
        let extra_len = u16::from_le_bytes(zip[offset + 28..offset + 30].try_into().unwrap()) as usize;
        let name_at = offset + 30;
        let data_at = name_at + name_len + extra_len;
        let data_end = data_at + comp_size;
        if data_end > zip.len() || name_at + name_len > zip.len() {
            return Err("truncated_zip".to_string());
        }
        let name = std::str::from_utf8(&zip[name_at..name_at + name_len]).map_err(|err| err.to_string())?;
        let member = RawMember {
            method,
            crc,
            uncomp_size,
            stored: &zip[data_at..data_end],
        };
        if name == MANIFEST_NAME {
            manifest = Some(member);
        } else if name == OPS_NAME {
            ops = Some(member);
        } else if name == DOCUMENT_NAME {
            document = Some(member);
        } else if name.starts_with(AUDIO_PREFIX) && name.len() > AUDIO_PREFIX.len() {
            audio.push((name, member));
        } else if name == PLUGIN_DATA_NAME {
            plugin_data = Some(member);
        }
        offset = data_end;
    }
    Ok(ScannedMembers { manifest, ops, document, audio, plugin_data })
}

/// Reads `manifest.json`, `ops.jsonl`, and optional `document.hcpd`. Extra members are ignored.
fn decode_zip(zip: &[u8]) -> Result<(String, Vec<u8>, Option<Vec<u8>>), String> {
    let members = scan_zip_members(zip)?;
    let manifest_raw = members.manifest.ok_or_else(|| "missing_manifest".to_string())?;
    let ops_raw = members.ops.ok_or_else(|| "missing_ops".to_string())?;
    let manifest = inflate(manifest_raw.method, manifest_raw.stored, manifest_raw.uncomp_size)?;
    let ops = inflate(ops_raw.method, ops_raw.stored, ops_raw.uncomp_size)?;
    let document = match members.document {
        Some(doc) => Some(inflate(doc.method, doc.stored, doc.uncomp_size)?),
        None => None,
    };
    let text = String::from_utf8(manifest).map_err(|err| err.to_string())?;
    Ok((text, ops, document))
}

/// Inflates one member. Method 0 is stored, method 8 is raw deflate.
fn inflate(method: u16, stored: &[u8], uncomp_size: usize) -> Result<Vec<u8>, String> {
    let bytes = match method {
        0 => stored.to_vec(),
        8 => {
            let mut decoder = DeflateDecoder::new(stored);
            let mut out = Vec::new();
            decoder.read_to_end(&mut out).map_err(|err| err.to_string())?;
            out
        }
        _ => return Err("bad_method".to_string()),
    };
    if bytes.len() != uncomp_size {
        return Err("bad_size".to_string());
    }
    Ok(bytes)
}

/// Standard IEEE 802.3 CRC-32 lookup table generated at compile time.
const CRC32_TABLE: [u32; 256] = {
    let mut table = [0u32; 256];
    let mut i = 0usize;
    while i < 256 {
        let mut crc = i as u32;
        let mut bit = 0;
        while bit < 8 {
            let mask = (crc & 1).wrapping_neg();
            crc = (crc >> 1) ^ (0xedb8_8320 & mask);
            bit += 1;
        }
        table[i] = crc;
        i += 1;
    }
    table
};

/// ISO-HDLC CRC-32 used by zip local headers (table-driven).
fn crc32(bytes: &[u8]) -> u32 {
    let mut crc = 0xffff_ffffu32;
    for &byte in bytes {
        let idx = ((crc ^ u32::from(byte)) & 0xff) as usize;
        crc = (crc >> 8) ^ CRC32_TABLE[idx];
    }
    !crc
}

fn push_u16(out: &mut Vec<u8>, value: u16) {
    out.extend_from_slice(&value.to_le_bytes());
}

fn push_u32(out: &mut Vec<u8>, value: u32) {
    out.extend_from_slice(&value.to_le_bytes());
}

#[cfg(test)]
mod tests {
    use super::*;

    fn create() -> String {
        hcpcan_json(r##"{"op":"create","documentId":"doc-1","width":8,"height":4,"background":"#fff"}"##)
    }

    fn zip_of(response: &str) -> String {
        let value: Value = serde_json::from_str(response).unwrap();
        assert_eq!(value["ok"], true);
        value["zipBase64"].as_str().unwrap().to_string()
    }

    #[test]
    fn append_keeps_earlier_lines_and_undo_only_moves_head() {
        let created = create();
        let zip = zip_of(&created);
        let first = hcpcan_json(&json!({
            "op": "append",
            "zipBase64": zip,
            "kind": "stroke",
            "timelapse": true,
            "payload": { "tool": "brush", "seed": 7 }
        }).to_string());
        let first_zip = zip_of(&first);
        let read_first = hcpcan_json(&json!({"op":"read","zipBase64": first_zip}).to_string());
        let first_value: Value = serde_json::from_str(&read_first).unwrap();
        let first_ops = first_value["ops"].as_str().unwrap().as_bytes().to_vec();
        let first_line: Value = serde_json::from_str(first_value["ops"].as_str().unwrap().lines().next().unwrap()).unwrap();
        assert_eq!(first_line["rev"], 1);
        assert_eq!(first_line["timelapse"], true);

        let second = hcpcan_json(&json!({
            "op": "append",
            "zipBase64": first_zip,
            "kind": "layer",
            "timelapse": true,
            "payload": { "action": "add" }
        }).to_string());
        let second_zip = zip_of(&second);
        let read_second = hcpcan_json(&json!({"op":"read","zipBase64": second_zip}).to_string());
        let second_value: Value = serde_json::from_str(&read_second).unwrap();
        let second_ops = second_value["ops"].as_str().unwrap().as_bytes();
        assert!(second_ops.starts_with(&first_ops));
        assert_eq!(second_value["head"], 2);

        let undone = hcpcan_json(&json!({
            "op": "step",
            "zipBase64": second_zip,
            "direction": -1
        }).to_string());
        let undone_zip = zip_of(&undone);
        let read_undone = hcpcan_json(&json!({"op":"read","zipBase64": undone_zip}).to_string());
        let undone_value: Value = serde_json::from_str(&read_undone).unwrap();
        assert_eq!(undone_value["head"], 1);
        assert_eq!(undone_value["ops"].as_str().unwrap().as_bytes(), second_ops);

        let redone = hcpcan_json(&json!({
            "op": "step",
            "zipBase64": undone_zip,
            "direction": 1
        }).to_string());
        let redone_value: Value = serde_json::from_str(&redone).unwrap();
        assert_eq!(redone_value["head"], 2);
    }

    #[test]
    fn a_new_line_parents_the_current_head() {
        let zip = zip_of(&create());
        let first = zip_of(&hcpcan_json(&json!({
            "op": "append", "zipBase64": zip, "kind": "stroke", "timelapse": true, "payload": {}
        }).to_string()));
        let undone = zip_of(&hcpcan_json(&json!({
            "op": "step", "zipBase64": first, "direction": -1
        }).to_string()));
        let branched = hcpcan_json(&json!({
            "op": "append", "zipBase64": undone, "kind": "stroke", "timelapse": true, "payload": { "tool": "line" }
        }).to_string());
        let branched_zip = zip_of(&branched);
        let read = hcpcan_json(&json!({"op":"read","zipBase64": branched_zip}).to_string());
        let value: Value = serde_json::from_str(&read).unwrap();
        let ops = value["ops"].as_str().unwrap();
        let last: Value = serde_json::from_str(ops.lines().last().unwrap()).unwrap();
        assert_eq!(last["parent"], 0);
        assert_eq!(last["rev"], 2);
        assert_eq!(value["head"], 2);
    }

    /// Save embeds `document.hcpd`; read returns the same bytes.
    #[test]
    fn put_document_round_trips_hcpd() {
        let zip = zip_of(&create());
        let doc = b"HCPD-fake-snapshot";
        let saved = hcpcan_json(&json!({
            "op": "putDocument",
            "zipBase64": zip,
            "documentBase64": STANDARD.encode(doc)
        }).to_string());
        let saved_zip = zip_of(&saved);
        let read = hcpcan_json(&json!({"op":"read","zipBase64": saved_zip}).to_string());
        let value: Value = serde_json::from_str(&read).unwrap();
        let got = STANDARD.decode(value["documentBase64"].as_str().unwrap()).unwrap();
        assert_eq!(got, doc);
        let saved_value: Value = serde_json::from_str(&saved).unwrap();
        assert_eq!(saved_value["docSha256"].as_str().unwrap().len(), 64);
    }

    #[test]
    fn crc32_matches_ieee_standard_vector() {
        assert_eq!(crc32(b"123456789"), 0xcbf4_3926);
    }

    #[test]
    fn create_draft_zip_bytes_round_trips_through_read() {
        let doc = vec![0x42u8; 4096];
        let zip = create_draft_zip_bytes("draft-doc", 640, 480, "#ffffff", "2026-12-17T12:00:00.000Z", 17, &doc).unwrap();
        let got = read_document_bytes(&zip).unwrap();
        assert_eq!(got, doc);
        let manifest: Value = serde_json::from_str(&read_manifest_json(&zip).unwrap()).unwrap();
        assert_eq!(manifest["savedAt"], "2026-12-17T12:00:00.000Z");
        assert_eq!(manifest["documentId"], "draft-doc");
        assert_eq!(manifest["head"], 17);
        assert_eq!(manifest["saved"]["rev"], 17);
    }

    #[test]
    fn put_document_bytes_preserves_or_overrides_ops_and_updates_manifest_without_base64() {
        let base_zip = STANDARD.decode(zip_of(&create())).unwrap();
        let with_op_zip = STANDARD
            .decode(zip_of(&hcpcan_json(&json!({
                "op": "append",
                "zipBase64": STANDARD.encode(&base_zip),
                "kind": "stroke",
                "timelapse": true,
                "payload": { "tool": "pen" }
            }).to_string())))
            .unwrap();
        let hcpd = b"HCPD-v6-binary-payload";
        let (saved_zip, hash) = put_document_bytes(
            &with_op_zip,
            "doc-1",
            1920,
            1080,
            "#ffffff",
            "2026-12-17T13:30:00.000Z",
            Some(5),
            None,
            hcpd,
        )
        .unwrap();
        assert_eq!(hash.len(), 64);
        assert_eq!(read_document_bytes(&saved_zip).unwrap(), hcpd);
        let manifest: Value = serde_json::from_str(&read_manifest_json(&saved_zip).unwrap()).unwrap();
        assert_eq!(manifest["head"], 5);
        assert_eq!(manifest["saved"]["rev"], 5);
        assert_eq!(manifest["saved"]["docSha256"], hash);
        assert_eq!(manifest["savedAt"], "2026-12-17T13:30:00.000Z");
        assert!(String::from_utf8(read_ops_bytes(&saved_zip).unwrap())
            .unwrap()
            .contains("\"tool\":\"pen\""));

        // Overriding ops_bytes embeds external oplog lines directly into `.hcpcan`.
        let external_ops = b"{\"rev\":1,\"parent\":0,\"kind\":\"stroke\",\"timelapse\":true,\"payload\":{\"tool\":\"airbrush\"}}\n";
        let (fresh_zip, fresh_hash) = put_document_bytes(
            &[],
            "doc-2",
            800,
            600,
            "#000000",
            "2026-12-17T13:31:00.000Z",
            Some(1),
            Some(external_ops),
            hcpd,
        )
        .unwrap();
        assert_eq!(fresh_hash, hash);
        assert_eq!(read_document_bytes(&fresh_zip).unwrap(), hcpd);
        assert_eq!(read_ops_bytes(&fresh_zip).unwrap(), external_ops);
    }

    #[test]
    fn animation_document_bytes_survive_hcpcan_round_trip() {
        let mut doc = hcp_document::Document::new_animation(4, 4, [255, 255, 255]).unwrap();
        let id = doc.active_id().to_string();
        doc.poke(&id, 1, 1, [9, 8, 7, 255]);
        assert!(doc.add_blank_frame());
        let blob = doc.export_state();
        let (zip, _) = put_document_bytes(
            &[],
            "anim-1",
            4,
            4,
            "#ffffff",
            "2026-12-20T00:00:00.000Z",
            Some(1),
            None,
            &blob,
        )
        .unwrap();
        let stored = read_document_bytes(&zip).unwrap();
        let mut opened = hcp_document::Document::new(4, 4, [0, 0, 0, 255]).unwrap();
        opened.import_state(&stored).unwrap();
        assert!(opened.is_animation());
        assert_eq!(opened.animation_state().unwrap().frame_count, 2);
        assert!(opened.set_frame(0));
        let paint = opened
            .layers()
            .into_iter()
            .find(|layer| layer.animated)
            .unwrap()
            .id;
        assert_eq!(opened.layer_pixel(&paint, 1, 1).unwrap(), [9, 8, 7, 255]);

        let still = hcp_document::Document::new_painting(4, 4, [255, 255, 255]).unwrap();
        let still_blob = still.export_state();
        let (still_zip, _) = put_document_bytes(
            &[],
            "still-1",
            4,
            4,
            "#ffffff",
            "2026-12-20T00:00:00.000Z",
            Some(1),
            None,
            &still_blob,
        )
        .unwrap();
        let mut still_open = hcp_document::Document::new(4, 4, [0, 0, 0, 255]).unwrap();
        still_open
            .import_state(&read_document_bytes(&still_zip).unwrap())
            .unwrap();
        assert!(!still_open.is_animation());
    }

    #[test]
    fn reference_audio_asset_round_trips_and_survives_document_rewrites() {
        let doc = hcp_document::Document::new_animation(4, 4, [255, 255, 255]).unwrap();
        let blob = doc.export_state();
        let (base_zip, _) = put_document_bytes(
            &[],
            "anim-audio",
            4,
            4,
            "#ffffff",
            "2026-12-26T00:00:00.000Z",
            Some(1),
            None,
            &blob,
        )
        .unwrap();
        // Legacy / no-audio archive returns None.
        assert!(read_audio_asset_bytes(&base_zip, None).unwrap().is_none());

        // Attach audio under audio/<id>.mp3 and verify readback.
        let fake_mp3 = b"ID3\x04\x00\x00\x00\x00\x00\x00fake-audio-payload";
        let with_audio = put_audio_asset_bytes(&base_zip, "audio/track-01.mp3", fake_mp3).unwrap();
        let (path, bytes) = read_audio_asset_bytes(&with_audio, None).unwrap().unwrap();
        assert_eq!(path, "audio/track-01.mp3");
        assert_eq!(bytes, fake_mp3);
        assert!(read_audio_asset_bytes(&with_audio, Some("audio/missing.mp3")).unwrap().is_none());

        // Subsequent document save preserves the audio asset verbatim.
        let (resaved, _) = put_document_bytes(
            &with_audio,
            "anim-audio",
            4,
            4,
            "#ffffff",
            "2026-12-26T00:01:00.000Z",
            Some(2),
            None,
            &blob,
        )
        .unwrap();
        let (path_after, bytes_after) = read_audio_asset_bytes(&resaved, Some("audio/track-01.mp3"))
            .unwrap()
            .unwrap();
        assert_eq!(path_after, "audio/track-01.mp3");
        assert_eq!(bytes_after, fake_mp3);

        // Removing audio strips audio/* while preserving document.hcpd.
        let stripped = remove_audio_asset_bytes(&resaved).unwrap();
        assert!(read_audio_asset_bytes(&stripped, None).unwrap().is_none());
        assert_eq!(read_document_bytes(&stripped).unwrap(), blob);

        // Path traversal is rejected.
        assert!(put_audio_asset_bytes(&base_zip, "audio/../evil.mp3", fake_mp3).is_err());
        assert!(put_audio_asset_bytes(&base_zip, "other/track.mp3", fake_mp3).is_err());
    }

    #[test]
    fn plugin_data_round_trips_and_old_archives_open() {
        let mut doc = hcp_document::Document::new(4, 4, [255, 255, 255, 255]).unwrap();
        assert!(doc.set_plugin_data_json(r#"{"org.example.hello":{"note":"kept"}}"#));
        let blob = doc.export_state();
        let (zip, _) = put_document_bytes(&[], "doc-plugin", 4, 4, "#ffffff", "", Some(0), None, &blob).unwrap();
        let stored = read_plugin_data_bytes(&zip).unwrap();
        assert!(String::from_utf8(stored).unwrap().contains("kept"));
        let mut opened = hcp_document::Document::new(4, 4, [0, 0, 0, 255]).unwrap();
        opened.import_state(&read_document_bytes(&zip).unwrap()).unwrap();
        assert!(opened.plugin_data_json().contains("kept"));

        let plain = hcp_document::Document::new(4, 4, [255, 255, 255, 255]).unwrap().export_state();
        let created = hcpcan_json(&json!({
            "op": "create",
            "documentId": "old",
            "width": 4,
            "height": 4,
            "documentBase64": STANDARD.encode(&plain)
        }).to_string());
        let old_zip = STANDARD.decode(zip_of(&created)).unwrap();
        assert_eq!(read_plugin_data_bytes(&old_zip).unwrap(), br#"{}"#);
    }
}
