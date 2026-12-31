// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

//! Bounded line, rectangle, rotated-quad, ellipse, and linear gradient stamps. Coordinates are pixel space.

use crate::stamp_disk;
use crate::surface::DirtyRect;

/// Fills the layer with a linear gradient from `(x1,y1)` color `from` to `(x2,y2)` color `to`.
///
/// Pixels before the start get `from`; past the end get `to`. Midpoints lerp channels.
pub fn paint_linear_gradient(
    pixels: &mut [u8],
    width: u32,
    height: u32,
    x1: f32,
    y1: f32,
    x2: f32,
    y2: f32,
    from: [u8; 4],
    to: [u8; 4],
) {
    let dx = x2 - x1;
    let dy = y2 - y1;
    let len2 = dx * dx + dy * dy;
    if len2 < 1e-6 {
        for chunk in pixels.chunks_exact_mut(4) {
            chunk.copy_from_slice(&from);
        }
        return;
    }
    for y in 0..height {
        for x in 0..width {
            let cx = x as f32 + 0.5;
            let cy = y as f32 + 0.5;
            let t = ((cx - x1) * dx + (cy - y1) * dy) / len2;
            let t = t.clamp(0.0, 1.0);
            let index = ((y * width + x) * 4) as usize;
            pixels[index] = lerp_u8(from[0], to[0], t);
            pixels[index + 1] = lerp_u8(from[1], to[1], t);
            pixels[index + 2] = lerp_u8(from[2], to[2], t);
            pixels[index + 3] = lerp_u8(from[3], to[3], t);
        }
    }
}

fn lerp_u8(a: u8, b: u8, t: f32) -> u8 {
    (a as f32 + (b as f32 - a as f32) * t).round().clamp(0.0, 255.0) as u8
}

/// Stamps a hard line. `diameter` is the stroke width in pixels.
pub fn paint_line(
    pixels: &mut [u8],
    width: u32,
    height: u32,
    x1: f32,
    y1: f32,
    x2: f32,
    y2: f32,
    diameter: f32,
    color: [u8; 4],
    erase: bool,
) {
    let radius = (diameter.max(1.0) * 0.5).max(0.5);
    let dx = x2 - x1;
    let dy = y2 - y1;
    let length = (dx * dx + dy * dy).sqrt();
    if length < 0.25 {
        stamp_disk(pixels, width, height, x1, y1, radius, color, erase);
        return;
    }
    let bounds = clip_bounds(
        x1.min(x2) - radius,
        y1.min(y2) - radius,
        x1.max(x2) + radius,
        y1.max(y2) + radius,
        width,
        height,
    );
    let len2 = dx * dx + dy * dy;
    let r2 = radius * radius;
    if bounds.is_empty() {
        return;
    }
    let x_end = bounds.x + bounds.width;
    let y_end = bounds.y + bounds.height;
    let abs_dx = dx.abs();
    let inv_len = 1.0 / length;
    for y in bounds.y..y_end {
        let py = y as f32 + 0.5;
        // Horizontal corridor intersecting the infinite capsule strip around `(x1,y1)-(x2,y2)`:
        let (row_x0, row_x1) = if abs_dx > 1.0 {
            let center_x = x1 + (py - y1) * (dx / dy.abs().max(1.0e-3)) * dy.signum();
            if dy.abs() > 1.0 {
                let half_span = (radius * length / dy.abs()) + radius + 2.0;
                let sx = ((center_x - half_span).floor().max(bounds.x as f32) as u32).min(x_end);
                let ex = (((center_x + half_span).ceil() + 1.0).max(bounds.x as f32) as u32).min(x_end);
                (sx, ex)
            } else {
                (bounds.x, x_end)
            }
        } else {
            let _ = inv_len;
            (bounds.x, x_end)
        };
        let row_base = (y * width) as usize;
        for x in row_x0..row_x1 {
            let px = x as f32 + 0.5;
            let t = (((px - x1) * dx + (py - y1) * dy) / len2).clamp(0.0, 1.0);
            let qx = x1 + dx * t;
            let qy = y1 + dy * t;
            let dist2 = (px - qx) * (px - qx) + (py - qy) * (py - qy);
            if dist2 <= r2 {
                let index = (row_base + x as usize) * 4;
                if erase {
                    pixels[index..index + 4].fill(0);
                } else {
                    pixels[index..index + 4].copy_from_slice(&color);
                }
            }
        }
    }
}

/// Paints an axis-aligned rectangle. `filled` covers the interior; otherwise only the rim.
pub fn paint_rect(
    pixels: &mut [u8],
    width: u32,
    height: u32,
    x1: f32,
    y1: f32,
    x2: f32,
    y2: f32,
    diameter: f32,
    color: [u8; 4],
    filled: bool,
    erase: bool,
) {
    let left = x1.min(x2);
    let right = x1.max(x2);
    let top = y1.min(y2);
    let bottom = y1.max(y2);
    let inset = (diameter.max(1.0) * 0.5).max(0.5);
    let bounds = clip_bounds(left, top, right, bottom, width, height);
    cover_bounded(pixels, width, height, bounds, color, erase, |cx, cy| {
        let inside = cx >= left && cx <= right && cy >= top && cy <= bottom;
        if !inside {
            return false;
        }
        if filled {
            return true;
        }
        let inner = cx >= left + inset && cx <= right - inset && cy >= top + inset && cy <= bottom - inset;
        !inner
    });
}

