// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Photoshop `.psd` interchange. Default save stays `.hcpcan`.
//!
//! Reads and writes 8-bit RGB documents: raw, PackBits (RLE), and ZIP channel
//! data, including per-layer bounds. 16-bit, CMYK, and PSB are rejected.
//! Blend modes are stored, not recomputed, on import.

use std::io::Read;

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use flate2::read::{DeflateDecoder, ZlibDecoder};
use serde_json::{json, Value};

const MAX_EDGE: u32 = 30_000;
const MAX_BYTES: usize = 2 * 1024 * 1024 * 1024 - 1;
/// Private image-resource id; Photoshop ignores unknown ids in this range.
const HCP_RESOURCE_ID: u16 = 4000;

/// One layer in the PSD snapshot (bottom-to-top order, same as HCP).
#[derive(Clone, Debug)]
pub struct PsdLayer {
    pub id: String,
    pub name: String,
    pub visible: bool,
    pub opacity: u8,
    pub blend: String,
    pub kind: PsdLayerKind,
    pub parent_id: String,
    pub rgba: Option<Vec<u8>>,
    pub mask: Option<Vec<u8>>,
}

/// Paint pixels vs a group folder.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PsdLayerKind {
    Paint,
    Group,
}

/// Document snapshot encoded to / decoded from a PSD subset.
#[derive(Clone, Debug)]
pub struct PsdDoc {
    pub width: u32,
    pub height: u32,
    pub paper: [u8; 4],
    pub active_id: String,
    pub document_id: String,
    pub head: u64,
    pub layers: Vec<PsdLayer>,
}

/// JSON envelope for wasm / ffi (`op`: encode | decode).
pub fn psd_json(request: &str) -> String {
    let value = match serde_json::from_str::<Value>(request) {
        Ok(value) => value,
        Err(err) => return fail(&err.to_string()),
    };
    let op = value.get("op").and_then(Value::as_str).unwrap_or("");
    let result = match op {
        "encode" => encode_from_json(&value),
        "decode" => decode_from_json(&value),
        _ => Err("bad_command".to_string()),
    };
    match result {
        Ok(body) => body.to_string(),
        Err(err) => fail(&err),
    }
}

/// Encodes a [`PsdDoc`] into PSD bytes (8BPS v1).
pub fn encode_psd(doc: &PsdDoc) -> Result<Vec<u8>, String> {
    if doc.width == 0 || doc.height == 0 {
        return Err("bad_size".to_string());
    }
    if doc.width > MAX_EDGE || doc.height > MAX_EDGE {
        return Err("too_large".to_string());
    }
    let pixel_count = (doc.width as usize)
        .checked_mul(doc.height as usize)
        .ok_or_else(|| "too_large".to_string())?;
    let expected = pixel_count
        .checked_mul(4)
        .ok_or_else(|| "too_large".to_string())?;
    for layer in &doc.layers {
        if layer.kind == PsdLayerKind::Paint {
            let rgba = layer.rgba.as_ref().ok_or_else(|| "missing_rgba".to_string())?;
            if rgba.len() != expected {
                return Err("bad_rgba".to_string());
            }
            if let Some(mask) = &layer.mask {
                if mask.len() != pixel_count {
                    return Err("bad_mask".to_string());
                }
            }
        }
    }

    let mut out = Vec::new();
    // File header
    out.extend_from_slice(b"8BPS");
    push_be_u16(&mut out, 1);
    out.extend_from_slice(&[0; 6]);
    push_be_u16(&mut out, 4); // RGBA merged
    push_be_u32(&mut out, doc.height);
    push_be_u32(&mut out, doc.width);
    push_be_u16(&mut out, 8);
    push_be_u16(&mut out, 3); // RGB

    // Color mode data
    push_be_u32(&mut out, 0);

    // Image resources (private HCP meta)
    let resource = build_hcp_resource(doc)?;
    push_be_u32(&mut out, resource.len() as u32);
    out.extend_from_slice(&resource);

    // Layer and mask info
    let layer_info = build_layer_info(doc)?;
    push_be_u32(&mut out, layer_info.len() as u32);
    out.extend_from_slice(&layer_info);

    // Merged image: RLE when every row fits a u16 count, otherwise raw.
    write_merged_image(&mut out, &merge_preview(doc), doc.width as usize, doc.height as usize);

    if out.len() > MAX_BYTES {
        return Err("too_large".to_string());
    }
    Ok(out)
}

/// Decodes an 8-bit RGB PSD into layers. A file with no layer records becomes one paint layer.
pub fn decode_psd(bytes: &[u8]) -> Result<PsdDoc, String> {
    if bytes.len() < 26 {
        return Err("truncated".to_string());
    }
    if &bytes[0..4] != b"8BPS" {
        return Err("bad_magic".to_string());
    }
    let version = read_be_u16(bytes, 4)?;
    if version != 1 {
        return Err("bad_version".to_string());
    }
    let channels = read_be_u16(bytes, 12)?;
    let height = read_be_u32(bytes, 14)?;
    let width = read_be_u32(bytes, 18)?;
    let depth = read_be_u16(bytes, 22)?;
    let mode = read_be_u16(bytes, 24)?;
    if depth != 8 || mode != 3 {
        return Err("unsupported_mode".to_string());
    }
    if width == 0 || height == 0 || width > MAX_EDGE || height > MAX_EDGE {
        return Err("bad_size".to_string());
    }
    let mut offset = 26usize;
    let (color_start, color_end) = section_span(bytes, offset)?;
    offset = color_end;
    let _ = color_start;
    let (res_start, res_end) = section_span(bytes, offset)?;
    let meta = parse_hcp_resource(&bytes[res_start..res_end])?;
    offset = res_end;
    let (layer_start, layer_end) = section_span(bytes, offset)?;
    let (mut layers, _) = if layer_end - layer_start >= 4 {
        parse_layer_info(&bytes[layer_start..layer_end], width, height)?
    } else {
        (Vec::new(), 0)
    };
    if layers.is_empty() {
        let merged = read_merged(&bytes[layer_end..], channels, width, height)?;
        layers.push(PsdLayer {
            id: "l0".into(),
            name: "图层 1".into(),
            visible: true,
            opacity: 255,
            blend: "source-over".into(),
            kind: PsdLayerKind::Paint,
            parent_id: String::new(),
            rgba: Some(merged),
            mask: None,
        });
    }

    Ok(PsdDoc {
        width,
        height,
        paper: meta.paper,
        active_id: meta.active_id,
        document_id: meta.document_id,
        head: meta.head,
        layers,
    })
}

/// Reads a big-endian length and the slice that follows it.
fn section_span(bytes: &[u8], offset: usize) -> Result<(usize, usize), String> {
    let len = read_be_u32(bytes, offset)? as usize;
    let start = offset.checked_add(4).ok_or_else(|| "truncated".to_string())?;
    let end = start.checked_add(len).ok_or_else(|| "truncated".to_string())?;
    if end > bytes.len() {
        return Err("truncated".to_string());
    }
    Ok((start, end))
}

