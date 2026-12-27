// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Tile surface for hokusai dabs that flush into an open document layer.
//!
//! Tiles stay in fix15 premultiplied linear space during a stroke. Dirty tiles
//! convert to straight sRGB8 and overwrite the matching region in the layer.
//!
//! Two invariants keep painting cheap:
//!
//! 1. The dirty set only grows by `insert`; the bounding box is maintained
//!    incrementally, so a stroke never rescans every touched tile.
//! 2. `flush` drains the set once and reports a short list of rectangles. The
//!    caller presents those, never a whole frame.
//!
//! The same surface also paints layer masks: `begin_mask_stroke` seeds tiles
//! with the mask as grey RGBA, and `flush_mask_into` reads premultiplied luma
//! back as coverage. That keeps soft brush edges in masks instead of the hard
//! disk stamp the old path used.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, OnceLock};

use hokusai::color::{linear_to_srgb, srgb_to_linear, RgbaF32};
use hokusai::fix15;
use hokusai::surface::Dab;
use hokusai::tile::{empty_tile, TilePixels, TILE_SIZE};
use hokusai::TiledSurface;

use crate::grain::GrainBinding;

/// Axis-aligned document rectangle dirtied by flushed tiles.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct DirtyRect {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

impl DirtyRect {
    /// True when the rectangle covers at least one pixel.
    pub fn is_empty(self) -> bool {
        self.width == 0 || self.height == 0
    }

    /// Document area in pixels.
    pub fn area(self) -> u64 {
        u64::from(self.width) * u64::from(self.height)
    }

