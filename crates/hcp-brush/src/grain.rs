// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Seamless 8-bit grayscale paper/canvas grain maps, Paper-Tooth height-field
//! dab mask modulation, and a pure-Rust PNG grain decoder.
//!
//! Grain coordinates are anchored to document pixels `(wx, wy)` so repeated
//! passes over the same region catch the same paper peaks (light strokes reveal
//! paper tooth, heavy strokes press ink into the valleys).

use std::io::Read;
use std::sync::{Arc, OnceLock};

use flate2::read::ZlibDecoder;
use hokusai::fix15::FIX15_ONE;

/// Seamless 8-bit grayscale height map (`0` = deep valley, `255` = high fiber peak).
#[derive(Clone, Debug)]
pub struct GrainMap {
    width: u32,
    height: u32,
    pixels: Vec<u8>,
}

/// Active grain parameters bound to a brush preset during a stroke.
#[derive(Clone, Debug)]
pub struct GrainBinding {
    pub map: Arc<GrainMap>,
    /// Texels per document pixel (`1.0` = 1:1, `0.5` = 2× magnified grain).
    pub scale: f32,
    /// Tooth strength in `0.0..=1.0` (`0` = smooth, `1` = deep dry-media tooth).
    pub strength: f32,
    /// Hard dry-ink valley cutoff in `0.0..=0.80` (`0` = off; >0 creates flying-white pores).
    pub dry_cutoff: f32,
}

impl GrainMap {
    /// Builds a validated grayscale grain map.
    pub fn new(width: u32, height: u32, pixels: Vec<u8>) -> Result<Self, String> {
        if width == 0 || height == 0 || width > 4096 || height > 4096 {
            return Err("纹理尺寸无效（需在 1..=4096 之间）".to_string());
        }
        let expected = (width as usize).saturating_mul(height as usize);
        if pixels.len() != expected {
            return Err("纹理像素长度与宽高不匹配".to_string());
        }
        Ok(Self {
            width,
            height,
            pixels,
        })
    }

    pub fn width(&self) -> u32 {
        self.width
    }

    pub fn height(&self) -> u32 {
        self.height
    }

    pub fn pixels(&self) -> &[u8] {
        &self.pixels
    }

    /// Bilinearly samples the normalized `[0.0, 1.0]` height at wrapped coordinates.
    #[inline]
    pub fn sample_wrapped(&self, u_px: f32, v_px: f32) -> f32 {
        let w = self.width as i32;
        let h = self.height as i32;
        let uf = u_px.floor();
        let vf = v_px.floor();
        let fx = u_px - uf;
        let fy = v_px - vf;
        let x0 = (uf as i32).rem_euclid(w) as usize;
        let y0 = (vf as i32).rem_euclid(h) as usize;
        let x1 = if x0 + 1 < self.width as usize { x0 + 1 } else { 0 };
        let y1 = if y0 + 1 < self.height as usize { y0 + 1 } else { 0 };
        let stride = self.width as usize;

        let p00 = self.pixels[y0 * stride + x0] as f32;
        let p10 = self.pixels[y0 * stride + x1] as f32;
        let p01 = self.pixels[y1 * stride + x0] as f32;
        let p11 = self.pixels[y1 * stride + x1] as f32;

        let top = p00 + (p10 - p00) * fx;
        let bot = p01 + (p11 - p01) * fx;
        ((top + (bot - top) * fy) * (1.0 / 255.0)).clamp(0.0, 1.0)
    }

