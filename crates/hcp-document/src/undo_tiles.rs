// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Sparse 64×64 tile patches for compact, unbounded-depth pixel and mask undo.
//!
//! Storing only the 64×64 tiles that actually changed (with zero-byte encoding
//! for empty tiles, 4-byte encoding for solid tiles, and fast lossless RLE for
//! older cold steps) shrinks a typical stroke's undo footprint from megabytes
//! down to a few hundred bytes or kilobytes.

use std::collections::HashMap;

use crate::document::PixelRect;

/// Edge length of one sparse undo tile in pixels (matches `HCPD` v4+ layer tiles).
pub(crate) const UNDO_TILE: u32 = 64;

/// Number of newest undo steps kept uncompressed in RAM for zero-decode swaps.
pub(crate) const HOT_UNDO_WINDOW: usize = 16;

/// Pre-edit contents of one changed 64×64 RGBA tile.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum RgbaTileBefore {
    /// Every pixel in the tile was `[0, 0, 0, 0]`.
    Zero,
    /// Every pixel in the tile was the same `[r, g, b, a]`.
    Solid([u8; 4]),
    /// Uncompressed row-major RGBA (`tw * th * 4` bytes).
    Raw(Vec<u8>),
    /// Lossless pixel-run RLE RGBA bytes.
    Rle(Vec<u8>),
}

impl RgbaTileBefore {
    /// In-memory payload bytes held by this tile entry.
    pub(crate) fn heap_bytes(&self) -> usize {
        match self {
            Self::Zero | Self::Solid(_) => 0,
            Self::Raw(buf) | Self::Rle(buf) => buf.len(),
        }
    }

    /// Compresses `Raw` into `Rle` when smaller; no-op for already-compact variants.
    pub(crate) fn compact(&mut self) {
        if let Self::Raw(raw) = self {
            let rle = encode_rle_rgba(raw);
            if rle.len() < raw.len() {
                *self = Self::Rle(rle);
            }
        }
    }
}

/// Pre-edit contents of one changed 64×64 A8 mask tile.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum A8TileBefore {
    /// Every byte in the tile equalled this value.
    Solid(u8),
    /// Uncompressed row-major A8 (`tw * th` bytes).
    Raw(Vec<u8>),
    /// Lossless byte-run RLE A8 bytes.
    Rle(Vec<u8>),
}

impl A8TileBefore {
    /// In-memory payload bytes held by this tile entry.
    pub(crate) fn heap_bytes(&self) -> usize {
        match self {
            Self::Solid(_) => 0,
            Self::Raw(buf) | Self::Rle(buf) => buf.len(),
        }
    }

    /// Compresses `Raw` into `Rle` when smaller.
    pub(crate) fn compact(&mut self) {
        if let Self::Raw(raw) = self {
            let rle = encode_rle_a8(raw);
            if rle.len() < raw.len() {
                *self = Self::Rle(rle);
            }
        }
    }
}

/// Sparse set of 64×64 RGBA tiles modified by a single pixel edit.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct SparseRgbaPatch {
    pub tiles: Vec<(u32, RgbaTileBefore)>,
}

impl SparseRgbaPatch {
    /// Captures every 64×64 tile intersecting `rect` where `now != prev`.
    /// Returns `None` when no pixel in `rect` actually changed.
    pub(crate) fn capture(
        now: &[u8],
        prev: &[u8],
        doc_w: u32,
        doc_h: u32,
        rect: PixelRect,
    ) -> Option<Self> {
        let expected = (doc_w as usize) * (doc_h as usize) * 4;
        if doc_w == 0 || doc_h == 0 || now.len() != expected || prev.len() != expected {
            return None;
        }
        let rect = rect.clip(doc_w, doc_h)?;
        let tiles_x = doc_w.div_ceil(UNDO_TILE);
        let tx0 = rect.x / UNDO_TILE;
        let ty0 = rect.y / UNDO_TILE;
        let tx1 = (rect.x + rect.width).div_ceil(UNDO_TILE).min(tiles_x);
        let ty1 = (rect.y + rect.height)
            .div_ceil(UNDO_TILE)
            .min(doc_h.div_ceil(UNDO_TILE));

        let mut tiles = Vec::new();
        for ty in ty0..ty1 {
            let y0 = (ty * UNDO_TILE) as usize;
            let th = ((doc_h as usize) - y0).min(UNDO_TILE as usize);
            for tx in tx0..tx1 {
                let x0 = (tx * UNDO_TILE) as usize;
                let tw = ((doc_w as usize) - x0).min(UNDO_TILE as usize);
                if !rgba_tile_differs(now, prev, doc_w as usize, x0, y0, tw, th) {
                    continue;
                }
                let entry = classify_rgba_tile(prev, doc_w as usize, x0, y0, tw, th);
                tiles.push((ty * tiles_x + tx, entry));
            }
        }
        if tiles.is_empty() {
            None
        } else {
            Some(Self { tiles })
        }
    }

