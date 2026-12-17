// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Compact binary snapshot of a [`Document`](super::Document), including undo/redo.
//!
//! Format `HCPD` v1: dimensions, paper, layers (RGBA + optional mask), then the
//! newest `PERSIST_UNDO_CAP` undo and redo steps. Structure steps embed full
//! layer stacks, so the cap keeps package size bounded.

use crate::blend::BlendMode;
use crate::document::{Document, Layer, LayerKind, UndoStep};

/// Bytes written at the start of every snapshot blob.
const MAGIC: &[u8; 4] = b"HCPD";
/// Snapshot format version. 3 writes rectangle undo steps; 1 and 2 (whole-layer
/// steps) still decode, so packages from before the rewrite keep their history.
const VERSION: u8 = 3;
/// Max undo/redo steps written to disk (memory may keep more).
pub const PERSIST_UNDO_CAP: usize = 16;
/// Stop packing older steps once their pixel payload reaches this many bytes.
const PERSIST_UNDO_BYTES: usize = 2 * 1024 * 1024;

/// Encodes the live document into an `HCPD` v3 blob (layers, selection, rectangle undo).
pub fn encode(doc: &Document) -> Vec<u8> {
    encode_parts(doc, true)
}

/// Same as [`encode`], but the undo and redo stacks are omitted.
/// Autosave uses this so a draft does not carry the stroke history.
pub fn encode_draft(doc: &Document) -> Vec<u8> {
    encode_parts(doc, false)
}

/// Shared encoder. `with_undo` writes the capped stacks; otherwise both counts are zero.
fn encode_parts(doc: &Document, with_undo: bool) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(MAGIC);
    out.push(VERSION);
    write_u32(&mut out, doc.width);
    write_u32(&mut out, doc.height);
    out.extend_from_slice(&doc.paper);
    write_u32(&mut out, doc.active as u32);
    write_u32(&mut out, doc.next_id);
    out.push(u8::from(doc.mask_editing));
    write_u32(&mut out, doc.layers.len() as u32);
    for layer in &doc.layers {
        write_layer(&mut out, layer, doc.width, doc.height);
    }
    write_optional_mask(&mut out, doc.selection.as_deref(), doc.width, doc.height);
    if with_undo {
        write_steps(&mut out, &doc.undo, doc.width, doc.height);
        write_steps(&mut out, &doc.redo, doc.width, doc.height);
    } else {
        write_u32(&mut out, 0);
        write_u32(&mut out, 0);
    }
    out
}

/// Replaces `doc` with the contents of an `HCPD` v1, v2, or v3 blob.
pub fn decode(doc: &mut Document, bytes: &[u8]) -> Result<(), &'static str> {
    if doc.live.is_some() {
        return Err("stroke open");
    }
    let mut cur = Cursor::new(bytes);
    let mut magic = [0u8; 4];
    cur.read_exact(&mut magic)?;
    if &magic != MAGIC {
        return Err("bad magic");
    }
    let version = cur.read_u8()?;
    // 1 and 2 wrote whole-layer undo steps, 3 writes rectangle steps; both
    // decode because `read_step` handles either tag.
    if version != 1 && version != 2 && version != 3 {
        return Err("bad version");
    }
    let width = cur.read_u32()?;
    let height = cur.read_u32()?;
    if width == 0 || height == 0 || width > 8192 || height > 8192 {
        return Err("bad size");
    }
    let mut paper = [0u8; 4];
    cur.read_exact(&mut paper)?;
    let active = cur.read_u32()? as usize;
    let next_id = cur.read_u32()?;
    let mask_editing = cur.read_u8()? != 0;
    let layer_count = cur.read_u32()? as usize;
    if layer_count == 0 || layer_count > 512 {
        return Err("bad layers");
    }
    let mut layers = Vec::with_capacity(layer_count);
    for _ in 0..layer_count {
        layers.push(read_layer(&mut cur, width, height)?);
    }
    if active >= layers.len() {
        return Err("bad active");
    }
    let selection = if version >= 2 {
        read_optional_mask(&mut cur, width, height)?
    } else {
        None
    };
    let undo = read_steps(&mut cur, width, height)?;
    let redo = read_steps(&mut cur, width, height)?;
    if cur.remaining() != 0 {
        return Err("trailing bytes");
    }
    doc.width = width;
    doc.height = height;
    doc.paper = paper;
    doc.layers = layers;
    doc.active = active;
    doc.next_id = next_id.max(1);
    doc.mask_editing = mask_editing;
    doc.selection = selection;
    doc.selection_quad = None;
    doc.selection_polygon = None;
    doc.undo = undo;
    doc.redo = redo;
    doc.live = None;
    Ok(())
}

