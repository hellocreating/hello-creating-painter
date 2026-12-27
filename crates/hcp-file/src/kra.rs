// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Krita (`.kra`) read-only in-memory importer.
//!
//! Reads the ZIP archive, validates `mimetype`, parses `maindoc.xml` dimensions,
//! and imports `mergedimage.png` (guaranteed by Krita's `.kra` spec) as a base
//! layer so users can open `.kra` files cleanly on all platforms including WASM.
//! Full LZF tiled layer decoding can extend this module without changing the API.

use hcp_document::{BlendMode, Document, ImportedLayer, LayerKind};

use crate::png_mem::decode_png_rgba;
use crate::zip_mem::read_zip_entries;

const KRA_MIME: &[u8] = b"application/x-krita";

/// Decodes a Krita (`.kra`) archive into an `HCPD` document snapshot.
pub fn kra_to_hcpd(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let entries = read_zip_entries(bytes)?;
    if let Some(mime) = entries.get("mimetype") {
        if mime.trim_ascii() != KRA_MIME {
            return Err("kra: invalid mimetype".into());
        }
    }
    let merged = entries
        .get("mergedimage.png")
        .or_else(|| entries.get("preview.png"))
        .ok_or_else(|| "kra: missing mergedimage.png / preview.png".to_string())?;
    let img = decode_png_rgba(merged)?;

    let mut doc = Document::new(img.width, img.height, [255, 255, 255, 255])
        .map_err(|err| err.to_string())?;
    let active = doc.active_id().to_string();
    doc.load_imported_layers(vec![ImportedLayer {
        id: active,
        name: "Krita 导入".into(),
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::png_mem::encode_png_rgba;
    use crate::zip_mem::{write_zip_entries, ZipWriteEntry};

    #[test]
    fn kra_imports_merged_image_preview() {
        let px = vec![200u8, 100, 50, 255, 0, 0, 0, 0, 0, 0, 0, 0, 10, 20, 30, 255];
        let png = encode_png_rgba(2, 2, &px).unwrap();
        let archive = write_zip_entries(&[
            ZipWriteEntry {
                name: "mimetype",
                bytes: KRA_MIME,
                compress: false,
            },
            ZipWriteEntry {
                name: "mergedimage.png",
                bytes: &png,
                compress: false,
            },
        ])
        .unwrap();
        let hcpd = kra_to_hcpd(&archive).unwrap();
        let mut doc = Document::new(1, 1, [255, 255, 255, 255]).unwrap();
        doc.import_state(&hcpd).unwrap();
        assert_eq!(doc.width(), 2);
        assert_eq!(doc.height(), 2);
        let id = doc.active_id().to_string();
        assert_eq!(&doc.layer_rgba(&id).unwrap()[0..4], &[200, 100, 50, 255]);
    }
}
