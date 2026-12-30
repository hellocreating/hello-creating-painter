// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Low-latency collaboration primitives on [`Document`]:
//! - Runtime layer ownership guards (`owner_peer_id`, zero persistence impact).
//! - 64×64 sparse dirty-tile extraction ([`TilePatch`]) reusing `undo_tiles` RLE.
//! - Remote tile-patch application that updates pixels without polluting local undo.

use std::sync::Arc;

use hcp_collab_api::{EncodedTile, PeerId, TileEncoding, TilePatch, COLLAB_TILE_SIZE};

use crate::document::Document;
use crate::undo_tiles::{decode_rle_rgba, encode_rle_rgba};

impl Document {
    /// Sets the local peer ID (`0` disables collab ownership checks / offline mode).
    pub fn set_collab_local_peer(&mut self, peer_id: PeerId) {
        self.collab_local_peer = peer_id;
        if peer_id == 0 {
            self.collab_layer_owners.clear();
        }
    }

    /// Returns the active local peer ID (`0` when offline).
    pub fn collab_local_peer(&self) -> PeerId {
        self.collab_local_peer
    }

    /// Assigns or clears (`owner = 0`) the runtime collab owner of `layer_id`.
    pub fn set_layer_owner(&mut self, layer_id: &str, owner_peer_id: PeerId) -> bool {
        if !self.layers.iter().any(|l| l.id == layer_id) {
            return false;
        }
        if owner_peer_id == 0 {
            self.collab_layer_owners.remove(layer_id);
        } else {
            self.collab_layer_owners
                .insert(layer_id.to_string(), owner_peer_id);
        }
        true
    }

    /// Returns the runtime owner peer ID for `layer_id` (`0` = unowned/unlocked).
    pub fn layer_owner(&self, layer_id: &str) -> PeerId {
        self.collab_layer_owners.get(layer_id).copied().unwrap_or(0)
    }

    /// Returns true if the local peer is permitted to edit `layer_id`.
    /// Always true when offline (`collab_local_peer == 0`) or when the layer is unowned.
    pub fn can_local_peer_edit_layer(&self, layer_id: &str) -> bool {
        if self.collab_local_peer == 0 {
            return true;
        }
        let owner = self.layer_owner(layer_id);
        owner == 0 || owner == self.collab_local_peer
    }

    /// Returns true if the local peer is permitted to edit the currently active layer.
    pub fn can_local_peer_edit_active(&self) -> bool {
        let Some(layer) = self.layers.get(self.active) else {
            return false;
        };
        self.can_local_peer_edit_layer(&layer.id)
    }

    /// Extracts all 64×64 RGBA tiles of `layer_id` intersecting `dirty_rect` (`x, y, w, h`)
    /// into a compact [`TilePatch`] ready for network broadcast.
    pub fn extract_layer_tile_patch(
        &self,
        layer_id: &str,
        dirty_rect: (u32, u32, u32, u32),
        op_seq: u64,
    ) -> Option<TilePatch> {
        let layer = self.layers.iter().find(|l| l.id == layer_id)?;
        let (rx, ry, rw, rh) = dirty_rect;
        if rw == 0 || rh == 0 || rx >= self.width || ry >= self.height {
            return None;
        }
        let x1 = rx.saturating_add(rw).min(self.width);
        let y1 = ry.saturating_add(rh).min(self.height);
        let tx0 = rx / COLLAB_TILE_SIZE;
        let ty0 = ry / COLLAB_TILE_SIZE;
        let tx1 = (x1 - 1) / COLLAB_TILE_SIZE;
        let ty1 = (y1 - 1) / COLLAB_TILE_SIZE;

        let mut tiles = Vec::with_capacity(((tx1 - tx0 + 1) * (ty1 - ty0 + 1)) as usize);
        for ty in ty0..=ty1 {
            let py0 = ty * COLLAB_TILE_SIZE;
            let th = COLLAB_TILE_SIZE.min(self.height - py0);
            for tx in tx0..=tx1 {
                let px0 = tx * COLLAB_TILE_SIZE;
                let tw = COLLAB_TILE_SIZE.min(self.width - px0);
                let encoding = encode_rgba_tile(&layer.pixels, self.width, px0, py0, tw, th);
                tiles.push(EncodedTile {
                    tx: tx as u16,
                    ty: ty as u16,
                    encoding,
                });
            }
        }

        Some(TilePatch {
            layer_id: layer_id.to_string(),
            owner_peer_id: self.collab_local_peer,
            op_seq,
            tiles,
        })
    }

