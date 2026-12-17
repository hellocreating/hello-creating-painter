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
/// Snapshot format version.
/// - 1/2: dense RGBA layers + whole-layer undo steps.
/// - 3: dense RGBA layers + rectangle undo steps.
/// - 4: 64x64 sparse-tile RGBA layers & masks + rectangle undo steps.
/// - 5: layer attribute flags (alpha_lock, clipping, reference, tag_color) + extended blend modes.
/// All earlier versions (1..=4) still decode cleanly.
const VERSION: u8 = 5;
/// Edge length (in pixels) of one sparse tile in `HCPD` v4.
const SPARSE_TILE: u32 = 64;
/// Max undo/redo steps written to disk (memory may keep more).
pub const PERSIST_UNDO_CAP: usize = 16;
/// Stop packing older steps once their pixel payload reaches this many bytes.
const PERSIST_UNDO_BYTES: usize = 2 * 1024 * 1024;

/// Encodes the live document into an `HCPD` v4 blob (sparse layers, selection, rectangle undo).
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

/// Replaces `doc` with the contents of an `HCPD` v1–v5 blob.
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
    // Versions 1..=5 decode through one self-describing reader.
    if !(1..=5).contains(&version) {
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

/// Writes an optional A8 mask sized to the document using v4 sparse tiles when smaller.
fn write_optional_mask(out: &mut Vec<u8>, mask: Option<&[u8]>, width: u32, height: u32) {
    let expected = (width as usize) * (height as usize);
    let Some(bytes) = mask.filter(|b| b.len() == expected) else {
        out.push(0);
        return;
    };
    if bytes.is_empty() {
        out.push(1);
        return;
    }
    let fill = bytes[0];
    let tiles_x = width.div_ceil(SPARSE_TILE) as usize;
    let tiles_y = height.div_ceil(SPARSE_TILE) as usize;
    let tile_count = tiles_x * tiles_y;
    let bitset_len = tile_count.div_ceil(8);
    let mut bitset = vec![0u8; bitset_len];
    let mut dirty_tiles = Vec::new();
    let w = width as usize;
    let h = height as usize;
    let ts = SPARSE_TILE as usize;

    for ty in 0..tiles_y {
        let y0 = ty * ts;
        let th = (h - y0).min(ts);
        for tx in 0..tiles_x {
            let x0 = tx * ts;
            let tw = (w - x0).min(ts);
            if tile_differs_a8(bytes, w, x0, y0, tw, th, fill) {
                let idx = ty * tiles_x + tx;
                bitset[idx >> 3] |= 1u8 << (idx & 7);
                dirty_tiles.push((x0, y0, tw, th));
            }
        }
    }

    if dirty_tiles.is_empty() {
        out.push(3);
        out.push(fill);
        return;
    }
    if dirty_tiles.len() == tile_count {
        out.push(1);
        out.extend_from_slice(bytes);
        return;
    }
    out.push(2);
    out.push(fill);
    out.extend_from_slice(&bitset);
    for (x0, y0, tw, th) in dirty_tiles {
        for row in 0..th {
            let start = (y0 + row) * w + x0;
            out.extend_from_slice(&bytes[start..start + tw]);
        }
    }
}

/// Reads an optional A8 mask sized to the document (v1-v3 dense or v4 sparse/uniform).
fn read_optional_mask(
    cur: &mut Cursor<'_>,
    width: u32,
    height: u32,
) -> Result<Option<Vec<u8>>, &'static str> {
    let expected = (width as usize) * (height as usize);
    match cur.read_u8()? {
        0 => Ok(None),
        1 => Ok(Some(cur.read_vec(expected)?)),
        3 => {
            let fill = cur.read_u8()?;
            Ok(Some(vec![fill; expected]))
        }
        2 => {
            let fill = cur.read_u8()?;
            let tiles_x = width.div_ceil(SPARSE_TILE) as usize;
            let tiles_y = height.div_ceil(SPARSE_TILE) as usize;
            let tile_count = tiles_x * tiles_y;
            let bitset_len = tile_count.div_ceil(8);
            let bitset = cur.read_slice(bitset_len)?;
            let mut out = vec![fill; expected];
            let w = width as usize;
            let h = height as usize;
            let ts = SPARSE_TILE as usize;
            for ty in 0..tiles_y {
                let y0 = ty * ts;
                let th = (h - y0).min(ts);
                for tx in 0..tiles_x {
                    let idx = ty * tiles_x + tx;
                    if (bitset[idx >> 3] & (1u8 << (idx & 7))) == 0 {
                        continue;
                    }
                    let x0 = tx * ts;
                    let tw = (w - x0).min(ts);
                    let tile_bytes = cur.read_slice(tw * th)?;
                    for row in 0..th {
                        let dst = (y0 + row) * w + x0;
                        let src = row * tw;
                        out[dst..dst + tw].copy_from_slice(&tile_bytes[src..src + tw]);
                    }
                }
            }
            Ok(Some(out))
        }
        _ => Err("bad mask"),
    }
}

