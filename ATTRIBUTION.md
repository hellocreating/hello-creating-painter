<!--
SPDX-FileCopyrightText: 2026 baitang_bt
SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>

SPDX-License-Identifier: MPL-2.0
-->

# Attribution

## Brush engine

- **[hokusai](https://github.com/reearth/hokusai)** — pure Rust MyPaint-compatible stroke engine (`Copyright (c) 2026 Re:Earth and contributors`, `MIT OR Apache-2.0`), vendored under `third_party/hokusai*` with HCP tap/stroke adjustments in `third_party/hokusai-core/src/stroke.rs`. Used by `crates/hcp-brush` on both `hcp-wasm` and `hcp-ffi`.

## Brush presets

- **[mypaint-brushes](https://github.com/mypaint/mypaint-brushes)** — `classic/pen.myb`, `classic/brush.myb`, `classic/calligraphy.myb`, `classic/charcoal.myb`, and `classic/marker_fat.myb` (`CC0-1.0`, The MyPaint Team), shipped under `crates/hcp-brush/brushes/classic/` with HCP tracking and pressure/feel calibration.

## Plugin runtime

- **[mlua](https://github.com/mlua-rs/mlua)** — Rust bindings to Lua (`MIT`, mlua Contributors), version 0.12.3, linked by `crates/hcp-plugin-host`.
- **[Lua](https://www.lua.org/)** — Lua 5.4 (`MIT`, Lua.org, PUC-Rio), vendored through `mlua`'s `lua-src` dependency and compiled into the plugin host.

## UI icons

- **[Lucide](https://lucide.dev/)** — inline SVG stroke paths embedded in `apps/app-web/src/icons.ts` (`ISC`, Lucide Contributors; portions derived from **[Feather](https://feathericons.com/)**, `MIT`, `Copyright (c) 2013-2023 Cole Bemis`).

## Not in the product path

- **libmypaint** (ISC) and **json-c** (MIT) may remain under `third_party/` for optional local experiments. They are not linked into default `npm run build` / `hcp-wasm` / `hcp-ffi` product builds. See `third_party/NOTICES.md`.

GPL MyPaint / Krita application code is not included.