/// Paints an arbitrary convex/concave quad or polygon (used by rotated rectangles and quad edits).
/// When `filled` is true, fills the interior cleanly; otherwise strokes the perimeter edges.
pub fn paint_polygon(
    pixels: &mut [u8],
    width: u32,
    height: u32,
    corners: &[(f32, f32)],
    diameter: f32,
    color: [u8; 4],
    filled: bool,
    erase: bool,
) {
    if corners.is_empty() {
        return;
    }
    if corners.len() == 1 {
        let r = (diameter.max(1.0) * 0.5).max(0.5);
        stamp_disk(pixels, width, height, corners[0].0, corners[0].1, r, color, erase);
        return;
    }
    if !filled {
        for i in 0..corners.len() {
            let a = corners[i];
            let b = corners[(i + 1) % corners.len()];
            paint_line(pixels, width, height, a.0, a.1, b.0, b.1, diameter, color, erase);
        }
        return;
    }
    let mut min_x = f32::MAX;
    let mut min_y = f32::MAX;
    let mut max_x = f32::MIN;
    let mut max_y = f32::MIN;
    for &(x, y) in corners {
        min_x = min_x.min(x);
        min_y = min_y.min(y);
        max_x = max_x.max(x);
        max_y = max_y.max(y);
    }
    let bounds = clip_bounds(min_x, min_y, max_x, max_y, width, height);
    if bounds.is_empty() {
        return;
    }
    let n = corners.len();
    let mut xs = [0.0f32; 16];
    let x_end = bounds.x + bounds.width;
    let y_end = bounds.y + bounds.height;
    for y in bounds.y..y_end {
        let cy = y as f32 + 0.5;
        let mut count = 0usize;
        let mut j = n - 1;
        for i in 0..n {
            let (xi, yi) = corners[i];
            let (xj, yj) = corners[j];
            if (yi > cy) != (yj > cy) && count < xs.len() {
                xs[count] = xi + (xj - xi) * (cy - yi) / (yj - yi);
                count += 1;
            }
            j = i;
        }
        if count < 2 {
            continue;
        }
        xs[..count].sort_unstable_by(|a, b| a.total_cmp(b));
        let row_base = (y * width) as usize;
        let mut k = 0;
        while k + 1 < count {
            let left = xs[k];
            let right = xs[k + 1];
            let start_x = ((left - 0.5).ceil().max(bounds.x as f32) as u32).min(x_end);
            let end_x = (((right - 0.5).floor() + 1.0).max(bounds.x as f32) as u32).min(x_end);
            if start_x < end_x {
                let row_slice = &mut pixels[(row_base + start_x as usize) * 4..(row_base + end_x as usize) * 4];
                if erase {
                    row_slice.fill(0);
                } else {
                    for px in row_slice.chunks_exact_mut(4) {
                        px.copy_from_slice(&color);
                    }
                }
            }
            k += 2;
        }
    }
}

/// Paints an axis-aligned ellipse inscribed in the drag rectangle.
pub fn paint_ellipse(
    pixels: &mut [u8],
    width: u32,
    height: u32,
    x1: f32,
    y1: f32,
    x2: f32,
    y2: f32,
    diameter: f32,
    color: [u8; 4],
    filled: bool,
    erase: bool,
) {
    let cx = (x1 + x2) * 0.5;
    let cy = (y1 + y2) * 0.5;
    let rx = (x2 - x1).abs() * 0.5;
    let ry = (y2 - y1).abs() * 0.5;
    paint_rotated_ellipse(pixels, width, height, cx, cy, rx, ry, 0.0, diameter, color, filled, erase);
}