    /// Grows this rectangle to cover `other`.
    pub fn union(self, other: Self) -> Self {
        if self.is_empty() {
            return other;
        }
        if other.is_empty() {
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

    /// Clamps the rectangle to a document of `width` × `height`.
    pub fn clamp_to(self, width: u32, height: u32) -> Option<Self> {
        let x0 = self.x.min(width);
        let y0 = self.y.min(height);
        let x1 = (self.x + self.width).min(width);
        let y1 = (self.y + self.height).min(height);
        if x1 <= x0 || y1 <= y0 {
            return None;
        }
        Some(Self {
            x: x0,
            y: y0,
            width: x1 - x0,
            height: y1 - y0,
        })
    }
}

/// What the open stroke is painting into.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SurfaceTarget {
    /// Layer RGBA (brush, smudge): tiles are seeded from the layer and flush
    /// overwrites the touched pixels.
    Color,
    /// Layer mask: tiles accumulate dab coverage and flush moves mask values
    /// toward hidden (paint) or revealed (eraser).
    Mask,
    /// Layer alpha: tiles accumulate dab coverage and flush removes that much
    /// paint. hokusai's `alpha_eraser` blends toward a transparent brush color,
    /// which is a no-op for an opaque eraser, so coverage is read instead.
    Erase,
}

/// 64×64 fix15 tiles that seed from, and flush back into, a layer buffer.
///
/// `base` is the stroke-start snapshot the tiles are lazily seeded from, so an
/// untouched tile costs nothing even on a large canvas.
pub struct LayerTileSurface {
    tiles: HashMap<(i32, i32), Box<TilePixels>>,
    /// Recycled tile buffers to avoid heap churn across rapid strokes.
    tile_pool: Vec<Box<TilePixels>>,
    /// Distinct dirty tiles in first-touch order; `dirty_set` guards duplicates.
    dirty: Vec<(i32, i32)>,
    dirty_set: HashSet<(i32, i32)>,
    /// Incremental union of the dirty tiles, in document pixels.
    bounds: Option<DirtyRect>,
    in_atomic: bool,
    target: SurfaceTarget,
    width: u32,
    height: u32,
    /// Straight sRGB8 (color) or A8-as-grey (mask) snapshot at stroke begin.
    /// Shared with the document's stroke base: pen-down makes one copy, not two.
    base: Arc<Vec<u8>>,
    /// Bytes per pixel in `base`: 4 for RGBA, 1 for a mask.
    base_bpp: usize,
    /// Mask strokes: true when the dab reveals paint instead of hiding it.
    reveal: bool,
    /// Optional seamless paper/canvas grain applied to dab masks.
    grain: Option<GrainBinding>,
    /// Wet-edge watercolor/ink rim deposition strength (`0.0` = off, `1.0` = strong dark rim).
    wet_edge: f32,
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
            tile_pool: Vec::new(),
            dirty: Vec::new(),
            dirty_set: HashSet::new(),
            bounds: None,
            in_atomic: false,
            target: SurfaceTarget::Color,
            width: 0,
            height: 0,
            base: Arc::new(Vec::new()),
            base_bpp: 4,
            reveal: false,
            grain: None,
            wet_edge: 0.0,
        }
    }

    /// Attaches or clears the active brush grain texture for subsequent dabs.
    pub fn set_grain(&mut self, grain: Option<GrainBinding>) {
        self.grain = grain;
    }

    /// Updates the active grain's dry-ink valley cutoff in-place during a stroke.
    pub fn set_grain_dry_cutoff(&mut self, dry_cutoff: f32) {
        if let Some(grain) = self.grain.as_mut() {
            grain.dry_cutoff = dry_cutoff.clamp(0.0, 0.82);
        }
    }

    /// Sets the wet-edge watercolor/ink rim strength (`0.0` = off, up to `1.0`).
    pub fn set_wet_edge(&mut self, wet_edge: f32) {
        self.wet_edge = if wet_edge.is_finite() {
            wet_edge.clamp(0.0, 1.0)
        } else {
            0.0
        };
    }

    /// Reads fix15 alpha at `(wx, wy)` across tile boundaries for wet-edge rim detection.
    #[inline]
    fn tile_alpha_at(&self, wx: i32, wy: i32) -> u16 {
        if wx < 0 || wy < 0 || wx >= self.width as i32 || wy >= self.height as i32 {
            return 0;
        }
        let ts = TILE_SIZE as i32;
        let tx = wx.div_euclid(ts);
        let ty = wy.div_euclid(ts);
        if let Some(tile) = self.tiles.get(&(tx, ty)) {
            let lx = wx.rem_euclid(ts) as usize;
            let ly = wy.rem_euclid(ts) as usize;
            return tile[ly][lx][3];
        }
        0
    }

    /// Reads one pixel in premultiplied linear fix15 without allocating or dirtying tiles.
    fn sample_fix15(&self, wx: i32, wy: i32) -> [u16; 4] {
        if wx < 0 || wy < 0 || wx >= self.width as i32 || wy >= self.height as i32 {
            return [0, 0, 0, 0];
        }
        let ts = TILE_SIZE as i32;
        let tx = wx.div_euclid(ts);
        let ty = wy.div_euclid(ts);
        if let Some(tile) = self.tiles.get(&(tx, ty)) {
            let lx = wx.rem_euclid(ts) as usize;
            let ly = wy.rem_euclid(ts) as usize;
            return tile[ly][lx];
        }
        if self.target != SurfaceTarget::Color || self.base.is_empty() {
            return [0, 0, 0, 0];
        }
        let idx = ((wy as u32 * self.width + wx as u32) as usize) * self.base_bpp;
        if idx + 4 > self.base.len() {
            return [0, 0, 0, 0];
        }
        srgb8_to_fix15_premul([
            self.base[idx],
            self.base[idx + 1],
            self.base[idx + 2],
            self.base[idx + 3],
        ])
    }

    /// Prepares a color stroke seeded from the layer's stroke-base pixels.
    pub fn begin_color_stroke(&mut self, pixels: Arc<Vec<u8>>, width: u32, height: u32) {
        self.begin(pixels, width, height, SurfaceTarget::Color);
    }

    /// Prepares a mask stroke. Dabs accumulate coverage on a clean surface and
    /// the flush blends the starting mask toward hidden (`reveal = false`) or
    /// revealed (`reveal = true`) by that coverage, so mask edges are as soft
    /// as the brush instead of a hard disk.
    pub fn begin_mask_stroke(&mut self, mask: Arc<Vec<u8>>, reveal: bool, width: u32, height: u32) {
        self.begin(mask, width, height, SurfaceTarget::Mask);
        self.reveal = reveal;
    }

    /// Prepares an eraser stroke. Dabs land on a transparent surface so the
    /// tile alpha is exactly the brush coverage; the flush applies it as
    /// "remove this much paint" instead of painting toward a color.
    pub fn begin_erase_stroke(&mut self, width: u32, height: u32) {
        self.begin(Arc::new(Vec::new()), width, height, SurfaceTarget::Erase);
    }

    fn begin(&mut self, source: Arc<Vec<u8>>, width: u32, height: u32, target: SurfaceTarget) {
        self.recycle_tiles();
        self.dirty.clear();
        self.dirty_set.clear();
        self.bounds = None;
        self.in_atomic = false;
        self.target = target;
        self.width = width;
        self.height = height;
        self.base_bpp = match target {
            SurfaceTarget::Color => 4,
            SurfaceTarget::Mask => 1,
            // No seed: the eraser must not start from the layer's paint.
            SurfaceTarget::Erase => 4,
        };
        if target != SurfaceTarget::Mask {
            self.reveal = false;
        }
        // Erase tiles accumulate coverage on empty tiles and never seed from `base`.
        if target == SurfaceTarget::Erase {
            self.base = Arc::new(Vec::new());
            return;
        }
        let needed = (width as usize).saturating_mul(height as usize).saturating_mul(self.base_bpp);
        self.base = if source.len() >= needed {
            source
        } else {
            Arc::new(vec![0; needed])
        };
    }

    /// Drops stroke tiles after the document stroke ends or cancels, recycling
    /// up to 64 tile buffers into `tile_pool` for rapid consecutive strokes.
    pub fn clear(&mut self) {
        self.recycle_tiles();
        self.dirty.clear();
        self.dirty_set.clear();
        self.bounds = None;
        self.in_atomic = false;
        self.width = 0;
        self.height = 0;
        self.base = Arc::new(Vec::new());
    }

    /// Moves live tiles into the reuse pool (capped at 64 tiles = ~1.5 MB).
    fn recycle_tiles(&mut self) {
        const MAX_POOL_TILES: usize = 64;
        for (_, tile) in self.tiles.drain() {
            if self.tile_pool.len() < MAX_POOL_TILES {
                self.tile_pool.push(tile);
            }
        }
    }

    /// Temporarily releases the shared `base` Arc so the document can mutate its
    /// active layer buffer in-place (`Arc::strong_count == 1`) without cloning.
    pub fn detach_base(&mut self) {
        self.base = Arc::new(Vec::new());
    }

    /// Re-attaches the layer buffer handle after an in-place flush (O(1)).
    pub fn reattach_base(&mut self, source: Arc<Vec<u8>>) {
        self.base = source;
    }

    /// Returns document-space rectangles covering every currently dirty tile
    /// without draining the dirty set (used to lazily back up tiles before flush).
    pub fn peek_dirty_rects(&self) -> Vec<DirtyRect> {
        let ts = TILE_SIZE as i32;
        let mut out = Vec::with_capacity(self.dirty.len());
        for &(tx, ty) in &self.dirty {
            let x0 = (tx * ts).max(0) as u32;
            let y0 = (ty * ts).max(0) as u32;
            let x1 = (((tx + 1) * ts).max(0) as u32).min(self.width);
            let y1 = (((ty + 1) * ts).max(0) as u32).min(self.height);
            if x1 > x0 && y1 > y0 {
                out.push(DirtyRect {
                    x: x0,
                    y: y0,
                    width: x1 - x0,
                    height: y1 - y0,
                });
            }
        }
        out
    }

    /// What this surface currently paints into.
    pub fn target(&self) -> SurfaceTarget {
        self.target
    }

    /// Whether an atomic dab batch is open (flush still pending).
    pub fn in_atomic(&self) -> bool {
        self.in_atomic
    }

    /// Number of tiles waiting to flush.
    pub fn dirty_tile_count(&self) -> usize {
        self.dirty.len()
    }

    /// Incremental union of the dirty tiles, without converting any pixels.
    pub fn dirty_bounds(&self) -> Option<DirtyRect> {
        self.bounds
    }

    /// Writes dirty color tiles into `pixels` (straight sRGB8).
    ///
    /// Returns the rectangles that changed, merged per tile row so a stroke
    /// reports a handful of bands instead of one rect per tile.
    pub fn flush_color_into(&mut self, pixels: &mut [u8], width: u32) -> Vec<DirtyRect> {
        let (tiles, rects) = self.drain_dirty_tiles();
        let ts = TILE_SIZE as i32;
        for (tx, ty) in tiles {
            let Some(tile) = self.tiles.get(&(tx, ty)) else {
                continue;
            };
            let x0 = (tx * ts).max(0) as u32;
            let y0 = (ty * ts).max(0) as u32;
            let x1 = (((tx + 1) * ts).max(0) as u32).min(self.width);
            let y1 = (((ty + 1) * ts).max(0) as u32).min(self.height);
            if x1 <= x0 || y1 <= y0 {
                continue;
            }
            let base_lx = (x0 as i32 - tx * ts) as usize;
            let base_ly = (y0 as i32 - ty * ts) as usize;
            for wy in y0..y1 {
                let ly = base_ly + (wy - y0) as usize;
                let row = &tile[ly];
                let row_start = ((wy * width + x0) as usize) * 4;
                let row_len = (x1 - x0) as usize * 4;
                if row_start + row_len > pixels.len() {
                    break;
                }
                let dst_row = &mut pixels[row_start..row_start + row_len];
                if self.wet_edge <= 0.01 {
                    for (i, &px) in row[base_lx..base_lx + (x1 - x0) as usize].iter().enumerate() {
                        let out = fix15_premul_to_srgb8(px);
                        let off = i * 4;
                        dst_row[off..off + 4].copy_from_slice(&out);
                    }
                } else {
                    let wet = self.wet_edge;
                    for (i, &px) in row[base_lx..base_lx + (x1 - x0) as usize].iter().enumerate() {
                        let mut out = fix15_premul_to_srgb8(px);
                        if out[3] > 0 {
                            let wx = x0 as i32 + i as i32;
                            let wy_i = wy as i32;
                            let a_c = px[3];
                            // Sample 2px-strided 4-neighborhood across tile boundaries for
                            // a visible, seam-free wet-ink meniscus rim.
                            let min_n = self
                                .tile_alpha_at(wx - 2, wy_i)
                                .min(self.tile_alpha_at(wx + 2, wy_i))
                                .min(self.tile_alpha_at(wx, wy_i - 2))
                                .min(self.tile_alpha_at(wx, wy_i + 2));
                            if a_c > min_n {
                                let grad = (a_c - min_n) as f32 * (1.0 / 32768.0);
                                let rim = (grad * 2.6).clamp(0.0, 1.0) * wet;
                                let darken = 1.0 - rim * 0.44;
                                out[0] = (out[0] as f32 * darken).round() as u8;
                                out[1] = (out[1] as f32 * darken).round() as u8;
                                out[2] = (out[2] as f32 * darken).round() as u8;
                                let a_f = out[3] as f32;
                                out[3] = (a_f + (255.0 - a_f) * rim * 0.34).min(255.0).round() as u8;
                            }
                        }
                        let off = i * 4;
                        dst_row[off..off + 4].copy_from_slice(&out);
                    }
                }
            }
        }
        rects
    }

    /// Blends dirty mask tiles into `mask` (A8 coverage).
    ///
    /// The stroke started from `base` (the mask at pen-down) and dab coverage
    /// pulls each pixel toward the stroke's target: 0 hides paint when painting,
    /// 255 reveals it when erasing. Tiles were seeded from that same base, but
    /// blending from `base` keeps repeated flush passes idempotent.
    pub fn flush_mask_into(&mut self, mask: &mut [u8], width: u32) -> Vec<DirtyRect> {
        let (tiles, rects) = self.drain_dirty_tiles();
        let target: f32 = if self.reveal { 255.0 } else { 0.0 };
        let ts = TILE_SIZE as i32;
        for (tx, ty) in tiles {
            let Some(tile) = self.tiles.get(&(tx, ty)) else {
                continue;
            };
            let x0 = (tx * ts).max(0) as u32;
            let y0 = (ty * ts).max(0) as u32;
            let x1 = (((tx + 1) * ts).max(0) as u32).min(self.width);
            let y1 = (((ty + 1) * ts).max(0) as u32).min(self.height);
            if x1 <= x0 || y1 <= y0 {
                continue;
            }
            let base_lx = (x0 as i32 - tx * ts) as usize;
            let base_ly = (y0 as i32 - ty * ts) as usize;
            for wy in y0..y1 {
                let row = &tile[base_ly + (wy - y0) as usize];
                let row_offset = (wy * width) as usize;
                for wx in x0..x1 {
                    let px = row[base_lx + (wx - x0) as usize];
                    let index = row_offset + wx as usize;
                    if index >= mask.len() {
                        continue;
                    }
                    let coverage = fix15::to_f32(px[3]).clamp(0.0, 1.0);
                    if coverage <= 0.0 {
                        continue;
                    }
                    let from = self.base.get(index).copied().unwrap_or(255) as f32;
                    let value = from * (1.0 - coverage) + target * coverage;
                    mask[index] = value.clamp(0.0, 255.0).round() as u8;
                }
            }
        }
        rects
    }

    /// Applies dirty eraser tiles to `pixels` (straight RGBA): each covered
    /// pixel loses `coverage` of its alpha, and lost-alpha pixels go fully
    /// transparent so no stale color is left behind.
    pub fn flush_erase_into(&mut self, pixels: &mut [u8], width: u32) -> Vec<DirtyRect> {
        let (tiles, rects) = self.drain_dirty_tiles();
        let ts = TILE_SIZE as i32;
        for (tx, ty) in tiles {
            let Some(tile) = self.tiles.get(&(tx, ty)) else {
                continue;
            };
            let x0 = (tx * ts).max(0) as u32;
            let y0 = (ty * ts).max(0) as u32;
            let x1 = (((tx + 1) * ts).max(0) as u32).min(self.width);
            let y1 = (((ty + 1) * ts).max(0) as u32).min(self.height);
            if x1 <= x0 || y1 <= y0 {
                continue;
            }
            let base_lx = (x0 as i32 - tx * ts) as usize;
            let base_ly = (y0 as i32 - ty * ts) as usize;
            for wy in y0..y1 {
                let row = &tile[base_ly + (wy - y0) as usize];
                let row_offset = (wy * width) as usize;
                for wx in x0..x1 {
                    let px = row[base_lx + (wx - x0) as usize];
                    let index = (row_offset + wx as usize) * 4;
                    if index + 4 > pixels.len() {
                        continue;
                    }
                    let coverage = fix15::to_f32(px[3]).clamp(0.0, 1.0);
                    if coverage <= 0.0 {
                        continue;
                    }
                    let alpha = pixels[index + 3] as f32 / 255.0;
                    let left = alpha * (1.0 - coverage);
                    let byte = (left.clamp(0.0, 1.0) * 255.0).round() as u8;
                    pixels[index + 3] = byte;
                    if byte == 0 {
                        pixels[index] = 0;
                        pixels[index + 1] = 0;
                        pixels[index + 2] = 0;
                    }
                }
            }
        }
        rects
    }

    /// Drains dirty tiles in row-major `(ty, tx)` order and merges adjacent
    /// horizontal tiles into per-row bands.
    fn drain_dirty_tiles(&mut self) -> (Vec<(i32, i32)>, Vec<DirtyRect>) {
        if self.dirty.is_empty() {
            return (Vec::new(), Vec::new());
        }
        let ts = TILE_SIZE as i32;
        let mut tiles: Vec<(i32, i32)> = self.dirty.drain(..).collect();
        self.dirty_set.clear();
        self.bounds = None;
        if self.width == 0 || self.height == 0 {
            return (Vec::new(), Vec::new());
        }
        tiles.sort_unstable_by_key(|&(tx, ty)| (ty, tx));
        let mut rects: Vec<DirtyRect> = Vec::new();
        let mut row: Option<DirtyRect> = None;
        for &(tx, ty) in &tiles {
            let x0 = (tx * ts).max(0) as u32;
            let y0 = (ty * ts).max(0) as u32;
            let x1 = (((tx + 1) * ts).max(0) as u32).min(self.width);
            let y1 = (((ty + 1) * ts).max(0) as u32).min(self.height);
            if x1 <= x0 || y1 <= y0 {
                continue;
            }
            let piece = DirtyRect {
                x: x0,
                y: y0,
                width: x1 - x0,
                height: y1 - y0,
            };
            // Merge tiles that share a tile row into one band.
            row = match row.take() {
                Some(existing) if existing.y == piece.y && existing.height == piece.height => Some(existing.union(piece)),
                Some(existing) => {
                    rects.push(existing);
                    Some(piece)
                }
                None => Some(piece),
            };
        }
        if let Some(last) = row {
            rects.push(last);
        }
        (tiles, rects)
    }

    /// Records one dirty tile and grows the incremental bounds.
    fn mark_dirty(&mut self, tx: i32, ty: i32) {
        let ts = TILE_SIZE as i32;
        let x0 = (tx * ts).max(0) as u32;
        let y0 = (ty * ts).max(0) as u32;
        let x1 = (((tx + 1) * ts).max(0) as u32).min(self.width);
        let y1 = (((ty + 1) * ts).max(0) as u32).min(self.height);
        if x1 <= x0 || y1 <= y0 {
            return;
        }
        let piece = DirtyRect {
            x: x0,
            y: y0,
            width: x1 - x0,
            height: y1 - y0,
        };
        self.bounds = Some(match self.bounds {
            Some(existing) => existing.union(piece),
            None => piece,
        });
        if self.dirty_set.insert((tx, ty)) {
            self.dirty.push((tx, ty));
        }
    }
}

