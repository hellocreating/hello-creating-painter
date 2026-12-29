// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Built-in catalog of open-source (SIL OFL 1.1) artistic fonts covering
 * English, Chinese, and Japanese. Downloaded on demand to IndexedDB only
 * when the user explicitly clicks Download.
 */

export type FontLanguage = "en" | "zh" | "ja";

export type FontCatalogEntry = {
  id: string;
  family: string;
  label: string;
  languages: FontLanguage[];
  license: "SIL OFL 1.1" | "CC0";
  sizeBytes: number;
  url: string;
  previewText: string;
  sourceRepo: string;
};

/**
 * Base URL for server-hosted font binaries. Can be overridden at build time
 * via `VITE_FONT_CDN_BASE` when pointing at R2/CDN.
 */
export const FONT_CDN_BASE: string =
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_FONT_CDN_BASE ??
  "https://fonts.hellocreate.example/ofl";

/** Recommended downloadable artistic display/handwritten fonts (EN/ZH/JA). */
export const FONT_CATALOG: FontCatalogEntry[] = [
  {
    id: "lxgw-wenkai",
    family: "LXGW WenKai",
    label: "霞鹜文楷",
    languages: ["zh", "ja", "en"],
    license: "SIL OFL 1.1",
    sizeBytes: 9_800_000,
    url: `${FONT_CDN_BASE}/lxgw-wenkai/LXGWWenKai-Regular.woff2`,
    previewText: "笔墨生花 Hello あいう",
    sourceRepo: "https://github.com/lxgw/LxgwWenKai",
  },
  {
    id: "iansui",
    family: "Iansui",
    label: "芫荽楷书",
    languages: ["zh", "ja", "en"],
    license: "SIL OFL 1.1",
    sizeBytes: 6_200_000,
    url: `${FONT_CDN_BASE}/iansui/Iansui-Regular.woff2`,
    previewText: "手写温度 Hello かな",
    sourceRepo: "https://github.com/butTaiwan/iansui",
  },
  {
    id: "zen-maru-gothic",
    family: "Zen Maru Gothic",
    label: "Zen 圆体",
    languages: ["ja", "zh", "en"],
    license: "SIL OFL 1.1",
    sizeBytes: 4_500_000,
    url: `${FONT_CDN_BASE}/zen-maru-gothic/ZenMaruGothic-Regular.woff2`,
    previewText: "まるい文字 Hello 圆润",
    sourceRepo: "https://github.com/google/fonts",
  },
  {
    id: "zen-antique",
    family: "Zen Antique",
    label: "Zen 古典体",
    languages: ["ja", "zh", "en"],
    license: "SIL OFL 1.1",
    sizeBytes: 5_100_000,
    url: `${FONT_CDN_BASE}/zen-antique/ZenAntique-Regular.woff2`,
    previewText: "古典韵味 Hello 昭和",
    sourceRepo: "https://github.com/google/fonts",
  },
  {
    id: "ark-pixel",
    family: "Ark Pixel",
    label: "方舟像素",
    languages: ["zh", "ja", "en"],
    license: "SIL OFL 1.1",
    sizeBytes: 1_400_000,
    url: `${FONT_CDN_BASE}/ark-pixel/ark-pixel-12px-monospaced-zh_cn.woff2`,
    previewText: "像素艺术 PIXEL 12px",
    sourceRepo: "https://github.com/TakWolf/ark-pixel-font",
  },
];

/** Formats byte counts into human-readable KB / MB labels. */
export function formatFontBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}
