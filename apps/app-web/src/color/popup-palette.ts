/**
 * Krita-style right-click popup palette: picker + tool ring + recent colors + fg/bg.
 */

import { createToolIconElement } from "../icons";
import type { ToolEntry } from "../tools/tool-set";
import type { ColorPairSnapshot, ColorPairState } from "./color-pair-state";
import { ColorPickerSurface } from "./color-picker-surface";
import type { ColorPicker } from "./color-picker";
import type { ColorPickerMode } from "./color-settings";
import type { RecentColors } from "./recent-colors";

const POPUP_SIZE = 360;
const CENTER = POPUP_SIZE / 2;
/** Outer ring the tool sectors share. Radial cuts sit on its edges, not on separate circles. */
const TOOL_INNER = 132;
const TOOL_OUTER = 174;
const RECENT_INNER = 104;
const RECENT_OUTER = 126;
const RECENT_GAP = 0.04;

export type PopupPaletteOptions = {
  colorPicker: ColorPicker;
  colorPair: ColorPairState;
  recentColors: RecentColors;
  /** One entry per rail group: the group's remembered selection. */
  getEntries: () => ToolEntry[];
  /** Entry currently driving the engine. */
  getEntryId: () => string;
  setEntryId: (entryId: string) => void;
  isDrawing?: () => boolean;
  onColorApplied?: (snap: ColorPairSnapshot) => void;
  stage: HTMLElement;
};

/** Right-click radial palette over the canvas stage. */
export class PopupPalette {
  private colorPicker: ColorPicker;
  private colorPair: ColorPairState;
  private recentColors: RecentColors;
  private getEntries: () => ToolEntry[];
  private getEntryId: () => string;
  private setEntryId: (entryId: string) => void;
  private isDrawing: () => boolean;
  private onColorApplied: (snap: ColorPairSnapshot) => void;
  private stage: HTMLElement;

  private openState = false;
  private surface: ColorPickerSurface | null = null;
  private root: HTMLElement;
  private panel: HTMLElement | null = null;
  private fgBgMount: HTMLElement | null = null;
  private recentMount: HTMLElement | null = null;
  private toolsMount: HTMLElement | null = null;
  private pickerMount: HTMLElement | null = null;

  private onDocKey: (event: KeyboardEvent) => void;
  private onDocContext: (event: MouseEvent) => void;
  private onStageContext: (event: MouseEvent) => void;

  constructor(options: PopupPaletteOptions) {
    this.colorPicker = options.colorPicker;
    this.colorPair = options.colorPair;
    this.recentColors = options.recentColors;
    this.getEntries = options.getEntries;
    this.getEntryId = options.getEntryId;
    this.setEntryId = options.setEntryId;
    this.isDrawing = options.isDrawing || (() => false);
    this.onColorApplied = options.onColorApplied || (() => {});
    this.stage = options.stage;

    this.root = document.createElement("div");
    this._buildDom();

    this.onDocKey = (event) => {
      if (!this.openState) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        this.close();
      }
    };
    this.onDocContext = (event) => this._onDocumentContextMenu(event);
    this.onStageContext = (event) => this._onCanvasContextMenu(event);

