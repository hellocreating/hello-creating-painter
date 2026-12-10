//! Native document and brush file I/O for Hello Creating! Painter.
//!
//! Authority formats: `.abccan` (documents), `.abcbru` (brushes).
//!
//! Web transitional snapshot: `.abccan` **v0** in `@hcp/gallery`
//! (`manifest.json` + `composite.png` + `thumb.png`). v0 does **not** restore
//! stroke or layer stacks — it only round-trips a flattened composite.
//! This crate will own the full format once WASM / desktop shells land.

#![forbid(unsafe_code)]

/// Provisional on-disk package format id used by the Web gallery.
pub const ABCCAN_FORMAT_ID: &str = "abccan";

/// Current transitional snapshot version (flattened composite only).
pub const ABCCAN_V0: u32 = 0;
