// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/** Tailwind utility bundles for the tool-rail group flyout column. */

import {
  BOARD_MENU_ITEM_CLASS,
  BOARD_MENU_LIST_CLASS,
  BOARD_POPOVER_SURFACE_CLASS,
} from "../ui/popover-surface-tw";

export const TOOL_RAIL_FLYOUT_CLASS = `tool-rail-flyout is-column fixed !z-[calc(var(--ui-z-sheet-float)_+_1)] m-0 max-h-[min(70vh,480px)] w-[164px] items-stretch overflow-x-hidden overflow-y-auto overscroll-contain ${BOARD_POPOVER_SURFACE_CLASS} ${BOARD_MENU_LIST_CLASS}`;
export const TOOL_RAIL_FLYOUT_ITEM_CLASS = `tool-rail-flyout-item flex-none ${BOARD_MENU_ITEM_CLASS} [&.is-active]:!bg-[color-mix(in_srgb,var(--ui-accent)_16%,transparent)] [&.is-active]:!text-[var(--ui-accent)]`;
export const TOOL_RAIL_FLYOUT_ICON_WRAP_CLASS =
  "tool-rail-flyout-icon-wrap inline-flex flex-none items-center justify-center leading-none";
export const TOOL_RAIL_FLYOUT_ICON_CLASS =
  "tool-rail-flyout-icon [&_svg]:!h-[18px] [&_svg]:!w-[18px]";
export const TOOL_RAIL_FLYOUT_LABEL_CLASS =
  "tool-rail-flyout-label min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-[length:var(--ui-font-sm)] leading-none text-[var(--ui-muted)] [.tool-rail-flyout-item.is-active_&]:text-[var(--ui-text)]";
