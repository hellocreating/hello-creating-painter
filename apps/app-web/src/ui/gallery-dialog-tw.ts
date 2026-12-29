// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/** Tailwind utility bundles for gallery dialogs: canvas size, timelapse, folder, and cover pickers. */

import {
  BTN_SEGMENT_ACTIVE_CLASS,
  BTN_SEGMENT_GROUP_CLASS,
  BTN_SEGMENT_ITEM_CLASS,
  BTN_SM_CLASS,
  BTN_TOGGLE_ACTIVE_CLASS,
  BTN_TOGGLE_CLASS,
  MENU_ITEM_ICON_CLASS,
} from "./button-tw";

export const CANVAS_SIZE_CLASS =
  "canvas-size mb-[var(--ui-space-5)] grid min-h-[min(280px,100%)] flex-auto grid-cols-[152px_minmax(0,1fr)] gap-[var(--ui-space-4)] overflow-y-auto [html[data-chrome=float]_&]:max-[640px]:!grid-cols-1 [html[data-chrome=float]_&]:max-[640px]:!min-h-0 [@media(max-height:520px)]:!mb-[var(--ui-space-3)] [@media(max-height:520px)]:!gap-[var(--ui-space-3)] [@media(max-height:520px)]:!min-h-0";
export const CANVAS_SIZE_NAV_CLASS =
  "canvas-size-nav flex min-w-0 flex-col gap-0.5 overflow-hidden [html[data-chrome=float]_&]:max-[640px]:!flex-row [html[data-chrome=float]_&]:max-[640px]:!items-center [html[data-chrome=float]_&]:max-[640px]:!gap-1.5 [html[data-chrome=float]_&]:max-[640px]:!overflow-x-auto";
export const CANVAS_SIZE_NAV_BTN_CLASS =
  "canvas-size-nav-btn box-border flex w-full cursor-pointer items-center justify-between gap-[var(--ui-space-2)] whitespace-nowrap rounded-[9px] border-0 bg-transparent px-2.5 py-2 text-left text-[13px] font-medium text-[var(--ui-text)] [font-family:inherit] [transition:background_120ms_ease,color_120ms_ease] hover:enabled:bg-[var(--ui-hover)] aria-selected:bg-[color-mix(in_srgb,var(--ui-accent)_16%,transparent)] aria-selected:font-semibold aria-selected:text-[var(--ui-accent)] disabled:cursor-default disabled:text-[var(--ui-muted)] disabled:opacity-60 [html[data-chrome=float]_&]:max-[640px]:!w-auto [html[data-chrome=float]_&]:max-[640px]:!flex-none [html[data-chrome=float]_&]:max-[640px]:!justify-center [html[data-chrome=float]_&]:max-[640px]:!px-3 [html[data-chrome=float]_&]:max-[640px]:!py-1.5 [@media(max-height:520px)]:!px-2.5 [@media(max-height:520px)]:!py-1.5";
export const CANVAS_SIZE_NAV_DIVIDER_CLASS =
  "mt-auto mb-1 pt-2 border-t border-[var(--ui-line)] [html[data-chrome=float]_&]:max-[640px]:!hidden";
export const CANVAS_SIZE_OPEN_FILE_CLASS =
  "canvas-size-open-file box-border flex w-full cursor-pointer items-center justify-start gap-2 whitespace-nowrap rounded-[9px] border-0 bg-[color-mix(in_srgb,var(--ui-panel-3)_68%,transparent)] px-2.5 py-2 text-left text-[13px] font-medium text-[var(--ui-text)] [font-family:inherit] [transition:background_120ms_ease,color_120ms_ease] hover:bg-[var(--ui-panel-3)] [html[data-chrome=float]_&]:max-[640px]:!w-auto [html[data-chrome=float]_&]:max-[640px]:!flex-none [html[data-chrome=float]_&]:max-[640px]:!px-3 [html[data-chrome=float]_&]:max-[640px]:!py-1.5 [@media(max-height:520px)]:!px-2.5 [@media(max-height:520px)]:!py-1.5";
