// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Mirror and rotational copies for one paint session.
//!
//! Centres are document pixels. Angle `0` is a vertical axis. Radial mode
//! rotates copies by `k * 360° / count` and does not reflect.

use crate::shape::{paint_ellipse, paint_rect};
use crate::stamp_disk;

/// Lowest radial line count the shell may send.
pub const SYMMETRY_COUNT_MIN: u8 = 2;
/// Highest radial line count the shell may send.
pub const SYMMETRY_COUNT_MAX: u8 = 12;

/// How copies of a stroke are produced.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SymmetryMode {
    /// One mirror across the axis through the centre.
    Axis,
    /// `count` rotated copies around the centre, including the original.
    Radial,
}

/// Session-level symmetry. Disabled by default so a plain stroke stays one dab path.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SymmetrySettings {
    /// When false, `copy_count` is 1 and mapping is the identity.
    pub enabled: bool,
    /// Axis mirror or rotational copies.
    pub mode: SymmetryMode,
    /// Centre x in document pixels.
    pub cx: f32,
    /// Centre y in document pixels.
    pub cy: f32,
    /// Axis direction in radians. `0` is vertical.
    pub angle: f32,
    /// Radial copy count, clamped to 2..=12. Ignored in axis mode.
    pub count: u8,
}

impl Default for SymmetrySettings {
    /// Canvas-centre vertical axis, six radial lines, currently off.
    fn default() -> Self {
        Self {
            enabled: false,
            mode: SymmetryMode::Axis,
            cx: 0.0,
            cy: 0.0,
            angle: 0.0,
            count: 6,
        }
    }
}

impl SymmetrySettings {
    /// Builds settings from shell values. Centre is normalized 0..1 of `width`/`height`.
    pub fn from_shell(
        enabled: bool,
        mode: SymmetryMode,
        cx: f32,
        cy: f32,
        angle: f32,
        count: u8,
        width: u32,
        height: u32,
    ) -> Self {
        let mut settings = Self {
            enabled,
            mode,
            cx: cx.clamp(0.0, 1.0) * width as f32,
            cy: cy.clamp(0.0, 1.0) * height as f32,
            angle: if angle.is_finite() { angle } else { 0.0 },
            count: count.clamp(SYMMETRY_COUNT_MIN, SYMMETRY_COUNT_MAX),
        };
        if width == 0 || height == 0 {
            settings.cx = 0.0;
            settings.cy = 0.0;
        }
        settings
    }

    /// How many stroke copies to paint, including the user's original.
    pub fn copy_count(self) -> usize {
        if !self.enabled {
            return 1;
        }
        match self.mode {
            SymmetryMode::Axis => 2,
            SymmetryMode::Radial => self.count as usize,
        }
    }

    /// Maps a document-pixel point onto copy `index`. Index 0 is the original.
    pub fn map_point(self, index: usize, x: f32, y: f32) -> (f32, f32) {
        if !self.enabled || index == 0 {
            return (x, y);
        }
        match self.mode {
            SymmetryMode::Axis => mirror_point(self.cx, self.cy, self.angle, x, y),
            SymmetryMode::Radial => {
                let turn = std::f32::consts::TAU * (index as f32) / (self.count as f32);
                rotate_point(self.cx, self.cy, turn, x, y)
            }
        }
    }

    /// Inverse of `map_point`, used to test a transformed rectangle or ellipse.
    pub fn unmap_point(self, index: usize, x: f32, y: f32) -> (f32, f32) {
        if !self.enabled || index == 0 {
            return (x, y);
        }
        match self.mode {
            // Reflection is its own inverse.
            SymmetryMode::Axis => mirror_point(self.cx, self.cy, self.angle, x, y),
            SymmetryMode::Radial => {
                let turn = std::f32::consts::TAU * (index as f32) / (self.count as f32);
                rotate_point(self.cx, self.cy, -turn, x, y)
            }
        }
    }

    /// Maps a tilt vector. Rotation turns it; a mirror reflects it across the axis.
    pub fn map_tilt(self, index: usize, xtilt: f32, ytilt: f32) -> (f32, f32) {
        if !self.enabled || index == 0 {
            return (xtilt, ytilt);
        }
        match self.mode {
            SymmetryMode::Axis => mirror_vector(self.angle, xtilt, ytilt),
            SymmetryMode::Radial => {
                let turn = std::f32::consts::TAU * (index as f32) / (self.count as f32);
                rotate_vector(turn, xtilt, ytilt)
            }
        }
    }
}