/// Fast non-zero scan over a slice using aligned-style 8-byte chunks.
fn slice_has_nonzero(bytes: &[u8]) -> bool {
    let mut chunks = bytes.chunks_exact(8);
    for chunk in &mut chunks {
        if u64::from_ne_bytes(chunk.try_into().unwrap()) != 0 {
            return true;
        }
    }
    chunks.remainder().iter().any(|&b| b != 0)
}

/// Checks whether any pixel in an RGBA tile has a non-zero channel byte.
fn tile_has_nonzero_rgba(
    pixels: &[u8],
    width: usize,
    x0: usize,
    y0: usize,
    tw: usize,
    th: usize,
) -> bool {
    let row_bytes = tw * 4;
    for row in 0..th {
        let start = ((y0 + row) * width + x0) * 4;
        if slice_has_nonzero(&pixels[start..start + row_bytes]) {
            return true;
        }
    }
    false
}

/// Checks whether any byte in an A8 mask tile differs from `fill`.
fn tile_differs_a8(
    mask: &[u8],
    width: usize,
    x0: usize,
    y0: usize,
    tw: usize,
    th: usize,
    fill: u8,
) -> bool {
    let fill_word = u64::from_ne_bytes([fill; 8]);
    for row in 0..th {
        let start = (y0 + row) * width + x0;
        let slice = &mask[start..start + tw];
        let mut chunks = slice.chunks_exact(8);
        for chunk in &mut chunks {
            if u64::from_ne_bytes(chunk.try_into().unwrap()) != fill_word {
                return true;
            }
        }
        if chunks.remainder().iter().any(|&b| b != fill) {
            return true;
        }
    }
    false
}

/// Encodes one layer row including optional mask (v4 sparse 64x64 tiles for paint pixels).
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
    if layer.alpha_lock {
        flags |= 8;
    }
    if layer.clipping {
        flags |= 16;
    }
    if layer.reference {
        flags |= 32;
    }
    if layer.tag_color > 0 {
        flags |= 64;
    }
    out.push(flags);
    out.extend_from_slice(&layer.opacity.to_le_bytes());
    out.push(blend_to_u8(layer.blend));
    if layer.tag_color > 0 {
        out.push(layer.tag_color.min(7));
    }
    let px_expected = (width as usize) * (height as usize) * 4;
    if layer.kind == LayerKind::Paint && layer.pixels.len() == px_expected {
        write_paint_pixels(out, &layer.pixels, width, height);
    } else {
        out.push(0);
    }
    write_optional_mask(out, layer.mask.as_deref(), width, height);
}

/// Writes paint-layer RGBA pixels: tag `0` if empty, `1` if all tiles occupied, `2` if sparse.
fn write_paint_pixels(out: &mut Vec<u8>, pixels: &[u8], width: u32, height: u32) {
    let tiles_x = width.div_ceil(SPARSE_TILE) as usize;
    let tiles_y = height.div_ceil(SPARSE_TILE) as usize;
    let tile_count = tiles_x * tiles_y;
    let bitset_len = tile_count.div_ceil(8);
    let mut bitset = vec![0u8; bitset_len];
    let mut dirty_tiles = Vec::new();
    let w = width as usize;
    let h = height as usize;
    let ts = SPARSE_TILE as usize;

    for ty in 0..tiles_y {
        let y0 = ty * ts;
        let th = (h - y0).min(ts);
        for tx in 0..tiles_x {
            let x0 = tx * ts;
            let tw = (w - x0).min(ts);
            if tile_has_nonzero_rgba(pixels, w, x0, y0, tw, th) {
                let idx = ty * tiles_x + tx;
                bitset[idx >> 3] |= 1u8 << (idx & 7);
                dirty_tiles.push((x0, y0, tw, th));
            }
        }
    }

    if dirty_tiles.is_empty() {
        out.push(0);
        return;
    }
    if dirty_tiles.len() == tile_count {
        out.push(1);
        out.extend_from_slice(pixels);
        return;
    }
    out.push(2);
    out.extend_from_slice(&bitset);
    let tile_bytes_total: usize = dirty_tiles.iter().map(|(_, _, tw, th)| tw * th * 4).sum();
    out.reserve(tile_bytes_total);
    for (x0, y0, tw, th) in dirty_tiles {
        let row_bytes = tw * 4;
        for row in 0..th {
            let start = ((y0 + row) * w + x0) * 4;
            out.extend_from_slice(&pixels[start..start + row_bytes]);
        }
    }
}

