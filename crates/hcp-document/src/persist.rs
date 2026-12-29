// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

//! Compact binary snapshot of a [`Document`](super::Document), including full undo/redo.
//!
//! Format `HCPD` v10:
//! - Dimensions, paper, active layer, `next_id`, `mask_editing`, `current_rev`, `next_rev`.
//! - Pointer-deduplicated 64×64 sparse-tile RGBA & A8 buffers (tag `4` back-references
//!   shared `Arc<Vec<u8>>` instances across `layers` and `UndoStep::Structure`, so
//!   dozens of layer edits add zero duplicate pixel bytes on disk AND restore shared
//!   CoW `Arc`s in memory on reopen).
//! - Sparse 64×64 changed-tile undo/redo patches (tag `4` step: `Zero` / `Solid` / `Rle` / `Raw`)
//!   with no 16-step or 2 MB truncation, enabling full undo all the way back to initial open (`rev = 0`).
//! - Backward-compatible reader for `HCPD` v1..=v5.

use std::collections::HashMap;
use std::sync::Arc;

use crate::blend::BlendMode;
use crate::document::{Document, Layer, LayerKind, PixelRect, ReferenceAudioMeta, UndoStep, MAX_UNDO};
use crate::undo_tiles::{
    encode_rle_a8, encode_rle_rgba, A8TileBefore, RgbaTileBefore, SparseA8Patch, SparseRgbaPatch,
    UNDO_TILE,
};

/// Bytes written at the start of every snapshot blob.
const MAGIC: &[u8; 4] = b"HCPD";
/// Snapshot format version.
/// - 1/2: dense RGBA layers + whole-layer undo steps.
/// - 3: dense RGBA layers + rectangle undo steps.
/// - 4: 64x64 sparse-tile RGBA layers & masks + rectangle undo steps.
/// - 5: layer attribute flags (alpha_lock, clipping, reference, tag_color) + extended blend modes.
/// - 6: `current_rev`/`next_rev` cursor + deduplicated CoW buffer pool + sparse 64x64 tile undo steps.
/// - 7: optional animation block after undo/redo (frames, cels, holds, static layers).
/// - 8: animation play mode, onion opacity, and onion blend.
/// - 9: animation cels use the same sparse 64×64 tiles as paint layers, so a
///   draft no longer stores one raw full-frame buffer per cel and undo snapshot.
///   Plugin-branch files also used version byte 9 with raw cels and plugin JSON;
///   the reader tells those apart by trying the main layout first.
/// - 10: main's sparse animation cels, plus plugin document data after the
///   animation block and the same data on each structure undo step.
/// - 11: optional reference audio metadata appended to the animation block.
/// - 12: timeline markers, frame tags, and active segment tag id appended to the animation block.
/// - 13: linked cel buffer deduplication (pool tag 3), cel link group ids, `exclude_from_export` layer flag, and MAX_FRAMES=1800.
/// All earlier versions (1..=12) still decode cleanly.
const VERSION: u8 = 13;

/// Cel encoding and plugin-field presence for one snapshot.
#[derive(Clone, Copy)]
struct SnapshotLayout {
    /// Paint animation cels use sparse 64×64 tiles.
    sparse_cels: bool,
    /// The snapshot and each structure undo step store plugin document JSON.
    plugin_fields: bool,
}

/// Chooses the layout for a version byte. `plugin_v9` matters only for version 9.
fn snapshot_layout(version: u8, plugin_v9: bool) -> SnapshotLayout {
    SnapshotLayout {
        sparse_cels: version >= 10 || (version == 9 && !plugin_v9),
        plugin_fields: version >= 10 || (version == 9 && plugin_v9),
    }
}
/// Edge length (in pixels) of one sparse tile in `HCPD` v4+.
const SPARSE_TILE: u32 = 64;
/// Maximum persisted undo/redo depth (matches in-memory safety ceiling so normal works keep all steps).
pub const PERSIST_UNDO_CAP: usize = MAX_UNDO;
/// Upper sanity bound when reading untrusted step counts.
const MAX_READ_STEPS: usize = 65_536;

/// Tracks already-written `Arc<Vec<u8>>` pointers during one snapshot encode so shared
/// CoW layer/mask buffers are serialized once and referenced by 4-byte pool ID thereafter.
#[derive(Default)]
struct WritePool {
    rgba: HashMap<usize, u32>,
    next_rgba: u32,
    mask: HashMap<usize, u32>,
    next_mask: u32,
}

/// Reconstructs shared `Arc<Vec<u8>>` pointers during v6 decode.
#[derive(Default)]
struct ReadPool {
    rgba: Vec<Arc<Vec<u8>>>,
    mask: Vec<Arc<Vec<u8>>>,
}

/// Encodes the live document into an `HCPD` v6 blob (sparse layers, selection, full undo/redo).
pub fn encode(doc: &Document) -> Vec<u8> {
    encode_parts(doc, true)
}

/// Same as [`encode`]: autosave drafts keep the full sparse undo and redo stacks.
/// PSD interchange still imports this blob; the converter reads layers and ignores history.
pub fn encode_draft(doc: &Document) -> Vec<u8> {
    encode_parts(doc, true)
}

/// Magic bytes for an immutable cold undo spill chunk (`HCPU` v4).
const SPILL_MAGIC: &[u8; 4] = b"HCPU";
/// Version byte of the cold undo spill chunk format (v1=v9, v2=v10, v3=v11, v4=v12).
const SPILL_VERSION: u8 = 4;

/// Encodes a slice of evicted undo steps into an immutable `HCPU` v1 cold chunk.
pub(crate) fn encode_spill_chunk(
    width: u32,
    height: u32,
    chunk_id: u32,
    steps: &[UndoStep],
) -> Vec<u8> {
    let mut out = Vec::new();
    let mut pool = WritePool::default();
    out.extend_from_slice(SPILL_MAGIC);
    out.push(SPILL_VERSION);
    write_u32(&mut out, width);
    write_u32(&mut out, height);
    write_u32(&mut out, chunk_id);
    write_u32(&mut out, steps.len() as u32);
    let layout = snapshot_layout(VERSION, false);
    for step in steps {
        write_step(&mut out, step, width, height, VERSION, layout, &mut pool);
    }
    out
}

/// Decodes an `HCPU` v1 cold chunk back into `(width, height, chunk_id, steps)`.
pub(crate) fn decode_spill_chunk(
    bytes: &[u8],
) -> Result<(u32, u32, u32, Vec<UndoStep>), &'static str> {
    let mut cur = Cursor::new(bytes);
    let mut magic = [0u8; 4];
    cur.read_exact(&mut magic)?;
    if &magic != SPILL_MAGIC {
        return Err("bad spill magic");
    }
    let version = cur.read_u8()?;
    let doc_version = match version {
        1 => 9,
        2 => 10,
        3 => 11,
        4 => VERSION,
        _ => return Err("bad spill version"),
    };
    let width = cur.read_u32()?;
    let height = cur.read_u32()?;
    if width == 0 || height == 0 || width > 8192 || height > 8192 {
        return Err("bad spill size");
    }
    let chunk_id = cur.read_u32()?;
    let count = cur.read_u32()? as usize;
    if count > MAX_READ_STEPS {
        return Err("spill overflow");
    }
    let mut pool = ReadPool::default();
    let mut steps = Vec::with_capacity(count.min(1024));
    let layout = snapshot_layout(doc_version, false);
    for _ in 0..count {
        steps.push(read_step(&mut cur, width, height, doc_version, layout, &mut pool)?);
    }
    if cur.remaining() != 0 {
        return Err("spill trailing bytes");
    }
    Ok((width, height, chunk_id, steps))
}

