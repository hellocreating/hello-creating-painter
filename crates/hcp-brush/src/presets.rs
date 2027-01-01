// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Built-in `.myb` presets and calibrated procedural variants shared across
//! all seven platforms (`hcp-wasm` and `hcp-ffi`).
//!
//! `pen`, `brush`, `charcoal`, `calligraphy`, and `marker_fat` parse from the
//! embedded CC0 `.myb` files; airbrush, lineart, dry-media, impasto, and
//! wet-blender variants derive deterministically from those bases using native
//! `hokusai::BrushSetting` curves and optional paper/canvas grain bindings.

use hokusai::{Brush, BrushInput, BrushSetting, InputMapping};

const PEN: &str = include_str!("../brushes/classic/pen.myb");
const BRUSH: &str = include_str!("../brushes/classic/brush.myb");
const CHARCOAL: &str = include_str!("../brushes/classic/charcoal.myb");
const CALLIGRAPHY: &str = include_str!("../brushes/classic/calligraphy.myb");
const MARKER: &str = include_str!("../brushes/classic/marker_fat.myb");

/// Canonical built-in brush preset IDs exposed to shells and `.abcbru` / `.hcpcan`.
pub const ALL_BUILTIN_PRESET_IDS: &[&str] = &[
    "classic/pen",
    "classic/gpen",
    "classic/fineliner",
    "classic/speed",
    "classic/dry-ink",
    "classic/wet-ink",
    "classic/airbrush-soft",
    "classic/airbrush-flow",
    "classic/airbrush-hard",
    "classic/airbrush-grain",
    "classic/pencil",
    "classic/tilt",
    "classic/chalk",
    "classic/grain-spray",
    "classic/soft-round",
    "classic/brush",
    "classic/impasto-flat",
    "classic/canvas-dry",
    "classic/watercolor",
    "classic/blender-soft",
    "classic/marker",
    "classic/calligraphy",
    "classic/willow",
    "classic/willow-edge",
    "classic/willow-fine",
    "classic/willow-dual",
    "classic/willow-blur",
];

/// Optional built-in grain spec `(grain_id, scale, strength)` associated with a preset.
pub fn preset_grain_spec(id: &str) -> Option<(&'static str, f32, f32)> {
    match id {
        "classic/pencil" | "classic/charcoal" => Some(("fine-paper", 1.0, 0.46)),
        "classic/tilt" => Some(("fine-paper", 0.9, 0.52)),
        "classic/chalk" => Some(("rough-charcoal", 0.85, 0.72)),
        "classic/airbrush-grain" => Some(("fine-noise", 1.0, 0.54)),
        "classic/impasto-flat" => Some(("canvas-weave", 1.0, 0.24)),
        "classic/canvas-dry" => Some(("canvas-weave", 0.95, 0.76)),
        "classic/dry-ink" => Some(("rough-charcoal", 0.90, 0.84)),
        "classic/wet-ink" => Some(("fine-paper", 0.85, 0.24)),
        "classic/watercolor" => Some(("rough-charcoal", 0.8, 0.28)),
        _ => None,
    }
}

/// Style for a preset that paints a closed willow region.
///
/// Returns `None` for ordinary dab presets.
pub fn willow_leaf_style(id: &str) -> Option<crate::willow::LeafStyle> {
    crate::willow::leaf_style(id)
}

/// Minimum start/end taper a preset keeps even when the global feel sliders are lower.
///
/// Willow regions do not use stroke taper, so they no longer raise this floor.
/// Other presets return `None` and keep the user's feel settings unchanged.
pub fn preset_taper_floor(_id: &str) -> Option<(f32, f32)> {
    None
}