fn encode_from_json(value: &Value) -> Result<Value, String> {
    let doc = doc_from_json(value)?;
    let bytes = encode_psd(&doc)?;
    Ok(json!({ "ok": true, "psdBase64": STANDARD.encode(bytes) }))
}

fn decode_from_json(value: &Value) -> Result<Value, String> {
    let text = value
        .get("psdBase64")
        .and_then(Value::as_str)
        .ok_or_else(|| "missing_psdBase64".to_string())?;
    let bytes = STANDARD.decode(text).map_err(|err| err.to_string())?;
    let doc = decode_psd(&bytes)?;
    Ok(json!({
        "ok": true,
        "width": doc.width,
        "height": doc.height,
        "paperHex": format!("#{:02x}{:02x}{:02x}", doc.paper[0], doc.paper[1], doc.paper[2]),
        "activeId": doc.active_id,
        "documentId": doc.document_id,
        "head": doc.head,
        "layers": doc.layers.iter().map(layer_to_json).collect::<Vec<_>>(),
    }))
}

fn doc_from_json(value: &Value) -> Result<PsdDoc, String> {
    let width = value.get("width").and_then(Value::as_u64).unwrap_or(0) as u32;
    let height = value.get("height").and_then(Value::as_u64).unwrap_or(0) as u32;
    let paper = parse_hex(value.get("paperHex").and_then(Value::as_str).unwrap_or("#ffffff"));
    let active_id = value
        .get("activeId")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let document_id = value
        .get("documentId")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let head = value.get("head").and_then(Value::as_u64).unwrap_or(0);
    let rows = value
        .get("layers")
        .and_then(Value::as_array)
        .ok_or_else(|| "missing_layers".to_string())?;
    let mut layers = Vec::with_capacity(rows.len());
    for row in rows {
        layers.push(layer_from_json(row)?);
    }
    Ok(PsdDoc {
        width,
        height,
        paper,
        active_id,
        document_id,
        head,
        layers,
    })
}

fn layer_from_json(value: &Value) -> Result<PsdLayer, String> {
    let kind = match value.get("kind").and_then(Value::as_str).unwrap_or("paint") {
        "group" => PsdLayerKind::Group,
        _ => PsdLayerKind::Paint,
    };
    let rgba = match value.get("rgbaB64").and_then(Value::as_str) {
        Some(text) if !text.is_empty() => Some(STANDARD.decode(text).map_err(|err| err.to_string())?),
        _ => None,
    };
    let mask = match value.get("maskB64").and_then(Value::as_str) {
        Some(text) if !text.is_empty() => Some(STANDARD.decode(text).map_err(|err| err.to_string())?),
        _ => None,
    };
    let opacity = value
        .get("opacity")
        .and_then(Value::as_f64)
        .map(|v| (v.clamp(0.0, 1.0) * 255.0).round() as u8)
        .or_else(|| value.get("opacity").and_then(Value::as_u64).map(|v| v.min(255) as u8))
        .unwrap_or(255);
    Ok(PsdLayer {
        id: value.get("id").and_then(Value::as_str).unwrap_or("").to_string(),
        name: value.get("name").and_then(Value::as_str).unwrap_or("Layer").to_string(),
        visible: value.get("visible").and_then(Value::as_bool).unwrap_or(true),
        opacity,
        blend: value
            .get("blend")
            .and_then(Value::as_str)
            .unwrap_or("source-over")
            .to_string(),
        kind,
        parent_id: value
            .get("parentId")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string(),
        rgba,
        mask,
    })
}

fn layer_to_json(layer: &PsdLayer) -> Value {
    let mut row = json!({
        "id": layer.id,
        "name": layer.name,
        "visible": layer.visible,
        "opacity": layer.opacity as f64 / 255.0,
        "blend": layer.blend,
        "kind": if layer.kind == PsdLayerKind::Group { "group" } else { "paint" },
        "parentId": layer.parent_id,
    });
    if let Some(rgba) = &layer.rgba {
        row["rgbaB64"] = json!(STANDARD.encode(rgba));
    }
    if let Some(mask) = &layer.mask {
        row["maskB64"] = json!(STANDARD.encode(mask));
    }
    row
}

struct HcpMeta {
    document_id: String,
    head: u64,
    paper: [u8; 4],
    active_id: String,
}

fn build_hcp_resource(doc: &PsdDoc) -> Result<Vec<u8>, String> {
    let payload = json!({
        "documentId": doc.document_id,
        "head": doc.head,
        "paper": format!("#{:02x}{:02x}{:02x}", doc.paper[0], doc.paper[1], doc.paper[2]),
        "activeId": doc.active_id,
    })
    .to_string();
    let data = payload.as_bytes();
    let mut out = Vec::new();
    out.extend_from_slice(b"8BIM");
    push_be_u16(&mut out, HCP_RESOURCE_ID);
    // Pascal name (empty)
    out.push(0);
    // pad name to even
    out.push(0);
    push_be_u32(&mut out, data.len() as u32);
    out.extend_from_slice(data);
    if data.len() % 2 == 1 {
        out.push(0);
    }
    Ok(out)
}

fn parse_hcp_resource(bytes: &[u8]) -> Result<HcpMeta, String> {
    let mut offset = 0usize;
    let mut meta = HcpMeta {
        document_id: String::new(),
        head: 0,
        paper: [255, 255, 255, 255],
        active_id: String::new(),
    };
    while offset + 12 <= bytes.len() {
        if &bytes[offset..offset + 4] != b"8BIM" {
            break;
        }
        let id = read_be_u16(bytes, offset + 4)?;
        let name_len = bytes[offset + 6] as usize;
        let name_total = name_len + 1 + ((name_len + 1) % 2);
        let data_len_at = offset + 6 + name_total;
        if data_len_at + 4 > bytes.len() {
            break;
        }
        let data_len = read_be_u32(bytes, data_len_at)? as usize;
        let data_at = data_len_at + 4;
        let data_end = data_at + data_len;
        if data_end > bytes.len() {
            break;
        }
        if id == HCP_RESOURCE_ID {
            if let Ok(value) = serde_json::from_slice::<Value>(&bytes[data_at..data_end]) {
                meta.document_id = value
                    .get("documentId")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                meta.head = value.get("head").and_then(Value::as_u64).unwrap_or(0);
                meta.paper = parse_hex(value.get("paper").and_then(Value::as_str).unwrap_or("#ffffff"));
                meta.active_id = value
                    .get("activeId")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
            }
        }
        offset = data_end + (data_len % 2);
    }
    Ok(meta)
}

fn build_layer_info(doc: &PsdDoc) -> Result<Vec<u8>, String> {
    let records = expand_psd_records(doc)?;
    let mut encoded = Vec::with_capacity(records.len());
    for record in &records {
        encoded.push(encode_record_channels(record, doc.width, doc.height)?);
    }
    let mut layer_records = Vec::new();
    let mut channel_data = Vec::new();
    for (record, channels) in records.iter().zip(encoded.iter()) {
        write_layer_record(&mut layer_records, record, doc.width, doc.height, channels)?;
        for (_, blob) in channels {
            channel_data.extend_from_slice(blob);
        }
    }

    let mut info = Vec::new();
    let layer_count = records.len() as i16;
    // Negative count = first alpha is transparency for merged image.
    push_be_i16(&mut info, -layer_count);
    info.extend_from_slice(&layer_records);
    info.extend_from_slice(&channel_data);

    let mut section = Vec::new();
    push_be_u32(&mut section, info.len() as u32);
    section.extend_from_slice(&info);
    // Global layer mask info length 0
    push_be_u32(&mut section, 0);
    if section.len() % 2 == 1 {
        section.push(0);
    }
    Ok(section)
}