    /// Applies an authoritative remote [`TilePatch`] directly to the target layer's pixels
    /// without pushing onto local `undo`/`redo`. Returns the union dirty rectangle `(x, y, w, h)`.
    pub fn apply_remote_tile_patch(
        &mut self,
        patch: &TilePatch,
    ) -> Result<(u32, u32, u32, u32), &'static str> {
        let idx = self
            .layers
            .iter()
            .position(|l| l.id == patch.layer_id)
            .ok_or("target layer not found")?;
        if patch.tiles.is_empty() {
            return Ok((0, 0, 0, 0));
        }

        let doc_w = self.width;
        let doc_h = self.height;
        let pixels = Arc::make_mut(&mut self.layers[idx].pixels);

        let mut min_x = doc_w;
        let mut min_y = doc_h;
        let mut max_x = 0u32;
        let mut max_y = 0u32;

        for tile in &patch.tiles {
            let px0 = u32::from(tile.tx) * COLLAB_TILE_SIZE;
            let py0 = u32::from(tile.ty) * COLLAB_TILE_SIZE;
            if px0 >= doc_w || py0 >= doc_h {
                continue;
            }
            let tw = COLLAB_TILE_SIZE.min(doc_w - px0);
            let th = COLLAB_TILE_SIZE.min(doc_h - py0);
            decode_rgba_tile(&tile.encoding, pixels, doc_w, px0, py0, tw, th)?;

            min_x = min_x.min(px0);
            min_y = min_y.min(py0);
            max_x = max_x.max(px0 + tw);
            max_y = max_y.max(py0 + th);
        }

        if max_x <= min_x || max_y <= min_y {
            return Ok((0, 0, 0, 0));
        }
        Ok((min_x, min_y, max_x - min_x, max_y - min_y))
    }
}

/// Encodes one clipped tile region from `pixels` into `Zero` / `Solid` / `Rle` / `Raw`.
fn encode_rgba_tile(
    pixels: &[u8],
    doc_w: u32,
    px0: u32,
    py0: u32,
    tw: u32,
    th: u32,
) -> TileEncoding {
    let mut raw = Vec::with_capacity((tw * th * 4) as usize);
    let stride = (doc_w * 4) as usize;
    let row_bytes = (tw * 4) as usize;
    for row in 0..th {
        let start = ((py0 + row) as usize) * stride + (px0 as usize) * 4;
        raw.extend_from_slice(&pixels[start..start + row_bytes]);
    }
    if raw.is_empty() {
        return TileEncoding::Zero;
    }
    let first = [raw[0], raw[1], raw[2], raw[3]];
    let all_same = raw.chunks_exact(4).all(|p| p == first);
    if all_same {
        if first == [0, 0, 0, 0] {
            return TileEncoding::Zero;
        }
        return TileEncoding::Solid(first);
    }
    let rle = encode_rle_rgba(&raw);
    if rle.len() < raw.len() {
        TileEncoding::Rle(rle)
    } else {
        TileEncoding::Raw(raw)
    }
}

