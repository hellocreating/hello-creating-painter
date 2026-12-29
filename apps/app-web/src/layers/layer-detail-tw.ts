// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/** Tailwind utility bundles for the layer properties popover and its Fx subviews. */

import {
  BOARD_POPOVER_ICON_BTN_CLASS,
  BOARD_POPOVER_SURFACE_CLASS,
} from "../ui/popover-surface-tw";

export const LAYER_DETAIL_ROOT_CLASS = `layer-detail fixed z-[var(--ui-z-sheet-float)] flex max-h-[min(82vh,560px)] w-[280px] max-w-[calc(100vw-16px)] flex-col overflow-hidden p-[var(--ui-space-3)] ${BOARD_POPOVER_SURFACE_CLASS}`;
export const LAYER_DETAIL_HEAD_CLASS = "layer-detail-head mb-2 mt-0 flex items-center gap-1.5";
export const LAYER_DETAIL_BACK_CLASS =
  "layer-detail-back inline-flex min-w-0 flex-1 cursor-pointer items-center gap-1 border-0 bg-transparent py-[2px] pl-0 pr-1 text-[length:var(--ui-font-md)] font-bold text-[var(--ui-text)] hover:text-[var(--ui-accent-strong)]";
export const LAYER_DETAIL_NAME_CLASS =
  "layer-detail-name inline-flex min-w-0 flex-1 cursor-text items-center gap-[5px] border-0 bg-transparent p-0 text-left text-[length:var(--ui-font-md)] font-bold text-inherit hover:text-[var(--ui-accent-strong)]";
export const LAYER_DETAIL_DISMISS_CLASS = `layer-detail-dismiss ${BOARD_POPOVER_ICON_BTN_CLASS}`;
export const LAYER_DETAIL_GRID_CLASS = "layer-detail-grid mb-2 mt-0 grid grid-cols-4 gap-1";
export const LAYER_DETAIL_ACTION_CLASS =
  "layer-detail-action flex min-h-12 cursor-pointer flex-col items-center justify-center gap-1 rounded-[9px] border border-transparent bg-[var(--ui-panel-2)] px-0.5 py-1.5 text-[length:var(--ui-font-xs)] leading-[1.1] text-[var(--ui-text)] [transition:background_120ms_ease,border-color_120ms_ease] hover:enabled:border-[var(--ui-line-strong)] hover:enabled:bg-[var(--ui-panel-3)] disabled:cursor-not-allowed disabled:opacity-[0.34]";
export const LAYER_DETAIL_ACTION_ACTIVE_CLASS =
  "!border-[var(--ui-accent-line)] !bg-[var(--ui-accent-weak)] !text-[var(--ui-accent-strong)]";
export const LAYER_DETAIL_ACTION_DANGER_CLASS =
  "hover:enabled:!border-[var(--ui-danger)] hover:enabled:!bg-[var(--ui-danger-weak)] hover:enabled:!text-[var(--ui-danger)]";
export const LAYER_DETAIL_PILL_CLASS =
  "layer-detail-pill inline-flex h-[26px] cursor-pointer items-center gap-[3px] rounded-[7px] border border-[var(--ui-line)] bg-[var(--ui-panel-2)] px-[7px] py-0 text-[length:var(--ui-font-xs)] text-[var(--ui-text)] hover:enabled:bg-[var(--ui-panel-3)] disabled:cursor-not-allowed disabled:opacity-[0.34]";
export const LAYER_DETAIL_PILL_ACTIVE_CLASS =
  "!border-[var(--ui-accent-line)] !bg-[var(--ui-accent-weak)] !text-[var(--ui-accent-strong)]";
export const LAYER_DETAIL_DIVIDER_CLASS = "layer-detail-divider mx-0 mb-2 mt-0.5 h-px bg-[var(--ui-line)]";
export const LAYER_DETAIL_OPACITY_BLOCK_CLASS =
  "layer-detail-opacity-block mb-2 mt-0 flex flex-col gap-1 text-[length:var(--ui-font-xs)]";
export const LAYER_DETAIL_OPACITY_TOP_CLASS =
  "layer-detail-opacity-top flex items-center justify-between text-[var(--ui-muted)]";
export const LAYER_DETAIL_SLIDER_CLASS =
  "layer-detail-slider m-0 w-full [accent-color:var(--ui-accent)] [html[data-chrome=float]_&]:h-11 [html[data-chrome=float]_&]:[touch-action:none]";
export const LAYER_DETAIL_ROWS_CLASS = "layer-detail-rows flex flex-col gap-1";
export const LAYER_DETAIL_ROW_CLASS =
  "layer-detail-row flex min-h-[34px] [@media(pointer:coarse)]:min-h-[40px] cursor-pointer items-center justify-between gap-2 rounded-[9px] border border-[var(--ui-line)] bg-[var(--ui-panel-2)] px-2.5 py-0 text-[length:var(--ui-font-sm)] text-[var(--ui-text)] hover:enabled:border-[var(--ui-line-strong)] hover:enabled:bg-[var(--ui-panel-3)] disabled:cursor-not-allowed disabled:opacity-[0.4]";