struct FlatRecord {
    name: String,
    visible: bool,
    opacity: u8,
    blend: [u8; 4],
    kind: FlatKind,
    rgba: Option<Vec<u8>>,
    mask: Option<Vec<u8>>,
    id: String,
}

#[derive(Clone, Copy)]
enum FlatKind {
    Paint,
    GroupOpen,
    GroupClose,
}

/// Emits records bottom-first, the order Photoshop stores in the file.
fn expand_psd_records(doc: &PsdDoc) -> Result<Vec<FlatRecord>, String> {
    let mut out = Vec::new();
    emit_children(doc, "", &mut out)?;
    Ok(out)
}

/// Writes a group's bounding divider, then its children, then the named folder.
fn emit_children(doc: &PsdDoc, parent: &str, out: &mut Vec<FlatRecord>) -> Result<(), String> {
    let children: Vec<&PsdLayer> = doc
        .layers
        .iter()
        .filter(|layer| layer.parent_id == parent)
        .collect();
    for layer in children {
        match layer.kind {
            PsdLayerKind::Group => {
                out.push(FlatRecord {
                    name: "</Layer group>".to_string(),
                    visible: true,
                    opacity: 255,
                    blend: *b"norm",
                    kind: FlatKind::GroupClose,
                    rgba: None,
                    mask: None,
                    id: String::new(),
                });
                emit_children(doc, &layer.id, out)?;
                out.push(FlatRecord {
                    name: layer.name.clone(),
                    visible: layer.visible,
                    opacity: layer.opacity,
                    blend: blend_key(&layer.blend),
                    kind: FlatKind::GroupOpen,
                    rgba: None,
                    mask: None,
                    id: layer.id.clone(),
                });
            }
            PsdLayerKind::Paint => {
                out.push(FlatRecord {
                    name: layer.name.clone(),
                    visible: layer.visible,
                    opacity: layer.opacity,
                    blend: blend_key(&layer.blend),
                    kind: FlatKind::Paint,
                    rgba: layer.rgba.clone(),
                    mask: layer.mask.clone(),
                    id: layer.id.clone(),
                });
            }
        }
    }
    Ok(())
}

/// Writes one layer record. Paint layers cover the canvas; groups have empty bounds.
fn write_layer_record(
    out: &mut Vec<u8>,
    record: &FlatRecord,
    width: u32,
    height: u32,
    channels: &[(i16, Vec<u8>)],
) -> Result<(), String> {
    let paint = matches!(record.kind, FlatKind::Paint);
    push_be_u32(out, 0);
    push_be_u32(out, 0);
    push_be_u32(out, if paint { height } else { 0 });
    push_be_u32(out, if paint { width } else { 0 });
    push_be_u16(out, channels.len() as u16);
    for (id, blob) in channels {
        push_be_i16(out, *id);
        push_be_u32(out, blob.len() as u32);
    }

    out.extend_from_slice(b"8BIM");
    out.extend_from_slice(&record.blend);
    out.push(record.opacity);
    out.push(0); // clipping
    let mut flags = 0x08u8;
    if !record.visible {
        flags |= 0x02;
    }
    if !paint {
        flags |= 0x10;
    }
    out.push(flags);
    out.push(0); // filler

    let mut extra = Vec::new();
    if paint && record.mask.is_some() {
        push_be_u32(&mut extra, 20);
        push_be_u32(&mut extra, 0);
        push_be_u32(&mut extra, 0);
        push_be_u32(&mut extra, height);
        push_be_u32(&mut extra, width);
        extra.push(255);
        extra.push(0);
        push_be_u16(&mut extra, 0);
    } else {
        push_be_u32(&mut extra, 0);
    }
    push_be_u32(&mut extra, 0);
    write_pascal_name(&mut extra, &record.name);
    write_luni(&mut extra, &record.name);
    match record.kind {
        FlatKind::GroupOpen => write_lsct(&mut extra, 1),
        FlatKind::GroupClose => write_lsct(&mut extra, 3),
        FlatKind::Paint => {}
    }
    if !record.id.is_empty() {
        write_hcp_id(&mut extra, &record.id);
    }
    if extra.len() % 2 == 1 {
        extra.push(0);
    }
    push_be_u32(out, extra.len() as u32);
    out.extend_from_slice(&extra);
    Ok(())
}

/// Packs A, R, G, B and an optional mask. Groups store an empty compression word only.
fn encode_record_channels(record: &FlatRecord, width: u32, height: u32) -> Result<Vec<(i16, Vec<u8>)>, String> {
    if !matches!(record.kind, FlatKind::Paint) {
        return Ok(vec![(-1, vec![0, 0]), (0, vec![0, 0]), (1, vec![0, 0]), (2, vec![0, 0])]);
    }
    let pixel_count = (width as usize) * (height as usize);
    let rgba = record.rgba.as_ref().ok_or_else(|| "missing_rgba".to_string())?;
    let mut channels = Vec::new();
    for (id, index) in [(-1i16, 3usize), (0, 0), (1, 1), (2, 2)] {
        let mut plane = vec![0u8; pixel_count];
        for i in 0..pixel_count {
            plane[i] = rgba[i * 4 + index];
        }
        channels.push((id, encode_channel(&plane, width as usize, height as usize)));
    }
    if let Some(mask) = &record.mask {
        channels.push((-2, encode_channel(mask, width as usize, height as usize)));
    }
    Ok(channels)
}

fn write_lsct(out: &mut Vec<u8>, section_type: u32) {
    out.extend_from_slice(b"8BIM");
    out.extend_from_slice(b"lsct");
    push_be_u32(out, 4);
    push_be_u32(out, section_type);
}

/// Unicode layer name (`luni`) so Photoshop shows characters outside Mac Roman.
fn write_luni(out: &mut Vec<u8>, name: &str) {
    let mut units: Vec<u16> = name.encode_utf16().collect();
    units.push(0);
    let mut data = Vec::new();
    push_be_u32(&mut data, units.len() as u32);
    for unit in units {
        data.extend_from_slice(&unit.to_be_bytes());
    }
    out.extend_from_slice(b"8BIM");
    out.extend_from_slice(b"luni");
    push_be_u32(out, data.len() as u32);
    out.extend_from_slice(&data);
    if data.len() % 2 == 1 {
        out.push(0);
    }
}

fn write_hcp_id(out: &mut Vec<u8>, id: &str) {
    let data = id.as_bytes();
    out.extend_from_slice(b"8BIM");
    out.extend_from_slice(b"hcpI");
    push_be_u32(out, data.len() as u32);
    out.extend_from_slice(data);
    if data.len() % 2 == 1 {
        out.push(0);
    }
}

