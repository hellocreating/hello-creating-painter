// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Layer-filter list and parameter schema.
 * Ranges follow the confirmed filter-parameter plan. Screenshot values are not limits.
 */

import type { LayerFilterPayload } from "../engine/core-engine";

export type FilterId =
  | "hsl"
  | "colorBalance"
  | "curves"
  | "gradientMap"
  | "gaussianBlur"
  | "motionBlur"
  | "perspectiveBlur"
  | "gridLine"
  | "noise"
  | "grain"
  | "sharpen"
  | "invert"
  | "chromatic"
  | "findEdges"
  | "lumaToAlpha"
  | "glow"
  | "halftone"
  | "mosaic"
  | "oilPaint"
  | "emboss"
  | "glitch";

export type FilterNumberControl = {
  kind: "number";
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  defaultValue: number;
};

export type FilterToggleControl = {
  kind: "toggle";
  key: string;
  label: string;
  defaultValue: boolean;
};

export type FilterChoiceControl = {
  kind: "choice";
  key: string;
  label: string;
  options: readonly { value: string; label: string }[];
  defaultValue: string;
};

export type FilterCurvesControl = { kind: "curves" };
export type FilterGradientControl = { kind: "gradient" };
export type FilterCenterControl = { kind: "center"; label: string };

export type FilterControl =
  | FilterNumberControl
  | FilterToggleControl
  | FilterChoiceControl
  | FilterCurvesControl
  | FilterGradientControl
  | FilterCenterControl;

export type CurvePoint = { x: number; y: number };

export type FilterParamState = {
  numbers: Record<string, number>;
  flags: Record<string, boolean>;
  choices: Record<string, string>;
  curves: Record<"rgb" | "red" | "green" | "blue", CurvePoint[]>;
  curveChannel: "rgb" | "red" | "green" | "blue";
  gradientStart: string;
  gradientEnd: string;
  centerX: number;
  centerY: number;
};

export type FilterCatalogEntry = {
  id: FilterId;
  label: string;
  /** True when this build can already preview pixels for acceptance. */
  pixelReady: boolean;
  controls: readonly FilterControl[];
};

const IDENTITY_CURVE: CurvePoint[] = [
  { x: 0, y: 0 },
  { x: 255, y: 255 },
];

