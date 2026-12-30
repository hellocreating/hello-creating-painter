// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/** Tailwind utility bundles for the selection tool bar, shape-fill bar, and tolerance bar. */

import { PAINT_DODGE_CLASS, SHELL_HIDE_FADE_CLASS } from "../ui/shell-tw";

export const SELECTION_TOOL_BAR_CLASS =
  `selection-tool-bar absolute top-[calc(36px_+_8px)] right-2 z-[var(--ui-z-sheet)] m-0 flex h-9 items-center gap-1 rounded-[8px] border border-[var(--ui-line-strong)] bg-[var(--ui-panel-glass)] px-1.5 py-0 text-[12px] text-[var(--ui-text)] shadow-[var(--ui-shadow-2)] backdrop-blur-[var(--ui-glass-blur)] backdrop-saturate-[140%] select-none max-[640px]:!top-[calc(36px_+_8px_+_36px_+_8px)] max-[640px]:right-2 [html[data-chrome=float]_&]:right-[calc(8px_+_var(--float-puck-w)_+_8px)] [html[data-chrome=float]_&]:h-[46px] [html[data-chrome=float]_&]:max-[640px]:!top-[calc(36px_+_8px_+_46px_+_8px)] [html[data-chrome=float]_&]:max-[640px]:!right-2 [html[data-chrome=float]_&]:max-[640px]:h-[46px] ${SHELL_HIDE_FADE_CLASS}`;
export const SELECTION_MODE_GROUP_CLASS = "selection-mode-group flex items-center gap-0.5";
export const SELECTION_MODE_BTN_CLASS =
  "selection-mode-btn inline-flex h-[28px] w-[28px] cursor-pointer items-center justify-center whitespace-nowrap border-0 !rounded-[8px] bg-transparent p-0 text-[12px] text-[var(--ui-muted)] [transition:background_120ms_ease,color_120ms_ease] hover:bg-[var(--ui-hover)] hover:text-[var(--ui-text)] [&_svg]:!h-4 [&_svg]:!w-4 [&.is-active]:!bg-[color-mix(in_srgb,var(--ui-accent)_16%,transparent)] [&.is-active]:!text-[var(--ui-accent)]";
export const SELECTION_TOOL_CMD_CLASS =
  "selection-tool-cmd inline-flex h-[28px] cursor-pointer items-center justify-center whitespace-nowrap border-0 !rounded-[8px] bg-transparent px-2.5 py-0 text-[12px] font-medium text-inherit [transition:background_120ms_ease,color_120ms_ease] hover:bg-[var(--ui-hover)] active:bg-[var(--ui-panel-3)]";
export const SELECTION_TOOL_SEP_CLASS = "selection-tool-sep h-[18px] w-px bg-[var(--ui-line)]";

export const FILLED_BAR_CLASS =
  `filled-bar absolute top-[calc(36px_+_8px)] right-2 z-[var(--ui-z-sheet)] m-0 [display:none] h-9 cursor-pointer items-center gap-2 rounded-[8px] border border-[var(--ui-line-strong)] bg-[var(--ui-panel-glass)] px-2.5 py-0 text-[13px] whitespace-nowrap text-[var(--ui-text)] shadow-[var(--ui-shadow-2)] backdrop-blur-[var(--ui-glass-blur)] backdrop-saturate-[140%] select-none [&.is-on]:flex max-[640px]:!top-[calc(36px_+_8px_+_36px_+_8px)] max-[640px]:right-2 [html[data-chrome=float]_&]:right-[calc(8px_+_var(--float-puck-w)_+_8px)] [html[data-chrome=float]_&]:h-[46px] [html[data-chrome=float]_&]:max-[640px]:!top-[calc(36px_+_8px_+_46px_+_8px)] [html[data-chrome=float]_&]:max-[640px]:!right-2 [html[data-chrome=float]_&]:max-[640px]:h-[46px] ${SHELL_HIDE_FADE_CLASS} ${PAINT_DODGE_CLASS}`;

export const TOLERANCE_BAR_CLASS =
  `tolerance-bar absolute top-[calc(36px_+_8px)] right-2 z-[var(--ui-z-sheet)] m-0 [display:none] h-9 items-center gap-2 rounded-[8px] border border-[var(--ui-line-strong)] bg-[var(--ui-panel-glass)] px-2.5 py-0 text-[13px] text-[var(--ui-text)] shadow-[var(--ui-shadow-2)] backdrop-blur-[var(--ui-glass-blur)] backdrop-saturate-[140%] select-none [&.is-on]:flex [html[data-chrome=dock]_&]:left-1/2 [html[data-chrome=dock]_&]:right-auto [html[data-chrome=dock]_&]:w-max [html[data-chrome=dock]_&]:-translate-x-1/2 [html[data-chrome=dock]_&.is-collapsed]:left-auto [html[data-chrome=dock]_&.is-collapsed]:right-2 [html[data-chrome=dock]_&.is-collapsed]:w-max [html[data-chrome=dock]_&.is-collapsed]:translate-x-0 [html[data-chrome=float]_&]:right-[calc(8px_+_var(--float-puck-w)_+_8px)] [html[data-chrome=float]_&]:h-[46px] max-[640px]:!top-[calc(36px_+_8px_+_36px_+_8px)] max-[640px]:right-2 [html[data-chrome=float]_&]:max-[640px]:!top-[calc(36px_+_8px_+_46px_+_8px)] [html[data-chrome=float]_&]:max-[640px]:!right-2 [html[data-chrome=float]_&]:max-[640px]:h-[46px] ${SHELL_HIDE_FADE_CLASS} ${PAINT_DODGE_CLASS} [html[data-chrome=float][data-toolbar=top]_&]:!top-[calc(48px_+_8px_+_var(--hcp-safe-top))] [html[data-chrome=float][data-toolbar=top]_&]:!h-[46px] [html[data-chrome=float][data-handset='1'][data-toolbar=top]_&]:[@media(orientation:portrait)]:!top-[calc(48px_+_8px_+_46px_+_6px_+_var(--hcp-safe-top))]`;
