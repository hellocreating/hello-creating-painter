/**
 * Tool / chrome icons: Material Symbols (Apache-2.0) + Lucide SVG (ISC) for clearer tool glyphs.
 */

/** Returns HTML for a Material Symbols Outlined glyph. */
export function iconHtml(name: string, className = ""): string {
  const cls = `material-symbols-outlined${className ? ` ${className}` : ""}`;
  return `<span class="${cls}" aria-hidden="true">${name}</span>`;
}

/**
 * Builds an inline Lucide-style stroke SVG (currentColor) for tool rail / popup.
 * Paths are from Lucide (ISC); keep viewBox 0 0 24 24.
 */
function lucideSvgHtml(paths: string, className = ""): string {
  const cls = `tool-lucide-icon${className ? ` ${className}` : ""}`;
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
  if (meta.svgHtml) {
    // Re-wrap with the requested class while keeping Lucide SVG insides.
    return meta.svgHtml.replace(
      'class="tool-lucide-icon"',
      `class="tool-lucide-icon ${className}"`,
    );
  }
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
