/**
 * Canvas sizes offered when creating a document.
 *
 * Pixel presets follow 画世界 Pro's new-canvas grid. Paper sizes are stored and
 * shown in pixels at 300 dpi, the same print resolution Krita uses for A4
 * (2480×3508).
 * Categories without `presets` are reserved slots (自定义 / 动画 / …) so a
 * later panel can take that id without reshaping the picker.
 */

export type CanvasPreset = {
  id: string;
  /** Name on the card, e.g. "9:16" or "A4". */
  label: string;
  /** Size line under the name, always in pixels. */
  detail: string;
  width: number;
  height: number;
};

export type CanvasSizeCategory = {
  id: string;
  label: string;
  /** Cards for this category. Missing means the slot is reserved and not selectable. */
  presets?: CanvasPreset[];
};

/** Print millimetres to whole pixels at 300 dpi. */
function mm(value: number): number {
  return Math.round((value / 25.4) * 300);
}

/** Card subtitle. Every preset uses this so the unit stays px. */
function pxDetail(width: number, height: number): string {
  return `${width}×${height} px`;
}

/** A paper size named in millimetres, stored and labeled in pixels. */
function paper(id: string, label: string, widthMm: number, heightMm: number): CanvasPreset {
  const width = mm(widthMm);
  const height = mm(heightMm);
  return { id, label, detail: pxDetail(width, height), width, height };
}

export const CANVAS_SIZE_CATEGORIES: CanvasSizeCategory[] = [
  {
    id: "ratio",
    label: "比例",
    presets: [
      { id: "9-16", label: "9:16", detail: pxDetail(1640, 2915), width: 1640, height: 2915 },
      { id: "3-4", label: "3:4", detail: pxDetail(1640, 2186), width: 1640, height: 2186 },
      { id: "1-1", label: "1:1", detail: pxDetail(1640, 1640), width: 1640, height: 1640 },
      { id: "16-9", label: "16:9", detail: pxDetail(1640, 922), width: 1640, height: 922 },
      { id: "4-3", label: "4:3", detail: pxDetail(1640, 1230), width: 1640, height: 1230 },
      { id: "screen", label: "屏幕", detail: pxDetail(2360, 1640), width: 2360, height: 1640 },
    ],
  },
  {
    id: "paper",
    label: "纸张",
    presets: [
      paper("a4", "A4", 210, 297),
      paper("a5", "A5", 148, 210),
      paper("a6", "A6", 105, 148),
      paper("postcard", "明信片", 100, 148),
    ],
  },
  {
    id: "surface",
    label: "纸感",
    presets: [
      { id: "watercolor", label: "水彩", detail: pxDetail(2360, 1640), width: 2360, height: 1640 },
      { id: "ink-wash", label: "水墨", detail: pxDetail(2360, 1640), width: 2360, height: 1640 },
    ],
  },
  { id: "custom", label: "自定义" },
  { id: "animation", label: "动画" },
  { id: "open-image", label: "打开图片" },
  { id: "template", label: "模板" },
];

/** First selectable preset, used when the picker opens. */
export function defaultCanvasPreset(): CanvasPreset {
  for (const category of CANVAS_SIZE_CATEGORIES) {
    const preset = category.presets?.[0];
    if (preset) return preset;
  }
  throw new Error("canvas size catalog has no presets");
}
