// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Pure-Rust non-destructive previewable layer filters and color adjustments.
//!
//! Shared identically across all 7 platforms via `hcp-document`. The layer-filter
//! list writes these ops; `EdgeEffect` stays available for the older edge path.

#[path = "filter_pixels.rs"]
mod filter_pixels;

pub use filter_pixels::{GridLineMode, HalftoneEffect, ToneShift};

/// Edge Fx rendering style (matching Huashijie Pro edge effects).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EdgeMode {
    /// Solid or soft outer outline around opaque pixels.
    Stroke,
    /// Pigment-pooling darkened inner rim mimicking watercolor drying edges.
    Watercolor,
}

/// Layer pixel adjustment or filter operation.
#[derive(Clone, Debug, PartialEq)]
pub enum FilterOp {
    /// Hue `-180..=180` deg, saturation/lightness/contrast `-100..=100`.
    Hsl {
        hue: f32,
        saturation: f32,
        lightness: f32,
        contrast: f32,
    },
    /// Shadows, midtones, and highlights, each `-100..=100` per channel.
    ColorBalance {
        shadows: ToneShift,
        midtones: ToneShift,
        highlights: ToneShift,
        preserve_luma: bool,
    },
    /// Fast 3-pass premultiplied separable box blur. Radius `0..=250`, `0` is identity.
    GaussianBlur { radius: f32 },
    /// Watercolor rim or outer stroke effect.
    EdgeEffect {
        mode: EdgeMode,
        width: u32,
        /// Effect intensity `0.0..=1.0`.
        strength: f32,
        /// Edge sharpness `0.0..=1.0`.
        hardness: f32,
        color: [u8; 4],
    },
    /// Per-channel curves. Each point is input/output `0..=255`.
    Curves {
        rgb: Vec<(u8, u8)>,
        red: Vec<(u8, u8)>,
        green: Vec<(u8, u8)>,
        blue: Vec<(u8, u8)>,
    },
    /// Luma-to-gradient remap. `strength` is `0..=100`.
    GradientMap {
        start: [u8; 3],
        end: [u8; 3],
        strength: f32,
    },
    /// Directional blur. Angle `-180..=180`, distance `0..=999`.
    MotionBlur { angle: f32, distance: u32 },
    /// Radial zoom blur. Amount and center radius `0..=100`; center is `0..=1`.
    PerspectiveBlur {
        amount: f32,
        center_radius: f32,
        center_x: f32,
        center_y: f32,
    },
    /// Grid overlay or extracted line art.
    GridLine {
        mode: GridLineMode,
        width: u32,
        spacing: u32,
        hide_grid: bool,
        mono: bool,
    },
    /// Dense per-pixel noise. Amount `0..=100`.
    Noise { amount: f32, color: bool },
    /// Sparse film grain. Strength `0..=100`. Separate from `Noise`.
    Grain { strength: f32, color: bool },
    /// Unsharp mask. Amount `0..=500`. Radius and threshold stay fixed.
    Sharpen { amount: f32 },
    /// Invert RGB, keep alpha.
    Invert,
    /// Radial channel offset. Strength `0..=100`; center is `0..=1`.
    Chromatic {
        strength: f32,
        center_x: f32,
        center_y: f32,
    },
    /// Edge image. Strength `0..=100`.
    FindEdges { strength: f32 },
    /// Rewrite alpha from luma.
    LumaToAlpha,
    /// Bright-pixel glow. Amount `0..=100`, spread `0..=250`.
    Glow { amount: f32, spread: u32 },
    /// Halftone dots. Size `3..=100`.
    Halftone { size: u32, effect: HalftoneEffect },
    /// Block average. Size `2..=200`.
    Mosaic { size: u32 },
    /// Oil-paint stylization. Strength `0..=10`.
    OilPaint { strength: u32 },
    /// Fixed-light emboss. Strength `0..=100`.
    Emboss { strength: f32 },
    /// Band shift. Height `1..=64`, strength and color shift `0..=100`.
    Glitch {
        height: u32,
        strength: f32,
        color_shift: f32,
    },
}

/// True when this op rewrites alpha and must not commit on an alpha-locked layer.
pub fn filter_rewrites_alpha(op: &FilterOp) -> bool {
    matches!(op, FilterOp::LumaToAlpha)
}