fn write_pascal_name(out: &mut Vec<u8>, name: &str) {
    let bytes = name.as_bytes();
    let len = bytes.len().min(255);
    out.push(len as u8);
    out.extend_from_slice(&bytes[..len]);
    let total = 1 + len;
    let pad = (4 - (total % 4)) % 4;
    for _ in 0..pad {
        out.push(0);
    }
}

fn parse_layer_info(bytes: &[u8], width: u32, height: u32) -> Result<(Vec<PsdLayer>, usize), String> {
    if bytes.len() < 4 {
        return Err("truncated_layers".to_string());
    }
    let info_len = read_be_u32(bytes, 0)? as usize;
    if 4 + info_len > bytes.len() {
        return Err("truncated_layers".to_string());
    }
    let info = &bytes[4..4 + info_len];
    if info.len() < 2 {
        return Ok((Vec::new(), 4 + info_len));
    }
    let count_raw = read_be_i16(info, 0)?;
    let count = count_raw.unsigned_abs() as usize;
    let mut offset = 2usize;
    let mut records = Vec::with_capacity(count);
    for _ in 0..count {
        let (record, next) = parse_one_record(info, offset, width, height)?;
        records.push(record);
        offset = next;
    }
    for record in &mut records {
        offset = read_channel_pixels(info, offset, record, width, height)?;
    }

    Ok((collapse_records(records), 4 + info_len))
}

struct ParsedRecord {
    name: String,
    visible: bool,
    opacity: u8,
    blend: String,
    section: Option<u32>,
    id: String,
    top: i32,
    left: i32,
    bottom: i32,
    right: i32,
    channel_lens: Vec<(i16, u32)>,
    rgba: Option<Vec<u8>>,
    mask: Option<Vec<u8>>,
}

fn parse_one_record(
    bytes: &[u8],
    offset: usize,
    _width: u32,
    _height: u32,
) -> Result<(ParsedRecord, usize), String> {
    if offset + 16 > bytes.len() {
        return Err("truncated_record".to_string());
    }
    let top = read_be_i32(bytes, offset)?;
    let left = read_be_i32(bytes, offset + 4)?;
    let bottom = read_be_i32(bytes, offset + 8)?;
    let right = read_be_i32(bytes, offset + 12)?;
    let mut cur = offset + 16;
    let channel_count = read_be_u16(bytes, cur)? as usize;
    cur += 2;
    // Photoshop allows at most 56 channels. A larger count is a truncated or hostile record.
    if channel_count > 64 {
        return Err("bad_channel".to_string());
    }
    let mut channel_lens = Vec::with_capacity(channel_count);
    for _ in 0..channel_count {
        let id = read_be_i16(bytes, cur)?;
        let len = read_be_u32(bytes, cur + 2)?;
        channel_lens.push((id, len));
        cur += 6;
    }
    if cur + 16 > bytes.len() {
        return Err("truncated_record".to_string());
    }
    if &bytes[cur..cur + 4] != b"8BIM" {
        return Err("bad_blend_sig".to_string());
    }
    let blend = blend_from_key(&bytes[cur + 4..cur + 8]);
    let opacity = bytes[cur + 8];
    let flags = bytes[cur + 10];
    let visible = flags & 0x02 == 0;
    // signature(4) + key(4) + opacity + clipping + flags + filler
    cur += 12;
    let extra_len = read_be_u32(bytes, cur)? as usize;
    cur += 4;
    let extra_end = cur + extra_len;
    if extra_end > bytes.len() {
        return Err("truncated_extra".to_string());
    }
    let extra = &bytes[cur..extra_end];
    let (name, section, id) = parse_extra(extra)?;
    Ok((
        ParsedRecord {
            name,
            visible,
            opacity,
            blend,
            section,
            id,
            top,
            left,
            bottom,
            right,
            channel_lens,
            rgba: None,
            mask: None,
        },
        extra_end,
    ))
}

fn parse_extra(extra: &[u8]) -> Result<(String, Option<u32>, String), String> {
    if extra.len() < 4 {
        return Ok(("Layer".to_string(), None, String::new()));
    }
    let mask_len = read_be_u32(extra, 0)? as usize;
    let mut cur = 4 + mask_len;
    if cur + 4 > extra.len() {
        return Ok(("Layer".to_string(), None, String::new()));
    }
    let ranges_len = read_be_u32(extra, cur)? as usize;
    cur += 4 + ranges_len;
    if cur >= extra.len() {
        return Ok(("Layer".to_string(), None, String::new()));
    }
    let name_len = extra[cur] as usize;
    cur += 1;
    if cur + name_len > extra.len() {
        return Err("bad_name".to_string());
    }
    let mut name = String::from_utf8_lossy(&extra[cur..cur + name_len]).to_string();
    let total = 1 + name_len;
    let pad = (4 - (total % 4)) % 4;
    cur += name_len + pad;

    let mut section = None;
    let mut id = String::new();
    while cur + 12 <= extra.len() {
        if &extra[cur..cur + 4] != b"8BIM" && &extra[cur..cur + 4] != b"8B64" {
            break;
        }
        let key = &extra[cur + 4..cur + 8];
        let data_len = read_be_u32(extra, cur + 8)? as usize;
        let data_at = cur + 12;
        let data_end = data_at + data_len;
        if data_end > extra.len() {
            break;
        }
        if (key == b"lsct" || key == b"lsdk") && data_len >= 4 {
            section = Some(read_be_u32(extra, data_at)?);
        } else if key == b"hcpI" {
            id = String::from_utf8_lossy(&extra[data_at..data_end])
                .trim_end_matches('\0')
                .to_string();
        } else if key == b"luni" {
            if let Some(unicode) = read_luni(&extra[data_at..data_end]) {
                if !unicode.is_empty() {
                    name = unicode;
                }
            }
        } else if key == b"lyid" && data_len >= 4 && id.is_empty() {
            id = format!("ly{}", read_be_u32(extra, data_at)?);
        }
        cur = data_end + (data_len % 2);
    }
    Ok((name, section, id))
}

/// Reads a `luni` payload: character count, then UTF-16BE, including the trailing null.
fn read_luni(data: &[u8]) -> Option<String> {
    if data.len() < 4 {
        return None;
    }
    let count = read_be_u32(data, 0).ok()? as usize;
    let end = 4usize.checked_add(count.checked_mul(2)?)?;
    if end > data.len() {
        return None;
    }
    let units: Vec<u16> = data[4..end]
        .chunks_exact(2)
        .map(|pair| u16::from_be_bytes([pair[0], pair[1]]))
        .collect();
    Some(String::from_utf16_lossy(&units).trim_end_matches('\0').to_string())
}