/// Reflects `(x, y)` across the line through `(cx, cy)` whose direction is `angle`.
pub fn mirror_point(cx: f32, cy: f32, angle: f32, x: f32, y: f32) -> (f32, f32) {
    let (dx, dy) = axis_direction(angle);
    let vx = x - cx;
    let vy = y - cy;
    let proj = vx * dx + vy * dy;
    let rx = 2.0 * proj * dx - vx;
    let ry = 2.0 * proj * dy - vy;
    (cx + rx, cy + ry)
}

/// Rotates `(x, y)` around `(cx, cy)` by `turn` radians.
pub fn rotate_point(cx: f32, cy: f32, turn: f32, x: f32, y: f32) -> (f32, f32) {
    let (s, c) = turn.sin_cos();
    let vx = x - cx;
    let vy = y - cy;
    (cx + vx * c - vy * s, cy + vx * s + vy * c)
}

/// Unit direction of the symmetry axis. Angle 0 points down the canvas (vertical).
fn axis_direction(angle: f32) -> (f32, f32) {
    let (s, c) = angle.sin_cos();
    (s, c)
}

/// Reflects a free vector across the axis direction.
fn mirror_vector(angle: f32, x: f32, y: f32) -> (f32, f32) {
    let (dx, dy) = axis_direction(angle);
    let proj = x * dx + y * dy;
    (2.0 * proj * dx - x, 2.0 * proj * dy - y)
}

/// Rotates a free vector by `turn` radians.
fn rotate_vector(turn: f32, x: f32, y: f32) -> (f32, f32) {
    let (s, c) = turn.sin_cos();
    (x * c - y * s, x * s + y * c)
}

/// Axis-aligned bounds of a mapped rectangle, padded by the stroke radius.
pub fn mapped_rect_bounds(
    settings: SymmetrySettings,
    index: usize,
    x1: f32,
    y1: f32,
    x2: f32,
    y2: f32,
    pad: f32,
    doc_w: u32,
    doc_h: u32,
) -> Option<(u32, u32, u32, u32)> {
    let corners = [(x1, y1), (x2, y1), (x1, y2), (x2, y2)];
    let mut min_x = f32::MAX;
    let mut min_y = f32::MAX;
    let mut max_x = f32::MIN;
    let mut max_y = f32::MIN;
    for (x, y) in corners {
        let (mx, my) = settings.map_point(index, x, y);
        min_x = min_x.min(mx);
        min_y = min_y.min(my);
        max_x = max_x.max(mx);
        max_y = max_y.max(my);
    }
    let pad = pad.max(1.0);
    let left = (min_x - pad).floor().max(0.0) as u32;
    let top = (min_y - pad).floor().max(0.0) as u32;
    let right = (max_x + pad).ceil().min(doc_w as f32) as u32;
    let bottom = (max_y + pad).ceil().min(doc_h as f32) as u32;
    if right <= left || bottom <= top {
        return None;
    }
    Some((left, top, right - left, bottom - top))
}

