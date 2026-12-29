// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Tool rail model: groups (rail cells) own one or more entries (flyout items).
 * An entry is either a distinct engine tool or an engine preset of one tool,
 * so adding a brush means appending one entry - no UI code changes.
 */

import type { BrushPreset, BrushTool } from "@hcp/brush-api";
import {
  createAbcbruPackage,
  parseAbcbru,
  serializeAbcbru,
} from "@hcp/gallery";
import {
  SVG_DROPLET,
  SVG_ERASER,
  SVG_ERASER_SOFT,
  SVG_HAND,
  SVG_HIGHLIGHTER,
  SVG_LASSO,
  SVG_LINE,
  SVG_PAINT_BUCKET,
  SVG_PAINTBRUSH,
  SVG_PEN,
  SVG_PENCIL,
  SVG_PIPETTE,
  SVG_SELECT_RECT,
  SVG_SPRAY_CAN,
  SVG_WAND,
  SVG_ZOOM,
  type ToolIconMeta,
} from "../icons";
import { getActiveEntryId, getGroupEntryId, setActiveEntryId, setGroupEntryId } from "./tool-store";

/** Viewport tools live in the rail but drive the canvas view, not the engine. */
export type ViewportTool = "hand" | "zoom";

/** Selectable item inside a rail group (a tool variant or a brush preset). */
export type ToolEntry = ToolIconMeta & {
  id: string;
  label: string;
  /** Painting tool forwarded to the engine; absent on viewport entries. */
  tool?: BrushTool;
  /** When set, selecting the entry switches the canvas view tool instead. */
  viewportTool?: ViewportTool;
  /** Engine preset key (`.myb` name) forwarded to the core; undefined = default. */
  presetId?: string;
  /** Shape fill override; rect/ellipse leave this unset so the dock checkbox rules. */
  filled?: boolean;
};

/** One rail cell; `entries.length === 1` renders as a plain button. */
export type ToolGroup = {
  id: string;
  label: string;
  defaultEntryId: string;
  entries: ToolEntry[];
  /**
   * When set, the group's main rail button always shows this entry's glyph
   * (flyout items keep their own icons). Use when variants share one chrome look.
   */
  railIconEntryId?: string;
};

/** Extra glyphs for presets whose Material ligature alone reads poorly. */
const PRESET_ICONS: Record<string, ToolIconMeta> = {
  "core.brush.round": { icon: "edit", svgHtml: SVG_PEN },
  "core.brush.gpen": { icon: "edit", svgHtml: SVG_PEN },
  "core.brush.fineliner": { icon: "edit", svgHtml: SVG_PEN },
  "core.brush.speed": { icon: "brush", svgHtml: SVG_PAINTBRUSH },
  "core.brush.dry_ink": { icon: "brush", svgHtml: SVG_PAINTBRUSH },
  "core.brush.wet_ink": { icon: "droplet", svgHtml: SVG_DROPLET },
  "core.brush.airbrush_soft": { icon: "spray_can", svgHtml: SVG_SPRAY_CAN },
  "core.brush.airbrush_flow": { icon: "spray_can", svgHtml: SVG_SPRAY_CAN },
  "core.brush.airbrush_hard": { icon: "spray_can", svgHtml: SVG_SPRAY_CAN },
  "core.brush.airbrush_grain": { icon: "spray_can", svgHtml: SVG_SPRAY_CAN },
  "core.brush.pencil": { icon: "edit", svgHtml: SVG_PENCIL },
  "core.brush.tilt": { icon: "edit", svgHtml: SVG_PENCIL },
  "core.brush.chalk": { icon: "edit", svgHtml: SVG_PENCIL },
  "core.brush.grain_spray": { icon: "spray_can", svgHtml: SVG_SPRAY_CAN },
  "core.brush.soft_round": { icon: "brush", svgHtml: SVG_PAINTBRUSH },
  "core.brush.oil_round": { icon: "brush", svgHtml: SVG_PAINTBRUSH },
  "core.brush.impasto_flat": { icon: "brush", svgHtml: SVG_PAINTBRUSH },
  "core.brush.canvas_dry": { icon: "brush", svgHtml: SVG_PAINTBRUSH },
  "core.brush.watercolor": { icon: "droplet", svgHtml: SVG_DROPLET },
  "core.brush.blender_soft": { icon: "droplet", svgHtml: SVG_DROPLET },
  "core.brush.marker": { icon: "border_color", svgHtml: SVG_HIGHLIGHTER },
  "core.brush.calligraphy": { icon: "brush", svgHtml: SVG_PAINTBRUSH },
  "core.brush.willow": { icon: "edit", svgHtml: SVG_PEN },
  "core.brush.willow_edge": { icon: "edit", svgHtml: SVG_PEN },
  "core.brush.willow_fine": { icon: "edit", svgHtml: SVG_PEN },
  "core.brush.willow_dual": { icon: "brush", svgHtml: SVG_PAINTBRUSH },
  "core.brush.willow_blur": { icon: "brush", svgHtml: SVG_PAINTBRUSH },
};