/// Paints a rotated ellipse centered at `(cx, cy)` with semi-axes `(rx, ry)` and angle `rot` radians.
#[allow(clippy::too_many_arguments)]
pub fn paint_rotated_ellipse(
    pixels: &mut [u8],
    width: u32,
    height: u32,
    cx: f32,
    cy: f32,
    rx: f32,
    ry: f32,
    rot: f32,
    diameter: f32,
    color: [u8; 4],
    filled: bool,
    erase: bool,
) {
    if rx < 0.5 || ry < 0.5 {
        stamp_disk(pixels, width, height, cx, cy, 0.5, color, erase);
        return;
    }
    let inset = (diameter.max(1.0) * 0.5).max(0.5);
    let inner_rx = (rx - inset).max(0.0);
    let inner_ry = (ry - inset).max(0.0);
    let cos_r = rot.cos();
    let sin_r = rot.sin();
    let ext_x = (rx * cos_r).hypot(ry * sin_r) + 1.0;
    let ext_y = (rx * sin_r).hypot(ry * cos_r) + 1.0;
    let bounds = clip_bounds(cx - ext_x, cy - ext_y, cx + ext_x, cy + ext_y, width, height);
    if bounds.is_empty() {
        return;
    }
    let inv_rx2 = 1.0 / (rx * rx);
    let inv_ry2 = 1.0 / (ry * ry);
    let a = cos_r * cos_r * inv_rx2 + sin_r * sin_r * inv_ry2;
    let b_half = cos_r * sin_r * (inv_rx2 - inv_ry2);
    let c = sin_r * sin_r * inv_rx2 + cos_r * cos_r * inv_ry2;
    if a <= 1.0e-12 {
        return;
    }
    let has_hole = !filled && inner_rx > 0.0 && inner_ry > 0.0;
    let (ia, ib_half, ic) = if has_hole {
        let irx2 = 1.0 / (inner_rx * inner_rx);
        let iry2 = 1.0 / (inner_ry * inner_ry);
        (
            cos_r * cos_r * irx2 + sin_r * sin_r * iry2,
            cos_r * sin_r * (irx2 - iry2),
            sin_r * sin_r * irx2 + cos_r * cos_r * iry2,
        )
    } else {
        (0.0, 0.0, 0.0)
    };
    let x_end = bounds.x + bounds.width;
    let y_end = bounds.y + bounds.height;
    let fill_span = |row_pixels: &mut [u8], sx: u32, ex: u32| {
        if sx >= ex {
            return;
        }
        let slice = &mut row_pixels[(sx as usize) * 4..(ex as usize) * 4];
        if erase {
            slice.fill(0);
        } else {
            for px in slice.chunks_exact_mut(4) {
                px.copy_from_slice(&color);
            }
        }
    };
    for y in bounds.y..y_end {
        let dy = (y as f32 + 0.5) - cy;
        let disc = b_half * b_half * dy * dy - a * (c * dy * dy - 1.0);
        if disc < 0.0 {
            continue;
        }
        let root = disc.sqrt();
        let ox0 = cx + (-b_half * dy - root) / a;
        let ox1 = cx + (-b_half * dy + root) / a;
        let start_x = ((ox0 - 0.5).ceil().max(bounds.x as f32) as u32).min(x_end);
        let end_x = (((ox1 - 0.5).floor() + 1.0).max(bounds.x as f32) as u32).min(x_end);
        if start_x >= end_x {
            continue;
        }
        let row_base = (y * width) as usize;
        let row_pixels = &mut pixels[row_base * 4..(row_base + width as usize) * 4];
        if has_hole && ia > 1.0e-12 {
            let idisc = ib_half * ib_half * dy * dy - ia * (ic * dy * dy - 1.0);
            if idisc > 0.0 {
                let iroot = idisc.sqrt();
                let ix0 = cx + (-ib_half * dy - iroot) / ia;
                let ix1 = cx + (-ib_half * dy + iroot) / ia;
                // Hole is strictly `inner <= 1.0`, so pixels inside hole satisfy `ix0 <= x + 0.5 <= ix1`.
                let hole_start = ((ix0 - 0.5).ceil().max(start_x as f32) as u32).min(end_x);
                let hole_end = (((ix1 - 0.5).floor() + 1.0).max(start_x as f32) as u32).min(end_x);
                fill_span(row_pixels, start_x, hole_start);
                fill_span(row_pixels, hole_end, end_x);
                continue;
            }
        }
        fill_span(row_pixels, start_x, end_x);
    }
}

fn clip_bounds(min_x: f32, min_y: f32, max_x: f32, max_y: f32, width: u32, height: u32) -> DirtyRect {
    if width == 0 || height == 0 {
        return DirtyRect { x: 0, y: 0, width: 0, height: 0 };
    }
    let x0 = (min_x.floor() - 1.0).max(0.0) as u32;
    let y0 = (min_y.floor() - 1.0).max(0.0) as u32;
    let x1 = ((max_x.ceil() + 1.0).max(0.0) as u32).min(width);
    let y1 = ((max_y.ceil() + 1.0).max(0.0) as u32).min(height);
    if x0 >= x1 || y0 >= y1 {
        return DirtyRect { x: 0, y: 0, width: 0, height: 0 };
    }
    DirtyRect {
        x: x0,
        y: y0,
        width: x1 - x0,
        height: y1 - y0,
    }
}

fn cover_bounded(
    pixels: &mut [u8],
    width: u32,
    _height: u32,
    bounds: DirtyRect,
    color: [u8; 4],
    erase: bool,
    hit: impl Fn(f32, f32) -> bool,
) {
    if bounds.is_empty() {
        return;
    }
    let x_end = bounds.x + bounds.width;
    let y_end = bounds.y + bounds.height;
    for y in bounds.y..y_end {
        let cy = y as f32 + 0.5;
        let row_base = (y * width) as usize;
        for x in bounds.x..x_end {
            let cx = x as f32 + 0.5;
            if !hit(cx, cy) {
                continue;
            }
            let index = (row_base + x as usize) * 4;
            if erase {
                pixels[index..index + 4].fill(0);
            } else {
                pixels[index..index + 4].copy_from_slice(&color);
            }
        }
    }
}

