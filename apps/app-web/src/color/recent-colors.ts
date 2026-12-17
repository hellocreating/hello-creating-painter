// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Recent-color ring / swatch list with FIFO dedupe and localStorage.
 */

import { hexToRgb, isHexColor, rgbToHsv } from "./color-math";

export type RecentOrder = "recency" | "hsv";

const COLORS_KEY = "hcp-recent-colors-v1";
const ORDER_KEY = "hcp-recent-colors-order-v1";
const LIMIT_KEY = "hcp-recent-colors-limit-v1";
const DEFAULT_LIMIT = 12;
const MIN_LIMIT = 2;
const MAX_LIMIT = 24;

/** Clamps the recent-color cache size. */
function clampLimit(n: number): number {
  return Math.min(MAX_LIMIT, Math.max(MIN_LIMIT, Math.round(Number(n) || DEFAULT_LIMIT)));
}

export type RecentColorsOptions = {
  onChange?: (colors: string[]) => void;
};

/** Tracks recently used colors for dock chips and popup ring. */
export class RecentColors {
  private onChange: (colors: string[]) => void;
  private colors: string[] = [];
  private order: RecentOrder = "recency";
  private maxLimit = DEFAULT_LIMIT;

  constructor(options: RecentColorsOptions = {}) {
    this.onChange = options.onChange || (() => {});
    this._load();
  }

  getOrder(): RecentOrder {
    return this.order;
  }

  getMaxLimit(): number {
    return this.maxLimit;
  }

  /** Sets display order for the recent list / ring. */
  setOrder(order: RecentOrder): void {
    const next: RecentOrder = order === "hsv" ? "hsv" : "recency";
    if (next === this.order) return;
    this.order = next;
    try {
      localStorage.setItem(ORDER_KEY, next);
    } catch {
      /* ignore */
    }
    this.onChange(this.getDisplayColors());
  }

  /** Adjusts cache limit and truncates if needed. */
  setMaxLimit(limit: number): void {
    const next = clampLimit(limit);
    if (next === this.maxLimit) return;
    this.maxLimit = next;
    try {
      localStorage.setItem(LIMIT_KEY, String(next));
    } catch {
      /* ignore */
    }
    if (this.colors.length > next) {
      this.colors = this.colors.slice(0, next);
      this._save();
    }
    this.onChange(this.getDisplayColors());
  }

  /** Drops every remembered color. */
  clear(): void {
    if (this.colors.length === 0) return;
    this.colors = [];
    this._save();
    this.onChange(this.getDisplayColors());
  }

  /** Records a color (dedupe, insert front). */
  push(hex: string): void {
    const next = String(hex || "").toLowerCase();
    if (!isHexColor(next)) return;
    this.colors = this.colors.filter((c) => c !== next);
    this.colors.unshift(next);
    if (this.colors.length > this.maxLimit) {
      this.colors = this.colors.slice(0, this.maxLimit);
    }
    this._save();
    this.onChange(this.getDisplayColors());
  }

  /** Colors ready for UI (optional HSV sort). */
  getDisplayColors(): string[] {
    const list = this._uniqueColors().slice(0, this.maxLimit);
    if (this.order === "hsv") {
      list.sort((a, b) => {
        const ha = rgbToHsv(...Object.values(hexToRgb(a)) as [number, number, number]);
        const hb = rgbToHsv(...Object.values(hexToRgb(b)) as [number, number, number]);
        if (ha.h !== hb.h) return ha.h - hb.h;
        if (ha.s !== hb.s) return ha.s - hb.s;
        return ha.v - hb.v;
      });
    }
    return list;
  }

  private _uniqueColors(): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const c of this.colors) {
      if (!c || seen.has(c)) continue;
      seen.add(c);
      out.push(c);
    }
    return out;
  }

  private _load(): void {
    try {
      const order = localStorage.getItem(ORDER_KEY);
      if (order === "hsv" || order === "recency") this.order = order;
      const limitRaw = localStorage.getItem(LIMIT_KEY);
      if (limitRaw != null) this.maxLimit = clampLimit(Number(limitRaw));
      const raw = localStorage.getItem(COLORS_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw) as unknown;
      if (!Array.isArray(saved)) return;
      this.colors = saved
        .map((c) => String(c || "").toLowerCase())
        .filter((c) => isHexColor(c));
      this.colors = this._uniqueColors().slice(0, this.maxLimit);
    } catch {
      /* ignore */
    }
  }

  private _save(): void {
    try {
      localStorage.setItem(COLORS_KEY, JSON.stringify(this.colors));
    } catch {
      /* ignore */
    }
  }
}
