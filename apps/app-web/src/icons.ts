// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2013-2023 Cole Bemis
// SPDX-FileCopyrightText: Lucide Contributors
//
// SPDX-License-Identifier: MPL-2.0 AND ISC AND MIT

/**
 * Tool / chrome icons.
 *
 * Prefer **inline Lucide SVG** (ISC). Do not render Material ligature names:
 * a missing font subset paints the name as text (screen_rotation, chevron_right).
 * `iconHtml` / `setIcon` are the only way to put an icon in the UI.
 */

/**
 * Builds an inline Lucide-style stroke SVG (currentColor) for tool rail / popup.
 * Paths are from Lucide (ISC); keep viewBox 0 0 24 24.
 */
const ICON_SPAN_CLASS =
  "inline-flex items-center justify-center !leading-[0] align-middle [&_svg]:block [&_svg]:h-[22px] [&_svg]:w-[22px]";

function lucideSvgHtml(paths: string, className = ""): string {
  const cls = ["tool-lucide-icon", ICON_SPAN_CLASS, className].filter(Boolean).join(" ");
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

/** Lucide droplet — watercolor / wet blender. */
export const SVG_DROPLET = lucideSvgHtml(
  `<path d="M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5C6 11.1 5 13 5 15a7 7 0 0 0 7 7z"/>`,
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

/** Lucide pen — pointed nib, for the default round brush (圆头笔). */
export const SVG_PEN = lucideSvgHtml(
  `<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/>`,
);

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

/** Lucide chevron-up — collapse / expand_less (was missing from the font subset). */
export const SVG_CHEVRON_UP = lucideSvgHtml(`<path d="m18 15-6-6-6 6"/>`);

/** Lucide chevron-down — expand_more / arrow_drop_down caret. */
export const SVG_CHEVRON_DOWN = lucideSvgHtml(`<path d="m6 9 6 6 6-6"/>`);

/** Lucide chevron-left / chevron-right for dock collapse. */
export const SVG_CHEVRON_LEFT = lucideSvgHtml(`<path d="m15 18-6-6 6-6"/>`);
export const SVG_CHEVRON_RIGHT = lucideSvgHtml(`<path d="m9 18 6-6-6-6"/>`);

/** Lucide arrow-down for mobile palette close. */
export const SVG_ARROW_DOWN = lucideSvgHtml(
  `<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>`,
);

/** Lucide arrow-left for back. */
export const SVG_ARROW_LEFT = lucideSvgHtml(
  `<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>`,
);

/** Lucide plus. */
export const SVG_PLUS = lucideSvgHtml(`<path d="M5 12h14"/><path d="M12 5v14"/>`);

/** Lucide x (close). */
export const SVG_X = lucideSvgHtml(`<path d="M18 6 6 18"/><path d="m6 6 12 12"/>`);

/** Lucide layout-grid for the chrome shelf button (Material apps). */
export const SVG_APPS = lucideSvgHtml(
  `<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>`,
);

/** Lucide folder. */
export const SVG_FOLDER = lucideSvgHtml(
  `<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9l-.81-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>`,
);

/** Lucide folder-plus for new layer group. */
export const SVG_FOLDER_PLUS = lucideSvgHtml(
  `<path d="M12 10v6"/><path d="M9 13h6"/><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9l-.81-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>`,
);

/** Lucide lock. */
export const SVG_LOCK = lucideSvgHtml(
  `<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>`,
);

/** Lucide contrast (half-filled circle). */
export const SVG_CONTRAST = lucideSvgHtml(
  `<circle cx="12" cy="12" r="10"/><path d="M12 18a6 6 0 0 0 0-12v12z"/>`,
);

/** Lucide download / upload. */
export const SVG_DOWNLOAD = lucideSvgHtml(
  `<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>`,
);
export const SVG_UPLOAD = lucideSvgHtml(
  `<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" x2="12" y1="3" y2="15"/>`,
);

/** Lucide undo-2 / redo-2. */
export const SVG_UNDO = lucideSvgHtml(
  `<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11"/>`,
);
export const SVG_REDO = lucideSvgHtml(
  `<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5A5.5 5.5 0 0 0 4 14.5A5.5 5.5 0 0 0 9.5 20H13"/>`,
);

/** Lucide settings (gear). */
/** Lucide wrench: mobile actions between layers and the overflow menu. */
export const SVG_WRENCH = lucideSvgHtml(
  `<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>`,
);

/** Lucide menu: three bars for the corner overflow fold. */
export const SVG_MENU = lucideSvgHtml(
  `<path d="M4 6h16"/><path d="M4 12h16"/><path d="M4 18h16"/>`,
);

export const SVG_SETTINGS = lucideSvgHtml(
  `<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>`,
);

/** Lucide save (floppy). */
export const SVG_SAVE = lucideSvgHtml(
  `<path d="M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7"/><path d="M7 3v4a1 1 0 0 0 1 1h7"/>`,
);

/** Lucide sliders-horizontal (tune). */
export const SVG_TUNE = lucideSvgHtml(
  `<line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/>`,
);

/** Lucide clock: the animation shelf button that shows the frame sequence. */
export const SVG_ANIMATION = lucideSvgHtml(
  `<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>`,
);

/** Lucide film for timelapse. */
export const SVG_MOVIE = lucideSvgHtml(
  `<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M7 3v18"/><path d="M3 7.5h4"/><path d="M3 12h18"/><path d="M3 16.5h4"/><path d="M17 3v18"/><path d="M17 7.5h4"/><path d="M17 16.5h4"/>`,
);

/** Lucide maximize / minimize for fullscreen toggles. */
export const SVG_FULLSCREEN = lucideSvgHtml(
  `<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>`,
);
export const SVG_FULLSCREEN_EXIT = lucideSvgHtml(
  `<path d="M8 3v3a2 2 0 0 1-2 2H3"/><path d="M21 8h-3a2 2 0 0 1-2-2V3"/><path d="M3 16h3a2 2 0 0 1 2 2v3"/><path d="M16 21v-3a2 2 0 0 1 2-2h3"/>`,
);

/** Lucide arrow-left-right for FG/BG swap. */
export const SVG_SWAP = lucideSvgHtml(
  `<path d="M8 3 4 7l4 4"/><path d="M4 7h16"/><path d="m16 21 4-4-4-4"/><path d="M20 17H4"/>`,
);

/** Lucide sun / moon for theme. */
export const SVG_SUN = lucideSvgHtml(
  `<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>`,
);
export const SVG_MOON = lucideSvgHtml(
  `<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>`,
);

/** Lucide history (clear recent). */
export const SVG_HISTORY = lucideSvgHtml(
  `<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>`,
);

/** Lucide list-checks (select mode). */
export const SVG_CHECKLIST = lucideSvgHtml(
  `<path d="m3 17 2 2 4-4"/><path d="m3 7 2 2 4-4"/><path d="M13 6h8"/><path d="M13 12h8"/><path d="M13 18h8"/>`,
);

/** Lucide trash / trash-2. */
export const SVG_TRASH = lucideSvgHtml(
  `<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>`,
);
export const SVG_TRASH_FOREVER = lucideSvgHtml(
  `<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="10" x2="14" y1="11" y2="17"/><line x1="14" x2="10" y1="11" y2="17"/>`,
);

/** Lucide image. */
export const SVG_IMAGE = lucideSvgHtml(
  `<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>`,
);

/** Lucide folder-input (move to…). */
export const SVG_FOLDER_MOVE = lucideSvgHtml(
  `<path d="M2 9V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-1"/><path d="M2 13h10"/><path d="m9 16 3-3-3-3"/>`,
);

/** Lucide archive-restore. */
export const SVG_RESTORE = lucideSvgHtml(
  `<rect width="20" height="5" x="2" y="3" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"/><path d="m9.5 17 5-5"/><path d="M9.5 12H15v5.5"/>`,
);

/** Canvas settings: Lucide rotate-cw. */
const SVG_ROTATE = lucideSvgHtml(
  `<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/>`,
);
/** Layer eye on. */
const SVG_EYE = lucideSvgHtml(
  `<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>`,
);
/** Layer eye off. */
const SVG_EYE_OFF = lucideSvgHtml(
  `<path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49"/><path d="M14.084 14.158a3 3 0 0 1-4.242-4.242"/><path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143"/><path d="m2 2 20 20"/>`,
);
const SVG_CHECK_CIRCLE = lucideSvgHtml(`<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>`);
const SVG_CIRCLE = lucideSvgHtml(`<circle cx="12" cy="12" r="10"/>`);
const SVG_ARROW_UP = lucideSvgHtml(`<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>`);
const SVG_MERGE = lucideSvgHtml(
  `<path d="m8 6 4-4 4 4"/><path d="M12 2v10.3a4 4 0 0 1-1.172 2.872L4 22"/><path d="m20 22-5-5"/>`,
);
const SVG_LAYERS_CLEAR = lucideSvgHtml(
  `<path d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/><path d="m2 2 20 20"/>`,
);
const SVG_FOLDER_OFF = lucideSvgHtml(
  `<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/><path d="m2 2 20 20"/>`,
);
const SVG_INFO = lucideSvgHtml(`<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>`);
const SVG_WARNING = lucideSvgHtml(
  `<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>`,
);
const SVG_ERROR = lucideSvgHtml(`<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/>`);
const SVG_INVERT = lucideSvgHtml(
  `<circle cx="12" cy="12" r="10"/><path d="M12 2a10 10 0 0 1 0 20Z" fill="currentColor" stroke="none"/>`,
);
/** Lucide copy — two stacked rounded squares. */
const SVG_COPY = lucideSvgHtml(
  `<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>`,
);
/** Lucide scissors — blades crossing between two finger rings. */
const SVG_SCISSORS = lucideSvgHtml(
  `<circle cx="6" cy="6" r="3"/><path d="M8.12 8.12 12 12"/><path d="M20 4 8.12 15.88"/><circle cx="6" cy="18" r="3"/><path d="M14.8 14.8 20 20"/>`,
);
/** Lucide clipboard-paste — clipboard with an arrow into the page. */
const SVG_CLIPBOARD_PASTE = lucideSvgHtml(
  `<path d="M12 14h8"/><path d="M16 4h2a2 2 0 0 1 2 2v2.37"/><path d="m17 17 3-3-3-3"/><path d="M8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-.37"/><rect x="8" y="2" width="8" height="4" rx="1"/>`,
);
const SVG_DESELECT = lucideSvgHtml(
  `<path d="M5 3a2 2 0 0 0-2 2"/><path d="M19 3a2 2 0 0 1 2 2"/><path d="M21 19a2 2 0 0 1-2 2"/><path d="M5 21a2 2 0 0 1-2-2"/><path d="M9 3h1"/><path d="M9 21h1"/><path d="M14 3h1"/><path d="M14 21h1"/><path d="M3 9v1"/><path d="M21 9v1"/><path d="M3 14v1"/><path d="M21 14v1"/>`,
);
const SVG_BAN = lucideSvgHtml(`<circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/>`);
const SVG_REFRESH = lucideSvgHtml(
  `<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>`,
);
const SVG_GRADIENT = lucideSvgHtml(`<circle cx="9" cy="9" r="7"/><circle cx="15" cy="15" r="7"/>`);
/** Shown when a name was never mapped. A blank circle, never the raw name. */
const SVG_ICON_MISSING = lucideSvgHtml(`<circle cx="12" cy="12" r="8"/>`);

const MATERIAL_SVG: Record<string, string> = {
  crop_free: SVG_SELECT_RECT,
  grid_on:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18M15 3v18M3 9h18M3 15h18"/></svg>',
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
  expand_less: SVG_CHEVRON_UP,
  expand_more: SVG_CHEVRON_DOWN,
  arrow_drop_down: SVG_CHEVRON_DOWN,
  arrow_downward: SVG_ARROW_DOWN,
  arrow_back: SVG_ARROW_LEFT,
  chevron_left: SVG_CHEVRON_LEFT,
  chevron_right: SVG_CHEVRON_RIGHT,
  apps: SVG_APPS,
  add: SVG_PLUS,
  close: SVG_X,
  folder: SVG_FOLDER,
  create_new_folder: SVG_FOLDER_PLUS,
  lock: SVG_LOCK,
  contrast: SVG_CONTRAST,
  download: SVG_DOWNLOAD,
  upload: SVG_UPLOAD,
  undo: SVG_UNDO,
  redo: SVG_REDO,
  wrench: SVG_WRENCH,
  menu: SVG_MENU,
  settings: SVG_SETTINGS,
  settings_applications: SVG_SETTINGS,
  save: SVG_SAVE,
  tune: SVG_TUNE,
  animation: SVG_ANIMATION,
  movie: SVG_MOVIE,
  fullscreen: SVG_FULLSCREEN,
  fullscreen_exit: SVG_FULLSCREEN_EXIT,
  swap_horiz: SVG_SWAP,
  screen_rotation: SVG_ROTATE,
  visibility: SVG_EYE,
  visibility_off: SVG_EYE_OFF,
  check_circle: SVG_CHECK_CIRCLE,
  circle: SVG_CIRCLE,
  arrow_upward: SVG_ARROW_UP,
  merge_type: SVG_MERGE,
  layers_clear: SVG_LAYERS_CLEAR,
  folder_off: SVG_FOLDER_OFF,
  info: SVG_INFO,
  warning: SVG_WARNING,
  error: SVG_ERROR,
  invert_colors: SVG_INVERT,
  deselect: SVG_DESELECT,
  selection_copy: SVG_COPY,
  selection_cut: SVG_SCISSORS,
  selection_paste: SVG_CLIPBOARD_PASTE,
  selection_lasso: SVG_LASSO,
  block: SVG_BAN,
  refresh: SVG_REFRESH,
  gradient: SVG_GRADIENT,
  light_mode: SVG_SUN,
  dark_mode: SVG_MOON,
  history: SVG_HISTORY,
  checklist: SVG_CHECKLIST,
  delete: SVG_TRASH,
  delete_forever: SVG_TRASH_FOREVER,
  image: SVG_IMAGE,
  drive_file_move: SVG_FOLDER_MOVE,
  restore_from_trash: SVG_RESTORE,
  lock_open: lucideSvgHtml(
    `<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/>`,
  ),
  content_copy: lucideSvgHtml(
    `<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>`,
  ),
  flip_horizontal: lucideSvgHtml(
    `<path d="M8 3H5a2 2 0 0 0-2 2v14c0 1.1.9 2 2 2h3"/><path d="M16 3h3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-3"/><path d="M12 20v2"/><path d="M12 14v2"/><path d="M12 8v2"/><path d="M12 2v2"/>`,
  ),
  flip_vertical: lucideSvgHtml(
    `<path d="M21 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v3"/><path d="M21 16v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-3"/><path d="M4 12H2"/><path d="M10 12H8"/><path d="M16 12h-2"/><path d="M22 12h-2"/>`,
  ),
  alpha_lock: lucideSvgHtml(
    `<rect width="18" height="18" x="3" y="3" rx="2"/><rect width="6" height="6" x="3" y="3" fill="currentColor" stroke="none"/><rect width="6" height="6" x="15" y="3" fill="currentColor" stroke="none"/><rect width="6" height="6" x="9" y="9" fill="currentColor" stroke="none"/><rect width="6" height="6" x="3" y="15" fill="currentColor" stroke="none"/><rect width="6" height="6" x="15" y="15" fill="currentColor" stroke="none"/>`,
  ),
  clipping_mask: lucideSvgHtml(
    `<polyline points="15 10 20 15 15 20"/><path d="M4 4v7a4 4 0 0 0 4 4h12"/>`,
  ),
  reference_layer: lucideSvgHtml(
    `<path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/>`,
  ),
  select_alpha: SVG_SELECT_RECT,
  /** Lucide square — replace the selection with a new one. */
  selection_replace: lucideSvgHtml(`<rect width="18" height="18" x="3" y="3" rx="2"/>`),
  /** Lucide squares-unite — add the next gesture to the selection. */
  selection_add: lucideSvgHtml(
    `<path d="M4 16a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v3a1 1 0 0 0 1 1h3a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2v-3a1 1 0 0 0-1-1z"/>`,
  ),
  /** Lucide squares-subtract — remove the next gesture from the selection. */
  selection_subtract: lucideSvgHtml(
    `<path d="M10 22a2 2 0 0 1-2-2"/><path d="M16 22h-2"/><path d="M16 4a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h3a1 1 0 0 0 1-1v-5a2 2 0 0 1 2-2h5a1 1 0 0 0 1-1z"/><path d="M20 8a2 2 0 0 1 2 2"/><path d="M22 14v2"/><path d="M22 20a2 2 0 0 1-2 2"/>`,
  ),
  /** Lucide squares-intersect — keep only the overlap with the next gesture. */
  selection_intersect: lucideSvgHtml(
    `<path d="M10 22a2 2 0 0 1-2-2"/><path d="M14 2a2 2 0 0 1 2 2"/><path d="M16 22h-2"/><path d="M2 10V8"/><path d="M2 4a2 2 0 0 1 2-2"/><path d="M20 8a2 2 0 0 1 2 2"/><path d="M22 14v2"/><path d="M22 20a2 2 0 0 1-2 2"/><path d="M4 16a2 2 0 0 1-2-2"/><path d="M8 10a2 2 0 0 1 2-2h5a1 1 0 0 1 1 1v5a2 2 0 0 1-2 2H9a1 1 0 0 1-1-1z"/><path d="M8 2h2"/>`,
  ),
  fill_layer: SVG_PAINT_BUCKET,
  stamp_visible: lucideSvgHtml(
    `<path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/><path d="M12 12v6"/><path d="M9 15h6"/>`,
  ),
  delete_hidden: lucideSvgHtml(
    `<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="2" x2="22" y1="2" y2="22"/>`,
  ),
  sparkles: lucideSvgHtml(
    `<path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/><path d="M5 3v4"/><path d="M19 17v4"/><path d="M3 5h4"/><path d="M17 19h4"/>`,
  ),
  check: lucideSvgHtml(`<path d="M20 6 9 17l-5-5"/>`),
  edit: lucideSvgHtml(
    `<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>`,
  ),
  tag: lucideSvgHtml(
    `<rect width="18" height="18" x="3" y="3" rx="3"/>`,
  ),
  keyboard: lucideSvgHtml(
    `<rect width="20" height="16" x="2" y="4" rx="2"/><path d="M6 8h.001"/><path d="M10 8h.001"/><path d="M14 8h.001"/><path d="M18 8h.001"/><path d="M8 12h.001"/><path d="M12 12h.001"/><path d="M16 12h.001"/><path d="M7 16h10"/>`,
  ),
  spray_can: SVG_SPRAY_CAN,
  droplet: SVG_DROPLET,
  /** Droplet over one sheet — fill / wand sampling the current layer only. */
  sample_layer: lucideSvgHtml(
    `<path d="M12 2.5c.4 2.2 1.8 3.6 3.2 4.8 1.2 1 1.8 2.2 1.8 3.5A5 5 0 0 1 12 15.8 5 5 0 0 1 7 10.8c0-1.3.6-2.5 1.8-3.5C10.2 6.1 11.6 4.7 12 2.5Z"/><path d="m3 18 9 4 9-4"/>`,
  ),
  /** Droplet over a stack — fill / wand sampling every visible layer. */
  sample_layers: lucideSvgHtml(
    `<path d="M12 2.5c.4 2.2 1.8 3.6 3.2 4.8 1.2 1 1.8 2.2 1.8 3.5A5 5 0 0 1 12 15.8 5 5 0 0 1 7 10.8c0-1.3.6-2.5 1.8-3.5C10.2 6.1 11.6 4.7 12 2.5Z"/><path d="m3 16 9 4 9-4"/><path d="m3 19.5 9 4 9-4"/>`,
  ),
  star: lucideSvgHtml(
    `<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>`,
  ),
  star_filled: lucideSvgHtml(
    `<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" fill="currentColor"/>`,
  ),
  grip_vertical: lucideSvgHtml(
    `<circle cx="9" cy="12" r="1"/><circle cx="9" cy="5" r="1"/><circle cx="9" cy="19" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="15" cy="5" r="1"/><circle cx="15" cy="19" r="1"/>`,
  ),
  /** A single freehand pen mark — hold-to-shape acts on the stroke just drawn. */
  quick_shape: lucideSvgHtml(
    `<path d="M4.2 16.8c1.4-6.6 3.6-9.4 6.1-7.6 2.2 1.6.6 6.4 3.2 7.2 2 .6 3.6-1.8 5.3-5.2"/>`,
  ),
};

/** Re-applies the caller's class onto a prebuilt Lucide span. */
function withIconClass(svgHtml: string, className: string): string {
  if (!className) return svgHtml;
  return svgHtml.replace(/class="([^"]*)"/, `class="$1 ${className}"`);
}

/**
 * Icon HTML for chrome / tools. Always an inline SVG.
 * An unknown name draws a placeholder circle instead of the ligature text.
 */
export function iconHtml(name: string, className = ""): string {
  const svg = MATERIAL_SVG[name] ?? SVG_ICON_MISSING;
  return withIconClass(svg, className);
}

/**
 * Replaces `el`'s contents with the SVG for `name`.
 * Use this from imperative UI instead of assigning the icon name to textContent.
 */
export function setIcon(el: HTMLElement, name: string): void {
  const holder = document.createElement("span");
  holder.innerHTML = iconHtml(name);
  const icon = holder.firstElementChild;
  el.replaceChildren(...(icon ? [...icon.childNodes] : []));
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
    return `<span class="tool-shape-icon ${ICON_SPAN_CLASS} ${className}" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="22" height="22"><rect x="5" y="5" width="14" height="14" fill="currentColor"/></svg>
    </span>`;
  }
  if (meta.shapeIcon === "ellipse") {
    return `<span class="tool-shape-icon ${ICON_SPAN_CLASS} ${className}" aria-hidden="true">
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