impl TiledSurface for LayerTileSurface {
    fn tile_request_start(&mut self, tx: i32, ty: i32) -> &mut TilePixels {
        self.mark_dirty(tx, ty);
        let bpp = self.base_bpp;
        let width = self.width;
        let height = self.height;
        let base = &self.base;
        let seeded = self.target == SurfaceTarget::Color;
        let pool = &mut self.tile_pool;
        self.tiles
            .entry((tx, ty))
            .or_insert_with(|| {
                let mut tile = if let Some(mut recycled) = pool.pop() {
                    if !seeded {
                        for row in recycled.iter_mut() {
                            row.fill([0, 0, 0, 0]);
                        }
                    }
                    recycled
                } else {
                    empty_tile()
                };
                if seeded {
                    seed_tile_from_base(&mut tile, tx, ty, base, bpp, width, height);
                }
                tile
            })
            .as_mut()
    }

    fn tile_request_end(&mut self, _tx: i32, _ty: i32) {}

    fn tile_lookup(&self, tx: i32, ty: i32) -> Option<&TilePixels> {
        self.tiles.get(&(tx, ty)).map(|b| &**b)
    }

    fn draw_dab(&mut self, dab: &Dab) -> bool {
        if let Some(grain) = self.grain.clone() {
            hokusai::brushmodes::draw_dab_with_mask_filter(
                self,
                dab,
                Some(move |wx, wy, mask, op| grain.modulate_mask(wx, wy, mask, op)),
            )
        } else {
            hokusai::brushmodes::draw_dab_default(self, dab)
        }
    }

