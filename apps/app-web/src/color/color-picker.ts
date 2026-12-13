/**
 * Dock color picker: hex preview + ColorPickerSurface with mode persistence.
 */

import { ColorPickerSurface } from "./color-picker-surface";
import {
  COLOR_PICKER_MODES,
  loadMode,
  saveMode,
  type ColorPickerMode,
} from "./color-settings";

export type ColorPickerOptions = {
  initialColor?: string;
  /** Uses the smaller wheel / surface sizing (mobile floater, popups). */
  compact?: boolean;
  onChange?: (hex: string) => void;
  onCommit?: (hex: string) => void;
  onModeChange?: (mode: ColorPickerMode) => void;
  onPickSwatch?: (hex: string) => void;
  onClearSwatches?: () => void;
};

/** Multi-mode color picker mounted into the right dock. */
export class ColorPicker {
  private mount: HTMLElement;
  private onChange: (hex: string) => void;
  private onCommit: (hex: string) => void;
  private onModeChange: (mode: ColorPickerMode) => void;
  private onPickSwatch: (hex: string) => void;
  private onClearSwatches: () => void;
  private swatches: string[] = [];
  private color: string;
  private mode: ColorPickerMode;
  private compact: boolean;
  private surface: ColorPickerSurface | null = null;
  private preview: HTMLElement | null = null;
  private hexInput: HTMLInputElement | null = null;
  private modeBody: HTMLElement | null = null;

  constructor(mount: HTMLElement, options: ColorPickerOptions = {}) {
    this.mount = mount;
    this.onChange = options.onChange || (() => {});
    this.onCommit = options.onCommit || (() => {});
    this.onModeChange = options.onModeChange || (() => {});
    this.onPickSwatch = options.onPickSwatch || (() => {});
    this.onClearSwatches = options.onClearSwatches || (() => {});
    this.color = String(options.initialColor || "#111827").toLowerCase();
    this.mode = loadMode("hsv");
    this.compact = Boolean(options.compact);
    this._buildDom();
    this._mountSurface();
    this._syncPreview(false);
  }

  /** Applies an external color without emitting commit. */
  setColor(hex: string): void {
    const next = String(hex || "").toLowerCase();
    if (!/^#[0-9a-f]{6}$/.test(next)) return;
    this.color = next;
    if (this.surface) this.surface.setColor(this.color);
    this._syncPreview(false);
  }

  getColor(): string {
    return this.color;
  }

  getMode(): ColorPickerMode {
    return this.mode;
  }

  /** Switches picker UI mode and persists the preference. */
  setMode(mode: ColorPickerMode): void {
    if (!COLOR_PICKER_MODES.includes(mode) || mode === this.mode) return;
    this.mode = mode;
    saveMode(this.mode);
    this._markLayout();
    if (this.surface) this.surface.setMode(mode);
    this.surface?.setSwatches(this.swatches);
    this.onModeChange(this.mode);
  }

  /** Updates the recent-color column beside the shade square. */
  setSwatches(colors: string[]): void {
    this.swatches = colors.slice();
    this.surface?.setSwatches(this.swatches);
  }

  /** Tells CSS whether the artistic square is the active layout. */
  private _markLayout(): void {
    const artistic = this.mode === "hsv" || this.mode === "rgb" || this.mode === "hsl";
    this.mount.dataset.pickerLayout = artistic ? "artistic" : "plain";
    this.mount.querySelector(".color-picker-root")?.classList.toggle("is-artistic", artistic);
  }

  private _buildDom(): void {
    this.mount.innerHTML = "";
    const root = document.createElement("div");
    root.className = "color-picker-root";
    root.innerHTML = `
      <div class="color-swatch-preview">
        <div class="color-swatch-box" data-preview></div>
        <input class="color-hex-input" type="text" maxlength="7" data-hex aria-label="颜色 hex">
      </div>
      <div data-mode-body></div>`;
    this.mount.appendChild(root);
    this._markLayout();
    this.preview = root.querySelector("[data-preview]");
    this.hexInput = root.querySelector("[data-hex]");
    this.modeBody = root.querySelector("[data-mode-body]");
    this.hexInput?.addEventListener("change", () => this._applyHex(this.hexInput?.value || ""));
    this.hexInput?.addEventListener("keydown", (event) => {
      if (event.key === "Enter") this._applyHex(this.hexInput?.value || "");
    });
  }

  private _mountSurface(): void {
    if (!this.modeBody) return;
    this.surface = new ColorPickerSurface(this.modeBody, {
      mode: this.mode,
      color: this.color,
      compact: this.compact,
      layout: "artistic",
      onPickSwatch: (hex) => this.onPickSwatch(hex),
      onClearSwatches: () => this.onClearSwatches(),
      onChange: (hex) => {
        this.color = hex;
        this._syncPreview(false);
        this.onChange(this.color);
      },
      onCommit: (hex) => {
        this.onCommit(hex);
      },
    });
  }

  private _applyHex(text: string): void {
    let hex = String(text || "").trim().toLowerCase();
    if (!hex.startsWith("#")) hex = `#${hex}`;
    if (!/^#[0-9a-f]{6}$/.test(hex)) {
      if (this.hexInput) this.hexInput.value = this.color;
      return;
    }
    this.setColor(hex);
    this.onChange(this.color);
    this.onCommit(this.color);
  }

  private _syncPreview(emit: boolean): void {
    if (this.preview) this.preview.style.background = this.color;
    if (this.hexInput) this.hexInput.value = this.color;
    if (emit !== false) this.onChange(this.color);
  }
}