    /// Captures changed tiles directly from sparse per-tile pre-stroke backups (`O(touched tiles)`).
    pub(crate) fn capture_from_backups(
        now: &[u8],
        backups: &HashMap<(u32, u32), Vec<u8>>,
        doc_w: u32,
        doc_h: u32,
    ) -> Option<Self> {
        let expected = (doc_w as usize) * (doc_h as usize) * 4;
        if doc_w == 0 || doc_h == 0 || now.len() != expected || backups.is_empty() {
            return None;
        }
        let tiles_x = doc_w.div_ceil(UNDO_TILE);
        let mut keys: Vec<(u32, u32)> = backups.keys().copied().collect();
        keys.sort_unstable_by_key(|&(tx, ty)| ty * tiles_x + tx);
        let mut tiles = Vec::new();
        for (tx, ty) in keys {
            let Some(prev_tile) = backups.get(&(tx, ty)) else {
                continue;
            };
            let x0 = (tx * UNDO_TILE) as usize;
            let y0 = (ty * UNDO_TILE) as usize;
            if x0 >= doc_w as usize || y0 >= doc_h as usize {
                continue;
            }
            let tw = ((doc_w as usize) - x0).min(UNDO_TILE as usize);
            let th = ((doc_h as usize) - y0).min(UNDO_TILE as usize);
            if prev_tile.len() != tw * th * 4 {
                continue;
            }
            let row_bytes = tw * 4;
            let mut differs = false;
            for row in 0..th {
                let start = ((y0 + row) * (doc_w as usize) + x0) * 4;
                let tile_start = row * row_bytes;
                if now[start..start + row_bytes] != prev_tile[tile_start..tile_start + row_bytes] {
                    differs = true;
                    break;
                }
            }
            if !differs {
                continue;
            }
            let entry = classify_rgba_tile(prev_tile, tw, 0, 0, tw, th);
            tiles.push((ty * tiles_x + tx, entry));
        }
        if tiles.is_empty() {
            None
        } else {
            Some(Self { tiles })
        }
    }

    /// Swaps every recorded tile with `layer_pixels` in place (used for both undo and redo).
    pub(crate) fn swap_with_layer(&mut self, layer_pixels: &mut [u8], doc_w: u32, doc_h: u32) {
        let expected = (doc_w as usize) * (doc_h as usize) * 4;
        if doc_w == 0 || doc_h == 0 || layer_pixels.len() != expected {
            return;
        }
        let tiles_x = doc_w.div_ceil(UNDO_TILE);
        let tiles_y = doc_h.div_ceil(UNDO_TILE);
        let w = doc_w as usize;
        for (tile_idx, saved) in &mut self.tiles {
            let tx = *tile_idx % tiles_x;
            let ty = *tile_idx / tiles_x;
            if ty >= tiles_y {
                continue;
            }
            let x0 = (tx * UNDO_TILE) as usize;
            let y0 = (ty * UNDO_TILE) as usize;
            let tw = (w - x0).min(UNDO_TILE as usize);
            let th = ((doc_h as usize) - y0).min(UNDO_TILE as usize);
            let current = classify_rgba_tile(layer_pixels, w, x0, y0, tw, th);
            write_rgba_tile(layer_pixels, w, x0, y0, tw, th, saved);
            *saved = current;
        }
    }

    /// Compresses raw tiles into RLE when this step ages out of the hot window.
    pub(crate) fn compact(&mut self) {
        for (_, tile) in &mut self.tiles {
            tile.compact();
        }
    }

