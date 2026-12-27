// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Clip Studio Paint (`.clip`) read-only `CSFCHUNK` envelope scanner.
//!
//! Pure-Rust, WASM-safe implementation: validates the `CSFCHUNK` header,
//! locates the embedded PNG preview image inside the file, and imports it
//! as a single-layer `HCPD` document. Full SQLite layer-tree parsing can be
//! layered behind a native feature flag later.

use hcp_document::{BlendMode, Document, ImportedLayer, LayerKind};

use crate::png_mem::decode_png_rgba;

const CSF_MAGIC: &[u8; 8] = b"CSFCHUNK";
const PNG_SIG: &[u8; 8] = b"\x89PNG\r\n\x1a\n";
const PNG_IEND: &[u8; 8] = b"IEND\xaeB`\x82";

/// Imports a `.clip` file into an `HCPD` snapshot using its embedded preview PNG.
pub fn clip_to_hcpd(bytes: &[u8]) -> Result<Vec<u8>, String> {
    if bytes.len() < 24 || &bytes[..8] != CSF_MAGIC {
        return Err("clip: invalid CSFCHUNK signature".into());
    }
    let png = extract_embedded_png(bytes)
        .ok_or_else(|| "clip: no embedded PNG preview found".to_string())?;
    let img = decode_png_rgba(png)?;
    let mut doc = Document::new(img.width, img.height, [255, 255, 255, 255])
        .map_err(|err| err.to_string())?;
    let active = doc.active_id().to_string();
    doc.load_imported_layers(vec![ImportedLayer {
        id: active,
        name: "CLIP 导入".into(),
        visible: true,
        opacity: 1.0,
        kind: LayerKind::Paint,
        parent_id: String::new(),
        blend: BlendMode::SourceOver,
        pixels: img.rgba,
        mask: None,
    }])
    .map_err(|err| err.to_string())?;
    Ok(doc.export_draft())
}

/// Scans for the first complete embedded PNG stream (`\x89PNG...IEND`).
pub fn extract_embedded_png(bytes: &[u8]) -> Option<&[u8]> {
    let start = bytes
        .windows(PNG_SIG.len())
        .position(|w| w == PNG_SIG)?;
    let rest = &bytes[start..];
    let iend_pos = rest
        .windows(PNG_IEND.len())
        .position(|w| w == PNG_IEND)?;
    Some(&rest[..iend_pos + PNG_IEND.len()])
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::png_mem::encode_png_rgba;

    #[test]
    fn clip_extracts_embedded_png_preview() {
        let px = vec![50u8, 120, 220, 255, 0, 0, 0, 0, 0, 0, 0, 0, 255, 255, 0, 255];
        let png = encode_png_rgba(2, 2, &px).unwrap();
        let mut fake_clip = Vec::new();
        fake_clip.extend_from_slice(CSF_MAGIC);
        fake_clip.extend_from_slice(&[0u8; 32]);
        fake_clip.extend_from_slice(&png);
        fake_clip.extend_from_slice(b"TRAILING");

        let hcpd = clip_to_hcpd(&fake_clip).unwrap();
        let mut doc = Document::new(1, 1, [255, 255, 255, 255]).unwrap();
        doc.import_state(&hcpd).unwrap();
        assert_eq!(doc.width(), 2);
        assert_eq!(doc.height(), 2);
        let id = doc.active_id().to_string();
        assert_eq!(&doc.layer_rgba(&id).unwrap()[0..4], &[50, 120, 220, 255]);
    }
}
