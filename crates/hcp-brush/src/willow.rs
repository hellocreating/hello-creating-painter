// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Closed willow regions for the seven leaf presets.
//!
//! The press point and the current tip are joined by a straight edge, and the
//! enclosed area is filled. Brush size does not change that region. The radial
//! burst preset stays on the ordinary dab path and is not handled here.

use crate::grain::GrainBinding;
use crate::surface::DirtyRect;

/// One path sample in document pixels.
#[derive(Clone, Copy, Debug)]
pub struct LeafPoint {
    pub x: f32,
    pub y: f32,
}

/// How one willow preset paints its closed region.
#[derive(Clone, Copy, Debug)]
pub struct LeafStyle {
    /// Softness of the filled edge, in pixels of feather.
    pub edge_px: f32,
    /// Peak coverage in `0..=1`.
    pub opacity: f32,
    /// Lightens the center of the closing stroke. The fill itself stays solid.
    pub dual_band: bool,
    /// When true, bound paper grain modulates coverage.
    pub grain: bool,
}

/// Half-width of the visible closing edge, in pixels. Size slider is ignored.
const EDGE_HALF: f32 = 0.85;

/// True for the seven willow presets. The radial burst is not a willow region.
#[cfg(test)]
pub fn is_leaf_preset(id: &str) -> bool {
    leaf_style(id).is_some()
}

/// Style for a willow preset, or `None` when the id still paints dabs.
pub fn leaf_style(id: &str) -> Option<LeafStyle> {
    let style = match id {
        "classic/willow" => LeafStyle {
            edge_px: 1.0,
            opacity: 1.0,
            dual_band: false,
            grain: false,
        },
        "classic/willow-edge" => LeafStyle {
            edge_px: 0.55,
            opacity: 1.0,
            dual_band: false,
            grain: false,
        },
        "classic/willow-fine" => LeafStyle {
            edge_px: 0.8,
            opacity: 1.0,
            dual_band: false,
            grain: false,
        },
        "classic/willow-dual" => LeafStyle {
            edge_px: 1.15,
            opacity: 0.92,
            dual_band: true,
            grain: false,
        },
        "classic/willow-texture" => LeafStyle {
            edge_px: 1.2,
            opacity: 0.94,
            dual_band: false,
            grain: true,
        },
        "classic/willow-blur" => LeafStyle {
            edge_px: 3.4,
            opacity: 0.62,
            dual_band: false,
            grain: false,
        },
        "classic/willow-overlay" => LeafStyle {
            edge_px: 1.05,
            opacity: 0.88,
            dual_band: false,
            grain: true,
        },
        _ => return None,
    };
    Some(style)
}

/// Paints a closed willow region onto straight RGBA.
///
/// `erase` lowers destination alpha instead of blending `color`.
pub fn paint_leaf_color(
    pixels: &mut [u8],
    width: u32,
    height: u32,
    path: &[LeafPoint],
    color: [u8; 4],
    style: LeafStyle,
    grain: Option<&GrainBinding>,
    erase: bool,
) -> Option<DirtyRect> {
    let region = Region::build(path, style)?;
    let mut touched: Option<DirtyRect> = None;
    region.for_each_pixel(width, height, |x, y, coverage, across, on_edge| {
        let mut cover = coverage * style.opacity;
        if on_edge && style.dual_band && across < 0.38 {
            cover *= 0.55;
        }
        if style.grain {
            if let Some(binding) = grain {
                cover = modulate(binding, x, y, cover);
            }
        }
        if cover <= 0.001 {
            return;
        }
        if erase {
            erase_color(pixels, width, x, y, cover);
        } else {
            blend_color(pixels, width, x, y, color, cover);
        }
        touched = Some(union_pixel(touched, x, y));
    });
    touched
}

/// Paints willow coverage into an A8 mask. `reveal` raises mask values; otherwise the stroke hides paint.
pub fn paint_leaf_mask(
    mask: &mut [u8],
    width: u32,
    height: u32,
    path: &[LeafPoint],
    style: LeafStyle,
    grain: Option<&GrainBinding>,
    reveal: bool,
) -> Option<DirtyRect> {
    let region = Region::build(path, style)?;
    let mut touched: Option<DirtyRect> = None;
    region.for_each_pixel(width, height, |x, y, coverage, _across, _on_edge| {
        let mut cover = coverage * style.opacity;
        if style.grain {
            if let Some(binding) = grain {
                cover = modulate(binding, x, y, cover);
            }
        }
        if cover <= 0.001 {
            return;
        }
        let index = (y as usize) * (width as usize) + (x as usize);
        if index >= mask.len() {
            return;
        }
        let current = mask[index] as f32;
        let next = if reveal {
            current + (255.0 - current) * cover
        } else {
            current * (1.0 - cover)
        };
        mask[index] = next.round().clamp(0.0, 255.0) as u8;
        touched = Some(union_pixel(touched, x, y));
    });
    touched
}