    fn get_color(&self, x: f32, y: f32, radius: f32) -> RgbaF32 {
        hokusai::brushmodes::get_color_via_sample(x, y, radius, |wx, wy| self.sample_fix15(wx, wy))
    }

    fn begin_atomic(&mut self) {
        self.in_atomic = true;
        // Dirty tiles accumulate across atomics so the session can flush once
        // per presented frame instead of once per pointer sample.
    }

    fn end_atomic(&mut self) -> Vec<(i32, i32)> {
        self.in_atomic = false;
        // Callers read `dirty` via `peek_dirty_rects` / `drain_dirty_tiles`;
        // avoid cloning the dirty vector on every single pointer sample.
        Vec::new()
    }
}

/// Returns the cached 256-entry `sRGB u8 -> linear f32` lookup table.
fn srgb_to_linear_lut() -> &'static [f32; 256] {
    static LUT: OnceLock<[f32; 256]> = OnceLock::new();
    LUT.get_or_init(|| {
        let mut table = [0.0f32; 256];
        for (i, slot) in table.iter_mut().enumerate() {
            *slot = srgb_to_linear(i as f32 / 255.0);
        }
        table
    })
}

/// Returns the cached 4096-entry `linear [0..1] -> sRGB u8` lookup table (12-bit).
fn linear_to_srgb_lut() -> &'static [u8; 4096] {
    static LUT: OnceLock<[u8; 4096]> = OnceLock::new();
    LUT.get_or_init(|| {
        let mut table = [0u8; 4096];
        for (i, slot) in table.iter_mut().enumerate() {
            let lin = i as f32 / 4095.0;
            *slot = (linear_to_srgb(lin).clamp(0.0, 1.0) * 255.0).round() as u8;
        }
        table
    })
}

