// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! CPU blend of one straight-RGBA pixel onto another.
//!
//! `source-over` stays on the integer path the slice-2 tests lock in.
//! Every other mode uses the W3C non-premultiplied blend, then un-premultiplies.

/// How a layer composites onto the buffer below it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BlendMode {
    SourceOver,
    Multiply,
    Screen,
    Overlay,
    Darken,
    Lighten,
    ColorDodge,
    ColorBurn,
    HardLight,
    SoftLight,
    Difference,
    Exclusion,
    Hue,
    Saturation,
    Color,
    Luminosity,
    LinearBurn,
    LinearDodge,
    DarkerColor,
    LighterColor,
}

impl BlendMode {
    /// Parses a canvas-style blend name. Unknown names are rejected.
    pub fn parse(name: &str) -> Option<Self> {
        Some(match name {
            "source-over" => Self::SourceOver,
            "multiply" => Self::Multiply,
            "screen" => Self::Screen,
            "overlay" => Self::Overlay,
            "darken" => Self::Darken,
            "lighten" => Self::Lighten,
            "color-dodge" => Self::ColorDodge,
            "color-burn" => Self::ColorBurn,
            "hard-light" => Self::HardLight,
            "soft-light" => Self::SoftLight,
            "difference" => Self::Difference,
            "exclusion" => Self::Exclusion,
            "hue" => Self::Hue,
            "saturation" => Self::Saturation,
            "color" => Self::Color,
            "luminosity" => Self::Luminosity,
            "linear-burn" => Self::LinearBurn,
            "linear-dodge" => Self::LinearDodge,
            "darker-color" => Self::DarkerColor,
            "lighter-color" => Self::LighterColor,
            _ => return None,
        })
    }

    /// Canvas-style name stored on the layer and shown by the shell.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::SourceOver => "source-over",
            Self::Multiply => "multiply",
            Self::Screen => "screen",
            Self::Overlay => "overlay",
            Self::Darken => "darken",
            Self::Lighten => "lighten",
            Self::ColorDodge => "color-dodge",
            Self::ColorBurn => "color-burn",
            Self::HardLight => "hard-light",
            Self::SoftLight => "soft-light",
            Self::Difference => "difference",
            Self::Exclusion => "exclusion",
            Self::Hue => "hue",
            Self::Saturation => "saturation",
            Self::Color => "color",
            Self::Luminosity => "luminosity",
            Self::LinearBurn => "linear-burn",
            Self::LinearDodge => "linear-dodge",
            Self::DarkerColor => "darker-color",
            Self::LighterColor => "lighter-color",
        }
    }
}

/// Blends `src` onto `dst`. `opacity_u8` scales the source alpha (255 = unchanged).
pub fn blend_pixel(dst: &mut [u8], src: [u8; 4], opacity_u8: u32, mode: BlendMode) {
    if mode == BlendMode::SourceOver {
        source_over(dst, src, opacity_u8);
        return;
    }
    let sa = (src[3] as f32 / 255.0) * (opacity_u8 as f32 / 255.0);
    let da = dst[3] as f32 / 255.0;
    if sa <= 0.0 {
        return;
    }
    let out_a = sa + da * (1.0 - sa);
    if out_a <= 0.0 {
        dst[..4].fill(0);
        return;
    }
    for channel in 0..3 {
        let cs = src[channel] as f32 / 255.0;
        let cb = dst[channel] as f32 / 255.0;
        let blended = channel_blend(cb, cs, channel, src, dst, mode);
        let co = sa * (1.0 - da) * cs + sa * da * blended + (1.0 - sa) * da * cb;
        dst[channel] = (co / out_a * 255.0).round().clamp(0.0, 255.0) as u8;
    }
    dst[3] = (out_a * 255.0).round().clamp(0.0, 255.0) as u8;
}

/// Integer source-over. Matches the slice-2 composite byte for byte.
fn source_over(dst: &mut [u8], src: [u8; 4], opacity_u8: u32) {
    let sa = src[3] as u32 * opacity_u8 / 255;
    let da = dst[3] as u32;
    let inv = 255 - sa;
    let out_a = sa + da * inv / 255;
    if out_a == 0 {
        dst[..4].fill(0);
        return;
    }
    for channel in 0..3 {
        let mixed = src[channel] as u32 * sa + dst[channel] as u32 * da * inv / 255;
        dst[channel] = (mixed / out_a).min(255) as u8;
    }
    dst[3] = out_a.min(255) as u8;
}

fn channel_blend(cb: f32, cs: f32, channel: usize, src: [u8; 4], dst: &[u8], mode: BlendMode) -> f32 {
    match mode {
        BlendMode::SourceOver => cs,
        BlendMode::Multiply => cb * cs,
        BlendMode::Screen => cb + cs - cb * cs,
        BlendMode::Overlay => hard_light(cs, cb),
        BlendMode::Darken => cb.min(cs),
        BlendMode::Lighten => cb.max(cs),
        BlendMode::ColorDodge => {
            if cs >= 1.0 {
                1.0
            } else {
                (cb / (1.0 - cs)).min(1.0)
            }
        }
        BlendMode::ColorBurn => {
            if cs <= 0.0 {
                0.0
            } else {
                1.0 - ((1.0 - cb) / cs).min(1.0)
            }
        }
        BlendMode::HardLight => hard_light(cb, cs),
        BlendMode::SoftLight => soft_light(cb, cs),
        BlendMode::Difference => (cb - cs).abs(),
        BlendMode::Exclusion => cb + cs - 2.0 * cb * cs,
        BlendMode::LinearBurn => (cb + cs - 1.0).max(0.0),
        BlendMode::LinearDodge => (cb + cs).min(1.0),
        BlendMode::DarkerColor => {
            let cs_rgb = rgb_unit(src);
            let cb_rgb = [dst[0] as f32 / 255.0, dst[1] as f32 / 255.0, dst[2] as f32 / 255.0];
            if lum(cs_rgb) < lum(cb_rgb) { cs } else { cb }
        }
        BlendMode::LighterColor => {
            let cs_rgb = rgb_unit(src);
            let cb_rgb = [dst[0] as f32 / 255.0, dst[1] as f32 / 255.0, dst[2] as f32 / 255.0];
            if lum(cs_rgb) > lum(cb_rgb) { cs } else { cb }
        }
        BlendMode::Hue | BlendMode::Saturation | BlendMode::Color | BlendMode::Luminosity => {
            let cs_rgb = rgb_unit(src);
            let cb_rgb = [dst[0] as f32 / 255.0, dst[1] as f32 / 255.0, dst[2] as f32 / 255.0];
            non_separable(cb_rgb, cs_rgb, mode)[channel]
        }
    }
}