/// Writes one undo/redo stack: newest steps, capped by count and by pixel bytes.
fn write_steps(out: &mut Vec<u8>, steps: &[UndoStep], width: u32, height: u32) {
    let mut chosen: Vec<&UndoStep> = Vec::new();
    let mut bytes = 0usize;
    for step in steps.iter().rev().take(PERSIST_UNDO_CAP) {
        let weight = step_bytes(step);
        if !chosen.is_empty() && bytes.saturating_add(weight) > PERSIST_UNDO_BYTES {
            break;
        }
        bytes = bytes.saturating_add(weight);
        chosen.push(step);
    }
    chosen.reverse();
    write_u32(out, chosen.len() as u32);
    for step in chosen {
        write_step(out, step, width, height);
    }
}

/// Pixel payload of one step, used to keep a snapshot under `PERSIST_UNDO_BYTES`.
fn step_bytes(step: &UndoStep) -> usize {
    match step {
        UndoStep::Pixels { before, before_mask, .. } => {
            before.len() + before_mask.as_ref().map(|mask| mask.len()).unwrap_or(0)
        }
        UndoStep::Structure { layers, .. } => layers.iter().map(|layer| layer.pixels.len()).sum(),
        UndoStep::Selection { before, .. } => before.as_ref().map(|mask| mask.len()).unwrap_or(0),
    }
}

/// Encodes one undo step.
fn write_step(out: &mut Vec<u8>, step: &UndoStep, width: u32, height: u32) {
    match step {
        UndoStep::Pixels {
            index,
            rect,
            before,
            before_mask,
            label,
        } => {
            // Tag 3 = rectangle step. Tag 0 (whole-layer) still decodes so files
            // written before the rectangle model keep their undo history.
            out.push(3);
            write_string(out, label);
            write_u32(out, *index as u32);
            write_u32(out, rect.x);
            write_u32(out, rect.y);
            write_u32(out, rect.width);
            write_u32(out, rect.height);
            write_bytes(out, before);
            write_optional_bytes(out, before_mask.as_deref());
        }
        UndoStep::Structure {
            layers,
            active,
            label,
        } => {
            out.push(1);
            write_string(out, label);
            write_u32(out, *active as u32);
            write_u32(out, layers.len() as u32);
            for layer in layers {
                write_layer(out, layer, width, height);
            }
        }
        UndoStep::Selection { before, label, .. } => {
            out.push(2);
            write_string(out, label);
            write_optional_mask(out, before.as_deref(), width, height);
        }
    }
}