/// Shared encoder. `with_undo` writes the full stacks; otherwise both counts are zero.
fn encode_parts(doc: &Document, with_undo: bool) -> Vec<u8> {
    encode_layout(doc, with_undo, VERSION, snapshot_layout(VERSION, false))
}

/// Encodes one snapshot with an explicit version and layout. Production writes use [`VERSION`].
fn encode_layout(doc: &Document, with_undo: bool, version: u8, layout: SnapshotLayout) -> Vec<u8> {
    let mut out = Vec::new();
    let mut pool = WritePool::default();
    out.extend_from_slice(MAGIC);
    out.push(version);
    write_u32(&mut out, doc.width);
    write_u32(&mut out, doc.height);
    out.extend_from_slice(&doc.paper);
    write_u32(&mut out, doc.active as u32);
    write_u32(&mut out, doc.next_id);
    out.push(u8::from(doc.mask_editing));
    write_u64(&mut out, doc.current_rev);
    write_u64(&mut out, doc.next_rev);
    write_u32(&mut out, doc.layers.len() as u32);
    for layer in &doc.layers {
        write_layer(&mut out, layer, doc.width, doc.height, &mut pool);
    }
    write_optional_mask_arc(&mut out, doc.selection.as_ref(), doc.width, doc.height, &mut pool);
    if with_undo {
        write_steps(&mut out, &doc.undo, doc.width, doc.height, version, layout, &mut pool);
        write_steps(&mut out, &doc.redo, doc.width, doc.height, version, layout, &mut pool);
    } else {
        write_u32(&mut out, 0);
        write_u32(&mut out, 0);
    }
    write_animation(&mut out, doc, version, layout, &mut pool);
    if layout.plugin_fields {
        write_bytes(&mut out, doc.plugin_data.as_bytes());
    }
    out
}

/// Reads plugin data from a snapshot without keeping the decoded document.
pub fn plugin_data_json_from_snapshot(bytes: &[u8]) -> Option<String> {
    let mut doc = Document::new(1, 1, [0, 0, 0, 0]).ok()?;
    decode(&mut doc, bytes).ok()?;
    Some(doc.plugin_data)
}

/// Replaces `doc` with the contents of an `HCPD` v1–v10 blob.
///
/// Version byte 9 is shared by two layouts. The reader first tries main's v9
/// layout: sparse paint cels, no plugin fields, and the whole file consumed.
/// Only if that fails does it try the old plugin-branch v9 layout: raw cels,
/// plugin JSON after the animation block, and plugin JSON on each structure
/// undo step. A failed attempt leaves `doc` unchanged.
pub fn decode(doc: &mut Document, bytes: &[u8]) -> Result<(), &'static str> {
    if doc.live.is_some() {
        return Err("stroke open");
    }
    if bytes.len() < 5 || &bytes[0..4] != MAGIC {
        return Err("bad magic");
    }
    let version = bytes[4];
    if version == 9 {
        if decode_snapshot(doc, bytes, snapshot_layout(9, false)).is_ok() {
            return Ok(());
        }
        return decode_snapshot(doc, bytes, snapshot_layout(9, true));
    }
    decode_snapshot(doc, bytes, snapshot_layout(version, false))
}

/// Parses one snapshot using `layout`. On error, `doc` is left as it was.
fn decode_snapshot(doc: &mut Document, bytes: &[u8], layout: SnapshotLayout) -> Result<(), &'static str> {
    let mut cur = Cursor::new(bytes);
    let mut magic = [0u8; 4];
    cur.read_exact(&mut magic)?;
    if &magic != MAGIC {
        return Err("bad magic");
    }
    let version = cur.read_u8()?;
    if !(1..=13).contains(&version) {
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
    let header_revs = if version >= 6 {
        let cur_rev = cur.read_u64()?;
        let nxt_rev = cur.read_u64()?;
        Some((cur_rev, nxt_rev))
    } else {
        None
    };
    let layer_count = cur.read_u32()? as usize;
    if layer_count == 0 || layer_count > 512 {
        return Err("bad layers");
    }
    let mut pool = ReadPool::default();
    let mut layers = Vec::with_capacity(layer_count);
    for _ in 0..layer_count {
        layers.push(read_layer(&mut cur, width, height, version, &mut pool)?);
    }
    if active >= layers.len() {
        return Err("bad active");
    }
    let selection = if version >= 2 {
        read_optional_mask(&mut cur, width, height, version, &mut pool)?
    } else {
        None
    };
    let undo = read_steps(&mut cur, width, height, version, layout, &mut pool)?;
    let redo = read_steps(&mut cur, width, height, version, layout, &mut pool)?;
    let animation = if version >= 7 {
        read_animation(&mut cur, &mut layers, width, height, version, layout, &mut pool)?
    } else {
        None
    };
    let plugin_data = if layout.plugin_fields {
        let bytes = read_bytes(&mut cur)?;
        String::from_utf8(bytes).map_err(|_| "bad plugin data")?
    } else {
        "{}".to_string()
    };
    if cur.remaining() != 0 {
        return Err("trailing bytes");
    }
    let (current_rev, next_rev) = match header_revs {
        Some((c, n)) => (c, n.max(c.saturating_add(1))),
        None => {
            let c = undo.len() as u64;
            let n = (undo.len() + redo.len() + 1) as u64;
            (c, n)
        }
    };
    doc.width = width;
    doc.height = height;
    doc.paper = paper;
    doc.layers = layers;
    doc.active = active;
    doc.next_id = next_id.max(1);
    doc.mask_editing = mask_editing;
    doc.selection = selection;
    doc.undo = undo;
    doc.redo = redo;
    doc.current_rev = current_rev;
    doc.next_rev = next_rev;
    doc.live = None;
    doc.animation = animation;
    doc.onion_on = false;
    doc.plugin_data = plugin_data;
    doc.plugin_txn_depth = 0;
    doc.plugin_txn_before = None;
    doc.plugin_txn_suppress = false;
    doc.clear_selection_clipboard();
    doc.load_frame_display();
    Ok(())
}

/// Writes an undo or redo stack (up to `PERSIST_UNDO_CAP` newest steps).
#[allow(clippy::too_many_arguments)]
fn write_steps(
    out: &mut Vec<u8>,
    steps: &[UndoStep],
    width: u32,
    height: u32,
    version: u8,
    layout: SnapshotLayout,
    pool: &mut WritePool,
) {
    let start = steps.len().saturating_sub(PERSIST_UNDO_CAP);
    let slice = &steps[start..];
    write_u32(out, slice.len() as u32);
    for step in slice {
        write_step(out, step, width, height, version, layout, pool);
    }
}