/// Reads each channel and places it on a full-canvas buffer using the layer bounds.
fn read_channel_pixels(
    bytes: &[u8],
    mut offset: usize,
    record: &mut ParsedRecord,
    width: u32,
    height: u32,
) -> Result<usize, String> {
    let plane_w = record.right.saturating_sub(record.left).max(0) as usize;
    let plane_h = record.bottom.saturating_sub(record.top).max(0) as usize;
    let area = (plane_w as u64).saturating_mul(plane_h as u64);
    if area > (MAX_EDGE as u64) * (MAX_EDGE as u64) {
        return Err("too_large".to_string());
    }
    let canvas = (width as usize) * (height as usize);
    let mut planes: Vec<(i16, Vec<u8>)> = Vec::new();
    for &(id, len) in &record.channel_lens {
        let len = len as usize;
        let end = offset.checked_add(len).ok_or_else(|| "truncated_channels".to_string())?;
        if end > bytes.len() {
            return Err("truncated_channels".to_string());
        }
        let plane = if plane_w == 0 || plane_h == 0 || len < 2 {
            Vec::new()
        } else {
            let compression = read_be_u16(bytes, offset)?;
            decode_plane(compression, &bytes[offset + 2..end], plane_w, plane_h)?
        };
        planes.push((id, plane));
        offset = end;
    }
    if record.section.is_some() {
        return Ok(offset);
    }
    let mut rgba = vec![0u8; canvas * 4];
    let mut had_alpha = false;
    let mut mask = None;
    for (id, plane) in planes {
        let offset_byte = match id {
            -1 => {
                had_alpha = true;
                3
            }
            0 => 0,
            1 => 1,
            2 => 2,
            -2 => {
                mask = Some(scatter_mask(&plane, width, height, record, plane_w, plane_h));
                continue;
            }
            _ => continue,
        };
        scatter_plane(&mut rgba, width, height, &plane, record, plane_w, plane_h, offset_byte);
    }
    if !had_alpha && plane_w > 0 && plane_h > 0 {
        let solid = vec![255u8; plane_w * plane_h];
        scatter_plane(&mut rgba, width, height, &solid, record, plane_w, plane_h, 3);
    }
    record.rgba = Some(rgba);
    record.mask = mask;
    Ok(offset)
}

/// Copies one channel of a layer rectangle onto the full canvas. Pixels outside the canvas are dropped.
fn scatter_plane(
    rgba: &mut [u8],
    doc_w: u32,
    doc_h: u32,
    plane: &[u8],
    record: &ParsedRecord,
    plane_w: usize,
    plane_h: usize,
    channel: usize,
) {
    let doc_w = doc_w as i32;
    let doc_h = doc_h as i32;
    for y in 0..plane_h {
        let dy = record.top + y as i32;
        if dy < 0 || dy >= doc_h {
            continue;
        }
        for x in 0..plane_w {
            let dx = record.left + x as i32;
            if dx < 0 || dx >= doc_w {
                continue;
            }
            let src = y * plane_w + x;
            if src >= plane.len() {
                continue;
            }
            let dst = ((dy as usize) * (doc_w as usize) + (dx as usize)) * 4 + channel;
            if dst < rgba.len() {
                rgba[dst] = plane[src];
            }
        }
    }
}

/// Places a layer mask onto a full-canvas A8 buffer. Missing samples stay hidden (0).
fn scatter_mask(plane: &[u8], doc_w: u32, doc_h: u32, record: &ParsedRecord, plane_w: usize, plane_h: usize) -> Vec<u8> {
    let mut mask = vec![0u8; (doc_w as usize) * (doc_h as usize)];
    let doc_w = doc_w as i32;
    let doc_h = doc_h as i32;
    for y in 0..plane_h {
        let dy = record.top + y as i32;
        if dy < 0 || dy >= doc_h {
            continue;
        }
        for x in 0..plane_w {
            let dx = record.left + x as i32;
            if dx < 0 || dx >= doc_w {
                continue;
            }
            let src = y * plane_w + x;
            if src >= plane.len() {
                continue;
            }
            mask[(dy as usize) * (doc_w as usize) + (dx as usize)] = plane[src];
        }
    }
    mask
}

/// File order is bottom-first. A type-3 divider opens a group; type 1 or 2 names and closes it.
/// An unclosed divider is dropped so those layers stay at the root instead of failing import.
fn collapse_records(records: Vec<ParsedRecord>) -> Vec<PsdLayer> {
    let mut stack: Vec<String> = vec![String::new()];
    let mut layers: Vec<PsdLayer> = Vec::new();
    let mut open_groups = 0u32;
    for record in records {
        match record.section {
            Some(3) => {
                // Leading NUL cannot appear in a stored layer id, so this cannot collide with one.
                let placeholder = format!("\u{0}group-{open_groups}");
                open_groups += 1;
                stack.push(placeholder);
            }
            Some(1) | Some(2) => {
                let id = take_layer_id(&layers, record.id, "g");
                if stack.len() > 1 {
                    let placeholder = stack.pop().unwrap_or_default();
                    for layer in &mut layers {
                        if layer.parent_id == placeholder {
                            layer.parent_id = id.clone();
                        }
                    }
                }
                let parent = stack.last().cloned().unwrap_or_default();
                layers.push(PsdLayer {
                    id,
                    name: record.name,
                    visible: record.visible,
                    opacity: record.opacity,
                    blend: record.blend,
                    kind: PsdLayerKind::Group,
                    parent_id: parent,
                    rgba: None,
                    mask: None,
                });
            }
            _ => {
                let id = take_layer_id(&layers, record.id, "l");
                let parent = stack.last().cloned().unwrap_or_default();
                layers.push(PsdLayer {
                    id,
                    name: record.name,
                    visible: record.visible,
                    opacity: record.opacity,
                    blend: record.blend,
                    kind: PsdLayerKind::Paint,
                    parent_id: parent,
                    rgba: record.rgba,
                    mask: record.mask,
                });
            }
        }
    }
    for layer in &mut layers {
        if layer.parent_id.starts_with('\u{0}') {
            layer.parent_id.clear();
        }
    }
    layers
}

/// Picks a layer id that is unique in `layers`. Empty or repeated file ids get a suffix.
fn take_layer_id(layers: &[PsdLayer], preferred: String, prefix: &str) -> String {
    let mut id = if preferred.is_empty() {
        format!("{prefix}{}", layers.len())
    } else {
        preferred
    };
    while layers.iter().any(|layer| layer.id == id) {
        id = format!("{id}-{}", layers.len());
    }
    id
}

fn merge_preview(doc: &PsdDoc) -> Vec<u8> {
    let n = (doc.width as usize) * (doc.height as usize);
    let mut out = vec![0u8; n * 4];
    for i in 0..n {
        out[i * 4] = doc.paper[0];
        out[i * 4 + 1] = doc.paper[1];
        out[i * 4 + 2] = doc.paper[2];
        out[i * 4 + 3] = 255;
    }
    for layer in &doc.layers {
        if layer.kind != PsdLayerKind::Paint || !layer.visible {
            continue;
        }
        let Some(rgba) = &layer.rgba else {
            continue;
        };
        let opacity = layer.opacity as u32;
        for i in 0..n {
            let src = [
                rgba[i * 4],
                rgba[i * 4 + 1],
                rgba[i * 4 + 2],
                ((rgba[i * 4 + 3] as u32 * opacity) / 255) as u8,
            ];
            let mask = layer.mask.as_ref().map(|m| m[i]).unwrap_or(255);
            let sa = ((src[3] as u32 * mask as u32) / 255) as u8;
            source_over(&mut out[i * 4..i * 4 + 4], [src[0], src[1], src[2], sa]);
        }
    }
    out
}

