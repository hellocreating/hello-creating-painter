// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Collaboration kernel API & compact binary tile-patch codec.
//!
//! This crate contains zero networking code so it compiles identically across
//! WebAssembly and all native targets. Offline sessions default to [`NoopCollab`].

#![forbid(unsafe_code)]

/// Peer identifier within an active collab room (`0` means offline / unowned).
pub type PeerId = u32;

/// Edge length (in pixels) of one sparse collaboration tile, matching `hcp-document`.
pub const COLLAB_TILE_SIZE: u32 = 64;

/// Binary magic + version header for serialized [`TilePatch`] payloads (`"HCT\x01"`).
const TILE_PATCH_MAGIC: [u8; 4] = [b'H', b'C', b'T', 0x01];

/// Compact representation of a single 64×64 (or edge-clipped) RGBA8 tile.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum TileEncoding {
    /// Every pixel in the tile is `[0, 0, 0, 0]`.
    Zero,
    /// Every pixel in the tile equals this `[r, g, b, a]` value.
    Solid([u8; 4]),
    /// Uncompressed row-major RGBA bytes (`tw * th * 4`).
    Raw(Vec<u8>),
    /// Lossless RGBA pixel-run RLE bytes (same format as `hcp-document::undo_tiles`).
    Rle(Vec<u8>),
}

/// One encoded tile positioned at tile coordinates `(tx, ty)`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct EncodedTile {
    pub tx: u16,
    pub ty: u16,
    pub encoding: TileEncoding,
}

/// Authoritative dirty-tile commit for one layer produced by a stroke, fill, filter, or author undo.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TilePatch {
    pub layer_id: String,
    pub owner_peer_id: PeerId,
    pub op_seq: u64,
    pub tiles: Vec<EncodedTile>,
}

impl TilePatch {
    /// Encodes this tile patch into a compact big-endian binary buffer.
    pub fn encode(&self) -> Vec<u8> {
        let layer_bytes = self.layer_id.as_bytes();
        let mut out = Vec::with_capacity(24 + layer_bytes.len() + self.tiles.len() * 16);
        out.extend_from_slice(&TILE_PATCH_MAGIC);
        out.extend_from_slice(&self.op_seq.to_be_bytes());
        out.extend_from_slice(&self.owner_peer_id.to_be_bytes());
        out.extend_from_slice(&(layer_bytes.len() as u16).to_be_bytes());
        out.extend_from_slice(layer_bytes);
        out.extend_from_slice(&(self.tiles.len() as u32).to_be_bytes());

        for tile in &self.tiles {
            out.extend_from_slice(&tile.tx.to_be_bytes());
            out.extend_from_slice(&tile.ty.to_be_bytes());
            match &tile.encoding {
                TileEncoding::Zero => out.push(0),
                TileEncoding::Solid(rgba) => {
                    out.push(1);
                    out.extend_from_slice(rgba);
                }
                TileEncoding::Raw(buf) => {
                    out.push(2);
                    out.extend_from_slice(&(buf.len() as u32).to_be_bytes());
                    out.extend_from_slice(buf);
                }
                TileEncoding::Rle(buf) => {
                    out.push(3);
                    out.extend_from_slice(&(buf.len() as u32).to_be_bytes());
                    out.extend_from_slice(buf);
                }
            }
        }
        out
    }

    /// Decodes a binary buffer created by [`TilePatch::encode`].
    pub fn decode(data: &[u8]) -> Result<Self, &'static str> {
        let mut pos = 0usize;
        if data.len() < 4 || data[0..4] != TILE_PATCH_MAGIC {
            return Err("invalid tile patch magic or version");
        }
        pos += 4;

        let op_seq = read_u64(data, &mut pos)?;
        let owner_peer_id = read_u32(data, &mut pos)?;
        let layer_len = read_u16(data, &mut pos)? as usize;
        let layer_slice = read_slice(data, &mut pos, layer_len)?;
        let layer_id = core::str::from_utf8(layer_slice)
            .map_err(|_| "invalid utf8 layer_id")?
            .to_string();
        let tile_count = read_u32(data, &mut pos)? as usize;

