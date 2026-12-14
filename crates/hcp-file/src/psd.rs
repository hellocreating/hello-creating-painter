//! Photoshop `.psd` subset for **import / export only**.
//!
//! Default save/export for HCP is `.hcpcan`. This module writes 8-bit RGB+A
//! layered PSD that HCP can read back. It does not implement full PS blending.

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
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

    // Merged image data (raw, compression 0)
    let merged = merge_preview(doc);
    push_be_u16(&mut out, 0);
    for channel in 0..4 {
        for i in 0..pixel_count {
            out.push(merged[i * 4 + channel]);
        }
    }

    if out.len() > MAX_BYTES {
        return Err("too_large".to_string());
    }
    Ok(out)
}

/// Decodes an HCP-written PSD subset back into a [`PsdDoc`].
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
    let mut offset = 26;
    let color_len = read_be_u32(bytes, offset)? as usize;
    offset += 4 + color_len;
    let res_len = read_be_u32(bytes, offset)? as usize;
    offset += 4;
    let meta = parse_hcp_resource(&bytes[offset..offset + res_len])?;
    offset += res_len;
    let layer_len = read_be_u32(bytes, offset)? as usize;
    offset += 4;
    let layer_end = offset + layer_len;
    let (layers, _) = parse_layer_info(&bytes[offset..layer_end], width, height)?;
    offset = layer_end;
    // Skip merged image (optional for round-trip of layers)
    let _ = (channels, offset);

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
    let mut layer_records = Vec::new();
    let mut channel_data = Vec::new();
    for record in &records {
        write_layer_record(&mut layer_records, record, doc.width, doc.height)?;
        write_channel_image_data(&mut channel_data, record, doc.width, doc.height)?;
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

/// Emits Photoshop top-first records, expanding groups into open/close dividers.
fn expand_psd_records(doc: &PsdDoc) -> Result<Vec<FlatRecord>, String> {
    let mut out = Vec::new();
    // Walk top-to-bottom (reverse of HCP bottom-to-top).
    emit_children(doc, "", &mut out)?;
    Ok(out)
}

fn emit_children(doc: &PsdDoc, parent: &str, out: &mut Vec<FlatRecord>) -> Result<(), String> {
    let children: Vec<&PsdLayer> = doc
        .layers
        .iter()
        .filter(|layer| layer.parent_id == parent)
        .collect();
    for layer in children.into_iter().rev() {
        match layer.kind {
            PsdLayerKind::Group => {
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
                emit_children(doc, &layer.id, out)?;
                out.push(FlatRecord {
                    name: "</Layer group>".to_string(),
                    visible: true,
                    opacity: 255,
                    blend: *b"norm",
                    kind: FlatKind::GroupClose,
                    rgba: None,
                    mask: None,
                    id: format!("{}-close", layer.id),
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

fn write_layer_record(out: &mut Vec<u8>, record: &FlatRecord, width: u32, height: u32) -> Result<(), String> {
    // Bounds: entire canvas
    push_be_u32(out, 0);
    push_be_u32(out, 0);
    push_be_u32(out, height);
    push_be_u32(out, width);

    let has_mask = record.mask.is_some();
    let channel_count: u16 = if matches!(record.kind, FlatKind::Paint) {
        if has_mask {
            5
        } else {
            4
        }
    } else {
        4
    };
    push_be_u16(out, channel_count);

    let channel_bytes = (width as usize) * (height as usize);
    let channel_ids: Vec<i16> = if has_mask {
        vec![-1, 0, 1, 2, -2]
    } else {
        vec![-1, 0, 1, 2]
    };
    for id in channel_ids {
        push_be_i16(out, id);
        // compression(2) + raw bytes
        push_be_u32(out, (2 + channel_bytes) as u32);
    }

    out.extend_from_slice(b"8BIM");
    out.extend_from_slice(&record.blend);
    out.push(record.opacity);
    out.push(0); // clipping
    let mut flags = 0u8;
    if !record.visible {
        flags |= 0x02;
    }
    out.push(flags);
    out.push(0); // filler

    let mut extra = Vec::new();
    // Layer mask data
    if let Some(mask) = &record.mask {
        let _ = mask;
        push_be_u32(&mut extra, 20);
        push_be_u32(&mut extra, 0);
        push_be_u32(&mut extra, 0);
        push_be_u32(&mut extra, height);
        push_be_u32(&mut extra, width);
        extra.push(255); // default color
        extra.push(0); // flags
        push_be_u16(&mut extra, 0); // padding
    } else {
        push_be_u32(&mut extra, 0);
    }
    // Blending ranges
    push_be_u32(&mut extra, 0);
    // Name (Pascal, padded to 4)
    write_pascal_name(&mut extra, &record.name);
    // Additional layer info
    match record.kind {
        FlatKind::GroupOpen => write_lsct(&mut extra, 1),
        FlatKind::GroupClose => write_lsct(&mut extra, 3),
        FlatKind::Paint => {}
    }
    // Store HCP layer id in 'luni' is Unicode name — skip; use 'TySh' no.
    // Private 'hcpI' key for id round-trip
    write_hcp_id(&mut extra, &record.id);

    push_be_u32(out, extra.len() as u32);
    out.extend_from_slice(&extra);
    Ok(())
}

fn write_channel_image_data(
    out: &mut Vec<u8>,
    record: &FlatRecord,
    width: u32,
    height: u32,
) -> Result<(), String> {
    let pixel_count = (width as usize) * (height as usize);
    let rgba = match &record.rgba {
        Some(bytes) => bytes.clone(),
        None => vec![0u8; pixel_count * 4],
    };
    // Order: A, R, G, B then optional mask
    for channel in [3usize, 0, 1, 2] {
        push_be_u16(out, 0); // raw
        for i in 0..pixel_count {
            out.push(rgba[i * 4 + channel]);
        }
    }
    if let Some(mask) = &record.mask {
        push_be_u16(out, 0);
        out.extend_from_slice(mask);
    }
    Ok(())
}

fn write_lsct(out: &mut Vec<u8>, section_type: u32) {
    out.extend_from_slice(b"8BIM");
    out.extend_from_slice(b"lsct");
    push_be_u32(out, 4);
    push_be_u32(out, section_type);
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
        return Err("truncated_layers".to_string());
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
    let mut cur = offset + 16; // skip bounds
    let channel_count = read_be_u16(bytes, cur)? as usize;
    cur += 2;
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
    let name = String::from_utf8_lossy(&extra[cur..cur + name_len]).to_string();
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
        if key == b"lsct" && data_len >= 4 {
            section = Some(read_be_u32(extra, data_at)?);
        } else if key == b"hcpI" {
            id = String::from_utf8_lossy(&extra[data_at..data_end]).to_string();
        }
        cur = data_end + (data_len % 2);
    }
    Ok((name, section, id))
}

fn read_channel_pixels(
    bytes: &[u8],
    mut offset: usize,
    record: &mut ParsedRecord,
    width: u32,
    height: u32,
) -> Result<usize, String> {
    let pixel_count = (width as usize) * (height as usize);
    let mut planes: Vec<(i16, Vec<u8>)> = Vec::new();
    for &(id, len) in &record.channel_lens {
        if offset + len as usize > bytes.len() {
            return Err("truncated_channels".to_string());
        }
        if len < 2 {
            return Err("bad_channel".to_string());
        }
        let compression = read_be_u16(bytes, offset)?;
        let data = &bytes[offset + 2..offset + len as usize];
        let plane = match compression {
            0 => {
                if data.len() != pixel_count {
                    return Err("bad_channel_size".to_string());
                }
                data.to_vec()
            }
            _ => return Err("unsupported_compression".to_string()),
        };
        planes.push((id, plane));
        offset += len as usize;
    }
    let mut rgba = vec![0u8; pixel_count * 4];
    let mut mask = None;
    for (id, plane) in planes {
        match id {
            -1 => {
                for i in 0..pixel_count {
                    rgba[i * 4 + 3] = plane[i];
                }
            }
            0 => {
                for i in 0..pixel_count {
                    rgba[i * 4] = plane[i];
                }
            }
            1 => {
                for i in 0..pixel_count {
                    rgba[i * 4 + 1] = plane[i];
                }
            }
            2 => {
                for i in 0..pixel_count {
                    rgba[i * 4 + 2] = plane[i];
                }
            }
            -2 => mask = Some(plane),
            _ => {}
        }
    }
    if record.section.is_none() {
        record.rgba = Some(rgba);
        record.mask = mask;
    }
    Ok(offset)
}

fn collapse_records(records: Vec<ParsedRecord>) -> Vec<PsdLayer> {
    // PSD is top-first; rebuild bottom-to-top with parent links from group open/close.
    let mut stack: Vec<String> = vec![String::new()];
    let mut layers_top_first = Vec::new();
    for record in records {
        match record.section {
            Some(1) | Some(2) => {
                let id = if record.id.is_empty() {
                    format!("g{}", layers_top_first.len())
                } else {
                    record.id.clone()
                };
                let parent = stack.last().cloned().unwrap_or_default();
                layers_top_first.push(PsdLayer {
                    id: id.clone(),
                    name: record.name,
                    visible: record.visible,
                    opacity: record.opacity,
                    blend: record.blend,
                    kind: PsdLayerKind::Group,
                    parent_id: parent,
                    rgba: None,
                    mask: None,
                });
                stack.push(id);
            }
            Some(3) => {
                stack.pop();
            }
            _ => {
                let id = if record.id.is_empty() {
                    format!("l{}", layers_top_first.len())
                } else {
                    record.id
                };
                let parent = stack.last().cloned().unwrap_or_default();
                layers_top_first.push(PsdLayer {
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
    layers_top_first.reverse();
    layers_top_first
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

fn read_be_u32(bytes: &[u8], at: usize) -> Result<u32, String> {
    bytes
        .get(at..at + 4)
        .and_then(|slice| slice.try_into().ok())
        .map(u32::from_be_bytes)
        .ok_or_else(|| "truncated".to_string())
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
                    name: "Ink".into(),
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
}