/** The 21 filters, top to bottom. */
export const FILTER_CATALOG: readonly FilterCatalogEntry[] = [
  {
    id: "hsl",
    label: "色相/饱和度/明度/对比度",
    pixelReady: true,
    controls: [
      { kind: "number", key: "hue", label: "色相", min: -180, max: 180, step: 1, defaultValue: 0 },
      { kind: "number", key: "saturation", label: "饱和度", min: -100, max: 100, step: 1, defaultValue: 0 },
      { kind: "number", key: "lightness", label: "明度", min: -100, max: 100, step: 1, defaultValue: 0 },
      { kind: "number", key: "contrast", label: "对比度", min: -100, max: 100, step: 1, defaultValue: 0 },
    ],
  },
  {
    id: "colorBalance",
    label: "色彩平衡",
    pixelReady: true,
    controls: [
      {
        kind: "choice",
        key: "tone",
        label: "色调",
        options: [
          { value: "shadows", label: "阴影" },
          { value: "midtones", label: "中间调" },
          { value: "highlights", label: "高光" },
        ],
        defaultValue: "midtones",
      },
      { kind: "number", key: "red", label: "红", min: -100, max: 100, step: 1, defaultValue: 0 },
      { kind: "number", key: "green", label: "绿", min: -100, max: 100, step: 1, defaultValue: 0 },
      { kind: "number", key: "blue", label: "蓝", min: -100, max: 100, step: 1, defaultValue: 0 },
      { kind: "toggle", key: "preserveLuma", label: "保留明度", defaultValue: true },
    ],
  },
  { id: "curves", label: "曲线", pixelReady: false, controls: [{ kind: "curves" }] },
  {
    id: "gradientMap",
    label: "渐变映射",
    pixelReady: false,
    controls: [
      { kind: "gradient" },
      { kind: "number", key: "strength", label: "强度", min: 0, max: 100, step: 1, defaultValue: 100 },
    ],
  },
  {
    id: "gaussianBlur",
    label: "高斯模糊",
    pixelReady: true,
    controls: [
      { kind: "number", key: "radius", label: "模糊度", min: 0, max: 250, step: 0.1, defaultValue: 0 },
    ],
  },
  {
    id: "motionBlur",
    label: "动感模糊",
    pixelReady: false,
    controls: [
      { kind: "number", key: "angle", label: "角度", min: -180, max: 180, step: 1, defaultValue: 0 },
      { kind: "number", key: "distance", label: "距离", min: 0, max: 999, step: 1, defaultValue: 0 },
    ],
  },
  {
    id: "perspectiveBlur",
    label: "透视模糊",
    pixelReady: false,
    controls: [
      { kind: "number", key: "amount", label: "模糊度", min: 0, max: 100, step: 1, defaultValue: 0 },
      { kind: "number", key: "centerRadius", label: "中心半径", min: 0, max: 100, step: 1, defaultValue: 0 },
      { kind: "center", label: "中心" },
    ],
  },
  {
    id: "gridLine",
    label: "网格/线稿",
    pixelReady: false,
    controls: [
      {
        kind: "choice",
        key: "mode",
        label: "模式",
        options: [
          { value: "grid", label: "网格" },
          { value: "line", label: "线稿" },
        ],
        defaultValue: "line",
      },
      { kind: "number", key: "width", label: "轮廓宽度", min: 1, max: 20, step: 1, defaultValue: 1 },
      { kind: "number", key: "spacing", label: "网格间距", min: 4, max: 128, step: 1, defaultValue: 32 },
      { kind: "toggle", key: "hideGrid", label: "隐藏网格", defaultValue: false },
      { kind: "toggle", key: "mono", label: "黑白", defaultValue: true },
    ],
  },
  {
    id: "noise",
    label: "杂色",
    pixelReady: false,
    controls: [
      { kind: "number", key: "amount", label: "数量", min: 0, max: 100, step: 1, defaultValue: 0 },
      { kind: "toggle", key: "color", label: "彩色", defaultValue: false },
    ],
  },
  {
    id: "grain",
    label: "颗粒",
    pixelReady: false,
    controls: [
      { kind: "number", key: "strength", label: "强度", min: 0, max: 100, step: 1, defaultValue: 0 },
      { kind: "toggle", key: "color", label: "彩色", defaultValue: false },
    ],
  },
  {
    id: "sharpen",
    label: "锐化",
    pixelReady: false,
    controls: [
      { kind: "number", key: "amount", label: "锐化度", min: 0, max: 500, step: 1, defaultValue: 0 },
    ],
  },
  { id: "invert", label: "反相", pixelReady: false, controls: [] },
  {
    id: "chromatic",
    label: "色散",
    pixelReady: false,
    controls: [
      { kind: "number", key: "strength", label: "强度", min: 0, max: 100, step: 1, defaultValue: 0 },
      { kind: "center", label: "中心" },
    ],
  },
  {
    id: "findEdges",
    label: "查找边缘",
    pixelReady: false,
    controls: [
      { kind: "number", key: "strength", label: "强度", min: 0, max: 100, step: 1, defaultValue: 100 },
    ],
  },
  { id: "lumaToAlpha", label: "亮度转透明度", pixelReady: false, controls: [] },
  {
    id: "glow",
    label: "发光",
    pixelReady: false,
    controls: [
      { kind: "number", key: "amount", label: "发光度", min: 0, max: 100, step: 1, defaultValue: 0 },
      { kind: "number", key: "spread", label: "扩散度", min: 0, max: 250, step: 1, defaultValue: 0 },
    ],
  },
  {
    id: "halftone",
    label: "半色调",
    pixelReady: false,
    controls: [
      { kind: "number", key: "size", label: "大小", min: 3, max: 100, step: 1, defaultValue: 10 },
      {
        kind: "choice",
        key: "effect",
        label: "效果",
        options: [
          { value: "overlay", label: "叠加" },
          { value: "cover", label: "覆盖" },
          { value: "mono", label: "黑白" },
        ],
        defaultValue: "mono",
      },
    ],
  },
  {
    id: "mosaic",
    label: "马赛克",
    pixelReady: false,
    controls: [{ kind: "number", key: "size", label: "大小", min: 2, max: 200, step: 1, defaultValue: 2 }],
  },
  {
    id: "oilPaint",
    label: "油画",
    pixelReady: false,
    controls: [{ kind: "number", key: "strength", label: "强度", min: 0, max: 10, step: 1, defaultValue: 0 }],
  },
  {
    id: "emboss",
    label: "浮雕",
    pixelReady: false,
    controls: [{ kind: "number", key: "strength", label: "强度", min: 0, max: 100, step: 1, defaultValue: 0 }],
  },
  {
    id: "glitch",
    label: "错位故障",
    pixelReady: false,
    controls: [
      { kind: "number", key: "height", label: "高度", min: 1, max: 64, step: 1, defaultValue: 1 },
      { kind: "number", key: "strength", label: "强度", min: 0, max: 100, step: 1, defaultValue: 0 },
      { kind: "number", key: "colorShift", label: "颜色转移", min: 0, max: 100, step: 1, defaultValue: 0 },
    ],
  },
];

