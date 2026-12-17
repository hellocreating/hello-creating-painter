<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

# `@hcp/brush-api`

Web-side replaceable brush contract for Hello Creating! Painter.

- Hosts (`apps/app-web`) import only this package.
- Implementations: `apps/app-web/src/engine/core-engine.ts` (Rust core via wasm) and `@hcp/brush-engine-stub` (test only).
- Rust mirror: `crates/hcp-brush-api` (Wasm bridge later).

## Add a third engine

1. Create `packages/brush-engine-<name>` implementing `BrushEngine`.
2. Register it in `apps/app-web` engine registry (string id → factory).
3. Do not import ink or stub from the new package.