/**
 * Built-in presets. `presetId` is the engine-side `.myb` / `hokusai` preset key
 * shared across all seven platforms (`hcp-wasm` and `hcp-ffi`).
 */
export const BRUSH_PRESETS: BrushPreset[] = [
  // 勾线 (Inking)
  { id: "core.brush.round", label: "圆头笔 · 吃压力", tool: "brush", presetId: "classic/pen", icon: "edit" },
  { id: "core.brush.gpen", label: "G笔 · 强压感", tool: "brush", presetId: "classic/gpen", icon: "edit" },
  { id: "core.brush.fineliner", label: "针管笔 · 定宽", tool: "brush", presetId: "classic/fineliner", icon: "edit" },
  { id: "core.brush.speed", label: "速度笔 · 吃速度", tool: "brush", presetId: "classic/speed", icon: "brush" },
  { id: "core.brush.dry_ink", label: "干墨 · 枯笔飞白", tool: "brush", presetId: "classic/dry-ink", icon: "brush" },
  { id: "core.brush.wet_ink", label: "湿墨 · 晕染水痕", tool: "brush", presetId: "classic/wet-ink", icon: "droplet" },
  // 喷枪 (Airbrushing — lighting & shading)
  { id: "core.brush.airbrush_soft", label: "软喷笔", tool: "brush", presetId: "classic/airbrush-soft", icon: "spray_can" },
  { id: "core.brush.airbrush_flow", label: "流量喷笔", tool: "brush", presetId: "classic/airbrush-flow", icon: "spray_can" },
  { id: "core.brush.airbrush_hard", label: "硬边喷笔", tool: "brush", presetId: "classic/airbrush-hard", icon: "spray_can" },
  { id: "core.brush.airbrush_grain", label: "肌理喷笔", tool: "brush", presetId: "classic/airbrush-grain", icon: "spray_can" },
  // 素描 (Sketching & Grain)
  { id: "core.brush.pencil", label: "铅笔 · 素描纸纹", tool: "brush", presetId: "classic/pencil", icon: "edit" },
  { id: "core.brush.tilt", label: "倾斜笔 · 吃倾斜", tool: "brush", presetId: "classic/tilt", icon: "edit" },
  { id: "core.brush.chalk", label: "炭笔颗粒", tool: "brush", presetId: "classic/chalk", icon: "edit" },
  { id: "core.brush.grain_spray", label: "噪点喷溅", tool: "brush", presetId: "classic/grain-spray", icon: "spray_can" },
  // 厚涂 (Painting & Impasto)
  { id: "core.brush.soft_round", label: "软边圆笔", tool: "brush", presetId: "classic/soft-round", icon: "brush" },
  { id: "core.brush.oil_round", label: "油画圆笔", tool: "brush", presetId: "classic/brush", icon: "brush" },
  { id: "core.brush.impasto_flat", label: "平头厚涂笔", tool: "brush", presetId: "classic/impasto-flat", icon: "brush" },
  { id: "core.brush.canvas_dry", label: "亚麻干刷", tool: "brush", presetId: "classic/canvas-dry", icon: "brush" },
  // 水彩与混色 (Watercolor & Blending)
  { id: "core.brush.watercolor", label: "水彩晕染", tool: "brush", presetId: "classic/watercolor", icon: "droplet" },
  { id: "core.brush.blender_soft", label: "柔和混色笔", tool: "brush", presetId: "classic/blender-soft", icon: "droplet" },
  // 马克与书法 (Marker & Calligraphy)
  { id: "core.brush.marker", label: "马克笔 · 吃压力", tool: "brush", presetId: "classic/marker", icon: "border_color" },
  { id: "core.brush.calligraphy", label: "毛笔", tool: "brush", presetId: "classic/calligraphy", icon: "brush" },
  // 柳叶笔：起点到终点的区域填充，只出现在笔刷库分类里，不另占工具轨按钮。
  { id: "core.brush.willow", label: "经典柳叶笔", tool: "brush", presetId: "classic/willow", icon: "edit" },
  { id: "core.brush.willow_edge", label: "排边柳叶", tool: "brush", presetId: "classic/willow-edge", icon: "edit" },
  { id: "core.brush.willow_fine", label: "细形叶", tool: "brush", presetId: "classic/willow-fine", icon: "edit" },
  { id: "core.brush.willow_dual", label: "双色横版", tool: "brush", presetId: "classic/willow-dual", icon: "brush" },
  { id: "core.brush.willow_blur", label: "模糊柳叶", tool: "brush", presetId: "classic/willow-blur", icon: "brush" },
];