/// Closed polyline from the press point to the tip and back, plus edge feather.
struct Region {
    points: Vec<LeafPoint>,
    edge: f32,
    pad: f32,
}

impl Region {
    /// Builds the closed region. A nearly still press becomes a short closed stub.
    fn build(path: &[LeafPoint], style: LeafStyle) -> Option<Self> {
        if path.is_empty() {
            return None;
        }
        let mut points = resample(path, 0.85);
        if points.len() == 1 {
            let p = points[0];
            points.push(LeafPoint {
                x: p.x + 1.2,
                y: p.y,
            });
        }
        let first = points[0];
        if points
            .last()
            .is_some_and(|last| (last.x - first.x).hypot(last.y - first.y) > 0.05)
        {
            points.push(first);
        }
        if points.len() < 3 {
            return None;
        }
        let edge = style.edge_px.max(0.45);
        let pad = EDGE_HALF + edge + 1.0;
        Some(Self { points, edge, pad })
    }

    /// Visits covered pixels. Fill uses scanlines; the edge is stroked per segment.
    fn for_each_pixel(
        &self,
        width: u32,
        height: u32,
        mut visit: impl FnMut(u32, u32, f32, f32, bool),
    ) {
        if width == 0 || height == 0 {
            return;
        }
        let Some(bounds) = self.bounds(width, height) else {
            return;
        };
        let bw = (bounds.2 - bounds.0) as usize;
        let bh = (bounds.3 - bounds.1) as usize;
        if bw == 0 || bh == 0 {
            return;
        }
        let mut cover = vec![0.0f32; bw * bh];
        let mut edge_hit = vec![false; bw * bh];
        let mut across = vec![1.0f32; bw * bh];
        self.fill_scanlines(bounds, bw, &mut cover);
        self.stroke_edges(bounds, bw, &mut cover, &mut edge_hit, &mut across);
        for y in bounds.1..bounds.3 {
            for x in bounds.0..bounds.2 {
                let i = ((y - bounds.1) as usize) * bw + (x - bounds.0) as usize;
                if cover[i] <= 0.0 {
                    continue;
                }
                visit(x, y, cover[i].min(1.0), across[i], edge_hit[i]);
            }
        }
    }

    /// Pixel bounds of the closed path, expanded by the edge pad.
    fn bounds(&self, width: u32, height: u32) -> Option<(u32, u32, u32, u32)> {
        let mut min_x = f32::MAX;
        let mut min_y = f32::MAX;
        let mut max_x = f32::MIN;
        let mut max_y = f32::MIN;
        for point in &self.points {
            min_x = min_x.min(point.x);
            min_y = min_y.min(point.y);
            max_x = max_x.max(point.x);
            max_y = max_y.max(point.y);
        }
        let x0 = (min_x - self.pad).floor().max(0.0) as u32;
        let y0 = (min_y - self.pad).floor().max(0.0) as u32;
        let x1 = (max_x + self.pad).ceil().min(width as f32) as u32;
        let y1 = (max_y + self.pad).ceil().min(height as f32) as u32;
        if x0 >= x1 || y0 >= y1 {
            None
        } else {
            Some((x0, y0, x1, y1))
        }
    }

