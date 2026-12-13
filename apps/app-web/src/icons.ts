/**
 * Tool / chrome icons.
 *
 * Prefer **inline Lucide SVG** (ISC): they do not depend on the Google Fonts
 * Material Symbols subset in index.html. Ligature names missing from that
 * subset used to render as garbage text (e.g. crop_free → "P_F").
 * Material Symbols remain a fallback for one-off chrome labels only.
 */

/**
 * Builds an inline Lucide-style stroke SVG (currentColor) for tool rail / popup.
 * Paths are from Lucide (ISC); keep viewBox 0 0 24 24.
 */
function lucideSvgHtml(paths: string, className = ""): string {
  const cls = className ? `tool-lucide-icon ${className}` : "tool-lucide-icon";
  return `<span class="${cls}" aria-hidden="true"><svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg></span>`;
}

/** Lucide paint-bucket — tipped bucket + drop (clearer than Material format_color_fill). */
export const SVG_PAINT_BUCKET = lucideSvgHtml(
  `<path d="m19 11-8-8-8.6 8.6a2 2 0 0 0 0 2.8l5.2 5.2c.8.8 2 .8 2.8 0L19 11Z"/><path d="m5 2 5 5"/><path d="M2 13h15"/><path d="M22 20a2 2 0 1 1-4 0c0-1.6 1.7-2.4 2-4 .3 1.6 2 2.4 2 4Z"/>`,
);

/** Lucide spray-can — aerosol + mist dots. */
export const SVG_SPRAY_CAN = lucideSvgHtml(
  `<path d="M3 3h.01"/><path d="M7 5h.01"/><path d="M11 7h.01"/><path d="M3 7h.01"/><path d="M7 9h.01"/><path d="M3 11h.01"/><rect width="4" height="4" x="15" y="5"/><path d="m19 9 2 2v10c0 .6-.4 1-1 1h-6c-.6 0-1-.4-1-1V11l2-2"/><path d="m13 14 8-2"/><path d="m13 19 8-2"/>`,
);

/** Lucide eraser. */
export const SVG_ERASER = lucideSvgHtml(
  `<path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"/><path d="M22 21H7"/><path d="m5 11 9 9"/>`,
);

/** Soft eraser: a solid core with a faded rim. Original mark, not a Lucide path. */
export const SVG_ERASER_SOFT = lucideSvgHtml(
  `<circle cx="12" cy="12" r="8" fill="currentColor" stroke="none" opacity="0.28"/><circle cx="12" cy="12" r="3.5" fill="currentColor" stroke="none"/>`,
);

/** Diagonal stroke for the straight-line tool (Material timeline is a chart). */
export const SVG_LINE = lucideSvgHtml(`<path d="M5 19 19 5"/>`);

/** Lucide pencil — graphite tip, for the hard pencil preset. */
export const SVG_PENCIL = lucideSvgHtml(
  `<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>`,
);

/** Lucide highlighter — chisel nib, for the marker preset. */
export const SVG_HIGHLIGHTER = lucideSvgHtml(
  `<path d="m9 11-6 6v3h9l3-3"/><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/>`,
);

/** Lucide paintbrush — soft wide brush, for the calligraphy preset. */
export const SVG_PAINTBRUSH = lucideSvgHtml(
  `<path d="m14.622 17.897-10.68-2.913"/><path d="M18.376 2.622a1 1 0 1 1 3.002 3.002L17.36 9.643a.5.5 0 0 0 0 .707l.944.944a2.41 2.41 0 0 1 0 3.408l-.944.944a.5.5 0 0 1-.707 0L8.354 7.348a.5.5 0 0 1 0-.707l.944-.944a2.41 2.41 0 0 1 3.408 0l.944.944a.5.5 0 0 0 .707 0z"/><path d="M9 8c-1.804 2.71-3.97 3.46-6.583 3.948a.507.507 0 0 0-.302.819l7.32 8.883a1 1 0 0 0 1.185.204C12.735 20.405 16 16.792 16 15"/>`,
);

/** Lucide pipette for eyedropper. */
export const SVG_PIPETTE = lucideSvgHtml(
  `<path d="m2 22 1-1h3l9-9"/><path d="M3 21v-3l9-9"/><path d="m15 6 3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3l.4.4Z"/>`,
);

/** Lucide square-dashed — rectangular selection marquee (Material crop_free). */
export const SVG_SELECT_RECT = lucideSvgHtml(
  `<path d="M5 3a2 2 0 0 0-2 2"/><path d="M19 3a2 2 0 0 1 2 2"/><path d="M21 19a2 2 0 0 1-2 2"/><path d="M5 21a2 2 0 0 1-2-2"/><path d="M9 3h1"/><path d="M9 21h1"/><path d="M14 3h1"/><path d="M14 21h1"/><path d="M3 9v1"/><path d="M21 9v1"/><path d="M3 14v1"/><path d="M21 14v1"/>`,
);

/** Lucide lasso-select. */
export const SVG_LASSO = lucideSvgHtml(
  `<path d="M7 22a5 5 0 0 1-2-4"/><path d="M7 16.93c.96.43 1.96.74 2.99.91"/><path d="M3.34 14A6.8 6.8 0 0 1 2 10c0-4.42 4.48-8 10-8s10 3.58 10 8a7.19 7.19 0 0 1-.33 2"/><path d="M5 18a2 2 0 1 0 0-4 2 2 0 0 0 0 4z"/><path d="M14.33 22h-.09a.35.35 0 0 1-.24-.32v-10a.34.34 0 0 1 .33-.34c.08 0 .15.03.21.08l7.34 6a.33.33 0 0 1-.21.59h-4.49l-2.55 3.4a.35.35 0 0 1-.28.15z"/>`,
);