export const CANVAS_SIZE_OPEN_FILE_ICON_CLASS = MENU_ITEM_ICON_CLASS;
export const CANVAS_SIZE_RESERVED_CLASS =
  "mt-[var(--ui-space-3)] [html[data-chrome=float]_&]:max-[640px]:!mt-0 [html[data-chrome=float]_&]:max-[640px]:!ml-1";
export const CANVAS_SIZE_LATER_CLASS = "canvas-size-later text-[length:var(--ui-font-xs,11px)] opacity-80";
export const CANVAS_SIZE_GRID_CLASS =
  "canvas-size-grid grid content-start grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-2.5";
export const CANVAS_SIZE_CARD_CLASS =
  "canvas-size-card relative flex min-h-[88px] cursor-pointer flex-col items-start gap-1 rounded-[10px] border border-transparent bg-[color-mix(in_srgb,var(--ui-panel-2)_92%,transparent)] p-3 text-left text-[var(--ui-text)] [font:inherit] [transition:background_120ms_ease,box-shadow_120ms_ease] hover:bg-[var(--ui-panel-3)] [@media(max-height:520px)]:!min-h-[68px] [@media(max-height:520px)]:!px-2.5 [@media(max-height:520px)]:!py-2";
export const CANVAS_SIZE_CARD_SELECTED_CLASS =
  "!bg-[color-mix(in_srgb,var(--ui-accent)_12%,var(--ui-panel-2))] shadow-[inset_0_0_0_1.5px_var(--ui-accent)]";
export const CANVAS_SIZE_ASPECT_CLASS =
  "canvas-size-aspect absolute right-2.5 top-2.5 grid h-5 w-5 place-items-center text-[var(--ui-muted)] [&_i]:block [&_i]:rounded-[1px] [&_i]:border-[1.5px] [&_i]:border-solid [&_i]:border-current";
export const CANVAS_SIZE_NAME_CLASS = "canvas-size-name [font-weight:650]";
export const CANVAS_SIZE_DETAIL_CLASS =
  "canvas-size-detail text-[length:var(--ui-font-sm)] text-[var(--ui-muted)]";
export const CANVAS_SIZE_CUSTOM_CLASS = "canvas-size-custom flex min-w-0 flex-col items-start gap-3";
export const CANVAS_SIZE_FIELDS_CLASS = "canvas-size-fields flex flex-wrap gap-3";
export const CANVAS_SIZE_FIELD_CLASS =
  "canvas-size-field flex items-center gap-2 text-[length:var(--ui-font-sm)] text-[var(--ui-text)] [&_input]:w-[6.5em] [&_input]:rounded-[9px] [&_input]:border [&_input]:border-[var(--ui-line)] [&_input]:bg-[var(--ui-panel-2)] [&_input]:px-2.5 [&_input]:py-1.5 [&_input]:text-inherit [&_input]:[font:inherit]";
export const CANVAS_SIZE_UNIT_CLASS = "canvas-size-unit text-[var(--ui-muted)]";
export const CANVAS_SIZE_LOCK_CLASS = `canvas-size-lock ${BTN_TOGGLE_CLASS} ${BTN_SM_CLASS} px-3`;
export const CANVAS_SIZE_LOCK_ON_CLASS = BTN_TOGGLE_ACTIVE_CLASS;
export const CANVAS_SIZE_SCALE_CLASS = `canvas-size-scale ${BTN_SEGMENT_ITEM_CLASS}`;
export const CANVAS_SIZE_ON_CLASS = BTN_SEGMENT_ACTIVE_CLASS;
export const CANVAS_SIZE_SWITCHES_CLASS = "canvas-size-switches flex flex-wrap gap-2";
export const CANVAS_SIZE_SCALES_CLASS = `canvas-size-scales ${BTN_SEGMENT_GROUP_CLASS}`;

