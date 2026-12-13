/**
 * Embeddable color UI (HSV / wheel / RGB / HSL) shared by dock and popup palette.
 */

import {
  clamp,
  hexToRgb,
  hslToRgb,
  hsvToRgb,
  rgbToHex,
  rgbToHsl,
  rgbToHsv,
  snapPercent,
  snapUnit,
  type Hsv,
} from "./color-math";
import { COLOR_PICKER_MODES, type ColorPickerMode } from "./color-settings";

const WHEEL_SIZE = { normal: 160, compact: 120 };

export type ColorPickerLayout = "plain" | "artistic";

export type ColorPickerSurfaceOptions = {
  mode?: ColorPickerMode;
  color?: string;
  compact?: boolean;
  showRgbSliders?: boolean;
  /**
   * `artistic` is the square shade field: hue bar on top, recent colors
   * beside it, and H/S/V sliders underneath. `plain` keeps the older stack.
   */
  layout?: ColorPickerLayout;
  onChange?: (hex: string) => void;
  onCommit?: (hex: string) => void;
  onPickSwatch?: (hex: string) => void;
  onClearSwatches?: () => void;
};

/** Renders interactive color controls into a mount node. */
export class ColorPickerSurface {
  private mount: HTMLElement;
  private mode: ColorPickerMode;
  private compact: boolean;
  private showRgbSliders: boolean;
  private layout: ColorPickerLayout;
  private onChange: (hex: string) => void;
  private onCommit: (hex: string) => void;
  private onPickSwatch: (hex: string) => void;
  private onClearSwatches: () => void;
  private color: string;
  /** Last color a drag or an external set settled on. Revert returns here. */
  private committed: string;
  private swatches: string[] = [];
  private hsv: Hsv;

  private svArea: HTMLElement | null = null;
  private hueBar: HTMLElement | null = null;
  private svCursor: HTMLElement | null = null;
  private hueCursor: HTMLElement | null = null;
  private wheelCanvas: HTMLCanvasElement | null = null;
  private wheelCursor: HTMLElement | null = null;

  private historyList: HTMLElement | null = null;
  private channelInputs: HTMLInputElement[] | null = null;
  private sliderInputs: NodeListOf<HTMLInputElement> | null = null;
  private numberInputs: NodeListOf<HTMLInputElement> | null = null;
  private rgbRangeInputs: NodeListOf<HTMLInputElement> | null = null;
  private rgbNumberInputs: NodeListOf<HTMLInputElement> | null = null;

  constructor(mount: HTMLElement, options: ColorPickerSurfaceOptions = {}) {
    this.mount = mount;
    this.mode = COLOR_PICKER_MODES.includes(options.mode as ColorPickerMode)
      ? (options.mode as ColorPickerMode)
      : "hsv";
    this.compact = Boolean(options.compact);
    this.showRgbSliders = Boolean(options.showRgbSliders);
    this.layout = options.layout === "artistic" ? "artistic" : "plain";
    this.onChange = options.onChange || (() => {});
    this.onCommit = options.onCommit || (() => {});
    this.onPickSwatch = options.onPickSwatch || (() => {});
    this.onClearSwatches = options.onClearSwatches || (() => {});
    this.color = String(options.color || "#111827").toLowerCase();
    this.committed = this.color;
    const rgb = hexToRgb(this.color);
    this.hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
    this._renderMode();
    this._syncFromColor(false);
    requestAnimationFrame(() => this._syncFromColor(false));
  }

  getColor(): string {
    return this.color;
  }

  getMode(): ColorPickerMode {
    return this.mode;
  }

  /** Rebuilds controls for a different picker mode. */
  setMode(mode: ColorPickerMode): void {
    if (!COLOR_PICKER_MODES.includes(mode) || mode === this.mode) return;
    this.mode = mode;
    this._renderMode();
    this._syncFromColor(false);
  }