/// Decodes one layer row (v1-v3 dense or v4 sparse tiles).
fn read_layer(cur: &mut Cursor<'_>, width: u32, height: u32) -> Result<Layer, &'static str> {
    let id = read_string(cur)?;
    let name = read_string(cur)?;
    let parent_id = read_string(cur)?;
    let flags = cur.read_u8()?;
    let mut opacity_bytes = [0u8; 4];
    cur.read_exact(&mut opacity_bytes)?;
    let opacity = f32::from_le_bytes(opacity_bytes);
    let blend = blend_from_u8(cur.read_u8()?);
    let tag_color = if flags & 64 != 0 {
        cur.read_u8()?.min(7)
    } else {
        0
    };
    let kind = if flags & 4 != 0 {
        LayerKind::Group
    } else {
        LayerKind::Paint
    };
    let px_len = (width as usize) * (height as usize) * 4;
    let pixels = match cur.read_u8()? {
        0 => {
            if kind == LayerKind::Paint {
                vec![0; px_len]
            } else {
                Vec::new()
            }
        }
        1 => cur.read_vec(px_len)?,
        2 => {
            let tiles_x = width.div_ceil(SPARSE_TILE) as usize;
            let tiles_y = height.div_ceil(SPARSE_TILE) as usize;
            let tile_count = tiles_x * tiles_y;
            let bitset_len = tile_count.div_ceil(8);
            let bitset = cur.read_slice(bitset_len)?;
            let mut buf = vec![0u8; px_len];
            let w = width as usize;
            let h = height as usize;
            let ts = SPARSE_TILE as usize;
            for ty in 0..tiles_y {
                let y0 = ty * ts;
                let th = (h - y0).min(ts);
                for tx in 0..tiles_x {
                    let idx = ty * tiles_x + tx;
                    if (bitset[idx >> 3] & (1u8 << (idx & 7))) == 0 {
                        continue;
                    }
                    let x0 = tx * ts;
                    let tw = (w - x0).min(ts);
                    let row_bytes = tw * 4;
                    let tile_bytes = cur.read_slice(row_bytes * th)?;
                    for row in 0..th {
                        let dst = ((y0 + row) * w + x0) * 4;
                        let src = row * row_bytes;
                        buf[dst..dst + row_bytes].copy_from_slice(&tile_bytes[src..src + row_bytes]);
                    }
                }
            }
            buf
        }
        _ => return Err("bad pixels"),
    };
    let mask = read_optional_mask(cur, width, height)?;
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
        alpha_lock: flags & 8 != 0,
        clipping: flags & 16 != 0,
        reference: flags & 32 != 0,
        tag_color,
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
        BlendMode::LinearBurn => 16,
        BlendMode::LinearDodge => 17,
        BlendMode::DarkerColor => 18,
        BlendMode::LighterColor => 19,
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
        16 => BlendMode::LinearBurn,
        17 => BlendMode::LinearDodge,
        18 => BlendMode::DarkerColor,
        19 => BlendMode::LighterColor,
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

    fn read_slice(&mut self, len: usize) -> Result<&'a [u8], &'static str> {
        if self.remaining() < len {
            return Err("truncated");
        }
        let slice = &self.data[self.pos..self.pos + len];
        self.pos += len;
        Ok(slice)
    }

    fn read_vec(&mut self, len: usize) -> Result<Vec<u8>, &'static str> {
        Ok(self.read_slice(len)?.to_vec())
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

    /// v4 sparse tiles skip empty layers and untouched 64x64 blocks while round-tripping
    /// edge-clipped dimensions (non-multiples of 64) and sparse masks verbatim.
    #[test]
    fn v4_sparse_tiles_shrink_and_round_trip_non_multiple_size() {
        let (w, h) = (300u32, 200u32);
        let mut doc = Document::new(w, h, [255, 255, 255, 255]).unwrap();
        let id0 = doc.active_id().to_string();
        // Leave layer 0 completely empty, add layer 1 with pixels in two opposite corner tiles.
        let id1 = doc.add_layer("sparse");
        doc.poke(&id1, 3, 5, [11, 22, 33, 255]);
        doc.poke(&id1, 299, 199, [44, 55, 66, 200]);
        // Add an optional mask that is mostly 255 with one carved pixel.
        let mut mask = vec![255u8; (w * h) as usize];
        mask[199 * w as usize + 299] = 128;
        doc.layers[1].mask = Some(mask.clone());

        let blob = doc.export_state();
        assert_eq!(blob[4], VERSION);
        let raw_two_layers = (w * h * 4 * 2 + w * h) as usize;
        assert!(
            blob.len() < raw_two_layers / 4,
            "sparse v4 ({} bytes) should be much smaller than dense ({} bytes)",
            blob.len(),
            raw_two_layers
        );

        let mut restored = Document::new(8, 8, [0, 0, 0, 255]).unwrap();
        restored.import_state(&blob).expect("import v4");
        assert_eq!(restored.layer_pixel(&id0, 0, 0), Some([0, 0, 0, 0]));
        assert_eq!(restored.layer_pixel(&id1, 3, 5), Some([11, 22, 33, 255]));
        assert_eq!(restored.layer_pixel(&id1, 299, 199), Some([44, 55, 66, 200]));
        assert_eq!(restored.layer_pixel(&id1, 150, 100), Some([0, 0, 0, 0]));
        assert_eq!(restored.layers[1].mask.as_deref(), Some(mask.as_slice()));
    }

    /// Hand-built HCPD v3 dense blob must still decode cleanly under the v4 reader.
    #[test]
    fn v3_dense_blob_still_decodes() {
        let (w, h) = (70u32, 70u32);
        let mut pixels = vec![0u8; (w * h * 4) as usize];
        let off = (69 * w as usize + 69) * 4;
        pixels[off..off + 4].copy_from_slice(&[7, 8, 9, 255]);
        let mut blob = Vec::new();
        blob.extend_from_slice(b"HCPD");
        blob.push(3);
        write_u32(&mut blob, w);
        write_u32(&mut blob, h);
        blob.extend_from_slice(&[255, 255, 255, 255]);
        write_u32(&mut blob, 0);
        write_u32(&mut blob, 2);
        blob.push(0);
        write_u32(&mut blob, 1);
        write_string(&mut blob, "layer-1");
        write_string(&mut blob, "图层 1");
        write_string(&mut blob, "");
        blob.push(1);
        blob.extend_from_slice(&1.0f32.to_le_bytes());
        blob.push(0);
        blob.push(1); // dense tag 1
        blob.extend_from_slice(&pixels);
        blob.push(0); // no layer mask
        blob.push(0); // no selection
        write_u32(&mut blob, 0); // undo
        write_u32(&mut blob, 0); // redo

        let mut restored = Document::new(4, 4, [0, 0, 0, 255]).unwrap();
        restored.import_state(&blob).expect("v3 dense must decode");
        assert_eq!(restored.layer_pixel("layer-1", 69, 69), Some([7, 8, 9, 255]));
        assert_eq!(restored.layer_pixel("layer-1", 0, 0), Some([0, 0, 0, 0]));
    }

    /// v5 persists alpha_lock, clipping, reference, tag_color, and extended blend modes cleanly.
    #[test]
    fn v5_layer_attributes_round_trip() {
        let mut doc = Document::new(16, 16, [255, 255, 255, 255]).unwrap();
        let base_id = doc.active_id().to_string();
        assert!(doc.set_reference(&base_id, true));
        assert!(doc.set_tag_color(&base_id, 5));
        let top_id = doc.add_layer("shadow");
        assert!(doc.set_alpha_lock(&top_id, true));
        assert!(doc.set_clipping(&top_id, true));
        assert!(doc.set_blend(&top_id, "linear-dodge"));
        assert!(doc.set_tag_color(&top_id, 1));

        let blob = doc.export_state();
        assert_eq!(blob[4], 5);
        let mut restored = Document::new(4, 4, [0, 0, 0, 255]).unwrap();
        restored.import_state(&blob).expect("import v5");
        let layers = restored.layers();
        assert_eq!(layers.len(), 2);
        assert!(layers[0].reference);
        assert_eq!(layers[0].tag_color, 5);
        assert!(layers[1].alpha_lock);
        assert!(layers[1].clipping);
        assert_eq!(layers[1].blend, BlendMode::LinearDodge);
        assert_eq!(layers[1].tag_color, 1);
    }
}
