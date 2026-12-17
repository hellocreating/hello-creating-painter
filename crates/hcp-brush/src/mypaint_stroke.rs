// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Loads the default `.myb` and maps UI diameter / color / eraser onto hokusai.
//!
//! The dock's size is a diameter the user expects to *get*, so it is mapped to
//! the widest dab a preset can produce and the preset's own input curves narrow
//! from there. Writing the raw radius instead would make the dock value the
//! thinnest possible stroke: `classic/pen` adds up to +0.5 in log space at full
//! pressure, so a "30 px" brush painted a 48 px band and a light press was still
//! 30 px wide.

use hokusai::color::rgb_to_hsv;
use hokusai::{Brush, BrushSetting};

/// Parses the embedded classic/pen preset. Other ids go through [`crate::presets::load_preset`].
pub fn load_default_brush() -> Brush {
    crate::presets::load_preset("classic/pen").expect("embedded classic/pen.myb must parse")
}

/// Largest amount the preset's input curves can add to the radius, in log space.
///
/// Each mapping is piecewise linear, so its maximum sits on a knot. Negative
/// curves (a preset that narrows with speed) are ignored: the base is offset by
/// the *widest* reachable radius, which keeps the dock value an upper bound
/// instead of something the brush can overshoot.
fn max_radius_gain(brush: &Brush) -> f32 {
    let mut gain = 0.0f32;
    for mapping in &brush.get(BrushSetting::Radius).inputs {
        let peak = mapping
            .points
            .iter()
            .map(|&(_x, y)| y)
            .fold(f32::NEG_INFINITY, f32::max);
        if peak.is_finite() && peak > 0.0 {
            gain += peak;
        }
    }
    gain
}

/// Smoothly bounds combined dab density on large brushes (`>= 48 px`) so
/// `96–128 px` strokes stay continuous without excessive per-pixel overdraw.
fn cap_large_brush_dabs(
    brush: &mut Brush,
    diameter: f32,
    dabs_actual_base: f32,
    dabs_basic_base: f32,
) {
    let mut actual = dabs_actual_base.max(0.0);
    let mut basic = dabs_basic_base.max(0.0);
    if diameter > 48.0 {
        let t = ((diameter - 48.0) / 80.0).clamp(0.0, 1.0);
        let cap = 3.6 - 1.2 * t;
        let total = actual + basic;
        if total > cap && total > 0.0 {
            let scale = cap / total;
            actual *= scale;
            basic *= scale;
        }
    }
    brush.get_mut(BrushSetting::DabsPerActualRadius).base_value = actual;
    brush.get_mut(BrushSetting::DabsPerBasicRadius).base_value = basic;
}

/// Applies diameter, color, stroke opacity, and an optional hardness override.
///
/// `opaque_base` is the preset's own opaque base, captured when the brush was
/// loaded. The shell's alpha scales that base, so the opacity slider changes
/// coverage without wiping the preset's opaque curves. `hardness` replaces the
/// hardness base only when the shell asked (soft eraser); `None` leaves the
/// `.myb` value alone.
///
/// `radius_logarithmic` is libmypaint's **natural** log of the radius
/// (`expf(radius_logarithmic)` in mypaint-brush.c). The base is offset by the
/// preset's largest curve gain, so `diameter` is the width at full input and
/// lighter pressure narrows from it.
pub fn apply_stroke_style(
    brush: &mut Brush,
    diameter: f32,
    color: [u8; 4],
    opaque_base: f32,
    hardness: Option<f32>,
    dabs_actual_base: f32,
    dabs_basic_base: f32,
) {
    let radius = (diameter.max(1.0) * 0.5).max(0.5);
    let gain = max_radius_gain(brush);
    brush.get_mut(BrushSetting::Radius).base_value = radius.ln() - gain;
    cap_large_brush_dabs(brush, diameter, dabs_actual_base, dabs_basic_base);
    let hsv = rgb_to_hsv(
        color[0] as f32 / 255.0,
        color[1] as f32 / 255.0,
        color[2] as f32 / 255.0,
    );
    brush.get_mut(BrushSetting::ColorH).base_value = hsv.h;
    brush.get_mut(BrushSetting::ColorS).base_value = hsv.s;
    brush.get_mut(BrushSetting::ColorV).base_value = hsv.v;
    let alpha = color[3] as f32 / 255.0;
    brush.get_mut(BrushSetting::Opaque).base_value = (opaque_base * alpha).clamp(0.0, 2.0);
    if let Some(value) = hardness {
        brush.get_mut(BrushSetting::Hardness).base_value = value.clamp(0.0, 1.0);
    }
    // Hokusai's eraser blends toward a transparent color and does nothing for
    // an opaque tip. Erase is a surface mode, not this flag.
    brush.get_mut(BrushSetting::Eraser).base_value = 0.0;
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The dock's size must be the widest dab: pressure narrows the stroke and
    /// full pressure lands on the chosen diameter, never 1.6× past it.
    #[test]
    fn dock_diameter_is_the_full_pressure_width() {
        let brush = load_default_brush();
        let gain = max_radius_gain(&brush);
        assert!(gain > 0.0, "classic/pen widens with pressure");

        let mut styled = load_default_brush();
        let opaque = styled.get(BrushSetting::Opaque).base_value;
        let dabs_actual = styled.get(BrushSetting::DabsPerActualRadius).base_value;
        let dabs_basic = styled.get(BrushSetting::DabsPerBasicRadius).base_value;
        apply_stroke_style(
            &mut styled,
            30.0,
            [0, 0, 0, 255],
            opaque,
            None,
            dabs_actual,
            dabs_basic,
        );
        let base = styled.get(BrushSetting::Radius).base_value;
        let widest = (base + gain).exp();
        assert!(
            (widest - 15.0).abs() < 0.01,
            "full pressure radius should be 15 px, got {widest}"
        );
        let lightest = base.exp();
        assert!(lightest < widest * 0.8, "a light press must be visibly thinner");
    }
}