fn source_over(dst: &mut [u8], src: [u8; 4]) {
    let sa = src[3] as u32;
    if sa == 0 {
        return;
    }
    if sa == 255 {
        dst.copy_from_slice(&src);
        return;
    }
    let da = dst[3] as u32;
    let out_a = sa + (da * (255 - sa) + 127) / 255;
    for c in 0..3 {
        let s = src[c] as u32 * sa;
        let d = dst[c] as u32 * da * (255 - sa) / 255;
        dst[c] = if out_a == 0 {
            0
        } else {
            ((s + d) / out_a).min(255) as u8
        };
    }
    dst[3] = out_a.min(255) as u8;
}

fn blend_key(name: &str) -> [u8; 4] {
    *match name {
        "multiply" => b"mul ",
        "screen" => b"scrn",
        "overlay" => b"over",
        "darken" => b"dark",
        "lighten" => b"lite",
        "color-dodge" => b"div ",
        "color-burn" => b"idiv",
        "hard-light" => b"hLit",
        "soft-light" => b"sLit",
        "difference" => b"diff",
        "exclusion" => b"smud",
        "hue" => b"hue ",
        "saturation" => b"sat ",
        "color" => b"colr",
        "luminosity" => b"lum ",
        _ => b"norm",
    }
}

fn blend_from_key(key: &[u8]) -> String {
    match key {
        b"mul " => "multiply",
        b"scrn" => "screen",
        b"over" => "overlay",
        b"dark" => "darken",
        b"lite" => "lighten",
        b"div " => "color-dodge",
        b"idiv" => "color-burn",
        b"hLit" => "hard-light",
        b"sLit" => "soft-light",
        b"diff" => "difference",
        b"smud" => "exclusion",
        b"hue " => "hue",
        b"sat " => "saturation",
        b"colr" => "color",
        b"lum " => "luminosity",
        _ => "source-over",
    }
    .to_string()
}

fn parse_hex(hex: &str) -> [u8; 4] {
    let text = hex.trim().trim_start_matches('#');
    let full = if text.len() == 3 {
        text.chars().flat_map(|c| [c, c]).collect::<String>()
    } else {
        text.to_string()
    };
    if full.len() != 6 {
        return [255, 255, 255, 255];
    }
    let r = u8::from_str_radix(&full[0..2], 16).unwrap_or(255);
    let g = u8::from_str_radix(&full[2..4], 16).unwrap_or(255);
    let b = u8::from_str_radix(&full[4..6], 16).unwrap_or(255);
    [r, g, b, 255]
}

fn fail(error: &str) -> String {
    json!({ "ok": false, "error": error }).to_string()
}

fn push_be_u16(out: &mut Vec<u8>, value: u16) {
    out.extend_from_slice(&value.to_be_bytes());
}

fn push_be_i16(out: &mut Vec<u8>, value: i16) {
    out.extend_from_slice(&value.to_be_bytes());
}

fn push_be_u32(out: &mut Vec<u8>, value: u32) {
    out.extend_from_slice(&value.to_be_bytes());
}

fn read_be_u16(bytes: &[u8], at: usize) -> Result<u16, String> {
    bytes
        .get(at..at + 2)
        .and_then(|slice| slice.try_into().ok())
        .map(u16::from_be_bytes)
        .ok_or_else(|| "truncated".to_string())
}

fn read_be_i16(bytes: &[u8], at: usize) -> Result<i16, String> {
    bytes
        .get(at..at + 2)
        .and_then(|slice| slice.try_into().ok())
        .map(i16::from_be_bytes)
        .ok_or_else(|| "truncated".to_string())
}

fn read_be_i32(bytes: &[u8], at: usize) -> Result<i32, String> {
    bytes
        .get(at..at + 4)
        .and_then(|slice| slice.try_into().ok())
        .map(i32::from_be_bytes)
        .ok_or_else(|| "truncated".to_string())
}

fn read_be_u32(bytes: &[u8], at: usize) -> Result<u32, String> {
    bytes
        .get(at..at + 4)
        .and_then(|slice| slice.try_into().ok())
        .map(u32::from_be_bytes)
        .ok_or_else(|| "truncated".to_string())
}

/// Writes one channel as RLE, or raw when a row cannot fit in a u16 count.
fn encode_channel(plane: &[u8], width: usize, height: usize) -> Vec<u8> {
    let mut out = Vec::new();
    if let Some(packed) = try_pack_plane(plane, width, height) {
        push_be_u16(&mut out, 1);
        out.extend(packed);
        return out;
    }
    push_be_u16(&mut out, 0);
    out.extend_from_slice(plane);
    out
}

/// PackBits the plane, prefixed by per-row byte counts. `None` when a row exceeds u16.
fn try_pack_plane(plane: &[u8], width: usize, height: usize) -> Option<Vec<u8>> {
    if width == 0 || height == 0 {
        return Some(Vec::new());
    }
    let mut counts = Vec::with_capacity(height * 2);
    let mut rows = Vec::new();
    for y in 0..height {
        let start = y * width;
        let packed = packbits(&plane[start..start + width]);
        let count = u16::try_from(packed.len()).ok()?;
        counts.extend_from_slice(&count.to_be_bytes());
        rows.extend(packed);
    }
    counts.extend(rows);
    Some(counts)
}

/// Writes the composited image. RLE when every row fits a u16 count, otherwise raw planes.
fn write_merged_image(out: &mut Vec<u8>, merged: &[u8], width: usize, height: usize) {
    if let Some(packed) = try_pack_merged(merged, width, height) {
        push_be_u16(out, 1);
        out.extend(packed);
        return;
    }
    push_be_u16(out, 0);
    let pixels = width.saturating_mul(height);
    for channel in 0..4 {
        for i in 0..pixels {
            let at = i * 4 + channel;
            out.push(merged.get(at).copied().unwrap_or(0));
        }
    }
}

/// PackBits the merged image as four planes. `None` when any row exceeds a u16 byte count.
fn try_pack_merged(merged: &[u8], width: usize, height: usize) -> Option<Vec<u8>> {
    if width == 0 || height == 0 {
        return Some(Vec::new());
    }
    let mut counts = Vec::new();
    let mut rows = Vec::new();
    for channel in 0..4 {
        for y in 0..height {
            let mut row = vec![0u8; width];
            for x in 0..width {
                let at = (y * width + x) * 4 + channel;
                row[x] = *merged.get(at)?;
            }
            let packed = packbits(&row);
            let count = u16::try_from(packed.len()).ok()?;
            counts.extend_from_slice(&count.to_be_bytes());
            rows.extend(packed);
        }
    }
    counts.extend(rows);
    Some(counts)
}

