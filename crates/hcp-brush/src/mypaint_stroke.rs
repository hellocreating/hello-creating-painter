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
use hokusai::{Brush, BrushSetting, InputMapping};

/// Parses the embedded classic/pen preset. Other ids go through [`crate::presets::load_preset`].
pub fn load_default_brush() -> Brush {
    crate::presets::load_preset("classic/pen").expect("embedded classic/pen.myb must parse")
}

/// Returns `(max_gain, min_dip)` across all radius input curves in log space:
/// `max_gain >= 0` is the widest positive excursion, `min_dip <= 0` is the deepest
/// negative excursion (e.g. `classic/brush` drops to `-1.86` at low pressure).
fn radius_gain_and_dip(inputs: &[InputMapping]) -> (f32, f32) {
    let mut gain = 0.0f32;
    let mut dip = 0.0f32;
    for mapping in inputs {
        let mut peak = f32::NEG_INFINITY;
        let mut trough = f32::INFINITY;
        for &(_x, y) in &mapping.points {
            if y.is_finite() {
                peak = peak.max(y);
                trough = trough.min(y);
            }
        }
        if peak.is_finite() && peak > 0.0 {
            gain += peak;
        }
        if trough.is_finite() && trough < 0.0 {
            dip += trough;
        }
    }
    (gain, dip)
}

/// Smoothly bounds combined dab density on large brushes (`>= 48 px`) so
/// `96–128 px` strokes stay continuous without excessive per-pixel overdraw.
/// Low-hardness airbrushes and blenders keep a higher density floor (`>= 4.2`)
/// so wide soft washes never show stepped rings (Mach banding).
fn cap_large_brush_dabs(
    brush: &mut Brush,
    diameter: f32,
    effective_hardness: f32,
    dabs_actual_base: f32,
    dabs_basic_base: f32,
) {
    let mut actual = dabs_actual_base.max(0.0);
    let mut basic = dabs_basic_base.max(0.0);
    if diameter > 48.0 {
        let t = ((diameter - 48.0) / 80.0).clamp(0.0, 1.0);
        let cap = if effective_hardness < 0.38 {
            4.8 - 0.6 * t
        } else {
            3.6 - 1.2 * t
        };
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
/// `opaque_base`, `aa_base`, `dabs_*_base`, and `radius_inputs_base` are captured
/// when the preset loads so repeated size/opacity changes remain lossless.
///
/// For tiny sizes (`1–4 px`), positive radius curves are smoothly compressed so
/// light/mid pressure stays above `0.36 px` (visible ~1 px ink) while full
/// pressure still lands on the chosen diameter, and `anti_aliasing` is bounded
/// so libmypaint's AA fadeout formula never drives `hardness <= 0` (which would
/// drop every dab and leave 0 pixels painted at `S = 1`).
#[allow(clippy::too_many_arguments)]
pub fn apply_stroke_style(
    brush: &mut Brush,
    diameter: f32,
    color: [u8; 4],
    opaque_base: f32,
    hardness: Option<f32>,
    dabs_actual_base: f32,
    dabs_basic_base: f32,
    aa_base: f32,
    radius_inputs_base: &[InputMapping],
) {
    let diameter = if diameter.is_finite() {
        diameter.max(1.0)
    } else {
        1.0
    };
    let radius = (diameter * 0.5).max(0.5);
    let (raw_gain, raw_dip) = radius_gain_and_dip(radius_inputs_base);
    let raw_span = (raw_gain - raw_dip).max(0.0);
    let min_visible_r = 0.36_f32.min(radius);
    let max_allowed_span = (radius / min_visible_r).ln().max(0.0);
    let curve_scale = if raw_span > max_allowed_span && raw_span > 1e-4 {
        max_allowed_span / raw_span
    } else {
        1.0
    };
    let effective_gain = raw_gain * curve_scale;
    let effective_span = raw_span * curve_scale;

    {
        let radius_slot = brush.get_mut(BrushSetting::Radius);
        radius_slot.base_value = radius.ln() - effective_gain;
        radius_slot.inputs.clear();
        for mapping in radius_inputs_base {
            let points = if (curve_scale - 1.0).abs() < 1e-5 {
                mapping.points.clone()
            } else {
                mapping
                    .points
                    .iter()
                    .map(|&(x, y)| (x, y * curve_scale))
                    .collect()
            };
            radius_slot.inputs.push(InputMapping {
                input: mapping.input,
                points,
            });
        }
    }

    // Keep anti_aliasing small enough at tiny radii so `optical > aa_min * 0.5`
    // and libmypaint's AA hardness adjustment stays strictly positive.
    let min_effective_r = (radius * (-effective_span).exp()).max(0.2);
    let aa_cap = (min_effective_r * 1.1).max(0.15);
    brush.get_mut(BrushSetting::AntiAliasing).base_value = aa_base.max(0.0).min(aa_cap);

    if let Some(value) = hardness {
        brush.get_mut(BrushSetting::Hardness).base_value = value.clamp(0.0, 1.0);
    }
    let effective_hardness = brush.get(BrushSetting::Hardness).base_value;
    cap_large_brush_dabs(
        brush,
        diameter,
        effective_hardness,
        dabs_actual_base,
        dabs_basic_base,
    );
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
        let radius_inputs = brush.get(BrushSetting::Radius).inputs.clone();
        let (gain, _dip) = radius_gain_and_dip(&radius_inputs);
        assert!(gain > 0.0, "classic/pen widens with pressure");

        let mut styled = load_default_brush();
        let opaque = styled.get(BrushSetting::Opaque).base_value;
        let dabs_actual = styled.get(BrushSetting::DabsPerActualRadius).base_value;
        let dabs_basic = styled.get(BrushSetting::DabsPerBasicRadius).base_value;
        let aa = styled.get(BrushSetting::AntiAliasing).base_value;
        apply_stroke_style(
            &mut styled,
            30.0,
            [0, 0, 0, 255],
            opaque,
            None,
            dabs_actual,
            dabs_basic,
            aa,
            &radius_inputs,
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