/// Applies `op` reading from `src` and writing straight RGBA8 into `dst`.
/// Respects optional A8 `selection` mask and `alpha_lock`.
pub fn apply_filter(
    src: &[u8],
    dst: &mut [u8],
    width: u32,
    height: u32,
    op: FilterOp,
    selection: Option<&[u8]>,
    alpha_lock: bool,
) {
    let expected = (width as usize).saturating_mul(height as usize).saturating_mul(4);
    if src.len() != expected || dst.len() != expected {
        return;
    }
    match op {
        FilterOp::Hsl {
            hue,
            saturation,
            lightness,
            contrast,
        } => apply_hsl(src, dst, hue, saturation, lightness, contrast),
        FilterOp::ColorBalance {
            shadows,
            midtones,
            highlights,
            preserve_luma,
        } => apply_color_balance(src, dst, shadows, midtones, highlights, preserve_luma),
        FilterOp::GaussianBlur { radius } => apply_gaussian_blur(src, dst, width, height, radius),
        FilterOp::EdgeEffect {
            mode,
            width: edge_w,
            strength,
            hardness,
            color,
        } => apply_edge_effect(src, dst, width, height, mode, edge_w, strength, hardness, color),
        FilterOp::Curves { rgb, red, green, blue } => {
            filter_pixels::apply_curves(src, dst, &rgb, &red, &green, &blue)
        }
        FilterOp::GradientMap { start, end, strength } => {
            filter_pixels::apply_gradient_map(src, dst, start, end, strength)
        }
        FilterOp::MotionBlur { angle, distance } => {
            filter_pixels::apply_motion_blur(src, dst, width, height, angle, distance)
        }
        FilterOp::PerspectiveBlur {
            amount,
            center_radius,
            center_x,
            center_y,
        } => filter_pixels::apply_perspective_blur(
            src,
            dst,
            width,
            height,
            amount,
            center_radius,
            center_x,
            center_y,
        ),
        FilterOp::GridLine {
            mode,
            width: stroke,
            spacing,
            hide_grid,
            mono,
        } => filter_pixels::apply_grid_line(src, dst, width, height, mode, stroke, spacing, hide_grid, mono),
        FilterOp::Noise { amount, color } => filter_pixels::apply_noise(src, dst, width, height, amount, color),
        FilterOp::Grain { strength, color } => {
            filter_pixels::apply_grain(src, dst, width, height, strength, color)
        }
        FilterOp::Sharpen { amount } => filter_pixels::apply_sharpen(src, dst, width, height, amount),
        FilterOp::Invert => filter_pixels::apply_invert(src, dst),
        FilterOp::Chromatic {
            strength,
            center_x,
            center_y,
        } => filter_pixels::apply_chromatic(src, dst, width, height, strength, center_x, center_y),
        FilterOp::FindEdges { strength } => filter_pixels::apply_find_edges(src, dst, width, height, strength),
        FilterOp::LumaToAlpha => filter_pixels::apply_luma_to_alpha(src, dst),
        FilterOp::Glow { amount, spread } => filter_pixels::apply_glow(src, dst, width, height, amount, spread),
        FilterOp::Halftone { size, effect } => {
            filter_pixels::apply_halftone(src, dst, width, height, size, effect)
        }
        FilterOp::Mosaic { size } => filter_pixels::apply_mosaic(src, dst, width, height, size),
        FilterOp::OilPaint { strength } => filter_pixels::apply_oil_paint(src, dst, width, height, strength),
        FilterOp::Emboss { strength } => filter_pixels::apply_emboss(src, dst, width, height, strength),
        FilterOp::Glitch {
            height: band,
            strength,
            color_shift,
        } => filter_pixels::apply_glitch(src, dst, width, height, band, strength, color_shift),
    }

    if let Some(sel) = selection {
        let count = (width as usize) * (height as usize);
        for i in 0..count {
            let cov = sel.get(i).copied().unwrap_or(0);
            if cov == 255 {
                continue;
            }
            let at = i * 4;
            if cov == 0 {
                dst[at..at + 4].copy_from_slice(&src[at..at + 4]);
            } else {
                let c = u32::from(cov);
                let inv = 255 - c;
                for ch in 0..4 {
                    dst[at + ch] = ((u32::from(src[at + ch]) * inv + u32::from(dst[at + ch]) * c) / 255) as u8;
                }
            }
        }
    }

    // Transparency lock keeps the original alpha for every filter, including
    // brightness-to-alpha. That session may still open, but confirm stays unavailable.
    if alpha_lock {
        let count = (width as usize) * (height as usize);
        for i in 0..count {
            let at = i * 4;
            let orig_a = src[at + 3];
            if orig_a == 0 {
                dst[at..at + 4].fill(0);
            } else {
                dst[at + 3] = orig_a;
            }
        }
    }
}