/// Encodes one undo step in v6 format.
#[allow(clippy::too_many_arguments)]
fn write_step(
    out: &mut Vec<u8>,
    step: &UndoStep,
    width: u32,
    height: u32,
    version: u8,
    layout: SnapshotLayout,
    pool: &mut WritePool,
) {
    match step {
        UndoStep::Tiles {
            index,
            rect,
            rgba,
            mask,
            before_rev,
            label,
            frame,
            owned_before,
        } => {
            out.push(4);
            write_u64(out, *before_rev);
            write_string(out, label);
            write_u32(out, *index as u32);
            write_u32(out, rect.x);
            write_u32(out, rect.y);
            write_u32(out, rect.width);
            write_u32(out, rect.height);
            match rgba {
                None => out.push(0),
                Some(patch) => {
                    out.push(1);
                    write_u32(out, patch.tiles.len() as u32);
                    for (tile_idx, tile) in &patch.tiles {
                        write_u32(out, *tile_idx);
                        match tile {
                            RgbaTileBefore::Zero => out.push(0),
                            RgbaTileBefore::Solid(color) => {
                                out.push(1);
                                out.extend_from_slice(color);
                            }
                            RgbaTileBefore::Raw(raw) => {
                                let rle = encode_rle_rgba(raw);
                                if rle.len() < raw.len() {
                                    out.push(3);
                                    write_bytes(out, &rle);
                                } else {
                                    out.push(2);
                                    write_bytes(out, raw);
                                }
                            }
                            RgbaTileBefore::Rle(rle) => {
                                out.push(3);
                                write_bytes(out, rle);
                            }
                        }
                    }
                }
            }
            match mask {
                None => out.push(0),
                Some(patch) => {
                    out.push(1);
                    write_u32(out, patch.tiles.len() as u32);
                    for (tile_idx, tile) in &patch.tiles {
                        write_u32(out, *tile_idx);
                        match tile {
                            A8TileBefore::Solid(val) => {
                                out.push(0);
                                out.push(*val);
                            }
                            A8TileBefore::Raw(raw) => {
                                let rle = encode_rle_a8(raw);
                                if rle.len() < raw.len() {
                                    out.push(2);
                                    write_bytes(out, &rle);
                                } else {
                                    out.push(1);
                                    write_bytes(out, raw);
                                }
                            }
                            A8TileBefore::Rle(rle) => {
                                out.push(2);
                                write_bytes(out, rle);
                            }
                        }
                    }
                }
            }
            write_cel_undo(out, *frame, *owned_before);
        }
        UndoStep::Pixels {
            index,
            rect,
            before,
            before_mask,
            before_rev,
            label,
            frame,
            owned_before,
        } => {
            out.push(3);
            write_u64(out, *before_rev);
            write_string(out, label);
            write_u32(out, *index as u32);
            write_u32(out, rect.x);
            write_u32(out, rect.y);
            write_u32(out, rect.width);
            write_u32(out, rect.height);
            write_bytes(out, before);
            write_optional_bytes(out, before_mask.as_deref());
            write_cel_undo(out, *frame, *owned_before);
        }
        UndoStep::Structure {
            layers,
            active,
            before_rev,
            label,
            animation,
            plugin_data,
        } => {
            out.push(1);
            write_u64(out, *before_rev);
            write_string(out, label);
            write_u32(out, *active as u32);
            write_u32(out, layers.len() as u32);
            for layer in layers {
                write_layer(out, layer, width, height, pool);
            }
            write_animation_parts(out, animation.as_ref(), layers, width, height, version, layout.sparse_cels, pool);
            if layout.plugin_fields {
                write_bytes(out, plugin_data.as_bytes());
            }
        }
        UndoStep::Selection {
            before,
            before_rev,
            label,
        } => {
            out.push(2);
            write_u64(out, *before_rev);
            write_string(out, label);
            write_optional_mask_arc(out, before.as_ref(), width, height, pool);
        }
    }
}

/// Reads the undo or redo stack from the cursor.
fn read_steps(
    cur: &mut Cursor<'_>,
    width: u32,
    height: u32,
    version: u8,
    layout: SnapshotLayout,
    pool: &mut ReadPool,
) -> Result<Vec<UndoStep>, &'static str> {
    let count = cur.read_u32()? as usize;
    if count > MAX_READ_STEPS {
        return Err("undo overflow");
    }
    let mut steps = Vec::with_capacity(count.min(1024));
    for _ in 0..count {
        steps.push(read_step(cur, width, height, version, layout, pool)?);
    }
    Ok(steps)
}