/** Built-in brush library categories (cannot be deleted, only hidden or reordered). */
export type BuiltinBrushCategoryDef = {
  id: string;
  label: string;
  /** Default member brush IDs; `null` means special dynamic membership (`favorites` or `all`). */
  defaultBrushIds: string[] | null;
};

export const BUILTIN_BRUSH_CATEGORIES: ReadonlyArray<BuiltinBrushCategoryDef> = [
  { id: "favorites", label: "收藏", defaultBrushIds: null },
  { id: "all", label: "全部", defaultBrushIds: null },
  {
    id: "airbrush",
    label: "喷枪",
    defaultBrushIds: [
      "core.brush.airbrush_soft",
      "core.brush.airbrush_flow",
      "core.brush.airbrush_hard",
      "core.brush.airbrush_grain",
    ],
  },
  {
    id: "inking",
    label: "勾线",
    defaultBrushIds: [
      "core.brush.round",
      "core.brush.gpen",
      "core.brush.fineliner",
      "core.brush.speed",
      "core.brush.dry_ink",
      "core.brush.wet_ink",
    ],
  },
  {
    id: "sketch",
    label: "素描",
    defaultBrushIds: [
      "core.brush.pencil",
      "core.brush.tilt",
      "core.brush.chalk",
      "core.brush.grain_spray",
    ],
  },
  {
    id: "painting",
    label: "厚涂",
    defaultBrushIds: [
      "core.brush.soft_round",
      "core.brush.oil_round",
      "core.brush.impasto_flat",
      "core.brush.canvas_dry",
    ],
  },
  {
    id: "watercolor",
    label: "水彩",
    defaultBrushIds: ["core.brush.wet_ink", "core.brush.watercolor", "core.brush.blender_soft"],
  },
  {
    id: "marker_calligraphy",
    label: "马克与书法",
    defaultBrushIds: ["core.brush.marker", "core.brush.calligraphy"],
  },
  {
    id: "willow_classic",
    label: "经典柳叶笔",
    defaultBrushIds: [
      "core.brush.willow",
      "core.brush.willow_edge",
      "core.brush.willow_fine",
      "core.brush.willow_dual",
    ],
  },
  {
    id: "willow_blur",
    label: "模糊柳叶",
    defaultBrushIds: ["core.brush.willow_blur"],
  },
];

/** Converts a serializable preset into a rail entry, keeping UI-only glyph data. */
function presetEntry(preset: BrushPreset, icons: Record<string, ToolIconMeta>): ToolEntry {
  const glyph = icons[preset.id] || PRESET_ICONS[preset.id];
  return {
    id: preset.id,
    label: preset.label,
    tool: preset.tool,
    presetId: preset.presetId,
    ...(glyph || { icon: preset.icon || "brush" }),
  };
}