/// Hue, saturation, and lightness, then contrast around mid gray.
fn apply_hsl(src: &[u8], dst: &mut [u8], hue_deg: f32, sat_pct: f32, light_pct: f32, contrast_pct: f32) {
    let dh = (hue_deg.clamp(-180.0, 180.0)) / 360.0;
    let ds = sat_pct.clamp(-100.0, 100.0) / 100.0;
    let dl = light_pct.clamp(-100.0, 100.0) / 100.0;
    let contrast = contrast_pct.clamp(-100.0, 100.0);
    let factor = 1.0 + contrast / 100.0;
    for (s_px, d_px) in src.chunks_exact(4).zip(dst.chunks_exact_mut(4)) {
        let a = s_px[3];
        if a == 0 {
            d_px.copy_from_slice(s_px);
            continue;
        }
        let (mut h, mut s, mut l) = rgb_to_hsl(
            f32::from(s_px[0]) / 255.0,
            f32::from(s_px[1]) / 255.0,
            f32::from(s_px[2]) / 255.0,
        );
        h = (h + dh).rem_euclid(1.0);
        s = if ds >= 0.0 {
            s + (1.0 - s) * ds
        } else {
            s * (1.0 + ds)
        }
        .clamp(0.0, 1.0);
        l = if dl >= 0.0 {
            l + (1.0 - l) * dl
        } else {
            l * (1.0 + dl)
        }
        .clamp(0.0, 1.0);
        let (mut r, mut g, mut b) = hsl_to_rgb(h, s, l);
        if contrast != 0.0 {
            r = ((r - 0.5) * factor + 0.5).clamp(0.0, 1.0);
            g = ((g - 0.5) * factor + 0.5).clamp(0.0, 1.0);
            b = ((b - 0.5) * factor + 0.5).clamp(0.0, 1.0);
        }
        d_px[0] = (r * 255.0).round().clamp(0.0, 255.0) as u8;
        d_px[1] = (g * 255.0).round().clamp(0.0, 255.0) as u8;
        d_px[2] = (b * 255.0).round().clamp(0.0, 255.0) as u8;
        d_px[3] = a;
    }
}

/// Shadows / midtones / highlights color balance, optionally restoring original luma.
fn apply_color_balance(
    src: &[u8],
    dst: &mut [u8],
    shadows: ToneShift,
    midtones: ToneShift,
    highlights: ToneShift,
    preserve_luma: bool,
) {
    let band = |shift: ToneShift| {
        (
            shift.red.clamp(-100.0, 100.0) / 100.0,
            shift.green.clamp(-100.0, 100.0) / 100.0,
            shift.blue.clamp(-100.0, 100.0) / 100.0,
        )
    };
    let (sr, sg, sb) = band(shadows);
    let (mr, mg, mb) = band(midtones);
    let (hr, hg, hb) = band(highlights);
    for (s_px, d_px) in src.chunks_exact(4).zip(dst.chunks_exact_mut(4)) {
        let a = s_px[3];
        if a == 0 {
            d_px.copy_from_slice(s_px);
            continue;
        }
        let r = f32::from(s_px[0]) / 255.0;
        let g = f32::from(s_px[1]) / 255.0;
        let b = f32::from(s_px[2]) / 255.0;
        let lum = 0.299 * r + 0.587 * g + 0.114 * b;
        let shadow_w = (1.0 - lum).powi(2);
        let high_w = lum.powi(2);
        let mid_w = 1.0 - (2.0 * lum - 1.0).powi(2);
        let dr = sr * shadow_w + mr * mid_w + hr * high_w;
        let dg = sg * shadow_w + mg * mid_w + hg * high_w;
        let db = sb * shadow_w + mb * mid_w + hb * high_w;
        let mut nr = (r + dr * 0.5).clamp(0.0, 1.0);
        let mut ng = (g + dg * 0.5).clamp(0.0, 1.0);
        let mut nb = (b + db * 0.5).clamp(0.0, 1.0);
        if preserve_luma {
            let new_lum = 0.299 * nr + 0.587 * ng + 0.114 * nb;
            if new_lum > 1.0e-4 {
                let scale = lum / new_lum;
                nr = (nr * scale).clamp(0.0, 1.0);
                ng = (ng * scale).clamp(0.0, 1.0);
                nb = (nb * scale).clamp(0.0, 1.0);
            }
        }
        d_px[0] = (nr * 255.0).round() as u8;
        d_px[1] = (ng * 255.0).round() as u8;
        d_px[2] = (nb * 255.0).round() as u8;
        d_px[3] = a;
    }
}

