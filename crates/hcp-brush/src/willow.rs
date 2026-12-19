// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Fixed willow-leaf ribbons for the seven leaf presets.
//!
//! Width follows arc length only: both ends taper to a point and the belly
//! reaches the size slider. Stylus pressure is ignored. The radial burst
//! preset stays on the ordinary dab path and is not handled here.

use crate::grain::GrainBinding;
use crate::surface::DirtyRect;

/// One centerline sample in document pixels.
#[derive(Clone, Copy, Debug)]
pub struct LeafPoint {
    pub x: f32,
    pub y: f32,
}

/// How one leaf preset paints its ribbon.
#[derive(Clone, Copy, Debug)]
pub struct LeafStyle {
    /// Multiplies the size-slider diameter. Fine leaf stays narrower.
    pub diameter_scale: f32,
    /// Softness of the ribbon edge, in pixels of feather.
    pub edge_px: f32,
    /// Peak coverage in `0..=1`.
    pub opacity: f32,
    /// Lightens a band down the middle of the leaf.
    pub dual_band: bool,
    /// When true, bound paper grain modulates coverage.
    pub grain: bool,
}

/// True for the seven leaf presets. The radial burst is not a leaf ribbon.
#[cfg(test)]
pub fn is_leaf_preset(id: &str) -> bool {
    leaf_style(id).is_some()
}

/// Style for a leaf preset, or `None` when the id still paints dabs.
pub fn leaf_style(id: &str) -> Option<LeafStyle> {
    let style = match id {
        "classic/willow" => LeafStyle {
            diameter_scale: 1.0,
            edge_px: 1.0,
            opacity: 1.0,
            dual_band: false,
            grain: false,
        },
        "classic/willow-edge" => LeafStyle {
            diameter_scale: 1.0,
            edge_px: 0.55,
            opacity: 1.0,
            dual_band: false,
            grain: false,
        },
        "classic/willow-fine" => LeafStyle {
            diameter_scale: 0.42,
            edge_px: 0.8,
            opacity: 1.0,
            dual_band: false,
            grain: false,
        },
        "classic/willow-dual" => LeafStyle {
            diameter_scale: 1.0,
            edge_px: 1.15,
            opacity: 0.92,
            dual_band: true,
            grain: false,
        },
        "classic/willow-texture" => LeafStyle {
            diameter_scale: 1.0,
            edge_px: 1.2,
            opacity: 0.94,
            dual_band: false,
            grain: true,
        },
        "classic/willow-blur" => LeafStyle {
            diameter_scale: 1.0,
            edge_px: 3.4,
            opacity: 0.62,
            dual_band: false,
            grain: false,
        },
        "classic/willow-overlay" => LeafStyle {
            diameter_scale: 1.0,
            edge_px: 1.05,
            opacity: 0.88,
            dual_band: false,
            grain: true,
        },
        _ => return None,
    };
    Some(style)
}

/// Effective diameter after the preset's own scale.
pub fn leaf_diameter(style: LeafStyle, slider: f32) -> f32 {
    (slider.max(1.0) * style.diameter_scale).max(1.0)
}