/// Fills a new tile from the stroke-base buffer so eraser/smudge see paint.
/// Bounds checks are hoisted outside the inner loop for cache-friendly row scans.
fn seed_tile_from_base(
    tile: &mut TilePixels,
    tx: i32,
    ty: i32,
    base: &[u8],
    bpp: usize,
    width: u32,
    height: u32,
) {
    if width == 0 || height == 0 || base.is_empty() {
        return;
    }
    let ts = TILE_SIZE as i32;
    let x0 = (tx * ts).max(0) as u32;
    let y0 = (ty * ts).max(0) as u32;
    let x1 = (((tx + 1) * ts).max(0) as u32).min(width);
    let y1 = (((ty + 1) * ts).max(0) as u32).min(height);
    if x1 <= x0 || y1 <= y0 {
        return;
    }
    let base_lx = (x0 as i32 - tx * ts) as usize;
    let base_ly = (y0 as i32 - ty * ts) as usize;
    let span = (x1 - x0) as usize;
    if bpp == 4 {
        for wy in y0..y1 {
            let ly = base_ly + (wy - y0) as usize;
            let row_start = ((wy * width + x0) as usize) * 4;
            let row_end = row_start + span * 4;
            if row_end > base.len() {
                break;
            }
            let src_row = &base[row_start..row_end];
            let dst_row = &mut tile[ly][base_lx..base_lx + span];
            for (i, dst) in dst_row.iter_mut().enumerate() {
                let off = i * 4;
                let a = src_row[off + 3];
                if a == 0 {
                    *dst = [0, 0, 0, 0];
                    continue;
                }
                *dst = srgb8_to_fix15_premul([
                    src_row[off],
                    src_row[off + 1],
                    src_row[off + 2],
                    a,
                ]);
            }
        }
    } else {
        for wy in y0..y1 {
            let ly = base_ly + (wy - y0) as usize;
            let row_start = (wy * width + x0) as usize;
            let row_end = row_start + span;
            if row_end > base.len() {
                break;
            }
            let src_row = &base[row_start..row_end];
            let dst_row = &mut tile[ly][base_lx..base_lx + span];
            for (dst, &level) in dst_row.iter_mut().zip(src_row.iter()) {
                *dst = srgb8_to_fix15_premul([level, level, level, 255]);
            }
        }
    }
}

