// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Axis-aligned line, rectangle, ellipse, and linear gradient stamps. Coordinates are pixel space.

use crate::stamp_disk;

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
    let steps = (length / 0.5).ceil().max(1.0) as i32;
    for step in 0..=steps {
        let t = step as f32 / steps as f32;
        stamp_disk(pixels, width, height, x1 + dx * t, y1 + dy * t, radius, color, erase);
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
    cover(pixels, width, height, color, erase, |cx, cy| {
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
    if rx < 0.5 || ry < 0.5 {
        stamp_disk(pixels, width, height, cx, cy, 0.5, color, erase);
        return;
    }
    let inset = (diameter.max(1.0) * 0.5).max(0.5);
    let inner_rx = (rx - inset).max(0.0);
    let inner_ry = (ry - inset).max(0.0);
    cover(pixels, width, height, color, erase, |px, py| {
        let outer = ellipse_of(px - cx, py - cy, rx, ry);
        if outer > 1.0 {
            return false;
        }
        if filled || inner_rx <= 0.0 || inner_ry <= 0.0 {
            return true;
        }
        ellipse_of(px - cx, py - cy, inner_rx, inner_ry) > 1.0
    });
}

fn ellipse_of(dx: f32, dy: f32, rx: f32, ry: f32) -> f32 {
    (dx / rx) * (dx / rx) + (dy / ry) * (dy / ry)
}

fn cover(
    pixels: &mut [u8],
    width: u32,
    height: u32,
    color: [u8; 4],
    erase: bool,
    hit: impl Fn(f32, f32) -> bool,
) {
    for y in 0..height {
        for x in 0..width {
            let cx = x as f32 + 0.5;
            let cy = y as f32 + 0.5;
            if !hit(cx, cy) {
                continue;
            }
            let index = ((y * width + x) * 4) as usize;
            if erase {
                pixels[index..index + 4].fill(0);
            } else {
                pixels[index..index + 4].copy_from_slice(&color);
            }
        }
    }
}
