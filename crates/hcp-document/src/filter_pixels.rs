// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Pixel kernels for the layer-filter list.
//!
//! Each function reads straight RGBA8 from `src` and writes `dst`. Callers
//! already checked that both buffers match `width * height * 4`.

use crate::filters::blur_straight_rgba;

/// One color-balance band: cyan/red, magenta/green, yellow/blue in `-100..=100`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ToneShift {
    pub red: f32,
    pub green: f32,
    pub blue: f32,
}

/// Grid overlay or extracted line art.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GridLineMode {
    Grid,
    Line,
}

/// Halftone composite mode.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum HalftoneEffect {
    Overlay,
    Cover,
    Mono,
}

/// Rec. 601 luma of an 8-bit RGB triple, `0..=255`.
fn luma_u8(r: u8, g: u8, b: u8) -> f32 {
    0.299 * f32::from(r) + 0.587 * f32::from(g) + 0.114 * f32::from(b)
}

/// Clamps a channel back to a byte.
fn byte(v: f32) -> u8 {
    v.round().clamp(0.0, 255.0) as u8
}

/// Builds a 256-entry curve from sorted control points. Fewer than two points is identity.
fn curve_lut(points: &[(u8, u8)]) -> [u8; 256] {
    let mut lut = [0u8; 256];
    for (i, slot) in lut.iter_mut().enumerate() {
        *slot = i as u8;
    }
    if points.len() < 2 {
        return lut;
    }
    let mut pts: Vec<(u8, u8)> = points.iter().copied().take(16).collect();
    pts.sort_by_key(|p| p.0);
    pts.dedup_by_key(|p| p.0);
    if pts.len() < 2 {
        return lut;
    }
    for x in 0..256 {
        let x = x as u8;
        if x <= pts[0].0 {
            lut[x as usize] = pts[0].1;
            continue;
        }
        if x >= pts[pts.len() - 1].0 {
            lut[x as usize] = pts[pts.len() - 1].1;
            continue;
        }
        let mut i = 0;
        while i + 1 < pts.len() && pts[i + 1].0 < x {
            i += 1;
        }
        let (x0, y0) = pts[i];
        let (x1, y1) = pts[i + 1];
        let span = f32::from(x1.saturating_sub(x0)).max(1.0);
        let t = f32::from(x.saturating_sub(x0)) / span;
        lut[x as usize] = byte(f32::from(y0) + (f32::from(y1) - f32::from(y0)) * t);
    }
    lut
}

/// Applies the master RGB curve, then each channel curve.
pub fn apply_curves(
    src: &[u8],
    dst: &mut [u8],
    rgb: &[(u8, u8)],
    red: &[(u8, u8)],
    green: &[(u8, u8)],
    blue: &[(u8, u8)],
) {
    let master = curve_lut(rgb);
    let lr = curve_lut(red);
    let lg = curve_lut(green);
    let lb = curve_lut(blue);
    for (s, d) in src.chunks_exact(4).zip(dst.chunks_exact_mut(4)) {
        d[0] = master[lr[s[0] as usize] as usize];
        d[1] = master[lg[s[1] as usize] as usize];
        d[2] = master[lb[s[2] as usize] as usize];
        d[3] = s[3];
    }
}

/// Maps each pixel's luma onto the start–end gradient, mixed by `strength` `0..=100`.
pub fn apply_gradient_map(src: &[u8], dst: &mut [u8], start: [u8; 3], end: [u8; 3], strength: f32) {
    let t_amt = strength.clamp(0.0, 100.0) / 100.0;
    for (s, d) in src.chunks_exact(4).zip(dst.chunks_exact_mut(4)) {
        let t = luma_u8(s[0], s[1], s[2]) / 255.0;
        for c in 0..3 {
            let mapped = f32::from(start[c]) + (f32::from(end[c]) - f32::from(start[c])) * t;
            d[c] = byte(f32::from(s[c]) + (mapped - f32::from(s[c])) * t_amt);
        }
        d[3] = s[3];
    }
}

