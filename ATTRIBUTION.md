<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

# Attribution

## Brush engine

- **[hokusai](https://github.com/reearth/hokusai)** — pure Rust MyPaint-compatible stroke engine, vendored under `third_party/hokusai*` (MIT OR Apache-2.0). Used by `crates/hcp-brush` on both `hcp-wasm` and `hcp-ffi`.

## Brush presets

- **[mypaint-brushes](https://github.com/mypaint/mypaint-brushes)** — `classic/pen.myb` (CC0-1.0), shipped as `crates/hcp-brush/brushes/classic/pen.myb`. HCP sets `slow_tracking` / `slow_tracking_per_dab` to `0` for dense Web sampling.

## Not in the product path

- **libmypaint** (ISC) and **json-c** (MIT) may remain under `third_party/` for optional local experiments. They are not linked into default `npm run build` / `hcp-wasm` / `hcp-ffi` product builds. See `third_party/NOTICES.md`.

GPL MyPaint / Krita application code is not included.