    /// Decodes a standard 8-bit non-interlaced PNG (Grayscale, Gray+Alpha, RGB, or RGBA)
    /// into a grayscale `GrainMap` (white/bright = high peak, transparent fades toward mid-valley).
    pub fn from_png_bytes(bytes: &[u8]) -> Result<Self, String> {
        const SIG: [u8; 8] = [137, 80, 78, 71, 13, 10, 26, 10];
        if bytes.len() < 33 || bytes[..8] != SIG {
            return Err("不是有效的 PNG 文件头".to_string());
        }
        let mut pos = 8usize;
        let mut width = 0u32;
        let mut height = 0u32;
        let mut bit_depth = 0u8;
        let mut color_type = 0u8;
        let mut interlace = 0u8;
        let mut saw_ihdr = false;
        let mut idat = Vec::new();

        while pos + 8 <= bytes.len() {
            let len = u32::from_be_bytes([bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]]) as usize;
            let kind = &bytes[pos + 4..pos + 8];
            pos += 8;
            if pos + len + 4 > bytes.len() {
                return Err("PNG 数据块截断".to_string());
            }
            let data = &bytes[pos..pos + len];
            pos += len + 4; // skip CRC

            match kind {
                b"IHDR" => {
                    if len < 13 {
                        return Err("PNG IHDR 长度不足".to_string());
                    }
                    width = u32::from_be_bytes([data[0], data[1], data[2], data[3]]);
                    height = u32::from_be_bytes([data[4], data[5], data[6], data[7]]);
                    bit_depth = data[8];
                    color_type = data[9];
                    interlace = data[12];
                    saw_ihdr = true;
                }
                b"IDAT" => idat.extend_from_slice(data),
                b"IEND" => break,
                _ => {}
            }
        }

        if !saw_ihdr || width == 0 || height == 0 || width > 4096 || height > 4096 {
            return Err("PNG 缺少有效 IHDR 或尺寸超限".to_string());
        }
        if bit_depth != 8 || interlace != 0 {
            return Err("仅支持 8-bit 非交错 PNG 纹理".to_string());
        }
        let bpp: usize = match color_type {
            0 => 1, // Grayscale
            4 => 2, // Grayscale + Alpha
            2 => 3, // RGB
            6 => 4, // RGBA
            _ => return Err("不支持的 PNG 色彩类型（请使用灰度或 RGB/RGBA）".to_string()),
        };

        let row_bytes = (width as usize) * bpp;
        let raw_expected = (height as usize) * (1 + row_bytes);
        let mut raw = Vec::with_capacity(raw_expected);
        ZlibDecoder::new(idat.as_slice())
            .read_to_end(&mut raw)
            .map_err(|_| "PNG IDAT 解压失败".to_string())?;
        if raw.len() < raw_expected {
            return Err("PNG 解压扫描线长度不足".to_string());
        }

        let mut prev_row = vec![0u8; row_bytes];
        let mut cur_row = vec![0u8; row_bytes];
        let mut out = Vec::with_capacity((width as usize) * (height as usize));

        for y in 0..(height as usize) {
            let src_start = y * (1 + row_bytes);
            let filter = raw[src_start];
            cur_row.copy_from_slice(&raw[src_start + 1..src_start + 1 + row_bytes]);
            for i in 0..row_bytes {
                let left = if i >= bpp { cur_row[i - bpp] } else { 0 };
                let up = prev_row[i];
                let up_left = if i >= bpp { prev_row[i - bpp] } else { 0 };
                cur_row[i] = match filter {
                    0 => cur_row[i],
                    1 => cur_row[i].wrapping_add(left),
                    2 => cur_row[i].wrapping_add(up),
                    3 => cur_row[i].wrapping_add(((left as u16 + up as u16) >> 1) as u8),
                    4 => cur_row[i].wrapping_add(paeth(left, up, up_left)),
                    _ => return Err("未知的 PNG 扫描线滤波器".to_string()),
                };
            }
            for px in cur_row.chunks_exact(bpp) {
                let luma = match color_type {
                    0 => px[0],
                    4 => ((px[0] as u32 * px[1] as u32) / 255) as u8,
                    2 => ((px[0] as u32 * 77 + px[1] as u32 * 150 + px[2] as u32 * 29) >> 8) as u8,
                    6 => {
                        let y8 = (px[0] as u32 * 77 + px[1] as u32 * 150 + px[2] as u32 * 29) >> 8;
                        ((y8 * px[3] as u32) / 255) as u8
                    }
                    _ => 255,
                };
                out.push(luma);
            }
            std::mem::swap(&mut prev_row, &mut cur_row);
        }

        Self::new(width, height, out)
    }
}