/// PackBits one scanline. Repeats and literals are at most 128 bytes.
fn packbits(row: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < row.len() {
        let mut run = 1;
        while i + run < row.len() && row[i + run] == row[i] && run < 128 {
            run += 1;
        }
        if run >= 2 {
            out.push((1 - run as i16) as u8);
            out.push(row[i]);
            i += run;
            continue;
        }
        let start = i;
        i += 1;
        while i < row.len() && i - start < 128 {
            if i + 2 < row.len() && row[i] == row[i + 1] && row[i] == row[i + 2] {
                break;
            }
            i += 1;
        }
        let literal = &row[start..i];
        out.push((literal.len() - 1) as u8);
        out.extend_from_slice(literal);
    }
    out
}

/// Decodes one channel plane. Compression 0 raw, 1 RLE, 2 ZIP, 3 ZIP with prediction.
fn decode_plane(compression: u16, data: &[u8], width: usize, height: usize) -> Result<Vec<u8>, String> {
    let expected = width.checked_mul(height).ok_or_else(|| "too_large".to_string())?;
    if expected == 0 {
        return Ok(Vec::new());
    }
    match compression {
        0 => {
            if data.len() < expected {
                return Err("bad_channel_size".to_string());
            }
            Ok(data[..expected].to_vec())
        }
        1 => decode_rle(data, width, height),
        2 => inflate_exact(data, expected),
        3 => {
            let mut raw = inflate_exact(data, expected)?;
            unpredict(&mut raw, width);
            Ok(raw)
        }
        _ => Err("unsupported_compression".to_string()),
    }
}

/// Unpacks Photoshop RLE: a u16 byte count per row, then PackBits rows.
fn decode_rle(data: &[u8], width: usize, height: usize) -> Result<Vec<u8>, String> {
    let table = height.checked_mul(2).ok_or_else(|| "too_large".to_string())?;
    if data.len() < table {
        return Err("bad_rle".to_string());
    }
    let mut out = Vec::with_capacity(width * height);
    let mut cursor = table;
    for row in 0..height {
        let count = u16::from_be_bytes([data[row * 2], data[row * 2 + 1]]) as usize;
        let end = cursor + count;
        if end > data.len() {
            return Err("bad_rle".to_string());
        }
        out.extend(unpack_rle_row(&data[cursor..end], width)?);
        cursor = end;
    }
    Ok(out)
}

/// Unpacks one PackBits row to exactly `width` bytes.
fn unpack_rle_row(src: &[u8], width: usize) -> Result<Vec<u8>, String> {
    let mut out = Vec::with_capacity(width);
    let mut i = 0;
    while out.len() < width {
        if i >= src.len() {
            return Err("bad_rle".to_string());
        }
        let n = src[i] as i8;
        i += 1;
        if n >= 0 {
            let count = n as usize + 1;
            if i + count > src.len() {
                return Err("bad_rle".to_string());
            }
            out.extend_from_slice(&src[i..i + count]);
            i += count;
        } else if n != -128 {
            let count = (-n as usize) + 1;
            if i >= src.len() {
                return Err("bad_rle".to_string());
            }
            out.extend(std::iter::repeat(src[i]).take(count));
            i += 1;
        }
    }
    if out.len() != width {
        return Err("bad_rle".to_string());
    }
    Ok(out)
}

/// Inflates a ZIP channel. Tries the zlib wrapper Photoshop writes, then raw deflate.
/// Stops one byte past the expected plane so a tiny payload cannot expand without bound.
fn inflate_exact(data: &[u8], expected: usize) -> Result<Vec<u8>, String> {
    let zlib = ZlibDecoder::new(data);
    if let Ok(out) = read_capped(zlib, expected) {
        return Ok(out);
    }
    let raw = DeflateDecoder::new(data);
    read_capped(raw, expected)
}

/// Reads at most `expected + 1` bytes and accepts only an exact plane.
fn read_capped(reader: impl Read, expected: usize) -> Result<Vec<u8>, String> {
    let mut limited = reader.take((expected as u64).saturating_add(1));
    let mut out = Vec::new();
    Read::read_to_end(&mut limited, &mut out).map_err(|_| "bad_zip".to_string())?;
    if out.len() != expected {
        return Err("bad_zip".to_string());
    }
    Ok(out)
}

/// Undoes ZIP prediction: each byte is a delta from the byte to its left.
fn unpredict(plane: &mut [u8], width: usize) {
    if width == 0 {
        return;
    }
    for row in plane.chunks_mut(width) {
        for i in 1..row.len() {
            row[i] = row[i].wrapping_add(row[i - 1]);
        }
    }
}