/// Reads one undo step (v1..=v6).
fn read_step(
    cur: &mut Cursor<'_>,
    width: u32,
    height: u32,
    version: u8,
    layout: SnapshotLayout,
    pool: &mut ReadPool,
) -> Result<UndoStep, &'static str> {
    let tag = cur.read_u8()?;
    let before_rev = if version >= 6 { cur.read_u64()? } else { 0 };
    match tag {
        // Legacy whole-layer step from v1/v2.
        0 => {
            let label = read_string(cur)?;
            let index = cur.read_u32()? as usize;
            let before = read_bytes(cur)?;
            let before_mask = read_optional_bytes(cur)?;
            let (frame, owned_before) = read_cel_undo(cur, version)?;
            Ok(UndoStep::Pixels {
                index,
                rect: PixelRect::full(width, height),
                before,
                before_mask,
                before_rev,
                label,
                frame,
                owned_before,
            })
        }
        // Rectangle step (v3..=v6 compatibility).
        3 => {
            let label = read_string(cur)?;
            let index = cur.read_u32()? as usize;
            let x = cur.read_u32()?;
            let y = cur.read_u32()?;
            let rect_w = cur.read_u32()?;
            let rect_h = cur.read_u32()?;
            let rect = PixelRect {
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
            let (frame, owned_before) = read_cel_undo(cur, version)?;
            Ok(UndoStep::Pixels {
                index,
                rect,
                before,
                before_mask,
                before_rev,
                label,
                frame,
                owned_before,
            })
        }
        // Sparse 64×64 changed-tile step (v6+).
        4 => {
            let label = read_string(cur)?;
            let index = cur.read_u32()? as usize;
            let x = cur.read_u32()?;
            let y = cur.read_u32()?;
            let rect_w = cur.read_u32()?;
            let rect_h = cur.read_u32()?;
            let rect = PixelRect {
                x,
                y,
                width: rect_w,
                height: rect_h,
            };
            if rect.is_empty() || rect.x >= width || rect.y >= height {
                return Err("bad undo rect");
            }
            let tiles_x = width.div_ceil(UNDO_TILE);
            let tiles_y = height.div_ceil(UNDO_TILE);
            let max_tiles = (tiles_x * tiles_y) as usize;

            let rgba = match cur.read_u8()? {
                0 => None,
                1 => {
                    let count = cur.read_u32()? as usize;
                    if count > max_tiles {
                        return Err("too many undo tiles");
                    }
                    let mut tiles = Vec::with_capacity(count);
                    for _ in 0..count {
                        let tile_idx = cur.read_u32()?;
                        if tile_idx >= tiles_x * tiles_y {
                            return Err("bad undo tile idx");
                        }
                        let tx = tile_idx % tiles_x;
                        let ty = tile_idx / tiles_x;
                        let tw = (width - tx * UNDO_TILE).min(UNDO_TILE) as usize;
                        let th = (height - ty * UNDO_TILE).min(UNDO_TILE) as usize;
                        let entry = match cur.read_u8()? {
                            0 => RgbaTileBefore::Zero,
                            1 => {
                                let mut c = [0u8; 4];
                                cur.read_exact(&mut c)?;
                                RgbaTileBefore::Solid(c)
                            }
                            2 => {
                                let raw = read_bytes(cur)?;
                                if raw.len() != tw * th * 4 {
                                    return Err("bad raw undo tile");
                                }
                                RgbaTileBefore::Raw(raw)
                            }
                            3 => {
                                let rle = read_bytes(cur)?;
                                // Validate length integrity lightly without keeping decoded copy.
                                if rle.is_empty() || rle.len() > tw * th * 5 {
                                    return Err("bad rle undo tile");
                                }
                                RgbaTileBefore::Rle(rle)
                            }
                            _ => return Err("bad rgba undo tile kind"),
                        };
                        tiles.push((tile_idx, entry));
                    }
                    Some(SparseRgbaPatch { tiles })
                }
                _ => return Err("bad rgba patch flag"),
            };

            let mask = match cur.read_u8()? {
                0 => None,
                1 => {
                    let count = cur.read_u32()? as usize;
                    if count > max_tiles {
                        return Err("too many mask undo tiles");
                    }
                    let mut tiles = Vec::with_capacity(count);
                    for _ in 0..count {
                        let tile_idx = cur.read_u32()?;
                        if tile_idx >= tiles_x * tiles_y {
                            return Err("bad mask undo tile idx");
                        }
                        let tx = tile_idx % tiles_x;
                        let ty = tile_idx / tiles_x;
                        let tw = (width - tx * UNDO_TILE).min(UNDO_TILE) as usize;
                        let th = (height - ty * UNDO_TILE).min(UNDO_TILE) as usize;
                        let entry = match cur.read_u8()? {
                            0 => A8TileBefore::Solid(cur.read_u8()?),
                            1 => {
                                let raw = read_bytes(cur)?;
                                if raw.len() != tw * th {
                                    return Err("bad raw mask undo tile");
                                }
                                A8TileBefore::Raw(raw)
                            }
                            2 => {
                                let rle = read_bytes(cur)?;
                                if rle.is_empty() || rle.len() > tw * th * 2 + 4 {
                                    return Err("bad rle mask undo tile");
                                }
                                A8TileBefore::Rle(rle)
                            }
                            _ => return Err("bad mask undo tile kind"),
                        };
                        tiles.push((tile_idx, entry));
                    }
                    Some(SparseA8Patch { tiles })
                }
                _ => return Err("bad mask patch flag"),
            };

            let (frame, owned_before) = read_cel_undo(cur, version)?;
            Ok(UndoStep::Tiles {
                index,
                rect,
                rgba,
                mask,
                before_rev,
                label,
                frame,
                owned_before,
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
                layers.push(read_layer(cur, width, height, version, pool)?);
            }
            if active >= layers.len() {
                return Err("bad structure active");
            }
            let animation = if version >= 7 {
                read_animation(cur, &mut layers, width, height, version, layout, pool)?
            } else {
                None
            };
            let plugin_data = if layout.plugin_fields {
                let bytes = read_bytes(cur)?;
                String::from_utf8(bytes).map_err(|_| "bad plugin data")?
            } else {
                "{}".to_string()
            };
            Ok(UndoStep::Structure {
                layers,
                active,
                before_rev,
                label,
                animation,
                plugin_data,
            })
        }
        2 => {
            let label = read_string(cur)?;
            let before = read_optional_mask(cur, width, height, version, pool)?;
            Ok(UndoStep::Selection {
                before,
                before_rev,
                label,
            })
        }
        _ => Err("bad step"),
    }
}

/// Writes an optional `Arc<Vec<u8>>` A8 mask, deduplicating shared `Arc` pointers via tag `4`.
fn write_optional_mask_arc(
    out: &mut Vec<u8>,
    mask: Option<&Arc<Vec<u8>>>,
    width: u32,
    height: u32,
    pool: &mut WritePool,
) {
    let expected = (width as usize) * (height as usize);
    let Some(arc) = mask.filter(|b| b.len() == expected) else {
        out.push(0);
        return;
    };
    let bytes = arc.as_slice();
    if bytes.is_empty() {
        out.push(1);
        return;
    }
    let ptr = Arc::as_ptr(arc) as usize;
    if let Some(&id) = pool.mask.get(&ptr) {
        out.push(4);
        write_u32(out, id);
        return;
    }
    let wrote_poolable = write_mask_payload(out, bytes, width, height);
    if wrote_poolable {
        let id = pool.next_mask;
        pool.next_mask += 1;
        pool.mask.insert(ptr, id);
    }
}

/// Writes an optional unpooled A8 mask slice (used by legacy test helpers).
#[cfg(test)]
fn write_optional_mask_plain(out: &mut Vec<u8>, mask: Option<&[u8]>, width: u32, height: u32) {
    let expected = (width as usize) * (height as usize);
    let Some(bytes) = mask.filter(|b| b.len() == expected) else {
        out.push(0);
        return;
    };
    if bytes.is_empty() {
        out.push(1);
        return;
    }
    let _ = write_mask_payload(out, bytes, width, height);
}

/// Writes non-empty A8 mask bytes using uniform tag `3`, dense tag `1`, or sparse tag `2`.
/// Returns `true` when tag `1` or `2` was emitted (eligible for `ReadPool` registration).
fn write_mask_payload(out: &mut Vec<u8>, bytes: &[u8], width: u32, height: u32) -> bool {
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
        return false;
    }
    if dirty_tiles.len() == tile_count {
        out.push(1);
        out.extend_from_slice(bytes);
        return true;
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
    true
}

/// Reads an optional A8 mask sized to the document (v1–v3 dense, v4+ sparse/uniform, v6+ pooled).
fn read_optional_mask(
    cur: &mut Cursor<'_>,
    width: u32,
    height: u32,
    version: u8,
    pool: &mut ReadPool,
) -> Result<Option<Arc<Vec<u8>>>, &'static str> {
    let expected = (width as usize) * (height as usize);
    match cur.read_u8()? {
        0 => Ok(None),
        1 => {
            let arc = Arc::new(cur.read_vec(expected)?);
            if version >= 6 && expected > 0 {
                pool.mask.push(Arc::clone(&arc));
            }
            Ok(Some(arc))
        }
        3 => {
            let fill = cur.read_u8()?;
            Ok(Some(Arc::new(vec![fill; expected])))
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
            let arc = Arc::new(out);
            if version >= 6 {
                pool.mask.push(Arc::clone(&arc));
            }
            Ok(Some(arc))
        }
        4 if version >= 6 => {
            let id = cur.read_u32()? as usize;
            let shared = pool.mask.get(id).ok_or("bad mask pool id")?;
            Ok(Some(Arc::clone(shared)))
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

/// Encodes one layer row including optional mask (v4+ sparse tiles, v6+ pointer deduplication).
fn write_layer(
    out: &mut Vec<u8>,
    layer: &Layer,
    width: u32,
    height: u32,
    pool: &mut WritePool,
) {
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
    if layer.exclude_from_export {
        flags |= 128;
    }
    out.push(flags);
    out.extend_from_slice(&layer.opacity.to_le_bytes());
    out.push(blend_to_u8(layer.blend));
    if layer.tag_color > 0 {
        out.push(layer.tag_color.min(7));
    }
    let px_expected = (width as usize) * (height as usize) * 4;
    if layer.kind == LayerKind::Paint && layer.pixels.len() == px_expected {
        let ptr = Arc::as_ptr(&layer.pixels) as usize;
        if let Some(&id) = pool.rgba.get(&ptr) {
            out.push(4);
            write_u32(out, id);
        } else if write_paint_pixels(out, &layer.pixels, width, height) {
            let id = pool.next_rgba;
            pool.next_rgba += 1;
            pool.rgba.insert(ptr, id);
        }
    } else {
        out.push(0);
    }
    write_optional_mask_arc(out, layer.mask.as_ref(), width, height, pool);
}

/// Writes paint-layer RGBA pixels: tag `0` if empty, `1` if all tiles occupied, `2` if sparse.
/// Returns `true` when non-empty pixels (`1` or `2`) were written so the buffer enters `WritePool`.
fn write_paint_pixels(out: &mut Vec<u8>, pixels: &[u8], width: u32, height: u32) -> bool {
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
        return false;
    }
    if dirty_tiles.len() == tile_count {
        out.push(1);
        out.extend_from_slice(pixels);
        return true;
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
    true
}

/// Decodes one layer row (v1–v3 dense, v4+ sparse tiles, v6+ pooled CoW buffers).
fn read_layer(
    cur: &mut Cursor<'_>,
    width: u32,
    height: u32,
    version: u8,
    pool: &mut ReadPool,
) -> Result<Layer, &'static str> {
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
    let pixels: Arc<Vec<u8>> = match cur.read_u8()? {
        0 => {
            if kind == LayerKind::Paint {
                Arc::new(vec![0; px_len])
            } else {
                Arc::new(Vec::new())
            }
        }
        1 => {
            let arc = Arc::new(cur.read_vec(px_len)?);
            if version >= 6 && kind == LayerKind::Paint {
                pool.rgba.push(Arc::clone(&arc));
            }
            arc
        }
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
            let arc = Arc::new(buf);
            if version >= 6 && kind == LayerKind::Paint {
                pool.rgba.push(Arc::clone(&arc));
            }
            arc
        }
        4 if version >= 6 => {
            let id = cur.read_u32()? as usize;
            let shared = pool.rgba.get(id).ok_or("bad rgba pool id")?;
            Arc::clone(shared)
        }
        _ => return Err("bad pixels"),
    };
    let mask = read_optional_mask(cur, width, height, version, pool)?;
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
        exclude_from_export: flags & 128 != 0,
        animated: false,
        cels: std::collections::BTreeMap::new(),
        cel_buffer_ids: std::collections::BTreeMap::new(),
        owns_current: false,
    })
}

