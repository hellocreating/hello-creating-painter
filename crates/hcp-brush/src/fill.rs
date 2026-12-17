// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Flood fill against the composited frame. The new color is written into the active layer.

use hcp_document::Document;

use crate::selection::colors_within;

/// Fills the connected region whose composited color is within `tolerance` of the pixel under the pointer.
/// `tolerance` is the largest per-channel distance that still counts as the same colour (1..=255).
pub fn flood_fill(document: &mut Document, x: f32, y: f32, color: [u8; 4], tolerance: u8) -> bool {
    let frame = document.composite();
    let width = frame.width;
    let height = frame.height;
    let px = pixel_index(x, width);
    let py = pixel_index(y, height);
    let start = pixel_of(&frame.bytes, width, px, py);
    let tolerance = tolerance.clamp(1, 255);
    let mut pending = vec![(px, py)];
    let mut seen = vec![false; (width * height) as usize];
    let mut paint_at = Vec::new();
    while let Some((cx, cy)) = pending.pop() {
        let key = (cy * width + cx) as usize;
        if seen[key] {
            continue;
        }
        seen[key] = true;
        let pixel = pixel_of(&frame.bytes, width, cx, cy);
        if !colors_within(start, pixel, tolerance) {
            continue;
        }
        if pixel != color {
            paint_at.push(key);
        }
        if cx > 0 {
            pending.push((cx - 1, cy));
        }
        if cx + 1 < width {
            pending.push((cx + 1, cy));
        }
        if cy > 0 {
            pending.push((cx, cy - 1));
        }
        if cy + 1 < height {
            pending.push((cx, cy + 1));
        }
    }
    if paint_at.is_empty() {
        return document.paint(|_, _, _| {});
    }
    document.paint(move |pixels, _, _| {
        for key in paint_at {
            let at = key * 4;
            pixels[at..at + 4].copy_from_slice(&color);
        }
    })
}

fn pixel_index(norm: f32, limit: u32) -> u32 {
    let raw = (norm.clamp(0.0, 1.0) * limit as f32).floor() as i32;
    raw.clamp(0, limit as i32 - 1) as u32
}

fn pixel_of(bytes: &[u8], width: u32, x: u32, y: u32) -> [u8; 4] {
    let at = ((y * width + x) * 4) as usize;
    [bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]]
}