/// Loads a preset by the id the shell stores on a tool entry.
///
/// Unknown ids return `None` so a bad `.abcbru` cannot swap in an empty brush.
pub fn load_preset(id: &str) -> Option<Brush> {
    let myb = match id {
        "classic/pen" => PEN,
        "classic/brush" => BRUSH,
        "classic/pencil" | "classic/charcoal" => CHARCOAL,
        "classic/calligraphy" => CALLIGRAPHY,
        "classic/marker" | "classic/marker_fat" => MARKER,
        "classic/speed" => return Some(speed_brush()),
        "classic/dry-ink" => return Some(dry_ink_brush()),
        "classic/wet-ink" => return Some(wet_ink_brush()),
        "classic/tilt" => return Some(tilt_brush()),
        "classic/airbrush-soft" => return Some(airbrush_soft()),
        "classic/airbrush-flow" => return Some(airbrush_flow()),
        "classic/airbrush-hard" => return Some(airbrush_hard()),
        "classic/airbrush-grain" => return Some(airbrush_grain()),
        "classic/gpen" => return Some(gpen_brush()),
        "classic/fineliner" => return Some(fineliner_brush()),
        "classic/soft-round" => return Some(soft_round_brush()),
        "classic/chalk" => return Some(chalk_brush()),
        "classic/grain-spray" => return Some(grain_spray_brush()),
        "classic/impasto-flat" => return Some(impasto_flat_brush()),
        "classic/canvas-dry" => return Some(canvas_dry_brush()),
        "classic/watercolor" => return Some(watercolor_brush()),
        "classic/blender-soft" => return Some(blender_soft_brush()),
        "classic/willow" => return Some(willow_brush()),
        "classic/willow-edge" => return Some(willow_edge_brush()),
        "classic/willow-fine" => return Some(willow_fine_brush()),
        "classic/willow-dual" => return Some(willow_dual_brush()),
        "classic/willow-blur" => return Some(willow_blur_brush()),
        _ => return None,
    };
    hokusai::myb::from_str(myb).ok()
}

/// Short line for the rail: which pointer channel this preset actually reads.
pub fn preset_eats(id: &str) -> &'static str {
    match id {
        "classic/calligraphy" | "classic/speed" => "吃速度",
        "classic/tilt" => "吃倾斜",
        "classic/fineliner" => "定宽",
        "classic/airbrush-soft"
        | "classic/airbrush-flow"
        | "classic/airbrush-hard"
        | "classic/airbrush-grain" => "压感控流量",
        "classic/blender-soft"
        | "classic/watercolor"
        | "classic/wet-ink"
        | "classic/impasto-flat" => "混色吃压力",
        "classic/dry-ink" => "干墨飞白",
        "classic/pen"
        | "classic/gpen"
        | "classic/soft-round"
        | "classic/pencil"
        | "classic/charcoal"
        | "classic/chalk"
        | "classic/grain-spray"
        | "classic/canvas-dry"
        |         "classic/marker"
        | "classic/marker_fat"
        | "classic/brush" => "吃压力",
        "classic/willow"
        | "classic/willow-edge"
        | "classic/willow-fine"
        | "classic/willow-dual"
        | "classic/willow-blur" => "定宽",
        _ => "",
    }
}

/// Built-in default ink wetness (`-1.0` = very dry flying-white, `0.0` = neutral, `+1.0` = wet rim).
pub fn preset_default_wetness(id: &str) -> f32 {
    match id {
        "classic/dry-ink" => -0.85,
        "classic/canvas-dry" => -0.55,
        "classic/chalk" => -0.35,
        "classic/wet-ink" => 0.85,
        "classic/watercolor" => 0.65,
        _ => 0.0,
    }
}

/// Clears all input curves on a setting and sets its base value.
fn set_const(brush: &mut Brush, setting: BrushSetting, base_value: f32) {
    let slot = brush.get_mut(setting);
    slot.base_value = base_value;
    slot.inputs.clear();
}

/// Replaces or appends one input curve on a setting.
fn push_curve(
    brush: &mut Brush,
    setting: BrushSetting,
    input: BrushInput,
    points: Vec<(f32, f32)>,
) {
    let slot = brush.get_mut(setting);
    if let Some(existing) = slot.inputs.iter_mut().find(|mapping| mapping.input == input) {
        existing.points = points;
        return;
    }
    slot.inputs.push(InputMapping { input, points });
}