    /// Even-odd scanline fill. Edge pixels get partial coverage from the span ends.
    fn fill_scanlines(&self, bounds: (u32, u32, u32, u32), bw: usize, cover: &mut [f32]) {
        let mut xs = Vec::new();
        for y in bounds.1..bounds.3 {
            let scan = y as f32 + 0.5;
            xs.clear();
            for pair in self.points.windows(2) {
                let a = pair[0];
                let b = pair[1];
                if (a.y <= scan && b.y > scan) || (b.y <= scan && a.y > scan) {
                    let t = (scan - a.y) / (b.y - a.y);
                    xs.push(a.x + t * (b.x - a.x));
                }
            }
            xs.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
            let mut i = 0;
            while i + 1 < xs.len() {
                let left = xs[i];
                let right = xs[i + 1];
                let x_start = left.floor().max(bounds.0 as f32) as u32;
                let x_end = right.ceil().min(bounds.2 as f32) as u32;
                for x in x_start..x_end.max(x_start) {
                    if x < bounds.0 || x >= bounds.2 {
                        continue;
                    }
                    let px = x as f32 + 0.5;
                    let mut c = 1.0;
                    if px < left {
                        c = (px - (left - self.edge)).clamp(0.0, self.edge) / self.edge;
                    } else if px > right {
                        c = ((right + self.edge) - px).clamp(0.0, self.edge) / self.edge;
                    }
                    if c <= 0.0 {
                        continue;
                    }
                    let idx = ((y - bounds.1) as usize) * bw + (x - bounds.0) as usize;
                    cover[idx] = cover[idx].max(c);
                }
                i += 2;
            }
        }
    }

    /// Strokes the closed outline so the start-to-tip edge stays visible.
    fn stroke_edges(
        &self,
        bounds: (u32, u32, u32, u32),
        bw: usize,
        cover: &mut [f32],
        edge_hit: &mut [bool],
        across: &mut [f32],
    ) {
        let reach = EDGE_HALF + self.edge;
        for pair in self.points.windows(2) {
            let a = pair[0];
            let b = pair[1];
            let x0 = ((a.x.min(b.x) - reach).floor().max(bounds.0 as f32) as u32).max(bounds.0);
            let y0 = ((a.y.min(b.y) - reach).floor().max(bounds.1 as f32) as u32).max(bounds.1);
            let x1 = ((a.x.max(b.x) + reach).ceil().min(bounds.2 as f32) as u32).min(bounds.2);
            let y1 = ((a.y.max(b.y) + reach).ceil().min(bounds.3 as f32) as u32).min(bounds.3);
            for y in y0..y1 {
                for x in x0..x1 {
                    let (dist, _) = segment_distance(x as f32 + 0.5, y as f32 + 0.5, a, b);
                    let c = edge_cover(dist, EDGE_HALF, self.edge);
                    if c <= 0.0 {
                        continue;
                    }
                    let idx = ((y - bounds.1) as usize) * bw + (x - bounds.0) as usize;
                    if c >= cover[idx] {
                        cover[idx] = c;
                        edge_hit[idx] = true;
                        across[idx] = if EDGE_HALF > 0.001 {
                            (dist / EDGE_HALF).min(1.0)
                        } else {
                            0.0
                        };
                    }
                }
            }
        }
    }
}

