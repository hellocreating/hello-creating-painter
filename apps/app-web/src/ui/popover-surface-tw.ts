// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Shared Tailwind visual primitives for all floating board popovers and sheets.
 *
 * Aligns top-right menus (Layers, Wrench/Actions, More), MobilePalette,
 * BrushLibrary, LayerPropertiesPopover, and ToolRail flyouts onto one
 * Procreate-inspired translucent glass card language with crisp 1px borders
 * and touch-adaptive menu row density (32px desktop, 40px touch/float).
 */

/** Unified floating popover / sheet card surface (14px radius, 90% glass, 1px hairline border). */
export const BOARD_POPOVER_SURFACE_CLASS =
  "rounded-[14px] border border-[var(--ui-line)] bg-[color-mix(in_srgb,var(--ui-panel)_90%,transparent)] text-[var(--ui-text)] shadow-[var(--ui-shadow-2)] backdrop-blur-[var(--ui-glass-blur)] backdrop-saturate-[140%]";

/** Unified popover header row with subtle bottom divider. */
export const BOARD_POPOVER_HEAD_CLASS =
  "mb-2 mt-0 flex flex-none items-center justify-between gap-2 border-b border-[var(--ui-line)] pb-2";

/** Unified popover title typography. */
export const BOARD_POPOVER_TITLE_CLASS =
  "text-[13px] font-semibold tracking-[0.01em] text-[var(--ui-text)]";

/** Unified small icon action button in popover headers (close, lock, tune). */
export const BOARD_POPOVER_ICON_BTN_CLASS =
  "inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center !rounded-[8px] !border-0 !bg-transparent p-0 text-[var(--ui-muted)] !shadow-none [transition:background_120ms_ease,color_120ms_ease] hover:!bg-[var(--ui-hover)] hover:!text-[var(--ui-text)] [&[aria-pressed=true]]:!bg-[color-mix(in_srgb,var(--ui-accent)_16%,transparent)] [&[aria-pressed=true]]:!text-[var(--ui-accent)]";

/** Unified vertical menu list padding and gap. */
export const BOARD_MENU_LIST_CLASS = "flex flex-col gap-0.5 p-1.5";

/** Unified borderless menu row: 32px desktop, 40px touch/float, soft hover/active highlight. */
export const BOARD_MENU_ITEM_CLASS =
  "flex w-full cursor-pointer items-center justify-start gap-2.5 !min-h-[32px] [@media(pointer:coarse)]:!min-h-[40px] [html[data-chrome=float]_&]:!min-h-[40px] !rounded-[9px] !border-0 !bg-transparent !px-2.5 !py-1 text-left text-[13px] font-medium text-[var(--ui-text)] !shadow-none [transition:background_120ms_ease,color_120ms_ease] hover:!bg-[var(--ui-hover)] hover:!shadow-none active:!bg-[var(--ui-panel-3)] active:!shadow-none disabled:cursor-not-allowed disabled:opacity-[0.45]";

/** Active / checked highlight for a menu row. */
export const BOARD_MENU_ITEM_ACTIVE_CLASS =
  "!bg-[color-mix(in_srgb,var(--ui-accent)_16%,transparent)] !text-[var(--ui-accent)]";

/** Hairline horizontal divider between logical menu groups. */
export const BOARD_MENU_DIVIDER_CLASS = "my-1 h-px w-full bg-[var(--ui-line)]";

/** Window event dispatched when a top-right board popover opens so peers can auto-close. */
export const BOARD_POPOVER_OPEN_EVENT = "hcp:board-popover-open";

export type BoardPopoverId = "layers" | "wrench" | "more" | "palette";

/** Broadcasts that a board popover has opened so other unlocked top-right popovers close. */
export function notifyBoardPopoverOpen(source: BoardPopoverId): void {
  window.dispatchEvent(new CustomEvent<BoardPopoverId>(BOARD_POPOVER_OPEN_EVENT, { detail: source }));
}
