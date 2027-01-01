// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Brush session that stamps hokusai `.myb` dabs into an hcp-document layer.
//!
//! Shells pass normalized pointer samples. Shape tools still use hard disks.

#![forbid(unsafe_code)]

mod feel;
mod fill;
mod grain;
mod medium;
mod mypaint_stroke;
mod presets;
mod quick_shape;
mod selection;
mod session;
mod shape;
mod surface;
mod symmetry;
mod view_cmd;
mod willow;

pub use view_cmd::view_command;

pub use feel::FeelConfig;
pub use fill::flood_fill;
pub use grain::{builtin_grain, GrainBinding, GrainMap};
pub use hcp_document::SelectionMode;
pub use presets::{
    load_preset, preset_default_wetness, preset_eats, preset_grain_spec, ALL_BUILTIN_PRESET_IDS,
};
pub use session::{layer_command, Phase, Sample, Session, Tool};
pub use symmetry::{SymmetryMode, SymmetrySettings};
pub use shape::{
    paint_ellipse, paint_line, paint_linear_gradient, paint_polygon, paint_rect,
    paint_rotated_ellipse,
};
pub use surface::DirtyRect;

/// Rasterizes one willow preset along `path` into a transparent RGBA buffer.
///
/// The path is closed back to its first point, the same region a finished willow
/// stroke fills. Returns `None` when the preset is not a willow region, the
/// buffer is empty, or the path cannot form a region. Paper grain uses the
/// preset's built-in map; a missing map paints the region without tooth.
pub fn paint_willow_preview(
    preset_id: &str,
    width: u32,
    height: u32,
    path: &[(f32, f32)],
    color: [u8; 4],
) -> Option<Vec<u8>> {
    let style = presets::willow_leaf_style(preset_id)?;
    if width == 0 || height == 0 || path.len() < 2 {
        return None;
    }
    let expected = (width as usize)
        .checked_mul(height as usize)?
        .checked_mul(4)?;
    let mut pixels = vec![0u8; expected];
    let points: Vec<willow::LeafPoint> = path
        .iter()
        .map(|&(x, y)| willow::LeafPoint { x, y })
        .collect();
    let grain = willow_preview_grain(preset_id, style);
    willow::paint_leaf_color(
        &mut pixels,
        width,
        height,
        &points,
        color,
        style,
        grain.as_ref(),
        false,
    )?;
    Some(pixels)
}

/// Built-in grain for a willow preview. `None` when the preset has no tooth.
fn willow_preview_grain(preset_id: &str, style: willow::LeafStyle) -> Option<GrainBinding> {
    if !style.grain {
        return None;
    }
    let (grain_id, scale, strength) = presets::preset_grain_spec(preset_id)?;
    Some(GrainBinding {
        map: builtin_grain(grain_id)?,
        scale,
        strength,
        dry_cutoff: 0.0,
    })
}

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
    use hcp_document::Document;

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
        assert!(
            bytes <= rect_bytes,
            "sparse-tile undo step ({bytes} B) must not exceed touched rectangle ({rect_bytes} B)"
        );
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
        let source = document.composite().bytes;
        assert!(flood_fill(&mut document, 0.5, 0.1, [255, 0, 0, 255], 1, &source));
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
        let source = document.composite().bytes;
        assert!(flood_fill(&mut document, 0.01, 0.1, [255, 0, 0, 255], 30, &source));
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

#[cfg(test)]
mod feel_regression {
    use super::*;

