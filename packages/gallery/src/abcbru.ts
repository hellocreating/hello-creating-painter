// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Web wrappers around the `.abcbru` codec in `hcp-file`.
 * File and Blob stay here; validation does not.
 */

import type { BrushPreset } from "@hcp/brush-api";
import { decodeAbcbru, encodeAbcbru } from "./core";

export type AbcbruPackageV1 = {
  format: "abcbru";
  version: 1;
  /** Optional collection label; the UI shows it when present. */
  name?: string;
  presets: BrushPreset[];
};

/** Builds a sanitized package from the current preset list. */
export function createAbcbruPackage(presets: BrushPreset[], name?: string): AbcbruPackageV1 {
  return JSON.parse(encodePackage({ presets, name })) as AbcbruPackageV1;
}

/** Serializes a package as pretty JSON (`.abcbru` is meant to be readable). */
export function serializeAbcbru(pkg: AbcbruPackageV1): string {
  return encodePackage({ presets: pkg.presets, name: pkg.name });
}

/** Parses and validates a package; throws a user-facing Chinese message. */
export function parseAbcbru(text: string): AbcbruPackageV1 {
  const parsed = JSON.parse(decodeAbcbru(text)) as { ok: boolean; text?: string; error?: string };
  if (!parsed.ok || !parsed.text) throw new Error(parsed.error || "笔刷包解码失败");
  return JSON.parse(parsed.text) as AbcbruPackageV1;
}

/** Reads a picked file; rejects packages with no usable preset. */
export async function readAbcbruFile(file: File): Promise<AbcbruPackageV1> {
  return parseAbcbru(await file.text());
}

/** Wraps a package as a downloadable blob. */
export function abcbruBlob(pkg: AbcbruPackageV1): Blob {
  return new Blob([serializeAbcbru(pkg)], { type: "application/json" });
}

/** Asks Rust to sanitize presets and returns the pretty file text. */
function encodePackage(payload: { presets: BrushPreset[]; name?: string }): string {
  const parsed = JSON.parse(encodeAbcbru(JSON.stringify(payload))) as {
    ok: boolean;
    text?: string;
    error?: string;
  };
  if (!parsed.ok || !parsed.text) throw new Error(parsed.error || "笔刷包编码失败");
  return parsed.text;
}
