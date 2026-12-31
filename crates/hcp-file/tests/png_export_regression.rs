// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-License-Identifier: MPL-2.0

use hcp_file::encode_png_rgba;

#[test]
fn encode_png_rgba_produces_valid_png_with_non_white_pixels() {
    let w = 64u32;
    let h = 48u32;
    let mut rgba = vec![255u8; (w * h * 4) as usize];
    for x in 8..56 {
        let idx = ((24 * w + x) * 4) as usize;
        rgba[idx] = 20;
        rgba[idx + 1] = 40;
        rgba[idx + 2] = 200;
        rgba[idx + 3] = 255;
    }

    let png = encode_png_rgba(w, h, &rgba).expect("encode_png_rgba must succeed");
    assert!(png.starts_with(b"\x89PNG\r\n\x1a\n"), "must start with PNG signature");
    assert!(png.windows(4).any(|win| win == b"IHDR"));
    assert!(png.windows(4).any(|win| win == b"IDAT"));
    assert!(png.windows(4).any(|win| win == b"IEND"));
    assert!(png.len() > 64);

    // Ensure mismatched buffer length fails cleanly rather than panicking.
    assert!(encode_png_rgba(w, h, &rgba[..rgba.len() - 4]).is_err());
}