/// Bilinear sample of straight RGBA, clamped to the canvas.
fn sample_bilinear(src: &[u8], w: usize, h: usize, x: f32, y: f32) -> [f32; 4] {
    let x = x.clamp(0.0, (w.saturating_sub(1)) as f32);
    let y = y.clamp(0.0, (h.saturating_sub(1)) as f32);
    let x0 = x.floor() as usize;
    let y0 = y.floor() as usize;
    let x1 = (x0 + 1).min(w - 1);
    let y1 = (y0 + 1).min(h - 1);
    let tx = x - x0 as f32;
    let ty = y - y0 as f32;
    let px = |xx: usize, yy: usize| {
        let at = (yy * w + xx) * 4;
        [
            f32::from(src[at]),
            f32::from(src[at + 1]),
            f32::from(src[at + 2]),
            f32::from(src[at + 3]),
        ]
    };
    let a = px(x0, y0);
    let b = px(x1, y0);
    let c = px(x0, y1);
    let d = px(x1, y1);
    let mut out = [0.0f32; 4];
    for i in 0..4 {
        let top = a[i] + (b[i] - a[i]) * tx;
        let bot = c[i] + (d[i] - c[i]) * tx;
        out[i] = top + (bot - top) * ty;
    }
    out
}

/// Directional blur along `angle` degrees for `distance` pixels. Distance 0 copies `src`.
pub fn apply_motion_blur(src: &[u8], dst: &mut [u8], width: u32, height: u32, angle: f32, distance: u32) {
    if distance == 0 || width == 0 || height == 0 {
        dst.copy_from_slice(src);
        return;
    }
    let w = width as usize;
    let h = height as usize;
    let rad = angle.clamp(-180.0, 180.0).to_radians();
    let dx = rad.cos();
    let dy = rad.sin();
    let dist = distance.min(999) as f32;
    let steps = (dist.ceil() as usize).clamp(1, 32);
    for y in 0..h {
        for x in 0..w {
            let mut acc = [0.0f32; 4];
            for s in 0..=steps {
                let t = (s as f32 / steps as f32 - 0.5) * dist;
                let sample = sample_bilinear(src, w, h, x as f32 + dx * t, y as f32 + dy * t);
                for c in 0..4 {
                    acc[c] += sample[c];
                }
            }
            let at = (y * w + x) * 4;
            let inv = 1.0 / (steps as f32 + 1.0);
            for c in 0..4 {
                dst[at + c] = byte(acc[c] * inv);
            }
        }
    }
}

/// Radial zoom blur from a normalized center. Amount 0 copies `src`.
pub fn apply_perspective_blur(
    src: &[u8],
    dst: &mut [u8],
    width: u32,
    height: u32,
    amount: f32,
    center_radius: f32,
    center_x: f32,
    center_y: f32,
) {
    let amount = amount.clamp(0.0, 100.0);
    if amount <= 0.0 || width == 0 || height == 0 {
        dst.copy_from_slice(src);
        return;
    }
    let w = width as usize;
    let h = height as usize;
    let cx = center_x.clamp(0.0, 1.0) * (w.saturating_sub(1)) as f32;
    let cy = center_y.clamp(0.0, 1.0) * (h.saturating_sub(1)) as f32;
    let max_r = ((w as f32).hypot(h as f32) * 0.5).max(1.0);
    let safe = center_radius.clamp(0.0, 100.0) / 100.0 * max_r;
    let steps = 12usize;
    for y in 0..h {
        for x in 0..w {
            let px = x as f32;
            let py = y as f32;
            let vx = px - cx;
            let vy = py - cy;
            let dist = vx.hypot(vy);
            let at = (y * w + x) * 4;
            if dist <= safe {
                dst[at..at + 4].copy_from_slice(&src[at..at + 4]);
                continue;
            }
            let reach = (dist - safe) / max_r * (amount / 100.0);
            let mut acc = [0.0f32; 4];
            for s in 0..=steps {
                let t = s as f32 / steps as f32;
                let sample = sample_bilinear(src, w, h, px - vx * reach * t, py - vy * reach * t);
                for c in 0..4 {
                    acc[c] += sample[c];
                }
            }
            let inv = 1.0 / (steps as f32 + 1.0);
            for c in 0..4 {
                dst[at + c] = byte(acc[c] * inv);
            }
        }
    }
}