const groups: ToolGroup[] = [
  {
    id: "brush",
    label: "画笔",
    defaultEntryId: "core.brush.round",
    // The rail button stays the round-pen glyph. Flyout items keep their own icons.
    railIconEntryId: "core.brush.round",
    entries: BRUSH_PRESETS.map((preset) => presetEntry(preset, PRESET_ICONS)),
  },
  {
    id: "eraser",
    label: "橡皮",
    defaultEntryId: "core.eraser.hard",
    // Soft/hard share one rail glyph; soft keeps its flyout circle.
    railIconEntryId: "core.eraser.hard",
    entries: [
      {
        id: "core.eraser.hard",
        label: "硬橡皮",
        tool: "eraser",
        icon: "ink_eraser",
        svgHtml: SVG_ERASER,
        presetId: "classic/eraser",
      },
      {
        id: "core.eraser.soft",
        label: "软橡皮",
        tool: "eraser",
        icon: "ink_eraser",
        svgHtml: SVG_ERASER_SOFT,
        presetId: "classic/eraser-soft",
      },
    ],
  },
  {
    id: "fill",
    label: "填充",
    defaultEntryId: "core.fill.bucket",
    entries: [
      {
        id: "core.fill.bucket",
        label: "油漆桶",
        tool: "fill",
        icon: "format_color_fill",
        svgHtml: SVG_PAINT_BUCKET,
      },
      { id: "core.fill.gradient", label: "线性渐变", tool: "gradient", icon: "gradient" },
    ],
  },
  {
    id: "eyedropper",
    label: "吸管",
    defaultEntryId: "core.eyedropper",
    entries: [{ id: "core.eyedropper", label: "吸管", tool: "eyedropper", icon: "colorize", svgHtml: SVG_PIPETTE }],
  },
  {
    id: "line",
    label: "直线",
    defaultEntryId: "core.line",
    entries: [{ id: "core.line", label: "直线", tool: "line", icon: "timeline", svgHtml: SVG_LINE }],
  },
  {
    id: "shape",
    label: "形状",
    defaultEntryId: "core.shape.rect",
    entries: [
      { id: "core.shape.rect", label: "矩形", tool: "rect", icon: "crop_square", shapeIcon: "rect" },
      { id: "core.shape.ellipse", label: "圆形", tool: "ellipse", icon: "circle", shapeIcon: "ellipse" },
    ],
  },
  {
    id: "selection",
    label: "选区",
    defaultEntryId: "core.select.rect",
    entries: [
      { id: "core.select.rect", label: "框选", tool: "selectRect", icon: "crop_free", svgHtml: SVG_SELECT_RECT },
      { id: "core.select.lasso", label: "套索", tool: "selectLasso", icon: "gesture", svgHtml: SVG_LASSO },
      { id: "core.select.wand", label: "魔棒", tool: "selectWand", icon: "wand_stars", svgHtml: SVG_WAND },
    ],
  },
  {
    id: "view",
    label: "视图",
    defaultEntryId: "core.view.hand",
    entries: [
      { id: "core.view.hand", label: "抓手", viewportTool: "hand", icon: "pan_tool", svgHtml: SVG_HAND },
      { id: "core.view.zoom", label: "缩放", viewportTool: "zoom", icon: "zoom_in", svgHtml: SVG_ZOOM },
    ],
  },
];

/** All rail groups in display order. */
export function getToolGroups(): ToolGroup[] {
  return groups;
}

/** Active entry on a fresh profile (round brush). */
export const DEFAULT_ACTIVE_ENTRY_ID = "core.brush.round";

/** Group by id. */
export function findGroup(groupId: string): ToolGroup | undefined {
  return groups.find((group) => group.id === groupId);
}

/** Group that owns an entry, or undefined for stale / unknown ids. */
export function findGroupByEntry(entryId: string): ToolGroup | undefined {
  return groups.find((group) => group.entries.some((entry) => entry.id === entryId));
}

/**
 * Engine `.myb` id for a rail entry or a preset id already stored on a stroke.
 * Older logs saved the rail id (`core.brush.pencil`); replay needs `classic/pencil`.
 */
export function enginePresetId(id: string | undefined): string | undefined {
  if (!id) return undefined;
  if (id.startsWith("classic/")) return id;
  return findEntry(id)?.presetId;
}

/** Entry by id, across all groups. */
export function findEntry(entryId: string): ToolEntry | undefined {
  for (const group of groups) {
    const entry = group.entries.find((item) => item.id === entryId);
    if (entry) return entry;
  }
  return undefined;
}

/** Entry of a group, falling back to its default when ids drifted. */
export function entryOfGroup(group: ToolGroup, entryId?: string): ToolEntry {
  const wanted = entryId || group.defaultEntryId;
  return group.entries.find((entry) => entry.id === wanted) || group.entries[0];
}

