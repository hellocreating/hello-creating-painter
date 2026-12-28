// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/** Tailwind utility bundles for layout-edit chrome, canvas corners, and the corner function picker. */

import { PAINT_DODGE_CLASS, PROXIMITY_HIDE_CLASS, SHELL_HIDE_FADE_CLASS } from "../ui/shell-tw";

export const LAYOUT_EDIT_BAR_CLASS =
  "layout-edit-bar fixed z-[var(--ui-z-tooltip)] flex max-w-[min(420px,calc(100vw_-_32px))] items-center gap-[var(--ui-space-3)] rounded-[var(--ui-radius-control)] border border-[var(--ui-line-strong)] bg-[var(--ui-panel)] px-[var(--ui-space-4)] py-[var(--ui-space-3)] text-[length:var(--ui-font-sm)] text-[var(--ui-text)] shadow-[var(--ui-shadow-2)] [transform:translateX(-50%)] [&[hidden]]:hidden [[data-layout-edit='1']_&]:pointer-events-auto [html[data-chrome=float][data-toolbar=top]_&]:top-[calc(56px_+_var(--hcp-safe-top))]";
export const LAYOUT_EDIT_BAR_TEXT_CLASS = "m-0 min-w-0 flex-1 leading-[1.45]";
export const LAYOUT_EDIT_DONE_CLASS =
  "flex-none whitespace-nowrap !rounded-[var(--ui-radius-card)] !px-3 !py-1";

export const CANVAS_CORNER_CLASS =
  `canvas-corner absolute z-[7] inline-flex h-10 w-10 cursor-pointer touch-manipulation items-center justify-center border border-[var(--ui-line-strong)] !rounded-[calc(var(--ui-radius-card)*2)] bg-[color-mix(in_srgb,var(--ui-panel)_55%,transparent)] p-0 text-[var(--ui-text)] !shadow-[var(--ui-shadow-1)] backdrop-blur-[var(--ui-glass-blur)] backdrop-saturate-[140%] [&.is-top-left]:left-2 [&.is-top-left]:top-[calc(40px_+_var(--hcp-safe-top))] [&.is-bottom-left]:bottom-2 [&.is-bottom-left]:left-2 [&.is-bottom-right]:bottom-2 [&.is-bottom-right]:right-2 [&.is-empty]:border-dashed [&.is-empty]:bg-[color-mix(in_srgb,var(--ui-panel)_88%,transparent)] [&.is-empty]:text-[var(--ui-muted)] [html[data-chrome=dock]_.canvas-stage-wrap_&]:z-[8] [html[data-chrome=float]_&.is-top-left]:left-[calc(var(--ui-rail-w)_+_8px)] [html[data-chrome=float]_&.is-bottom-left]:left-[calc(var(--ui-rail-w)_+_8px)] [html[data-handset='1']_&.is-top-left]:left-[calc(var(--ui-rail-w)_+_8px)] [html[data-handset='1']_&.is-bottom-left]:left-[calc(var(--ui-rail-w)_+_8px)] [[data-layout-edit='1']_&]:pointer-events-auto ${SHELL_HIDE_FADE_CLASS} ${PAINT_DODGE_CLASS} ${PROXIMITY_HIDE_CLASS} [html[data-chrome=float][data-toolbar=top]_&.is-top-left]:top-[calc(48px_+_8px_+_var(--hcp-safe-top))] [html[data-chrome=float][data-toolbar=top]_&.is-top-left]:left-[calc(8px_+_var(--hcp-safe-left))] [html[data-chrome=float][data-toolbar=top]_&.is-bottom-left]:left-[calc(8px_+_var(--hcp-safe-left))]`;
export const CANVAS_CORNER_ICON_CLASS =
  "canvas-corner-icon inline-flex text-[length:var(--ui-icon-md)]";

export const CORNER_PICKER_BACKDROP_CLASS =
  "corner-picker-backdrop fixed inset-0 z-[var(--ui-z-modal,80)] bg-transparent [[data-layout-edit='1']_&]:pointer-events-auto";
export const CORNER_PICKER_CLASS =
  "corner-picker fixed min-w-[200px] rounded-[10px] border border-[var(--ui-line)] bg-[var(--ui-panel)] p-2 shadow-[var(--ui-shadow-2)] invisible [&.is-placed]:visible";
export const CORNER_PICKER_TITLE_CLASS =
  "corner-picker-title mx-2 mb-2 mt-1 text-[13px] text-[var(--ui-muted)]";