    /// Total heap bytes used by this patch.
    pub(crate) fn heap_bytes(&self) -> usize {
        self.tiles
            .iter()
            .map(|(_, tile)| std::mem::size_of::<(u32, RgbaTileBefore)>() + tile.heap_bytes())
            .sum()
    }
}

/// Sparse set of 64×64 A8 mask tiles modified by a single mask edit.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct SparseA8Patch {
    pub tiles: Vec<(u32, A8TileBefore)>,
}

impl SparseA8Patch {
    /// Captures every 64×64 mask tile intersecting `rect` where `now != prev`.
    pub(crate) fn capture(
        now: &[u8],
        prev: &[u8],
        doc_w: u32,
        doc_h: u32,
        rect: PixelRect,
    ) -> Option<Self> {
        let expected = (doc_w as usize) * (doc_h as usize);
        if doc_w == 0 || doc_h == 0 || now.len() != expected || prev.len() != expected {
            return None;
        }
        let rect = rect.clip(doc_w, doc_h)?;
        let tiles_x = doc_w.div_ceil(UNDO_TILE);
        let tx0 = rect.x / UNDO_TILE;
        let ty0 = rect.y / UNDO_TILE;
        let tx1 = (rect.x + rect.width).div_ceil(UNDO_TILE).min(tiles_x);
        let ty1 = (rect.y + rect.height)
            .div_ceil(UNDO_TILE)
            .min(doc_h.div_ceil(UNDO_TILE));

        let mut tiles = Vec::new();
        for ty in ty0..ty1 {
            let y0 = (ty * UNDO_TILE) as usize;
            let th = ((doc_h as usize) - y0).min(UNDO_TILE as usize);
            for tx in tx0..tx1 {
                let x0 = (tx * UNDO_TILE) as usize;
                let tw = ((doc_w as usize) - x0).min(UNDO_TILE as usize);
                if !a8_tile_differs(now, prev, doc_w as usize, x0, y0, tw, th) {
                    continue;
                }
                let entry = classify_a8_tile(prev, doc_w as usize, x0, y0, tw, th);
                tiles.push((ty * tiles_x + tx, entry));
            }
        }
        if tiles.is_empty() {
            None
        } else {
            Some(Self { tiles })
        }
    }

    /// Captures changed mask tiles directly from sparse per-tile pre-stroke backups.
    pub(crate) fn capture_from_backups(
        now: &[u8],
        backups: &HashMap<(u32, u32), Vec<u8>>,
        doc_w: u32,
        doc_h: u32,
    ) -> Option<Self> {
        let expected = (doc_w as usize) * (doc_h as usize);
        if doc_w == 0 || doc_h == 0 || now.len() != expected || backups.is_empty() {
            return None;
        }
        let tiles_x = doc_w.div_ceil(UNDO_TILE);
        let mut keys: Vec<(u32, u32)> = backups.keys().copied().collect();
        keys.sort_unstable_by_key(|&(tx, ty)| ty * tiles_x + tx);
        let mut tiles = Vec::new();
        for (tx, ty) in keys {
            let Some(prev_tile) = backups.get(&(tx, ty)) else {
                continue;
            };
            let x0 = (tx * UNDO_TILE) as usize;
            let y0 = (ty * UNDO_TILE) as usize;
            if x0 >= doc_w as usize || y0 >= doc_h as usize {
                continue;
            }
            let tw = ((doc_w as usize) - x0).min(UNDO_TILE as usize);
            let th = ((doc_h as usize) - y0).min(UNDO_TILE as usize);
            if prev_tile.len() != tw * th {
                continue;
            }
            let mut differs = false;
            for row in 0..th {
                let start = (y0 + row) * (doc_w as usize) + x0;
                let tile_start = row * tw;
                if now[start..start + tw] != prev_tile[tile_start..tile_start + tw] {
                    differs = true;
                    break;
                }
            }
            if !differs {
                continue;
            }
            let entry = classify_a8_tile(prev_tile, tw, 0, 0, tw, th);
            tiles.push((ty * tiles_x + tx, entry));
        }
        if tiles.is_empty() {
            None
        } else {
            Some(Self { tiles })
        }
    }