impl GrainBinding {
    /// Modulates a fix15 dab mask entry (`0..=32768`) at world pixel `(wx, wy)`
    /// using a height-field paper-tooth curve.
    #[inline]
    pub fn modulate_mask(&self, wx: i32, wy: i32, mask_fix15: u32, dab_opaque: f32) -> u32 {
        let strength = self.strength.clamp(0.0, 1.0);
        if strength <= 1e-4 || mask_fix15 == 0 {
            return mask_fix15;
        }
        let scale = self.scale.clamp(0.05, 8.0);
        let grain = self.map.sample_wrapped(wx as f32 * scale, wy as f32 * scale);
        let geo = (mask_fix15 as f32 / FIX15_ONE as f32).clamp(0.0, 1.0);
        let op = dab_opaque.clamp(0.0, 1.0);

        // Height-field tooth: light strokes & feathered dab edges only catch peaks
        // (`grain` near 1.0); firm heavy strokes push ink into valleys (`valley_fill`).
        let valley_floor = (1.0 - grain) * strength;
        let press_fill = op * op * geo * 0.58;
        let mut effective_tooth = (1.0 - (valley_floor - press_fill).max(0.0) * 1.35).clamp(0.0, 1.0);
        // Dry-ink flying-white cutoff: valleys below `dry_cutoff` drop cleanly to 0,
        // leaving crisp exposed paper pores rather than flat muddy grey.
        let cutoff = self.dry_cutoff.clamp(0.0, 0.82);
        if cutoff > 1e-3 {
            let lifted = (grain - cutoff) / (1.0 - cutoff).max(0.05);
            if lifted <= 0.0 {
                return 0;
            }
            let dry_mask = lifted.clamp(0.0, 1.0);
            effective_tooth *= dry_mask * dry_mask * (3.0 - 2.0 * dry_mask);
        }
        // Contrast shaping so dry media exhibits crisp paper pores instead of flat grey.
        let shaped = effective_tooth * effective_tooth * (3.0 - 2.0 * effective_tooth);
        let out = (geo * shaped * FIX15_ONE as f32) as u32;
        out.min(FIX15_ONE as u32)
    }
}

#[inline]
fn paeth(a: u8, b: u8, c: u8) -> u8 {
    let p = a as i32 + b as i32 - c as i32;
    let pa = (p - a as i32).abs();
    let pb = (p - b as i32).abs();
    let pc = (p - c as i32).abs();
    if pa <= pb && pa <= pc {
        a
    } else if pb <= pc {
        b
    } else {
        c
    }
}

/// Deterministic 2D integer hash on a periodic `(period_x, period_y)` lattice.
#[inline]
fn hash_periodic(ix: i32, iy: i32, px: i32, py: i32, seed: u32) -> f32 {
    let x = ix.rem_euclid(px) as u32;
    let y = iy.rem_euclid(py) as u32;
    let mut h = x
        .wrapping_mul(0x9E37_79B1)
        .wrapping_add(y.wrapping_mul(0x85EB_CA77))
        .wrapping_add(seed.wrapping_mul(0xC2B2_AE3D));
    h ^= h >> 16;
    h = h.wrapping_mul(0x7FEB_352D);
    h ^= h >> 15;
    h = h.wrapping_mul(0x846C_A68B);
    h ^= h >> 16;
    (h & 0x00FF_FFFF) as f32 / 16_777_215.0
}

/// Smooth periodic value noise over a `size × size` tile (`cells` must divide `size`).
fn periodic_value_noise(x: usize, y: usize, size: usize, cells: usize, seed: u32) -> f32 {
    let step = (size / cells).max(1) as f32;
    let gx = x as f32 / step;
    let gy = y as f32 / step;
    let ix = gx.floor() as i32;
    let iy = gy.floor() as i32;
    let fx = gx - ix as f32;
    let fy = gy - iy as f32;
    let ux = fx * fx * (3.0 - 2.0 * fx);
    let uy = fy * fy * (3.0 - 2.0 * fy);
    let p = cells as i32;
    let n00 = hash_periodic(ix, iy, p, p, seed);
    let n10 = hash_periodic(ix + 1, iy, p, p, seed);
    let n01 = hash_periodic(ix, iy + 1, p, p, seed);
    let n11 = hash_periodic(ix + 1, iy + 1, p, p, seed);
    let nx0 = n00 + (n10 - n00) * ux;
    let nx1 = n01 + (n11 - n01) * ux;
    nx0 + (nx1 - nx0) * uy
}

