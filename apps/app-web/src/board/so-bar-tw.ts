// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/** Tailwind utility bundles for the S/O toolbar, float buttons, precise slider, and angle snap. */

import { SHELL_HIDE_FADE_CLASS, UI_HIDDEN_CLASS } from "../ui/shell-tw";

export const BOARD_TOOLSTRIP_CLASS =
  `board-toolstrip [display:none] [html[data-chrome=dock]_&]:flex [html[data-chrome=dock]_&]:min-h-10 [html[data-chrome=dock]_&]:flex-none [html[data-chrome=dock]_&]:items-center [html[data-chrome=dock]_&]:border-b [html[data-chrome=dock]_&]:border-[var(--ui-line)] [html[data-chrome=dock]_&]:bg-[var(--ui-panel)] [html[data-chrome=dock]_&]:px-2 [[data-layout-edit='1']_&]:pointer-events-none ${UI_HIDDEN_CLASS}`;

export const SO_TOOLBAR_CLASS =
  `so-toolbar relative [display:none] min-h-8 flex-none items-center gap-3 border-b border-[var(--ui-line)] bg-[var(--ui-panel)] px-2.5 py-1 text-[var(--ui-text)] [html[data-chrome=dock]_&]:flex [html[data-chrome=dock]_&]:flex-auto [html[data-chrome=dock]_&]:min-w-0 [html[data-chrome=dock]_&]:border-b-0 [html[data-chrome=dock]_&]:bg-transparent [html[data-chrome=dock]_&]:pl-0 [html[data-chrome=float]_&]:!hidden [html[data-handset='1']_&]:!hidden [&.is-disabled]:pointer-events-none [&.is-disabled]:opacity-40 [&.is-dragging_input]:[transition:none] [[data-layout-edit='1']_&]:pointer-events-none ${SHELL_HIDE_FADE_CLASS}`;
export const SO_FLOAT_CLASS =
  `so-float [display:none] [&.is-disabled]:pointer-events-none [&.is-disabled]:opacity-40 [&.is-dragging_input]:[transition:none] [[data-layout-edit='1']_&]:pointer-events-none [html[data-chrome=float]_&]:static [html[data-chrome=float]_&]:flex [html[data-chrome=float]_&]:flex-none [html[data-chrome=float]_&]:flex-col [html[data-chrome=float]_&]:items-center [html[data-chrome=float]_&]:gap-1.5 [html[data-chrome=float]_&]:w-full [html[data-chrome=float]_&]:border-t [html[data-chrome=float]_&]:border-[var(--ui-line)] [html[data-chrome=float]_&]:px-0 [html[data-chrome=float]_&]:pb-2 [html[data-chrome=float]_&]:pt-1.5 [html[data-handset='1']_&]:static [html[data-handset='1']_&]:flex [html[data-handset='1']_&]:flex-none [html[data-handset='1']_&]:flex-col [html[data-handset='1']_&]:items-center [html[data-handset='1']_&]:gap-1.5 [html[data-handset='1']_&]:w-full [html[data-handset='1']_&]:border-t [html[data-handset='1']_&]:border-[var(--ui-line)] [html[data-handset='1']_&]:px-0 [html[data-handset='1']_&]:pb-2 [html[data-handset='1']_&]:pt-1.5 ${SHELL_HIDE_FADE_CLASS} [html[data-chrome=float][data-toolbar=top]_&]:!hidden`;

export const ANGLE_SNAP_BTN_DESKTOP_CLASS =
  "angle-snap-btn m-[4px_6px_4px_0] inline-flex h-8 w-8 min-h-8 flex-none cursor-pointer items-center justify-center !p-0 !text-[length:var(--ui-font-xs)] aria-pressed:!text-[var(--ui-accent)] [&.is-on]:!text-[var(--ui-accent)] [&.is-unavailable]:!text-[var(--ui-muted)] [&.is-unavailable]:opacity-55 [&.is-unavailable]:!cursor-default [&.is-unavailable:hover]:!bg-[var(--ui-panel-2)] [&.is-unavailable:active]:!shadow-none [&.is-unavailable.is-on]:!text-[var(--ui-muted)] [&[aria-disabled=true]]:!text-[var(--ui-muted)] [&[aria-disabled=true]]:opacity-55 [&[aria-disabled=true]]:!cursor-default [&[aria-disabled=true].is-on]:!text-[var(--ui-muted)]";
export const ANGLE_SNAP_BTN_MOBILE_CLASS =
  "angle-snap-btn inline-flex h-[var(--ui-hit-touch)] w-[var(--ui-hit-touch)] min-h-[var(--ui-hit-touch)] flex-none cursor-pointer items-center justify-center overflow-hidden !rounded-[calc(var(--ui-radius-card)*2)] !p-0 !text-[length:var(--ui-font-xs)] [transition:height_var(--ui-dur-slow)_var(--ui-ease),min-height_var(--ui-dur-slow)_var(--ui-ease),margin-top_var(--ui-dur-slow)_var(--ui-ease),opacity_var(--ui-dur-slow)_var(--ui-ease),border-color_var(--ui-dur-slow)_var(--ui-ease)] motion-reduce:transition-none aria-pressed:!text-[var(--ui-accent)] [&.is-on]:!text-[var(--ui-accent)] [&[hidden]]:!hidden [&.is-rail-collapsed]:pointer-events-none [&.is-rail-collapsed]:h-0 [&.is-rail-collapsed]:min-h-0 [&.is-rail-collapsed]:-mt-1.5 [&.is-rail-collapsed]:opacity-0 [&.is-rail-collapsed]:!border-transparent [html[data-platform=android]_&]:h-12 [html[data-platform=android]_&]:min-h-12 [html[data-platform=android]_&]:w-12 [html[data-platform=harmony]_&]:h-12 [html[data-platform=harmony]_&]:min-h-12 [html[data-platform=harmony]_&]:w-12";