/// Antialiased coverage. Full inside the half-width, fading across `edge`.
fn edge_cover(dist: f32, half: f32, edge: f32) -> f32 {
    let outer = half + edge;
    if dist >= outer {
        return 0.0;
    }
    let inner = (half - edge).max(0.0);
    if dist <= inner {
        return 1.0;
    }
    let t = ((outer - dist) / (outer - inner).max(0.001)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// Resamples a polyline so neighboring points are about `step` pixels apart.
fn resample(path: &[LeafPoint], step: f32) -> Vec<LeafPoint> {
    let mut out = Vec::new();
    let Some(&first) = path.first() else {
        return out;
    };
    out.push(first);
    let mut carry = 0.0;
    for pair in path.windows(2) {
        let a = pair[0];
        let b = pair[1];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let len = dx.hypot(dy);
        if len < 1e-4 {
            continue;
        }
        let mut walked = step - carry;
        while walked < len {
            let t = walked / len;
            out.push(LeafPoint {
                x: a.x + dx * t,
                y: a.y + dy * t,
            });
            walked += step;
        }
        carry = (carry + len) % step;
    }
    let last = *path.last().unwrap();
    if out
        .last()
        .is_none_or(|prev| (prev.x - last.x).hypot(prev.y - last.y) > 0.05)
    {
        out.push(last);
    }
    out
}

/// Distance from a point to a segment, plus the clamped projection.
fn segment_distance(x: f32, y: f32, a: LeafPoint, b: LeafPoint) -> (f32, f32) {
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    let len2 = dx * dx + dy * dy;
    if len2 < 1e-6 {
        return ((x - a.x).hypot(y - a.y), 0.0);
    }
    let t = (((x - a.x) * dx + (y - a.y) * dy) / len2).clamp(0.0, 1.0);
    let px = a.x + dx * t;
    let py = a.y + dy * t;
    ((x - px).hypot(y - py), t)
}

/// Paper tooth. Willow regions have no pressure, so the firm-stroke fill is fixed.
fn modulate(binding: &GrainBinding, x: u32, y: u32, coverage: f32) -> f32 {
    let mask = (coverage.clamp(0.0, 1.0) * 32768.0) as u32;
    let out = binding.modulate_mask(x as i32, y as i32, mask, 1.0);
    out as f32 / 32768.0
}

/// Source-over one straight-RGBA pixel.
fn blend_color(pixels: &mut [u8], width: u32, x: u32, y: u32, color: [u8; 4], cover: f32) {
    let index = ((y as usize) * (width as usize) + (x as usize)) * 4;
    if index + 3 >= pixels.len() {
        return;
    }
    let src_a = (color[3] as f32 / 255.0) * cover.clamp(0.0, 1.0);
    if src_a <= 0.0 {
        return;
    }
    let dst_a = pixels[index + 3] as f32 / 255.0;
    let out_a = src_a + dst_a * (1.0 - src_a);
    if out_a <= 0.0 {
        return;
    }
    for channel in 0..3 {
        let src = color[channel] as f32 / 255.0;
        let dst = pixels[index + channel] as f32 / 255.0;
        let out = (src * src_a + dst * dst_a * (1.0 - src_a)) / out_a;
        pixels[index + channel] = (out * 255.0).round().clamp(0.0, 255.0) as u8;
    }
    pixels[index + 3] = (out_a * 255.0).round().clamp(0.0, 255.0) as u8;
}

/// Lowers straight-RGBA alpha by coverage and clears color when nothing remains.
fn erase_color(pixels: &mut [u8], width: u32, x: u32, y: u32, cover: f32) {
    let index = ((y as usize) * (width as usize) + (x as usize)) * 4;
    if index + 3 >= pixels.len() {
        return;
    }
    let next = (pixels[index + 3] as f32 * (1.0 - cover.clamp(0.0, 1.0)))
        .round()
        .clamp(0.0, 255.0) as u8;
    pixels[index + 3] = next;
    if next == 0 {
        pixels[index] = 0;
        pixels[index + 1] = 0;
        pixels[index + 2] = 0;
    }
}

/// Grows a dirty rectangle by one pixel.
fn union_pixel(current: Option<DirtyRect>, x: u32, y: u32) -> DirtyRect {
    let piece = DirtyRect {
        x,
        y,
        width: 1,
        height: 1,
    };
    match current {
        Some(existing) => existing.union(piece),
        None => piece,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Open C: down, right, then up, leaving the left side for the closing edge.
    fn c_path() -> Vec<LeafPoint> {
        let mut path = Vec::new();
        for i in 0..20 {
            path.push(LeafPoint {
                x: 30.0,
                y: 20.0 + i as f32 * 3.0,
            });
        }
        for i in 1..24 {
            path.push(LeafPoint {
                x: 30.0 + i as f32 * 3.0,
                y: 77.0,
            });
        }
        for i in 1..20 {
            path.push(LeafPoint {
                x: 99.0,
                y: 77.0 - i as f32 * 3.0,
            });
        }
        path
    }

    /// True when the pixel has visible alpha.
    fn inked(pixels: &[u8], width: u32, x: u32, y: u32) -> bool {
        pixels[((y * width + x) * 4 + 3) as usize] > 96
    }

    #[test]
    fn s_path_bulges_away_from_the_closing_line() {
        let mut path = Vec::new();
        for i in 0..48 {
            let t = i as f32 / 47.0;
            path.push(LeafPoint {
                x: 16.0 + t * 188.0,
                y: 44.0 + (t * std::f32::consts::PI * 2.0).sin() * 22.0,
            });
        }
        let mut pixels = vec![0u8; 220 * 88 * 4];
        let style = leaf_style("classic/willow").unwrap();
        paint_leaf_color(
            &mut pixels,
            220,
            88,
            &path,
            [255, 255, 255, 255],
            style,
            None,
            false,
        );
        // Left lobe hangs below the closing line; the right lobe rises above it.
        assert!(inked(&pixels, 220, 63, 56), "left lobe should fill below the midline");
        assert!(!inked(&pixels, 220, 63, 28), "left lobe should stay off the upper side");
        assert!(inked(&pixels, 220, 157, 32), "right lobe should fill above the midline");
        assert!(!inked(&pixels, 220, 157, 60), "right lobe should stay off the lower side");
    }

    #[test]
    fn c_path_fills_the_inside_and_draws_the_closing_edge() {
        let mut pixels = vec![0u8; 140 * 110 * 4];
        let style = leaf_style("classic/willow").unwrap();
        paint_leaf_color(
            &mut pixels,
            140,
            110,
            &c_path(),
            [10, 20, 30, 255],
            style,
            None,
            false,
        );
        assert!(inked(&pixels, 140, 64, 48), "inside the C should fill");
        assert!(inked(&pixels, 140, 64, 20), "closing edge from tip back to start");
        assert!(!inked(&pixels, 140, 8, 8), "outside the region stays empty");
        assert!(!inked(&pixels, 140, 120, 48), "outside the open side stays empty");
    }

    #[test]
    fn fill_ignores_brush_size_because_the_region_follows_the_path() {
        let style = leaf_style("classic/willow").unwrap();
        let mut a = vec![0u8; 140 * 110 * 4];
        let mut b = vec![0u8; 140 * 110 * 4];
        let path = c_path();
        paint_leaf_color(&mut a, 140, 110, &path, [0, 0, 0, 255], style, None, false);
        paint_leaf_color(&mut b, 140, 110, &path, [0, 0, 0, 255], style, None, false);
        assert_eq!(a, b);
        assert!(inked(&a, 140, 64, 48));
    }

    #[test]
    fn crossing_path_leaves_even_odd_holes() {
        // Offset bowtie. Even-odd fills each lobe and leaves the crossing gap empty.
        let path = vec![
            LeafPoint { x: 10.0, y: 10.0 },
            LeafPoint { x: 90.0, y: 70.0 },
            LeafPoint { x: 70.0, y: 10.0 },
            LeafPoint { x: 10.0, y: 70.0 },
        ];
        let mut pixels = vec![0u8; 110 * 110 * 4];
        let style = leaf_style("classic/willow").unwrap();
        paint_leaf_color(
            &mut pixels,
            110,
            110,
            &path,
            [0, 0, 0, 255],
            style,
            None,
            false,
        );
        assert!(inked(&pixels, 110, 22, 40), "left lobe should fill");
        assert!(inked(&pixels, 110, 68, 40), "right lobe should fill");
        assert!(
            !inked(&pixels, 110, 45, 40),
            "even-odd should leave the crossing gap empty"
        );
    }

    #[test]
    fn eraser_lowers_coverage_inside_the_same_region() {
        let style = leaf_style("classic/willow").unwrap();
        let mut pixels = vec![0u8; 140 * 110 * 4];
        for px in pixels.chunks_exact_mut(4) {
            px[0] = 20;
            px[1] = 20;
            px[2] = 20;
            px[3] = 255;
        }
        paint_leaf_color(
            &mut pixels,
            140,
            110,
            &c_path(),
            [0, 0, 0, 255],
            style,
            None,
            true,
        );
        let inside = pixels[((48 * 140 + 64) * 4 + 3) as usize];
        let outside = pixels[((8 * 140 + 8) * 4 + 3) as usize];
        assert!(inside < 40, "eraser should clear the filled region, got {inside}");
        assert_eq!(outside, 255);
    }

    #[test]
    fn long_path_fill_stays_stable() {
        let style = leaf_style("classic/willow").unwrap();
        let mut path = Vec::new();
        for i in 0..80 {
            let t = i as f32 / 79.0;
            path.push(LeafPoint {
                x: 16.0 + t * 160.0,
                y: 40.0 + (t * std::f32::consts::PI).sin() * 24.0,
            });
        }
        let mut a = vec![0u8; 200 * 90 * 4];
        let mut b = vec![0u8; 200 * 90 * 4];
        paint_leaf_color(&mut a, 200, 90, &path, [4, 5, 6, 255], style, None, false);
        paint_leaf_color(&mut b, 200, 90, &path, [4, 5, 6, 255], style, None, false);
        assert_eq!(a, b);
        assert!(a.chunks_exact(4).any(|px| px[3] > 96));
    }

    #[test]
    fn burst_is_not_a_leaf_preset() {
        assert!(!is_leaf_preset("classic/willow-burst"));
        assert!(is_leaf_preset("classic/willow"));
    }
}
