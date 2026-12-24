// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Bounded in-memory ZIP reader and writer (stored & deflate via `flate2`).
//!
//! Shared by `.ora` and `.kra` codecs without pulling extra ZIP crates or touching disk.

use std::collections::HashMap;
use std::io::{Read, Write};

use flate2::read::DeflateDecoder;
use flate2::write::DeflateEncoder;
use flate2::Compression;

/// Maximum uncompressed bytes allowed for a single ZIP member (256 MiB).
pub const MAX_MEMBER_BYTES: u64 = 256 * 1024 * 1024;
/// Maximum total uncompressed bytes across an archive (512 MiB).
pub const MAX_TOTAL_BYTES: u64 = 512 * 1024 * 1024;

/// A single entry to write into an in-memory ZIP archive.
pub struct ZipWriteEntry<'a> {
    pub name: &'a str,
    pub bytes: &'a [u8],
    pub compress: bool,
}

/// Reads all members from a ZIP archive into a `name -> bytes` map with bounded limits.
pub fn read_zip_entries(bytes: &[u8]) -> Result<HashMap<String, Vec<u8>>, String> {
    let eocd = find_eocd(bytes)?;
    let total_entries = read_u16(bytes, eocd + 10)? as usize;
    let cd_offset = read_u32(bytes, eocd + 16)? as usize;
    let cd_size = read_u32(bytes, eocd + 12)? as usize;
    let cd_end = cd_offset
        .checked_add(cd_size)
        .filter(|&end| end <= bytes.len())
        .ok_or_else(|| "zip: central directory out of bounds".to_string())?;

    let mut cursor = cd_offset;
    let mut total_uncomp: u64 = 0;
    let mut map = HashMap::with_capacity(total_entries);

    for _ in 0..total_entries {
        if cursor + 46 > cd_end {
            return Err("zip: truncated central directory entry".into());
        }
        if read_u32(bytes, cursor)? != 0x0201_4b50 {
            return Err("zip: bad central directory signature".into());
        }
        let method = read_u16(bytes, cursor + 10)?;
        let comp_size = read_u32(bytes, cursor + 20)? as usize;
        let uncomp_size = read_u32(bytes, cursor + 24)? as u64;
        let name_len = read_u16(bytes, cursor + 28)? as usize;
        let extra_len = read_u16(bytes, cursor + 30)? as usize;
        let comment_len = read_u16(bytes, cursor + 32)? as usize;
        let local_offset = read_u32(bytes, cursor + 42)? as usize;

        if uncomp_size > MAX_MEMBER_BYTES {
            return Err("zip: member exceeds maximum allowed size".into());
        }
        total_uncomp = total_uncomp
            .checked_add(uncomp_size)
            .filter(|&v| v <= MAX_TOTAL_BYTES)
            .ok_or_else(|| "zip: archive exceeds maximum uncompressed size".to_string())?;

        let name_end = cursor + 46 + name_len;
        if name_end > cd_end {
            return Err("zip: truncated member name".into());
        }
        let name = String::from_utf8_lossy(&bytes[cursor + 46..name_end]).into_owned();
        cursor = name_end + extra_len + comment_len;

        if name.ends_with('/') {
            continue;
        }
        let data = read_local_data(bytes, local_offset, method, comp_size, uncomp_size)?;
        map.insert(name, data);
    }
    Ok(map)
}