/// Sobel magnitude on luma, `0..` roughly `0..=255`.
fn sobel_mag(src: &[u8], w: usize, h: usize, x: usize, y: usize) -> f32 {
    let lum = |xx: isize, yy: isize| {
        let cx = xx.clamp(0, w as isize - 1) as usize;
        let cy = yy.clamp(0, h as isize - 1) as usize;
        let at = (cy * w + cx) * 4;
        luma_u8(src[at], src[at + 1], src[at + 2]) * (f32::from(src[at + 3]) / 255.0)
    };
    let x = x as isize;
    let y = y as isize;
    let gx = -lum(x - 1, y - 1) + lum(x + 1, y - 1) - 2.0 * lum(x - 1, y) + 2.0 * lum(x + 1, y)
        - lum(x - 1, y + 1)
        + lum(x + 1, y + 1);
    let gy = -lum(x - 1, y - 1) - 2.0 * lum(x, y - 1) - lum(x + 1, y - 1)
        + lum(x - 1, y + 1)
        + 2.0 * lum(x, y + 1)
        + lum(x + 1, y + 1);
    gx.hypot(gy)
}

/// Grid overlay and/or extracted line art. Does not reuse the watercolor edge effect.
pub fn apply_grid_line(
    src: &[u8],
    dst: &mut [u8],
    width: u32,
    height: u32,
    mode: GridLineMode,
    stroke: u32,
    spacing: u32,
    hide_grid: bool,
    mono: bool,
) {
    let w = width as usize;
    let h = height as usize;
    let stroke = stroke.clamp(1, 20) as usize;
    let spacing = spacing.clamp(4, 128) as usize;
    dst.copy_from_slice(src);
    if mode == GridLineMode::Line {
        for y in 0..h {
            for x in 0..w {
                let mag = sobel_mag(src, w, h, x, y);
                let edge = (mag / 4.0).clamp(0.0, 255.0);
                let at = (y * w + x) * 4;
                let a = src[at + 3];
                if mono {
                    let v = byte(255.0 - edge);
                    dst[at] = v;
                    dst[at + 1] = v;
                    dst[at + 2] = v;
                    dst[at + 3] = a;
                } else {
                    let keep = 1.0 - (edge / 255.0);
                    dst[at] = byte(f32::from(src[at]) * keep);
                    dst[at + 1] = byte(f32::from(src[at + 1]) * keep);
                    dst[at + 2] = byte(f32::from(src[at + 2]) * keep);
                    dst[at + 3] = a;
                }
            }
        }
        if hide_grid {
            return;
        }
    }
    if mode == GridLineMode::Grid && hide_grid {
        return;
    }
    if mode == GridLineMode::Line {
        return;
    }
    for y in 0..h {
        for x in 0..w {
            let on_v = x % spacing < stroke;
            let on_h = y % spacing < stroke;
            if !on_v && !on_h {
                continue;
            }
            let at = (y * w + x) * 4;
            if mono {
                dst[at] = 0;
                dst[at + 1] = 0;
                dst[at + 2] = 0;
            } else {
                dst[at] = byte(f32::from(dst[at]) * 0.25);
                dst[at + 1] = byte(f32::from(dst[at + 1]) * 0.25);
                dst[at + 2] = byte(f32::from(dst[at + 2]) * 0.25);
            }
            if dst[at + 3] == 0 {
                dst[at + 3] = 255;
            }
        }
    }
}

/// Deterministic `0..1` hash so the same pixel and seed always match.
fn hash01(x: i32, y: i32, seed: u32) -> f32 {
    let mut n = (x as u32)
        .wrapping_mul(374_761_393)
        .wrapping_add((y as u32).wrapping_mul(668_265_263))
        .wrapping_add(seed);
    n = (n ^ (n >> 13)).wrapping_mul(1_274_126_177);
    (n >> 8) as f32 / 16_777_215.0
}

