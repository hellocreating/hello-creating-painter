// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Build document selection masks from rect, lasso, and magic-wand gestures.

use hcp_document::Document;

/// Tolerance for magic-wand flood fill against the composite (0..=255 per channel).
pub const WAND_TOLERANCE: u8 = 32;

/// Fills an axis-aligned rectangle into a new A8 selection mask (255 = selected).
pub fn mask_from_rect(width: u32, height: u32, x0: f32, y0: f32, x1: f32, y1: f32) -> Vec<u8> {
    let mut mask = vec![0u8; (width * height) as usize];
    let left = x0.min(x1).floor().max(0.0) as u32;
    let right = x0.max(x1).ceil().min(width as f32) as u32;
    let top = y0.min(y1).floor().max(0.0) as u32;
    let bottom = y0.max(y1).ceil().min(height as f32) as u32;
    if left >= right || top >= bottom {
        return mask;
    }
    for y in top..bottom.min(height) {
        for x in left..right.min(width) {
            mask[(y * width + x) as usize] = 255;
        }
    }
    mask
}

/// Fills a closed polygon (even-odd) into a new A8 selection mask.
pub fn mask_from_lasso(width: u32, height: u32, points: &[(f32, f32)]) -> Vec<u8> {
    let mut mask = vec![0u8; (width * height) as usize];
    if points.len() < 3 {
        return mask;
    }
    let mut min_x = width as f32;
    let mut min_y = height as f32;
    let mut max_x = 0.0f32;
    let mut max_y = 0.0f32;
    for &(x, y) in points {
        min_x = min_x.min(x);
        min_y = min_y.min(y);
        max_x = max_x.max(x);
        max_y = max_y.max(y);
    }
    let left = min_x.floor().max(0.0) as u32;
    let right = (max_x.ceil() as u32).min(width);
    let top = min_y.floor().max(0.0) as u32;
    let bottom = (max_y.ceil() as u32).min(height);
    for y in top..bottom {
        for x in left..right {
            if point_in_polygon(x as f32 + 0.5, y as f32 + 0.5, points) {
                mask[(y * width + x) as usize] = 255;
            }
        }
    }
    mask
}