/// Premultiplied Gaussian approximation used by blur, sharpen, and glow.
pub(crate) fn blur_straight_rgba(src: &[u8], dst: &mut [u8], width: u32, height: u32, radius: f32) {
    apply_gaussian_blur(src, dst, width, height, radius);
}

/// Premultiplied 3-pass separable sliding-window box blur (O(W*H), independent of radius).
fn apply_gaussian_blur(src: &[u8], dst: &mut [u8], width: u32, height: u32, radius: f32) {
    let sigma = radius.clamp(0.0, 250.0);
    if sigma <= 0.0 || width == 0 || height == 0 {
        dst.copy_from_slice(src);
        return;
    }
    let w = width as usize;
    let h = height as usize;
    let count = w * h;
    // Convert to premultiplied f32 so transparent pixels never bleed black halos.
    let mut buf_a = vec![0.0f32; count * 4];
    let mut buf_b = vec![0.0f32; count * 4];
    for i in 0..count {
        let at = i * 4;
        let a = f32::from(src[at + 3]) / 255.0;
        buf_a[at] = (f32::from(src[at]) / 255.0) * a;
        buf_a[at + 1] = (f32::from(src[at + 1]) / 255.0) * a;
        buf_a[at + 2] = (f32::from(src[at + 2]) / 255.0) * a;
        buf_a[at + 3] = a;
    }

    // Split radius across 3 passes for smooth Gaussian approximation.
    let passes = box_radii_for_gauss(sigma);
    for rad in passes {
        if rad == 0 {
            continue;
        }
        box_blur_h_rgba(&buf_a, &mut buf_b, w, h, rad);
        box_blur_v_rgba(&buf_b, &mut buf_a, w, h, rad);
    }

    for i in 0..count {
        let at = i * 4;
        let a = buf_a[at + 3].clamp(0.0, 1.0);
        if a <= 1.0 / 512.0 {
            dst[at..at + 4].fill(0);
        } else {
            let inv = 255.0 / a;
            dst[at] = (buf_a[at] * inv).round().clamp(0.0, 255.0) as u8;
            dst[at + 1] = (buf_a[at + 1] * inv).round().clamp(0.0, 255.0) as u8;
            dst[at + 2] = (buf_a[at + 2] * inv).round().clamp(0.0, 255.0) as u8;
            dst[at + 3] = (a * 255.0).round().clamp(0.0, 255.0) as u8;
        }
    }
}

fn box_radii_for_gauss(sigma: f32) -> [usize; 3] {
    let ideal = ((12.0 * sigma * sigma / 3.0) + 1.0).sqrt();
    let mut wl = ideal.floor() as usize;
    if wl % 2 == 0 {
        wl = wl.saturating_sub(1);
    }
    let wu = wl + 2;
    let m_ideal = (12.0 * sigma * sigma - 3.0 * (wl * wl) as f32 - 12.0 * wl as f32 - 9.0)
        / (-4.0 * wl as f32 - 4.0);
    let m = m_ideal.round().clamp(0.0, 3.0) as usize;
    let mut out = [0usize; 3];
    for (i, slot) in out.iter_mut().enumerate() {
        let size = if i < m { wl } else { wu };
        *slot = size / 2;
    }
    out
}

fn box_blur_h_rgba(src: &[f32], dst: &mut [f32], w: usize, h: usize, r: usize) {
    let inv = 1.0 / (2 * r + 1) as f32;
    for y in 0..h {
        let row = y * w;
        let mut acc = [0.0f32; 4];
        let first = row * 4;
        for c in 0..4 {
            acc[c] = src[first + c] * (r as f32 + 1.0);
        }
        for i in 1..=r {
            let idx = (row + i.min(w - 1)) * 4;
            for c in 0..4 {
                acc[c] += src[idx + c];
            }
        }
        for x in 0..w {
            let out_at = (row + x) * 4;
            for c in 0..4 {
                dst[out_at + c] = acc[c] * inv;
            }
            let remove_x = x.saturating_sub(r);
            let add_x = (x + r + 1).min(w - 1);
            let rem_at = (row + remove_x) * 4;
            let add_at = (row + add_x) * 4;
            for c in 0..4 {
                acc[c] += src[add_at + c] - src[rem_at + c];
            }
        }
    }
}