fn hard_light(cb: f32, cs: f32) -> f32 {
    if cs <= 0.5 {
        2.0 * cb * cs
    } else {
        1.0 - 2.0 * (1.0 - cb) * (1.0 - cs)
    }
}

fn soft_light(cb: f32, cs: f32) -> f32 {
    let d = if cb <= 0.25 {
        ((16.0 * cb - 12.0) * cb + 4.0) * cb
    } else {
        cb.sqrt()
    };
    if cs <= 0.5 {
        cb - (1.0 - 2.0 * cs) * cb * (1.0 - cb)
    } else {
        cb + (2.0 * cs - 1.0) * (d - cb)
    }
}

fn rgb_unit(px: [u8; 4]) -> [f32; 3] {
    [px[0] as f32 / 255.0, px[1] as f32 / 255.0, px[2] as f32 / 255.0]
}

fn non_separable(cb: [f32; 3], cs: [f32; 3], mode: BlendMode) -> [f32; 3] {
    match mode {
        BlendMode::Hue => set_sat(set_lum(cs, lum(cb)), sat(cb)),
        BlendMode::Saturation => set_sat(set_lum(cb, lum(cb)), sat(cs)),
        BlendMode::Color => set_lum(cs, lum(cb)),
        BlendMode::Luminosity => set_lum(cb, lum(cs)),
        _ => cb,
    }
}

fn lum(rgb: [f32; 3]) -> f32 {
    0.3 * rgb[0] + 0.59 * rgb[1] + 0.11 * rgb[2]
}

fn sat(rgb: [f32; 3]) -> f32 {
    rgb.iter().copied().fold(0.0_f32, f32::max) - rgb.iter().copied().fold(1.0_f32, f32::min)
}

fn set_lum(mut rgb: [f32; 3], target: f32) -> [f32; 3] {
    let delta = target - lum(rgb);
    for channel in &mut rgb {
        *channel += delta;
    }
    clip_color(rgb)
}

fn clip_color(mut rgb: [f32; 3]) -> [f32; 3] {
    let l = lum(rgb);
    let min = rgb.iter().copied().fold(1.0_f32, f32::min);
    let max = rgb.iter().copied().fold(0.0_f32, f32::max);
    if min < 0.0 && l != min {
        for channel in &mut rgb {
            *channel = l + (*channel - l) * l / (l - min);
        }
    }
    if max > 1.0 && max != l {
        for channel in &mut rgb {
            *channel = l + (*channel - l) * (1.0 - l) / (max - l);
        }
    }
    rgb
}

fn set_sat(rgb: [f32; 3], target: f32) -> [f32; 3] {
    let mut order = [0_usize, 1, 2];
    order.sort_by(|a, b| rgb[*a].partial_cmp(&rgb[*b]).unwrap_or(std::cmp::Ordering::Equal));
    let (min_i, mid_i, max_i) = (order[0], order[1], order[2]);
    let mut out = rgb;
    if (out[max_i] - out[min_i]).abs() < f32::EPSILON {
        out[mid_i] = 0.0;
        out[max_i] = 0.0;
    } else {
        out[mid_i] = (out[mid_i] - out[min_i]) * target / (out[max_i] - out[min_i]);
        out[max_i] = target;
    }
    out[min_i] = 0.0;
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extended_blend_modes_parse_and_compute() {
        for name in ["linear-burn", "linear-dodge", "darker-color", "lighter-color"] {
            let parsed = BlendMode::parse(name).expect("blend mode should parse");
            assert_eq!(parsed.as_str(), name);
        }
        // Linear Dodge adds channels (glow / add).
        let mut dst = [100u8, 120, 50, 255];
        blend_pixel(&mut dst, [100, 150, 80, 255], 255, BlendMode::LinearDodge);
        assert_eq!(dst, [200, 255, 130, 255]);

        // Linear Burn darkens linearly: cb + cs - 1.
        let mut dst2 = [200u8, 100, 180, 255];
        blend_pixel(&mut dst2, [150, 100, 200, 255], 255, BlendMode::LinearBurn);
        assert_eq!(dst2[1], 0);
        assert!(dst2[0] > 80 && dst2[0] < 110);

        // DarkerColor picks the lower-luminance whole pixel without mixing channels.
        let mut dst3 = [220u8, 220, 220, 255];
        blend_pixel(&mut dst3, [40, 200, 30, 255], 255, BlendMode::DarkerColor);
        assert_eq!(dst3, [40, 200, 30, 255]);

        // LighterColor keeps the higher-luminance whole pixel.
        let mut dst4 = [220u8, 220, 220, 255];
        blend_pixel(&mut dst4, [40, 200, 30, 255], 255, BlendMode::LighterColor);
        assert_eq!(dst4, [220, 220, 220, 255]);
    }
}