    /// Swaps every recorded mask tile with `mask_bytes` in place.
    pub(crate) fn swap_with_mask(&mut self, mask_bytes: &mut [u8], doc_w: u32, doc_h: u32) {
        let expected = (doc_w as usize) * (doc_h as usize);
        if doc_w == 0 || doc_h == 0 || mask_bytes.len() != expected {
            return;
        }
        let tiles_x = doc_w.div_ceil(UNDO_TILE);
        let tiles_y = doc_h.div_ceil(UNDO_TILE);
        let w = doc_w as usize;
        for (tile_idx, saved) in &mut self.tiles {
            let tx = *tile_idx % tiles_x;
            let ty = *tile_idx / tiles_x;
            if ty >= tiles_y {
                continue;
            }
            let x0 = (tx * UNDO_TILE) as usize;
            let y0 = (ty * UNDO_TILE) as usize;
            let tw = (w - x0).min(UNDO_TILE as usize);
            let th = ((doc_h as usize) - y0).min(UNDO_TILE as usize);
            let current = classify_a8_tile(mask_bytes, w, x0, y0, tw, th);
            write_a8_tile(mask_bytes, w, x0, y0, tw, th, saved);
            *saved = current;
        }
    }

    /// Compresses raw mask tiles into RLE.
    pub(crate) fn compact(&mut self) {
        for (_, tile) in &mut self.tiles {
            tile.compact();
        }
    }

    /// Total heap bytes used by this mask patch.
    pub(crate) fn heap_bytes(&self) -> usize {
        self.tiles
            .iter()
            .map(|(_, tile)| std::mem::size_of::<(u32, A8TileBefore)>() + tile.heap_bytes())
            .sum()
    }
}

fn rgba_tile_differs(
    a: &[u8],
    b: &[u8],
    doc_w: usize,
    x0: usize,
    y0: usize,
    tw: usize,
    th: usize,
) -> bool {
    let row_bytes = tw * 4;
    for row in 0..th {
        let start = ((y0 + row) * doc_w + x0) * 4;
        if a[start..start + row_bytes] != b[start..start + row_bytes] {
            return true;
        }
    }
    false
}

fn a8_tile_differs(
    a: &[u8],
    b: &[u8],
    doc_w: usize,
    x0: usize,
    y0: usize,
    tw: usize,
    th: usize,
) -> bool {
    for row in 0..th {
        let start = (y0 + row) * doc_w + x0;
        if a[start..start + tw] != b[start..start + tw] {
            return true;
        }
    }
    false
}

fn classify_rgba_tile(
    pixels: &[u8],
    doc_w: usize,
    x0: usize,
    y0: usize,
    tw: usize,
    th: usize,
) -> RgbaTileBefore {
    let first_off = (y0 * doc_w + x0) * 4;
    let first = [
        pixels[first_off],
        pixels[first_off + 1],
        pixels[first_off + 2],
        pixels[first_off + 3],
    ];
    let mut uniform = true;
    let row_bytes = tw * 4;
    'scan: for row in 0..th {
        let start = ((y0 + row) * doc_w + x0) * 4;
        for px in pixels[start..start + row_bytes].chunks_exact(4) {
            if px != first {
                uniform = false;
                break 'scan;
            }
        }
    }
    if uniform {
        if first == [0, 0, 0, 0] {
            return RgbaTileBefore::Zero;
        }
        return RgbaTileBefore::Solid(first);
    }
    let mut raw = Vec::with_capacity(row_bytes * th);
    for row in 0..th {
        let start = ((y0 + row) * doc_w + x0) * 4;
        raw.extend_from_slice(&pixels[start..start + row_bytes]);
    }
    RgbaTileBefore::Raw(raw)
}

fn write_rgba_tile(
    pixels: &mut [u8],
    doc_w: usize,
    x0: usize,
    y0: usize,
    tw: usize,
    th: usize,
    tile: &RgbaTileBefore,
) {
    let row_bytes = tw * 4;
    match tile {
        RgbaTileBefore::Zero => {
            for row in 0..th {
                let start = ((y0 + row) * doc_w + x0) * 4;
                pixels[start..start + row_bytes].fill(0);
            }
        }
        RgbaTileBefore::Solid(color) => {
            for row in 0..th {
                let start = ((y0 + row) * doc_w + x0) * 4;
                for dst in pixels[start..start + row_bytes].chunks_exact_mut(4) {
                    dst.copy_from_slice(color);
                }
            }
        }
        RgbaTileBefore::Raw(raw) => {
            if raw.len() != row_bytes * th {
                return;
            }
            for row in 0..th {
                let dst = ((y0 + row) * doc_w + x0) * 4;
                let src = row * row_bytes;
                pixels[dst..dst + row_bytes].copy_from_slice(&raw[src..src + row_bytes]);
            }
        }
        RgbaTileBefore::Rle(rle) => {
            if let Ok(decoded) = decode_rle_rgba(rle, tw * th) {
                for row in 0..th {
                    let dst = ((y0 + row) * doc_w + x0) * 4;
                    let src = row * row_bytes;
                    pixels[dst..dst + row_bytes].copy_from_slice(&decoded[src..src + row_bytes]);
                }
            }
        }
    }
}