/// Reads the composited image at the end of a PSD into one straight RGBA buffer.
fn read_merged(bytes: &[u8], channels: u16, width: u32, height: u32) -> Result<Vec<u8>, String> {
    if channels < 3 || bytes.len() < 2 {
        return Err("truncated".to_string());
    }
    let compression = read_be_u16(bytes, 0)?;
    let w = width as usize;
    let h = height as usize;
    let ch = channels as usize;
    let expected = w.checked_mul(h).and_then(|n| n.checked_mul(ch)).ok_or_else(|| "too_large".to_string())?;
    let raw = match compression {
        0 => {
            if bytes.len() < 2 + expected {
                return Err("truncated".to_string());
            }
            bytes[2..2 + expected].to_vec()
        }
        1 => {
            let mut image = Vec::with_capacity(expected);
            let table = h * ch * 2;
            if bytes.len() < 2 + table {
                return Err("bad_rle".to_string());
            }
            let data = &bytes[2..];
            let mut cursor = table;
            for row in 0..(ch * h) {
                let count = u16::from_be_bytes([data[row * 2], data[row * 2 + 1]]) as usize;
                let end = cursor + count;
                if end > data.len() {
                    return Err("bad_rle".to_string());
                }
                image.extend(unpack_rle_row(&data[cursor..end], w)?);
                cursor = end;
            }
            image
        }
        2 => inflate_exact(&bytes[2..], expected)?,
        3 => {
            let mut raw = inflate_exact(&bytes[2..], expected)?;
            for plane in raw.chunks_mut(w * h) {
                unpredict(plane, w);
            }
            raw
        }
        _ => return Err("unsupported_compression".to_string()),
    };
    if raw.len() != expected {
        return Err("bad_channel_size".to_string());
    }
    let n = w * h;
    let mut rgba = vec![0u8; n * 4];
    for i in 0..n {
        rgba[i * 4] = raw[i];
        rgba[i * 4 + 1] = raw[n + i];
        rgba[i * 4 + 2] = raw[n * 2 + i];
        rgba[i * 4 + 3] = if ch >= 4 { raw[n * 3 + i] } else { 255 };
    }
    Ok(rgba)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn solid(width: u32, height: u32, rgba: [u8; 4]) -> Vec<u8> {
        let mut out = vec![0u8; (width * height * 4) as usize];
        for chunk in out.chunks_exact_mut(4) {
            chunk.copy_from_slice(&rgba);
        }
        out
    }

    #[test]
    fn psd_round_trips_layers_and_meta() {
        let doc = PsdDoc {
            width: 4,
            height: 2,
            paper: [255, 255, 255, 255],
            active_id: "a".into(),
            document_id: "doc-1".into(),
            head: 7,
            layers: vec![
                PsdLayer {
                    id: "a".into(),
                    name: "Base".into(),
                    visible: true,
                    opacity: 255,
                    blend: "source-over".into(),
                    kind: PsdLayerKind::Paint,
                    parent_id: String::new(),
                    rgba: Some(solid(4, 2, [10, 20, 30, 255])),
                    mask: None,
                },
                PsdLayer {
                    id: "g".into(),
                    name: "Group".into(),
                    visible: true,
                    opacity: 255,
                    blend: "source-over".into(),
                    kind: PsdLayerKind::Group,
                    parent_id: String::new(),
                    rgba: None,
                    mask: None,
                },
                PsdLayer {
                    id: "b".into(),
                    name: "墨水".into(),
                    visible: true,
                    opacity: 128,
                    blend: "multiply".into(),
                    kind: PsdLayerKind::Paint,
                    parent_id: "g".into(),
                    rgba: Some(solid(4, 2, [200, 0, 0, 255])),
                    mask: None,
                },
            ],
        };
        let bytes = encode_psd(&doc).expect("encode");
        let back = decode_psd(&bytes).expect("decode");
        assert_eq!(back.width, 4);
        assert_eq!(back.height, 2);
        assert_eq!(back.document_id, "doc-1");
        assert_eq!(back.head, 7);
        assert_eq!(back.layers.len(), 3);
        let ink = back.layers.iter().find(|layer| layer.id == "b").expect("ink");
        assert_eq!(ink.name, "墨水");
        assert_eq!(ink.parent_id, "g");
        assert_eq!(ink.blend, "multiply");
        assert_eq!(ink.opacity, 128);
        assert_eq!(&ink.rgba.as_ref().unwrap()[0..4], &[200, 0, 0, 255]);
        let base = back.layers.iter().find(|layer| layer.id == "a").expect("base");
        assert_eq!(&base.rgba.as_ref().unwrap()[0..4], &[10, 20, 30, 255]);
    }

    #[test]
    fn json_envelope_encode_decode() {
        let rgba = STANDARD.encode(solid(2, 2, [1, 2, 3, 255]));
        let request = json!({
            "op": "encode",
            "width": 2,
            "height": 2,
            "paperHex": "#ffffff",
            "activeId": "l0",
            "documentId": "d",
            "head": 1,
            "layers": [{
                "id": "l0",
                "name": "L",
                "visible": true,
                "opacity": 1.0,
                "blend": "source-over",
                "kind": "paint",
                "parentId": "",
                "rgbaB64": rgba
            }]
        })
        .to_string();
        let encoded: Value = serde_json::from_str(&psd_json(&request)).unwrap();
        assert_eq!(encoded["ok"], true);
        let decoded: Value = serde_json::from_str(&psd_json(&json!({
            "op": "decode",
            "psdBase64": encoded["psdBase64"]
        })
        .to_string()))
        .unwrap();
        assert_eq!(decoded["ok"], true);
        assert_eq!(decoded["documentId"], "d");
        assert_eq!(decoded["layers"][0]["name"], "L");
    }

    #[test]
    fn zip_channel_and_partial_bounds_round_trip() {
        use std::io::Write;
        let plane = [9u8, 8, 7, 6];
        let mut enc = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
        enc.write_all(&plane).unwrap();
        let zipped = enc.finish().unwrap();
        assert_eq!(decode_plane(2, &zipped, 2, 2).unwrap(), plane);

        let mut rgba = vec![0u8; 2 * 2 * 4];
        let record = ParsedRecord {
            name: String::new(),
            visible: true,
            opacity: 255,
            blend: String::new(),
            section: None,
            id: String::new(),
            top: 0,
            left: 1,
            bottom: 1,
            right: 2,
            channel_lens: Vec::new(),
            rgba: None,
            mask: None,
        };
        scatter_plane(&mut rgba, 2, 2, &[9], &record, 1, 1, 0);
        assert_eq!(rgba[4], 9);
        assert_eq!(rgba[0], 0);
    }

    #[test]
    fn flat_rgb_psd_becomes_one_layer() {
        let mut bytes = Vec::new();
        bytes.extend_from_slice(b"8BPS");
        bytes.extend_from_slice(&1u16.to_be_bytes());
        bytes.extend_from_slice(&[0; 6]);
        bytes.extend_from_slice(&3u16.to_be_bytes());
        bytes.extend_from_slice(&1u32.to_be_bytes());
        bytes.extend_from_slice(&2u32.to_be_bytes());
        bytes.extend_from_slice(&8u16.to_be_bytes());
        bytes.extend_from_slice(&3u16.to_be_bytes());
        bytes.extend_from_slice(&0u32.to_be_bytes());
        bytes.extend_from_slice(&0u32.to_be_bytes());
        bytes.extend_from_slice(&0u32.to_be_bytes());
        bytes.extend_from_slice(&0u16.to_be_bytes());
        bytes.extend_from_slice(&[10, 20, 1, 2, 3, 4]);
        let doc = decode_psd(&bytes).expect("flat");
        assert_eq!(doc.layers.len(), 1);
        let rgba = doc.layers[0].rgba.as_ref().unwrap();
        assert_eq!(&rgba[0..4], &[10, 1, 3, 255]);
        assert_eq!(&rgba[4..8], &[20, 2, 4, 255]);
    }

    fn blank_record(section: Option<u32>, id: &str) -> ParsedRecord {
        ParsedRecord {
            name: id.to_string(),
            visible: true,
            opacity: 255,
            blend: "source-over".into(),
            section,
            id: id.to_string(),
            top: 0,
            left: 0,
            bottom: 0,
            right: 0,
            channel_lens: Vec::new(),
            rgba: None,
            mask: None,
        }
    }

    #[test]
    fn unclosed_group_divider_keeps_layers_at_the_root() {
        let layers = collapse_records(vec![
            blank_record(Some(3), ""),
            blank_record(None, "ink"),
        ]);
        assert_eq!(layers.len(), 1);
        assert_eq!(layers[0].id, "ink");
        assert_eq!(layers[0].parent_id, "");
    }

    #[test]
    fn repeated_layer_ids_are_split() {
        let layers = collapse_records(vec![blank_record(None, "ink"), blank_record(None, "ink")]);
        assert_eq!(layers[0].id, "ink");
        assert_ne!(layers[1].id, layers[0].id);
    }

    #[test]
    fn merged_image_falls_back_to_raw_when_a_row_exceeds_u16() {
        let width = 70_000usize;
        let mut merged = vec![0u8; width * 4];
        for x in 0..width {
            merged[x * 4] = (x % 251) as u8;
            merged[x * 4 + 3] = 255;
        }
        let mut bytes = Vec::new();
        write_merged_image(&mut bytes, &merged, width, 1);
        assert_eq!(u16::from_be_bytes([bytes[0], bytes[1]]), 0);
        let back = read_merged(&bytes, 4, width as u32, 1).expect("raw merged");
        assert_eq!(back[0], merged[0]);
        assert_eq!(back[(width - 1) * 4], merged[(width - 1) * 4]);
    }
}