/// Built-in grain texture lookup by canonical id (`fine-paper`, `rough-charcoal`,
/// `canvas-weave`, `fine-noise`).
pub fn builtin_grain(id: &str) -> Option<Arc<GrainMap>> {
    static FINE_PAPER: OnceLock<Arc<GrainMap>> = OnceLock::new();
    static ROUGH_CHARCOAL: OnceLock<Arc<GrainMap>> = OnceLock::new();
    static CANVAS_WEAVE: OnceLock<Arc<GrainMap>> = OnceLock::new();
    static FINE_NOISE: OnceLock<Arc<GrainMap>> = OnceLock::new();

    match id {
        "fine-paper" => Some(
            FINE_PAPER
                .get_or_init(|| Arc::new(build_fine_paper()))
                .clone(),
        ),
        "rough-charcoal" => Some(
            ROUGH_CHARCOAL
                .get_or_init(|| Arc::new(build_rough_charcoal()))
                .clone(),
        ),
        "canvas-weave" => Some(
            CANVAS_WEAVE
                .get_or_init(|| Arc::new(build_canvas_weave()))
                .clone(),
        ),
        "fine-noise" => Some(
            FINE_NOISE
                .get_or_init(|| Arc::new(build_fine_noise()))
                .clone(),
        ),
        _ => None,
    }
}

/// 256×256 fine-tooth sketch paper: multi-octave fiber grain + fine pore stipple.
fn build_fine_paper() -> GrainMap {
    const N: usize = 256;
    let mut px = Vec::with_capacity(N * N);
    for y in 0..N {
        for x in 0..N {
            let low = periodic_value_noise(x, y, N, 32, 11);
            let mid = periodic_value_noise(x, y, N, 64, 29);
            let hi = periodic_value_noise(x, y, N, 128, 71);
            let micro = hash_periodic(x as i32, y as i32, N as i32, N as i32, 103);
            let v = (0.20 * low + 0.35 * mid + 0.30 * hi + 0.15 * micro).clamp(0.0, 1.0);
            px.push((v * 255.0).round() as u8);
        }
    }
    GrainMap::new(N as u32, N as u32, px).expect("fine-paper")
}

/// 256×256 cold-press / charcoal paper: deep dimpled pulp ridges + crisp tooth peaks.
fn build_rough_charcoal() -> GrainMap {
    const N: usize = 256;
    let mut px = Vec::with_capacity(N * N);
    for y in 0..N {
        for x in 0..N {
            let a = periodic_value_noise(x, y, N, 16, 41);
            let b = periodic_value_noise(x, y, N, 32, 83);
            let c = periodic_value_noise(x, y, N, 64, 137);
            // Ridge transform creates realistic cold-press paper valleys and peaks.
            let ridge = 1.0 - (b * 2.0 - 1.0).abs();
            let raw = 0.25 * a + 0.45 * ridge + 0.30 * c;
            let contrasted = ((raw - 0.5) * 1.45 + 0.52).clamp(0.0, 1.0);
            px.push((contrasted * 255.0).round() as u8);
        }
    }
    GrainMap::new(N as u32, N as u32, px).expect("rough-charcoal")
}

/// 128×128 orthogonal linen canvas weave with subtle thread irregularity.
fn build_canvas_weave() -> GrainMap {
    const N: usize = 128;
    let mut px = Vec::with_capacity(N * N);
    let tau = std::f32::consts::TAU;
    // Period of 8 px divides 128 exactly (16 threads per tile) -> 100% seamless.
    for y in 0..N {
        for x in 0..N {
            let jitter = (periodic_value_noise(x, y, N, 32, 59) - 0.5) * 0.18;
            let fx = (x as f32 / 8.0) * tau;
            let fy = (y as f32 / 8.0) * tau;
            // Alternating warp/weft interlock height field.
            let warp = (fx.cos() * 0.5 + 0.5) * (0.72 + 0.28 * fy.sin());
            let weft = (fy.cos() * 0.5 + 0.5) * (0.72 - 0.28 * fx.sin());
            let fiber = periodic_value_noise(x, y, N, 64, 191) * 0.16;
            let v = (warp.max(weft) * 0.84 + fiber + jitter).clamp(0.0, 1.0);
            px.push((v * 255.0).round() as u8);
        }
    }
    GrainMap::new(N as u32, N as u32, px).expect("canvas-weave")
}