/// Dense per-pixel noise. Amount 0 copies `src`. Color off is monochrome.
pub fn apply_noise(src: &[u8], dst: &mut [u8], width: u32, height: u32, amount: f32, color: bool) {
    let amount = amount.clamp(0.0, 100.0);
    if amount <= 0.0 {
        dst.copy_from_slice(src);
        return;
    }
    let w = width as usize;
    let amp = amount / 100.0 * 96.0;
    for y in 0..height as usize {
        for x in 0..w {
            let at = (y * w + x) * 4;
            dst[at + 3] = src[at + 3];
            if src[at + 3] == 0 {
                dst[at..at + 3].copy_from_slice(&src[at..at + 3]);
                continue;
            }
            if color {
                for c in 0..3 {
                    let n = hash01(x as i32, y as i32, 0xA341_0001 + c as u32) * 2.0 - 1.0;
                    dst[at + c] = byte(f32::from(src[at + c]) + n * amp);
                }
            } else {
                let n = hash01(x as i32, y as i32, 0xA341_0001) * 2.0 - 1.0;
                for c in 0..3 {
                    dst[at + c] = byte(f32::from(src[at + c]) + n * amp);
                }
            }
        }
    }
}

/// Sparse film grain: lower-frequency blotches, separate from per-pixel noise.
pub fn apply_grain(src: &[u8], dst: &mut [u8], width: u32, height: u32, strength: f32, color: bool) {
    let strength = strength.clamp(0.0, 100.0);
    if strength <= 0.0 {
        dst.copy_from_slice(src);
        return;
    }
    let w = width as usize;
    let amp = strength / 100.0 * 72.0;
    for y in 0..height as usize {
        for x in 0..w {
            let at = (y * w + x) * 4;
            dst[at + 3] = src[at + 3];
            if src[at + 3] == 0 {
                dst[at..at + 3].copy_from_slice(&src[at..at + 3]);
                continue;
            }
            let gx = (x / 3) as i32;
            let gy = (y / 3) as i32;
            if color {
                for c in 0..3 {
                    let n = hash01(gx, gy, 0x51ED_0007 + c as u32) * 2.0 - 1.0;
                    dst[at + c] = byte(f32::from(src[at + c]) + n * amp);
                }
            } else {
                let n = hash01(gx, gy, 0x51ED_0007) * 2.0 - 1.0;
                for c in 0..3 {
                    dst[at + c] = byte(f32::from(src[at + c]) + n * amp);
                }
            }
        }
    }
}

/// Unsharp mask with radius 1 px and threshold 0. Amount is `0..=500` percent.
pub fn apply_sharpen(src: &[u8], dst: &mut [u8], width: u32, height: u32, amount: f32) {
    let amount = amount.clamp(0.0, 500.0);
    if amount <= 0.0 {
        dst.copy_from_slice(src);
        return;
    }
    let mut blurred = vec![0u8; src.len()];
    blur_straight_rgba(src, &mut blurred, width, height, 1.0);
    let gain = amount / 100.0;
    for i in 0..(src.len() / 4) {
        let at = i * 4;
        for c in 0..3 {
            let orig = f32::from(src[at + c]);
            let blur = f32::from(blurred[at + c]);
            dst[at + c] = byte(orig + (orig - blur) * gain);
        }
        dst[at + 3] = src[at + 3];
    }
}

/// Inverts RGB and keeps alpha.
pub fn apply_invert(src: &[u8], dst: &mut [u8]) {
    for (s, d) in src.chunks_exact(4).zip(dst.chunks_exact_mut(4)) {
        d[0] = 255 - s[0];
        d[1] = 255 - s[1];
        d[2] = 255 - s[2];
        d[3] = s[3];
    }
}

/// Radial chromatic aberration: red and blue shift in opposite directions from the center.
pub fn apply_chromatic(
    src: &[u8],
    dst: &mut [u8],
    width: u32,
    height: u32,
    strength: f32,
    center_x: f32,
    center_y: f32,
) {
    let strength = strength.clamp(0.0, 100.0);
    if strength <= 0.0 || width == 0 || height == 0 {
        dst.copy_from_slice(src);
        return;
    }
    let w = width as usize;
    let h = height as usize;
    let cx = center_x.clamp(0.0, 1.0) * (w.saturating_sub(1)) as f32;
    let cy = center_y.clamp(0.0, 1.0) * (h.saturating_sub(1)) as f32;
    let scale = strength / 100.0 * 0.08;
    for y in 0..h {
        for x in 0..w {
            let vx = x as f32 - cx;
            let vy = y as f32 - cy;
            let red = sample_bilinear(src, w, h, x as f32 + vx * scale, y as f32 + vy * scale);
            let green = sample_bilinear(src, w, h, x as f32, y as f32);
            let blue = sample_bilinear(src, w, h, x as f32 - vx * scale, y as f32 - vy * scale);
            let at = (y * w + x) * 4;
            dst[at] = byte(red[0]);
            dst[at + 1] = byte(green[1]);
            dst[at + 2] = byte(blue[2]);
            dst[at + 3] = byte(green[3]);
        }
    }
}

