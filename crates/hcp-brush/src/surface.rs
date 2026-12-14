//! Tile surface for hokusai dabs that flush into an open document layer.
//!
//! Tiles stay in fix15 premultiplied linear space during a stroke. Dirty tiles
//! convert to straight sRGB8 and overwrite the matching region in the layer.

use std::collections::{HashMap, HashSet};

use hokusai::color::{linear_to_srgb, srgb_to_linear};
use hokusai::fix15;
use hokusai::tile::{empty_tile, TilePixels, TILE_SIZE};
use hokusai::TiledSurface;

/// Axis-aligned document rectangle dirtied by flushed tiles.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct DirtyRect {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

impl DirtyRect {
    /// Grows this rectangle to cover `other`.
    pub fn union(self, other: Self) -> Self {
        if self.width == 0 || self.height == 0 {
            return other;
        }
        if other.width == 0 || other.height == 0 {
            return self;
        }
        let x0 = self.x.min(other.x);
        let y0 = self.y.min(other.y);
        let x1 = (self.x + self.width).max(other.x + other.width);
        let y1 = (self.y + self.height).max(other.y + other.height);
        Self {
            x: x0,
            y: y0,
            width: x1 - x0,
            height: y1 - y0,
        }
    }
}

/// 64×64 fix15 tiles that seed from, and flush back into, layer RGBA.
pub struct LayerTileSurface {
    tiles: HashMap<(i32, i32), Box<TilePixels>>,
    dirty: HashSet<(i32, i32)>,
    in_atomic: bool,
    width: u32,
    height: u32,
    /// Straight sRGB8 snapshot of the open layer at stroke begin (for tile seed).
    base: Vec<u8>,
}

impl Default for LayerTileSurface {
    fn default() -> Self {
        Self::new()
    }
}

impl LayerTileSurface {
    /// Empty surface with no tiles.
    pub fn new() -> Self {
        Self {
            tiles: HashMap::new(),
            dirty: HashSet::new(),
            in_atomic: false,
            width: 0,
            height: 0,
            base: Vec::new(),
        }
    }

    /// Clears tiles and seeds from the open layer's straight RGBA.
    pub fn begin_stroke(&mut self, pixels: &[u8], width: u32, height: u32) {
        self.tiles.clear();
        self.dirty.clear();
        self.in_atomic = false;
        self.width = width;
        self.height = height;
        let needed = (width as usize).saturating_mul(height as usize).saturating_mul(4);
        self.base = if pixels.len() >= needed {
            pixels[..needed].to_vec()
        } else {
            vec![0; needed]
        };
    }

    /// Drops stroke tiles after the document stroke ends or cancels.
    pub fn clear(&mut self) {
        self.tiles.clear();
        self.dirty.clear();
        self.in_atomic = false;
        self.width = 0;
        self.height = 0;
        self.base.clear();
    }

    /// Whether an atomic dab batch is open (flush still pending).
    pub fn in_atomic(&self) -> bool {
        self.in_atomic
    }

    /// Number of tiles waiting to flush into the layer.
    pub fn dirty_tile_count(&self) -> usize {
        self.dirty.len()
    }

    /// Axis-aligned union of currently dirty tiles without converting pixels.
    pub fn dirty_aabb(&self) -> Option<DirtyRect> {
        if self.dirty.is_empty() || self.width == 0 || self.height == 0 {
            return None;
        }
        let ts = TILE_SIZE as i32;
        let mut rect: Option<DirtyRect> = None;
        for &(tx, ty) in &self.dirty {
            let x0 = (tx * ts).max(0) as u32;
            let y0 = (ty * ts).max(0) as u32;
            if x0 >= self.width || y0 >= self.height {
                continue;
            }
            let x1 = ((tx + 1) * ts).max(0) as u32;
            let y1 = ((ty + 1) * ts).max(0) as u32;
            let x1 = x1.min(self.width);
            let y1 = y1.min(self.height);
            if x1 <= x0 || y1 <= y0 {
                continue;
            }
            let piece = DirtyRect {
                x: x0,
                y: y0,
                width: x1 - x0,
                height: y1 - y0,
            };
            rect = Some(match rect {
                Some(existing) => existing.union(piece),
                None => piece,
            });
        }
        rect
    }

    /// Writes dirty tiles into `pixels` as straight sRGB8. Returns the union rect.
    pub fn flush_dirty_into(&mut self, pixels: &mut [u8], width: u32, height: u32) -> Option<DirtyRect> {
        let tiles: Vec<(i32, i32)> = self.dirty.drain().collect();
        if tiles.is_empty() {
            return None;
        }
        let mut rect: Option<DirtyRect> = None;
        let ts = TILE_SIZE as i32;
        for (tx, ty) in tiles {
            let Some(tile) = self.tiles.get(&(tx, ty)) else {
                continue;
            };
            let x0 = (tx * ts).max(0) as u32;
            let y0 = (ty * ts).max(0) as u32;
            if x0 >= width || y0 >= height {
                continue;
            }
            let x1 = ((tx + 1) * ts).max(0) as u32;
            let y1 = ((ty + 1) * ts).max(0) as u32;
            let x1 = x1.min(width);
            let y1 = y1.min(height);
            if x1 <= x0 || y1 <= y0 {
                continue;
            }
            for wy in y0..y1 {
                for wx in x0..x1 {
                    let lx = (wx as i32 - tx * ts) as usize;
                    let ly = (wy as i32 - ty * ts) as usize;
                    let out = fix15_premul_to_srgb8(tile[ly][lx]);
                    let index = ((wy * width + wx) * 4) as usize;
                    if index + 4 <= pixels.len() {
                        pixels[index..index + 4].copy_from_slice(&out);
                    }
                }
            }
            let piece = DirtyRect {
                x: x0,
                y: y0,
                width: x1 - x0,
                height: y1 - y0,
            };
            rect = Some(match rect {
                Some(existing) => existing.union(piece),
                None => piece,
            });
        }
        rect
    }
}