/// Reads the undo or redo stack from the cursor.
fn read_steps(cur: &mut Cursor<'_>, width: u32, height: u32) -> Result<Vec<UndoStep>, &'static str> {
    let count = cur.read_u32()? as usize;
    if count > PERSIST_UNDO_CAP {
        return Err("undo overflow");
    }
    let mut steps = Vec::with_capacity(count);
    for _ in 0..count {
        steps.push(read_step(cur, width, height)?);
    }
    Ok(steps)
}

/// Reads one undo step.
fn read_step(cur: &mut Cursor<'_>, width: u32, height: u32) -> Result<UndoStep, &'static str> {
    match cur.read_u8()? {
        // Legacy whole-layer step from v1/v2: becomes a rectangle covering the
        // document, so old packages keep a working undo stack.
        0 => {
            let label = read_string(cur)?;
            let index = cur.read_u32()? as usize;
            let before = read_bytes(cur)?;
            let before_mask = read_optional_bytes(cur)?;
            Ok(UndoStep::Pixels {
                index,
                rect: crate::document::PixelRect::full(width, height),
                before,
                before_mask,
                label,
            })
        }
        // Rectangle step: index, x, y, width, height, pixels, optional mask.
        3 => {
            let label = read_string(cur)?;
            let index = cur.read_u32()? as usize;
            let x = cur.read_u32()?;
            let y = cur.read_u32()?;
            let rect_w = cur.read_u32()?;
            let rect_h = cur.read_u32()?;
            let rect = crate::document::PixelRect {
                x,
                y,
                width: rect_w,
                height: rect_h,
            };
            if rect.is_empty() || rect.x >= width || rect.y >= height {
                return Err("bad undo rect");
            }
            let before = read_bytes(cur)?;
            let expected = rect.area() as usize * 4;
            if before.len() != expected {
                return Err("undo rect size mismatch");
            }
            let before_mask = read_optional_bytes(cur)?;
            Ok(UndoStep::Pixels {
                index,
                rect,
                before,
                before_mask,
                label,
            })
        }
        1 => {
            let label = read_string(cur)?;
            let active = cur.read_u32()? as usize;
            let layer_count = cur.read_u32()? as usize;
            if layer_count == 0 || layer_count > 512 {
                return Err("bad structure");
            }
            let mut layers = Vec::with_capacity(layer_count);
            for _ in 0..layer_count {
                layers.push(read_layer(cur, width, height)?);
            }
            if active >= layers.len() {
                return Err("bad structure active");
            }
            Ok(UndoStep::Structure {
                layers,
                active,
                label,
            })
        }
        2 => {
            let label = read_string(cur)?;
            let before = read_optional_mask(cur, width, height)?;
            Ok(UndoStep::Selection { before, quad: None, polygon: None, label })
        }
        _ => Err("bad step"),
    }
}

/// Writes an optional A8 mask sized to the document.
fn write_optional_mask(out: &mut Vec<u8>, mask: Option<&[u8]>, width: u32, height: u32) {
    let expected = (width * height) as usize;
    match mask {
        Some(bytes) if bytes.len() == expected => {
            out.push(1);
            out.extend_from_slice(bytes);
        }
        _ => out.push(0),
    }
}

/// Reads an optional A8 mask sized to the document.
fn read_optional_mask(
    cur: &mut Cursor<'_>,
    width: u32,
    height: u32,
) -> Result<Option<Vec<u8>>, &'static str> {
    if cur.read_u8()? == 0 {
        return Ok(None);
    }
    Ok(Some(cur.read_vec((width * height) as usize)?))
}

/// Encodes one layer row including optional mask.
fn write_layer(out: &mut Vec<u8>, layer: &Layer, width: u32, height: u32) {
    write_string(out, &layer.id);
    write_string(out, &layer.name);
    write_string(out, &layer.parent_id);
    let mut flags = 0u8;
    if layer.visible {
        flags |= 1;
    }
    if layer.locked {
        flags |= 2;
    }
    if layer.kind == LayerKind::Group {
        flags |= 4;
    }
    out.push(flags);
    out.extend_from_slice(&layer.opacity.to_le_bytes());
    out.push(blend_to_u8(layer.blend));
    let px_expected = (width * height * 4) as usize;
    if layer.kind == LayerKind::Paint && layer.pixels.len() == px_expected {
        out.push(1);
        out.extend_from_slice(&layer.pixels);
    } else {
        out.push(0);
    }
    let mask_expected = (width * height) as usize;
    if let Some(mask) = &layer.mask {
        if mask.len() == mask_expected {
            out.push(1);
            out.extend_from_slice(mask);
            return;
        }
    }
    out.push(0);
}

/// Decodes one layer row.
fn read_layer(cur: &mut Cursor<'_>, width: u32, height: u32) -> Result<Layer, &'static str> {
    let id = read_string(cur)?;
    let name = read_string(cur)?;
    let parent_id = read_string(cur)?;
    let flags = cur.read_u8()?;
    let mut opacity_bytes = [0u8; 4];
    cur.read_exact(&mut opacity_bytes)?;
    let opacity = f32::from_le_bytes(opacity_bytes);
    let blend = blend_from_u8(cur.read_u8()?);
    let kind = if flags & 4 != 0 {
        LayerKind::Group
    } else {
        LayerKind::Paint
    };
    let has_pixels = cur.read_u8()? != 0;
    let pixels = if has_pixels {
        let len = (width * height * 4) as usize;
        cur.read_vec(len)?
    } else if kind == LayerKind::Paint {
        vec![0; (width * height * 4) as usize]
    } else {
        Vec::new()
    };
    let has_mask = cur.read_u8()? != 0;
    let mask = if has_mask {
        Some(cur.read_vec((width * height) as usize)?)
    } else {
        None
    };
    Ok(Layer {
        id,
        name,
        visible: flags & 1 != 0,
        locked: flags & 2 != 0,
        opacity,
        kind,
        parent_id,
        blend,
        pixels,
        mask,
    })
}

/// Maps blend modes to a stable byte id for the snapshot.
fn blend_to_u8(mode: BlendMode) -> u8 {
    match mode {
        BlendMode::SourceOver => 0,
        BlendMode::Multiply => 1,
        BlendMode::Screen => 2,
        BlendMode::Overlay => 3,
        BlendMode::Darken => 4,
        BlendMode::Lighten => 5,
        BlendMode::ColorDodge => 6,
        BlendMode::ColorBurn => 7,
        BlendMode::HardLight => 8,
        BlendMode::SoftLight => 9,
        BlendMode::Difference => 10,
        BlendMode::Exclusion => 11,
        BlendMode::Hue => 12,
        BlendMode::Saturation => 13,
        BlendMode::Color => 14,
        BlendMode::Luminosity => 15,
    }
}

/// Inverse of [`blend_to_u8`]; unknown ids fall back to source-over.
fn blend_from_u8(value: u8) -> BlendMode {
    match value {
        1 => BlendMode::Multiply,
        2 => BlendMode::Screen,
        3 => BlendMode::Overlay,
        4 => BlendMode::Darken,
        5 => BlendMode::Lighten,
        6 => BlendMode::ColorDodge,
        7 => BlendMode::ColorBurn,
        8 => BlendMode::HardLight,
        9 => BlendMode::SoftLight,
        10 => BlendMode::Difference,
        11 => BlendMode::Exclusion,
        12 => BlendMode::Hue,
        13 => BlendMode::Saturation,
        14 => BlendMode::Color,
        15 => BlendMode::Luminosity,
        _ => BlendMode::SourceOver,
    }
}

fn write_u32(out: &mut Vec<u8>, value: u32) {
    out.extend_from_slice(&value.to_le_bytes());
}

fn write_string(out: &mut Vec<u8>, value: &str) {
    let bytes = value.as_bytes();
    let len = u16::try_from(bytes.len()).unwrap_or(u16::MAX);
    out.extend_from_slice(&len.to_le_bytes());
    out.extend_from_slice(&bytes[..len as usize]);
}

fn write_bytes(out: &mut Vec<u8>, value: &[u8]) {
    write_u32(out, value.len() as u32);
    out.extend_from_slice(value);
}

fn write_optional_bytes(out: &mut Vec<u8>, value: Option<&[u8]>) {
    match value {
        Some(bytes) => {
            out.push(1);
            write_bytes(out, bytes);
        }
        None => out.push(0),
    }
}

struct Cursor<'a> {
    data: &'a [u8],
    pos: usize,
}

impl<'a> Cursor<'a> {
    fn new(data: &'a [u8]) -> Self {
        Self { data, pos: 0 }
    }

    fn remaining(&self) -> usize {
        self.data.len().saturating_sub(self.pos)
    }

    fn read_exact(&mut self, buf: &mut [u8]) -> Result<(), &'static str> {
        if self.remaining() < buf.len() {
            return Err("truncated");
        }
        buf.copy_from_slice(&self.data[self.pos..self.pos + buf.len()]);
        self.pos += buf.len();
        Ok(())
    }

    fn read_u8(&mut self) -> Result<u8, &'static str> {
        let mut buf = [0u8; 1];
        self.read_exact(&mut buf)?;
        Ok(buf[0])
    }

    fn read_u32(&mut self) -> Result<u32, &'static str> {
        let mut buf = [0u8; 4];
        self.read_exact(&mut buf)?;
        Ok(u32::from_le_bytes(buf))
    }

    fn read_vec(&mut self, len: usize) -> Result<Vec<u8>, &'static str> {
        if self.remaining() < len {
            return Err("truncated");
        }
        let out = self.data[self.pos..self.pos + len].to_vec();
        self.pos += len;
        Ok(out)
    }
}