fn box_blur_v_rgba(src: &[f32], dst: &mut [f32], w: usize, h: usize, r: usize) {
    let inv = 1.0 / (2 * r + 1) as f32;
    for x in 0..w {
        let mut acc = [0.0f32; 4];
        let first = x * 4;
        for c in 0..4 {
            acc[c] = src[first + c] * (r as f32 + 1.0);
        }
        for i in 1..=r {
            let idx = (i.min(h - 1) * w + x) * 4;
            for c in 0..4 {
                acc[c] += src[idx + c];
            }
        }
        for y in 0..h {
            let out_at = (y * w + x) * 4;
            for c in 0..4 {
                dst[out_at + c] = acc[c] * inv;
            }
            let remove_y = y.saturating_sub(r);
            let add_y = (y + r + 1).min(h - 1);
            let rem_at = (remove_y * w + x) * 4;
            let add_at = (add_y * w + x) * 4;
            for c in 0..4 {
                acc[c] += src[add_at + c] - src[rem_at + c];
            }
        }
    }
}

/// Applies outer stroke or inner watercolor pigment-pooling edge effect.
#[allow(clippy::too_many_arguments)]
fn apply_edge_effect(
    src: &[u8],
    dst: &mut [u8],
    width: u32,
    height: u32,
    mode: EdgeMode,
    edge_width: u32,
    strength: f32,
    hardness: f32,
    color: [u8; 4],
) {
    let r = edge_width.clamp(1, 24) as usize;
    let strength = strength.clamp(0.0, 1.0);
    let hardness = hardness.clamp(0.0, 1.0);
    if strength <= 0.0 || width == 0 || height == 0 {
        dst.copy_from_slice(src);
        return;
    }
    let w = width as usize;
    let h = height as usize;
    let count = w * h;
    let mut alpha = vec![0.0f32; count];
    for i in 0..count {
        alpha[i] = f32::from(src[i * 4 + 3]) / 255.0;
    }

    match mode {
        EdgeMode::Stroke => {
            // Separable max dilation for outer stroke envelope, then soften by (1 - hardness).
            let mut tmp = vec![0.0f32; count];
            let mut dilated = vec![0.0f32; count];
            morph_h(&alpha, &mut tmp, w, h, r, true);
            morph_v(&tmp, &mut dilated, w, h, r, true);
            let soft_rad = ((1.0 - hardness) * (r as f32 * 0.65)).round() as usize;
            if soft_rad > 0 {
                box_blur_h_a(&dilated, &mut tmp, w, h, soft_rad);
                box_blur_v_a(&tmp, &mut dilated, w, h, soft_rad);
            }
            let sr = f32::from(color[0]);
            let sg = f32::from(color[1]);
            let sb = f32::from(color[2]);
            let sc_a = f32::from(color[3]) / 255.0;
            for i in 0..count {
                let at = i * 4;
                let orig_a = alpha[i];
                // Stroke sits beneath the original artwork so original ink stays crisp.
                let stroke_a = (dilated[i] * strength * sc_a).clamp(0.0, 1.0);
                let out_a = orig_a + stroke_a * (1.0 - orig_a);
                if out_a <= 1.0 / 512.0 {
                    dst[at..at + 4].fill(0);
                    continue;
                }
                let s_w = stroke_a * (1.0 - orig_a);
                let r_out = (f32::from(src[at]) * orig_a + sr * s_w) / out_a;
                let g_out = (f32::from(src[at + 1]) * orig_a + sg * s_w) / out_a;
                let b_out = (f32::from(src[at + 2]) * orig_a + sb * s_w) / out_a;
                dst[at] = r_out.round().clamp(0.0, 255.0) as u8;
                dst[at + 1] = g_out.round().clamp(0.0, 255.0) as u8;
                dst[at + 2] = b_out.round().clamp(0.0, 255.0) as u8;
                dst[at + 3] = (out_a * 255.0).round().clamp(0.0, 255.0) as u8;
            }
        }
        EdgeMode::Watercolor => {
            // Eroded interior mask: pixels near the perimeter have high (alpha - interior).
            let mut tmp = vec![0.0f32; count];
            let mut eroded = vec![0.0f32; count];
            morph_h(&alpha, &mut tmp, w, h, r, false);
            morph_v(&tmp, &mut eroded, w, h, r, false);
            let soft_rad = ((1.0 - hardness) * (r as f32 * 0.75)).round().max(1.0) as usize;
            box_blur_h_a(&eroded, &mut tmp, w, h, soft_rad);
            box_blur_v_a(&tmp, &mut eroded, w, h, soft_rad);
            for i in 0..count {
                let at = i * 4;
                let a = alpha[i];
                if a <= 0.0 {
                    dst[at..at + 4].fill(0);
                    continue;
                }
                let rim = ((a - eroded[i]).max(0.0) / a).clamp(0.0, 1.0);
                let curve = rim.powf(0.55 + hardness * 1.15);
                let pool = (curve * strength).clamp(0.0, 1.0);
                // Pigment pooling darkens RGB and subtly deepens alpha at semi-transparent rims.
                let darken = 1.0 - pool * 0.58;
                let (h_v, s_v, l_v) = rgb_to_hsl(
                    f32::from(src[at]) / 255.0,
                    f32::from(src[at + 1]) / 255.0,
                    f32::from(src[at + 2]) / 255.0,
                );
                let (rr, gg, bb) = hsl_to_rgb(
                    h_v,
                    (s_v + (1.0 - s_v) * pool * 0.25).clamp(0.0, 1.0),
                    (l_v * darken).clamp(0.0, 1.0),
                );
                dst[at] = (rr * 255.0).round().clamp(0.0, 255.0) as u8;
                dst[at + 1] = (gg * 255.0).round().clamp(0.0, 255.0) as u8;
                dst[at + 2] = (bb * 255.0).round().clamp(0.0, 255.0) as u8;
                let out_a = (a + (1.0 - a) * pool * 0.35).clamp(0.0, 1.0);
                dst[at + 3] = (out_a * 255.0).round().clamp(0.0, 255.0) as u8;
            }
        }
    }
}

