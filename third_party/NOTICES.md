# Third-party notices

The default product brush engine is **hokusai** (pure Rust). It loads CC0 `.myb`
presets from mypaint-brushes. C **libmypaint** remains in this tree only for
optional local parity / historical glue and is **not** linked into product
`hcp-wasm` or `hcp-ffi` builds.

| Piece | Version | License file |
|---|---|---|
| [hokusai](https://github.com/reearth/hokusai) (vendored under `third_party/hokusai*`, `2026 Re:Earth and contributors`) | `0.3` | `third_party/hokusai/LICENSE-MIT`, `LICENSE-APACHE` (MIT OR Apache-2.0) |
| Brushes `crates/hcp-brush/brushes/classic/{pen,brush,calligraphy,charcoal,marker_fat}.myb` from [mypaint-brushes](https://github.com/mypaint/mypaint-brushes) | tag `v2.0.2` (tracking & feel calibrated for HCP) | `third_party/mypaint-brushes/COPYING` (CC0-1.0) |
| [libmypaint](https://github.com/mypaint/libmypaint) (optional / not in product WASM) | tag `v1.6.1` (`2768251`) | `third_party/libmypaint/COPYING` (ISC) |
| [json-c](https://github.com/json-c/json-c) (optional C glue only) | tag `json-c-0.17-20230812` | `third_party/json-c/COPYING` (MIT) |

`mypaint/mypaint` (GPL) is not included. GEGL and GLib are not linked into the product path.