export const TOLERANCE_BAR_LABEL_CLASS = "tolerance-bar-label flex-none";
export const TOLERANCE_BAR_VALUE_CLASS =
  "tolerance-bar-value min-w-[2.4em] flex-none text-right tabular-nums";
export const TOLERANCE_FOLD_SLOT_CLASS =
  "tolerance-fold-slot grid flex-none self-stretch [html[data-chrome=float]_&]:min-[641px]:grid-rows-[1fr]";
export const TOLERANCE_FOLD_SLOT_INNER_CLASS =
  "ui-expand-fold-inner box-border flex min-h-0 items-center overflow-hidden px-2";
export const TOLERANCE_FOLD_CLASS =
  "tolerance-fold inline-flex h-[22px] w-[22px] flex-none cursor-pointer items-center justify-center rounded-[4px] border-0 bg-transparent p-0 text-inherit hover:bg-[var(--ui-wash)] [&_svg]:!h-4 [&_svg]:!w-4 [html[data-chrome=float]_&]:min-[641px]:hidden [html[data-chrome=dock]_.tolerance-bar.is-on:not(.is-collapsed)_&]:absolute [html[data-chrome=dock]_.tolerance-bar.is-on:not(.is-collapsed)_&]:left-[calc(50cqw_+_50%_-_8px_-_28px)] [html[data-chrome=dock]_.tolerance-bar.is-on:not(.is-collapsed)_&]:right-auto [html[data-chrome=dock]_.tolerance-bar.is-on:not(.is-collapsed)_&]:top-0 [html[data-chrome=dock]_.tolerance-bar.is-on:not(.is-collapsed)_&]:h-7 [html[data-chrome=dock]_.tolerance-bar.is-on:not(.is-collapsed)_&]:w-7 [html[data-chrome=dock]_.tolerance-bar.is-on:not(.is-collapsed)_&]:border [html[data-chrome=dock]_.tolerance-bar.is-on:not(.is-collapsed)_&]:border-[var(--ui-line-strong)] [html[data-chrome=dock]_.tolerance-bar.is-on:not(.is-collapsed)_&]:!rounded-[8px] [html[data-chrome=dock]_.tolerance-bar.is-on:not(.is-collapsed)_&]:bg-[var(--ui-panel-glass)] [html[data-chrome=dock]_.tolerance-bar.is-on:not(.is-collapsed)_&]:!shadow-[var(--ui-shadow-2)]";
export const TOLERANCE_SLIDER_CLASS =
  "tolerance-slider relative h-[22px] w-[168px] cursor-ew-resize touch-none [&::before]:absolute [&::before]:inset-x-0 [&::before]:top-1/2 [&::before]:-mt-0.5 [&::before]:h-1 [&::before]:rounded-[2px] [&::before]:bg-[var(--ui-slider-track)] [&::before]:content-['']";
export const TOLERANCE_SLIDER_FILL_CLASS =
  "tolerance-slider-fill pointer-events-none absolute left-0 top-1/2 -mt-0.5 h-1 rounded-[2px] bg-[var(--ui-accent)]";
export const TOLERANCE_SLIDER_THUMB_CLASS =
  "tolerance-slider-thumb pointer-events-none absolute top-1/2 -ml-2 -mt-2 h-4 w-4 rounded-full bg-[var(--ui-paper)] shadow-[var(--ui-shadow-1)]";
export const TOLERANCE_SAMPLE_CLASS =
  "tolerance-sample inline-flex h-7 w-7 flex-none cursor-pointer items-center justify-center border-0 !rounded-[4px] bg-transparent p-0 text-inherit hover:bg-[var(--ui-wash)] aria-pressed:bg-[var(--ui-wash)] [&_svg]:!h-[18px] [&_svg]:!w-[18px]";

export const DOCK_CENTER_CONTAINER_CLASS =
  "relative [html[data-chrome=dock]_&]:[container-type:inline-size] [html[data-chrome=float]_&]:!col-start-1 [html[data-handset='1']_&]:!col-start-1";
export const MOBILE_PALETTE_TOLERANCE_OFFSET_CLASS =
  "[html[data-chrome=float]_#dockCenter:has(.tolerance-bar.is-on)_.mobile-palette:not(.is-left)_&]:max-[640px]:!top-[calc(36px_+_8px_+_46px_+_8px_+_46px_+_8px)]";
