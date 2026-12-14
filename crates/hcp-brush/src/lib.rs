//! Brush session that stamps hokusai `.myb` dabs into an hcp-document layer.
//!
//! Shells pass normalized pointer samples. Shape tools still use hard disks.

#![forbid(unsafe_code)]

mod fill;
mod mypaint_stroke;
mod selection;
mod session;
mod shape;
mod surface;
mod view_cmd;

pub use view_cmd::view_command;

pub use fill::flood_fill;
pub use session::{layer_command, Phase, Sample, Session, Tool};
pub use shape::{paint_ellipse, paint_line, paint_linear_gradient, paint_rect};
pub use surface::DirtyRect;
use hcp_document::Document;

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

/// Stamps one dab into the open stroke. Coordinates are normalized 0..1.
/// Mask editing writes coverage instead of color: dark hides, the eraser reveals.
pub fn dab(document: &mut Document, x: f32, y: f32, pressure: f32, diameter: f32, color: [u8; 4], erase: bool) -> bool {
    let radius = radius_px(diameter, pressure);
    let cx = x.clamp(0.0, 1.0) * document.width() as f32;
    let cy = y.clamp(0.0, 1.0) * document.height() as f32;
    let bounds = disk_bounds(cx, cy, radius, document.width(), document.height());
    if document.writes_mask() {
        let coverage = if erase { 255 } else { color[0].max(color[1]).max(color[2]) };
        return document.paint_mask_bounded(bounds, |mask, width, height| {
            stamp_mask(mask, width, height, cx, cy, radius, coverage)
        });
    }
    document.paint_bounded(bounds, |pixels, width, height| {
        stamp_disk(pixels, width, height, cx, cy, radius, color, erase)
    })
}

/// Pixel rectangle covering a disk, or `None` when the disk misses the document.
fn disk_bounds(cx: f32, cy: f32, radius: f32, width: u32, height: u32) -> Option<(u32, u32, u32, u32)> {
    if width == 0 || height == 0 || radius <= 0.0 {
        return None;
    }
    let min_x = (cx - radius).floor().max(0.0) as u32;
    let min_y = (cy - radius).floor().max(0.0) as u32;
    let max_x = ((cx + radius).ceil() as u32).saturating_add(1).min(width);
    let max_y = ((cy + radius).ceil() as u32).saturating_add(1).min(height);
    if min_x >= max_x || min_y >= max_y {
        return None;
    }
    Some((min_x, min_y, max_x - min_x, max_y - min_y))
}

/// Writes one coverage value into a mask disk.
pub fn stamp_mask(mask: &mut [u8], width: u32, height: u32, cx: f32, cy: f32, radius: f32, coverage: u8) {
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
            mask[(y * width + x) as usize] = coverage;
        }
    }
}

/// Disk radius in pixels. Missing or non-positive pressure is treated as a full press.
pub fn radius_px(diameter: f32, pressure: f32) -> f32 {
    let pressure = if pressure > 0.0 { pressure.min(1.0) } else { 1.0 };
    (diameter.max(1.0) * pressure * 0.5).max(0.5)
}

#[cfg(test)]
mod tests {
    use super::*;
    use hcp_document::{Document, UndoKind};

    fn tiny() -> Document {
        Document::new(8, 8, [255, 255, 255, 255]).unwrap()
    }

    #[test]
    fn round_brush_covers_the_pixel_under_the_tip() {
        let mut document = tiny();
        let id = document.active_id().to_string();
        assert!(document.begin_stroke());
        // Pixel (4, 4) has its center at 4.5. 4.5 / 8 = 0.5625.
        assert!(dab(&mut document, 0.5625, 0.5625, 1.0, 2.0, [10, 20, 30, 255], false));
        assert_eq!(document.layer_pixel(&id, 4, 4), Some([10, 20, 30, 255]));
        assert_eq!(document.end_stroke(), true);
        assert_eq!(document.undo(), Some(UndoKind::Pixels));
        assert_eq!(document.layer_pixel(&id, 4, 4), Some([0, 0, 0, 0]));
    }

    #[test]
    fn eraser_clears_the_dab() {
        let mut document = tiny();
        let id = document.active_id().to_string();
        document.begin_stroke();
        dab(&mut document, 0.5625, 0.5625, 1.0, 2.0, [10, 20, 30, 255], false);
        document.end_stroke();
        document.begin_stroke();
        dab(&mut document, 0.5625, 0.5625, 1.0, 2.0, [0, 0, 0, 255], true);
        document.end_stroke();
        assert_eq!(document.layer_pixel(&id, 4, 4), Some([0, 0, 0, 0]));
        assert_eq!(document.undo(), Some(UndoKind::Pixels));
        assert_eq!(document.layer_pixel(&id, 4, 4), Some([10, 20, 30, 255]));
    }

    #[test]
    fn flood_fill_stops_at_a_different_color() {
        let mut document = tiny();
        let id = document.active_id().to_string();
        document.poke(&id, 0, 0, [0, 0, 255, 255]);
        assert!(document.begin_stroke());
        assert!(flood_fill(&mut document, 0.5, 0.1, [255, 0, 0, 255]));
        document.end_stroke();
        assert_eq!(document.layer_pixel(&id, 0, 0), Some([0, 0, 255, 255]));
        assert_eq!(document.layer_pixel(&id, 1, 0), Some([255, 0, 0, 255]));
        assert_eq!(document.layer_pixel(&id, 7, 7), Some([255, 0, 0, 255]));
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
        let mut document = tiny();
        let id = document.active_id().to_string();
        document.set_locked(&id, true);
        assert!(!document.begin_stroke());
        assert!(!dab(&mut document, 0.5, 0.5, 1.0, 4.0, [1, 2, 3, 255], false));
        assert_eq!(document.layer_pixel(&id, 4, 4), Some([0, 0, 0, 0]));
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
