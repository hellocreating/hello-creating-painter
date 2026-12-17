// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Gzip via flate2's pure-Rust backend. Not the system zlib.

use std::io::{Read, Write};

use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use flate2::Compression;

/// Documents at least this many bytes are stored as `document.json.gz`.
pub const GZIP_THRESHOLD: usize = 256 * 1024;

/// Compresses `bytes` with a gzip header. The payload is not interpreted.
pub fn gzip_bytes(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
    encoder.write_all(bytes).map_err(|err| err.to_string())?;
    encoder.finish().map_err(|err| err.to_string())
}

/// Inflates a gzip payload back to the original bytes.
pub fn gunzip_bytes(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let mut decoder = GzDecoder::new(bytes);
    let mut out = Vec::new();
    decoder.read_to_end(&mut out).map_err(|err| err.to_string())?;
    Ok(out)
}