  /** Applies an external hex and refreshes controls. */
  setColor(hex: string): void {
    const next = String(hex || "").toLowerCase();
    if (!/^#[0-9a-f]{6}$/.test(next)) return;
    this.color = next;
    this.committed = next;
    const rgb = hexToRgb(this.color);
    this.hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
    this._syncFromColor(false);
  }

  /** Replaces the vertical recent-color strip. No-op until the artistic layout is showing. */
  setSwatches(colors: string[]): void {
    this.swatches = colors.filter((hex) => /^#[0-9a-f]{6}$/.test(hex));
    this._renderSwatches();
  }

  private _emit(): void {
    this.onChange(this.color);
  }

  /** Stores the settled color, then tells the host the edit is finished. */
  private _noteCommit(): void {
    this.committed = this.color;
    this.onCommit(this.color);
  }

  /**
   * Square shade field shared by HSV, RGB, and HSL: hue bar, saturation/value
   * square, recent-color column, then the mode's channel bars. Same DOM on
   * the dock and the phone sheet.
   */
  private _renderArtistic(): void {
    this.mount.innerHTML = `
      <div class="krita-picker">
        <div class="krita-picker-field">
          <div class="color-hue-bar" data-hue>
            <span class="color-hue-cursor" data-hue-cursor aria-hidden="true"></span>
          </div>
          <div class="color-sv-area" data-sv>
            <span class="color-sv-cursor" data-sv-cursor aria-hidden="true"></span>
          </div>
        </div>
        <div class="krita-picker-history">
          <button type="button" class="krita-history-clear" data-history-clear aria-label="清空最近颜色">
            <span class="material-symbols-outlined" aria-hidden="true">block</span>
          </button>
          <div class="krita-history-list" data-history-list></div>
        </div>
        <div class="krita-picker-channels">
          <button type="button" class="krita-revert" data-revert aria-label="还原颜色">
            <span class="material-symbols-outlined" aria-hidden="true">refresh</span>
          </button>
          <div class="krita-channel-stack">${this._channelMarkup()}</div>
        </div>
      </div>`;
    this.svArea = this.mount.querySelector("[data-sv]");
    this.hueBar = this.mount.querySelector("[data-hue]");
    this.svCursor = this.mount.querySelector("[data-sv-cursor]");
    this.hueCursor = this.mount.querySelector("[data-hue-cursor]");
    this.historyList = this.mount.querySelector("[data-history-list]");
    this.channelInputs = [...this.mount.querySelectorAll<HTMLInputElement>("[data-channel]")];
    if (this.svArea) {
      this._bindSv(
        this.svArea,
        () => this.hsv,
        (h, s, v) => {
          this.hsv = { h, s, v };
          this.color = hsvToRgb(h, s, v);
        },
      );
    }
    if (this.hueBar) this._bindHueBar(this.hueBar);
    this._bindChannels();
    this.mount.querySelector("[data-history-clear]")?.addEventListener("click", () => {
      this.onClearSwatches();
    });
    this.mount.querySelector("[data-revert]")?.addEventListener("click", () => {
      this._revert();
    });
    this.historyList?.addEventListener("click", (event) => {
      const button = (event.target as HTMLElement).closest<HTMLElement>("[data-recent-color]");
      const hex = button?.dataset.recentColor;
      if (!hex) return;
      this.onPickSwatch(hex);
    });
    this._renderSwatches();
  }

  /** Fills the side strip from the current recent-color list. */
  private _renderSwatches(): void {
    if (!this.historyList) return;
    this.historyList.innerHTML = this.swatches
      .map(
        (hex) =>
          `<button type="button" class="krita-history-swatch" data-recent-color="${hex}" style="background:${hex}" title="${hex}" aria-label="${hex}"></button>`,
      )
      .join("");
  }

  /** Puts the selector back on the last settled color. */
  private _revert(): void {
    if (this.committed === this.color) return;
    this.setColor(this.committed);
    this._emit();
    this._noteCommit();
  }

  /** Channel bars under the square. RGB and HSL use the same chrome as HSV. */
  private _channelMarkup(): string {
    if (this.mode === "rgb") {
      return [
        this._channelInput("红", 255, "r"),
        this._channelInput("绿", 255, "g"),
        this._channelInput("蓝", 255, "b"),
      ].join("");
    }
    if (this.mode === "hsl") {
      return [
        this._channelInput("色相", 360, "h"),
        this._channelInput("饱和度", 100, "s"),
        this._channelInput("亮度", 100, "l"),
      ].join("");
    }
    return [
      this._channelInput("色相", 360, "h"),
      this._channelInput("饱和度", 100, "s"),
      this._channelInput("明度", 100, "v"),
    ].join("");
  }

  /** One thin range. The track is painted later from the other channels. */
  private _channelInput(label: string, max: number, channel: string): string {
    return `<input class="krita-channel" type="range" min="0" max="${max}" step="1" aria-label="${label}" data-channel="${channel}">`;
  }

  /** Reads the three bars and writes HSV plus the hex color. */
  private _applyChannels(): void {
    if (!this.channelInputs) return;
    const [a, b, c] = this.channelInputs.map((input) => Number(input.value));
    if (this.mode === "rgb") {
      this.color = rgbToHex(a, b, c);
      const rgb = hexToRgb(this.color);
      this.hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
      return;
    }
    if (this.mode === "hsl") {
      this.color = hslToRgb(a, b, c);
      const rgb = hexToRgb(this.color);
      this.hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
      return;
    }
    this.hsv = { h: a, s: b, v: c };
    this.color = hsvToRgb(a, b, c);
  }

  /** Wires the channel bars. Tracks are repainted after every change. */
  private _bindChannels(): void {
    if (!this.channelInputs) return;
    this.channelInputs.forEach((input) => {
      input.addEventListener("input", () => {
        this._applyChannels();
        this._syncFromColor(true);
      });
      input.addEventListener("change", () => this._noteCommit());
    });
  }

  /**
   * Moves the channel thumbs and repaints each track as that channel runs
   * from empty to full while the other two stay put.
   */
  private _syncChannels(): void {
    if (!this.channelInputs || this.channelInputs.length < 3) return;
    const [first, second, third] = this.channelInputs;
    if (this.mode === "rgb") {
      const { r, g, b } = hexToRgb(this.color);
      first.value = String(r);
      second.value = String(g);
      third.value = String(b);
      first.style.background = this._ramp([rgbToHex(0, g, b), rgbToHex(255, g, b)]);
      second.style.background = this._ramp([rgbToHex(r, 0, b), rgbToHex(r, 255, b)]);
      third.style.background = this._ramp([rgbToHex(r, g, 0), rgbToHex(r, g, 255)]);
      return;
    }
    if (this.mode === "hsl") {
      const { r, g, b } = hexToRgb(this.color);
      const hsl = rgbToHsl(r, g, b);
      first.value = String(Math.round(hsl.h));
      second.value = String(Math.round(hsl.s));
      third.value = String(Math.round(hsl.l));
      first.style.background = this._ramp([0, 60, 120, 180, 240, 300, 360].map((hue) => hslToRgb(hue, hsl.s, hsl.l)));
      second.style.background = this._ramp([0, 25, 50, 75, 100].map((sat) => hslToRgb(hsl.h, sat, hsl.l)));
      third.style.background = this._ramp([0, 25, 50, 75, 100].map((light) => hslToRgb(hsl.h, hsl.s, light)));
      return;
    }
    first.value = String(Math.round(this.hsv.h));
    second.value = String(Math.round(this.hsv.s));
    third.value = String(Math.round(this.hsv.v));
    const pure = hsvToRgb(this.hsv.h, 100, 100);
    first.style.background = this._ramp([0, 60, 120, 180, 240, 300, 360].map((hue) => hsvToRgb(hue, 100, 100)));
    second.style.background = this._ramp(["#ffffff", pure]);
    third.style.background = this._ramp(["#000000", hsvToRgb(this.hsv.h, this.hsv.s, 100)]);
  }

  /** CSS gradient for a channel track. */
  private _ramp(stops: string[]): string {
    return `linear-gradient(to right, ${stops.join(", ")})`;
  }

  private _syncFromColor(emit: boolean): void {
    if (emit !== false) this._emit();
    const artisticField = this.layout === "artistic" && (this.mode === "hsv" || this.mode === "rgb" || this.mode === "hsl");
    if (this.mode === "hsv" || artisticField) {
      this._paintHsv();
      if (this.mode === "hsv" && this.showRgbSliders) this._syncRgbChannelSliders();
    }
    if (this.mode === "wheel") this._paintWheel();
    if (this.mode === "rgb" && !artisticField) this._syncRgbSliders();
    if (this.mode === "hsl" && !artisticField) this._syncHslSliders();
  }

  private _renderMode(): void {
    this.mount.innerHTML = "";
    this.rgbRangeInputs = null;
    this.rgbNumberInputs = null;
    this.sliderInputs = null;
    this.numberInputs = null;
    this.mount.classList.toggle("is-compact", this.compact);
    const artistic = this.layout === "artistic" && (this.mode === "hsv" || this.mode === "rgb" || this.mode === "hsl");
    this.mount.classList.toggle("is-artistic", artistic);
    this.historyList = null;
    this.channelInputs = null;

    if (artistic) {
      this._renderArtistic();
      return;
    }

    if (this.mode === "hsv") {
      this.mount.innerHTML =
        '<div class="color-sv-area" data-sv>' +
        '<span class="color-sv-cursor" data-sv-cursor aria-hidden="true"></span></div>' +
        '<div class="color-hue-bar" data-hue>' +
        '<span class="color-hue-cursor" data-hue-cursor aria-hidden="true"></span></div>';
      this.svArea = this.mount.querySelector("[data-sv]");
      this.hueBar = this.mount.querySelector("[data-hue]");
      this.svCursor = this.mount.querySelector("[data-sv-cursor]");
      this.hueCursor = this.mount.querySelector("[data-hue-cursor]");
      if (this.svArea) {
        this._bindSv(
          this.svArea,
          () => this.hsv,
          (h, s, v) => {
            this.hsv = { h, s, v };
            this.color = hsvToRgb(h, s, v);
          },
        );
      }
      if (this.hueBar) this._bindHueBar(this.hueBar);
      if (this.showRgbSliders) this._mountRgbChannelSliders();
      return;
    }

    if (this.mode === "wheel") {
      const wrap = document.createElement("div");
      wrap.className = "color-wheel-wrap";
      const stage = document.createElement("div");
      stage.className = "color-wheel-stage";
      const size = this.compact ? WHEEL_SIZE.compact : WHEEL_SIZE.normal;
      this.wheelCanvas = document.createElement("canvas");
      this.wheelCanvas.className = "color-wheel-canvas";
      this.wheelCanvas.width = size;
      this.wheelCanvas.height = size;
      this.wheelCursor = document.createElement("span");
      this.wheelCursor.className = "color-wheel-cursor";
      this.wheelCursor.setAttribute("aria-hidden", "true");
      stage.appendChild(this.wheelCanvas);
      stage.appendChild(this.wheelCursor);
      wrap.appendChild(stage);
      this.mount.appendChild(wrap);
      this._bindWheel(this.wheelCanvas);
      return;
    }

    if (this.mode === "rgb" || this.mode === "hsl") {
      this._mountChannelSliders(this.mode === "rgb" ? ["R", "G", "B"] : ["H", "S", "L"]);
    }
  }

  /** Appends RGB channel sliders under HSV mode. */
  private _mountRgbChannelSliders(): void {
    if (this.rgbRangeInputs) return;
    this._mountChannelSliders(["R", "G", "B"], true);
  }

  /** Creates channel slider rows for RGB / HSL (or RGB under HSV). */
  private _mountChannelSliders(labels: string[], rgbUnderHsv = false): void {
    const sliders = document.createElement("div");
    sliders.className = "color-sliders" + (rgbUnderHsv ? " color-rgb-under-hsv" : "");
    labels.forEach((label) => {
      const row = document.createElement("div");
      row.className = "color-slider-row";
      row.innerHTML = `<label>${label}</label><input type="range" min="0" max="255"><input type="number" min="0" max="255">`;
      sliders.appendChild(row);
    });
    this.mount.appendChild(sliders);
    const rangeInputs = sliders.querySelectorAll<HTMLInputElement>("input[type=range]");
    const numberInputs = sliders.querySelectorAll<HTMLInputElement>("input[type=number]");
    if (rgbUnderHsv) {
      this.rgbRangeInputs = rangeInputs;
      this.rgbNumberInputs = numberInputs;
    } else {
      this.sliderInputs = rangeInputs;
      this.numberInputs = numberInputs;
    }
    if (this.mode === "hsl") {
      rangeInputs[0].max = "360";
      numberInputs[0].max = "360";
      rangeInputs[1].max = "100";
      numberInputs[1].max = "100";
      rangeInputs[2].max = "100";
      numberInputs[2].max = "100";
    }
    rangeInputs.forEach((input, i) => {
      input.addEventListener("input", () => {
        numberInputs[i].value = input.value;
        if (rgbUnderHsv) this._applyRgbChannelSliders();
        else this._onSliderInput(i);
      });
      input.addEventListener("change", () => this._noteCommit());
    });
    numberInputs.forEach((input, i) => {
      input.addEventListener("change", () => {
        rangeInputs[i].value = input.value;
        if (rgbUnderHsv) this._applyRgbChannelSliders();
        else this._onNumberInput(i);
        this._noteCommit();
      });
    });
    if (rgbUnderHsv) this._syncRgbChannelSliders();
  }

  private _applyRgbChannelSliders(): void {
    if (!this.rgbRangeInputs) return;
    const r = Number(this.rgbRangeInputs[0].value);
    const g = Number(this.rgbRangeInputs[1].value);
    const b = Number(this.rgbRangeInputs[2].value);
    this.color = rgbToHex(r, g, b);
    const rgb = hexToRgb(this.color);
    this.hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
    this._syncFromColor(true);
  }

  private _syncRgbChannelSliders(): void {
    if (!this.rgbRangeInputs || !this.rgbNumberInputs) return;
    const { r, g, b } = hexToRgb(this.color);
    [r, g, b].forEach((v, i) => {
      this.rgbRangeInputs![i].value = String(v);
      this.rgbNumberInputs![i].value = String(v);
    });
  }

  private _onSliderInput(_i: number): void {
    this._applyChannelSliders();
  }

  private _onNumberInput(_i: number): void {
    this._applyChannelSliders();
  }

  private _applyChannelSliders(): void {
    if (!this.sliderInputs) return;
    if (this.mode === "rgb") {
      const r = Number(this.sliderInputs[0].value);
      const g = Number(this.sliderInputs[1].value);
      const b = Number(this.sliderInputs[2].value);
      this.color = rgbToHex(r, g, b);
    } else {
      const h = Number(this.sliderInputs[0].value);
      const s = Number(this.sliderInputs[1].value);
      const l = Number(this.sliderInputs[2].value);
      this.color = hslToRgb(h, s, l);
    }
    const rgb = hexToRgb(this.color);
    this.hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
    this._syncFromColor(true);
  }

  private _syncRgbSliders(): void {
    if (!this.sliderInputs || !this.numberInputs) return;
    const { r, g, b } = hexToRgb(this.color);
    [r, g, b].forEach((v, i) => {
      this.sliderInputs![i].value = String(v);
      this.numberInputs![i].value = String(v);
    });
  }

  private _syncHslSliders(): void {
    if (!this.sliderInputs || !this.numberInputs) return;
    const { r, g, b } = hexToRgb(this.color);
    const hsl = rgbToHsl(r, g, b);
    [hsl.h, hsl.s, hsl.l].forEach((v, i) => {
      this.sliderInputs![i].value = String(Math.round(v));
      this.numberInputs![i].value = String(Math.round(v));
    });
  }

  private _paintHsv(): void {
    if (!this.svArea || !this.hueBar) return;
    const h = Math.round(this.hsv.h);
    this.hueBar.style.background =
      "linear-gradient(to right, " +
      [0, 60, 120, 180, 240, 300, 360].map((hue) => hsvToRgb(hue, 100, 100)).join(", ") +
      ")";
    this.svArea.style.background =
      "linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, " +
      hsvToRgb(h, 100, 100) +
      ")";
    this._updateHsvCursors();
    this._syncChannels();
  }

  /** Positions HSV square / hue-bar cursors. */
  private _updateHsvCursors(): void {
    if (!this.svCursor || !this.hueCursor) return;
    const h = clamp(this.hsv.h, 0, 360);
    const s = clamp(this.hsv.s, 0, 100);
    const v = clamp(this.hsv.v, 0, 100);
    this.hueCursor.style.left = `${(h / 360) * 100}%`;
    this.svCursor.style.left = `${s}%`;
    this.svCursor.style.top = `${(1 - v / 100) * 100}%`;
  }

  private _bindHueBar(el: HTMLElement): void {
    let dirty = false;
    const pick = (clientX: number) => {
      const rect = el.getBoundingClientRect();
      const t = snapUnit((clientX - rect.left) / rect.width);
      this.hsv.h = t * 360;
      this.color = hsvToRgb(this.hsv.h, this.hsv.s, this.hsv.v);
      dirty = true;
      this._syncFromColor(true);
    };
    const commit = () => {
      if (!dirty) return;
      dirty = false;
      this._noteCommit();
    };
    el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      pick(e.clientX);
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener("pointermove", (e) => {
      if (el.hasPointerCapture(e.pointerId)) pick(e.clientX);
    });
    el.addEventListener("pointerup", (e) => {
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      commit();
    });
    el.addEventListener("pointercancel", (e) => {
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      commit();
    });
  }

  private _bindSv(
    el: HTMLElement,
    getHsv: () => Hsv,
    setHsv: (h: number, s: number, v: number) => void,
  ): void {
    let dirty = false;
    const pick = (cx: number, cy: number) => {
      const rect = el.getBoundingClientRect();
      const s = snapPercent((cx - rect.left) / rect.width);
      const v = snapPercent(1 - (cy - rect.top) / rect.height);
      const hsv = getHsv();
      setHsv(hsv.h, s, v);
      dirty = true;
      this._syncFromColor(true);
    };
    const commit = () => {
      if (!dirty) return;
      dirty = false;
      this._noteCommit();
    };
    el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      pick(e.clientX, e.clientY);
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener("pointermove", (e) => {
      if (el.hasPointerCapture(e.pointerId)) pick(e.clientX, e.clientY);
    });
    el.addEventListener("pointerup", (e) => {
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      commit();
    });
    el.addEventListener("pointercancel", (e) => {
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      commit();
    });
  }

  private _paintWheel(): void {
    if (!this.wheelCanvas) return;
    const ctx = this.wheelCanvas.getContext("2d");
    if (!ctx) return;
    const w = this.wheelCanvas.width;
    const cx = w / 2;
    const cy = w / 2;
    const r = w / 2 - 2;
    const image = ctx.createImageData(w, w);
    for (let y = 0; y < w; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const dx = x - cx;
        const dy = y - cy;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const i = (y * w + x) * 4;
        if (dist > r) {
          image.data[i + 3] = 0;
          continue;
        }
        const hue = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
        const sat = (dist / r) * 100;
        const rgb = hexToRgb(hsvToRgb(hue, sat, this.hsv.v));
        image.data[i] = rgb.r;
        image.data[i + 1] = rgb.g;
        image.data[i + 2] = rgb.b;
        image.data[i + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
    this._updateWheelCursor();
  }

  /** Positions the wheel-mode cursor. */
  private _updateWheelCursor(): void {
    if (!this.wheelCursor || !this.wheelCanvas) return;
    const w = this.wheelCanvas.width;
    const cx = w / 2;
    const r = w / 2 - 2;
    const h = clamp(this.hsv.h, 0, 360);
    const s = clamp(this.hsv.s, 0, 100);
    const rad = (h * Math.PI) / 180;
    const dist = (s / 100) * r;
    const x = cx + Math.cos(rad) * dist;
    const y = cx + Math.sin(rad) * dist;
    this.wheelCursor.style.left = `${(x / w) * 100}%`;
    this.wheelCursor.style.top = `${(y / w) * 100}%`;
  }

  private _bindWheel(canvas: HTMLCanvasElement): void {
    let dirty = false;
    const pick = (cx: number, cy: number) => {
      const rect = canvas.getBoundingClientRect();
      const x = cx - rect.left - canvas.width / 2;
      const y = cy - rect.top - canvas.height / 2;
      const dist = Math.min(Math.sqrt(x * x + y * y), canvas.width / 2 - 2);
      const hue = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
      const sat = (dist / (canvas.width / 2 - 2)) * 100;
      this.hsv.h = hue;
      this.hsv.s = sat;
      this.color = hsvToRgb(this.hsv.h, this.hsv.s, this.hsv.v);
      dirty = true;
      this._syncFromColor(true);
    };
    const commit = () => {
      if (!dirty) return;
      dirty = false;
      this._noteCommit();
    };
    canvas.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      pick(e.clientX, e.clientY);
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener("pointermove", (e) => {
      if (canvas.hasPointerCapture(e.pointerId)) pick(e.clientX, e.clientY);
    });
    canvas.addEventListener("pointerup", (e) => {
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
      commit();
    });
    canvas.addEventListener("pointercancel", (e) => {
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
      commit();
    });
    this._paintWheel();
  }
}
