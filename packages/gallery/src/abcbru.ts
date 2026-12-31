// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Web wrappers around the `.abcbru` codec in `hcp-file`.
 * File and Blob stay here; validation falls back to a pure-TS v1 codec on
 * native shells so `HCP_MOBILE_NO_WASM=1` never invokes disabled WASM exports.
 */

import type { BrushPreset, BrushTool } from "@hcp/brush-api";
import {
  decodeAbcbru,
  decodeAbcbruAsync,
  encodeAbcbru,
  encodeAbcbruAsync,
  getGalleryNativeBackend,
  isNativeGalleryShell,
} from "./core";

export type AbcbruPackageV1 = {
  format: "abcbru";
  version: 1;
  /** Optional collection label; the UI shows it when present. */
  name?: string;
  presets: BrushPreset[];
};

const ABCBRU_ALLOWED_TOOLS = new Set<string>([
  "brush",
  "eraser",
  "fill",
  "gradient",
  "line",
  "rect",
  "ellipse",
  "eyedropper",
]);

function sanitizeAbcbruPreset(value: unknown): BrushPreset | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const id = typeof record.id === "string" ? record.id.trim() : "";
  const label = typeof record.label === "string" ? record.label.trim() : "";
  const tool = typeof record.tool === "string" ? record.tool : "";
  if (!id || !label || !ABCBRU_ALLOWED_TOOLS.has(tool)) return null;
  const preset: BrushPreset = { id, label, tool: tool as BrushTool };
  if (typeof record.presetId === "string") {
    const presetId = record.presetId.trim();
    if (presetId && presetId.length <= 64) {
      preset.presetId = presetId;
    }
  }
  if (typeof record.icon === "string" && record.icon.length > 0) {
    preset.icon = record.icon;
  }
  if (typeof record.previewPath === "string") {
    preset.previewPath = record.previewPath;
  }
  return preset;
}

function encodeAbcbruPureTs(presets: unknown[], name?: string): string {
  const sanitized = presets
    .map(sanitizeAbcbruPreset)
    .filter((item): item is BrushPreset => item !== null);
  if (sanitized.length === 0) {
    throw new Error("笔刷包里没有可用的预设");
  }
  const pkg: AbcbruPackageV1 = {
    format: "abcbru",
    version: 1,
    presets: sanitized,
  };
  const trimmedName = typeof name === "string" ? name.trim() : "";
  if (trimmedName) {
    pkg.name = trimmedName;
  }
  return JSON.stringify(pkg, null, 2);
}

function decodeAbcbruPureTs(text: string): string {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error("文件不是有效的 JSON");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("文件内容不是笔刷包");
  }
  const record = value as Record<string, unknown>;
  if (record.format !== "abcbru") {
    throw new Error("不是 .abcbru 笔刷包（format 字段不符）");
  }
  if (record.version !== 1) {
    const version = record.version !== undefined ? JSON.stringify(record.version) : "未知";
    throw new Error(`不支持的笔刷包版本：${version}`);
  }
  if (!Array.isArray(record.presets)) {
    throw new Error("笔刷包缺少 presets 数组");
  }
  const name = typeof record.name === "string" ? record.name : undefined;
  return encodeAbcbruPureTs(record.presets, name);
}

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
  if (isNativeGalleryShell()) {
    return JSON.parse(decodeAbcbruPureTs(text)) as AbcbruPackageV1;
  }
  const parsed = JSON.parse(decodeAbcbru(text)) as { ok: boolean; text?: string; error?: string };
  if (!parsed.ok || !parsed.text) throw new Error(parsed.error || "笔刷包解码失败");
  return JSON.parse(parsed.text) as AbcbruPackageV1;
}

/** Reads a picked file; rejects packages with no usable preset. */
export async function readAbcbruFile(file: File): Promise<AbcbruPackageV1> {
  return parseAbcbruAsync(await file.text());
}

/** Wraps a package as a downloadable blob. */
export function abcbruBlob(pkg: AbcbruPackageV1): Blob {
  return new Blob([serializeAbcbru(pkg)], { type: "application/json" });
}

/** Async version of {@link createAbcbruPackage} routed through `GalleryNativeBackendPort` when present. */
export async function createAbcbruPackageAsync(
  presets: BrushPreset[],
  name?: string,
): Promise<AbcbruPackageV1> {
  return JSON.parse(await encodePackageAsync({ presets, name })) as AbcbruPackageV1;
}

/** Async version of {@link serializeAbcbru} routed through `GalleryNativeBackendPort` when present. */
export async function serializeAbcbruAsync(pkg: AbcbruPackageV1): Promise<string> {
  return encodePackageAsync({ presets: pkg.presets, name: pkg.name });
}

/** Async version of {@link parseAbcbru} routed through `GalleryNativeBackendPort` when present. */
export async function parseAbcbruAsync(text: string): Promise<AbcbruPackageV1> {
  if (typeof getGalleryNativeBackend()?.decodeAbcbru === "function") {
    const parsed = JSON.parse(await decodeAbcbruAsync(text)) as {
      ok: boolean;
      text?: string;
      error?: string;
    };
    if (!parsed.ok || !parsed.text) throw new Error(parsed.error || "笔刷包解码失败");
    return JSON.parse(parsed.text) as AbcbruPackageV1;
  }
  return parseAbcbru(text);
}

/** Async version of {@link readAbcbruFile} routed through `GalleryNativeBackendPort` when present. */
export async function readAbcbruFileAsync(file: File): Promise<AbcbruPackageV1> {
  return parseAbcbruAsync(await file.text());
}

/** Async version of {@link abcbruBlob} routed through `GalleryNativeBackendPort` when present. */
export async function abcbruBlobAsync(pkg: AbcbruPackageV1): Promise<Blob> {
  return new Blob([await serializeAbcbruAsync(pkg)], { type: "application/json" });
}

/** Asks Rust (or pure-TS fallback on native shells) to sanitize presets and return pretty JSON. */
function encodePackage(payload: { presets: BrushPreset[]; name?: string }): string {
  if (isNativeGalleryShell()) {
    return encodeAbcbruPureTs(payload.presets, payload.name);
  }
  const parsed = JSON.parse(encodeAbcbru(JSON.stringify(payload))) as {
    ok: boolean;
    text?: string;
    error?: string;
  };
  if (!parsed.ok || !parsed.text) throw new Error(parsed.error || "笔刷包编码失败");
  return parsed.text;
}

/** Async preset sanitizer routing through `GalleryNativeBackendPort.encodeAbcbru` when available. */
async function encodePackageAsync(payload: { presets: BrushPreset[]; name?: string }): Promise<string> {
  if (typeof getGalleryNativeBackend()?.encodeAbcbru === "function") {
    const parsed = JSON.parse(await encodeAbcbruAsync(JSON.stringify(payload))) as {
      ok: boolean;
      text?: string;
      error?: string;
    };
    if (!parsed.ok || !parsed.text) throw new Error(parsed.error || "笔刷包编码失败");
    return parsed.text;
  }
  return encodePackage(payload);
}