/// Converts straight sRGB8 into premultiplied linear fix15 via LUT (no `powf`).
#[inline]
fn srgb8_to_fix15_premul(px: [u8; 4]) -> [u16; 4] {
    let a_byte = px[3];
    if a_byte == 0 {
        return [0, 0, 0, 0];
    }
    let lut = srgb_to_linear_lut();
    let a = a_byte as f32 / 255.0;
    [
        fix15::from_f32(lut[px[0] as usize] * a),
        fix15::from_f32(lut[px[1] as usize] * a),
        fix15::from_f32(lut[px[2] as usize] * a),
        fix15::from_f32(a),
    ]
}

/// Converts premultiplied linear fix15 into straight sRGB8 via 12-bit LUT (no `powf`).
#[inline]
fn fix15_premul_to_srgb8(px: [u16; 4]) -> [u8; 4] {
    let a_u16 = px[3];
    if a_u16 == 0 {
        return [0, 0, 0, 0];
    }
    let lut = linear_to_srgb_lut();
    if a_u16 >= 32768 {
        let r = ((px[0] as u32 * 4095) >> 15).min(4095) as usize;
        let g = ((px[1] as u32 * 4095) >> 15).min(4095) as usize;
        let b = ((px[2] as u32 * 4095) >> 15).min(4095) as usize;
        return [lut[r], lut[g], lut[b], 255];
    }
    let a = a_u16 as f32;
    let inv_a = 4095.0 / a;
    let r = (px[0] as f32 * inv_a).clamp(0.0, 4095.0) as usize;
    let g = (px[1] as f32 * inv_a).clamp(0.0, 4095.0) as usize;
    let b = (px[2] as f32 * inv_a).clamp(0.0, 4095.0) as usize;
    let a_out = ((a_u16 as u32 * 255 + 16384) >> 15).min(255) as u8;
    [lut[r], lut[g], lut[b], a_out]
}

