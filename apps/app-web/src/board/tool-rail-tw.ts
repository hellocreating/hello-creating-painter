// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/** Tailwind utility bundles for the tool-rail group flyout column. */

export const TOOL_RAIL_FLYOUT_CLASS =
  "tool-rail-flyout is-column fixed !z-[calc(var(--ui-z-sheet-float)_+_1)] m-0 flex max-h-[min(70vh,480px)] w-[156px] !flex-col items-stretch gap-0 overflow-x-hidden overflow-y-auto overscroll-contain rounded-r-[var(--ui-radius-card)] border !border-[var(--ui-line)] !bg-[color-mix(in_srgb,var(--ui-panel)_95%,transparent)] p-0 shadow-[var(--ui-shadow-2)] backdrop-blur-[var(--ui-glass-blur)] backdrop-saturate-[140%]";
export const TOOL_RAIL_FLYOUT_ITEM_CLASS =
  "tool-rail-flyout-item flex-none !h-[34px] !w-full !justify-start gap-2 rounded-none !border-0 !bg-transparent !px-2 !py-0 text-left [.tool-rail-flyout.is-column_&+&]:!border-t [.tool-rail-flyout.is-column_&+&]:!border-t-[var(--ui-line)]";
export const TOOL_RAIL_FLYOUT_ICON_WRAP_CLASS =
  "tool-rail-flyout-icon-wrap inline-flex flex-none items-center justify-center leading-none";
export const TOOL_RAIL_FLYOUT_ICON_CLASS =
  "tool-rail-flyout-icon [&_svg]:!h-[18px] [&_svg]:!w-[18px]";
export const TOOL_RAIL_FLYOUT_LABEL_CLASS =
  "tool-rail-flyout-label min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-[length:var(--ui-font-sm)] leading-none text-[var(--ui-muted)] [.tool-rail-flyout-item.is-active_&]:text-[var(--ui-text)]";