/// Pen whose radius and opacity gently taper as stroke speed rises.
/// Hokusai `Speed1` is logarithmic (typically 0.5..5.0 during normal drawing),
/// so curves span `0.0..5.0` to stay continuously visible even on fast flicks
/// with light stylus pressure.
fn speed_brush() -> Brush {
    let mut brush = hokusai::myb::from_str(PEN).expect("pen");
    set_const(&mut brush, BrushSetting::Speed1Slowness, 0.08);
    push_curve(
        &mut brush,
        BrushSetting::Radius,
        BrushInput::Speed1,
        vec![(0.0, 0.25), (2.0, -0.10), (5.0, -0.45)],
    );
    push_curve(
        &mut brush,
        BrushSetting::Opaque,
        BrushInput::Speed1,
        vec![(0.0, 0.0), (2.5, -0.10), (5.0, -0.22)],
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

/// Soft Airbrush (软喷笔): ultra-soft Gaussian-like skirt (`Hardness = 0.10`),
/// near-constant wide halo so light shading doesn't pinch into a thin line,
/// and smooth pressure-driven flow buildup for ambient lighting & cast shadows.
fn airbrush_soft() -> Brush {
    let mut brush = hokusai::myb::from_str(PEN).expect("pen");
    set_const(&mut brush, BrushSetting::Hardness, 0.10);
    set_const(&mut brush, BrushSetting::AntiAliasing, 1.0);
    set_const(&mut brush, BrushSetting::DabsPerActualRadius, 4.6);
    set_const(&mut brush, BrushSetting::DabsPerBasicRadius, 0.0);
    set_const(&mut brush, BrushSetting::DabsPerSecond, 18.0);
    set_const(&mut brush, BrushSetting::OpaqueLinearize, 0.90);

    // Keep radius broad even at light pressure (-0.12 log ≈ 89% width).
    set_const(&mut brush, BrushSetting::Radius, 1.0);
    push_curve(
        &mut brush,
        BrushSetting::Radius,
        BrushInput::Pressure,
        vec![(0.0, -0.12), (1.0, 0.0)],
    );

    set_const(&mut brush, BrushSetting::Opaque, 0.34);
    push_curve(
        &mut brush,
        BrushSetting::Opaque,
        BrushInput::Pressure,
        vec![(0.0, -0.28), (0.5, -0.10), (1.0, 0.16)],
    );
    set_const(&mut brush, BrushSetting::OpaqueMultiply, 0.0);
    push_curve(
        &mut brush,
        BrushSetting::OpaqueMultiply,
        BrushInput::Pressure,
        vec![(0.0, 0.0), (0.35, 0.22), (0.7, 0.62), (1.0, 1.0)],
    );
    brush
}

/// Flow Airbrush (流量喷笔): feathered medium-soft edge (`Hardness = 0.26`),
/// strictly constant diameter controlled by the S slider, and quadratic
/// low-base pressure-to-flow response for silky layered lighting & shading.
fn airbrush_flow() -> Brush {
    let mut brush = hokusai::myb::from_str(PEN).expect("pen");
    set_const(&mut brush, BrushSetting::Hardness, 0.26);
    set_const(&mut brush, BrushSetting::AntiAliasing, 1.0);
    set_const(&mut brush, BrushSetting::DabsPerActualRadius, 4.5);
    set_const(&mut brush, BrushSetting::DabsPerBasicRadius, 0.0);
    set_const(&mut brush, BrushSetting::DabsPerSecond, 0.0);
    set_const(&mut brush, BrushSetting::OpaqueLinearize, 0.90);

    // Constant width: stylus pressure modulates flow only.
    set_const(&mut brush, BrushSetting::Radius, 1.0);

    set_const(&mut brush, BrushSetting::Opaque, 0.22);
    push_curve(
        &mut brush,
        BrushSetting::Opaque,
        BrushInput::Pressure,
        vec![(0.0, -0.19), (0.55, -0.06), (1.0, 0.20)],
    );
    set_const(&mut brush, BrushSetting::OpaqueMultiply, 0.0);
    push_curve(
        &mut brush,
        BrushSetting::OpaqueMultiply,
        BrushInput::Pressure,
        vec![(0.0, 0.0), (0.25, 0.10), (0.6, 0.44), (1.0, 1.0)],
    );
    brush
}

/// Hard Flow Airbrush (硬边喷笔): crisp anti-aliased rim (`Hardness = 0.72`),
/// constant width, pressure drives flow — ideal for cel-shaded rim light & shadows.
fn airbrush_hard() -> Brush {
    let mut brush = airbrush_flow();
    set_const(&mut brush, BrushSetting::Hardness, 0.72);
    set_const(&mut brush, BrushSetting::DabsPerActualRadius, 3.8);
    set_const(&mut brush, BrushSetting::Opaque, 0.30);
    push_curve(
        &mut brush,
        BrushSetting::Opaque,
        BrushInput::Pressure,
        vec![(0.0, -0.25), (0.5, -0.08), (1.0, 0.22)],
    );
    brush
}

/// Textured Grain Airbrush (肌理喷笔): soft airbrush profile paired with `fine-noise`
/// grain tooth for atmospheric textured lighting & shadow gradients.
fn airbrush_grain() -> Brush {
    let mut brush = airbrush_soft();
    set_const(&mut brush, BrushSetting::Hardness, 0.16);
    set_const(&mut brush, BrushSetting::DabsPerSecond, 0.0);
    set_const(&mut brush, BrushSetting::Opaque, 0.38);
    push_curve(
        &mut brush,
        BrushSetting::Opaque,
        BrushInput::Pressure,
        vec![(0.0, -0.30), (0.5, -0.08), (1.0, 0.24)],
    );
    brush
}

/// G-Pen (G笔 · 强压感): high-contrast comic/anime inking nib with razor-thin
/// entry/exit and full ink density.
fn gpen_brush() -> Brush {
    let mut brush = hokusai::myb::from_str(PEN).expect("pen");
    set_const(&mut brush, BrushSetting::Hardness, 0.92);
    set_const(&mut brush, BrushSetting::AntiAliasing, 1.0);
    set_const(&mut brush, BrushSetting::DabsPerActualRadius, 3.6);
    set_const(&mut brush, BrushSetting::DabsPerBasicRadius, 0.4);
    set_const(&mut brush, BrushSetting::Opaque, 1.05);
    set_const(&mut brush, BrushSetting::Radius, 1.0);
    push_curve(
        &mut brush,
        BrushSetting::Radius,
        BrushInput::Pressure,
        vec![(0.0, -1.45), (0.28, -0.78), (0.68, 0.12), (1.0, 0.55)],
    );
    set_const(&mut brush, BrushSetting::OpaqueMultiply, 0.0);
    push_curve(
        &mut brush,
        BrushSetting::OpaqueMultiply,
        BrushInput::Pressure,
        vec![(0.0, 0.0), (0.06, 0.92), (1.0, 1.0)],
    );
    brush
}

/// Fineliner / Monoline (针管笔 · 定宽): uniform constant line width and crisp
/// full-opacity ink for clean contour work, architecture, and mouse/touch drawing.
fn fineliner_brush() -> Brush {
    let mut brush = hokusai::myb::from_str(PEN).expect("pen");
    set_const(&mut brush, BrushSetting::Hardness, 0.94);
    set_const(&mut brush, BrushSetting::AntiAliasing, 1.0);
    set_const(&mut brush, BrushSetting::DabsPerActualRadius, 3.6);
    set_const(&mut brush, BrushSetting::DabsPerBasicRadius, 0.0);
    set_const(&mut brush, BrushSetting::Radius, 1.0);
    set_const(&mut brush, BrushSetting::Opaque, 1.0);
    set_const(&mut brush, BrushSetting::OpaqueMultiply, 0.0);
    push_curve(
        &mut brush,
        BrushSetting::OpaqueMultiply,
        BrushInput::Pressure,
        vec![(0.0, 0.0), (0.02, 1.0), (1.0, 1.0)],
    );
    brush
}

/// Soft Round (软边圆笔): soft edge (`Hardness = 0.32`) where stylus pressure
/// modulates both stroke width and opacity simultaneously.
fn soft_round_brush() -> Brush {
    let mut brush = hokusai::myb::from_str(PEN).expect("pen");
    set_const(&mut brush, BrushSetting::Hardness, 0.32);
    set_const(&mut brush, BrushSetting::DabsPerActualRadius, 4.0);
    set_const(&mut brush, BrushSetting::DabsPerBasicRadius, 0.0);
    set_const(&mut brush, BrushSetting::Opaque, 0.65);
    push_curve(
        &mut brush,
        BrushSetting::Opaque,
        BrushInput::Pressure,
        vec![(0.0, -0.50), (0.5, -0.10), (1.0, 0.35)],
    );
    brush
}

/// Chalk / Pastel (炭笔颗粒): dry-media organic jitter paired with `rough-charcoal` paper tooth.
fn chalk_brush() -> Brush {
    let mut brush = hokusai::myb::from_str(CHARCOAL).expect("charcoal");
    set_const(&mut brush, BrushSetting::Hardness, 0.58);
    set_const(&mut brush, BrushSetting::DabsPerActualRadius, 2.8);
    set_const(&mut brush, BrushSetting::OffsetByRandom, 0.24);
    set_const(&mut brush, BrushSetting::RadiusByRandom, 0.22);
    set_const(&mut brush, BrushSetting::EllipticalDabRatio, 1.35);
    push_curve(
        &mut brush,
        BrushSetting::EllipticalDabAngle,
        BrushInput::Random,
        vec![(0.0, 0.0), (1.0, 180.0)],
    );
    brush
}

/// Grain Spray / Flicks (噪点喷溅): scattered stipple particles for textured
/// rim light, dust, freckles, and halftone-style shadow noise.
fn grain_spray_brush() -> Brush {
    let mut brush = hokusai::myb::from_str(PEN).expect("pen");
    set_const(&mut brush, BrushSetting::Hardness, 0.78);
    set_const(&mut brush, BrushSetting::DabsPerActualRadius, 0.0);
    set_const(&mut brush, BrushSetting::DabsPerBasicRadius, 2.2);
    set_const(&mut brush, BrushSetting::OffsetByRandom, 0.92);
    set_const(&mut brush, BrushSetting::RadiusByRandom, 0.72);
    // Shrink individual droplets relative to the overall spray cone.
    set_const(&mut brush, BrushSetting::Radius, 1.0);
    push_curve(
        &mut brush,
        BrushSetting::Radius,
        BrushInput::Pressure,
        vec![(0.0, -1.1), (1.0, -0.65)],
    );
    set_const(&mut brush, BrushSetting::Opaque, 0.75);
    set_const(&mut brush, BrushSetting::OpaqueMultiply, 0.0);
    push_curve(
        &mut brush,
        BrushSetting::OpaqueMultiply,
        BrushInput::Pressure,
        vec![(0.0, 0.0), (0.2, 0.35), (1.0, 1.0)],
    );
    brush
}

/// Flat Impasto (平头厚涂笔): directional flat bristle (`EllipticalDabRatio = 2.6`)
/// that rotates along the stroke direction and picks up underlying canvas color.
fn impasto_flat_brush() -> Brush {
    let mut brush = hokusai::myb::from_str(BRUSH).expect("brush");
    set_const(&mut brush, BrushSetting::Hardness, 0.78);
    set_const(&mut brush, BrushSetting::EllipticalDabRatio, 2.6);
    set_const(&mut brush, BrushSetting::EllipticalDabAngle, 90.0);
    push_curve(
        &mut brush,
        BrushSetting::EllipticalDabAngle,
        BrushInput::Direction,
        vec![(0.0, 0.0), (180.0, 180.0)],
    );
    set_const(&mut brush, BrushSetting::DirectionFilter, 2.0);
    set_const(&mut brush, BrushSetting::DabsPerActualRadius, 3.6);
    set_const(&mut brush, BrushSetting::DabsPerBasicRadius, 0.3);
    set_const(&mut brush, BrushSetting::Smudge, 0.34);
    push_curve(
        &mut brush,
        BrushSetting::Smudge,
        BrushInput::Pressure,
        vec![(0.0, 0.30), (0.6, 0.0), (1.0, -0.22)],
    );
    set_const(&mut brush, BrushSetting::SmudgeLength, 0.55);
    brush
}

/// Dry Ink (干墨 · 枯笔飞白): crisp hard-edged inking nib with zero smudge,
/// strong paper tooth cutoff, and progressive stroke depletion.
fn dry_ink_brush() -> Brush {
    let mut brush = hokusai::myb::from_str(PEN).expect("pen");
    set_const(&mut brush, BrushSetting::Hardness, 0.86);
    set_const(&mut brush, BrushSetting::DabsPerActualRadius, 3.2);
    set_const(&mut brush, BrushSetting::DabsPerBasicRadius, 0.0);
    set_const(&mut brush, BrushSetting::Smudge, 0.0);
    set_const(&mut brush, BrushSetting::Opaque, 0.96);
    push_curve(
        &mut brush,
        BrushSetting::Opaque,
        BrushInput::Pressure,
        vec![(0.0, -0.38), (0.55, -0.04), (1.0, 0.08)],
    );
    brush
}

/// Wet Ink (湿墨 · 晕染水痕): luminous translucent ink that pools on slow strokes,
/// picks up underlying wet pigment, and deposits a darker watercolor/wet-ink rim.
fn wet_ink_brush() -> Brush {
    let mut brush = hokusai::myb::from_str(PEN).expect("pen");
    set_const(&mut brush, BrushSetting::Hardness, 0.46);
    set_const(&mut brush, BrushSetting::DabsPerActualRadius, 4.0);
    set_const(&mut brush, BrushSetting::DabsPerBasicRadius, 0.0);
    set_const(&mut brush, BrushSetting::OpaqueLinearize, 0.85);
    set_const(&mut brush, BrushSetting::Opaque, 0.58);
    push_curve(
        &mut brush,
        BrushSetting::Opaque,
        BrushInput::Pressure,
        vec![(0.0, -0.18), (0.5, 0.0), (1.0, 0.24)],
    );
    set_const(&mut brush, BrushSetting::OpaqueMultiply, 0.55);
    push_curve(
        &mut brush,
        BrushSetting::OpaqueMultiply,
        BrushInput::Pressure,
        vec![(0.0, 0.35), (0.3, 0.72), (1.0, 1.0)],
    );
    set_const(&mut brush, BrushSetting::Smudge, 0.18);
    push_curve(
        &mut brush,
        BrushSetting::Smudge,
        BrushInput::Pressure,
        vec![(0.0, 0.12), (1.0, -0.08)],
    );
    set_const(&mut brush, BrushSetting::SmudgeLength, 0.68);
    brush
}

/// Linen Dry Brush (亚麻干刷): flat bristle grazing strong `canvas-weave` texture.
fn canvas_dry_brush() -> Brush {
    let mut brush = impasto_flat_brush();
    set_const(&mut brush, BrushSetting::Hardness, 0.65);
    set_const(&mut brush, BrushSetting::Smudge, 0.15);
    set_const(&mut brush, BrushSetting::Opaque, 0.85);
    push_curve(
        &mut brush,
        BrushSetting::Opaque,
        BrushInput::Pressure,
        vec![(0.0, -0.55), (0.5, -0.15), (1.0, 0.15)],
    );
    brush
}

/// Watercolor Wash (水彩晕染): translucent wet glaze that picks up and blends
/// underlying colors with subtle cold-press paper tooth.
fn watercolor_brush() -> Brush {
    let mut brush = hokusai::myb::from_str(PEN).expect("pen");
    set_const(&mut brush, BrushSetting::Hardness, 0.36);
    set_const(&mut brush, BrushSetting::DabsPerActualRadius, 4.0);
    set_const(&mut brush, BrushSetting::DabsPerBasicRadius, 0.0);
    set_const(&mut brush, BrushSetting::OpaqueLinearize, 0.85);
    set_const(&mut brush, BrushSetting::Opaque, 0.28);
    push_curve(
        &mut brush,
        BrushSetting::Opaque,
        BrushInput::Pressure,
        vec![(0.0, -0.20), (0.5, -0.04), (1.0, 0.24)],
    );
    set_const(&mut brush, BrushSetting::OpaqueMultiply, 0.0);
    push_curve(
        &mut brush,
        BrushSetting::OpaqueMultiply,
        BrushInput::Pressure,
        vec![(0.0, 0.0), (0.25, 0.30), (1.0, 1.0)],
    );
    set_const(&mut brush, BrushSetting::Smudge, 0.46);
    push_curve(
        &mut brush,
        BrushSetting::Smudge,
        BrushInput::Pressure,
        vec![(0.0, 0.28), (1.0, -0.20)],
    );
    set_const(&mut brush, BrushSetting::SmudgeLength, 0.78);
    brush
}

/// Soft Wet Blender (柔和混色笔): high-smudge smooth blender that pulls and
/// softens existing layer colors without injecting heavy new pigment.
fn blender_soft_brush() -> Brush {
    let mut brush = hokusai::myb::from_str(PEN).expect("pen");
    set_const(&mut brush, BrushSetting::Hardness, 0.18);
    set_const(&mut brush, BrushSetting::DabsPerActualRadius, 4.6);
    set_const(&mut brush, BrushSetting::DabsPerBasicRadius, 0.0);
    set_const(&mut brush, BrushSetting::Radius, 1.0);
    push_curve(
        &mut brush,
        BrushSetting::Radius,
        BrushInput::Pressure,
        vec![(0.0, -0.15), (1.0, 0.0)],
    );
    set_const(&mut brush, BrushSetting::Opaque, 0.48);
    push_curve(
        &mut brush,
        BrushSetting::Opaque,
        BrushInput::Pressure,
        vec![(0.0, -0.32), (0.5, -0.05), (1.0, 0.25)],
    );
    set_const(&mut brush, BrushSetting::OpaqueMultiply, 0.0);
    push_curve(
        &mut brush,
        BrushSetting::OpaqueMultiply,
        BrushInput::Pressure,
        vec![(0.0, 0.0), (0.2, 0.25), (1.0, 1.0)],
    );
    set_const(&mut brush, BrushSetting::Smudge, 0.92);
    set_const(&mut brush, BrushSetting::SmudgeLength, 0.85);
    brush
}

/// Dab fallback kept for library loading. The willow presets fill a closed
/// region in `willow.rs`; this nib is what a shell would see if it asked for
/// the `.myb` without going through the session.
/// Shared willow nib: hard ink, hairline at light pressure, full width when pressed.
fn willow_base() -> Brush {
    let mut brush = hokusai::myb::from_str(PEN).expect("pen");
    set_const(&mut brush, BrushSetting::Hardness, 0.92);
    set_const(&mut brush, BrushSetting::AntiAliasing, 1.0);
    set_const(&mut brush, BrushSetting::DabsPerActualRadius, 3.8);
    set_const(&mut brush, BrushSetting::DabsPerBasicRadius, 0.2);
    set_const(&mut brush, BrushSetting::Radius, 1.0);
    push_curve(
        &mut brush,
        BrushSetting::Radius,
        BrushInput::Pressure,
        vec![(0.0, -2.05), (0.22, -1.15), (0.55, -0.18), (1.0, 0.42)],
    );
    set_const(&mut brush, BrushSetting::Opaque, 1.0);
    set_const(&mut brush, BrushSetting::OpaqueMultiply, 0.0);
    push_curve(
        &mut brush,
        BrushSetting::OpaqueMultiply,
        BrushInput::Pressure,
        vec![(0.0, 0.0), (0.04, 0.94), (1.0, 1.0)],
    );
    brush
}

/// Classic willow (经典柳叶笔): closed region from the press point back to the tip.
fn willow_brush() -> Brush {
    willow_base()
}

/// Edge willow (排边柳叶): the same closed region with a harder, crisper rim.
fn willow_edge_brush() -> Brush {
    let mut brush = willow_base();
    set_const(&mut brush, BrushSetting::Hardness, 0.99);
    set_const(&mut brush, BrushSetting::AntiAliasing, 0.55);
    brush
}

/// Fine leaf (细形叶): the same closed region with a tighter edge.
fn willow_fine_brush() -> Brush {
    let mut brush = willow_base();
    set_const(&mut brush, BrushSetting::Radius, 0.42);
    brush
}

/// Dual-band willow (双色横版): the closed fill stays solid, and the closing edge reads lighter in the middle.
///
/// The engine still paints one foreground color. The lighter center applies only
/// to the outline, so the filled region stays one tone.
fn willow_dual_brush() -> Brush {
    let mut brush = willow_base();
    set_const(&mut brush, BrushSetting::EllipticalDabRatio, 1.85);
    set_const(&mut brush, BrushSetting::Opaque, 0.78);
    push_curve(
        &mut brush,
        BrushSetting::Opaque,
        BrushInput::Pressure,
        vec![(0.0, -0.35), (0.5, -0.08), (1.0, 0.12)],
    );
    brush
}

/// Blur willow (模糊柳叶): a soft-edged closed region for shading rather than line art.
fn willow_blur_brush() -> Brush {
    let mut brush = willow_base();
    set_const(&mut brush, BrushSetting::Hardness, 0.2);
    set_const(&mut brush, BrushSetting::Opaque, 0.62);
    push_curve(
        &mut brush,
        BrushSetting::Opaque,
        BrushInput::Pressure,
        vec![(0.0, -0.45), (0.5, -0.1), (1.0, 0.2)],
    );
    brush
}