export const DIALOG_CANVAS_SIZE_CONTENT_CLASS =
  "ui-dialog-canvas-size !w-[min(760px,100%)] !max-h-[calc(100dvh-2*var(--ui-space-5))] !flex !flex-col !box-border [@media(max-height:520px)]:!max-h-[calc(100dvh-2*var(--ui-space-2))] [@media(max-height:520px)]:!px-[var(--ui-space-4)] [@media(max-height:520px)]:!py-[var(--ui-space-3)]";

export const TIMELAPSE_DIALOG_CLASS = "ui-dialog-timelapse w-[min(420px,calc(100vw-32px))]!";
export const TIMELAPSE_RADIO_ROW_CLASS = "timelapse-radio-row flex flex-wrap gap-[var(--ui-space-3)]";
export const TIMELAPSE_RADIO_CLASS =
  "timelapse-radio inline-flex min-h-[var(--ui-hit-touch)] cursor-pointer items-center gap-[var(--ui-space-2)] text-[length:var(--ui-font-md)] text-[var(--ui-text)] [&_input]:m-0 [&[hidden]]:hidden";
export const TIMELAPSE_PREVIEW_CLASS =
  "timelapse-preview mb-0 mt-[var(--ui-space-2)] text-[length:var(--ui-font-sm)] text-[var(--ui-muted)]";

export const FOLDER_LIST_CLASS =
  "ui-folder-list mb-[var(--ui-space-5)] flex max-h-[46vh] flex-col overflow-y-auto rounded-[var(--ui-radius-control)] border border-[var(--ui-line)]";
export const FOLDER_OPTION_CLASS =
  "ui-folder-option flex min-h-[var(--ui-hit-touch)] cursor-pointer items-center gap-[var(--ui-space-3)] px-[var(--ui-space-4)] text-[length:var(--ui-font-sm)] hover:bg-[var(--ui-panel-2)] [&+&]:border-t [&+&]:border-[var(--ui-line)] [&_input]:m-0 [&_input]:h-4 [&_input]:w-4 [&_input]:[accent-color:var(--ui-accent)]";

export const COVER_GRID_CLASS =
  "ui-cover-grid mb-[var(--ui-space-5)] grid max-h-[46vh] grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-[var(--ui-space-3)] overflow-y-auto p-[var(--ui-space-1)]";
export const COVER_CELL_CLASS =
  "ui-cover-cell relative flex cursor-pointer flex-col gap-[var(--ui-space-2)] rounded-[var(--ui-radius-control)] border border-[var(--ui-line)] bg-[var(--ui-panel-2)] p-[var(--ui-space-2)] focus-within:outline focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-[var(--ui-accent)] [&.is-selected]:!border-[var(--ui-accent)] [&.is-selected]:shadow-[inset_0_0_0_1px_var(--ui-accent)] [&.is-selected_.ui-cover-caption]:text-[var(--ui-text)]";
export const COVER_RADIO_CLASS = "ui-cover-radio pointer-events-none absolute m-0 h-px w-px opacity-0";
export const COVER_FRAME_CLASS =
  "ui-cover-frame grid aspect-[4/3] place-items-center overflow-hidden rounded-[calc(var(--ui-radius-control)/2)] bg-[var(--ui-bg)] [&_img]:block [&_img]:h-full [&_img]:w-full [&_img]:object-cover";
export const COVER_PLACEHOLDER_CLASS =
  "ui-cover-placeholder text-[length:var(--ui-font-xs)] text-[var(--ui-muted)]";
export const COVER_CAPTION_CLASS =
  "ui-cover-caption overflow-hidden text-ellipsis whitespace-nowrap text-[length:var(--ui-font-xs)] text-[var(--ui-muted)]";
export const COVER_FOLDER_CLASS =
  "ui-cover-folder overflow-hidden text-ellipsis whitespace-nowrap text-[length:var(--ui-font-xs)] text-[var(--ui-muted)] opacity-75";