/// Edge image mixed by `strength`. 100 is the full edge result; 0 copies `src`.
pub fn apply_find_edges(src: &[u8], dst: &mut [u8], width: u32, height: u32, strength: f32) {
    let strength = strength.clamp(0.0, 100.0) / 100.0;
    let w = width as usize;
    let h = height as usize;
    for y in 0..h {
        for x in 0..w {
            let at = (y * w + x) * 4;
            let mag = (sobel_mag(src, w, h, x, y) / 3.0).clamp(0.0, 255.0);
            let edge = 255.0 - mag;
            for c in 0..3 {
                dst[at + c] = byte(f32::from(src[at + c]) + (edge - f32::from(src[at + c])) * strength);
            }
            dst[at + 3] = src[at + 3];
        }
    }
}

/// Rewrites alpha from luma and keeps RGB.
pub fn apply_luma_to_alpha(src: &[u8], dst: &mut [u8]) {
    for (s, d) in src.chunks_exact(4).zip(dst.chunks_exact_mut(4)) {
        d[0] = s[0];
        d[1] = s[1];
        d[2] = s[2];
        d[3] = byte(luma_u8(s[0], s[1], s[2]) * (f32::from(s[3]) / 255.0));
    }
}

/// Extracts bright pixels, blurs them by `spread`, and adds them back by `amount`.
pub fn apply_glow(src: &[u8], dst: &mut [u8], width: u32, height: u32, amount: f32, spread: u32) {
    let amount = amount.clamp(0.0, 100.0) / 100.0;
    if amount <= 0.0 {
        dst.copy_from_slice(src);
        return;
    }
    let mut bright = vec![0u8; src.len()];
    for (s, d) in src.chunks_exact(4).zip(bright.chunks_exact_mut(4)) {
        let y = luma_u8(s[0], s[1], s[2]) / 255.0;
        let keep = ((y - 0.55) / 0.45).clamp(0.0, 1.0);
        d[0] = byte(f32::from(s[0]) * keep);
        d[1] = byte(f32::from(s[1]) * keep);
        d[2] = byte(f32::from(s[2]) * keep);
        d[3] = byte(f32::from(s[3]) * keep);
    }
    let mut glow = vec![0u8; src.len()];
    if spread == 0 {
        glow.copy_from_slice(&bright);
    } else {
        blur_straight_rgba(&bright, &mut glow, width, height, spread.min(250) as f32);
    }
    for i in 0..(src.len() / 4) {
        let at = i * 4;
        for c in 0..3 {
            dst[at + c] = byte(f32::from(src[at + c]) + f32::from(glow[at + c]) * amount);
        }
        dst[at + 3] = src[at + 3].max(glow[at + 3]);
    }
}

