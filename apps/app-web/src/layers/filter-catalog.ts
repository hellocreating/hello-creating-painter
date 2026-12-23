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

export type ToneBand = { red: number; green: number; blue: number };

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
  /** Color-balance shifts kept per tone so switching bands does not drop earlier edits. */
  toneBands: Record<"shadows" | "midtones" | "highlights", ToneBand>;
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
  { id: "curves", label: "曲线", pixelReady: true, controls: [{ kind: "curves" }] },
  {
    id: "gradientMap",
    label: "渐变映射",
    pixelReady: true,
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
    pixelReady: true,
    controls: [
      { kind: "number", key: "angle", label: "角度", min: -180, max: 180, step: 1, defaultValue: 0 },
      { kind: "number", key: "distance", label: "距离", min: 0, max: 999, step: 1, defaultValue: 0 },
    ],
  },
  {
    id: "perspectiveBlur",
    label: "透视模糊",
    pixelReady: true,
    controls: [
      { kind: "number", key: "amount", label: "模糊度", min: 0, max: 100, step: 1, defaultValue: 0 },
      { kind: "number", key: "centerRadius", label: "中心半径", min: 0, max: 100, step: 1, defaultValue: 0 },
      { kind: "center", label: "中心" },
    ],
  },
  {
    id: "gridLine",
    label: "网格/线稿",
    pixelReady: true,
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
    pixelReady: true,
    controls: [
      { kind: "number", key: "amount", label: "数量", min: 0, max: 100, step: 1, defaultValue: 0 },
      { kind: "toggle", key: "color", label: "彩色", defaultValue: false },
    ],
  },
  {
    id: "grain",
    label: "颗粒",
    pixelReady: true,
    controls: [
      { kind: "number", key: "strength", label: "强度", min: 0, max: 100, step: 1, defaultValue: 0 },
      { kind: "toggle", key: "color", label: "彩色", defaultValue: false },
    ],
  },
  {
    id: "sharpen",
    label: "锐化",
    pixelReady: true,
    controls: [
      { kind: "number", key: "amount", label: "锐化度", min: 0, max: 500, step: 1, defaultValue: 0 },
    ],
  },
  { id: "invert", label: "反相", pixelReady: true, controls: [] },
  {
    id: "chromatic",
    label: "色散",
    pixelReady: true,
    controls: [
      { kind: "number", key: "strength", label: "强度", min: 0, max: 100, step: 1, defaultValue: 0 },
      { kind: "center", label: "中心" },
    ],
  },
  {
    id: "findEdges",
    label: "查找边缘",
    pixelReady: true,
    controls: [
      { kind: "number", key: "strength", label: "强度", min: 0, max: 100, step: 1, defaultValue: 100 },
    ],
  },
  { id: "lumaToAlpha", label: "亮度转透明度", pixelReady: true, controls: [] },
  {
    id: "glow",
    label: "发光",
    pixelReady: true,
    controls: [
      { kind: "number", key: "amount", label: "发光度", min: 0, max: 100, step: 1, defaultValue: 0 },
      { kind: "number", key: "spread", label: "扩散度", min: 0, max: 250, step: 1, defaultValue: 0 },
    ],
  },
  {
    id: "halftone",
    label: "半色调",
    pixelReady: true,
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
    pixelReady: true,
    controls: [{ kind: "number", key: "size", label: "大小", min: 2, max: 200, step: 1, defaultValue: 2 }],
  },
  {
    id: "oilPaint",
    label: "油画",
    pixelReady: true,
    controls: [{ kind: "number", key: "strength", label: "强度", min: 0, max: 10, step: 1, defaultValue: 0 }],
  },
  {
    id: "emboss",
    label: "浮雕",
    pixelReady: true,
    controls: [{ kind: "number", key: "strength", label: "强度", min: 0, max: 100, step: 1, defaultValue: 0 }],
  },
  {
    id: "glitch",
    label: "错位故障",
    pixelReady: true,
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
    toneBands: {
      shadows: { red: 0, green: 0, blue: 0 },
      midtones: { red: 0, green: 0, blue: 0 },
      highlights: { red: 0, green: 0, blue: 0 },
    },
  };
}

/** Curve points as the `[x, y]` pairs the document engine reads. */
function curvePairs(points: CurvePoint[]): [number, number][] {
  return points.map((point) => [point.x, point.y]);
}

/** True when this filter exposes a canvas center the session may drag. */
export function filterHasCenter(id: FilterId): boolean {
  return filterEntry(id).controls.some((control) => control.kind === "center");
}

/**
 * Builds the live preview payload for one catalog filter.
 * Every listed filter now has a document kernel, so this returns null only for an unknown id.
 */