impl TiledSurface for LayerTileSurface {
    fn tile_request_start(&mut self, tx: i32, ty: i32) -> &mut TilePixels {
        // Always record dirty tiles so flush can run without end_atomic draining first.
        self.dirty.insert((tx, ty));
        if !self.tiles.contains_key(&(tx, ty)) {
            let mut tile = empty_tile();
            seed_tile_from_base(&mut tile, tx, ty, &self.base, self.width, self.height);
            self.tiles.insert((tx, ty), tile);
        }
        self.tiles.get_mut(&(tx, ty)).expect("tile inserted")
    }

    fn tile_request_end(&mut self, _tx: i32, _ty: i32) {}

    fn tile_lookup(&self, tx: i32, ty: i32) -> Option<&TilePixels> {
        self.tiles.get(&(tx, ty)).map(|b| &**b)
    }

    fn begin_atomic(&mut self) {
        self.in_atomic = true;
        // Keep dirty tiles across atomics so the session can flush once per
        // present instead of after every pointer sample.
    }

    fn end_atomic(&mut self) -> Vec<(i32, i32)> {
        self.in_atomic = false;
        // Leave `dirty` populated for `flush_dirty_into`; callers that only
        // need the list can clone from the drained set via flush instead.
        self.dirty.iter().copied().collect()
    }
}

/// Fills a new tile from the stroke-base layer so eraser/smudge see existing paint.
fn seed_tile_from_base(tile: &mut TilePixels, tx: i32, ty: i32, base: &[u8], width: u32, height: u32) {
    if width == 0 || height == 0 || base.is_empty() {
        return;
    }
    let ts = TILE_SIZE as i32;
    for ly in 0..TILE_SIZE {
        for lx in 0..TILE_SIZE {
            let wx = tx * ts + lx as i32;
            let wy = ty * ts + ly as i32;
            if wx < 0 || wy < 0 || wx >= width as i32 || wy >= height as i32 {
                continue;
            }
            let index = ((wy as u32 * width + wx as u32) * 4) as usize;
            if index + 4 > base.len() {
                continue;
            }
            tile[ly][lx] = srgb8_to_fix15_premul([
                base[index],
                base[index + 1],
                base[index + 2],
                base[index + 3],
            ]);
        }
    }
}

/// Converts straight sRGB8 into premultiplied linear fix15.
fn srgb8_to_fix15_premul(px: [u8; 4]) -> [u16; 4] {
    let a = px[3] as f32 / 255.0;
    if a <= 0.0 {
        return [0, 0, 0, 0];
    }
    let r = srgb_to_linear(px[0] as f32 / 255.0) * a;
    let g = srgb_to_linear(px[1] as f32 / 255.0) * a;
    let b = srgb_to_linear(px[2] as f32 / 255.0) * a;
    [
        fix15::from_f32(r),
        fix15::from_f32(g),
        fix15::from_f32(b),
        fix15::from_f32(a),
    ]
}

/// Converts premultiplied linear fix15 into straight sRGB8.
fn fix15_premul_to_srgb8(px: [u16; 4]) -> [u8; 4] {
    let a = fix15::to_f32(px[3]);
    if a <= 0.0 {
        return [0, 0, 0, 0];
    }
    let r = fix15::to_f32(px[0]) / a;
    let g = fix15::to_f32(px[1]) / a;
    let b = fix15::to_f32(px[2]) / a;
    [
        (linear_to_srgb(r).clamp(0.0, 1.0) * 255.0).round() as u8,
        (linear_to_srgb(g).clamp(0.0, 1.0) * 255.0).round() as u8,
        (linear_to_srgb(b).clamp(0.0, 1.0) * 255.0).round() as u8,
        (a.clamp(0.0, 1.0) * 255.0).round() as u8,
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip_opaque_red_through_fix15() {
        let encoded = srgb8_to_fix15_premul([200, 40, 10, 255]);
        let back = fix15_premul_to_srgb8(encoded);
        assert!((back[0] as i16 - 200).abs() <= 2);
        assert!((back[1] as i16 - 40).abs() <= 2);
        assert!((back[2] as i16 - 10).abs() <= 2);
        assert_eq!(back[3], 255);
    }

    #[test]
    fn dirty_union_covers_both_rects() {
        let a = DirtyRect {
            x: 0,
            y: 0,
            width: 10,
            height: 10,
        };
        let b = DirtyRect {
            x: 8,
            y: 8,
            width: 10,
            height: 10,
        };
        let u = a.union(b);
        assert_eq!(u, DirtyRect {
            x: 0,
            y: 0,
            width: 18,
            height: 18,
        });
    }
}
