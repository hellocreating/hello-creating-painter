// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Built-in `.myb` presets. The shell picks one by id (`classic/pen`, …).
//!
//! `brush`, `charcoal`, `calligraphy`, and `marker_fat` are the hokusai example
//! fixtures (same files as `third_party/hokusai/examples/fixtures`, Apache-2.0 /
//! MIT). `classic/speed` and `classic/tilt` start from the pen and add one
//! input curve each so the rail can show a brush that listens to speed and one
//! that listens to tilt.

use hokusai::{Brush, BrushInput, BrushSetting, InputMapping};

const PEN: &str = include_str!("../brushes/classic/pen.myb");
const BRUSH: &str = include_str!("../brushes/classic/brush.myb");
const CHARCOAL: &str = include_str!("../brushes/classic/charcoal.myb");
const CALLIGRAPHY: &str = include_str!("../brushes/classic/calligraphy.myb");
const MARKER: &str = include_str!("../brushes/classic/marker_fat.myb");

/// Loads a preset by the id the shell stores on a tool entry.
///
/// Unknown ids return `None` so a bad `.abcbru` cannot swap in an empty brush.
/// `classic/pencil` is the rail name for the charcoal fixture; `classic/marker`
/// is the rail name for `marker_fat`.
pub fn load_preset(id: &str) -> Option<Brush> {
    let myb = match id {
        "classic/pen" => PEN,
        "classic/brush" => BRUSH,
        "classic/pencil" | "classic/charcoal" => CHARCOAL,
        "classic/calligraphy" => CALLIGRAPHY,
        "classic/marker" | "classic/marker_fat" => MARKER,
        "classic/speed" => return Some(speed_brush()),
        "classic/tilt" => return Some(tilt_brush()),
        _ => return None,
    };
    hokusai::myb::from_str(myb).ok()
}

/// Short line for the rail: which pointer channel this preset actually reads.
pub fn preset_eats(id: &str) -> &'static str {
    match id {
        "classic/calligraphy" | "classic/speed" => "吃速度",
        "classic/tilt" => "吃倾斜",
        "classic/pen"
        | "classic/pencil"
        | "classic/charcoal"
        | "classic/marker"
        | "classic/marker_fat"
        | "classic/brush" => "吃压力",
        _ => "",
    }
}

/// Pen whose radius and opacity fall as speed rises.
fn speed_brush() -> Brush {
    let mut brush = hokusai::myb::from_str(PEN).expect("pen");
    push_curve(
        &mut brush,
        BrushSetting::Radius,
        BrushInput::Speed1,
        vec![(0.0, 0.35), (1.0, -0.9)],
    );
    push_curve(
        &mut brush,
        BrushSetting::Opaque,
        BrushInput::Speed1,
        vec![(0.0, 0.0), (1.0, -0.75)],
    );
    brush
}

/// Pen that flattens and turns as the stylus tilts.
fn tilt_brush() -> Brush {
    let mut brush = hokusai::myb::from_str(PEN).expect("pen");
    brush.get_mut(BrushSetting::EllipticalDabRatio).base_value = 1.0;
    push_curve(
        &mut brush,
        BrushSetting::EllipticalDabRatio,
        BrushInput::Tilt,
        vec![(0.0, 0.0), (1.0, 6.0)],
    );
    push_curve(
        &mut brush,
        BrushSetting::EllipticalDabAngle,
        BrushInput::Tilt,
        vec![(0.0, 0.0), (1.0, 70.0)],
    );
    brush
}

/// Replaces or appends one input curve on a setting.
fn push_curve(brush: &mut Brush, setting: BrushSetting, input: BrushInput, points: Vec<(f32, f32)>) {
    let slot = brush.get_mut(setting);
    if let Some(existing) = slot.inputs.iter_mut().find(|mapping| mapping.input == input) {
        existing.points = points;
        return;
    }
    slot.inputs.push(InputMapping { input, points });
}
