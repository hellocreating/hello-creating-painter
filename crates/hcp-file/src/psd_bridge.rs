// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Turns a PSD into an HCPD snapshot and back, so the gallery can store layers.

use hcp_document::{BlendMode, Document, ImportedLayer, LayerKind};

use crate::psd::{decode_psd, encode_psd, PsdDoc, PsdLayer, PsdLayerKind};

/// Decodes a PSD and returns an HCPD blob whose layers stay separate.
pub fn psd_to_hcpd(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let psd = decode_psd(bytes)?;
    let mut doc = Document::new(psd.width, psd.height, psd.paper).map_err(|err| err.to_string())?;
    let expected = (psd.width as usize) * (psd.height as usize) * 4;
    let mut rows = Vec::with_capacity(psd.layers.len());
    for (index, layer) in psd.layers.into_iter().enumerate() {
        let kind = match layer.kind {
            PsdLayerKind::Group => LayerKind::Group,
            PsdLayerKind::Paint => LayerKind::Paint,
        };
        let pixels = if kind == LayerKind::Paint {
            match layer.rgba {
                Some(rgba) if rgba.len() == expected => rgba,
                _ => vec![0u8; expected],
            }
        } else {
            Vec::new()
        };
        rows.push(ImportedLayer {
            id: if layer.id.is_empty() {
                format!("p{index}")
            } else {
                layer.id
            },
            name: layer.name,
            visible: layer.visible,
            opacity: layer.opacity as f32 / 255.0,
            kind,
            parent_id: layer.parent_id,
            blend: BlendMode::parse(&layer.blend).unwrap_or(BlendMode::SourceOver),
            pixels,
            mask: layer.mask,
        });
    }
    if !rows.iter().any(|row| row.kind == LayerKind::Paint) {
        rows.push(ImportedLayer {
            id: "p-base".into(),
            name: "图层 1".into(),
            visible: true,
            opacity: 1.0,
            kind: LayerKind::Paint,
            parent_id: String::new(),
            blend: BlendMode::SourceOver,
            pixels: vec![0u8; expected],
            mask: None,
        });
    }
    let active = psd.active_id;
    doc.load_imported_layers(rows).map_err(|err| err.to_string())?;
    if !active.is_empty() {
        doc.set_active(&active);
    }
    Ok(doc.export_draft())
}

/// Encodes the layers inside an HCPD blob as a PSD Photoshop can open.
pub fn hcpd_to_psd(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let mut doc = Document::new(1, 1, [255, 255, 255, 255]).map_err(|err| err.to_string())?;
    doc.import_state(bytes).map_err(|err| err.to_string())?;
    let width = doc.width();
    let height = doc.height();
    let layers = doc
        .layers()
        .into_iter()
        .map(|view| {
            let kind = if view.kind == LayerKind::Group {
                PsdLayerKind::Group
            } else {
                PsdLayerKind::Paint
            };
            PsdLayer {
                rgba: if kind == PsdLayerKind::Paint {
                    doc.layer_rgba(&view.id)
                } else {
                    None
                },
                mask: if view.mask_enabled {
                    doc.layer_mask(&view.id)
                } else {
                    None
                },
                id: view.id,
                name: view.name,
                visible: view.visible,
                opacity: (view.opacity.clamp(0.0, 1.0) * 255.0).round() as u8,
                blend: view.blend.as_str().to_string(),
                kind,
                parent_id: view.parent_id,
            }
        })
        .collect();
    encode_psd(&PsdDoc {
        width,
        height,
        paper: doc.paper(),
        active_id: doc.active_id().to_string(),
        document_id: String::new(),
        head: 0,
        layers,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn psd_and_hcpd_keep_layers_apart() {
        let hcpd = psd_to_hcpd(&crate::encode_psd(&sample()).unwrap()).unwrap();
        let again = decode_psd(&hcpd_to_psd(&hcpd).unwrap()).unwrap();
        assert_eq!(again.layers.len(), 2);
        let ink = again.layers.iter().find(|layer| layer.name == "墨").unwrap();
        assert_eq!(ink.parent_id.is_empty(), false);
        assert_eq!(&ink.rgba.as_ref().unwrap()[0..4], &[1, 2, 3, 255]);
    }

    fn sample() -> PsdDoc {
        let px = vec![1u8, 2, 3, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
        PsdDoc {
            width: 2,
            height: 2,
            paper: [255, 255, 255, 255],
            active_id: "ink".into(),
            document_id: String::new(),
            head: 0,
            layers: vec![
                PsdLayer {
                    id: "g".into(),
                    name: "组".into(),
                    visible: true,
                    opacity: 255,
                    blend: "source-over".into(),
                    kind: PsdLayerKind::Group,
                    parent_id: String::new(),
                    rgba: None,
                    mask: None,
                },
                PsdLayer {
                    id: "ink".into(),
                    name: "墨".into(),
                    visible: true,
                    opacity: 255,
                    blend: "multiply".into(),
                    kind: PsdLayerKind::Paint,
                    parent_id: "g".into(),
                    rgba: Some(px),
                    mask: None,
                },
            ],
        }
    }
}