/// Paints a rectangle or ellipse after copy `index`. Identity uses the existing stamp.
pub fn paint_mapped_box(
    pixels: &mut [u8],
    width: u32,
    height: u32,
    settings: SymmetrySettings,
    index: usize,
    ellipse: bool,
    x1: f32,
    y1: f32,
    x2: f32,
    y2: f32,
    diameter: f32,
    color: [u8; 4],
    filled: bool,
    erase: bool,
) {
    if index == 0 || !settings.enabled {
        if ellipse {
            paint_ellipse(
                pixels, width, height, x1, y1, x2, y2, diameter, color, filled, erase,
            );
        } else {
            paint_rect(
                pixels, width, height, x1, y1, x2, y2, diameter, color, filled, erase,
            );
        }
        return;
    }
    let Some((bx, by, bw, bh)) =
        mapped_rect_bounds(settings, index, x1, y1, x2, y2, diameter, width, height)
    else {
        return;
    };
    let left = x1.min(x2);
    let right = x1.max(x2);
    let top = y1.min(y2);
    let bottom = y1.max(y2);
    let inset = (diameter.max(1.0) * 0.5).max(0.5);
    let ecx = (x1 + x2) * 0.5;
    let ecy = (y1 + y2) * 0.5;
    let rx = (x2 - x1).abs() * 0.5;
    let ry = (y2 - y1).abs() * 0.5;
    for y in by..by + bh {
        for x in bx..bx + bw {
            let (sx, sy) = settings.unmap_point(index, x as f32 + 0.5, y as f32 + 0.5);
            let hit = if ellipse {
                ellipse_covers(sx, sy, ecx, ecy, rx, ry, inset, filled)
            } else {
                rect_covers(sx, sy, left, right, top, bottom, inset, filled)
            };
            if hit {
                stamp_disk(
                    pixels,
                    width,
                    height,
                    x as f32 + 0.5,
                    y as f32 + 0.5,
                    0.6,
                    color,
                    erase,
                );
            }
        }
    }
}

/// True when a source-space point lands on the axis-aligned rectangle stamp.
fn rect_covers(
    x: f32,
    y: f32,
    left: f32,
    right: f32,
    top: f32,
    bottom: f32,
    inset: f32,
    filled: bool,
) -> bool {
    let inside = x >= left && x <= right && y >= top && y <= bottom;
    if !inside {
        return false;
    }
    if filled {
        return true;
    }
    let inner = x >= left + inset && x <= right - inset && y >= top + inset && y <= bottom - inset;
    !inner
}

/// True when a source-space point lands on the axis-aligned ellipse stamp.
fn ellipse_covers(
    x: f32,
    y: f32,
    cx: f32,
    cy: f32,
    rx: f32,
    ry: f32,
    inset: f32,
    filled: bool,
) -> bool {
    if rx < 0.5 || ry < 0.5 {
        return (x - cx).hypot(y - cy) <= 0.5;
    }
    let nx = (x - cx) / rx;
    let ny = (y - cy) / ry;
    let d = nx * nx + ny * ny;
    if filled {
        return d <= 1.0;
    }
    let irx = (rx - inset).max(0.0);
    let iry = (ry - inset).max(0.0);
    if irx < 0.5 || iry < 0.5 {
        return d <= 1.0;
    }
    let ix = (x - cx) / irx;
    let iy = (y - cy) / iry;
    d <= 1.0 && ix * ix + iy * iy >= 1.0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vertical_axis_swaps_left_and_right() {
        let (x, y) = mirror_point(50.0, 50.0, 0.0, 20.0, 30.0);
        assert!((x - 80.0).abs() < 1e-4);
        assert!((y - 30.0).abs() < 1e-4);
    }

    #[test]
    fn quarter_turn_moves_a_point_around_the_centre() {
        let settings = SymmetrySettings {
            enabled: true,
            mode: SymmetryMode::Radial,
            cx: 0.0,
            cy: 0.0,
            angle: 0.0,
            count: 4,
        };
        let (x, y) = settings.map_point(1, 10.0, 0.0);
        assert!((x - 0.0).abs() < 1e-4);
        assert!((y - 10.0).abs() < 1e-4);
    }

    #[test]
    fn radial_count_is_clamped() {
        let low =
            SymmetrySettings::from_shell(true, SymmetryMode::Radial, 0.5, 0.5, 0.0, 1, 100, 100);
        let high =
            SymmetrySettings::from_shell(true, SymmetryMode::Radial, 0.5, 0.5, 0.0, 20, 100, 100);
        assert_eq!(low.count, 2);
        assert_eq!(high.count, 12);
        assert_eq!(low.copy_count(), 2);
        assert_eq!(high.copy_count(), 12);
    }

    #[test]
    fn six_fold_copy_returns_after_a_full_turn() {
        let settings = SymmetrySettings {
            enabled: true,
            mode: SymmetryMode::Radial,
            cx: 40.0,
            cy: 40.0,
            angle: 0.0,
            count: 6,
        };
        let (x, y) = settings.map_point(6, 50.0, 40.0);
        assert!((x - 50.0).abs() < 1e-3);
        assert!((y - 40.0).abs() < 1e-3);
    }
}