/// Magic-wand: flood-fills `source` under `(x, y)` into a selection mask.
/// `source` is straight RGBA of the current layer or the visible composite.
/// `tolerance` is the largest per-channel distance that still counts as the same colour.
pub fn mask_from_wand(document: &Document, source: &[u8], x: f32, y: f32, tolerance: u8) -> Vec<u8> {
    let width = document.width();
    let height = document.height();
    let mut mask = vec![0u8; (width * height) as usize];
    let px = pixel_index(x, width);
    let py = pixel_index(y, height);
    let start = pixel_of(&source, width, px, py);
    let mut pending = vec![(px, py)];
    let mut seen = vec![false; (width * height) as usize];
    while let Some((cx, cy)) = pending.pop() {
        let key = (cy * width + cx) as usize;
        if seen[key] {
            continue;
        }
        seen[key] = true;
        let color = pixel_of(&source, width, cx, cy);
        if !colors_within(start, color, tolerance) {
            continue;
        }
        mask[key] = 255;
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
    mask
}

/// Even-odd point-in-polygon test.
fn point_in_polygon(x: f32, y: f32, points: &[(f32, f32)]) -> bool {
    let mut inside = false;
    let mut j = points.len() - 1;
    for i in 0..points.len() {
        let (xi, yi) = points[i];
        let (xj, yj) = points[j];
        let intersect = ((yi > y) != (yj > y))
            && (x < (xj - xi) * (y - yi) / (yj - yi + f32::EPSILON) + xi);
        if intersect {
            inside = !inside;
        }
        j = i;
    }
    inside
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_rotated_quad_leaves_out_the_bounding_box_corners() {
        let points = [(10.0, 30.0), (40.0, 10.0), (60.0, 40.0), (30.0, 60.0)];
        let mask = mask_from_lasso(80, 80, &points);
        assert_eq!(mask[(35 * 80 + 35) as usize], 255);
        assert_eq!(mask[(10 * 80 + 12) as usize], 0);
    }

    /// Clicks the magic wand on the left half of a 10×10 document.
    fn wand_left(session: &mut crate::Session) {
        assert!(session.stroke(crate::Sample {
            phase: crate::Phase::Begin,
            x: 0.2,
            y: 0.5,
            pressure: 1.0,
            diameter: 1.0,
            color: [0, 0, 0, 255],
            color2: [0, 0, 0, 255],
            erase: false,
            tool: crate::Tool::SelectWand,
            filled: false,
            dtime: 0.016,
            xtilt: 0.0,
            ytilt: 0.0,
        }));
    }

    /// Lineart wall on the lower layer, then an empty colour layer selected for the wand.
    fn session_with_wall_and_color_layer() -> (crate::Session, String) {
        let mut session = crate::Session::open(10, 10, [255, 255, 255]).unwrap();
        let lineart_id = session.active_id().to_string();
        for phase in [crate::Phase::Begin, crate::Phase::End] {
            assert!(session.stroke(crate::Sample {
                phase,
                x: 0.55,
                y: if phase == crate::Phase::Begin { 0.0 } else { 1.0 },
                pressure: 1.0,
                diameter: 1.5,
                color: [0, 0, 0, 255],
                color2: [0, 0, 0, 255],
                erase: false,
                tool: crate::Tool::Line,
                filled: false,
                dtime: 0.016,
                xtilt: 0.0,
                ytilt: 0.0,
            }));
        }
        session.layer(r#"{"op":"add","name":"上色层"}"#);
        (session, lineart_id)
    }

    #[test]
    fn current_layer_wand_ignores_a_wall_on_another_layer() {
        let (mut session, _) = session_with_wall_and_color_layer();
        wand_left(&mut session);
        let mask = session.selection_mask();
        assert_eq!(mask[5 * 10 + 2], 255);
        assert_eq!(mask[5 * 10 + 8], 255, "current-layer wand must cross another layer's wall");
    }

    #[test]
    fn all_layers_wand_stops_at_a_wall_on_another_visible_layer() {
        let (mut session, _) = session_with_wall_and_color_layer();
        session.set_sample_all_layers(true);
        wand_left(&mut session);
        let mask = session.selection_mask();
        assert_eq!(mask[5 * 10 + 2], 255);
        assert_eq!(mask[5 * 10 + 8], 0, "all-layer wand must stop at another layer's wall");
    }

    #[test]
    fn reference_layer_does_not_override_wand_sample_mode() {
        let (mut session, lineart_id) = session_with_wall_and_color_layer();
        let res = session.layer(&format!(
            r#"{{"op":"reference","id":"{lineart_id}","value":true}}"#
        ));
        assert!(res.contains("\"reference\":true"));
        wand_left(&mut session);
        assert_eq!(session.selection_mask()[5 * 10 + 8], 255);

        let (mut session, lineart_id) = session_with_wall_and_color_layer();
        let res = session.layer(&format!(
            r#"{{"op":"reference","id":"{lineart_id}","value":true}}"#
        ));
        assert!(res.contains("\"reference\":true"));
        session.set_sample_all_layers(true);
        wand_left(&mut session);
        assert_eq!(session.selection_mask()[5 * 10 + 8], 0);
    }

    #[test]
    fn wand_tolerance_keeps_a_near_pixel_and_drops_a_far_one() {
        let mut document = Document::new(3, 1, [0, 0, 0, 255]).unwrap();
        let id = document.active_id().to_string();
        document.poke(&id, 0, 0, [100, 100, 100, 255]);
        document.poke(&id, 1, 0, [120, 100, 100, 255]);
        document.poke(&id, 2, 0, [200, 100, 100, 255]);
        let source = document.composite().bytes;
        let tight = mask_from_wand(&document, &source, 0.1, 0.5, 10);
        assert_eq!(tight[0], 255);
        assert_eq!(tight[1], 0);
        let wide = mask_from_wand(&document, &source, 0.1, 0.5, 30);
        assert_eq!(wide[0], 255);
        assert_eq!(wide[1], 255);
        assert_eq!(wide[2], 0);
    }

    #[test]
    fn wand_preserves_an_enclosed_hole_in_the_outline() {
        let mut document = Document::new(6, 6, [255, 255, 255, 255]).unwrap();
        let id = document.active_id().to_string();
        for y in 1..5 {
            for x in 1..5 {
                document.poke(&id, x, y, [0, 0, 0, 255]);
            }
        }
        let source = document.composite().bytes;
        let mask = mask_from_wand(&document, &source, 0.05, 0.05, 0);
        assert_eq!(mask[0], 255);
        assert_eq!(mask[2 * 6 + 2], 0);
        assert!(document.replace_selection(mask));
        assert_eq!(
            document.selection_outline().expect("outline").len(),
            2,
            "the background and the enclosed black square need separate loops"
        );
    }

    /// Sends a two-sample rectangle gesture to the session.
    fn rect_select(session: &mut crate::Session, x0: f32, y0: f32, x1: f32, y1: f32) {
        for (phase, x, y) in [
            (crate::Phase::Begin, x0, y0),
            (crate::Phase::End, x1, y1),
        ] {
            assert!(session.stroke(crate::Sample {
                phase,
                x,
                y,
                pressure: 1.0,
                diameter: 1.0,
                color: [0, 0, 0, 255],
                color2: [0, 0, 0, 255],
                erase: false,
                tool: crate::Tool::SelectRect,
                filled: false,
                dtime: 0.016,
                xtilt: 0.0,
                ytilt: 0.0,
            }));
        }
    }

    #[test]
    fn lasso_session_commits_the_drawn_polygon_and_its_outline() {
        let mut session = crate::Session::open(10, 10, [255, 255, 255]).unwrap();
        for (phase, x, y) in [
            (crate::Phase::Begin, 0.1, 0.1),
            (crate::Phase::Move, 0.9, 0.1),
            (crate::Phase::Move, 0.1, 0.9),
            (crate::Phase::End, 0.1, 0.9),
        ] {
            assert!(session.stroke(crate::Sample {
                phase,
                x,
                y,
                pressure: 1.0,
                diameter: 1.0,
                color: [0, 0, 0, 255],
                color2: [0, 0, 0, 255],
                erase: false,
                tool: crate::Tool::SelectLasso,
                filled: false,
                dtime: 0.016,
                xtilt: 0.0,
                ytilt: 0.0,
            }));
        }
        let mask = session.selection_mask();
        assert_eq!(mask[2 * 10 + 2], 255, "inside the triangle must be selected");
        assert_eq!(mask[2 * 10 + 8], 0, "the bounding-box corner must stay outside");
        let loops = session.selection_outline().expect("outline");
        assert!(loops[0].len() > 4, "a triangle is not a four-corner rectangle");
        assert!(session.selection_outline_json().contains("\"loops\""));
    }

    #[test]
    fn session_selection_modes_combine_rect_gestures() {
        let mut session = crate::Session::open(10, 10, [255, 255, 255]).unwrap();
        rect_select(&mut session, 0.1, 0.1, 0.3, 0.3);
        assert_eq!(session.selection_mask()[2 * 10 + 2], 255);

        session.set_selection_mode(crate::SelectionMode::Add);
        rect_select(&mut session, 0.5, 0.5, 0.7, 0.7);
        let mask = session.selection_mask();
        assert_eq!(mask[2 * 10 + 2], 255);
        assert_eq!(mask[6 * 10 + 6], 255);

        session.set_selection_mode(crate::SelectionMode::Subtract);
        rect_select(&mut session, 0.1, 0.1, 0.3, 0.3);
        let mask = session.selection_mask();
        assert_eq!(mask[2 * 10 + 2], 0);
        assert_eq!(mask[6 * 10 + 6], 255);
    }
}

fn pixel_index(norm: f32, limit: u32) -> u32 {
    let raw = (norm.clamp(0.0, 1.0) * limit as f32).floor() as i32;
    raw.clamp(0, limit as i32 - 1) as u32
}

fn pixel_of(bytes: &[u8], width: u32, x: u32, y: u32) -> [u8; 4] {
    let at = ((y * width + x) * 4) as usize;
    [bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]]
}

/// True when every channel of `a` and `b` differs by at most `tolerance`.
pub(crate) fn colors_within(a: [u8; 4], b: [u8; 4], tolerance: u8) -> bool {
    for i in 0..4 {
        let diff = (a[i] as i16 - b[i] as i16).unsigned_abs() as u8;
        if diff > tolerance {
            return false;
        }
    }
    true
}