fn classify_a8_tile(
    mask: &[u8],
    doc_w: usize,
    x0: usize,
    y0: usize,
    tw: usize,
    th: usize,
) -> A8TileBefore {
    let first = mask[y0 * doc_w + x0];
    let mut uniform = true;
    'scan: for row in 0..th {
        let start = (y0 + row) * doc_w + x0;
        if mask[start..start + tw].iter().any(|&b| b != first) {
            uniform = false;
            break 'scan;
        }
    }
    if uniform {
        return A8TileBefore::Solid(first);
    }
    let mut raw = Vec::with_capacity(tw * th);
    for row in 0..th {
        let start = (y0 + row) * doc_w + x0;
        raw.extend_from_slice(&mask[start..start + tw]);
    }
    A8TileBefore::Raw(raw)
}

fn write_a8_tile(
    mask: &mut [u8],
    doc_w: usize,
    x0: usize,
    y0: usize,
    tw: usize,
    th: usize,
    tile: &A8TileBefore,
) {
    match tile {
        A8TileBefore::Solid(val) => {
            for row in 0..th {
                let start = (y0 + row) * doc_w + x0;
                mask[start..start + tw].fill(*val);
            }
        }
        A8TileBefore::Raw(raw) => {
            if raw.len() != tw * th {
                return;
            }
            for row in 0..th {
                let dst = (y0 + row) * doc_w + x0;
                let src = row * tw;
                mask[dst..dst + tw].copy_from_slice(&raw[src..src + tw]);
            }
        }
        A8TileBefore::Rle(rle) => {
            if let Ok(decoded) = decode_rle_a8(rle, tw * th) {
                for row in 0..th {
                    let dst = (y0 + row) * doc_w + x0;
                    let src = row * tw;
                    mask[dst..dst + tw].copy_from_slice(&decoded[src..src + tw]);
                }
            }
        }
    }
}

/// Lossless PackBits-style RLE over 4-byte RGBA pixels.
///
/// Control byte `c`:
/// - `0..=127`: repeat the following 4-byte pixel `c + 1` times (`1..=128`).
/// - `128..=255`: copy the following `(c - 127)` literal 4-byte pixels (`1..=128`).
pub(crate) fn encode_rle_rgba(raw: &[u8]) -> Vec<u8> {
    let pixel_count = raw.len() / 4;
    let mut out = Vec::with_capacity(raw.len() / 2);
    let px_at = |idx: usize| -> [u8; 4] {
        let off = idx * 4;
        [raw[off], raw[off + 1], raw[off + 2], raw[off + 3]]
    };
    let mut i = 0;
    while i < pixel_count {
        let cur = px_at(i);
        let mut run = 1usize;
        while i + run < pixel_count && run < 128 && px_at(i + run) == cur {
            run += 1;
        }
        if run >= 2 {
            out.push((run - 1) as u8);
            out.extend_from_slice(&cur);
            i += run;
            continue;
        }
        let lit_start = i;
        let mut lit = 1usize;
        while lit_start + lit < pixel_count && lit < 128 {
            if lit_start + lit + 1 < pixel_count
                && px_at(lit_start + lit) == px_at(lit_start + lit + 1)
            {
                break;
            }
            lit += 1;
        }
        out.push((127 + lit) as u8);
        out.extend_from_slice(&raw[lit_start * 4..(lit_start + lit) * 4]);
        i += lit;
    }
    out
}