/** Glyph entry for a group's main rail button (honors `railIconEntryId`). */
export function railIconEntryOfGroup(group: ToolGroup, activeEntryId?: string): ToolEntry {
  if (group.railIconEntryId) return entryOfGroup(group, group.railIconEntryId);
  return entryOfGroup(group, activeEntryId);
}

/** Remembered entry for a group's main button, validated against the registry. */
export function resolveGroupEntryId(groupId: string): string {
  const group = findGroup(groupId);
  if (!group) return "";
  return entryOfGroup(group, getGroupEntryId(groupId)).id;
}

/** Last applied entry, validated so removed presets cannot strand the UI. */
export function resolveActiveEntryId(): string {
  const stored = getActiveEntryId();
  return (stored && findEntry(stored) ? stored : "") || DEFAULT_ACTIVE_ENTRY_ID;
}

/** Persists a selection: group memory plus the global active entry. */
export function rememberEntry(entryId: string): ToolEntry | undefined {
  const group = findGroupByEntry(entryId);
  if (!group) return undefined;
  setGroupEntryId(group.id, entryId);
  setActiveEntryId(entryId);
  return findEntry(entryId);
}

/**
 * Extension point for `.abcbru` packages and plugins: registers presets into
 * the brush group. Unknown icons fall back to the preset's Material ligature.
 */
export function registerBrushPresets(
  presets: BrushPreset[],
  icons: Record<string, ToolIconMeta> = {},
): void {
  const brush = findGroup("brush");
  if (!brush) return;
  for (const preset of presets) {
    if (findEntry(preset.id)) continue;
    brush.entries.push(presetEntry(preset, icons));
    BRUSH_PRESETS.push(preset);
  }
}

/** Local storage key for presets imported from `.abcbru` files. */
const CUSTOM_PRESETS_KEY = "hcp-custom-presets-v1";

/** Stored custom presets; malformed storage degrades to an empty list. */
function readStoredPresets(): BrushPreset[] {
  try {
    const raw = localStorage.getItem(CUSTOM_PRESETS_KEY);
    return raw ? parseAbcbru(raw).presets : [];
  } catch {
    return [];
  }
}

/** Persists the custom list; an empty list clears the key. */
function writeStoredPresets(presets: BrushPreset[]): void {
  try {
    if (!presets.length) localStorage.removeItem(CUSTOM_PRESETS_KEY);
    else localStorage.setItem(CUSTOM_PRESETS_KEY, serializeAbcbru(createAbcbruPackage(presets)));
  } catch {
    // Private mode / quota: the presets still work until the page reloads.
  }
}

/** Removes presets a plugin installed. User imports and built-in presets stay. */
export function removeBrushPresets(ids: string[]): void {
  const drop = new Set(ids);
  const brush = findGroup("brush");
  if (brush) brush.entries = brush.entries.filter((entry) => !drop.has(entry.id));
  for (let index = BRUSH_PRESETS.length - 1; index >= 0; index -= 1) {
    if (drop.has(BRUSH_PRESETS[index].id)) BRUSH_PRESETS.splice(index, 1);
  }
}

/** Presets the user imported (as opposed to the built-in `BRUSH_PRESETS`). */
export function listCustomPresets(): BrushPreset[] {
  return readStoredPresets();
}

/**
 * Adds presets from a `.abcbru` import, remembers them for next launch and
 * registers them in the brush group. Returns the ids that were new.
 */
export function importBrushPresets(presets: BrushPreset[]): string[] {
  const merged = [...readStoredPresets()];
  for (const preset of presets) {
    const index = merged.findIndex((item) => item.id === preset.id);
    if (index >= 0) merged[index] = preset;
    else merged.push(preset);
  }
  writeStoredPresets(merged);
  const added = presets.filter((preset) => !findEntry(preset.id)).map((preset) => preset.id);
  registerBrushPresets(presets);
  return added;
}

/**
 * Re-registers stored custom presets. Called after the wasm core is ready,
 * because parsing `.abcbru` now goes through that core.
 */
export function hydrateBrushPresets(): void {
  const stored = readStoredPresets();
  if (stored.length) registerBrushPresets(stored);
}
