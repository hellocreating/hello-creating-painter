// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

//! In-memory `.hcpcan`, `.psd` (import/export), `.abcbru`, and read-only `.abccan` codecs.
//!
//! Default save/export is `.hcpcan`. PSD is interchange only. Nothing here reads
//! the disk or a canvas.

#![forbid(unsafe_code)]

mod abccan;
mod abcbru;
mod clip;
mod envelope;
mod gzip;
mod hcpcan;
mod kra;
mod ora;
mod png_mem;
mod psd;
mod psd_bridge;
mod xdts;
mod zip_mem;

pub use abccan::{
    decode_v0, decode_v1, encode_v0, encode_v1, file_map, DecodedV0, DecodedV1, EncodedPackage,
    LayerPng, MemFile, ABCCAN_FORMAT_ID, ABCCAN_V0, ABCCAN_V1,
};
pub use abcbru::{decode_abcbru, encode_abcbru};
pub use envelope::{
    decode_abcbru_json, decode_v0_json, decode_v1_json, encode_abcbru_json, encode_v0_json,
    encode_v1_json,
};
pub use gzip::GZIP_THRESHOLD;
pub use hcpcan::{
    create_draft_zip_bytes, hcpcan_json, put_audio_asset_bytes, put_document_bytes,
    read_audio_asset_bytes, read_document_bytes, read_manifest_json, read_ops_bytes,
    read_plugin_data_bytes, remove_audio_asset_bytes,
};
pub use clip::{clip_to_hcpd, extract_embedded_png};
pub use kra::kra_to_hcpd;
pub use ora::{hcpd_to_ora, ora_to_hcpd};
pub use png_mem::encode_png_rgba;
pub use psd::{decode_psd, encode_psd, psd_json, PsdDoc, PsdLayer, PsdLayerKind};
pub use psd_bridge::{hcpd_to_psd, psd_to_hcpd};
pub use xdts::{decode_xdts, encode_xdts, XdtsSheet, XdtsTable, NULL_CELL, XDTS_HEADER};

#[cfg(test)]
mod tests {
    use super::*;
    use base64::engine::general_purpose::STANDARD;
    use base64::Engine;
    use serde_json::json;

    fn manifest(version: u32) -> String {
        json!({
            "format": "abccan",
            "version": version,
            "width": 2,
            "height": 2,
            "title": "画",
            "background": "#ffffff",
            "savedAt": "t0"
        })
        .to_string()
    }

    #[test]
    fn v0_png_bytes_round_trip() {
        let composite = [0x89, 0x50, 0x4E, 0x47, 1, 2, 3];
        let thumb = [9, 8, 7];
        let encoded = encode_v0(manifest(0).as_bytes(), &composite, &thumb).unwrap();
        let decoded = decode_v0(&encoded.files).unwrap();
        assert_eq!(decoded.composite, composite);
        assert_eq!(decoded.thumb, thumb);
        assert!(decoded.manifest.windows(4).any(|window| window == b"abcc"));
    }

    #[test]
    fn v1_keeps_stroke_bytes_plain_and_gzipped() {
        let stroke = br#"{"strokes":[{"opaque":"STROKE-BYTES-KEEP"}],"layers":[]}"#;
        let encoded = encode_v1(manifest(1).as_bytes(), stroke, Some(&[1, 2]), None, &[], false).unwrap();
        assert!(encoded.files.iter().any(|file| file.path == "document.json"));
        assert_eq!(encoded.remove.as_deref(), Some("document.json.gz"));
        let decoded = decode_v1(&encoded.files).unwrap();
        assert_eq!(decoded.document, stroke);
        assert_eq!(decoded.composite.as_deref(), Some(&[1, 2][..]));

        let mut large = stroke.to_vec();
        large.extend(std::iter::repeat(b'x').take(GZIP_THRESHOLD));
        let encoded = encode_v1(manifest(1).as_bytes(), &large, None, None, &[], false).unwrap();
        assert!(encoded.files.iter().any(|file| file.path == "document.json.gz"));
        let gzip = encoded.files.iter().find(|file| file.path == "document.json.gz").unwrap();
        assert_eq!(&gzip.bytes[..2], &[0x1f, 0x8b]);
        let decoded = decode_v1(&encoded.files).unwrap();
        assert_eq!(decoded.document, large);
        assert!(decoded.document.windows(stroke.len()).any(|window| window == stroke));
    }

    #[test]
    fn v1_json_envelope_round_trips_document_bytes() {
        let document = br#"{"strokes":[1,2,3],"note":"keep-me"}"#;
        let request = json!({
            "manifest": manifest(1),
            "documentBase64": STANDARD.encode(document),
            "draft": true
        });
        let encoded: serde_json::Value = serde_json::from_str(&encode_v1_json(&request.to_string())).unwrap();
        assert_eq!(encoded["ok"], true);
        assert!(encoded["files"].as_array().unwrap().iter().all(|file| file["path"] != "composite.png"));
        let decoded: serde_json::Value = serde_json::from_str(&decode_v1_json(&encoded.to_string())).unwrap();
        let bytes = STANDARD.decode(decoded["documentBase64"].as_str().unwrap()).unwrap();
        assert_eq!(bytes, document);
    }

    #[test]
    fn abcbru_rejects_a_bad_format_and_keeps_presets() {
        let bad = decode_abcbru(r#"{"format":"nope","version":1,"presets":[]}"#);
        assert!(bad.unwrap_err().contains("format"));
        let text = encode_abcbru(
            &[json!({
                "id": " p1 ",
                "label": " 圆头 ",
                "tool": "brush",
                "presetId": " classic/pen ",
                "dynamics": { "opacity": 2, "unknown": 1 },
                "icon": "brush"
            })],
            Some("  收藏  "),
        )
        .unwrap();
        let parsed: serde_json::Value = serde_json::from_str(&decode_abcbru(&text).unwrap()).unwrap();
        assert_eq!(parsed["name"], "收藏");
        assert_eq!(parsed["presets"][0]["id"], "p1");
        assert_eq!(parsed["presets"][0]["presetId"], "classic/pen");
        // Legacy shaping knobs are not part of the format any more.
        assert!(parsed["presets"][0].get("dynamics").is_none());
    }

    #[test]
    fn encode_png_rgba_produces_valid_png_bytes() {
        let rgba = vec![
            255, 0, 0, 255, // red
            0, 255, 0, 255, // green
            0, 0, 255, 255, // blue
            255, 255, 255, 255, // white
        ];
        let png = encode_png_rgba(2, 2, &rgba).unwrap();
        assert_eq!(&png[..8], &[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]);
        let decoded = png_mem::decode_png_rgba(&png).unwrap();
        assert_eq!(decoded.width, 2);
        assert_eq!(decoded.height, 2);
        assert_eq!(decoded.rgba, rgba);
    }
}