    document.addEventListener("keydown", this.onDocKey, true);
    document.addEventListener("contextmenu", this.onDocContext, true);
    this.stage.addEventListener("contextmenu", this.onStageContext, true);
  }

  isOpen(): boolean {
    return this.openState;
  }

  /** Opens the palette centered near the pointer. */
  open(clientX: number, clientY: number): void {
    if (this.isDrawing()) return;
    this._syncFromState();
    this._position(clientX, clientY);
    this.root.classList.remove("hidden");
    this.openState = true;
  }

  /** Hides the palette and clears the compact surface. */
  close(): void {
    if (!this.openState) return;
    this.root.classList.add("hidden");
    this.openState = false;
    this.surface = null;
    if (this.pickerMount) this.pickerMount.innerHTML = "";
  }

  /** Refreshes open palette after external color / mode / tool changes. */
  refresh(): void {
    if (!this.openState) return;
    this._syncFromState();
    this._renderTools();
    this._renderRecent();
    this._renderFgBg();
  }

  /** Removes global listeners and DOM. */
  dispose(): void {
    this.close();
    document.removeEventListener("keydown", this.onDocKey, true);
    document.removeEventListener("contextmenu", this.onDocContext, true);
    this.stage.removeEventListener("contextmenu", this.onStageContext, true);
    this.root.remove();
  }

  private _buildDom(): void {
    this.root.id = "popupPalette";
    this.root.className = "popup-palette hidden";
    this.root.innerHTML = `
      <div class="popup-palette-backdrop" data-palette-backdrop></div>
      <div class="popup-palette-panel" data-palette-panel>
        <div class="popup-palette-wheel" data-palette-wheel>
          <div class="popup-palette-recent" data-palette-recent></div>
          <div class="popup-palette-tools" data-palette-tools></div>
          <div class="popup-palette-picker" data-palette-picker></div>
        </div>
        <div class="popup-palette-fg-bg" data-palette-fg-bg></div>
      </div>`;
    document.body.appendChild(this.root);
    const backdrop = this.root.querySelector("[data-palette-backdrop]");
    this.panel = this.root.querySelector("[data-palette-panel]");
    this.fgBgMount = this.root.querySelector("[data-palette-fg-bg]");
    this.recentMount = this.root.querySelector("[data-palette-recent]");
    this.toolsMount = this.root.querySelector("[data-palette-tools]");
    this.pickerMount = this.root.querySelector("[data-palette-picker]");

    backdrop?.addEventListener("click", () => this.close());
    this.panel?.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (this.openState) this.close();
    });
  }

  /** Closes an open palette on any document contextmenu. */
  private _onDocumentContextMenu(event: MouseEvent): void {
    if (!this.openState) return;
    event.preventDefault();
    event.stopPropagation();
    this.close();
  }

  /** Opens the palette from a canvas-stage right-click. */
  private _onCanvasContextMenu(event: MouseEvent): void {
    if (!this.stage.contains(event.target as Node)) return;
    if (this.openState) return;
    event.preventDefault();
    event.stopPropagation();
    if (this.isDrawing()) return;
    this.open(event.clientX, event.clientY);
  }

  private _position(clientX: number, clientY: number): void {
    const margin = 12;
    const half = POPUP_SIZE / 2;
    let left = clientX - half;
    let top = clientY - half;
    left = Math.max(margin, Math.min(window.innerWidth - POPUP_SIZE - margin, left));
    top = Math.max(margin, Math.min(window.innerHeight - POPUP_SIZE - margin, top));
    if (this.panel) {
      this.panel.style.left = `${left}px`;
      this.panel.style.top = `${top}px`;
    }
  }

  /** Square vs round center chrome based on picker mode. */
  private _applyPickerShape(mode: ColorPickerMode): void {
    if (!this.pickerMount) return;
    const round = mode === "wheel";
    this.pickerMount.classList.toggle("is-picker-round", round);
    this.pickerMount.classList.toggle("is-picker-square", !round);
  }

  private _syncFromState(): void {
    const snap = this.colorPair.getSnapshot();
    const mode = this.colorPicker.getMode();
    const color = snap.activeColor;
    if (!this.pickerMount) return;

    if (!this.surface) {
      this.surface = new ColorPickerSurface(this.pickerMount, {
        mode,
        color,
        compact: true,
        onChange: (hex) => this._onPickerChange(hex),
        onCommit: (hex) => this._onPickerCommit(hex),
      });
    } else {
      this.surface.setMode(mode);
      this.surface.setColor(color);
    }

    this._applyPickerShape(mode);
    this._renderTools();
    this._renderRecent();
    this._renderFgBg();
  }

  private _onPickerChange(hex: string): void {
    this.colorPair.setActiveColor(hex);
    this.colorPicker.setColor(this.colorPair.foreground);
    this.onColorApplied(this.colorPair.getSnapshot());
    this._renderFgBg();
  }

  /** Commits a pick into the recent-color ring. */
  private _onPickerCommit(hex: string): void {
    this.recentColors.push(hex);
    this._renderRecent();
  }

  private _renderFgBg(): void {
    if (!this.fgBgMount) return;
    const snap = this.colorPair.getSnapshot();
    this.fgBgMount.innerHTML = "";
    const wrap = document.createElement("div");
    wrap.className = "popup-palette-fg-bg-inner";

    const bgBtn = document.createElement("button");
    bgBtn.type = "button";
    bgBtn.className =
      "popup-palette-color-swatch popup-palette-bg-swatch" +
      (snap.activeSlot === "bg" ? " is-active" : "");
    bgBtn.style.background = snap.background;
    bgBtn.title = "背景色";
    bgBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      this.colorPair.setActive("bg");
      this.surface?.setColor(this.colorPair.background);
      this._renderFgBg();
    });

    const fgBtn = document.createElement("button");
    fgBtn.type = "button";
    fgBtn.className =
      "popup-palette-color-swatch popup-palette-fg-swatch" +
      (snap.activeSlot === "fg" ? " is-active" : "");
    fgBtn.style.background = snap.foreground;
    fgBtn.title = "主色";
    fgBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      this.colorPair.setActive("fg");
      this.surface?.setColor(this.colorPair.foreground);
      this._renderFgBg();
    });

    wrap.appendChild(bgBtn);
    wrap.appendChild(fgBtn);
    this.fgBgMount.appendChild(wrap);
  }

  /**
   * Draws one annular sector per tool, split by radial cuts on the outer ring.
   * The icon sits in the sector and does not take clicks itself.
   */
  private _renderTools(): void {
    if (!this.toolsMount) return;
    const entries = this.getEntries();
    const activeId = this.getEntryId();
    this.toolsMount.innerHTML = "";
    const count = entries.length;
    if (!count) return;

    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "popup-palette-tool-ring");
    svg.setAttribute("viewBox", `0 0 ${POPUP_SIZE} ${POPUP_SIZE}`);
    svg.setAttribute("width", String(POPUP_SIZE));
    svg.setAttribute("height", String(POPUP_SIZE));

    const glyphs: HTMLElement[] = [];
    const slice = (Math.PI * 2) / count;
    entries.forEach((entry, index) => {
      const start = -Math.PI / 2 + index * slice;
      const end = start + slice;
      const active = entry.id === activeId;
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", this._ringSegmentPath(CENTER, CENTER, TOOL_INNER, TOOL_OUTER, start, end));
      path.setAttribute("class", "popup-palette-tool-seg" + (active ? " is-active" : ""));
      path.setAttribute("role", "button");
      path.setAttribute("tabindex", "0");
      path.setAttribute("aria-label", entry.label);
      path.setAttribute("aria-pressed", active ? "true" : "false");
      const choose = (event: Event): void => {
        event.stopPropagation();
        this.setEntryId(entry.id);
        this._renderTools();
      };
      path.addEventListener("click", choose);
      path.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        choose(event);
      });
      svg.appendChild(path);

      const cut = document.createElementNS("http://www.w3.org/2000/svg", "line");
      cut.setAttribute("class", "popup-palette-tool-cut");
      cut.setAttribute("x1", String(CENTER + TOOL_INNER * Math.cos(start)));
      cut.setAttribute("y1", String(CENTER + TOOL_INNER * Math.sin(start)));
      cut.setAttribute("x2", String(CENTER + TOOL_OUTER * Math.cos(start)));
      cut.setAttribute("y2", String(CENTER + TOOL_OUTER * Math.sin(start)));
      svg.appendChild(cut);

      const mid = start + slice / 2;
      const iconR = (TOOL_INNER + TOOL_OUTER) / 2;
      const glyph = document.createElement("span");
      glyph.className = "popup-palette-tool-glyph" + (active ? " is-active" : "");
      glyph.style.left = `${CENTER + Math.cos(mid) * iconR}px`;
      glyph.style.top = `${CENTER + Math.sin(mid) * iconR}px`;
      glyph.appendChild(createToolIconElement(entry, "popup-palette-tool-icon"));
      glyphs.push(glyph);
    });

    this.toolsMount.appendChild(svg);
    for (const glyph of glyphs) this.toolsMount.appendChild(glyph);
  }

  private _renderRecent(): void {
    if (!this.recentMount) return;
    const colors = this.recentColors.getDisplayColors();
    const count = colors.length;
    this.recentMount.innerHTML = "";
    if (!count) return;

    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "popup-palette-recent-ring");
    svg.setAttribute("viewBox", `0 0 ${POPUP_SIZE} ${POPUP_SIZE}`);
    svg.setAttribute("width", String(POPUP_SIZE));
    svg.setAttribute("height", String(POPUP_SIZE));
    svg.setAttribute("aria-hidden", "true");

    const slice = (Math.PI * 2) / count;
    const gap = count <= 1 ? 0 : RECENT_GAP;

    colors.forEach((hex, index) => {
      const start = -Math.PI / 2 + index * slice + gap / 2;
      const end = -Math.PI / 2 + (index + 1) * slice - gap / 2;
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", this._ringSegmentPath(CENTER, CENTER, RECENT_INNER, RECENT_OUTER, start, end));
      path.setAttribute("class", "popup-palette-recent-seg");
      path.setAttribute("fill", hex);
      path.addEventListener("click", (event) => {
        event.stopPropagation();
        this.colorPair.setActiveColor(hex);
        this.surface?.setColor(hex);
        this.colorPicker.setColor(this.colorPair.foreground);
        this.recentColors.push(hex);
        this.onColorApplied(this.colorPair.getSnapshot());
        this._renderFgBg();
        this._renderRecent();
      });
      svg.appendChild(path);
    });

    this.recentMount.appendChild(svg);
  }

  /** Builds an SVG doughnut-slice path for one recent-color segment. */
  private _ringSegmentPath(
    cx: number,
    cy: number,
    innerR: number,
    outerR: number,
    startAngle: number,
    endAngle: number,
  ): string {
    const largeArc = endAngle - startAngle > Math.PI ? 1 : 0;
    const x1 = cx + outerR * Math.cos(startAngle);
    const y1 = cy + outerR * Math.sin(startAngle);
    const x2 = cx + outerR * Math.cos(endAngle);
    const y2 = cy + outerR * Math.sin(endAngle);
    const x3 = cx + innerR * Math.cos(endAngle);
    const y3 = cy + innerR * Math.sin(endAngle);
    const x4 = cx + innerR * Math.cos(startAngle);
    const y4 = cy + innerR * Math.sin(startAngle);
    return [
      "M",
      x1,
      y1,
      "A",
      outerR,
      outerR,
      0,
      largeArc,
      1,
      x2,
      y2,
      "L",
      x3,
      y3,
      "A",
      innerR,
      innerR,
      0,
      largeArc,
      0,
      x4,
      y4,
      "Z",
    ].join(" ");
  }
}
