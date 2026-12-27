// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! OpenRaster (`.ora`) pure-Rust in-memory codec.
//!
//! Reads and writes `mimetype`, `stack.xml`, and `data/*.png` layer assets
//! using `zip_mem` and `png_mem`. Zero disk I/O, zero unsafe code.

use hcp_document::{BlendMode, Document, ImportedLayer, LayerKind};

use crate::png_mem::{decode_png_rgba, encode_png_rgba};
use crate::zip_mem::{read_zip_entries, write_zip_entries, ZipWriteEntry};

const ORA_MIME: &[u8] = b"image/openraster";

/// Decodes an OpenRaster (`.ora`) archive into an `HCPD` document snapshot.
pub fn ora_to_hcpd(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let entries = read_zip_entries(bytes)?;
    let mime = entries
        .get("mimetype")
        .ok_or_else(|| "ora: missing mimetype".to_string())?;
    if mime.trim_ascii() != ORA_MIME {
        return Err("ora: invalid mimetype".into());
    }
    let stack_bytes = entries
        .get("stack.xml")
        .ok_or_else(|| "ora: missing stack.xml".to_string())?;
    let stack_xml = String::from_utf8(stack_bytes.clone())
        .map_err(|err| format!("ora: invalid UTF-8 stack.xml: {err}"))?;

    let (width, height) = parse_image_size(&stack_xml)?;
    let expected = (width as usize)
        .checked_mul(height as usize)
        .and_then(|v| v.checked_mul(4))
        .ok_or_else(|| "ora: canvas dimensions overflow".to_string())?;

    let mut rows = Vec::new();
    let mut stack_parents: Vec<String> = Vec::new();
    let mut next_id = 0usize;

    // Simple tag scanner over stack.xml (handles <stack>, </stack>, <layer .../>).
    let mut pos = 0usize;
    let bytes_xml = stack_xml.as_bytes();
    while let Some(rel) = bytes_xml[pos..].iter().position(|&b| b == b'<') {
        let start = pos + rel;
        let Some(end_rel) = bytes_xml[start..].iter().position(|&b| b == b'>') else {
            break;
        };
        let end = start + end_rel;
        pos = end + 1;
        let tag = stack_xml[start + 1..end].trim();
        if tag.starts_with('?') || tag.starts_with('!') {
            continue;
        }
        if tag.starts_with("/stack") {
            stack_parents.pop();
            continue;
        }
        if let Some(rest) = tag.strip_prefix("stack") {
            let self_closing = rest.ends_with('/');
            if rest.is_empty() || rest.starts_with(char::is_whitespace) || self_closing {
                let id = format!("ora-g{next_id}");
                next_id += 1;
                let parent_id = stack_parents.last().cloned().unwrap_or_default();
                let name = xml_attr(rest, "name").unwrap_or_else(|| "组".into());
                let visible = xml_attr(rest, "visibility").as_deref() != Some("hidden");
                let opacity = xml_attr(rest, "opacity")
                    .and_then(|v| v.parse::<f32>().ok())
                    .unwrap_or(1.0)
                    .clamp(0.0, 1.0);
                let blend = xml_attr(rest, "composite-op")
                    .map(|op| svg_op_to_blend(&op))
                    .unwrap_or(BlendMode::SourceOver);
                // Skip the root <stack> itself (it is just the document container).
                if !rows.is_empty() || xml_attr(rest, "name").is_some() {
                    rows.push(ImportedLayer {
                        id: id.clone(),
                        name,
                        visible,
                        opacity,
                        kind: LayerKind::Group,
                        parent_id,
                        blend,
                        pixels: Vec::new(),
                        mask: None,
                    });
                    if !self_closing {
                        stack_parents.push(id);
                    }
                }
            }
            continue;
        }
        if let Some(rest) = tag.strip_prefix("layer") {
            let id = format!("ora-l{next_id}");
            next_id += 1;
            let parent_id = stack_parents.last().cloned().unwrap_or_default();
            let name = xml_attr(rest, "name").unwrap_or_else(|| format!("图层 {next_id}"));
            let visible = xml_attr(rest, "visibility").as_deref() != Some("hidden");
            let opacity = xml_attr(rest, "opacity")
                .and_then(|v| v.parse::<f32>().ok())
                .unwrap_or(1.0)
                .clamp(0.0, 1.0);
            let blend = xml_attr(rest, "composite-op")
                .map(|op| svg_op_to_blend(&op))
                .unwrap_or(BlendMode::SourceOver);
            let ox = xml_attr(rest, "x").and_then(|v| v.parse::<i32>().ok()).unwrap_or(0);
            let oy = xml_attr(rest, "y").and_then(|v| v.parse::<i32>().ok()).unwrap_or(0);

            let mut pixels = vec![0u8; expected];
            if let Some(src) = xml_attr(rest, "src") {
                if let Some(png_bytes) = entries.get(&src) {
                    let img = decode_png_rgba(png_bytes)?;
                    blit_offset(&mut pixels, width, height, &img.rgba, img.width, img.height, ox, oy);
                }
            }
            rows.push(ImportedLayer {
                id,
                name,
                visible,
                opacity,
                kind: LayerKind::Paint,
                parent_id,
                blend,
                pixels,
                mask: None,
            });
        }
    }

    if !rows.iter().any(|r| r.kind == LayerKind::Paint) {
        rows.push(ImportedLayer {
            id: "ora-base".into(),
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

    let mut doc = Document::new(width, height, [255, 255, 255, 255]).map_err(|e| e.to_string())?;
    doc.load_imported_layers(rows).map_err(|e| e.to_string())?;
    Ok(doc.export_draft())
}

/// Encodes an `HCPD` document snapshot as an OpenRaster (`.ora`) archive.
pub fn hcpd_to_ora(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let mut doc = Document::new(1, 1, [255, 255, 255, 255]).map_err(|e| e.to_string())?;
    doc.import_state(bytes).map_err(|e| e.to_string())?;
    let width = doc.width();
    let height = doc.height();
    let views = doc.layers();

    let mut xml = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<image w=\"{width}\" h=\"{height}\" version=\"0.0.6\">\n  <stack>\n"
    );
    let mut assets: Vec<(String, Vec<u8>)> = Vec::new();

    for (idx, view) in views.iter().enumerate() {
        if view.kind == LayerKind::Group {
            continue;
        }
        let Some(rgba) = doc.layer_rgba(&view.id) else {
            continue;
        };
        let path = format!("data/layer_{idx}.png");
        let png = encode_png_rgba(width, height, &rgba)?;
        let vis = if view.visible { "visible" } else { "hidden" };
        let op = blend_to_svg_op(view.blend);
        xml.push_str(&format!(
            "    <layer name=\"{}\" src=\"{}\" x=\"0\" y=\"0\" opacity=\"{:.4}\" visibility=\"{}\" composite-op=\"{}\"/>\n",
            xml_escape(&view.name),
            path,
            view.opacity.clamp(0.0, 1.0),
            vis,
            op
        ));
        assets.push((path, png));
    }
    xml.push_str("  </stack>\n</image>\n");

    let mut entries = Vec::with_capacity(assets.len() + 2);
    // OpenRaster requires `mimetype` first and uncompressed.
    entries.push(ZipWriteEntry {
        name: "mimetype",
        bytes: ORA_MIME,
        compress: false,
    });
    entries.push(ZipWriteEntry {
        name: "stack.xml",
        bytes: xml.as_bytes(),
        compress: true,
    });
    for (name, data) in &assets {
        entries.push(ZipWriteEntry {
            name,
            bytes: data,
            compress: false,
        });
    }
    write_zip_entries(&entries)
}

fn parse_image_size(xml: &str) -> Result<(u32, u32), String> {
    let idx = xml.find("<image").ok_or_else(|| "ora: missing <image>".to_string())?;
    let rest = &xml[idx..];
    let end = rest.find('>').ok_or_else(|| "ora: unclosed <image>".to_string())?;
    let tag = &rest[..end];
    let w = xml_attr(tag, "w")
        .and_then(|v| v.parse::<u32>().ok())
        .filter(|&v| v > 0)
        .ok_or_else(|| "ora: invalid image width".to_string())?;
    let h = xml_attr(tag, "h")
        .and_then(|v| v.parse::<u32>().ok())
        .filter(|&v| v > 0)
        .ok_or_else(|| "ora: invalid image height".to_string())?;
    Ok((w, h))
}

fn xml_attr(tag: &str, name: &str) -> Option<String> {
    let pattern = format!("{name}=\"");
    let start = tag.find(&pattern)? + pattern.len();
    let end = tag[start..].find('"')? + start;
    Some(xml_unescape(&tag[start..end]))
}

fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn xml_unescape(s: &str) -> String {
    s.replace("&quot;", "\"")
        .replace("&gt;", ">")
        .replace("&lt;", "<")
        .replace("&amp;", "&")
}

fn svg_op_to_blend(op: &str) -> BlendMode {
    match op {
        "svg:multiply" => BlendMode::Multiply,
        "svg:screen" => BlendMode::Screen,
        "svg:overlay" => BlendMode::Overlay,
        "svg:darken" => BlendMode::Darken,
        "svg:lighten" => BlendMode::Lighten,
        "svg:color-dodge" => BlendMode::ColorDodge,
        "svg:color-burn" => BlendMode::ColorBurn,
        "svg:hard-light" => BlendMode::HardLight,
        "svg:soft-light" => BlendMode::SoftLight,
        "svg:difference" => BlendMode::Difference,
        _ => BlendMode::SourceOver,
    }
}

fn blend_to_svg_op(mode: BlendMode) -> &'static str {
    match mode {
        BlendMode::Multiply => "svg:multiply",
        BlendMode::Screen => "svg:screen",
        BlendMode::Overlay => "svg:overlay",
        BlendMode::Darken => "svg:darken",
        BlendMode::Lighten => "svg:lighten",
        BlendMode::ColorDodge => "svg:color-dodge",
        BlendMode::ColorBurn => "svg:color-burn",
        BlendMode::HardLight => "svg:hard-light",
        BlendMode::SoftLight => "svg:soft-light",
        BlendMode::Difference => "svg:difference",
        _ => "svg:src-over",
    }
}

fn blit_offset(
    dst: &mut [u8],
    dw: u32,
    dh: u32,
    src: &[u8],
    sw: u32,
    sh: u32,
    ox: i32,
    oy: i32,
) {
    for sy in 0..sh as i32 {
        let dy = sy + oy;
        if dy < 0 || dy >= dh as i32 {
            continue;
        }
        for sx in 0..sw as i32 {
            let dx = sx + ox;
            if dx < 0 || dx >= dw as i32 {
                continue;
            }
            let si = ((sy as usize) * (sw as usize) + (sx as usize)) * 4;
            let di = ((dy as usize) * (dw as usize) + (dx as usize)) * 4;
            dst[di..di + 4].copy_from_slice(&src[si..si + 4]);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ora_round_trip_preserves_dimensions_and_pixels() {
        let mut doc = Document::new(2, 2, [255, 255, 255, 255]).unwrap();
        let active = doc.active_id().to_string();
        doc.load_imported_layers(vec![ImportedLayer {
            id: active,
            name: "墨".into(),
            visible: true,
            opacity: 0.5,
            kind: LayerKind::Paint,
            parent_id: String::new(),
            blend: BlendMode::Multiply,
            pixels: vec![10, 20, 30, 255, 0, 0, 0, 0, 0, 0, 0, 0, 255, 0, 0, 128],
            mask: None,
        }])
        .unwrap();
        let hcpd = doc.export_draft();
        let ora = hcpd_to_ora(&hcpd).unwrap();
        let back_hcpd = ora_to_hcpd(&ora).unwrap();
        let mut back = Document::new(1, 1, [255, 255, 255, 255]).unwrap();
        back.import_state(&back_hcpd).unwrap();
        assert_eq!(back.width(), 2);
        assert_eq!(back.height(), 2);
        let layer = back.layers().into_iter().next().unwrap();
        assert_eq!(layer.name, "墨");
        assert_eq!(layer.blend, BlendMode::Multiply);
        let px = back.layer_rgba(&layer.id).unwrap();
        assert_eq!(&px[0..4], &[10, 20, 30, 255]);
    }
}