fn read_string(cur: &mut Cursor<'_>) -> Result<String, &'static str> {
    let mut len_buf = [0u8; 2];
    cur.read_exact(&mut len_buf)?;
    let len = u16::from_le_bytes(len_buf) as usize;
    let bytes = cur.read_vec(len)?;
    String::from_utf8(bytes).map_err(|_| "bad utf8")
}

fn read_bytes(cur: &mut Cursor<'_>) -> Result<Vec<u8>, &'static str> {
    let len = cur.read_u32()? as usize;
    if len > 64 * 1024 * 1024 {
        return Err("bytes too large");
    }
    cur.read_vec(len)
}

fn read_optional_bytes(cur: &mut Cursor<'_>) -> Result<Option<Vec<u8>>, &'static str> {
    if cur.read_u8()? == 0 {
        Ok(None)
    } else {
        Ok(Some(read_bytes(cur)?))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::document::UndoKind;

    /// The writer's version byte must be one the reader accepts. Bumping the
    /// format without teaching `decode` the number silently made every new save
    /// unreadable, which this pins down.
    #[test]
    fn written_version_is_readable() {
        let doc = Document::new(8, 8, [255, 255, 255, 255]).unwrap();
        let blob = doc.export_state();
        assert_eq!(&blob[0..4], b"HCPD");
        assert_eq!(blob[4], VERSION, "writer version byte");
        let mut other = Document::new(8, 8, [0, 0, 0, 255]).unwrap();
        other
            .import_state(&blob)
            .unwrap_or_else(|err| panic!("own format v{} must import: {err}", VERSION));
    }

    /// A v2 file stored whole-layer undo steps (tag 0). Those must still decode
    /// and undo, even though new writes use rectangle steps (tag 3).
    #[test]
    fn legacy_whole_layer_undo_step_still_decodes() {
        let (w, h) = (4u32, 4u32);
        let mut doc = Document::new(w, h, [255, 255, 255, 255]).unwrap();
        let id = doc.active_id().to_string();
        assert!(doc.begin_stroke());
        doc.poke(&id, 1, 1, [10, 20, 30, 255]);
        assert!(doc.end_stroke());

        // Build a tag-0 step by hand the way v2 wrote it.
        let mut blob = Vec::new();
        blob.extend_from_slice(b"HCPD");
        blob.push(2);
        write_u32(&mut blob, w);
        write_u32(&mut blob, h);
        blob.extend_from_slice(&[255, 255, 255, 255]);
        write_u32(&mut blob, 0);
        write_u32(&mut blob, doc.next_id);
        blob.push(0);
        write_u32(&mut blob, 1);
        write_layer(&mut blob, &doc.layers[0], w, h);
        write_optional_mask(&mut blob, None, w, h);
        write_u32(&mut blob, 1);
        blob.push(0);
        write_string(&mut blob, "笔画");
        write_u32(&mut blob, 0);
        write_bytes(&mut blob, &vec![0u8; (w * h * 4) as usize]);
        write_optional_bytes(&mut blob, None);
        write_u32(&mut blob, 0);

        let mut other = Document::new(w, h, [0, 0, 0, 255]).unwrap();
        other.import_state(&blob).expect("legacy blob must import");
        assert_eq!(other.layer_pixel(&id, 1, 1), Some([10, 20, 30, 255]));
        assert_eq!(other.undo(), Some(UndoKind::Pixels));
        assert_eq!(other.layer_pixel(&id, 1, 1), Some([0, 0, 0, 0]));
    }

    /// Rectangle steps round-trip: the region comes back verbatim and the rest
    /// of the layer is untouched, both on undo and on redo.
    #[test]
    fn rectangle_undo_round_trips_one_region() {
        let (w, h) = (16u32, 16u32);
        let mut doc = Document::new(w, h, [255, 255, 255, 255]).unwrap();
        let id = doc.active_id().to_string();
        doc.poke(&id, 0, 0, [9, 9, 9, 255]);
        assert!(doc.begin_stroke());
        doc.note_touched(4, 4, 2, 2);
        doc.poke(&id, 4, 4, [200, 10, 10, 255]);
        assert!(doc.end_stroke());

        let bytes = doc.undo_step_bytes();
        assert_eq!(bytes, 2 * 2 * 4, "step holds exactly the touched rect");

        let blob = doc.export_state();
        let mut other = Document::new(w, h, [0, 0, 0, 255]).unwrap();
        other.import_state(&blob).expect("import");
        assert_eq!(other.layer_pixel(&id, 4, 4), Some([200, 10, 10, 255]));
        assert_eq!(other.layer_pixel(&id, 0, 0), Some([9, 9, 9, 255]));

        assert_eq!(other.undo(), Some(UndoKind::Pixels));
        assert_eq!(other.layer_pixel(&id, 4, 4), Some([0, 0, 0, 0]));
        assert_eq!(other.layer_pixel(&id, 0, 0), Some([9, 9, 9, 255]), "outside the rect stays");
        assert_eq!(other.redo(), Some(UndoKind::Pixels));
        assert_eq!(other.layer_pixel(&id, 4, 4), Some([200, 10, 10, 255]));
    }

    #[test]
    fn export_import_keeps_pixels_and_undo() {
        let mut doc = Document::new(4, 4, [255, 255, 255, 255]).unwrap();
        let id = doc.active_id().to_string();
        assert!(doc.begin_stroke());
        doc.poke(&id, 1, 1, [10, 20, 30, 255]);
        assert!(doc.end_stroke());
        let blob = doc.export_state();
        let mut other = Document::new(4, 4, [0, 0, 0, 255]).unwrap();
        other.import_state(&blob).unwrap();
        assert_eq!(other.layer_pixel(&id, 1, 1), Some([10, 20, 30, 255]));
        assert_eq!(other.undo(), Some(UndoKind::Pixels));
        assert_eq!(other.layer_pixel(&id, 1, 1), Some([0, 0, 0, 0]));
    }

    /// Autosave blobs keep the pixels and drop the undo stack.
    #[test]
    fn draft_export_omits_undo() {
        let mut doc = Document::new(4, 4, [255, 255, 255, 255]).unwrap();
        let id = doc.active_id().to_string();
        assert!(doc.begin_stroke());
        doc.poke(&id, 1, 1, [10, 20, 30, 255]);
        assert!(doc.end_stroke());
        let draft = doc.export_draft();
        assert!(draft.len() < doc.export_state().len());
        let mut other = Document::new(4, 4, [0, 0, 0, 255]).unwrap();
        other.import_state(&draft).unwrap();
        assert_eq!(other.layer_pixel(&id, 1, 1), Some([10, 20, 30, 255]));
        assert_eq!(other.undo(), None);
    }
}