/// Writes frame and cel-ownership for a v7 pixel undo step.
fn write_cel_undo(out: &mut Vec<u8>, frame: u32, owned_before: bool) {
    write_u32(out, frame);
    out.push(u8::from(owned_before));
}

/// Reads v7 cel undo fields. Older files restore ownership as already owned.
fn read_cel_undo(cur: &mut Cursor<'_>, version: u8) -> Result<(u32, bool), &'static str> {
    if version < 7 {
        return Ok((0, true));
    }
    Ok((cur.read_u32()?, cur.read_u8()? != 0))
}

/// Appends the animation block. Still documents write a zero flag.
fn write_animation(
    out: &mut Vec<u8>,
    doc: &crate::document::Document,
    version: u8,
    layout: SnapshotLayout,
    pool: &mut WritePool,
) {
    write_animation_parts(
        out,
        doc.animation.as_ref(),
        &doc.layers,
        doc.width,
        doc.height,
        version,
        layout.sparse_cels,
        pool,
    );
}

/// Writes one animation header plus each layer's cels (v13 deduplicates shared linked cel `Arc`s via `pool`).
#[allow(clippy::too_many_arguments)]
fn write_animation_parts(
    out: &mut Vec<u8>,
    animation: Option<&crate::document::AnimationState>,
    layers: &[Layer],
    width: u32,
    height: u32,
    version: u8,
    sparse_cels: bool,
    pool: &mut WritePool,
) {
    let Some(anim) = animation else {
        out.push(0);
        return;
    };
    out.push(1);
    write_u32(out, anim.frame_count);
    write_u32(out, anim.current);
    write_u32(out, anim.fps);
    out.push(u8::from(anim.looping));
    write_u32(out, anim.play_start);
    write_u32(out, anim.play_end);
    out.push(anim.onion_before);
    out.push(anim.onion_after);
    out.extend_from_slice(&anim.onion_prev);
    out.extend_from_slice(&anim.onion_next);
    out.push(anim.play_mode.min(2));
    out.push(anim.onion_opacity.min(100));
    out.push(u8::from(anim.onion_blend));
    write_u32(out, layers.len() as u32);
    let px = layers
        .first()
        .map(|layer| layer.pixels.len())
        .unwrap_or(0);
    for layer in layers {
        out.push(u8::from(layer.animated));
        out.push(u8::from(layer.owns_current));
        let mut cels: Vec<(u32, &Arc<Vec<u8>>)> = layer
            .cels
            .iter()
            .map(|(frame, pixels)| (*frame, pixels))
            .collect();
        if layer.animated && layer.owns_current {
            if let Some(anim_current) = animation.map(|item| item.current) {
                if !layer.cels.contains_key(&anim_current) {
                    cels.push((anim_current, &layer.pixels));
                    cels.sort_by_key(|(frame, _)| *frame);
                }
            }
        }
        write_u32(out, cels.len() as u32);
        for (frame, pixels) in cels {
            write_u32(out, frame);
            if sparse_cels && layer.kind == crate::document::LayerKind::Paint && pixels.len() == px {
                if version >= 13 {
                    let ptr = Arc::as_ptr(pixels) as usize;
                    if let Some(&pool_id) = pool.rgba.get(&ptr) {
                        out.push(3);
                        write_u32(out, pool_id);
                    } else if write_paint_pixels(out, pixels, width, height) {
                        let pool_id = pool.next_rgba;
                        pool.next_rgba += 1;
                        pool.rgba.insert(ptr, pool_id);
                    }
                } else {
                    let _ = write_paint_pixels(out, pixels, width, height);
                }
            } else {
                write_bytes(out, pixels.as_slice());
            }
        }
        if version >= 13 {
            write_u32(out, layer.cel_buffer_ids.len() as u32);
            for (&frame, &buf_id) in &layer.cel_buffer_ids {
                write_u32(out, frame);
                write_u64(out, buf_id);
            }
        }
    }
    if version >= 11 {
        match &anim.audio {
            None => out.push(0),
            Some(audio) => {
                out.push(1);
                write_string(out, &audio.asset_id);
                write_string(out, &audio.file_name);
                write_string(out, &audio.mime_type);
                write_u64(out, audio.duration_ms);
                write_i64(out, audio.offset_ms);
                write_f32(out, audio.volume);
                out.push(u8::from(audio.muted));
            }
        }
    }
    if version >= 12 {
        write_u32(out, anim.markers.len() as u32);
        for marker in &anim.markers {
            write_string(out, &marker.id);
            write_u32(out, marker.frame);
            write_string(out, &marker.label);
            write_string(out, marker.color.as_deref().unwrap_or(""));
        }
        write_u32(out, anim.tags.len() as u32);
        for tag in &anim.tags {
            write_string(out, &tag.id);
            write_string(out, &tag.name);
            write_u32(out, tag.start_frame);
            write_u32(out, tag.end_frame);
            write_string(out, tag.color.as_deref().unwrap_or(""));
        }
        write_string(out, anim.active_tag_id.as_deref().unwrap_or(""));
    }
}

/// Reads one v9+ paint cel (supporting v13 pool back-reference tag `3`) and returns an `Arc<Vec<u8>>`.
fn read_sparse_cel(
    cur: &mut Cursor<'_>,
    width: u32,
    height: u32,
    version: u8,
    pool: &mut ReadPool,
) -> Result<Arc<Vec<u8>>, &'static str> {
    let px_len = (width as usize) * (height as usize) * 4;
    let tag = cur.read_u8()?;
    if tag == 3 && version >= 13 {
        let id = cur.read_u32()? as usize;
        let shared = pool.rgba.get(id).ok_or("bad cel pool id")?;
        return Ok(Arc::clone(shared));
    }
    let buf = match tag {
        0 => vec![0; px_len],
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
        _ => return Err("bad cel pixels"),
    };
    let arc = Arc::new(buf);
    if version >= 13 && tag != 0 {
        pool.rgba.push(Arc::clone(&arc));
    }
    Ok(arc)
}