/** Lucide wand-sparkles — magic wand selection. */
export const SVG_WAND = lucideSvgHtml(
  `<path d="m21.64 3.64-1.28-1.28a1.21 1.21 0 0 0-1.72 0L2.36 18.64a1.21 1.21 0 0 0 0 1.72l1.28 1.28a1.2 1.2 0 0 0 1.72 0L21.64 5.36a1.2 1.2 0 0 0 0-1.72"/><path d="m14 7 3 3"/><path d="M5 6v4"/><path d="M19 14v4"/><path d="M10 2v2"/><path d="M7 8H3"/><path d="M21 16h-4"/><path d="M11 3H9"/>`,
);

/** Lucide hand for pan. */
export const SVG_HAND = lucideSvgHtml(
  `<path d="M18 11V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2"/><path d="M14 10V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v2"/><path d="M10 10.5V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/>`,
);

/** Lucide zoom-in. */
export const SVG_ZOOM = lucideSvgHtml(
  `<circle cx="11" cy="11" r="8"/><line x1="21" x2="16.65" y1="21" y2="16.65"/><line x1="11" x2="11" y1="8" y2="14"/><line x1="8" x2="14" y1="11" y2="11"/>`,
);

/** Lucide layers. */
export const SVG_LAYERS = lucideSvgHtml(
  `<path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/><path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/>`,
);

/** Lucide palette. */
export const SVG_PALETTE = lucideSvgHtml(
  `<circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/>`,
);

/** Lucide bookmark for the brush library. */
export const SVG_BOOKMARKS = lucideSvgHtml(
  `<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/>`,
);

/** Lucide square for shape chrome. */
export const SVG_SQUARE = lucideSvgHtml(`<rect width="18" height="18" x="3" y="3" rx="2"/>`);

/**
 * Material ligature → Lucide SVG for `iconHtml`.
 * Tool rail / shelf / flyout must go through this so a missing font subset
 * cannot paint ligature garbage into the button.
 */
const MATERIAL_SVG: Record<string, string> = {
  crop_free: SVG_SELECT_RECT,
  gesture: SVG_LASSO,
  wand_stars: SVG_WAND,
  format_color_fill: SVG_PAINT_BUCKET,
  colorize: SVG_PIPETTE,
  timeline: SVG_LINE,
  pan_tool: SVG_HAND,
  zoom_in: SVG_ZOOM,
  layers: SVG_LAYERS,
  palette: SVG_PALETTE,
  bookmarks: SVG_BOOKMARKS,
  crop_square: SVG_SQUARE,
  ink_eraser: SVG_ERASER,
  brush: SVG_PAINTBRUSH,
};

/** Re-applies the caller's class onto a prebuilt Lucide span. */
function withIconClass(svgHtml: string, className: string): string {
  if (!className) return svgHtml;
  return svgHtml.replace('class="tool-lucide-icon"', `class="tool-lucide-icon ${className}"`);
}

/**
 * Icon HTML for chrome / tools.
 * Uses Lucide SVG when the Material name is mapped; otherwise Material Symbols.
 */
export function iconHtml(name: string, className = ""): string {
  const svg = MATERIAL_SVG[name];
  if (svg) return withIconClass(svg, className);
  const cls = `material-symbols-outlined${className ? ` ${className}` : ""}`;
  return `<span class="${cls}" aria-hidden="true">${name}</span>`;
}

/**
 * Visual inputs for a single tool / preset icon. Entries in tools/tool-set.ts
 * extend this shape with behaviour (tool id, dynamics), so one icon builder
 * serves the rail, the flyout and the right-click palette.
 */
export type ToolIconMeta = {
  /** Material Symbols ligature when not using svgHtml / shapeIcon. */
  icon: string;
  /** Prebuilt Lucide (or other) SVG markup; preferred over Material icon. */
  svgHtml?: string;
  /** Optional shape SVG instead of Material / Lucide icon. */
  shapeIcon?: "rect" | "ellipse";
};

/** Builds a tool-rail / popup button icon (Lucide SVG, shape SVG, or Material). */
export function toolIconHtml(meta: ToolIconMeta, className = "tool-rail-icon"): string {
  if (meta.shapeIcon === "rect") {
    return `<span class="tool-shape-icon ${className}" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="22" height="22"><rect x="5" y="5" width="14" height="14" fill="currentColor"/></svg>
    </span>`;
  }
  if (meta.shapeIcon === "ellipse") {
    return `<span class="tool-shape-icon ${className}" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="22" height="22"><circle cx="12" cy="12" r="7" fill="currentColor"/></svg>
    </span>`;
  }
  if (meta.svgHtml) return withIconClass(meta.svgHtml, className);
  return iconHtml(meta.icon, className);
}

/** Creates a DOM node for a tool icon (popup palette / imperative UI). */
export function createToolIconElement(
  meta: ToolIconMeta,
  className = "tool-rail-icon",
): HTMLElement {
  const holder = document.createElement("span");
  holder.innerHTML = toolIconHtml(meta, className);
  const el = holder.firstElementChild;
  if (!(el instanceof HTMLElement)) {
    throw new Error(`tool icon missing for ${meta.icon || meta.shapeIcon}`);
  }
  return el;
}