/// Halftone dots. Size is the cell edge in pixels.
pub fn apply_halftone(src: &[u8], dst: &mut [u8], width: u32, height: u32, size: u32, effect: HalftoneEffect) {
    let w = width as usize;
    let h = height as usize;
    let cell = size.clamp(3, 100) as usize;
    dst.copy_from_slice(src);
    let mut y0 = 0;
    while y0 < h {
        let mut x0 = 0;
        while x0 < w {
            let mut sum = 0.0f32;
            let mut count = 0.0f32;
            let mut cr = 0.0f32;
            let mut cg = 0.0f32;
            let mut cb = 0.0f32;
            let mut ca = 0.0f32;
            for y in y0..(y0 + cell).min(h) {
                for x in x0..(x0 + cell).min(w) {
                    let at = (y * w + x) * 4;
                    sum += luma_u8(src[at], src[at + 1], src[at + 2]);
                    cr += f32::from(src[at]);
                    cg += f32::from(src[at + 1]);
                    cb += f32::from(src[at + 2]);
                    ca += f32::from(src[at + 3]);
                    count += 1.0;
                }
            }
            let inv = 1.0 / count.max(1.0);
            let dark = 1.0 - (sum * inv) / 255.0;
            let radius = dark * (cell as f32) * 0.55;
            let cx = x0 as f32 + cell as f32 * 0.5;
            let cy = y0 as f32 + cell as f32 * 0.5;
            let fill = [byte(cr * inv), byte(cg * inv), byte(cb * inv), byte(ca * inv)];
            for y in y0..(y0 + cell).min(h) {
                for x in x0..(x0 + cell).min(w) {
                    let at = (y * w + x) * 4;
                    let inside = (x as f32 + 0.5 - cx).hypot(y as f32 + 0.5 - cy) <= radius;
                    match effect {
                        HalftoneEffect::Mono => {
                            let v = if inside { 0 } else { 255 };
                            dst[at] = v;
                            dst[at + 1] = v;
                            dst[at + 2] = v;
                            dst[at + 3] = src[at + 3].max(if inside { 255 } else { src[at + 3] });
                        }
                        HalftoneEffect::Cover => {
                            if inside {
                                dst[at..at + 4].copy_from_slice(&fill);
                            } else {
                                dst[at..at + 4].fill(0);
                                dst[at + 3] = 0;
                            }
                        }
                        HalftoneEffect::Overlay => {
                            if inside {
                                for c in 0..3 {
                                    dst[at + c] = byte(f32::from(src[at + c]) * 0.35 + f32::from(fill[c]) * 0.15);
                                }
                            }
                        }
                    }
                }
            }
            x0 += cell;
        }
        y0 += cell;
    }
}

/// Averages each `size`×`size` block. Size is clamped to `2..=200`.
pub fn apply_mosaic(src: &[u8], dst: &mut [u8], width: u32, height: u32, size: u32) {
    let w = width as usize;
    let h = height as usize;
    let cell = size.clamp(2, 200) as usize;
    let mut y0 = 0;
    while y0 < h {
        let mut x0 = 0;
        while x0 < w {
            let mut acc = [0.0f32; 4];
            let mut count = 0.0f32;
            for y in y0..(y0 + cell).min(h) {
                for x in x0..(x0 + cell).min(w) {
                    let at = (y * w + x) * 4;
                    let a = f32::from(src[at + 3]) / 255.0;
                    acc[0] += f32::from(src[at]) * a;
                    acc[1] += f32::from(src[at + 1]) * a;
                    acc[2] += f32::from(src[at + 2]) * a;
                    acc[3] += f32::from(src[at + 3]);
                    count += 1.0;
                }
            }
            let inv = 1.0 / count.max(1.0);
            let a = (acc[3] * inv).clamp(0.0, 255.0);
            let straight = if a <= 0.5 {
                [0, 0, 0, 0]
            } else {
                let scale = 255.0 / a;
                [
                    byte(acc[0] * inv * scale),
                    byte(acc[1] * inv * scale),
                    byte(acc[2] * inv * scale),
                    byte(a),
                ]
            };
            for y in y0..(y0 + cell).min(h) {
                for x in x0..(x0 + cell).min(w) {
                    let at = (y * w + x) * 4;
                    dst[at..at + 4].copy_from_slice(&straight);
                }
            }
            x0 += cell;
        }
        y0 += cell;
    }
}

