// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Brush session that stamps hokusai `.myb` dabs into an hcp-document layer.
//!
//! Shells pass normalized pointer samples. Shape tools still use hard disks.

#![forbid(unsafe_code)]

mod fill;
mod mypaint_stroke;
mod presets;
mod selection;
mod session;
mod shape;
mod surface;
mod view_cmd;

pub use view_cmd::view_command;

pub use fill::flood_fill;
pub use presets::{load_preset, preset_eats};
pub use session::{layer_command, Phase, Sample, Session, Tool};
pub use shape::{paint_ellipse, paint_line, paint_linear_gradient, paint_rect};
pub use surface::DirtyRect;

/// Covers a disk in a straight-RGBA buffer. `erase` clears alpha inside the disk.
pub fn stamp_disk(
    pixels: &mut [u8],
    width: u32,
    height: u32,
    cx: f32,
    cy: f32,
    radius: f32,
    color: [u8; 4],
    erase: bool,
) {
    if radius <= 0.0 || width == 0 || height == 0 {
        return;
    }
    let r2 = radius * radius;
    let min_x = (cx - radius).floor().max(0.0) as u32;
    let max_x = (cx + radius).ceil().max(0.0) as u32;
    let min_y = (cy - radius).floor().max(0.0) as u32;
    let max_y = (cy + radius).ceil().max(0.0) as u32;
    let max_x = max_x.min(width - 1);
    let max_y = max_y.min(height - 1);
    if min_x > max_x || min_y > max_y {
        return;
    }
    for y in min_y..=max_y {
        for x in min_x..=max_x {
            let dx = (x as f32 + 0.5) - cx;
            let dy = (y as f32 + 0.5) - cy;
            if dx * dx + dy * dy > r2 {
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

#[cfg(test)]
mod tests {
    use super::*;
    use hcp_document::{Document, UndoKind};

    fn tiny() -> Document {
        Document::new(8, 8, [255, 255, 255, 255]).unwrap()
    }

    /// One brush sample helper so tests read like pointer input.
    fn brush_sample(phase: Phase, x: f32, y: f32, dtime: f64) -> Sample {
        Sample {
            phase,
            x,
            y,
            pressure: 1.0,
            diameter: 2.0,
            color: [10, 20, 30, 255],
            color2: [255, 255, 255, 255],
            erase: false,
            tool: Tool::Brush,
            filled: false,
            dtime,
            xtilt: 0.0,
            ytilt: 0.0,
        }
    }

    /// Ink mass of one horizontal stroke, so preset tests can compare shapes.
    fn ink_of(preset: &str, alpha: u8, dtime: f64, xtilt: f32) -> u32 {
        let mut session = Session::open(96, 48, [255, 255, 255]).unwrap();
        assert!(session.set_brush(preset), "{preset}");
        let id = session.active_id().to_string();
        let mut sample = brush_sample(Phase::Begin, 0.15, 0.5, 6.0);
        sample.diameter = 18.0;
        sample.color[3] = alpha;
        sample.dtime = 6.0;
        sample.xtilt = xtilt;
        assert!(session.stroke(sample));
        let mut mv = sample;
        mv.phase = Phase::Move;
        mv.x = 0.85;
        mv.dtime = dtime;
        assert!(session.stroke(mv));
        let mut end = mv;
        end.phase = Phase::End;
        assert!(session.stroke(end));
        session
            .layer_rgba(&id)
            .unwrap()
            .chunks(4)
            .map(|px| px[3] as u32)
            .sum()
    }

    /// Five presets on the same stroke must not collapse to one stamp.
    #[test]
    fn five_presets_leave_different_ink() {
        let pen = ink_of("classic/pen", 255, 0.05, 0.0);
        let pencil = ink_of("classic/pencil", 255, 0.05, 0.0);
        let marker = ink_of("classic/marker", 255, 0.05, 0.0);
        let calligraphy = ink_of("classic/calligraphy", 255, 0.05, 0.0);
        let tilt = ink_of("classic/tilt", 255, 0.05, 0.9);
        let values = [pen, pencil, marker, calligraphy, tilt];
        assert!(values.iter().all(|ink| *ink > 0), "{values:?}");
        let mut unique = values.to_vec();
        unique.sort_unstable();
        unique.dedup();
        assert!(
            unique.len() >= 4,
            "presets should not paint the same mask: {values:?}"
        );
    }

    /// The opacity lane scales coverage; a low alpha leaves less ink.
    #[test]
    fn opacity_changes_ink_mass() {
        let solid = ink_of("classic/pen", 255, 0.05, 0.0);
        let thin = ink_of("classic/pen", 40, 0.05, 0.0);
        assert!(thin < solid / 2, "solid {solid} thin {thin}");
    }

    /// Soft eraser lowers the hardness base the next dab will use.
    #[test]
    fn soft_eraser_lowers_hardness() {
        let mut session = Session::open(32, 32, [255, 255, 255]).unwrap();
        assert!(session.set_brush("classic/eraser-soft"));
        let mut sample = brush_sample(Phase::Begin, 0.4, 0.5, 6.0);
        sample.erase = true;
        sample.tool = Tool::Eraser;
        assert!(session.stroke(sample));
        assert!((session.brush_hardness() - 0.2).abs() < 0.01);
        assert!(session.set_brush("classic/eraser"));
        sample.phase = Phase::Move;
        sample.x = 0.7;
        sample.dtime = 0.02;
        assert!(session.stroke(sample));
        assert!((session.brush_hardness() - 1.0).abs() < 0.01);
    }

    #[test]
    fn brush_stroke_covers_the_pixel_under_the_tip() {
        let mut session = Session::open(128, 128, [255, 255, 255]).unwrap();
        let id = session.active_id().to_string();
        // One tap plus a short drag; hokusai only lays a dab once the pointer
        // travels one dab spacing, so a zero-length press paints nothing.
        assert!(session.stroke(brush_sample(Phase::Begin, 0.50, 0.50, 6.0)));
        assert!(session.stroke(brush_sample(Phase::Move, 0.58, 0.50, 0.016)));
        assert!(session.stroke(brush_sample(Phase::End, 0.58, 0.50, 0.016)));
        let layer = session.layer_rgba(&id).expect("layer");
        let mid = ((64usize * 128) + 64) * 4;
        assert!(layer[mid + 3] > 0, "dab must land on the dragged band");
        assert!(session.undo());
        assert_eq!(session.layer_rgba(&id).expect("layer after undo")[mid + 3], 0);
    }

    #[test]
    fn eraser_stroke_clears_painted_pixels() {
        let mut session = Session::open(128, 128, [255, 255, 255]).unwrap();
        let id = session.active_id().to_string();
        // Thick enough that the middle of the band is fully covered: a thin
        // brush only reaches partial coverage on any given pixel, so asserting
        // an exact zero there would be asserting the antialiasing.
        let thick = |phase: Phase, x: f32, dtime: f64| {
            let mut sample = brush_sample(phase, x, 0.50, dtime);
            sample.diameter = 24.0;
            sample
        };
        assert!(session.stroke(thick(Phase::Begin, 0.40, 6.0)));
        assert!(session.stroke(thick(Phase::Move, 0.60, 0.016)));
        assert!(session.stroke(thick(Phase::End, 0.60, 0.016)));
        let mid = ((64usize * 128) + 64) * 4;
        assert_eq!(session.layer_rgba(&id).unwrap()[mid + 3], 255);

        let mut erase = thick(Phase::Begin, 0.40, 6.0);
        erase.erase = true;
        erase.tool = Tool::Eraser;
        assert!(session.stroke(erase));
        // Follow-up samples must carry a real frame delta, not the begin's 6s
        // reset value, or hokusai treats each one as a fresh stroke start.
        let mut erase_move = erase;
        erase_move.phase = Phase::Move;
        erase_move.x = 0.60;
        erase_move.dtime = 0.016;
        assert!(session.stroke(erase_move));
        let mut erase_end = erase;
        erase_end.phase = Phase::End;
        erase_end.x = 0.60;
        erase_end.dtime = 0.016;
        assert!(session.stroke(erase_end));
        assert_eq!(session.layer_rgba(&id).unwrap()[mid + 3], 0);
        assert!(session.undo());
        assert!(session.layer_rgba(&id).unwrap()[mid + 3] > 0);
    }

    /// A small dab must produce a small undo step: the whole point of the
    /// rectangle model is that undo memory scales with stroke coverage instead
    /// of canvas area.
    #[test]
    fn undo_step_covers_only_the_stroke_rectangle() {
        let (w, h) = (1024u32, 1024u32);
        let mut session = Session::open(w, h, [255, 255, 255]).unwrap();
        let mut sample = brush_sample(Phase::Begin, 0.50, 0.50, 6.0);
        sample.diameter = 16.0;
        assert!(session.stroke(sample));
        // A move is required: hokusai only lays a dab once the pointer travels
        // one dab spacing, so a press-release in place paints nothing.
        let mut mv = sample;
        mv.phase = Phase::Move;
        mv.x = 0.53;
        mv.dtime = 0.016;
        assert!(session.stroke(mv));
        let mut end = sample;
        end.phase = Phase::End;
        end.x = 0.53;
        end.dtime = 0.016;
        assert!(session.stroke(end));

        let (rect, bytes) = session.undo_step_stats();
        let (x, y, rect_w, rect_h) = rect.expect("a rectangle undo step");
        assert!(x + rect_w <= w && y + rect_h <= h);
        let rect_bytes = (rect_w as usize) * (rect_h as usize) * 4;
        let layer_bytes = (w as usize) * (h as usize) * 4;
        assert_eq!(bytes, rect_bytes, "undo step must hold exactly the rectangle");
        assert!(
            rect_bytes * 8 < layer_bytes,
            "a 16 px dab must cost far less than a whole {w}x{h} layer ({rect_bytes} vs {layer_bytes})"
        );
        assert!(session.undo());
    }

    /// Opening a flattened v0 composite must leave a usable document: the layer
    /// list intact, a composited frame, and strokes that still report dirty rects.
    #[test]
    fn v0_composite_open_then_paint_works() {
        let (w, h) = (1920u32, 1080u32);
        let mut session = Session::open(w, h, [255, 255, 255]).unwrap();
        let rgba = vec![200u8; (w as usize) * (h as usize) * 4];
        assert!(session.load_rgba(&rgba), "composite load must succeed");

        let list = session.layer(r#"{"op":"list"}"#);
        assert!(list.contains("\"ok\":true"), "layer list must succeed: {list}");
        assert!(list.contains("\"id\""), "at least one layer row: {list}");

        assert_eq!(session.frame_rect(0, 0, 8, 8).len(), 8 * 8 * 4);

        assert!(session.stroke(brush_sample(Phase::Begin, 0.30, 0.50, 6.0)));
        assert!(session.stroke(brush_sample(Phase::Move, 0.60, 0.50, 0.016)));
        assert!(session.stroke(brush_sample(Phase::End, 0.60, 0.50, 0.016)));
        let rects = session.take_dirty_rects();
        assert!(!rects.is_empty(), "stroke after a v0 load must dirty rectangles");
    }

    /// Pen-down must share the stroke base with the tile surface instead of
    /// cloning the whole layer a second time (a 4096² canvas is 64 MB a copy).
    #[test]
    fn pen_down_shares_stroke_base_instead_of_copying_twice() {
        let mut session = Session::open(1024, 1024, [255, 255, 255]).unwrap();
        assert!(session.stroke(brush_sample(Phase::Begin, 0.5, 0.5, 6.0)));
        assert_eq!(
            session.stroke_base_sharing(),
            2,
            "document stroke base and tile surface must share one buffer"
        );
        assert!(session.stroke(brush_sample(Phase::Cancel, 0.5, 0.5, 0.016)));
        assert_eq!(session.stroke_base_sharing(), 0);
    }

    /// A brush stroke inside a mask must report dirty rectangles, otherwise the
    /// shell never repaints and mask painting looks broken.
    #[test]
    fn mask_stroke_reports_dirty_rectangles() {
        let mut session = Session::open(128, 128, [255, 255, 255]).unwrap();
        let id = session.active_id().to_string();
        session.layer(&format!(r#"{{"op":"mask","id":"{id}","value":true}}"#));
        session.layer(r#"{"op":"maskEditing","value":true}"#);
        assert!(session.stroke(brush_sample(Phase::Begin, 0.40, 0.50, 6.0)));
        assert!(session.stroke(brush_sample(Phase::Move, 0.60, 0.50, 0.016)));
        assert!(session.stroke(brush_sample(Phase::End, 0.60, 0.50, 0.016)));
        let rects = session.take_dirty_rects();
        assert!(!rects.is_empty(), "mask strokes must dirty a rectangle");
        assert!(rects.iter().any(|rect| !rect.is_empty()));
    }

    #[test]
    fn flood_fill_stops_at_a_different_color() {
        let mut document = tiny();
        let id = document.active_id().to_string();
        document.poke(&id, 0, 0, [0, 0, 255, 255]);
        assert!(document.begin_stroke());
        assert!(flood_fill(&mut document, 0.5, 0.1, [255, 0, 0, 255], 1));
        document.end_stroke();
        assert_eq!(document.layer_pixel(&id, 0, 0), Some([0, 0, 255, 255]));
        assert_eq!(document.layer_pixel(&id, 1, 0), Some([255, 0, 0, 255]));
        assert_eq!(document.layer_pixel(&id, 7, 7), Some([255, 0, 0, 255]));
    }

    #[test]
    fn flood_fill_tolerance_includes_a_near_color() {
        let mut document = tiny();
        let id = document.active_id().to_string();
        document.poke(&id, 1, 0, [235, 235, 235, 255]);
        document.poke(&id, 2, 0, [0, 0, 255, 255]);
        assert!(document.begin_stroke());
        assert!(flood_fill(&mut document, 0.01, 0.1, [255, 0, 0, 255], 30));
        document.end_stroke();
        assert_eq!(document.layer_pixel(&id, 0, 0), Some([255, 0, 0, 255]));
        assert_eq!(document.layer_pixel(&id, 1, 0), Some([255, 0, 0, 255]));
        assert_eq!(document.layer_pixel(&id, 2, 0), Some([0, 0, 255, 255]));
    }

    #[test]
    fn line_covers_the_row_under_the_segment() {
        let mut document = tiny();
        let id = document.active_id().to_string();
        assert!(document.begin_stroke());
        document.paint(|pixels, width, height| {
            paint_line(pixels, width, height, 0.5, 3.5, 7.5, 3.5, 1.0, [9, 8, 7, 255], false);
        });
        document.end_stroke();
        assert_eq!(document.layer_pixel(&id, 4, 3), Some([9, 8, 7, 255]));
        assert_eq!(document.layer_pixel(&id, 4, 1), Some([0, 0, 0, 0]));
    }

    #[test]
    fn locked_layer_refuses_the_stroke() {
        let mut session = Session::open(8, 8, [255, 255, 255]).unwrap();
        let id = session.active_id().to_string();
        session.layer(&format!(r#"{{"op":"lock","id":"{id}","value":true}}"#));
        assert!(!session.stroke(brush_sample(Phase::Begin, 0.5, 0.5, 6.0)));
        let layer = session.layer_rgba(&id).expect("layer");
        assert_eq!(layer[((4 * 8) + 4) * 4 + 3], 0);
    }

    /// Same pointer sequence must leave stable coverage (cross-target fixture).
    #[test]
    fn spaced_stroke_fixture_is_deterministic() {
        let run = || {
            let mut session = Session::open(128, 128, [255, 255, 255]).unwrap();
            let sample = |phase: Phase, x: f32, y: f32, dtime: f64| Sample {
                phase,
                x,
                y,
                pressure: 0.85,
                diameter: 14.0,
                color: [40, 80, 160, 255],
                color2: [255, 255, 255, 255],
                erase: false,
                tool: Tool::Brush,
                filled: false,
                dtime,
                xtilt: 0.0,
                ytilt: 0.0,
            };
            assert!(session.stroke(sample(Phase::Begin, 0.15, 0.5, 6.0)));
            assert!(session.stroke(sample(Phase::Move, 0.85, 0.5, 0.02)));
            assert!(session.stroke(sample(Phase::End, 0.85, 0.5, 0.02)));
            let _ = session.take_dirty_rect();
            session.snapshot_active_layer().expect("layer")
        };
        let a = run();
        let b = run();
        assert_eq!(a, b, "identical samples must yield identical layer RGBA");
        let mid = ((64u32 * 128 + 64) * 4) as usize;
        assert!(a[mid + 3] > 0, "gap-filled stroke should cover the mid-point");
    }

    #[test]
    fn hokusai_session_stroke_writes_layer_pixels() {
        let mut session = Session::open(64, 64, [255, 255, 255]).unwrap();
        let sample = |phase: Phase, x: f32, dtime: f64| Sample {
            phase,
            x,
            y: 0.5,
            pressure: 1.0,
            diameter: 20.0,
            color: [30, 60, 200, 255],
            color2: [255, 255, 255, 255],
            erase: false,
            tool: Tool::Brush,
            filled: false,
            dtime,
            xtilt: 0.0,
            ytilt: 0.0,
        };
        assert!(session.stroke(sample(Phase::Begin, 0.2, 6.0)));
        assert!(session.stroke(sample(Phase::Move, 0.8, 0.016)));
        assert!(session.stroke(sample(Phase::End, 0.8, 0.016)));
        let layer = session.snapshot_active_layer().expect("layer after stroke");
        let mid = ((32u32 * 64 + 32) * 4) as usize;
        assert!(layer[mid + 3] > 0, "center dab should leave coverage");
        assert!(layer[mid] < 200 || layer[mid + 2] > 100, "paint should tint toward brush blue");
        assert!(session.undo());
        let cleared = session.snapshot_active_layer().expect("layer after undo");
        assert_eq!(cleared[mid + 3], 0);
    }

    /// Large-canvas stroke uses stroke-base seed (no intermediate paint `to_vec`).
    #[test]
    fn large_canvas_brush_begin_and_undo() {
        let mut session = Session::open(1640, 1640, [255, 255, 255]).unwrap();
        let sample = |phase: Phase, x: f32, dtime: f64| Sample {
            phase,
            x,
            y: 0.5,
            pressure: 1.0,
            diameter: 24.0,
            color: [200, 40, 40, 255],
            color2: [255, 255, 255, 255],
            erase: false,
            tool: Tool::Brush,
            filled: false,
            dtime,
            xtilt: 0.0,
            ytilt: 0.0,
        };
        assert!(session.stroke(sample(Phase::Begin, 0.45, 6.0)));
        assert!(session.stroke(sample(Phase::Move, 0.55, 0.016)));
        assert!(session.stroke(sample(Phase::End, 0.55, 0.016)));
        assert!(session.undo());
    }

    /// Eyedropper samples through `composite_rect` after a committed dab.
    #[test]
    fn eyedropper_picks_painted_pixel() {
        let mut session = Session::open(32, 32, [255, 255, 255]).unwrap();
        let paint = |phase: Phase, x: f32, dtime: f64| Sample {
            phase,
            x,
            y: 0.5,
            pressure: 1.0,
            diameter: 12.0,
            color: [10, 20, 30, 255],
            color2: [255, 255, 255, 255],
            erase: false,
            tool: Tool::Brush,
            filled: false,
            dtime,
            xtilt: 0.0,
            ytilt: 0.0,
        };
        assert!(session.stroke(paint(Phase::Begin, 0.4, 6.0)));
        assert!(session.stroke(paint(Phase::Move, 0.6, 0.016)));
        assert!(session.stroke(paint(Phase::End, 0.6, 0.016)));
        let pick = Sample {
            phase: Phase::Begin,
            x: 0.5,
            y: 0.5,
            pressure: 1.0,
            diameter: 1.0,
            color: [0, 0, 0, 255],
            color2: [255, 255, 255, 255],
            erase: false,
            tool: Tool::Eyedropper,
            filled: false,
            dtime: 0.0,
            xtilt: 0.0,
            ytilt: 0.0,
        };
        assert!(session.stroke(pick));
        let color = session.picked_color().expect("picked");
        assert!(color[3] > 0, "eyedropper should see coverage");
    }

    /// Linear gradient mid-pixel is halfway between the two endpoint colors.
    #[test]
    fn linear_gradient_midpoint_lerps() {
        let mut pixels = vec![0u8; 8 * 1 * 4];
        paint_linear_gradient(
            &mut pixels,
            8,
            1,
            0.5,
            0.5,
            7.5,
            0.5,
            [0, 0, 0, 255],
            [254, 0, 0, 255],
        );
        // Pixel 3.5 is t=(3.5-0.5)/7 ≈ 0.429 → red ≈ 109.
        let mid = 3 * 4;
        assert!((pixels[mid] as i32 - 109).abs() <= 2, "mid red ≈ 109, got {}", pixels[mid]);
        assert_eq!(pixels[mid + 3], 255);
        assert_eq!(&pixels[0..4], &[0, 0, 0, 255]);
        assert_eq!(&pixels[7 * 4..8 * 4], &[254, 0, 0, 255]);
    }

    /// Session gradient stroke writes interpolated pixels on the active layer.
    #[test]
    fn session_gradient_writes_mid_color() {
        let mut session = Session::open(8, 1, [255, 255, 255]).unwrap();
        let sample = |phase: Phase, x: f32| Sample {
            phase,
            x,
            y: 0.5,
            pressure: 1.0,
            diameter: 1.0,
            color: [0, 0, 255, 255],
            color2: [255, 0, 0, 255],
            erase: false,
            tool: Tool::Gradient,
            filled: false,
            dtime: 0.0,
            xtilt: 0.0,
            ytilt: 0.0,
        };
        assert!(session.stroke(sample(Phase::Begin, 0.0)));
        assert!(session.stroke(sample(Phase::End, 1.0)));
        let layer = session.snapshot_active_layer().expect("layer");
        let mid = 3 * 4;
        assert!((layer[mid] as i32 - 127).abs() <= 20, "mid red ≈ half, got {}", layer[mid]);
        assert!((layer[mid + 2] as i32 - 127).abs() <= 20, "mid blue ≈ half, got {}", layer[mid + 2]);
    }
}

#[cfg(test)]
mod pressure {
    use super::*;

    /// Paints a horizontal band at `pressure` and returns the widest row of
    /// pixels above 50% alpha, in pixels.
    fn band_width(pressure: f32) -> usize {
        let mut session = Session::open(256, 256, [255, 255, 255]).unwrap();
        let make = |phase: Phase, x: f32, dtime: f64| Sample {
            phase, x, y: 0.5, pressure, diameter: 30.0,
            color: [0, 0, 0, 255], color2: [0, 0, 0, 255],
            erase: false, tool: Tool::Brush, filled: false, dtime, xtilt: 0.0, ytilt: 0.0,
        };
        session.stroke(make(Phase::Begin, 0.30, 6.0));
        session.stroke(make(Phase::Move, 0.70, 0.016));
        session.stroke(make(Phase::End, 0.70, 0.016));
        let id = session.active_id().to_string();
        let layer = session.layer_rgba(&id).expect("layer");
        let col = 128usize;
        (0..256usize)
            .filter(|y| layer[(y * 256 + col) * 4 + 3] > 128)
            .count()
    }

    /// Pressure must change the stroke: a light press is visibly thinner than a
    /// full one, and the width grows monotonically in between.
    #[test]
    fn pressure_changes_stroke_width() {
        let light = band_width(0.05);
        let half = band_width(0.5);
        let full = band_width(1.0);
        assert!(light > 0, "a light press still paints");
        assert!(light < half, "0.05 must be thinner than 0.5 ({light} vs {half})");
        assert!(half < full, "0.5 must be thinner than 1.0 ({half} vs {full})");
        assert!(
            (full as i32 - 30).abs() <= 6,
            "full pressure should paint the dock diameter (30 px), got {full}"
        );
    }
}