#[cfg(test)]
mod tests {
    use super::*;
    use hokusai::tile::TILE_SIZE;

    #[test]
    fn recycled_tile_never_leaks_previous_stroke_pixels() {
        let mut surface = LayerTileSurface::new();
        // Stroke 1 paints opaque red at (10, 10) inside tile (0, 0).
        let mut base1 = vec![0u8; 64 * 64 * 4];
        let idx = (10 * 64 + 10) * 4;
        base1[idx..idx + 4].copy_from_slice(&[255, 0, 0, 255]);
        surface.begin_color_stroke(Arc::new(base1), 64, 64);
        let tile = surface.tile_request_start(0, 0);
        assert!(tile[10][10][3] > 0);
        surface.clear();

        // Stroke 2 starts on a completely transparent layer reusing the pooled tile.
        let base2 = vec![0u8; 64 * 64 * 4];
        surface.begin_color_stroke(Arc::new(base2), 64, 64);
        let tile2 = surface.tile_request_start(0, 0);
        assert_eq!(tile2[10][10], [0, 0, 0, 0], "recycled tile must not leak stale pixels");
    }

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
        assert_eq!(
            u,
            DirtyRect {
                x: 0,
                y: 0,
                width: 18,
                height: 18,
            }
        );
    }

    #[test]
    fn mask_dab_hides_paint_by_its_coverage() {
        let mut mask = vec![255u8; 8 * 8];
        let mut surface = LayerTileSurface::new();
        surface.begin_mask_stroke(Arc::new(mask.clone()), false, 8, 8);
        {
            let tile = surface.tile_request_start(0, 0);
            // A full-alpha black dab hides the pixel completely.
            tile[0][0] = srgb8_to_fix15_premul([0, 0, 0, 255]);
        }
        let rects = surface.flush_mask_into(&mut mask, 8);
        assert_eq!(rects.len(), 1);
        assert_eq!(mask[0], 0);
    }

    #[test]
    fn mask_eraser_reveals_paint() {
        let mut mask = vec![0u8; 8 * 8];
        let mut surface = LayerTileSurface::new();
        surface.begin_mask_stroke(Arc::new(mask.clone()), true, 8, 8);
        {
            let tile = surface.tile_request_start(0, 0);
            tile[0][0] = srgb8_to_fix15_premul([255, 255, 255, 255]);
        }
        surface.flush_mask_into(&mut mask, 8);
        assert_eq!(mask[0], 255);
    }

    #[test]
    fn eraser_coverage_removes_layer_alpha() {
        // Opaque red pixel at (0, 0) in an 8×8 layer.
        let mut layer = vec![0u8; 8 * 8 * 4];
        layer[0..4].copy_from_slice(&[200, 10, 10, 255]);
        let mut surface = LayerTileSurface::new();
        surface.begin_erase_stroke(8, 8);
        {
            let tile = surface.tile_request_start(0, 0);
            tile[0][0] = srgb8_to_fix15_premul([0, 0, 0, 255]);
        }
        surface.flush_erase_into(&mut layer, 8);
        assert_eq!(layer[0..4], [0, 0, 0, 0]);
    }

    #[test]
    fn flush_reports_tile_bands_not_one_rect_per_tile() {
        let mut layer = vec![0u8; (TILE_SIZE * 2) * TILE_SIZE * 4];
        let mut surface = LayerTileSurface::new();
        surface.begin_color_stroke(Arc::new(layer.clone()), TILE_SIZE as u32 * 2, TILE_SIZE as u32);
        surface.tile_request_start(0, 0);
        surface.tile_request_start(1, 0);
        let rects = surface.flush_color_into(&mut layer, TILE_SIZE as u32 * 2);
        // Two tiles on the same row merge into one band.
        assert_eq!(rects.len(), 1);
        assert_eq!(rects[0].width, TILE_SIZE as u32 * 2);
    }

    #[test]
    fn clean_tiles_are_not_flushed_twice() {
        let mut layer = vec![0u8; TILE_SIZE * TILE_SIZE * 4];
        let mut surface = LayerTileSurface::new();
        surface.begin_color_stroke(Arc::new(layer.clone()), TILE_SIZE as u32, TILE_SIZE as u32);
        surface.tile_request_start(0, 0);
        assert_eq!(
            surface.flush_color_into(&mut layer, TILE_SIZE as u32).len(),
            1
        );
        assert!(surface.flush_color_into(&mut layer, TILE_SIZE as u32).is_empty());
        assert!(surface.dirty_bounds().is_none());
    }

    #[test]
    fn erase_stroke_does_not_allocate_full_layer_base() {
        let mut surface = LayerTileSurface::new();
        surface.begin_erase_stroke(2048, 2048);
        assert!(surface.base.is_empty());
    }

    #[test]
    fn multi_row_tiles_merge_horizontally_per_row() {
        let w = TILE_SIZE as u32 * 2;
        let h = TILE_SIZE as u32 * 2;
        let mut layer = vec![0u8; (w * h * 4) as usize];
        let mut surface = LayerTileSurface::new();
        surface.begin_color_stroke(Arc::new(layer.clone()), w, h);
        surface.tile_request_start(1, 1);
        surface.tile_request_start(0, 0);
        surface.tile_request_start(0, 1);
        surface.tile_request_start(1, 0);
        let rects = surface.flush_color_into(&mut layer, w);
        assert_eq!(rects.len(), 2);
        assert_eq!(rects[0].y, 0);
        assert_eq!(rects[0].width, w);
        assert_eq!(rects[1].y, TILE_SIZE as u32);
        assert_eq!(rects[1].width, w);
    }
}
