/**
 * `.abcbru` brush preset package: portable JSON for user brushes.
 *
 * One file carries a list of presets, not engine state, so it can be shared
 * between machines and re-imported after clearing site data. Imported presets
 * are also mirrored into local storage by the host (see `tool-set.ts`), which
 * is what makes them survive a reload.
 */

import type { BrushDynamics, BrushPreset, BrushTool } from "@hcp/brush-api";

export type AbcbruPackageV1 = {
  format: "abcbru";
  version: 1;
  /** Optional collection label; the UI shows it when present. */
  name?: string;
  presets: BrushPreset[];
};

const TOOLS: BrushTool[] = [
  "brush",
  "eraser",
  "glow",
  "spray",
  "fill",
  "gradient",
  "line",
  "rect",
  "ellipse",
  "eyedropper",
];

/** Builds a package from the current preset list. */
export function createAbcbruPackage(presets: BrushPreset[], name?: string): AbcbruPackageV1 {
  const pkg: AbcbruPackageV1 = { format: "abcbru", version: 1, presets: presets.map(clonePreset) };
  if (name) pkg.name = name;
  return pkg;
}

/** Serializes a package as pretty JSON (`.abcbru` is meant to be readable). */
export function serializeAbcbru(pkg: AbcbruPackageV1): string {
  return JSON.stringify(pkg, null, 2);
}

/** Parses and validates a package; throws a user-facing Chinese message. */
export function parseAbcbru(text: string): AbcbruPackageV1 {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("文件不是有效的 JSON");
  }
  if (!raw || typeof raw !== "object") throw new Error("文件内容不是笔刷包");
  const record = raw as Record<string, unknown>;
  if (record.format !== "abcbru") throw new Error("不是 .abcbru 笔刷包（format 字段不符）");
  if (record.version !== 1) throw new Error(`不支持的笔刷包版本：${String(record.version)}`);
  if (!Array.isArray(record.presets)) throw new Error("笔刷包缺少 presets 数组");

  const presets: BrushPreset[] = [];
  for (const item of record.presets) {
    const preset = sanitizePreset(item);
    if (preset) presets.push(preset);
  }
  if (!presets.length) throw new Error("笔刷包里没有可用的预设");
  const pkg: AbcbruPackageV1 = { format: "abcbru", version: 1, presets };
  if (typeof record.name === "string" && record.name.trim()) pkg.name = record.name.trim();
  return pkg;
}

/** Reads a picked file; rejects packages with no usable preset. */
export async function readAbcbruFile(file: File): Promise<AbcbruPackageV1> {
  return parseAbcbru(await file.text());
}

/** Wraps a package as a downloadable blob. */
export function abcbruBlob(pkg: AbcbruPackageV1): Blob {
  return new Blob([serializeAbcbru(pkg)], { type: "application/json" });
}

/** Deep-copies a preset so callers cannot mutate the registered entry. */
function clonePreset(preset: BrushPreset): BrushPreset {
  const copy: BrushPreset = {
    id: preset.id,
    label: preset.label,
    tool: preset.tool,
    dynamics: { ...preset.dynamics },
  };
  if (preset.icon) copy.icon = preset.icon;
  if (preset.previewPath) copy.previewPath = preset.previewPath;
  return copy;
}

/**
 * Normalizes one preset from untrusted JSON.
 * Dynamics are numeric-optional, so unknown keys and bad values are dropped
 * instead of being trusted into the ink engine.
 */
function sanitizePreset(value: unknown): BrushPreset | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const id = typeof record.id === "string" ? record.id.trim() : "";
  const label = typeof record.label === "string" ? record.label.trim() : "";
  const tool = record.tool as BrushTool;
  if (!id || !label || !TOOLS.includes(tool)) return null;

  const preset: BrushPreset = { id, label, tool, dynamics: sanitizeDynamics(record.dynamics) };
  if (typeof record.icon === "string" && record.icon) preset.icon = record.icon;
  if (typeof record.previewPath === "string") preset.previewPath = record.previewPath;
  return preset;
}

/** Keeps only known numeric dynamics, clamped to their documented ranges. */
function sanitizeDynamics(value: unknown): BrushDynamics {
  const out: BrushDynamics = {};
  if (!value || typeof value !== "object") return out;
  const record = value as Record<string, unknown>;
  // Numeric keys only: boolean toggles are handled separately below, and a
  // generic `keyof BrushDynamics` would widen to `number | boolean | undefined`.
  const num = (
    key: "thinning" | "smoothing" | "streamline" | "opacity" | "flow" | "spacing" | "randomJitter",
    min: number,
    max: number,
  ) => {
    const n = record[key];
    if (typeof n === "number" && Number.isFinite(n)) out[key] = Math.min(max, Math.max(min, n));
  };
  num("thinning", 0, 1);
  num("smoothing", 0, 1);
  num("streamline", 0, 1);
  num("opacity", 0, 1);
  num("flow", 0, 1);
  num("spacing", 0.01, 4);
  num("randomJitter", 0, 2);
  if (typeof record.taperStart === "boolean") out.taperStart = record.taperStart;
  if (typeof record.taperEnd === "boolean") out.taperEnd = record.taperEnd;
  return out;
}