/// Reads the animation block and installs cels on `layers`.
/// Sparse paint cels are used for main v9 and v10+. Plugin-branch v9 and earlier versions store raw frames.
fn read_animation(
    cur: &mut Cursor<'_>,
    layers: &mut [Layer],
    width: u32,
    height: u32,
    version: u8,
    layout: SnapshotLayout,
    pool: &mut ReadPool,
) -> Result<Option<crate::document::AnimationState>, &'static str> {
    if cur.read_u8()? == 0 {
        return Ok(None);
    }
    let frame_count = cur.read_u32()?;
    let current = cur.read_u32()?;
    let fps = cur.read_u32()?;
    let looping = cur.read_u8()? != 0;
    let play_start = cur.read_u32()?;
    let play_end = cur.read_u32()?;
    let onion_before = cur.read_u8()?;
    let onion_after = cur.read_u8()?;
    let mut onion_prev = [0u8; 3];
    let mut onion_next = [0u8; 3];
    cur.read_exact(&mut onion_prev)?;
    cur.read_exact(&mut onion_next)?;
    let (play_mode, onion_opacity, onion_blend) = if version >= 8 {
        let play_mode = cur.read_u8()?;
        let onion_opacity = cur.read_u8()?;
        let onion_blend = cur.read_u8()? != 0;
        if play_mode > 2 || onion_opacity > 100 {
            return Err("bad animation");
        }
        (play_mode, onion_opacity, onion_blend)
    } else {
        (if looping { 1 } else { 0 }, 70, false)
    };
    let looping = play_mode != 0;
    let layer_count = cur.read_u32()? as usize;
    if layer_count != layers.len() || frame_count == 0 || frame_count > hcp_animation::MAX_FRAMES || current >= frame_count {
        return Err("bad animation");
    }
    let px_len = (width as usize) * (height as usize) * 4;
    for layer in layers.iter_mut() {
        layer.animated = cur.read_u8()? != 0;
        layer.owns_current = cur.read_u8()? != 0;
        let cel_count = cur.read_u32()? as usize;
        if cel_count > hcp_animation::MAX_FRAMES as usize {
            return Err("bad cels");
        }
        layer.cels.clear();
        layer.cel_buffer_ids.clear();
        for _ in 0..cel_count {
            let frame = cur.read_u32()?;
            let arc = if layout.sparse_cels && layer.kind == LayerKind::Paint {
                read_sparse_cel(cur, width, height, version, pool)?
            } else {
                let raw = read_bytes(cur)?;
                if raw.len() != px_len && !(layer.kind == LayerKind::Group && raw.is_empty()) {
                    return Err("bad cel pixels");
                }
                Arc::new(raw)
            };
            if frame >= frame_count {
                return Err("bad cel frame");
            }
            layer.cels.insert(frame, arc);
        }
        if version >= 13 {
            let link_count = cur.read_u32()? as usize;
            if link_count > hcp_animation::MAX_FRAMES as usize {
                return Err("bad cel links");
            }
            for _ in 0..link_count {
                let frame = cur.read_u32()?;
                let buf_id = cur.read_u64()?;
                if frame < frame_count && buf_id != 0 {
                    layer.cel_buffer_ids.insert(frame, buf_id);
                }
            }
        }
        if !layer.animated {
            layer.cels.clear();
            layer.cel_buffer_ids.clear();
            layer.owns_current = false;
        }
    }
    let audio = if version >= 11 {
        match cur.read_u8()? {
            0 => None,
            1 => {
                let asset_id = read_string(cur)?;
                let file_name = read_string(cur)?;
                let mime_type = read_string(cur)?;
                let duration_ms = cur.read_u64()?;
                let offset_ms = cur.read_i64()?;
                let raw_volume = cur.read_f32()?;
                let volume = if raw_volume.is_finite() {
                    raw_volume.clamp(0.0, 1.0)
                } else {
                    1.0
                };
                let muted = cur.read_u8()? != 0;
                Some(ReferenceAudioMeta {
                    asset_id,
                    file_name,
                    mime_type,
                    duration_ms,
                    offset_ms,
                    volume,
                    muted,
                })
            }
            _ => return Err("bad animation audio"),
        }
    } else {
        None
    };
    let (markers, tags, active_tag_id) = if version >= 12 {
        let marker_count = cur.read_u32()? as usize;
        if marker_count > 4096 {
            return Err("bad animation markers");
        }
        let mut markers = Vec::with_capacity(marker_count.min(256));
        for _ in 0..marker_count {
            let id = read_string(cur)?;
            let frame = cur.read_u32()?.min(frame_count.saturating_sub(1));
            let label = read_string(cur)?;
            let color_raw = read_string(cur)?;
            let color = if color_raw.is_empty() { None } else { Some(color_raw) };
            markers.push(hcp_animation::TimelineMarker { id, frame, label, color });
        }
        let tag_count = cur.read_u32()? as usize;
        if tag_count > 1024 {
            return Err("bad animation tags");
        }
        let mut tags = Vec::with_capacity(tag_count.min(64));
        for _ in 0..tag_count {
            let id = read_string(cur)?;
            let name = read_string(cur)?;
            let start_raw = cur.read_u32()?;
            let end_raw = cur.read_u32()?;
            let (start_frame, end_frame) = hcp_animation::clamp_range(start_raw, end_raw, frame_count);
            let color_raw = read_string(cur)?;
            let color = if color_raw.is_empty() { None } else { Some(color_raw) };
            tags.push(hcp_animation::FrameTag {
                id,
                name,
                start_frame,
                end_frame,
                color,
            });
        }
        let active_raw = read_string(cur)?;
        let active_tag_id = if active_raw.is_empty() { None } else { Some(active_raw) };
        (markers, tags, active_tag_id)
    } else {
        (Vec::new(), Vec::new(), None)
    };
    Ok(Some(crate::document::AnimationState {
        frame_count,
        current,
        fps: fps.clamp(1, 60),
        looping,
        play_mode,
        play_start,
        play_end,
        onion_before,
        onion_after,
        onion_prev,
        onion_next,
        onion_opacity,
        onion_blend,
        audio,
        markers,
        tags,
        active_tag_id,
    }))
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

fn write_u64(out: &mut Vec<u8>, value: u64) {
    out.extend_from_slice(&value.to_le_bytes());
}

fn write_i64(out: &mut Vec<u8>, value: i64) {
    out.extend_from_slice(&value.to_le_bytes());
}

