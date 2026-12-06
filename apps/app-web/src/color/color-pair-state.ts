/**
 * Foreground / background color pair with active-slot editing and localStorage.
 */

import { isHexColor } from "./color-math";

export type ColorSlot = "fg" | "bg";

export type ColorPairSnapshot = {
  foreground: string;
  background: string;
  activeSlot: ColorSlot;
  activeColor: string;
};

const STORAGE_KEY = "hcp-fg-bg-colors-v1";

export type ColorPairOptions = {
  onChange?: (snap: ColorPairSnapshot) => void;
  foreground?: string;
  background?: string;
};

/** Holds fg/bg colors, active edit slot, swap, and persistence. */
export class ColorPairState {
  foreground: string;
  background: string;
  activeSlot: ColorSlot;
  private onChange: (snap: ColorPairSnapshot) => void;

  constructor(options: ColorPairOptions = {}) {
    this.onChange = options.onChange || (() => {});
    this.foreground = options.foreground || "#111827";
    this.background = options.background || "#ffffff";
    this.activeSlot = "fg";
    this._load();
  }

  /** Returns the color of the slot currently being edited. */
  getActiveColor(): string {
    return this.activeSlot === "bg" ? this.background : this.foreground;
  }

  /** Switches which slot the picker edits. */
  setActive(slot: ColorSlot): void {
    this.activeSlot = slot === "bg" ? "bg" : "fg";
    this.onChange(this.getSnapshot());
  }

  /** Writes a color into fg or bg and persists. */
  setColor(slot: ColorSlot, hex: string): void {
    const next = String(hex || "").toLowerCase();
    if (!isHexColor(next)) return;
    if (slot === "bg") this.background = next;
    else this.foreground = next;
    this._save();
    this.onChange(this.getSnapshot());
  }

  /** Writes into the active edit slot. */
  setActiveColor(hex: string): void {
    this.setColor(this.activeSlot === "bg" ? "bg" : "fg", hex);
  }

  /** Swaps foreground and background. */
  swap(): void {
    const tmp = this.foreground;
    this.foreground = this.background;
    this.background = tmp;
    this._save();
    this.onChange(this.getSnapshot());
  }

  /** Snapshot used by dock / popup UI. */
  getSnapshot(): ColorPairSnapshot {
    return {
      foreground: this.foreground,
      background: this.background,
      activeSlot: this.activeSlot,
      activeColor: this.getActiveColor(),
    };
  }

  private _load(): void {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const data = JSON.parse(raw) as { foreground?: string; background?: string };
      const fg = String(data.foreground || "").toLowerCase();
      const bg = String(data.background || "").toLowerCase();
      if (isHexColor(fg)) this.foreground = fg;
      if (isHexColor(bg)) this.background = bg;
    } catch {
      /* ignore */
    }
  }

  private _save(): void {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ foreground: this.foreground, background: this.background }),
      );
    } catch {
      /* ignore */
    }
  }
}