/// Oil-paint stylization. Strength 0 copies `src`; 1..=10 is the Kuwahara radius.
pub fn apply_oil_paint(src: &[u8], dst: &mut [u8], width: u32, height: u32, strength: u32) {
    if strength == 0 || width == 0 || height == 0 {
        dst.copy_from_slice(src);
        return;
    }
    let w = width as usize;
    let h = height as usize;
    let radius = strength.min(10) as isize;
    for y in 0..h {
        for x in 0..w {
            let mut best_var = f32::MAX;
            let mut best = [0.0f32; 3];
            for qy in [-1isize, 0, 1] {
                for qx in [-1isize, 0, 1] {
                    let mut sum = [0.0f32; 3];
                    let mut sum_sq = 0.0f32;
                    let mut count = 0.0f32;
                    for oy in 0..=radius {
                        for ox in 0..=radius {
                            let sx = (x as isize + qx * ox).clamp(0, w as isize - 1) as usize;
                            let sy = (y as isize + qy * oy).clamp(0, h as isize - 1) as usize;
                            let at = (sy * w + sx) * 4;
                            let r = f32::from(src[at]);
                            let g = f32::from(src[at + 1]);
                            let b = f32::from(src[at + 2]);
                            sum[0] += r;
                            sum[1] += g;
                            sum[2] += b;
                            sum_sq += r * r + g * g + b * b;
                            count += 1.0;
                        }
                    }
                    let inv = 1.0 / count.max(1.0);
                    let mean = [sum[0] * inv, sum[1] * inv, sum[2] * inv];
                    let var = sum_sq * inv - (mean[0] * mean[0] + mean[1] * mean[1] + mean[2] * mean[2]);
                    if var < best_var {
                        best_var = var;
                        best = mean;
                    }
                }
            }
            let at = (y * w + x) * 4;
            dst[at] = byte(best[0]);
            dst[at + 1] = byte(best[1]);
            dst[at + 2] = byte(best[2]);
            dst[at + 3] = src[at + 3];
        }
    }
}

/// Emboss with azimuth 135° and elevation 30°. Strength 0 copies `src`.
pub fn apply_emboss(src: &[u8], dst: &mut [u8], width: u32, height: u32, strength: f32) {
    let strength = strength.clamp(0.0, 100.0) / 100.0;
    if strength <= 0.0 {
        dst.copy_from_slice(src);
        return;
    }
    let w = width as usize;
    let h = height as usize;
    let lum = |x: isize, y: isize| {
        let cx = x.clamp(0, w as isize - 1) as usize;
        let cy = y.clamp(0, h as isize - 1) as usize;
        let at = (cy * w + cx) * 4;
        luma_u8(src[at], src[at + 1], src[at + 2])
    };
    for y in 0..h {
        for x in 0..w {
            let x = x as isize;
            let y = y as isize;
            // Light from upper-left: difference toward lower-right.
            let delta = lum(x + 1, y + 1) - lum(x - 1, y - 1);
            let shade = (128.0 + delta * 0.9).clamp(0.0, 255.0);
            let at = (y as usize * w + x as usize) * 4;
            for c in 0..3 {
                dst[at + c] = byte(f32::from(src[at + c]) + (shade - f32::from(src[at + c])) * strength);
            }
            dst[at + 3] = src[at + 3];
        }
    }
}

/// Horizontal band shift plus optional RGB channel offset. Strength 0 and color shift 0 copy `src`.
pub fn apply_glitch(
    src: &[u8],
    dst: &mut [u8],
    width: u32,
    height: u32,
    band_h: u32,
    strength: f32,
    color_shift: f32,
) {
    let strength = strength.clamp(0.0, 100.0);
    let color_shift = color_shift.clamp(0.0, 100.0);
    if (strength <= 0.0 && color_shift <= 0.0) || width == 0 || height == 0 {
        dst.copy_from_slice(src);
        return;
    }
    let w = width as usize;
    let h = height as usize;
    let band = band_h.clamp(1, 64) as usize;
    let shift_max = (strength / 100.0 * w as f32 * 0.25).round() as i32;
    let chroma = (color_shift / 100.0 * w as f32 * 0.08).round() as i32;
    for y in 0..h {
        let band_i = (y / band) as i32;
        let dir = if hash01(band_i, 3, 0x61C3) > 0.5 { 1 } else { -1 };
        let mag = (hash01(band_i, 7, 0x61C3) * shift_max as f32).round() as i32 * dir;
        for x in 0..w {
            let at = (y * w + x) * 4;
            let sx = |offset: i32| (x as i32 + offset).rem_euclid(w as i32) as usize;
            let r_at = (y * w + sx(mag + chroma)) * 4;
            let g_at = (y * w + sx(mag)) * 4;
            let b_at = (y * w + sx(mag - chroma)) * 4;
            dst[at] = src[r_at];
            dst[at + 1] = src[g_at + 1];
            dst[at + 2] = src[b_at + 2];
            dst[at + 3] = src[g_at + 3];
        }
    }
}