/// Paints a leaf onto straight RGBA. Returns the pixels the ribbon touched.
pub fn paint_leaf_color(
    pixels: &mut [u8],
    width: u32,
    height: u32,
    path: &[LeafPoint],
    diameter: f32,
    color: [u8; 4],
    style: LeafStyle,
    grain: Option<&GrainBinding>,
) -> Option<DirtyRect> {
    let ribbon = Ribbon::build(path, diameter, style)?;
    let mut touched: Option<DirtyRect> = None;
    ribbon.for_each_pixel(width, height, |x, y, coverage, across| {
        let mut cover = coverage * style.opacity;
        if style.dual_band && across < 0.38 {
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
        blend_color(pixels, width, x, y, color, cover);
        touched = Some(union_pixel(touched, x, y));
    });
    touched
}

/// Paints leaf coverage into an A8 mask. `reveal` raises mask values; otherwise the stroke hides paint.
pub fn paint_leaf_mask(
    mask: &mut [u8],
    width: u32,
    height: u32,
    path: &[LeafPoint],
    diameter: f32,
    style: LeafStyle,
    grain: Option<&GrainBinding>,
    reveal: bool,
) -> Option<DirtyRect> {
    let ribbon = Ribbon::build(path, diameter, style)?;
    let mut touched: Option<DirtyRect> = None;
    ribbon.for_each_pixel(width, height, |x, y, coverage, _across| {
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

/// Centerline plus a half-width at every resampled point.
struct Ribbon {
    points: Vec<LeafPoint>,
    half: Vec<f32>,
    edge: f32,
    pad: f32,
}

impl Ribbon {
    /// Builds the leaf envelope. A tap shorter than one pixel becomes a short nib.
    fn build(path: &[LeafPoint], diameter: f32, style: LeafStyle) -> Option<Self> {
        if path.is_empty() || diameter < 0.5 {
            return None;
        }
        let mut points = resample(path, 0.85);
        if points.len() == 1 {
            let p = points[0];
            let stub = (diameter * 0.18).max(1.2);
            points.push(LeafPoint {
                x: p.x + stub,
                y: p.y,
            });
        }
        let arc = arc_lengths(&points);
        let total = *arc.last()?;
        let taper = (diameter * 2.2).max(1.0);
        let half: Vec<f32> = arc
            .iter()
            .map(|&along| {
                let start = envelope(along, taper);
                let end = envelope(total - along, taper);
                0.5 * diameter * start.min(end)
            })
            .collect();
        let edge = style.edge_px.max(0.45);
        let pad = half.iter().copied().fold(0.0, f32::max) + edge + 1.0;
        Some(Self {
            points,
            half,
            edge,
            pad,
        })
    }

    /// Visits every covered pixel with coverage and a 0..=1 distance from the centerline.
    fn for_each_pixel(&self, width: u32, height: u32, mut visit: impl FnMut(u32, u32, f32, f32)) {
        if width == 0 || height == 0 {
            return;
        }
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
        for y in y0..y1 {
            for x in x0..x1 {
                let px = x as f32 + 0.5;
                let py = y as f32 + 0.5;
                let Some((dist, half)) = self.nearest(px, py) else {
                    continue;
                };
                let cover = edge_cover(dist, half, self.edge);
                if cover <= 0.0 {
                    continue;
                }
                let across = if half > 0.001 { (dist / half).min(1.0) } else { 0.0 };
                visit(x, y, cover, across);
            }
        }
    }

    /// Distance to the ribbon and the interpolated half-width at the closest point.
    fn nearest(&self, x: f32, y: f32) -> Option<(f32, f32)> {
        let mut best_d = f32::MAX;
        let mut best_half = 0.0;
        for i in 0..self.points.len() - 1 {
            let a = self.points[i];
            let b = self.points[i + 1];
            let (dist, t) = segment_distance(x, y, a, b);
            if dist < best_d {
                best_d = dist;
                best_half = self.half[i] + (self.half[i + 1] - self.half[i]) * t;
            }
        }
        if best_d.is_finite() {
            Some((best_d, best_half))
        } else {
            None
        }
    }
}

/// Smooth 0..=1 ramp used at both leaf tips.
fn envelope(dist: f32, taper: f32) -> f32 {
    let t = (dist / taper).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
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

/// Arc length at each point, starting at 0.
fn arc_lengths(points: &[LeafPoint]) -> Vec<f32> {
    let mut arc = Vec::with_capacity(points.len());
    let mut total = 0.0;
    arc.push(0.0);
    for pair in points.windows(2) {
        total += (pair[1].x - pair[0].x).hypot(pair[1].y - pair[0].y);
        arc.push(total);
    }
    arc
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

/// Paper tooth. Leaf ribbons have no pressure, so the firm-stroke fill is fixed.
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

    /// Horizontal leaf long enough for both tapers and a full belly.
    fn long_leaf() -> Vec<LeafPoint> {
        (0..40)
            .map(|i| LeafPoint {
                x: 20.0 + i as f32 * 4.0,
                y: 40.0,
            })
            .collect()
    }

    /// Counts opaque pixels in one column.
    fn col_width(pixels: &[u8], width: u32, height: u32, col: u32) -> u32 {
        (0..height)
            .filter(|&y| pixels[((y * width + col) * 4 + 3) as usize] > 96)
            .count() as u32
    }

    #[test]
    fn leaf_is_thinner_at_both_ends_than_in_the_belly() {
        let mut pixels = vec![0u8; 200 * 80 * 4];
        let style = leaf_style("classic/willow").unwrap();
        paint_leaf_color(
            &mut pixels,
            200,
            80,
            &long_leaf(),
            22.0,
            [10, 20, 30, 255],
            style,
            None,
        );
        let start = col_width(&pixels, 200, 80, 24);
        let mid = col_width(&pixels, 200, 80, 100);
        let end = col_width(&pixels, 200, 80, 172);
        assert!(mid > start && mid > end, "leaf belly {mid} start {start} end {end}");
        assert!(start > 0 && end > 0, "tips must still leave a point");
    }

    #[test]
    fn leaf_width_ignores_a_pressure_argument_because_paint_has_none() {
        let style = leaf_style("classic/willow").unwrap();
        let mut a = vec![0u8; 200 * 80 * 4];
        let mut b = vec![0u8; 200 * 80 * 4];
        let path = long_leaf();
        paint_leaf_color(&mut a, 200, 80, &path, 18.0, [0, 0, 0, 255], style, None);
        paint_leaf_color(&mut b, 200, 80, &path, 18.0, [0, 0, 0, 255], style, None);
        assert_eq!(a, b);
        assert_eq!(leaf_diameter(style, 18.0), 18.0);
    }

    #[test]
    fn extending_the_path_turns_the_old_tip_into_belly() {
        let style = leaf_style("classic/willow").unwrap();
        let short: Vec<LeafPoint> = (0..12)
            .map(|i| LeafPoint {
                x: 16.0 + i as f32 * 4.0,
                y: 40.0,
            })
            .collect();
        let mut before = vec![0u8; 200 * 80 * 4];
        paint_leaf_color(
            &mut before,
            200,
            80,
            &short,
            20.0,
            [0, 0, 0, 255],
            style,
            None,
        );
        let tip_before = col_width(&before, 200, 80, 56);
        let mut after = vec![0u8; 200 * 80 * 4];
        paint_leaf_color(
            &mut after,
            200,
            80,
            &long_leaf(),
            20.0,
            [0, 0, 0, 255],
            style,
            None,
        );
        let tip_after = col_width(&after, 200, 80, 56);
        assert!(
            tip_after > tip_before,
            "old tip should thicken ({tip_before} -> {tip_after})"
        );
    }

    #[test]
    fn burst_is_not_a_leaf_preset() {
        assert!(!is_leaf_preset("classic/willow-burst"));
        assert!(is_leaf_preset("classic/willow"));
        assert_eq!(
            leaf_diameter(leaf_style("classic/willow-fine").unwrap(), 20.0),
            8.4
        );
    }
}