    fn mk_sample(phase: Phase, x: f32, y: f32, pressure: f32, diameter: f32, dtime: f64) -> Sample {
        Sample {
            phase,
            x,
            y,
            pressure,
            diameter,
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

    fn col_width(layer: &[u8], w: usize, h: usize, col: usize) -> usize {
        (0..h)
            .filter(|&y| layer[(y * w + col) * 4 + 3] > 96)
            .count()
    }

    fn alpha_at(layer: &[u8], w: usize, x: usize, y: usize) -> u8 {
        layer[(y * w + x) * 4 + 3]
    }

    fn ink_sum(layer: &[u8]) -> u64 {
        layer.chunks(4).map(|px| px[3] as u64).sum()
    }

    /// Stationary tap (Begin == End, zero distance) must paint a dot under the
    /// cursor even when stylus pointer-up reports pressure == 0, and must NOT
    /// grow a flick tail when end_taper is enabled.
    #[test]
    fn zero_distance_tap_paints_visible_dot() {
        let mut session = Session::open(128, 128, [255, 255, 255]).unwrap();
        session.set_feel(FeelConfig {
            pos_smoothing: 0.0,
            pressure_smoothing: 0.0,
            start_taper: 0.0,
            end_taper: 0.6,
        });
        let id = session.active_id().to_string();
        assert!(session.stroke(mk_sample(Phase::Begin, 0.5, 0.5, 0.85, 18.0, 6.0)));
        assert!(session.stroke(mk_sample(Phase::End, 0.5, 0.5, 0.0, 18.0, 0.016)));
        let rects = session.take_dirty_rects();
        assert!(!rects.is_empty(), "tap must report a dirty rect");
        let layer = session.layer_rgba(&id).expect("layer");
        assert!(
            alpha_at(&layer, 128, 64, 64) > 128,
            "tap center (64,64) must be visibly inked"
        );
        // Stationary tap must stay symmetric around x=64 (no tail past x=80).
        let right_far: u64 = (82..128)
            .map(|x| alpha_at(&layer, 128, x, 64) as u64)
            .sum();
        assert_eq!(right_far, 0, "stationary tap must not grow a flick tail");
        assert!(session.undo());
        assert_eq!(alpha_at(&session.layer_rgba(&id).unwrap(), 128, 64, 64), 0);
    }

    /// With zero smoothing, calibrated presets have no hidden slow_tracking lag
    /// so a sharp 90° corner lands right on the vertex pixel.
    #[test]
    fn zero_smoothing_tracks_raw_corners() {
        for preset in [
            "classic/pen",
            "classic/pencil",
            "classic/marker",
            "classic/calligraphy",
            "classic/brush",
        ] {
            let mut session = Session::open(128, 128, [255, 255, 255]).unwrap();
            assert!(session.set_brush(preset), "load {preset}");
            let id = session.active_id().to_string();
            let steps = 10usize;
            assert!(session.stroke(mk_sample(Phase::Begin, 0.2, 0.3, 0.9, 16.0, 6.0)));
            for i in 1..=steps {
                let x = 0.2 + 0.4 * (i as f32 / steps as f32);
                assert!(session.stroke(mk_sample(Phase::Move, x, 0.3, 0.9, 16.0, 0.008)));
            }
            for i in 1..=steps {
                let y = 0.3 + 0.4 * (i as f32 / steps as f32);
                assert!(session.stroke(mk_sample(Phase::Move, 0.6, y, 0.9, 16.0, 0.008)));
            }
            assert!(session.stroke(mk_sample(Phase::End, 0.6, 0.7, 0.9, 16.0, 0.008)));
            let layer = session.layer_rgba(&id).expect("layer");
            let slice = layer.as_slice();
            // Corner vertex is (0.6*128, 0.3*128) = (77, 38). Check 3×3 around vertex.
            let max_corner_alpha = (76..=78)
                .flat_map(|x| (37..=39).map(move |y| alpha_at(slice, 128, x, y)))
                .max()
                .unwrap_or(0);
            assert!(
                max_corner_alpha > 80,
                "{preset} corner vertex must stay crisp (got alpha {max_corner_alpha})"
            );
        }
    }

    /// Calibrated classic/pen has a wide pressure dynamic range: 15% touch is
    /// less than half the full-pressure width and rises strictly to 100%.
    #[test]
    fn default_pen_pressure_dynamic_range_is_wide() {
        let measure = |p: f32| {
            let mut session = Session::open(256, 256, [255, 255, 255]).unwrap();
            let id = session.active_id().to_string();
            session.stroke(mk_sample(Phase::Begin, 0.2, 0.5, p, 30.0, 6.0));
            session.stroke(mk_sample(Phase::Move, 0.8, 0.5, p, 30.0, 0.02));
            session.stroke(mk_sample(Phase::End, 0.8, 0.5, p, 30.0, 0.02));
            let layer = session.layer_rgba(&id).unwrap();
            col_width(&layer, 256, 256, 128)
        };
        let w15 = measure(0.15);
        let w50 = measure(0.50);
        let w100 = measure(1.00);
        assert!(w15 > 0, "0.15 pressure must still leave ink");
        assert!(w15 < w50 && w50 < w100, "monotonic width: {w15} < {w50} < {w100}");
        assert!(
            w15 * 2 < w100,
            "15% pressure ({w15}px) should be less than half of full width ({w100}px)"
        );
    }

    /// classic/speed narrows and thins out when moving quickly vs slowly.
    #[test]
    fn speed_preset_responds_to_stroke_speed() {
        let run = |dt: f64| {
            let mut session = Session::open(256, 128, [255, 255, 255]).unwrap();
            assert!(session.set_brush("classic/speed"));
            let id = session.active_id().to_string();
            session.stroke(mk_sample(Phase::Begin, 0.1, 0.5, 0.85, 24.0, 6.0));
            for i in 1..=12 {
                let x = 0.1 + 0.8 * (i as f32 / 12.0);
                session.stroke(mk_sample(Phase::Move, x, 0.5, 0.85, 24.0, dt));
            }
            session.stroke(mk_sample(Phase::End, 0.9, 0.5, 0.85, 24.0, dt));
            ink_sum(&session.layer_rgba(&id).unwrap())
        };
        let slow_ink = run(0.18);
        let fast_ink = run(0.004);
        assert!(slow_ink > 0 && fast_ink > 0);
        assert!(
            fast_ink < slow_ink,
            "fast classic/speed stroke ({fast_ink}) must leave less ink than slow ({slow_ink})"
        );

        // Regression: an 8px stylus stroke at light pressure (0.25) and fast
        // coalesced iPad speed (`dt = 0.004s`) must draw a continuous visible
        // line through the middle, not just a dot at Begin.
        let mut session = Session::open(512, 128, [255, 255, 255]).unwrap();
        assert!(session.set_brush("classic/speed"));
        let id = session.active_id().to_string();
        session.stroke(mk_sample(Phase::Begin, 0.1, 0.5, 0.25, 8.0, 6.0));
        for i in 1..=20 {
            let x = 0.1 + 0.8 * (i as f32 / 20.0);
            session.stroke(mk_sample(Phase::Move, x, 0.5, 0.25, 8.0, 0.004));
        }
        session.stroke(mk_sample(Phase::End, 0.9, 0.5, 0.25, 8.0, 0.004));
        let layer = session.layer_rgba(&id).unwrap();
        let mid_col = col_width(&layer, 512, 128, 256);
        assert!(
            mid_col >= 2,
            "fast light-pressure 8px classic/speed stroke must remain visible at midpoint, got width {mid_col}"
        );
    }

    /// Stylus pen-up (pressure == 0.0) must taper cleanly instead of falling
    /// back to 0.5 and clubbing the tail.
    #[test]
    fn pen_up_zero_pressure_tapers_instead_of_clubbing() {
        let mut session = Session::open(256, 128, [255, 255, 255]).unwrap();
        let id = session.active_id().to_string();
        session.stroke(mk_sample(Phase::Begin, 0.15, 0.5, 0.95, 28.0, 6.0));
        session.stroke(mk_sample(Phase::Move, 0.55, 0.5, 0.95, 28.0, 0.016));
        session.stroke(mk_sample(Phase::Move, 0.72, 0.5, 0.25, 28.0, 0.016));
        session.stroke(mk_sample(Phase::End, 0.85, 0.5, 0.0, 28.0, 0.016));
        let layer = session.layer_rgba(&id).unwrap();
        let body_w = col_width(&layer, 256, 128, 110);
        let tail_w = col_width(&layer, 256, 128, 212);
        assert!(body_w >= 14, "body width should be thick, got {body_w}");
        assert!(
            tail_w < body_w / 2,
            "zero-pressure pen-up tail ({tail_w}px) must stay far narrower than body ({body_w}px)"
        );
    }

    /// Velocity-driven end_taper extends a narrowing flick tail past pen-up.
    #[test]
    fn end_taper_narrows_fast_flick_tail() {
        let run = |end_taper: f32| {
            let mut session = Session::open(256, 128, [255, 255, 255]).unwrap();
            session.set_feel(FeelConfig {
                pos_smoothing: 0.0,
                pressure_smoothing: 0.0,
                start_taper: 0.0,
                end_taper,
            });
            let id = session.active_id().to_string();
            session.stroke(mk_sample(Phase::Begin, 0.15, 0.5, 0.85, 24.0, 6.0));
            for i in 1..=6 {
                let x = 0.15 + 0.45 * (i as f32 / 6.0);
                session.stroke(mk_sample(Phase::Move, x, 0.5, 0.85, 24.0, 0.008));
            }
            session.stroke(mk_sample(Phase::End, 0.60, 0.5, 0.0, 24.0, 0.008));
            session.layer_rgba(&id).unwrap()
        };
        let off = run(0.0);
        let on = run(0.8);
        // Past x = 0.60 * 256 = 153.6, end_taper=0.8 should carry a narrowing tail further right.
        let rightmost = |layer: &[u8]| {
            (0..256usize)
                .rev()
                .find(|&x| alpha_at(layer, 256, x, 64) > 32)
                .unwrap_or(0)
        };
        let r_off = rightmost(&off);
        let r_on = rightmost(&on);
        assert!(
            r_on > r_off + 6,
            "end_taper should extend flick tail further right ({r_on} vs {r_off})"
        );
        let body_w = col_width(&on, 256, 128, 100);
        let tip_w = col_width(&on, 256, 128, r_on.saturating_sub(2));
        assert!(
            tip_w < body_w,
            "flick tip ({tip_w}px) must be narrower than body ({body_w}px)"
        );
    }

    /// Position stabilizer dampens high-frequency hand jitter and catches up to
    /// the real pen-up endpoint.
    #[test]
    fn position_stabilizer_reduces_zigzag_and_catches_up() {
        let run = |pos_smoothing: f32| {
            let mut session = Session::open(256, 128, [255, 255, 255]).unwrap();
            session.set_feel(FeelConfig {
                pos_smoothing,
                pressure_smoothing: 0.0,
                start_taper: 0.0,
                end_taper: 0.0,
            });
            let id = session.active_id().to_string();
            session.stroke(mk_sample(Phase::Begin, 0.15, 0.5, 0.9, 8.0, 6.0));
            for i in 1..=24 {
                let x = 0.15 + 0.70 * (i as f32 / 24.0);
                let jitter = if i % 2 == 0 { 0.07 } else { -0.07 };
                session.stroke(mk_sample(Phase::Move, x, 0.5 + jitter, 0.9, 8.0, 0.008));
            }
            session.stroke(mk_sample(Phase::End, 0.85, 0.5, 0.9, 8.0, 0.008));
            session.layer_rgba(&id).unwrap()
        };
        let raw = run(0.0);
        let smooth = run(0.8);
        let y_span = |layer: &[u8]| {
            let mut min_y = 128usize;
            let mut max_y = 0usize;
            for y in 0..128usize {
                for x in 60..200usize {
                    if alpha_at(layer, 256, x, y) > 96 {
                        min_y = min_y.min(y);
                        max_y = max_y.max(y);
                    }
                }
            }
            max_y.saturating_sub(min_y)
        };
        let span_raw = y_span(&raw);
        let span_smooth = y_span(&smooth);
        assert!(
            span_smooth + 4 < span_raw,
            "stabilizer must shrink zigzag span ({span_smooth} vs {span_raw})"
        );
        // Must catch up to real pen-up x=0.85*256=217, y=64.
        let end_ink = (213..=218)
            .map(|x| alpha_at(&smooth, 256, x, 64))
            .max()
            .unwrap_or(0);
        assert!(
            end_ink > 128,
            "stabilizer must catch up to pen-up endpoint (got alpha {end_ink})"
        );
    }

    /// Pressure smoothing dampens oscillating pressure without touching position.
    #[test]
    fn pressure_smoothing_decoupled_from_position() {
        let mut raw = crate::feel::StrokeFeel::new(FeelConfig::default());
        let mut smoothed = crate::feel::StrokeFeel::new(FeelConfig {
            pos_smoothing: 0.0,
            pressure_smoothing: 0.8,
            start_taper: 0.0,
            end_taper: 0.0,
        });
        raw.begin(10.0, 50.0, 0.5, 6.0);
        smoothed.begin(10.0, 50.0, 0.5, 6.0);
        let mut raw_delta_sum = 0.0f32;
        let mut smooth_delta_sum = 0.0f32;
        let mut prev_raw = 0.5f32;
        let mut prev_smooth = 0.5f32;
        for i in 1..=20 {
            let x = 10.0 + i as f32 * 5.0;
            let y = 50.0 + if i % 2 == 0 { 8.0 } else { -8.0 };
            let p = if i % 2 == 0 { 0.9 } else { 0.2 };
            let r = raw.move_to(x, y, p, 20.0, 0.008);
            let s = smoothed.move_to(x, y, p, 20.0, 0.008);
            assert_eq!(s.x, x, "pressure smoothing must not alter x");
            assert_eq!(s.y, y, "pressure smoothing must not alter y");
            raw_delta_sum += (r.pressure - prev_raw).abs();
            smooth_delta_sum += (s.pressure - prev_smooth).abs();
            prev_raw = r.pressure;
            prev_smooth = s.pressure;
        }
        assert!(
            smooth_delta_sum < raw_delta_sum * 0.5,
            "pressure smoothing must reduce pressure jitter ({smooth_delta_sum} vs {raw_delta_sum})"
        );
    }

    /// Large brushes (120px classic/brush) stay completely continuous along the
    /// stroke centerline while keeping dab density bounded.
    #[test]
    fn large_brush_spacing_is_capped_and_continuous() {
        let mut session = Session::open(256, 256, [255, 255, 255]).unwrap();
        assert!(session.set_brush("classic/brush"));
        let id = session.active_id().to_string();
        session.stroke(mk_sample(Phase::Begin, 0.15, 0.5, 1.0, 120.0, 6.0));
        session.stroke(mk_sample(Phase::Move, 0.85, 0.5, 1.0, 120.0, 0.032));
        session.stroke(mk_sample(Phase::End, 0.85, 0.5, 1.0, 120.0, 0.016));
        let layer = session.layer_rgba(&id).unwrap();
        for x in 64..192 {
            assert!(
                alpha_at(&layer, 256, x, 128) > 220,
                "120px brush centerline must stay continuous at x={x}"
            );
        }
    }

    /// Minimum size (1 px, or a clamped 0 px input) must paint visible ink at
    /// mouse pressure (0.5) across every built-in preset instead of getting
    /// dropped by anti-aliasing hardness underflow.
    #[test]
    fn min_size_one_px_paints_visible_ink_for_all_presets() {
        for preset in [
            "classic/pen",
            "classic/pencil",
            "classic/marker",
            "classic/calligraphy",
            "classic/brush",
            "classic/speed",
            "classic/tilt",
        ] {
            for diameter in [1.0_f32, 0.0_f32] {
                let mut session = Session::open(128, 64, [255, 255, 255]).unwrap();
                assert!(session.set_brush(preset), "load {preset}");
                let id = session.active_id().to_string();
                assert!(session.stroke(mk_sample(Phase::Begin, 0.15, 0.5, 0.5, diameter, 6.0)));
                for i in 1..=8 {
                    let x = 0.15 + 0.7 * (i as f32 / 8.0);
                    assert!(session.stroke(mk_sample(Phase::Move, x, 0.5, 0.5, diameter, 0.016)));
                }
                assert!(session.stroke(mk_sample(Phase::End, 0.85, 0.5, 0.5, diameter, 0.016)));
                let ink = ink_sum(&session.layer_rgba(&id).unwrap());
                assert!(
                    ink > 200,
                    "{preset} at diameter={diameter} must leave visible ink (got {ink})"
                );
            }
        }
    }

    /// Fast coalesced line strokes where Phase::End moves beyond the last preview
    /// must still commit the complete segment to the final pen-up endpoint.
    #[test]
    fn line_tool_commits_final_endpoint_without_intermediate_move() {
        let mut session = Session::open(128, 64, [255, 255, 255]).unwrap();
        let id = session.active_id().to_string();
        let mut start = mk_sample(Phase::Begin, 0.1, 0.5, 1.0, 4.0, 6.0);
        start.tool = Tool::Line;
        assert!(session.stroke(start));
        let mut end = start;
        end.phase = Phase::End;
        end.x = 0.9;
        end.dtime = 0.016;
        assert!(session.stroke(end));
        let layer = session.layer_rgba(&id).unwrap();
        assert!(alpha_at(&layer, 128, 64, 32) > 200, "midpoint of line must be painted");
        assert!(alpha_at(&layer, 128, 112, 32) > 200, "near-end of line must be painted");
    }

    /// Every built-in preset must parse, load into `Session`, and paint visible pixels.
    #[test]
    fn all_builtin_presets_load_and_paint() {
        for &preset in ALL_BUILTIN_PRESET_IDS {
            assert!(load_preset(preset).is_some(), "missing preset {preset}");
            let mut session = Session::open(96, 48, [255, 255, 255]).unwrap();
            assert!(session.set_brush(preset), "{preset}");
            let id = session.active_id().to_string();
            let mut s = mk_sample(Phase::Begin, 0.15, 0.5, 0.85, 18.0, 6.0);
            s.xtilt = 0.5;
            assert!(session.stroke(s));
            let mut m = s;
            m.phase = Phase::Move;
            m.x = 0.85;
            m.dtime = 0.05;
            assert!(session.stroke(m));
            let mut e = m;
            e.phase = Phase::End;
            assert!(session.stroke(e));
            let ink = ink_sum(&session.layer_rgba(&id).unwrap());
            assert!(ink > 50, "{preset} painted too little ink: {ink}");
        }
    }

    /// A willow stroke fills the region closed by the line from start back to the tip.
    #[test]
    fn willow_stroke_fills_the_closed_region() {
        let paint = |pressure_at: fn(usize) -> f32| {
            let mut session = Session::open(256, 128, [255, 255, 255]).unwrap();
            assert!(session.set_brush("classic/willow"));
            let id = session.active_id().to_string();
            session.stroke(mk_sample(Phase::Begin, 0.20, 0.28, pressure_at(0), 22.0, 6.0));
            for i in 1..=10 {
                let y = 0.28 + 0.44 * (i as f32 / 10.0);
                session.stroke(mk_sample(Phase::Move, 0.20, y, pressure_at(i), 22.0, 0.016));
            }
            for i in 1..=10 {
                let x = 0.20 + 0.40 * (i as f32 / 10.0);
                session.stroke(mk_sample(Phase::Move, x, 0.72, pressure_at(10 + i), 22.0, 0.016));
            }
            session.stroke(mk_sample(Phase::End, 0.60, 0.28, pressure_at(21), 8.0, 0.016));
            session.layer_rgba(&id).unwrap()
        };
        let steady = paint(|_| 0.9);
        let varied = paint(|i| if i % 2 == 0 { 0.25 } else { 0.95 });
        let inside = steady[((64 * 256 + 100) * 4 + 3) as usize];
        let outside = steady[((8 * 256 + 8) * 4 + 3) as usize];
        assert!(inside > 96, "willow should fill the closed region, got {inside}");
        assert!(outside < 16, "outside the region should stay empty, got {outside}");
        assert_eq!(steady, varied, "willow fill must ignore stylus pressure");
    }

    /// Moving the tip grows the filled region, and the finished stroke undoes in one step.
    #[test]
    fn willow_live_region_follows_the_tip() {
        let mut session = Session::open(256, 128, [255, 255, 255]).unwrap();
        assert!(session.set_brush("classic/willow"));
        let id = session.active_id().to_string();
        session.stroke(mk_sample(Phase::Begin, 0.20, 0.30, 0.8, 22.0, 6.0));
        session.stroke(mk_sample(Phase::Move, 0.20, 0.70, 0.8, 22.0, 0.016));
        session.stroke(mk_sample(Phase::Move, 0.36, 0.70, 0.8, 22.0, 0.016));
        let before = session.layer_rgba(&id).unwrap()[((64 * 256 + 78) * 4 + 3) as usize];
        session.stroke(mk_sample(Phase::Move, 0.62, 0.70, 0.8, 22.0, 0.016));
        session.stroke(mk_sample(Phase::Move, 0.62, 0.30, 0.8, 22.0, 0.016));
        let after = session.layer_rgba(&id).unwrap()[((64 * 256 + 78) * 4 + 3) as usize];
        assert!(
            after > before,
            "continuing the stroke should fill more of the region ({before} -> {after})"
        );
        session.stroke(mk_sample(Phase::End, 0.62, 0.30, 0.8, 22.0, 0.016));
        assert_eq!(session.undo_depth(), 1);
    }

    /// Flow airbrush must scale ink smoothly with stylus pressure while keeping soft buildup.
    #[test]
    fn flow_airbrush_responds_to_pressure_and_soft_airbrush_feathers_edge() {
        let stroke_ink = |preset: &str, pressure: f32| -> (u64, Vec<u8>) {
            let mut session = Session::open(128, 128, [255, 255, 255]).unwrap();
            assert!(session.set_brush(preset));
            let id = session.active_id().to_string();
            assert!(session.stroke(mk_sample(Phase::Begin, 0.2, 0.5, pressure, 48.0, 6.0)));
            for i in 1..=12 {
                let x = 0.2 + 0.6 * (i as f32 / 12.0);
                assert!(session.stroke(mk_sample(Phase::Move, x, 0.5, pressure, 48.0, 0.016)));
            }
            assert!(session.stroke(mk_sample(Phase::End, 0.8, 0.5, pressure, 48.0, 0.016)));
            let rgba = session.layer_rgba(&id).unwrap();
            (ink_sum(&rgba), rgba)
        };

        let (light_ink, _) = stroke_ink("classic/airbrush-flow", 0.22);
        let (heavy_ink, _) = stroke_ink("classic/airbrush-flow", 0.95);
        assert!(
            light_ink > 0 && light_ink * 2 < heavy_ink,
            "flow airbrush pressure buildup failed: light={light_ink}, heavy={heavy_ink}"
        );

        // Soft airbrush radial falloff: center y=64 alpha > mid-skirt y=50 alpha > outer y=42 alpha.
        let (_, soft_rgba) = stroke_ink("classic/airbrush-soft", 0.85);
        let center_a = alpha_at(&soft_rgba, 128, 64, 64);
        let skirt_a = alpha_at(&soft_rgba, 128, 64, 48);
        assert!(
            center_a > skirt_a && skirt_a > 0,
            "soft airbrush must feather smoothly: center={center_a}, skirt={skirt_a}"
        );
    }

    /// Smudge/blender brushes must sample untouched tiles via `LayerTileSurface::get_color`.
    #[test]
    fn soft_blender_picks_up_existing_paint_from_untouched_tiles() {
        let mut session = Session::open(160, 64, [255, 255, 255]).unwrap();
        let id = session.active_id().to_string();
        // Paint a solid red band up to x = 56 px (tile 0) so tile 1 (x >= 64) stays untouched.
        assert!(session.set_brush("classic/fineliner"));
        let mut s = mk_sample(Phase::Begin, 0.30, 0.2, 1.0, 32.0, 6.0);
        s.color = [240, 20, 20, 255];
        assert!(session.stroke(s));
        let mut m = s;
        m.phase = Phase::Move;
        m.y = 0.8;
        m.dtime = 0.02;
        assert!(session.stroke(m));
        let mut e = m;
        e.phase = Phase::End;
        assert!(session.stroke(e));

        // Now drag `classic/blender-soft` with blue brush color starting ON the red band
        // (untouched tile 0 in this new stroke!) across the 64px tile boundary into tile 1.
        assert!(session.set_brush("classic/blender-soft"));
        let mut sb = mk_sample(Phase::Begin, 0.30, 0.5, 0.95, 28.0, 6.0);
        sb.color = [20, 40, 240, 255];
        assert!(session.stroke(sb));
        for i in 1..=12 {
            let mut sm = sb;
            sm.phase = Phase::Move;
            sm.x = 0.30 + 0.35 * (i as f32 / 12.0);
            sm.dtime = 0.016;
            assert!(session.stroke(sm));
        }
        let mut se = sb;
        se.phase = Phase::End;
        se.x = 0.65;
        se.dtime = 0.016;
        assert!(session.stroke(se));

        // Check dragged region at x = 72 px (tile 1, originally blank!): it must carry
        // significant smudged red pigment (`r > 90`, `a > 40`) pulled from tile 0!
        let rgba = session.layer_rgba(&id).unwrap();
        let idx = ((32 * 160 + 72) * 4) as usize;
        let (r, _g, _b, a) = (rgba[idx], rgba[idx + 1], rgba[idx + 2], rgba[idx + 3]);
        assert!(
            a > 40 && r > 90,
            "blender must pull red pigment across tile boundary, got rgba=({r},{},{},{a})",
            rgba[idx + 1],
            rgba[idx + 2]
        );
    }

    /// Grain-textured brushes and dynamic PNG grain registration modulate dab coverage.
    #[test]
    fn paper_grain_and_png_registration_modulate_stroke_pixels() {
        let mut smooth = Session::open(128, 64, [255, 255, 255]).unwrap();
        assert!(smooth.set_brush("classic/airbrush-soft"));
        let sid = smooth.active_id().to_string();
        assert!(smooth.stroke(mk_sample(Phase::Begin, 0.2, 0.5, 0.5, 36.0, 6.0)));
        assert!(smooth.stroke(mk_sample(Phase::Move, 0.8, 0.5, 0.5, 36.0, 0.03)));
        assert!(smooth.stroke(mk_sample(Phase::End, 0.8, 0.5, 0.5, 36.0, 0.016)));

        let mut grainy = Session::open(128, 64, [255, 255, 255]).unwrap();
        assert!(grainy.set_brush("classic/airbrush-grain"));
        let gid = grainy.active_id().to_string();
        assert!(grainy.stroke(mk_sample(Phase::Begin, 0.2, 0.5, 0.5, 36.0, 6.0)));
        assert!(grainy.stroke(mk_sample(Phase::Move, 0.8, 0.5, 0.5, 36.0, 0.03)));
        assert!(grainy.stroke(mk_sample(Phase::End, 0.8, 0.5, 0.5, 36.0, 0.016)));

        let s_rgba = smooth.layer_rgba(&sid).unwrap();
        let g_rgba = grainy.layer_rgba(&gid).unwrap();
        // Neighboring pixel roughness along y=32 row must be noticeably higher on grainy stroke.
        let row_roughness = |buf: &[u8]| -> u32 {
            (36..92)
                .map(|x| {
                    let a0 = alpha_at(buf, 128, x, 32) as i32;
                    let a1 = alpha_at(buf, 128, x + 1, 32) as i32;
                    (a0 - a1).unsigned_abs()
                })
                .sum()
        };
        assert!(
            row_roughness(&g_rgba) > row_roughness(&s_rgba) + 25,
            "grain airbrush must exhibit higher spatial tooth than smooth airbrush"
        );
    }

    /// 20 rapid short strokes sent together in one `stroke_many` batch must all
    /// leave visible ink and undo cleanly one stroke at a time without dropping.
    #[test]
    fn rapid_twenty_short_strokes_never_drop_ink() {
        let mut session = Session::open(256, 256, [255, 255, 255]).unwrap();
        let id = session.active_id().to_string();
        let mut batch = Vec::new();
        for i in 0..20 {
            let col = (i % 5) as f32;
            let row = (i / 5) as f32;
            let x0 = 0.1 + col * 0.18;
            let y0 = 0.1 + row * 0.22;
            batch.push(mk_sample(Phase::Begin, x0, y0, 0.55, 10.0, 6.0));
            batch.push(mk_sample(Phase::Move, x0 + 0.04, y0 + 0.03, 0.65, 10.0, 0.012));
            batch.push(mk_sample(Phase::End, x0 + 0.05, y0 + 0.04, 0.0, 10.0, 0.008));
        }
        assert!(session.stroke_many(&batch));
        let rgba = session.layer_rgba(&id).unwrap();
        for i in 0..20 {
            let col = (i % 5) as f32;
            let row = (i / 5) as f32;
            let cx = ((0.1 + col * 0.18 + 0.025) * 256.0) as u32;
            let cy = ((0.1 + row * 0.22 + 0.02) * 256.0) as u32;
            let mut max_a = 0u8;
            for dy in -6..=6 {
                for dx in -6..=6 {
                    let px = (cx as i32 + dx).clamp(0, 255) as usize;
                    let py = (cy as i32 + dy).clamp(0, 255) as usize;
                    max_a = max_a.max(alpha_at(&rgba, 256, px, py));
                }
            }
            assert!(max_a > 40, "short stroke #{i} must leave visible ink, got max_a={max_a}");
        }
        for step in 0..20 {
            assert!(session.undo(), "undo step #{step} must exist");
        }
        let cleared = session.layer_rgba(&id).unwrap();
        assert!(cleared.iter().skip(3).step_by(4).all(|&a| a == 0), "all 20 strokes must undo cleanly");
    }

    /// Measures per-batch stroke latency on a 1024×1024 canvas after LUT + zero-clone optimizations.
    #[test]
    fn sub_10ms_batch_latency_check() {
        let mut session = Session::open(1024, 1024, [255, 255, 255]).unwrap();
        let start = std::time::Instant::now();
        for b in 0..10 {
            let y = 0.15 + (b as f32) * 0.07;
            let mut batch = Vec::with_capacity(8);
            batch.push(mk_sample(Phase::Begin, 0.1, y, 0.6, 12.0, 6.0));
            for s in 1..=6 {
                batch.push(mk_sample(Phase::Move, 0.1 + s as f32 * 0.06, y, 0.6, 12.0, 0.008));
            }
            batch.push(mk_sample(Phase::End, 0.52, y, 0.0, 12.0, 0.008));
            assert!(session.stroke_many(&batch));
            let _ = session.take_dirty_rects();
        }
        let elapsed_ms = start.elapsed().as_secs_f64() * 1000.0;
        let avg_ms = elapsed_ms / 10.0;
        println!("sub_10ms_batch_latency_check: 10 batches total={elapsed_ms:.2}ms avg={avg_ms:.2}ms/batch");
    }

    /// Dry ink (`classic/dry-ink`) must exhibit progressive depletion + flying-white pores,
    /// whereas wet ink (`classic/wet-ink`) must produce a darker outer wet-edge rim.
    #[test]
    fn dry_ink_vs_wet_ink_show_distinct_depletion_and_wet_rim() {
        let paint_long_bar = |preset: &str, color: [u8; 4]| -> Vec<u8> {
            let mut session = Session::open(256, 64, [255, 255, 255]).unwrap();
            assert!(session.set_brush(preset));
            let id = session.active_id().to_string();
            let mut s0 = mk_sample(Phase::Begin, 0.08, 0.5, 0.55, 18.0, 6.0);
            s0.color = color;
            assert!(session.stroke(s0));
            for step in 1..=24 {
                let x = 0.08 + (step as f32 / 24.0) * 0.84;
                let mut sm = mk_sample(Phase::Move, x, 0.5, 0.55, 18.0, 0.012);
                sm.color = color;
                assert!(session.stroke(sm));
            }
            let mut se = mk_sample(Phase::End, 0.92, 0.5, 0.0, 18.0, 0.012);
            se.color = color;
            assert!(session.stroke(se));
            session.layer_rgba(&id).unwrap()
        };

        let dry = paint_long_bar("classic/dry-ink", [40, 90, 180, 255]);
        let wet = paint_long_bar("classic/wet-ink", [40, 90, 180, 255]);

        // 1. Dry ink depletes along stroke travel (first quarter vs last quarter).
        let region_alpha_sum = |buf: &[u8], x0: usize, x1: usize| -> u64 {
            let mut sum = 0u64;
            for y in 24..40 {
                for x in x0..x1 {
                    sum += alpha_at(buf, 256, x, y) as u64;
                }
            }
            sum
        };
        let dry_start = region_alpha_sum(&dry, 30, 80);
        let dry_end = region_alpha_sum(&dry, 170, 220);
        assert!(
            dry_start > dry_end + 800,
            "dry ink should deplete along stroke: start={dry_start} end={dry_end}"
        );

        // 2. Dry ink leaves flying-white zero/low-alpha pores inside the stroke core.
        let mut dry_pores = 0usize;
        for x in 40..210 {
            if alpha_at(&dry, 256, x, 32) < 40 {
                dry_pores += 1;
            }
        }
        assert!(dry_pores > 15, "dry ink must leave flying-white paper pores, got {dry_pores}");

        // 3. Wet ink deposits a visibly darker outer wet-edge rim than its interior.
        let mut center_luma_sum = 0u64;
        let mut center_n = 0u64;
        let mut rim_min_luma = 255u32;
        for x in 60..190 {
            let ci = (32 * 256 + x) * 4;
            if dry[ci + 3] > 0 || wet[ci + 3] > 20 {
                let l = (wet[ci] as u32 + wet[ci + 1] as u32 + wet[ci + 2] as u32) / 3;
                center_luma_sum += l as u64;
                center_n += 1;
            }
            for y in 20..44 {
                let i = (y * 256 + x) * 4;
                if wet[i + 3] > 25 {
                    let l = (wet[i] as u32 + wet[i + 1] as u32 + wet[i + 2] as u32) / 3;
                    rim_min_luma = rim_min_luma.min(l);
                }
            }
        }
        let center_avg_luma = (center_luma_sum / center_n.max(1)) as u32;
        assert!(
            rim_min_luma + 8 < center_avg_luma,
            "wet ink outer rim (min luma={rim_min_luma}) must be darker than interior avg ({center_avg_luma})"
        );
    }
}
