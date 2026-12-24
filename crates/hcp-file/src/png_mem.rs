// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Minimal pure-Rust in-memory PNG encoder/decoder (8-bit, non-interlaced).
//!
//! Uses `flate2` zlib backend so `.ora` and `.clip` work identically on native and WASM.

use std::io::{Read, Write};

use flate2::read::ZlibDecoder;
use flate2::write::ZlibEncoder;
use flate2::Compression;

use crate::zip_mem::crc32;

const PNG_SIG: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];

/// Decoded RGBA8 image.
pub struct PngImage {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

/// Encodes straight RGBA8 pixels as a PNG byte vector.
pub fn encode_png_rgba(width: u32, height: u32, rgba: &[u8]) -> Result<Vec<u8>, String> {
    let expected = (width as usize)
        .checked_mul(height as usize)
        .and_then(|v| v.checked_mul(4))
        .ok_or_else(|| "png: image size overflow".to_string())?;
    if rgba.len() != expected {
        return Err(format!("png: expected {expected} bytes, got {}", rgba.len()));
    }
    let row_bytes = (width as usize) * 4;
    let mut raw = Vec::with_capacity((row_bytes + 1) * height as usize);
    for y in 0..height as usize {
        raw.push(0); // filter type None
        let start = y * row_bytes;
        raw.extend_from_slice(&rgba[start..start + row_bytes]);
    }
    let mut enc = ZlibEncoder::new(Vec::new(), Compression::fast());
    enc.write_all(&raw).map_err(|err| err.to_string())?;
    let idat = enc.finish().map_err(|err| err.to_string())?;

    let mut out = Vec::with_capacity(idat.len() + 64);
    out.extend_from_slice(&PNG_SIG);
    let mut ihdr = Vec::with_capacity(13);
    ihdr.extend_from_slice(&width.to_be_bytes());
    ihdr.extend_from_slice(&height.to_be_bytes());
    ihdr.extend_from_slice(&[8, 6, 0, 0, 0]); // 8-bit RGBA, non-interlaced
    push_chunk(&mut out, b"IHDR", &ihdr);
    push_chunk(&mut out, b"IDAT", &idat);
    push_chunk(&mut out, b"IEND", &[]);
    Ok(out)
}

/// Decodes a non-interlaced 8-bit PNG (Gray, RGB, Gray+Alpha, or RGBA) into straight RGBA8.
pub fn decode_png_rgba(bytes: &[u8]) -> Result<PngImage, String> {
    if bytes.len() < 8 || bytes[..8] != PNG_SIG {
        return Err("png: invalid signature".into());
    }
    let mut cursor = 8usize;
    let mut width = 0u32;
    let mut height = 0u32;
    let mut color_type = 0u8;
    let mut has_ihdr = false;
    let mut idat = Vec::new();

    while cursor + 12 <= bytes.len() {
        let len = u32::from_be_bytes([
            bytes[cursor],
            bytes[cursor + 1],
            bytes[cursor + 2],
            bytes[cursor + 3],
        ]) as usize;
        let kind = &bytes[cursor + 4..cursor + 8];
        let data_start = cursor + 8;
        let data_end = data_start
            .checked_add(len)
            .filter(|&end| end + 4 <= bytes.len())
            .ok_or_else(|| "png: chunk out of bounds".to_string())?;
        let data = &bytes[data_start..data_end];
        cursor = data_end + 4;

        match kind {
            b"IHDR" => {
                if data.len() < 13 {
                    return Err("png: invalid IHDR".into());
                }
                width = u32::from_be_bytes([data[0], data[1], data[2], data[3]]);
                height = u32::from_be_bytes([data[4], data[5], data[6], data[7]]);
                let bit_depth = data[8];
                color_type = data[9];
                let interlace = data[12];
                if bit_depth != 8 {
                    return Err(format!("png: unsupported bit depth {bit_depth}"));
                }
                if interlace != 0 {
                    return Err("png: interlaced PNG not supported".into());
                }
                has_ihdr = true;
            }
            b"IDAT" => idat.extend_from_slice(data),
            b"IEND" => break,
            _ => {}
        }
    }

    if !has_ihdr || width == 0 || height == 0 {
        return Err("png: missing or empty IHDR".into());
    }
    let bpp: usize = match color_type {
        0 => 1,
        2 => 3,
        4 => 2,
        6 => 4,
        other => return Err(format!("png: unsupported color type {other}")),
    };
    let row_bytes = (width as usize)
        .checked_mul(bpp)
        .ok_or_else(|| "png: row size overflow".to_string())?;
    let expected_raw = (row_bytes + 1)
        .checked_mul(height as usize)
        .ok_or_else(|| "png: raw size overflow".to_string())?;

    let mut dec = ZlibDecoder::new(&idat[..]);
    let mut raw = Vec::with_capacity(expected_raw.min(4 * 1024 * 1024));
    dec.read_to_end(&mut raw).map_err(|err| err.to_string())?;
    if raw.len() < expected_raw {
        return Err("png: truncated scanline data".into());
    }

    let mut prev = vec![0u8; row_bytes];
    let mut curr = vec![0u8; row_bytes];
    let mut rgba = Vec::with_capacity((width as usize) * (height as usize) * 4);

    for y in 0..height as usize {
        let row_start = y * (row_bytes + 1);
        let filter = raw[row_start];
        let src = &raw[row_start + 1..row_start + 1 + row_bytes];
        unfilter_row(filter, src, &prev, &mut curr, bpp)?;
        match color_type {
            6 => rgba.extend_from_slice(&curr),
            2 => {
                for px in curr.chunks_exact(3) {
                    rgba.extend_from_slice(&[px[0], px[1], px[2], 255]);
                }
            }
            0 => {
                for &g in &curr {
                    rgba.extend_from_slice(&[g, g, g, 255]);
                }
            }
            4 => {
                for px in curr.chunks_exact(2) {
                    rgba.extend_from_slice(&[px[0], px[0], px[0], px[1]]);
                }
            }
            _ => unreachable!(),
        }
        std::mem::swap(&mut prev, &mut curr);
    }

    Ok(PngImage { width, height, rgba })
}

fn unfilter_row(
    filter: u8,
    src: &[u8],
    prev: &[u8],
    out: &mut [u8],
    bpp: usize,
) -> Result<(), String> {
    match filter {
        0 => out.copy_from_slice(src),
        1 => {
            for i in 0..src.len() {
                let left = if i >= bpp { out[i - bpp] } else { 0 };
                out[i] = src[i].wrapping_add(left);
            }
        }
        2 => {
            for i in 0..src.len() {
                out[i] = src[i].wrapping_add(prev[i]);
            }
        }
        3 => {
            for i in 0..src.len() {
                let left = if i >= bpp { out[i - bpp] as u16 } else { 0 };
                let up = prev[i] as u16;
                out[i] = src[i].wrapping_add(((left + up) / 2) as u8);
            }
        }
        4 => {
            for i in 0..src.len() {
                let a = if i >= bpp { out[i - bpp] } else { 0 };
                let b = prev[i];
                let c = if i >= bpp { prev[i - bpp] } else { 0 };
                out[i] = src[i].wrapping_add(paeth(a, b, c));
            }
        }
        other => return Err(format!("png: unknown filter {other}")),
    }
    Ok(())
}

fn paeth(a: u8, b: u8, c: u8) -> u8 {
    let a = a as i32;
    let b = b as i32;
    let c = c as i32;
    let p = a + b - c;
    let pa = (p - a).abs();
    let pb = (p - b).abs();
    let pc = (p - c).abs();
    if pa <= pb && pa <= pc {
        a as u8
    } else if pb <= pc {
        b as u8
    } else {
        c as u8
    }
}

fn push_chunk(out: &mut Vec<u8>, kind: &[u8; 4], data: &[u8]) {
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    out.extend_from_slice(kind);
    out.extend_from_slice(data);
    let mut crc_buf = Vec::with_capacity(4 + data.len());
    crc_buf.extend_from_slice(kind);
    crc_buf.extend_from_slice(data);
    out.extend_from_slice(&crc32(&crc_buf).to_be_bytes());
}