export function payloadForFilter(id: FilterId, state: FilterParamState): LayerFilterPayload | null {
  if (id === "hsl") {
    return {
      filter: "hsl",
      hue: state.numbers.hue ?? 0,
      saturation: state.numbers.saturation ?? 0,
      lightness: state.numbers.lightness ?? 0,
      contrast: state.numbers.contrast ?? 0,
    };
  }
  if (id === "colorBalance") {
    const tone = state.choices.tone === "shadows" || state.choices.tone === "highlights" ? state.choices.tone : "midtones";
    const bands = {
      ...state.toneBands,
      [tone]: {
        red: state.numbers.red ?? state.toneBands[tone].red,
        green: state.numbers.green ?? state.toneBands[tone].green,
        blue: state.numbers.blue ?? state.toneBands[tone].blue,
      },
    };
    return {
      filter: "colorBalance",
      shadowRed: bands.shadows.red,
      shadowGreen: bands.shadows.green,
      shadowBlue: bands.shadows.blue,
      midRed: bands.midtones.red,
      midGreen: bands.midtones.green,
      midBlue: bands.midtones.blue,
      highRed: bands.highlights.red,
      highGreen: bands.highlights.green,
      highBlue: bands.highlights.blue,
      preserveLuma: state.flags.preserveLuma !== false,
    };
  }
  if (id === "gaussianBlur") {
    return { filter: "blur", radius: state.numbers.radius ?? 0 };
  }
  if (id === "curves") {
    return {
      filter: "curves",
      rgb: curvePairs(state.curves.rgb),
      red: curvePairs(state.curves.red),
      green: curvePairs(state.curves.green),
      blue: curvePairs(state.curves.blue),
    };
  }
  if (id === "gradientMap") {
    return {
      filter: "gradientMap",
      start: state.gradientStart,
      end: state.gradientEnd,
      strength: state.numbers.strength ?? 100,
    };
  }
  if (id === "motionBlur") {
    return {
      filter: "motionBlur",
      angle: state.numbers.angle ?? 0,
      distance: state.numbers.distance ?? 0,
    };
  }
  if (id === "perspectiveBlur") {
    return {
      filter: "perspectiveBlur",
      amount: state.numbers.amount ?? 0,
      centerRadius: state.numbers.centerRadius ?? 0,
      centerX: state.centerX,
      centerY: state.centerY,
    };
  }
  if (id === "gridLine") {
    return {
      filter: "gridLine",
      mode: state.choices.mode ?? "line",
      width: state.numbers.width ?? 1,
      spacing: state.numbers.spacing ?? 32,
      hideGrid: state.flags.hideGrid === true,
      mono: state.flags.mono !== false,
    };
  }
  if (id === "noise") {
    return { filter: "noise", amount: state.numbers.amount ?? 0, color: state.flags.color === true };
  }
  if (id === "grain") {
    return { filter: "grain", strength: state.numbers.strength ?? 0, color: state.flags.color === true };
  }
  if (id === "sharpen") return { filter: "sharpen", amount: state.numbers.amount ?? 0 };
  if (id === "invert") return { filter: "invert" };
  if (id === "chromatic") {
    return {
      filter: "chromatic",
      strength: state.numbers.strength ?? 0,
      centerX: state.centerX,
      centerY: state.centerY,
    };
  }
  if (id === "findEdges") return { filter: "findEdges", strength: state.numbers.strength ?? 100 };
  if (id === "lumaToAlpha") return { filter: "lumaToAlpha" };
  if (id === "glow") {
    return { filter: "glow", amount: state.numbers.amount ?? 0, spread: state.numbers.spread ?? 0 };
  }
  if (id === "halftone") {
    return { filter: "halftone", size: state.numbers.size ?? 10, effect: state.choices.effect ?? "mono" };
  }
  if (id === "mosaic") return { filter: "mosaic", size: state.numbers.size ?? 2 };
  if (id === "oilPaint") return { filter: "oilPaint", strength: state.numbers.strength ?? 0 };
  if (id === "emboss") return { filter: "emboss", strength: state.numbers.strength ?? 0 };
  if (id === "glitch") {
    return {
      filter: "glitch",
      height: state.numbers.height ?? 1,
      strength: state.numbers.strength ?? 0,
      colorShift: state.numbers.colorShift ?? 0,
    };
  }
  return null;
}

/** Confirm writes pixels when the session is open. Locked luma-to-alpha stays preview-only. */
export function filterConfirmAllowed(
  id: FilterId,
  _state: FilterParamState,
  options: { sessionOpen: boolean; alphaLock: boolean },
): boolean {
  if (!options.sessionOpen) return false;
  if (id === "lumaToAlpha" && options.alphaLock) return false;
  return payloadForFilter(id, _state) !== null;
}