/** Looks up one catalog row. */
export function filterEntry(id: FilterId): FilterCatalogEntry {
  const entry = FILTER_CATALOG.find((item) => item.id === id);
  if (!entry) throw new Error(`unknown filter ${id}`);
  return entry;
}

/** Empty parameter state with this filter's defaults. */
export function defaultParamState(id: FilterId): FilterParamState {
  const entry = filterEntry(id);
  const numbers: Record<string, number> = {};
  const flags: Record<string, boolean> = {};
  const choices: Record<string, string> = {};
  for (const control of entry.controls) {
    if (control.kind === "number") numbers[control.key] = control.defaultValue;
    if (control.kind === "toggle") flags[control.key] = control.defaultValue;
    if (control.kind === "choice") choices[control.key] = control.defaultValue;
  }
  return {
    numbers,
    flags,
    choices,
    curves: {
      rgb: IDENTITY_CURVE.map((point) => ({ ...point })),
      red: IDENTITY_CURVE.map((point) => ({ ...point })),
      green: IDENTITY_CURVE.map((point) => ({ ...point })),
      blue: IDENTITY_CURVE.map((point) => ({ ...point })),
    },
    curveChannel: "rgb",
    gradientStart: "#000000",
    gradientEnd: "#ffffff",
    centerX: 0.5,
    centerY: 0.5,
  };
}

/** True when this filter exposes a canvas center the session may drag. */
export function filterHasCenter(id: FilterId): boolean {
  return filterEntry(id).controls.some((control) => control.kind === "center");
}

/** Largest integer blur radius the current document engine applies without clamping. */
export const GAUSSIAN_ENGINE_RADIUS_MAX = 40;

/**
 * Builds a live preview payload for filters this build can already apply.
 * Contrast, tone ranges, preserve-luma, and blur radii the engine would clamp
 * or round stay UI-only until pixel work lands.
 */
export function payloadForFilter(id: FilterId, state: FilterParamState): LayerFilterPayload | null {
  if (id === "hsl") {
    return {
      filter: "hsl",
      hue: state.numbers.hue ?? 0,
      saturation: state.numbers.saturation ?? 0,
      lightness: state.numbers.lightness ?? 0,
    };
  }
  if (id === "colorBalance") {
    if ((state.choices.tone ?? "midtones") !== "midtones") return null;
    return {
      filter: "colorBalance",
      red: state.numbers.red ?? 0,
      green: state.numbers.green ?? 0,
      blue: state.numbers.blue ?? 0,
    };
  }
  if (id === "gaussianBlur") {
    const radius = state.numbers.radius ?? 0;
    if (!Number.isInteger(radius) || radius < 0 || radius > GAUSSIAN_ENGINE_RADIUS_MAX) return null;
    return { filter: "blur", radius };
  }
  return null;
}

/** Confirm may write pixels only when the engine can honor the current controls. */
export function filterConfirmAllowed(
  id: FilterId,
  state: FilterParamState,
  options: { sessionOpen: boolean; alphaLock: boolean },
): boolean {
  if (!options.sessionOpen) return false;
  if (id === "lumaToAlpha" && options.alphaLock) return false;
  if (id === "hsl") return (state.numbers.contrast ?? 0) === 0;
  if (id === "colorBalance") {
    return (state.choices.tone ?? "midtones") === "midtones" && state.flags.preserveLuma !== false;
  }
  if (id === "gaussianBlur") return payloadForFilter(id, state) !== null;
  return false;
}