/// Decodes an [`encode_rle_rgba`] buffer expecting `expected_pixels` RGBA pixels.
pub(crate) fn decode_rle_rgba(rle: &[u8], expected_pixels: usize) -> Result<Vec<u8>, &'static str> {
    let expected_bytes = expected_pixels * 4;
    let mut out = Vec::with_capacity(expected_bytes);
    let mut pos = 0usize;
    while pos < rle.len() && out.len() < expected_bytes {
        let ctrl = rle[pos];
        pos += 1;
        if ctrl < 128 {
            let count = (ctrl as usize) + 1;
            if pos + 4 > rle.len() || out.len() + count * 4 > expected_bytes {
                return Err("bad rgba rle");
            }
            let px = &rle[pos..pos + 4];
            pos += 4;
            for _ in 0..count {
                out.extend_from_slice(px);
            }
        } else {
            let count = (ctrl as usize) - 127;
            let bytes = count * 4;
            if pos + bytes > rle.len() || out.len() + bytes > expected_bytes {
                return Err("bad rgba rle");
            }
            out.extend_from_slice(&rle[pos..pos + bytes]);
            pos += bytes;
        }
    }
    if pos != rle.len() || out.len() != expected_bytes {
        return Err("rgba rle length mismatch");
    }
    Ok(out)
}

/// Lossless PackBits-style RLE over 1-byte A8 mask pixels.
pub(crate) fn encode_rle_a8(raw: &[u8]) -> Vec<u8> {
    let len = raw.len();
    let mut out = Vec::with_capacity(len / 2);
    let mut i = 0;
    while i < len {
        let cur = raw[i];
        let mut run = 1usize;
        while i + run < len && run < 128 && raw[i + run] == cur {
            run += 1;
        }
        if run >= 3 {
            out.push((run - 1) as u8);
            out.push(cur);
            i += run;
            continue;
        }
        let lit_start = i;
        let mut lit = 1usize;
        while lit_start + lit < len && lit < 128 {
            if lit_start + lit + 2 < len
                && raw[lit_start + lit] == raw[lit_start + lit + 1]
                && raw[lit_start + lit] == raw[lit_start + lit + 2]
            {
                break;
            }
            lit += 1;
        }
        out.push((127 + lit) as u8);
        out.extend_from_slice(&raw[lit_start..lit_start + lit]);
        i += lit;
    }
    out
}

/// Decodes an [`encode_rle_a8`] buffer expecting `expected_bytes` bytes.
pub(crate) fn decode_rle_a8(rle: &[u8], expected_bytes: usize) -> Result<Vec<u8>, &'static str> {
    let mut out = Vec::with_capacity(expected_bytes);
    let mut pos = 0usize;
    while pos < rle.len() && out.len() < expected_bytes {
        let ctrl = rle[pos];
        pos += 1;
        if ctrl < 128 {
            let count = (ctrl as usize) + 1;
            if pos + 1 > rle.len() || out.len() + count > expected_bytes {
                return Err("bad a8 rle");
            }
            let val = rle[pos];
            pos += 1;
            out.resize(out.len() + count, val);
        } else {
            let count = (ctrl as usize) - 127;
            if pos + count > rle.len() || out.len() + count > expected_bytes {
                return Err("bad a8 rle");
            }
            out.extend_from_slice(&rle[pos..pos + count]);
            pos += count;
        }
    }
    if pos != rle.len() || out.len() != expected_bytes {
        return Err("a8 rle length mismatch");
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rle_rgba_and_a8_round_trip_runs_and_literals() {
        let mut rgba = vec![0u8; 64 * 64 * 4];
        for i in 0..100 {
            rgba[i * 4..i * 4 + 4].copy_from_slice(&[12, 34, 56, 255]);
        }
        for i in 100..260 {
            rgba[i * 4..i * 4 + 4].copy_from_slice(&[(i & 255) as u8, (i * 3) as u8, 9, 200]);
        }
        let encoded = encode_rle_rgba(&rgba);
        assert!(encoded.len() < rgba.len() / 4);
        let decoded = decode_rle_rgba(&encoded, 64 * 64).unwrap();
        assert_eq!(decoded, rgba);

        let mut a8 = vec![255u8; 64 * 64];
        for i in 50..180 {
            a8[i] = (i & 255) as u8;
        }
        let enc_a8 = encode_rle_a8(&a8);
        assert!(enc_a8.len() < a8.len() / 4);
        let dec_a8 = decode_rle_a8(&enc_a8, 64 * 64).unwrap();
        assert_eq!(dec_a8, a8);
    }
}