export const ANGLE_SNAP_ICON_DESKTOP_CLASS =
  "angle-snap-icon [&_svg]:!h-[18px] [&_svg]:!w-[18px]";
export const ANGLE_SNAP_ICON_MOBILE_CLASS =
  "angle-snap-icon [&_svg]:!h-[22px] [&_svg]:!w-[22px]";

export const SO_VIRTUAL_CLASS =
  "so-virtual m-0 flex h-[52px] w-10 cursor-ns-resize touch-none flex-col items-center justify-center gap-px border border-[var(--ui-line-strong)] !rounded-[calc(var(--ui-radius-card)*2)] bg-[var(--ui-panel-2)] px-0 py-1 text-[var(--ui-text)]";
export const SO_VIRTUAL_VALUE_CLASS = "so-virtual-value text-[16px] font-[650] leading-none";
export const SO_VIRTUAL_MARK_CLASS =
  "so-virtual-mark text-[11px] font-semibold leading-none text-[var(--ui-muted)]";

export const SO_ROW_CLASS = "so-row flex min-w-0 items-center gap-1.5";
export const SO_LABEL_CLASS =
  "so-label flex-none text-[length:var(--ui-font-xs)] text-[var(--ui-muted)]";
export const SO_NUM_CLASS =
  "so-num m-0 w-12 rounded-[var(--ui-radius-card)] border border-[var(--ui-line)] bg-[var(--ui-panel-2)] px-1 py-0.5 text-[length:var(--ui-font-xs)] tabular-nums text-[var(--ui-text)] [font-family:inherit]";
export const SO_RANGE_CLASS =
  "so-range m-0 h-[22px] w-[120px] cursor-pointer appearance-none bg-transparent p-0 [-webkit-appearance:none] [&::-webkit-slider-runnable-track]:box-border [&::-webkit-slider-runnable-track]:h-2 [&::-webkit-slider-runnable-track]:rounded-[var(--ui-radius-pill)] [&::-webkit-slider-runnable-track]:border [&::-webkit-slider-runnable-track]:border-[var(--ui-line)] [&::-webkit-slider-runnable-track]:[background:linear-gradient(to_right,var(--ui-accent)_var(--slider-pct,0%),var(--ui-panel-3)_var(--slider-pct,0%))] [&::-webkit-slider-thumb]:box-border [&::-webkit-slider-thumb]:-mt-[7px] [&::-webkit-slider-thumb]:h-5 [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:[-webkit-appearance:none] [&::-webkit-slider-thumb]:rounded-[var(--ui-radius-pill)] [&::-webkit-slider-thumb]:border [&::-webkit-slider-thumb]:border-[var(--ui-line-strong)] [&::-webkit-slider-thumb]:bg-[var(--ui-paper)] [&::-webkit-slider-thumb]:shadow-[var(--ui-shadow-1)] [&::-moz-range-track]:box-border [&::-moz-range-track]:h-2 [&::-moz-range-track]:rounded-[var(--ui-radius-pill)] [&::-moz-range-track]:border [&::-moz-range-track]:border-[var(--ui-line)] [&::-moz-range-track]:[background:linear-gradient(to_right,var(--ui-accent)_var(--slider-pct,0%),var(--ui-panel-3)_var(--slider-pct,0%))] [&::-moz-range-thumb]:box-border [&::-moz-range-thumb]:h-5 [&::-moz-range-thumb]:w-3 [&::-moz-range-thumb]:rounded-[var(--ui-radius-pill)] [&::-moz-range-thumb]:border [&::-moz-range-thumb]:border-[var(--ui-line-strong)] [&::-moz-range-thumb]:bg-[var(--ui-paper)] [&::-moz-range-thumb]:shadow-[var(--ui-shadow-1)]";

export const SO_MENU_CLASS = "so-menu relative ml-auto";
export const SO_MENU_BTN_CLASS =
  "so-menu-btn m-0 min-h-7 min-w-7 cursor-pointer border border-[var(--ui-line)] bg-[var(--ui-panel-2)] px-1.5 py-0 text-[var(--ui-text)]";
export const SO_MENU_POP_CLASS =
  "so-menu-pop absolute right-0 top-[calc(100%_+_4px)] z-[var(--ui-z-sheet)] flex min-w-[120px] flex-col gap-1 border border-[var(--ui-line)] bg-[var(--ui-panel)] p-2 shadow-[var(--ui-shadow-2)] [&[hidden]]:hidden";
export const SO_MENU_ITEM_CLASS =
  "so-menu-item flex items-center justify-between gap-2.5 text-[length:var(--ui-font-xs)]";

export const SO_PRECISE_CLASS =
  "so-precise fixed z-[var(--ui-z-sheet)] flex min-w-[220px] items-center gap-2 border border-[var(--ui-line)] bg-[var(--ui-panel)] p-2 text-[var(--ui-text)] shadow-[var(--ui-shadow-2)] [&[hidden]]:hidden [&.is-dragging_input]:[transition:none]";