/// Separable horizontal max (dilate) or min (erode) over an A32 plane.
fn morph_h(src: &[f32], dst: &mut [f32], w: usize, h: usize, r: usize, dilate: bool) {
    for y in 0..h {
        let row = y * w;
        for x in 0..w {
            let x0 = x.saturating_sub(r);
            let x1 = (x + r).min(w - 1);
            let mut best = if dilate { 0.0f32 } else { 1.0f32 };
            for sx in x0..=x1 {
                let v = src[row + sx];
                best = if dilate { best.max(v) } else { best.min(v) };
            }
            dst[row + x] = best;
        }
    }
}

/// Separable vertical max (dilate) or min (erode) over an A32 plane.
fn morph_v(src: &[f32], dst: &mut [f32], w: usize, h: usize, r: usize, dilate: bool) {
    for x in 0..w {
        for y in 0..h {
            let y0 = y.saturating_sub(r);
            let y1 = (y + r).min(h - 1);
            let mut best = if dilate { 0.0f32 } else { 1.0f32 };
            for sy in y0..=y1 {
                let v = src[sy * w + x];
                best = if dilate { best.max(v) } else { best.min(v) };
            }
            dst[y * w + x] = best;
        }
    }
}

fn box_blur_h_a(src: &[f32], dst: &mut [f32], w: usize, h: usize, r: usize) {
    let inv = 1.0 / (2 * r + 1) as f32;
    for y in 0..h {
        let row = y * w;
        let mut acc = src[row] * (r as f32 + 1.0);
        for i in 1..=r {
            acc += src[row + i.min(w - 1)];
        }
        for x in 0..w {
            dst[row + x] = acc * inv;
            let rem = x.saturating_sub(r);
            let add = (x + r + 1).min(w - 1);
            acc += src[row + add] - src[row + rem];
        }
    }
}

fn box_blur_v_a(src: &[f32], dst: &mut [f32], w: usize, h: usize, r: usize) {
    let inv = 1.0 / (2 * r + 1) as f32;
    for x in 0..w {
        let mut acc = src[x] * (r as f32 + 1.0);
        for i in 1..=r {
            acc += src[i.min(h - 1) * w + x];
        }
        for y in 0..h {
            dst[y * w + x] = acc * inv;
            let rem = y.saturating_sub(r);
            let add = (y + r + 1).min(h - 1);
            acc += src[add * w + x] - src[rem * w + x];
        }
    }
}