/// Encodes entries into a standard ZIP archive (CRC32 + stored/deflate).
pub fn write_zip_entries(entries: &[ZipWriteEntry<'_>]) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    let mut central = Vec::new();

    for entry in entries {
        let name_bytes = entry.name.as_bytes();
        let crc = crc32(entry.bytes);
        let (method, stored): (u16, Vec<u8>) = if entry.compress {
            let mut enc = DeflateEncoder::new(Vec::new(), Compression::fast());
            enc.write_all(entry.bytes).map_err(|err| err.to_string())?;
            (8, enc.finish().map_err(|err| err.to_string())?)
        } else {
            (0, entry.bytes.to_vec())
        };
        let local_offset = out.len() as u32;

        // Local file header
        push_u32(&mut out, 0x0403_4b50);
        push_u16(&mut out, 20);
        push_u16(&mut out, 0x0800); // UTF-8
        push_u16(&mut out, method);
        push_u16(&mut out, 0);
        push_u16(&mut out, 0);
        push_u32(&mut out, crc);
        push_u32(&mut out, stored.len() as u32);
        push_u32(&mut out, entry.bytes.len() as u32);
        push_u16(&mut out, name_bytes.len() as u16);
        push_u16(&mut out, 0);
        out.extend_from_slice(name_bytes);
        out.extend_from_slice(&stored);

        // Central directory header
        push_u32(&mut central, 0x0201_4b50);
        push_u16(&mut central, 20);
        push_u16(&mut central, 20);
        push_u16(&mut central, 0x0800);
        push_u16(&mut central, method);
        push_u16(&mut central, 0);
        push_u16(&mut central, 0);
        push_u32(&mut central, crc);
        push_u32(&mut central, stored.len() as u32);
        push_u32(&mut central, entry.bytes.len() as u32);
        push_u16(&mut central, name_bytes.len() as u16);
        push_u16(&mut central, 0);
        push_u16(&mut central, 0);
        push_u16(&mut central, 0);
        push_u16(&mut central, 0);
        push_u32(&mut central, 0);
        push_u32(&mut central, local_offset);
        central.extend_from_slice(name_bytes);
    }

    let cd_offset = out.len() as u32;
    let cd_size = central.len() as u32;
    out.extend_from_slice(&central);

    // End of central directory record
    push_u32(&mut out, 0x0605_4b50);
    push_u16(&mut out, 0);
    push_u16(&mut out, 0);
    push_u16(&mut out, entries.len() as u16);
    push_u16(&mut out, entries.len() as u16);
    push_u32(&mut out, cd_size);
    push_u32(&mut out, cd_offset);
    push_u16(&mut out, 0);
    Ok(out)
}

fn find_eocd(bytes: &[u8]) -> Result<usize, String> {
    if bytes.len() < 22 {
        return Err("zip: archive too short".into());
    }
    let min_pos = bytes.len().saturating_sub(65557);
    let mut i = bytes.len() - 22;
    loop {
        if read_u32(bytes, i)? == 0x0605_4b50 {
            return Ok(i);
        }
        if i == min_pos {
            break;
        }
        i -= 1;
    }
    Err("zip: end of central directory not found".into())
}

fn read_local_data(
    bytes: &[u8],
    local_offset: usize,
    method: u16,
    comp_size: usize,
    uncomp_size: u64,
) -> Result<Vec<u8>, String> {
    if local_offset + 30 > bytes.len() {
        return Err("zip: truncated local file header".into());
    }
    if read_u32(bytes, local_offset)? != 0x0403_4b50 {
        return Err("zip: bad local file header signature".into());
    }
    let name_len = read_u16(bytes, local_offset + 26)? as usize;
    let extra_len = read_u16(bytes, local_offset + 28)? as usize;
    let start = local_offset + 30 + name_len + extra_len;
    let end = start
        .checked_add(comp_size)
        .filter(|&e| e <= bytes.len())
        .ok_or_else(|| "zip: compressed data out of bounds".to_string())?;
    let stored = &bytes[start..end];
    match method {
        0 => Ok(stored.to_vec()),
        8 => {
            let mut dec = DeflateDecoder::new(stored).take(MAX_MEMBER_BYTES + 1);
            let mut out = Vec::with_capacity((uncomp_size as usize).min(1024 * 1024));
            dec.read_to_end(&mut out).map_err(|err| err.to_string())?;
            if out.len() as u64 > MAX_MEMBER_BYTES {
                return Err("zip: inflated member exceeds limit".into());
            }
            Ok(out)
        }
        other => Err(format!("zip: unsupported compression method {other}")),
    }
}

fn read_u16(bytes: &[u8], offset: usize) -> Result<u16, String> {
    let slice = bytes
        .get(offset..offset + 2)
        .ok_or_else(|| "zip: unexpected EOF".to_string())?;
    Ok(u16::from_le_bytes([slice[0], slice[1]]))
}

fn read_u32(bytes: &[u8], offset: usize) -> Result<u32, String> {
    let slice = bytes
        .get(offset..offset + 4)
        .ok_or_else(|| "zip: unexpected EOF".to_string())?;
    Ok(u32::from_le_bytes([slice[0], slice[1], slice[2], slice[3]]))
}

fn push_u16(out: &mut Vec<u8>, value: u16) {
    out.extend_from_slice(&value.to_le_bytes());
}

fn push_u32(out: &mut Vec<u8>, value: u32) {
    out.extend_from_slice(&value.to_le_bytes());
}

/// Computes standard IEEE 802.3 CRC-32 checksum.
pub fn crc32(data: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFFu32;
    for &byte in data {
        crc ^= byte as u32;
        for _ in 0..8 {
            if crc & 1 != 0 {
                crc = (crc >> 1) ^ 0xEDB8_8320;
            } else {
                crc >>= 1;
            }
        }
    }
    !crc
}