/// Decodes one [`TileEncoding`] back into `pixels` at `(px0, py0)` of size `(tw, th)`.
fn decode_rgba_tile(
    encoding: &TileEncoding,
    pixels: &mut [u8],
    doc_w: u32,
    px0: u32,
    py0: u32,
    tw: u32,
    th: u32,
) -> Result<(), &'static str> {
    let stride = (doc_w * 4) as usize;
    let row_bytes = (tw * 4) as usize;
    let expected_pixels = (tw * th) as usize;

    match encoding {
        TileEncoding::Zero => {
            for row in 0..th {
                let start = ((py0 + row) as usize) * stride + (px0 as usize) * 4;
                pixels[start..start + row_bytes].fill(0);
            }
            Ok(())
        }
        TileEncoding::Solid(rgba) => {
            for row in 0..th {
                let start = ((py0 + row) as usize) * stride + (px0 as usize) * 4;
                for px in pixels[start..start + row_bytes].chunks_exact_mut(4) {
                    px.copy_from_slice(rgba);
                }
            }
            Ok(())
        }
        TileEncoding::Raw(buf) => {
            if buf.len() != expected_pixels * 4 {
                return Err("raw tile byte length mismatch");
            }
            for row in 0..th {
                let dst = ((py0 + row) as usize) * stride + (px0 as usize) * 4;
                let src = (row as usize) * row_bytes;
                pixels[dst..dst + row_bytes].copy_from_slice(&buf[src..src + row_bytes]);
            }
            Ok(())
        }
        TileEncoding::Rle(rle) => {
            let decoded = decode_rle_rgba(rle, expected_pixels)?;
            for row in 0..th {
                let dst = ((py0 + row) as usize) * stride + (px0 as usize) * 4;
                let src = (row as usize) * row_bytes;
                pixels[dst..dst + row_bytes].copy_from_slice(&decoded[src..src + row_bytes]);
            }
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ownership_guards_isolate_layers_and_allow_offline() {
        let mut doc = Document::new_painting(128, 128, [255, 255, 255]).unwrap();
        let layer_id = doc.layers()[1].id.clone();

        // Offline mode allows editing any layer.
        assert!(doc.can_local_peer_edit_layer(&layer_id));

        // Join as peer 2; layer owned by peer 1 cannot be edited.
        doc.set_collab_local_peer(2);
        assert!(doc.set_layer_owner(&layer_id, 1));
        assert_eq!(doc.layer_owner(&layer_id), 1);
        assert!(!doc.can_local_peer_edit_layer(&layer_id));

        // Transfer ownership to peer 2 -> editable.
        assert!(doc.set_layer_owner(&layer_id, 2));
        assert!(doc.can_local_peer_edit_layer(&layer_id));

        // Leave collab -> resets ownership map.
        doc.set_collab_local_peer(0);
        assert_eq!(doc.layer_owner(&layer_id), 0);
    }

    #[test]
    fn tile_patch_roundtrip_is_bit_exact_and_skips_local_undo() {
        let mut src = Document::new_painting(150, 100, [255, 255, 255]).unwrap();
        let mut dst = Document::new_painting(150, 100, [255, 255, 255]).unwrap();
        let layer_id = src.layers()[1].id.clone();

        // Paint deterministic pattern crossing two 64×64 tile boundaries.
        {
            let px = Arc::make_mut(&mut src.layers[1].pixels);
            for y in 60..72 {
                for x in 58..76 {
                    let i = (y * 150 + x) * 4;
                    px[i] = (x % 255) as u8;
                    px[i + 1] = (y % 255) as u8;
                    px[i + 2] = 200;
                    px[i + 3] = 255;
                }
            }
        }

        src.set_collab_local_peer(1);
        let patch = src
            .extract_layer_tile_patch(&layer_id, (58, 60, 18, 12), 7)
            .expect("extract patch");
        let wire = patch.encode();
        let decoded = TilePatch::decode(&wire).expect("decode patch");

        let undo_before = dst.undo_depth();
        let dirty = dst.apply_remote_tile_patch(&decoded).expect("apply patch");
        assert_eq!(dirty, (0, 0, 128, 100));
        assert_eq!(dst.undo_depth(), undo_before);
        assert_eq!(dst.layers[1].pixels, src.layers[1].pixels);
    }
}
