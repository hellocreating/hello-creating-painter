// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/** Tailwind utility bundles for the float layer drawer (rail, sheet, head, lock, body). */

import { FLOAT_ICON_18_CLASS, PAINT_DODGE_CLASS, SHELL_HIDE_FADE_CLASS } from "../ui/shell-tw";
import {
  BOARD_POPOVER_HEAD_CLASS,
  BOARD_POPOVER_ICON_BTN_CLASS,
  BOARD_POPOVER_SURFACE_CLASS,
  BOARD_POPOVER_TITLE_CLASS,
} from "../ui/popover-surface-tw";

export const MOBILE_PANEL_RAIL_CLASS = `mobile-panel-rail [display:none] ${SHELL_HIDE_FADE_CLASS} ${PAINT_DODGE_CLASS} [html[data-chrome=float]_&]:block [html[data-chrome=float]_&]:static [html[data-chrome=float]_&]:z-[var(--ui-z-sheet)]`;

export const MOBILE_LAYERS_SHEET_CLASS = `mobile-layers-sheet [html[data-chrome=float]_&]:fixed [html[data-chrome=float]_&]:z-[calc(var(--ui-z-tooltip)_-_1)] [html[data-chrome=float]_&]:flex [html[data-chrome=float]_&]:flex-col [html[data-chrome=float]_&]:w-[min(276px,calc(100vw_-_24px))] [html[data-chrome=float]_&]:max-h-[min(55vh,440px)] [html[data-chrome=float]_&]:p-[var(--ui-space-3)] [html[data-chrome=float]_&]:!origin-top-right ${BOARD_POPOVER_SURFACE_CLASS}`;

export const MOBILE_LAYERS_HEAD_CLASS = `mobile-layers-head ${BOARD_POPOVER_HEAD_CLASS}`;

export const MOBILE_LAYERS_TITLE_CLASS = `mobile-layers-title ${BOARD_POPOVER_TITLE_CLASS}`;

export const MOBILE_LAYERS_LOCK_CLASS = `mobile-layers-lock ${BOARD_POPOVER_ICON_BTN_CLASS}`;

export const MOBILE_LAYERS_LOCK_ICON_CLASS = `mobile-layers-lock-icon text-[length:var(--ui-icon-sm)] ${FLOAT_ICON_18_CLASS}`;

export const MOBILE_LAYERS_BODY_CLASS =
  "mobile-layers-body [html[data-chrome=float]_&]:flex [html[data-chrome=float]_&]:min-h-0 [html[data-chrome=float]_&]:flex-1 [html[data-chrome=float]_&]:flex-col [html[data-chrome=float]_&]:overflow-hidden";
