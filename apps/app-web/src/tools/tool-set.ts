/**
 * Tool rail model: groups (rail cells) own one or more entries (flyout items).
 * An entry is either a distinct engine tool or a dynamics preset of one tool,
 * so adding a brush means appending one entry - no UI code changes.
 */

import type { BrushDynamics, BrushPreset, BrushTool } from "@hcp/brush-api";
import {
  createAbcbruPackage,
  parseAbcbru,
  serializeAbcbru,
} from "@hcp/gallery";
import {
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
  /** Shaping parameters forwarded to the engine; undefined = engine defaults. */
  dynamics?: BrushDynamics;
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
  "core.brush.pencil": { icon: "edit", svgHtml: SVG_PENCIL },
  "core.brush.marker": { icon: "border_color", svgHtml: SVG_HIGHLIGHTER },
  "core.brush.calligraphy": { icon: "brush", svgHtml: SVG_PAINTBRUSH },
};

/**
 * Built-in presets. These are exactly what a `.abcbru` file will serialize
 * (id / label / tool / dynamics), so the registry stays format-friendly.
 */
export const BRUSH_PRESETS: BrushPreset[] = [
  {
    id: "core.brush.round",
    label: "圆头笔",
    tool: "brush",
    icon: "edit",
    dynamics: {
      thinning: 0.5,
      smoothing: 0.5,
      streamline: 0.5,
      opacity: 1,
      flow: 1,
      spacing: 0.25,
      randomJitter: 0,
    },
  },
  {
    id: "core.brush.pencil",
    label: "铅笔",
    tool: "brush",
    icon: "edit",
    dynamics: {
      thinning: 0.85,
      smoothing: 0.25,
      streamline: 0.2,
      opacity: 0.85,
      flow: 0.9,
      spacing: 0.12,
      randomJitter: 0.08,
    },
  },
  {
    id: "core.brush.marker",
    label: "马克笔",
    tool: "brush",
    icon: "border_color",
    dynamics: {
      thinning: 0.08,
      smoothing: 0.55,
      streamline: 0.45,
      opacity: 0.95,
      flow: 1,
      spacing: 0.2,
    },
  },
  {
    id: "core.brush.calligraphy",
    label: "毛笔",
    tool: "brush",
    icon: "brush",
    // No geometric taper: with ink's start/mid/end segments a tapered single tap
    // would vanish. Strong thinning + smoothing already reads as a soft brush.
    dynamics: {
      thinning: 0.9,
      smoothing: 0.6,
      streamline: 0.55,
      opacity: 1,
      flow: 1,
      spacing: 0.2,
    },
  },
];

/** Converts a serializable preset into a rail entry, keeping UI-only glyph data. */
function presetEntry(preset: BrushPreset, icons: Record<string, ToolIconMeta>): ToolEntry {
  const glyph = icons[preset.id] || PRESET_ICONS[preset.id];
  return {
    id: preset.id,
    label: preset.label,
    tool: preset.tool,
    dynamics: preset.dynamics,
    ...(glyph || { icon: preset.icon || "brush" }),
  };
}

const groups: ToolGroup[] = [
  {
    id: "brush",
    label: "画笔",
    defaultEntryId: "core.brush.round",
    entries: [
      ...BRUSH_PRESETS.map((preset) => presetEntry(preset, PRESET_ICONS)),
      // Colour-stroke variants keep their ink defaults: no dynamics needed.
      { id: "core.brush.glow", label: "光晕笔", tool: "glow", icon: "flare" },
      {
        id: "core.brush.spray",
        label: "喷笔",
        tool: "spray",
        icon: "blur_on",
        svgHtml: SVG_SPRAY_CAN,
      },
    ],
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
        dynamics: { hardness: 1, opacity: 1 },
      },
      {
        id: "core.eraser.soft",
        label: "软橡皮",
        tool: "eraser",
        icon: "ink_eraser",
        svgHtml: SVG_ERASER_SOFT,
        // Inner third is fully cleared; the rest fades out to the rim.
        dynamics: { hardness: 0.3, opacity: 1 },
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
