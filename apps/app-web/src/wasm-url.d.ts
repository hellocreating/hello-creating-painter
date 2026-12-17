// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/** Vite asset URL for the gallery wasm binary. */
declare module "*.wasm?url" {
  const url: string;
  export default url;
}