fn rgb_to_hsl(r: f32, g: f32, b: f32) -> (f32, f32, f32) {
    let max = r.max(g).max(b);
    let min = r.min(g).min(b);
    let l = (max + min) * 0.5;
    let d = max - min;
    if d <= 1e-6 {
        return (0.0, 0.0, l);
    }
    let s = if l > 0.5 { d / (2.0 - max - min) } else { d / (max + min) };
    let mut h = if (max - r).abs() <= 1e-6 {
        (g - b) / d + if g < b { 6.0 } else { 0.0 }
    } else if (max - g).abs() <= 1e-6 {
        (b - r) / d + 2.0
    } else {
        (r - g) / d + 4.0
    };
    h /= 6.0;
    (h, s, l)
}

fn hsl_to_rgb(h: f32, s: f32, l: f32) -> (f32, f32, f32) {
    if s <= 1e-6 {
        return (l, l, l);
    }
    let q = if l < 0.5 { l * (1.0 + s) } else { l + s - l * s };
    let p = 2.0 * l - q;
    let hue2rgb = |mut t: f32| -> f32 {
        if t < 0.0 {
            t += 1.0;
        }
        if t > 1.0 {
            t -= 1.0;
        }
        if t < 1.0 / 6.0 {
            return p + (q - p) * 6.0 * t;
        }
        if t < 0.5 {
            return q;
        }
        if t < 2.0 / 3.0 {
            return p + (q - p) * (2.0 / 3.0 - t) * 6.0;
        }
        p
    };
    (hue2rgb(h + 1.0 / 3.0), hue2rgb(h), hue2rgb(h - 1.0 / 3.0))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hsl_rotates_red_toward_green_and_preserves_alpha() {
        let src = [255u8, 0, 0, 180, 0, 0, 0, 0];
        let mut dst = [0u8; 8];
        apply_filter(
            &src,
            &mut dst,
            2,
            1,
            FilterOp::Hsl {
                hue: 120.0,
                saturation: 0.0,
                lightness: 0.0,
                contrast: 0.0,
            },
            None,
            false,
        );
        assert!(dst[1] > 240 && dst[0] < 15 && dst[2] < 15);
        assert_eq!(dst[3], 180);
        assert_eq!(&dst[4..8], &[0, 0, 0, 0]);
    }

    #[test]
    fn blur_spreads_center_dot_without_black_halo() {
        let (w, h) = (9u32, 9u32);
        let mut src = vec![0u8; (w * h * 4) as usize];
        let center = (4 * w + 4) as usize * 4;
        src[center..center + 4].copy_from_slice(&[255, 255, 255, 255]);
        let mut dst = vec![0u8; src.len()];
        apply_filter(&src, &mut dst, w, h, FilterOp::GaussianBlur { radius: 2.0 }, None, false);
        let neighbor = (4 * w + 5) as usize * 4;
        assert!(dst[neighbor + 3] > 0, "blur should spread alpha to neighbor");
        assert_eq!(dst[neighbor], 255, "premultiplied blur must keep white color without black fringe");
    }

    #[test]
    fn edge_stroke_adds_outline_and_watercolor_darkens_rim() {
        let (w, h) = (15u32, 15u32);
        let mut src = vec![0u8; (w * h * 4) as usize];
        for y in 4..=10 {
            for x in 4..=10 {
                let at = ((y * w + x) * 4) as usize;
                src[at..at + 4].copy_from_slice(&[120, 180, 240, 255]);
            }
        }
        let mut stroked = vec![0u8; src.len()];
        apply_filter(
            &src,
            &mut stroked,
            w,
            h,
            FilterOp::EdgeEffect {
                mode: EdgeMode::Stroke,
                width: 2,
                strength: 1.0,
                hardness: 1.0,
                color: [10, 20, 30, 255],
            },
            None,
            false,
        );
        // Pixel 1px outside the square gets the stroke color.
        let outside = ((7 * w + 3) * 4) as usize;
        assert_eq!(&stroked[outside..outside + 4], &[10, 20, 30, 255]);
        // Center stays original color.
        let center = ((7 * w + 7) * 4) as usize;
        assert_eq!(&stroked[center..center + 4], &[120, 180, 240, 255]);

        let mut water = vec![0u8; src.len()];
        apply_filter(
            &src,
            &mut water,
            w,
            h,
            FilterOp::EdgeEffect {
                mode: EdgeMode::Watercolor,
                width: 2,
                strength: 0.8,
                hardness: 0.6,
                color: [0, 0, 0, 255],
            },
            None,
            false,
        );
        let rim_px = ((4 * w + 7) * 4) as usize;
        assert!(water[rim_px + 2] < water[center + 2], "watercolor rim must be darker than interior");
    }

    #[test]
    fn contrast_spreads_gray_away_from_mid() {
        let src = [80u8, 80, 80, 255, 180, 180, 180, 255];
        let mut dst = [0u8; 8];
        apply_filter(
            &src,
            &mut dst,
            2,
            1,
            FilterOp::Hsl {
                hue: 0.0,
                saturation: 0.0,
                lightness: 0.0,
                contrast: 80.0,
            },
            None,
            false,
        );
        assert!(dst[0] < 80, "dark gray should get darker");
        assert!(dst[4] > 180, "light gray should get lighter");
    }

    #[test]
    fn color_balance_shadows_shift_dark_pixels_more_than_highlights() {
        let src = [20u8, 20, 20, 255, 230, 230, 230, 255];
        let mut dst = [0u8; 8];
        apply_filter(
            &src,
            &mut dst,
            2,
            1,
            FilterOp::ColorBalance {
                shadows: ToneShift {
                    red: 80.0,
                    green: 0.0,
                    blue: 0.0,
                },
                midtones: ToneShift {
                    red: 0.0,
                    green: 0.0,
                    blue: 0.0,
                },
                highlights: ToneShift {
                    red: 0.0,
                    green: 0.0,
                    blue: 0.0,
                },
                preserve_luma: false,
            },
            None,
            false,
        );
        let dark_delta = i32::from(dst[0]) - 20;
        let light_delta = i32::from(dst[4]) - 230;
        assert!(dark_delta > light_delta);
        assert!(dark_delta > 0);
    }

    #[test]
    fn invert_flips_rgb_and_keeps_alpha() {
        let src = [10u8, 20, 30, 90];
        let mut dst = [0u8; 4];
        apply_filter(&src, &mut dst, 1, 1, FilterOp::Invert, None, false);
        assert_eq!(dst, [245, 235, 225, 90]);
    }

    #[test]
    fn mosaic_averages_a_two_pixel_block() {
        let src = [0u8, 0, 0, 255, 100, 0, 0, 255];
        let mut dst = [0u8; 8];
        apply_filter(&src, &mut dst, 2, 1, FilterOp::Mosaic { size: 2 }, None, false);
        assert_eq!(dst[0], dst[4]);
        assert!(dst[0] > 0 && dst[0] < 100);
    }

    #[test]
    fn luma_to_alpha_keeps_alpha_when_transparency_is_locked() {
        let src = [0u8, 0, 0, 255];
        let mut dst = [0u8; 4];
        apply_filter(&src, &mut dst, 1, 1, FilterOp::LumaToAlpha, None, true);
        assert_eq!(dst, src);
    }

    #[test]
    fn luma_to_alpha_rewrites_alpha_when_transparency_is_unlocked() {
        let src = [0u8, 0, 0, 255];
        let mut dst = [0u8; 4];
        apply_filter(&src, &mut dst, 1, 1, FilterOp::LumaToAlpha, None, false);
        assert_eq!(dst[3], 0);
    }

    #[test]
    fn glitch_defaults_leave_pixels_unchanged() {
        let src = [12u8, 34, 56, 200, 78, 90, 12, 255];
        let mut dst = [0u8; 8];
        apply_filter(
            &src,
            &mut dst,
            2,
            1,
            FilterOp::Glitch {
                height: 1,
                strength: 0.0,
                color_shift: 0.0,
            },
            None,
            false,
        );
        assert_eq!(dst, src);
    }

    #[test]
    fn noise_and_grain_are_distinct_and_stable() {
        let src = [120u8; 16];
        let mut noise_a = [0u8; 16];
        let mut noise_b = [0u8; 16];
        let mut grain = [0u8; 16];
        apply_filter(
            &src,
            &mut noise_a,
            2,
            2,
            FilterOp::Noise {
                amount: 40.0,
                color: false,
            },
            None,
            false,
        );
        apply_filter(
            &src,
            &mut noise_b,
            2,
            2,
            FilterOp::Noise {
                amount: 40.0,
                color: false,
            },
            None,
            false,
        );
        apply_filter(
            &src,
            &mut grain,
            2,
            2,
            FilterOp::Grain {
                strength: 40.0,
                color: false,
            },
            None,
            false,
        );
        assert_eq!(noise_a, noise_b);
        assert_ne!(noise_a, src);
        assert_ne!(grain, noise_a);
    }
}
