// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Flood fill against a caller-supplied sample. The new color is written into the active layer.

use hcp_document::Document;

use crate::selection::colors_within;

/// Fills the connected region whose sampled color is within `tolerance` of the pixel under the pointer.
/// `source` is straight RGBA of the chosen sample: the current layer, or the visible composite.
/// `tolerance` is the largest per-channel distance that still counts as the same colour (1..=255).
pub fn flood_fill(
    document: &mut Document,
    x: f32,
    y: f32,
    color: [u8; 4],
    tolerance: u8,
    source: &[u8],
) -> bool {
    let width = document.width();
    let height = document.height();
    let px = pixel_index(x, width);
    let py = pixel_index(y, height);
    let start = pixel_of(source, width, px, py);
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
        let pixel = pixel_of(source, width, cx, cy);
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Phase, Sample, Session, Tool};

    /// Lineart wall on the lower layer, then an empty colour layer selected for filling.
    fn session_with_wall_and_color_layer() -> (Session, String, String) {
        let mut session = Session::open(10, 10, [255, 255, 255]).unwrap();
        let lineart_id = session.active_id().to_string();
        assert!(session.stroke(Sample {
            phase: Phase::Begin,
            x: 0.55,
            y: 0.0,
            pressure: 1.0,
            diameter: 1.5,
            color: [0, 0, 0, 255],
            color2: [0, 0, 0, 255],
            erase: false,
            tool: Tool::Line,
            filled: false,
            dtime: 0.016,
            xtilt: 0.0,
            ytilt: 0.0,
        }));
        assert!(session.stroke(Sample {
            phase: Phase::End,
            x: 0.55,
            y: 1.0,
            pressure: 1.0,
            diameter: 1.5,
            color: [0, 0, 0, 255],
            color2: [0, 0, 0, 255],
            erase: false,
            tool: Tool::Line,
            filled: false,
            dtime: 0.016,
            xtilt: 0.0,
            ytilt: 0.0,
        }));
        session.layer(r#"{"op":"add","name":"上色层"}"#);
        let fill_id = session.active_id().to_string();
        assert_ne!(fill_id, lineart_id);
        (session, lineart_id, fill_id)
    }

    /// Marks the lineart layer as the reference layer. Sampling mode must ignore that flag.
    fn mark_lineart_reference(session: &mut Session, lineart_id: &str) {
        let res = session.layer(&format!(
            r#"{{"op":"reference","id":"{lineart_id}","value":true}}"#
        ));
        assert!(res.contains("\"reference\":true"));
    }

    /// Flood-fills the left side of the colour layer with red.
    fn fill_left(session: &mut Session) {
        assert!(session.stroke(Sample {
            phase: Phase::Begin,
            x: 0.2,
            y: 0.5,
            pressure: 1.0,
            diameter: 1.0,
            color: [255, 0, 0, 255],
            color2: [255, 0, 0, 255],
            erase: false,
            tool: Tool::Fill,
            filled: false,
            dtime: 0.016,
            xtilt: 0.0,
            ytilt: 0.0,
        }));
    }

    #[test]
    fn current_layer_fill_ignores_a_wall_on_another_layer() {
        let (mut session, _, fill_id) = session_with_wall_and_color_layer();
        fill_left(&mut session);
        let fill_rgba = session.layer_rgba(&fill_id).unwrap();
        assert_eq!(pixel_of(&fill_rgba, 10, 2, 5), [255, 0, 0, 255]);
        assert_eq!(
            pixel_of(&fill_rgba, 10, 8, 5),
            [255, 0, 0, 255],
            "current-layer sampling must cross a wall that lives on another layer"
        );
    }

    #[test]
    fn all_layers_fill_stops_at_a_wall_on_another_visible_layer() {
        let (mut session, _, fill_id) = session_with_wall_and_color_layer();
        session.set_sample_all_layers(true);
        fill_left(&mut session);
        let fill_rgba = session.layer_rgba(&fill_id).unwrap();
        assert_eq!(pixel_of(&fill_rgba, 10, 2, 5), [255, 0, 0, 255]);
        assert_eq!(
            pixel_of(&fill_rgba, 10, 8, 5),
            [0, 0, 0, 0],
            "all-layer sampling must stop at a visible wall on another layer"
        );
    }

    #[test]
    fn reference_layer_does_not_override_the_sample_mode() {
        let (mut session, lineart_id, fill_id) = session_with_wall_and_color_layer();
        mark_lineart_reference(&mut session, &lineart_id);
        fill_left(&mut session);
        let current = session.layer_rgba(&fill_id).unwrap();
        assert_eq!(
            pixel_of(&current, 10, 8, 5),
            [255, 0, 0, 255],
            "a reference layer must not bound current-layer sampling"
        );

        let (mut session, lineart_id, fill_id) = session_with_wall_and_color_layer();
        mark_lineart_reference(&mut session, &lineart_id);
        session.set_sample_all_layers(true);
        fill_left(&mut session);
        let all = session.layer_rgba(&fill_id).unwrap();
        assert_eq!(
            pixel_of(&all, 10, 8, 5),
            [0, 0, 0, 0],
            "a reference layer must not change all-layer sampling"
        );
    }
}