        let mut tiles = Vec::with_capacity(tile_count.min(4096));
        for _ in 0..tile_count {
            let tx = read_u16(data, &mut pos)?;
            let ty = read_u16(data, &mut pos)?;
            let tag = read_u8(data, &mut pos)?;
            let encoding = match tag {
                0 => TileEncoding::Zero,
                1 => {
                    let s = read_slice(data, &mut pos, 4)?;
                    TileEncoding::Solid([s[0], s[1], s[2], s[3]])
                }
                2 => {
                    let len = read_u32(data, &mut pos)? as usize;
                    TileEncoding::Raw(read_slice(data, &mut pos, len)?.to_vec())
                }
                3 => {
                    let len = read_u32(data, &mut pos)? as usize;
                    TileEncoding::Rle(read_slice(data, &mut pos, len)?.to_vec())
                }
                _ => return Err("unknown tile encoding tag"),
            };
            tiles.push(EncodedTile { tx, ty, encoding });
        }

        if pos != data.len() {
            return Err("trailing bytes in tile patch");
        }
        Ok(Self {
            layer_id,
            owner_peer_id,
            op_seq,
            tiles,
        })
    }
}

/// Reads a single byte from `data` at `pos`.
fn read_u8(data: &[u8], pos: &mut usize) -> Result<u8, &'static str> {
    let s = read_slice(data, pos, 1)?;
    Ok(s[0])
}

/// Reads a big-endian `u16` from `data` at `pos`.
fn read_u16(data: &[u8], pos: &mut usize) -> Result<u16, &'static str> {
    let s = read_slice(data, pos, 2)?;
    Ok(u16::from_be_bytes([s[0], s[1]]))
}

/// Reads a big-endian `u32` from `data` at `pos`.
fn read_u32(data: &[u8], pos: &mut usize) -> Result<u32, &'static str> {
    let s = read_slice(data, pos, 4)?;
    Ok(u32::from_be_bytes([s[0], s[1], s[2], s[3]]))
}

/// Reads a big-endian `u64` from `data` at `pos`.
fn read_u64(data: &[u8], pos: &mut usize) -> Result<u64, &'static str> {
    let s = read_slice(data, pos, 8)?;
    Ok(u64::from_be_bytes([
        s[0], s[1], s[2], s[3], s[4], s[5], s[6], s[7],
    ]))
}

/// Advances `pos` by `len` bytes and returns the slice, rejecting truncated inputs.
fn read_slice<'a>(data: &'a [u8], pos: &mut usize, len: usize) -> Result<&'a [u8], &'static str> {
    let end = pos.checked_add(len).ok_or("length overflow")?;
    if end > data.len() {
        return Err("truncated tile patch");
    }
    let slice = &data[*pos..end];
    *pos = end;
    Ok(slice)
}

/// Document mutation event placeholder for collab subscribers.
#[derive(Clone, Debug)]
pub struct DocumentChange {
    /// Opaque change payload (binary-encoded or JSON depending on subscriber).
    pub payload: String,
}

/// Host hooks that a collab backend may call into.
pub trait CollabHost {
    /// Applies a remote document change locally.
    fn apply_remote_change(&mut self, change: DocumentChange);
}

/// Outbound collaboration surface (send local changes, presence, etc.).
pub trait CollabBackend {
    /// Publishes a local document change (no-op for [`NoopCollab`]).
    fn publish_change(&mut self, change: DocumentChange);
}

/// Default backend: swallows all events; keeps the product offline-first.
#[derive(Default, Debug)]
pub struct NoopCollab;

impl CollabBackend for NoopCollab {
    /// Discards the change so hosts can call publish without a network stack.
    fn publish_change(&mut self, _change: DocumentChange) {}
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tile_patch_binary_roundtrip() {
        let patch = TilePatch {
            layer_id: "layer-2".to_string(),
            owner_peer_id: 3,
            op_seq: 99,
            tiles: vec![
                EncodedTile {
                    tx: 0,
                    ty: 0,
                    encoding: TileEncoding::Zero,
                },
                EncodedTile {
                    tx: 1,
                    ty: 0,
                    encoding: TileEncoding::Solid([255, 0, 128, 255]),
                },
                EncodedTile {
                    tx: 2,
                    ty: 3,
                    encoding: TileEncoding::Raw(vec![1, 2, 3, 4, 5, 6, 7, 8]),
                },
                EncodedTile {
                    tx: 4,
                    ty: 5,
                    encoding: TileEncoding::Rle(vec![0x01, 10, 20, 30, 40]),
                },
            ],
        };

        let bytes = patch.encode();
        let decoded = TilePatch::decode(&bytes).expect("roundtrip decode");
        assert_eq!(decoded, patch);
    }

    #[test]
    fn rejects_bad_magic_and_truncation() {
        assert!(TilePatch::decode(b"BAD!").is_err());
        assert!(TilePatch::decode(&TILE_PATCH_MAGIC).is_err());
    }
}
