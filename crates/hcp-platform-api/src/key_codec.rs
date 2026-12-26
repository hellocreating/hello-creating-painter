// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Canonical collision-free mapping from logical gallery keys to relative filesystem paths.
//!
//! Appending a fixed `.blob` leaf suffix prevents prefix-sharing keys such as
//! `draft/<id>` and `draft/<id>/view` from colliding as file-vs-directory (`EEXIST / os error 17`)
//! on POSIX and Windows filesystems.

use std::path::{Component, Path, PathBuf};

use crate::PlatformError;

/// Validates a logical gallery key (e.g. `doc/abc/hcpcan` or `draft/d1`) and maps
/// it to `<blobs_dir>/<key>.blob`, rejecting empty keys, slashes at root, backslashes, and `..`.
pub fn encode_key_to_rel_blob_path(key: &str) -> Result<PathBuf, PlatformError> {
    if key.is_empty() || key.contains('\\') || key.starts_with('/') || key.ends_with('/') {
        return Err(PlatformError::InvalidKey(key.to_string()));
    }
    let rel = Path::new(key);
    let mut out = PathBuf::from("blobs");
    for comp in rel.components() {
        match comp {
            Component::Normal(seg) if !seg.is_empty() => out.push(seg),
            _ => return Err(PlatformError::InvalidKey(key.to_string())),
        }
    }
    let mut leaf = out
        .file_name()
        .map(|s| s.to_os_string())
        .ok_or_else(|| PlatformError::InvalidKey(key.to_string()))?;
    leaf.push(".blob");
    out.set_file_name(leaf);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_hierarchical_and_prefix_sharing_keys_without_collision() {
        let p1 = encode_key_to_rel_blob_path("draft/doc1").unwrap();
        let p2 = encode_key_to_rel_blob_path("draft/doc1/view").unwrap();
        assert_eq!(p1, PathBuf::from("blobs/draft/doc1.blob"));
        assert_eq!(p2, PathBuf::from("blobs/draft/doc1/view.blob"));
        assert_ne!(p1, p2.parent().unwrap());
    }

    #[test]
    fn rejects_unsafe_or_malformed_keys() {
        for bad in ["", "/", "/etc/passwd", "../secret", "doc/../x", "doc\\x", "doc/a/"] {
            assert!(encode_key_to_rel_blob_path(bad).is_err(), "expected error for {bad:?}");
        }
    }
}
