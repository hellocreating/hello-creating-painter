// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/** Tailwind utility bundles for the float layer drawer (rail, sheet, head, lock, body). */

import { FLOAT_ICON_18_CLASS, PAINT_DODGE_CLASS, SHELL_HIDE_FADE_CLASS } from "../ui/shell-tw";

export const MOBILE_PANEL_RAIL_CLASS = `mobile-panel-rail [display:none] ${SHELL_HIDE_FADE_CLASS} ${PAINT_DODGE_CLASS} [html[data-chrome=float]_&]:block [html[data-chrome=float]_&]:static [html[data-chrome=float]_&]:z-[var(--ui-z-sheet)]`;

export const MOBILE_LAYERS_SHEET_CLASS =
  "mobile-layers-sheet [html[data-chrome=float]_&]:fixed [html[data-chrome=float]_&]:z-[calc(var(--ui-z-tooltip)_-_1)] [html[data-chrome=float]_&]:flex [html[data-chrome=float]_&]:flex-col [html[data-chrome=float]_&]:w-[min(272px,calc(100vw_-_24px))] [html[data-chrome=float]_&]:max-h-[min(55vh,440px)] [html[data-chrome=float]_&]:border [html[data-chrome=float]_&]:border-[var(--ui-line)] [html[data-chrome=float]_&]:bg-[var(--ui-panel-glass)] [html[data-chrome=float]_&]:p-[var(--ui-space-3)] [html[data-chrome=float]_&]:shadow-[var(--ui-shadow-2)] [html[data-chrome=float]_&]:backdrop-blur-[var(--ui-glass-blur)] [html[data-chrome=float]_&]:backdrop-saturate-[140%]";

export const MOBILE_LAYERS_HEAD_CLASS =
  "mobile-layers-head [html[data-chrome=float]_&]:mx-0 [html[data-chrome=float]_&]:mt-0 [html[data-chrome=float]_&]:mb-[var(--ui-space-2)] [html[data-chrome=float]_&]:flex [html[data-chrome=float]_&]:items-center [html[data-chrome=float]_&]:justify-between";

export const MOBILE_LAYERS_TITLE_CLASS =
  "mobile-layers-title [html[data-chrome=float]_&]:text-[length:var(--ui-font-xs)] [html[data-chrome=float]_&]:font-bold [html[data-chrome=float]_&]:tracking-[.04em] [html[data-chrome=float]_&]:text-[var(--ui-muted)]";

export const MOBILE_LAYERS_LOCK_CLASS =
  "mobile-layers-lock [html[data-chrome=float]_&]:inline-flex [html[data-chrome=float]_&]:h-[28px] [html[data-chrome=float]_&]:w-[28px] [html[data-chrome=float]_&]:cursor-pointer [html[data-chrome=float]_&]:items-center [html[data-chrome=float]_&]:justify-center [html[data-chrome=float]_&]:!border-0 [html[data-chrome=float]_&]:!rounded-[8px] [html[data-chrome=float]_&]:bg-[var(--ui-panel-2)] [html[data-chrome=float]_&]:p-0 [html[data-chrome=float]_&]:text-[var(--ui-muted)] [html[data-chrome=float]_&]:hover:text-[var(--ui-text)] [html[data-chrome=float]_&[aria-pressed=true]]:bg-[var(--ui-panel-3)] [html[data-chrome=float]_&[aria-pressed=true]]:text-[var(--ui-accent)]";

export const MOBILE_LAYERS_LOCK_ICON_CLASS = `mobile-layers-lock-icon text-[length:var(--ui-icon-sm)] ${FLOAT_ICON_18_CLASS}`;

export const MOBILE_LAYERS_BODY_CLASS =
  "mobile-layers-body [html[data-chrome=float]_&]:flex [html[data-chrome=float]_&]:min-h-0 [html[data-chrome=float]_&]:flex-1 [html[data-chrome=float]_&]:flex-col [html[data-chrome=float]_&]:overflow-hidden";