export const LAYER_DETAIL_STATIC_ROW_CLASS =
  "layer-detail-row layer-detail-static-row flex min-h-[34px] [@media(pointer:coarse)]:min-h-[40px] cursor-pointer items-center justify-between gap-[var(--ui-space-2)] rounded-[9px] border border-[var(--ui-line)] bg-[var(--ui-panel-2)] px-2 py-1.5 text-[length:var(--ui-font-xs)] text-[var(--ui-text)] hover:border-[var(--ui-line-strong)] hover:bg-[var(--ui-panel-3)]";
export const LAYER_DETAIL_ROW_SIDE_CLASS = "inline-flex min-w-0 items-center gap-1.5";
export const LAYER_DETAIL_ROW_VAL_CLASS =
  "layer-detail-row-val whitespace-nowrap text-[length:var(--ui-font-xs)] text-[var(--ui-muted)]";
export const LAYER_DETAIL_ROW_ICON_CLASS = "h-[15px] w-[15px] text-[var(--ui-muted)]";
export const LAYER_DETAIL_EDIT_ICON_CLASS = "h-[13px] w-[13px]";
export const LAYER_DETAIL_CLOSE_ICON_CLASS = "h-[15px] w-[15px]";
export const LAYER_DETAIL_ACTION_ICON_CLASS = "h-[18px] w-[18px]";
export const LAYER_DETAIL_PILL_ICON_CLASS = "h-[13px] w-[13px]";
export const LAYER_DETAIL_SUBLIST_CLASS =
  "layer-detail-sublist flex max-h-[360px] flex-col gap-0.5 overflow-y-auto pr-0.5";
export const LAYER_BLEND_GROUP_CLASS =
  "layer-blend-group mb-1.5 flex flex-col gap-px border-b border-[var(--ui-line)] pb-1.5 last:mb-0 last:border-b-0 last:pb-0";
export const LAYER_BLEND_GROUP_TITLE_CLASS =
  "layer-blend-group-title px-1.5 pb-1 pt-0.5 text-[length:var(--ui-font-xs)] font-semibold text-[var(--ui-muted)]";
export const LAYER_SUB_ITEM_CLASS =
  "layer-sub-item flex min-h-8 cursor-pointer items-center justify-between border border-transparent bg-transparent px-2 py-0 text-left text-[length:var(--ui-font-sm)] text-[var(--ui-text)] hover:bg-[var(--ui-panel-2)]";
export const LAYER_SUB_ITEM_SELECTED_CLASS =
  "!border-[var(--ui-accent-line)] !bg-[var(--ui-accent-weak)] !text-[var(--ui-accent-strong)]";
export const LAYER_FX_TABS_CLASS = "layer-fx-tabs mb-2.5 mt-0 grid grid-cols-4 gap-[3px]";
export const LAYER_FX_TAB_CLASS =
  "layer-fx-tab h-7 cursor-pointer border border-[var(--ui-line)] bg-[var(--ui-panel-2)] px-1 py-0 text-[length:var(--ui-font-xs)] text-[var(--ui-muted)]";
export const LAYER_FX_TAB_ACTIVE_CLASS =
  "!border-[var(--ui-accent-line)] !bg-[var(--ui-accent-weak)] !font-semibold !text-[var(--ui-accent-strong)]";
export const LAYER_FX_BODY_CLASS = "layer-fx-body mb-3 mt-0 flex flex-col gap-2.5";
export const LAYER_FX_CONTROL_CLASS = "layer-fx-control flex flex-col gap-1 text-[length:var(--ui-font-xs)]";
export const LAYER_FX_MODE_ROW_CLASS = "layer-fx-mode-row grid grid-cols-2 gap-1";
export const LAYER_FX_MODE_BTN_CLASS =
  "layer-fx-mode-btn h-7 cursor-pointer border border-[var(--ui-line)] bg-[var(--ui-panel-2)] text-[length:var(--ui-font-xs)] text-[var(--ui-text)]";
export const LAYER_FX_MODE_BTN_ACTIVE_CLASS =
  "!border-[var(--ui-accent-line)] !bg-[var(--ui-accent-weak)] !text-[var(--ui-accent-strong)]";
export const LAYER_FX_SWATCHES_CLASS = "layer-fx-swatches flex items-center gap-1.5";
export const LAYER_FX_SWATCH_LABEL_CLASS =
  "layer-fx-swatch-label mr-auto text-[length:var(--ui-font-xs)] text-[var(--ui-muted)]";
export const LAYER_FX_SWATCH_CLASS =
  "layer-fx-swatch h-5 w-5 cursor-pointer border border-[var(--ui-line-control)] p-0";
export const LAYER_FX_SWATCH_ACTIVE_CLASS = "outline outline-2 outline-offset-1 outline-[var(--ui-accent)]";
export const LAYER_FX_FOOTER_CLASS =
  "layer-fx-footer grid grid-cols-[1fr_1fr_1.2fr] gap-1.5 border-t border-[var(--ui-line)] pt-2";
export const LAYER_FX_BTN_CLASS =
  "layer-fx-btn h-[30px] cursor-pointer border border-[var(--ui-line)] bg-[var(--ui-panel-2)] text-[length:var(--ui-font-sm)] text-[var(--ui-text)] hover:bg-[var(--ui-panel-3)]";
export const LAYER_FX_BTN_PRIMARY_CLASS =
  "!border-[var(--ui-accent)] !bg-[var(--ui-accent)] !font-semibold !text-[var(--ui-on-accent)]";