/// 128×128 fine stipple grain for textured airbrush shading & rim lighting.
fn build_fine_noise() -> GrainMap {
    const N: usize = 128;
    let mut px = Vec::with_capacity(N * N);
    for y in 0..N {
        for x in 0..N {
            let mid = periodic_value_noise(x, y, N, 64, 211);
            let hi = hash_periodic(x as i32, y as i32, N as i32, N as i32, 307);
            let v = (0.42 * mid + 0.58 * hi).clamp(0.0, 1.0);
            px.push((v * 255.0).round() as u8);
        }
    }
    GrainMap::new(N as u32, N as u32, px).expect("fine-noise")
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::write::ZlibEncoder;
    use flate2::Compression;
    use std::io::Write;

    #[test]
    fn builtin_grains_wrap_seamlessly_and_have_real_contrast() {
        for id in ["fine-paper", "rough-charcoal", "canvas-weave", "fine-noise"] {
            let g = builtin_grain(id).expect(id);
            let min = *g.pixels().iter().min().unwrap();
            let max = *g.pixels().iter().max().unwrap();
            assert!(max - min >= 120, "{id} dynamic range too flat: {min}..{max}");
            // Exact periodic wrap check: sample(0, y) == sample(W, y)
            let a = g.sample_wrapped(0.25, 17.5);
            let b = g.sample_wrapped(g.width() as f32 + 0.25, g.height() as f32 + 17.5);
            assert!((a - b).abs() < 1e-5, "{id} wrap mismatch: {a} vs {b}");
        }
    }

    #[test]
    fn png_grayscale_decoder_roundtrips_scanlines() {
        // Build a minimal valid 4×4 8-bit grayscale PNG using Sub filter (1).
        let expected: [u8; 16] = [
            10, 40, 180, 250,
            30, 90, 200, 220,
            60, 120, 140, 160,
            20, 80, 190, 255,
        ];
        let mut raw = Vec::new();
        for row in expected.chunks_exact(4) {
            raw.push(1); // Sub filter
            raw.push(row[0]);
            raw.push(row[1].wrapping_sub(row[0]));
            raw.push(row[2].wrapping_sub(row[1]));
            raw.push(row[3].wrapping_sub(row[2]));
        }
        let mut enc = ZlibEncoder::new(Vec::new(), Compression::fast());
        enc.write_all(&raw).unwrap();
        let idat = enc.finish().unwrap();

        let mut png = vec![137, 80, 78, 71, 13, 10, 26, 10];
        let push_chunk = |buf: &mut Vec<u8>, kind: &[u8; 4], data: &[u8]| {
            buf.extend_from_slice(&(data.len() as u32).to_be_bytes());
            buf.extend_from_slice(kind);
            buf.extend_from_slice(data);
            buf.extend_from_slice(&0u32.to_be_bytes()); // CRC ignored by reader
        };
        let mut ihdr = Vec::new();
        ihdr.extend_from_slice(&4u32.to_be_bytes());
        ihdr.extend_from_slice(&4u32.to_be_bytes());
        ihdr.extend_from_slice(&[8, 0, 0, 0, 0]); // 8-bit grayscale, non-interlaced
        push_chunk(&mut png, b"IHDR", &ihdr);
        push_chunk(&mut png, b"IDAT", &idat);
        push_chunk(&mut png, b"IEND", &[]);

        let map = GrainMap::from_png_bytes(&png).expect("valid grayscale png");
        assert_eq!(map.width(), 4);
        assert_eq!(map.height(), 4);
        assert_eq!(map.pixels(), &expected);
    }
}