fn write_f32(out: &mut Vec<u8>, value: f32) {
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

    fn read_u64(&mut self) -> Result<u64, &'static str> {
        let mut buf = [0u8; 8];
        self.read_exact(&mut buf)?;
        Ok(u64::from_le_bytes(buf))
    }

    fn read_i64(&mut self) -> Result<i64, &'static str> {
        let mut buf = [0u8; 8];
        self.read_exact(&mut buf)?;
        Ok(i64::from_le_bytes(buf))
    }

    fn read_f32(&mut self) -> Result<f32, &'static str> {
        let mut buf = [0u8; 4];
        self.read_exact(&mut buf)?;
        Ok(f32::from_le_bytes(buf))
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

    /// A v2 file stored whole-layer undo steps (tag 0). Those must still decode and undo.
    #[test]
    fn legacy_whole_layer_undo_step_still_decodes() {
        let (w, h) = (4u32, 4u32);
        let mut doc = Document::new(w, h, [255, 255, 255, 255]).unwrap();
        let id = doc.active_id().to_string();
        assert!(doc.begin_stroke());
        doc.poke(&id, 1, 1, [10, 20, 30, 255]);
        assert!(doc.end_stroke());

        let mut blob = Vec::new();
        let mut pool = WritePool::default();
        blob.extend_from_slice(b"HCPD");
        blob.push(2);
        write_u32(&mut blob, w);
        write_u32(&mut blob, h);
        blob.extend_from_slice(&[255, 255, 255, 255]);
        write_u32(&mut blob, 0);
        write_u32(&mut blob, doc.next_id);
        blob.push(0);
        write_u32(&mut blob, 1);
        write_layer(&mut blob, &doc.layers[0], w, h, &mut pool);
        write_optional_mask_plain(&mut blob, None, w, h);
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

    #[test]
    fn sparse_tile_undo_round_trips_one_region() {
        let (w, h) = (16u32, 16u32);
        let mut doc = Document::new(w, h, [255, 255, 255, 255]).unwrap();
        let id = doc.active_id().to_string();
        doc.poke(&id, 0, 0, [9, 9, 9, 255]);
        assert!(doc.begin_stroke());
        doc.note_touched(4, 4, 2, 2);
        doc.poke(&id, 4, 4, [200, 10, 10, 255]);
        assert!(doc.end_stroke());

        let blob = doc.export_state();
        let mut other = Document::new(w, h, [0, 0, 0, 255]).unwrap();
        other.import_state(&blob).expect("import");
        assert_eq!(other.layer_pixel(&id, 4, 4), Some([200, 10, 10, 255]));
        assert_eq!(other.layer_pixel(&id, 0, 0), Some([9, 9, 9, 255]));

        assert_eq!(other.undo(), Some(UndoKind::Pixels));
        assert_eq!(other.layer_pixel(&id, 4, 4), Some([0, 0, 0, 0]));
        assert_eq!(other.layer_pixel(&id, 0, 0), Some([9, 9, 9, 255]), "outside pixel stays");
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

    #[test]
    fn draft_export_keeps_undo_for_autosave_recovery() {
        let mut doc = Document::new(4, 4, [255, 255, 255, 255]).unwrap();
        let id = doc.active_id().to_string();
        assert!(doc.begin_stroke());
        doc.poke(&id, 1, 1, [10, 20, 30, 255]);
        assert!(doc.end_stroke());
        let draft = doc.export_draft();
        let mut other = Document::new(4, 4, [0, 0, 0, 255]).unwrap();
        other.import_state(&draft).unwrap();
        assert_eq!(other.layer_pixel(&id, 1, 1), Some([10, 20, 30, 255]));
        assert_eq!(other.current_rev(), doc.current_rev());
        assert_eq!(other.undo(), Some(UndoKind::Pixels));
        assert_eq!(other.layer_pixel(&id, 1, 1), Some([0, 0, 0, 0]));
        assert_eq!(other.current_rev(), 0);
    }

    #[test]
    fn v4_sparse_tiles_shrink_and_round_trip_non_multiple_size() {
        let (w, h) = (300u32, 200u32);
        let mut doc = Document::new(w, h, [255, 255, 255, 255]).unwrap();
        let id0 = doc.active_id().to_string();
        let id1 = doc.add_layer("sparse");
        doc.poke(&id1, 3, 5, [11, 22, 33, 255]);
        doc.poke(&id1, 299, 199, [44, 55, 66, 200]);
        let mut mask = vec![255u8; (w * h) as usize];
        mask[199 * w as usize + 299] = 128;
        doc.layers[1].mask = Some(Arc::new(mask.clone()));

        let blob = doc.export_state();
        assert_eq!(blob[4], VERSION);
        let raw_two_layers = (w * h * 4 * 2 + w * h) as usize;
        assert!(
            blob.len() < raw_two_layers / 4,
            "sparse v6 ({} bytes) should be much smaller than dense ({} bytes)",
            blob.len(),
            raw_two_layers
        );

        let mut restored = Document::new(8, 8, [0, 0, 0, 255]).unwrap();
        restored.import_state(&blob).expect("import v6");
        assert_eq!(restored.layer_pixel(&id0, 0, 0), Some([0, 0, 0, 0]));
        assert_eq!(restored.layer_pixel(&id1, 3, 5), Some([11, 22, 33, 255]));
        assert_eq!(restored.layer_pixel(&id1, 299, 199), Some([44, 55, 66, 200]));
        assert_eq!(restored.layer_pixel(&id1, 150, 100), Some([0, 0, 0, 0]));
        assert_eq!(
            restored.layers[1].mask.as_deref().map(Vec::as_slice),
            Some(mask.as_slice())
        );
    }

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
        blob.push(1);
        blob.extend_from_slice(&pixels);
        blob.push(0);
        blob.push(0);
        write_u32(&mut blob, 0);
        write_u32(&mut blob, 0);

        let mut restored = Document::new(4, 4, [0, 0, 0, 255]).unwrap();
        restored.import_state(&blob).expect("v3 dense must decode");
        assert_eq!(restored.layer_pixel("layer-1", 69, 69), Some([7, 8, 9, 255]));
        assert_eq!(restored.layer_pixel("layer-1", 0, 0), Some([0, 0, 0, 0]));
    }

    #[test]
    fn plugin_data_round_trip_and_legacy_files_open() {
        let mut doc = Document::new(4, 4, [255, 255, 255, 255]).unwrap();
        assert!(doc.set_plugin_data_json(r#"{"org.example.hello":{"note":"kept"}}"#));
        let blob = doc.export_state();
        assert_eq!(blob[4], VERSION);
        let mut restored = Document::new(4, 4, [0, 0, 0, 255]).unwrap();
        restored.import_state(&blob).unwrap();
        assert!(restored.plugin_data_json().contains("kept"));

        let mut fresh = Document::new(4, 4, [0, 0, 0, 255]).unwrap();
        fresh.import_state(&Document::new(4, 4, [255, 255, 255, 255]).unwrap().export_state()).unwrap();
        assert_eq!(fresh.plugin_data_json(), "{}");
    }

    /// Structure undo stores plugin JSON on the v10 snapshot, and undoing restores it.
    #[test]
    fn v10_structure_undo_keeps_plugin_data() {
        let mut doc = Document::new(4, 4, [255, 255, 255, 255]).unwrap();
        assert!(doc.set_plugin_data_json(r#"{"org.example.hello":{"note":"before"}}"#));
        doc.add_layer("extra");
        assert!(doc.set_plugin_data_json(r#"{"org.example.hello":{"note":"after"}}"#));
        let blob = doc.export_state();
        let mut restored = Document::new(4, 4, [0, 0, 0, 255]).unwrap();
        restored.import_state(&blob).unwrap();
        assert!(restored.plugin_data_json().contains("after"));
        assert_eq!(restored.layers().len(), 2);
        assert_eq!(restored.undo(), Some(UndoKind::Structure));
        assert_eq!(restored.layers().len(), 1);
        assert!(restored.plugin_data_json().contains("before"));
    }

    /// Main v9 files use sparse cels and have no plugin fields.
    #[test]
    fn main_v9_still_and_animation_open_without_plugin_data() {
        let mut still = Document::new(8, 8, [255, 255, 255, 255]).unwrap();
        let still_id = still.active_id().to_string();
        assert!(still.begin_stroke());
        still.poke(&still_id, 2, 2, [10, 20, 30, 255]);
        assert!(still.end_stroke());
        let still_blob = encode_layout(&still, true, 9, snapshot_layout(9, false));
        assert_eq!(still_blob[4], 9);
        let mut opened = Document::new(4, 4, [0, 0, 0, 255]).unwrap();
        opened.import_state(&still_blob).unwrap();
        assert_eq!(opened.layer_pixel(&still_id, 2, 2), Some([10, 20, 30, 255]));
        assert_eq!(opened.plugin_data_json(), "{}");

        let mut anim = Document::new_animation(8, 8, [255, 255, 255]).unwrap();
        let paint = anim.active_id().to_string();
        assert!(anim.begin_stroke());
        anim.poke(&paint, 3, 3, [9, 8, 7, 255]);
        assert!(anim.end_stroke());
        assert!(anim.duplicate_frame());
        let anim_blob = encode_layout(&anim, true, 9, snapshot_layout(9, false));
        let mut opened_anim = Document::new(4, 4, [0, 0, 0, 255]).unwrap();
        opened_anim.import_state(&anim_blob).unwrap();
        assert!(opened_anim.is_animation());
        assert!(opened_anim.set_frame(0));
        assert_eq!(opened_anim.layer_pixel(&paint, 3, 3), Some([9, 8, 7, 255]));
        assert_eq!(opened_anim.plugin_data_json(), "{}");
    }

    /// Old plugin-branch v9 files share version byte 9 with main, so the reader
    /// falls back to raw cels and plugin JSON only after the main layout fails.
    #[test]
    fn plugin_branch_v9_opens_only_after_main_layout_fails() {
        let mut doc = Document::new_animation(8, 8, [255, 255, 255]).unwrap();
        let paint = doc.active_id().to_string();
        assert!(doc.set_plugin_data_json(r#"{"org.example.hello":{"note":"legacy"}}"#));
        assert!(doc.begin_stroke());
        doc.poke(&paint, 1, 1, [4, 5, 6, 255]);
        assert!(doc.end_stroke());
        assert!(doc.duplicate_frame());
        doc.add_layer("later");
        assert!(doc.set_plugin_data_json(r#"{"org.example.hello":{"note":"now"}}"#));
        let blob = encode_layout(&doc, true, 9, snapshot_layout(9, true));
        assert_eq!(blob[4], 9);

        let mut rejected = Document::new(4, 4, [0, 0, 0, 255]).unwrap();
        assert!(
            decode_snapshot(&mut rejected, &blob, snapshot_layout(9, false)).is_err(),
            "plugin-branch v9 must not decode as main v9"
        );

        let mut opened = Document::new(4, 4, [0, 0, 0, 255]).unwrap();
        opened.import_state(&blob).unwrap();
        assert!(opened.plugin_data_json().contains("now"));
        assert!(opened.set_frame(0));
        assert_eq!(opened.layer_pixel(&paint, 1, 1), Some([4, 5, 6, 255]));
        assert_eq!(opened.undo(), Some(UndoKind::Structure));
        assert!(opened.plugin_data_json().contains("legacy"));
    }

    #[test]
    fn layer_attributes_round_trip() {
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
        assert_eq!(blob[4], VERSION);
        let mut restored = Document::new(4, 4, [0, 0, 0, 255]).unwrap();
        restored.import_state(&blob).expect("import v6");
        let layers = restored.layers();
        assert_eq!(layers.len(), 2);
        assert!(layers[0].reference);
        assert_eq!(layers[0].tag_color, 5);
        assert!(layers[1].alpha_lock);
        assert!(layers[1].clipping);
        assert_eq!(layers[1].blend, BlendMode::LinearDodge);
        assert_eq!(layers[1].tag_color, 1);
    }

    /// 150+ mixed strokes, structure edits, and selections survive close/reopen
    /// (`export_state` → `import_state`), undo all the way back to initial blank
    /// canvas (`rev == 0`), redo back to the final state, and deduplicate CoW buffers.
    #[test]
    fn deep_cross_session_history_undoes_all_the_way_to_blank_and_deduplicates_layers() {
        let (w, h) = (512u32, 512u32);
        let mut doc = Document::new(w, h, [255, 255, 255, 255]).unwrap();
        let initial_frame = doc.composite().bytes;
        let base_id = doc.active_id().to_string();

        // Session 1: 60 strokes across tiles + layer additions + property edits + selections.
        for i in 0..60u32 {
            assert!(doc.begin_stroke());
            let px = (i * 7) % w;
            let py = (i * 11) % h;
            doc.note_touched(px, py, 1, 1);
            doc.poke(&base_id, px, py, [(i & 255) as u8, 120, 200, 255]);
            assert!(doc.end_stroke());
        }
        let l2 = doc.add_layer("上色层");
        for step in 1..=25u8 {
            assert!(doc.set_opacity(&l2, f32::from(step) / 30.0));
        }
        assert!(doc.select_all());
        assert!(doc.clear_selection());

        // Simulate closing the app & reopening in Session 2.
        let saved_s1 = doc.export_state();
        let single_raw_layer = (w as usize) * (h as usize) * 4;
        assert!(
            saved_s1.len() < single_raw_layer,
            "deduplicated v6 with 88 undo steps ({} B) must stay smaller than 1 raw layer ({} B)",
            saved_s1.len(),
            single_raw_layer
        );

        let mut session2 = Document::new(8, 8, [0, 0, 0, 255]).unwrap();
        session2.import_state(&saved_s1).expect("reopen session 1");
        assert_eq!(session2.current_rev(), doc.current_rev());

        // Session 2: draw 65 more strokes on l2, undo 5, then close & reopen Session 3!
        for i in 0..65u32 {
            assert!(session2.begin_stroke());
            let px = (i * 13 + 3) % w;
            let py = (i * 5 + 9) % h;
            session2.note_touched(px, py, 1, 1);
            session2.poke(&l2, px, py, [250, (i & 255) as u8, 40, 255]);
            assert!(session2.end_stroke());
        }
        for _ in 0..5 {
            assert!(session2.undo().is_some());
        }
        let final_rev = session2.current_rev();
        let final_frame = session2.composite().bytes;
        let expected_undo_depth = session2.undo_depth();
        assert_eq!(expected_undo_depth, 60 + 1 + 25 + 2 + 60);

        let saved_s2 = session2.export_state();
        let mut session3 = Document::new(8, 8, [0, 0, 0, 255]).unwrap();
        session3.import_state(&saved_s2).expect("reopen session 2");
        assert_eq!(session3.current_rev(), final_rev);
        assert_eq!(session3.redo_depth(), 5);

        // Undo ALL 148 steps across both previous sessions back to initial blank canvas!
        let mut undone = 0usize;
        while session3.undo().is_some() {
            undone += 1;
        }
        assert_eq!(undone, expected_undo_depth);
        assert_eq!(session3.current_rev(), 0);
        assert_eq!(session3.layers().len(), 1);
        assert_eq!(session3.composite().bytes, initial_frame);

        // Redo back to the exact state when Session 2 was saved!
        for _ in 0..expected_undo_depth {
            assert!(session3.redo().is_some());
        }
        assert_eq!(session3.current_rev(), final_rev);
        assert_eq!(session3.composite().bytes, final_frame);
    }
}
