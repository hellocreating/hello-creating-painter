// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/** Tailwind utility bundles for Procreate-style animation bar, frame options popover, and desktop timeline. */

import { PROXIMITY_HIDE_CLASS } from "../ui/shell-tw";
import {
  BOARD_MENU_ITEM_CLASS,
  BOARD_MENU_LIST_CLASS,
  BOARD_POPOVER_SURFACE_CLASS,
} from "../ui/popover-surface-tw";
import {
  BTN_DANGER_GHOST_CLASS,
  BTN_PRIMARY_CLASS,
  BTN_SECONDARY_CLASS,
  BTN_SM_CLASS,
} from "../ui/button-tw";

export const ANIM_BAR_CLASS =
  `anim-bar absolute inset-x-0 bottom-2.5 z-[4] mx-auto box-border flex w-fit min-w-[min(320px,calc(100%-24px))] max-w-[min(780px,calc(100%-24px))] max-h-none flex-col items-stretch gap-1 overflow-visible rounded-[16px] border border-[var(--ui-line)] bg-[color-mix(in_srgb,var(--ui-panel)_86%,transparent)] px-2.5 py-2 text-[var(--ui-text)] shadow-[var(--ui-shadow-2)] backdrop-blur-[var(--ui-glass-blur)] backdrop-saturate-[140%] ${PROXIMITY_HIDE_CLASS}`;

export const ANIM_TIMELINE_CLASS =
  "anim-timeline relative flex max-h-[33vh] flex-col gap-1.5 overflow-visible border-t border-[var(--ui-line)] bg-[color-mix(in_srgb,var(--ui-panel)_96%,transparent)] px-2.5 py-2 text-[var(--ui-text)]";

export const ANIM_ACTION_BTN_CLASS =
  `anim-bar-action ${BTN_SECONDARY_CLASS} ${BTN_SM_CLASS} shrink-0 whitespace-nowrap aria-expanded:!bg-[color-mix(in_srgb,var(--ui-accent)_16%,transparent)] aria-expanded:!text-[var(--ui-accent)] aria-pressed:!bg-[color-mix(in_srgb,var(--ui-accent)_16%,transparent)] aria-pressed:!text-[var(--ui-accent)]`;

export const ANIM_PRIMARY_BTN_CLASS =
  `anim-bar-primary ${BTN_PRIMARY_CLASS} ${BTN_SM_CLASS} shrink-0 whitespace-nowrap`;

export const ANIM_MENU_CLASS =
  `anim-frame-menu absolute bottom-[calc(100%+10px)] left-1/2 z-[6] w-[min(228px,calc(100vw-24px))] -translate-x-1/2 origin-bottom ${BOARD_POPOVER_SURFACE_CLASS} ${BOARD_MENU_LIST_CLASS}`;

export const ANIM_TIMELINE_MENU_CLASS =
  `anim-frame-menu absolute bottom-[calc(100%+8px)] right-2 z-[6] flex max-w-[calc(100%-16px)] flex-wrap items-center gap-1 origin-bottom ${BOARD_POPOVER_SURFACE_CLASS} p-1.5`;

export const ANIM_MENU_BTN_CLASS = BOARD_MENU_ITEM_CLASS;

export const ANIM_MENU_DANGER_BTN_CLASS =
  `${BTN_DANGER_GHOST_CLASS} flex w-full items-center justify-start gap-2.5 !min-h-[32px] [@media(pointer:coarse)]:!min-h-[40px] [html[data-chrome=float]_&]:!min-h-[40px] !rounded-[9px] !px-2.5 !py-1 text-left text-[13px] font-medium`;

export const ANIM_HOLD_CHIP_CLASS =
  "inline-flex h-6 min-w-6 cursor-pointer items-center justify-center rounded-[7px] border border-transparent bg-[color-mix(in_srgb,var(--ui-panel-3)_82%,transparent)] px-1.5 text-[11px] font-medium text-[var(--ui-text)] [transition:background_120ms_ease,color_120ms_ease] hover:bg-[var(--ui-panel-3)] disabled:cursor-not-allowed disabled:opacity-40";

export const ANIM_FRAME_POP_ENTER_ACTIVE_CLASS =
  "[transition:opacity_var(--ui-spring),translate_var(--ui-spring)] motion-reduce:transition-none";
export const ANIM_FRAME_POP_LEAVE_ACTIVE_CLASS =
  "pointer-events-none [transition:opacity_var(--ui-spring),translate_var(--ui-spring)] motion-reduce:transition-none";
export const ANIM_FRAME_POP_FROM_CLASS = "translate-y-[10px] opacity-0";

export const ANIM_BAR_POP_ENTER_ACTIVE_CLASS =
  "origin-bottom [transition:opacity_var(--ui-spring),translate_var(--ui-spring),scale_var(--ui-spring)] motion-reduce:transition-none";
export const ANIM_BAR_POP_LEAVE_ACTIVE_CLASS =
  "pointer-events-none origin-bottom [transition:opacity_var(--ui-spring),translate_var(--ui-spring),scale_var(--ui-spring)] motion-reduce:transition-none";
export const ANIM_BAR_POP_FROM_CLASS = "translate-y-[18px] scale-[0.96] opacity-0";

export const ANIM_FRAME_NO_CLASS =
  "anim-frame-no h-11 w-11 rounded-[8px] border border-[var(--ui-line)] bg-[color-mix(in_srgb,var(--ui-panel-2)_72%,transparent)] p-0 text-[12px] font-medium tabular-nums text-[var(--ui-muted)] [transition:background_120ms_ease,color_120ms_ease] hover:bg-[var(--ui-hover)] hover:text-[var(--ui-text)]";
export const ANIM_CELL_CLASS =
  "anim-cell h-11 w-11 overflow-hidden rounded-[8px] border border-[var(--ui-line)] bg-[color-mix(in_srgb,var(--ui-bg)_45%,transparent)] p-0 [transition:border-color_120ms_ease]";
