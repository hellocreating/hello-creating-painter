// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/** Tailwind utility bundles for the animation bar, timeline, and frame menus. */

import { PROXIMITY_HIDE_CLASS } from "../ui/shell-tw";

export const ANIM_BAR_CLASS =
  `anim-bar absolute inset-x-0 bottom-2.5 z-[4] mx-auto box-border flex w-fit min-w-[min(320px,calc(100%-24px))] max-w-[min(760px,calc(100%-24px))] max-h-none flex-col items-stretch gap-1.5 overflow-visible rounded-2xl border border-[color-mix(in_srgb,var(--ui-line)_70%,transparent)] bg-[color-mix(in_srgb,var(--ui-panel)_25%,transparent)] p-[8px_10px_10px] text-[var(--ui-text)] shadow-[var(--ui-shadow-2)] backdrop-blur-[var(--ui-glass-blur)] backdrop-saturate-[140%] ${PROXIMITY_HIDE_CLASS}`;

export const ANIM_TIMELINE_CLASS =
  "anim-timeline relative flex max-h-[33vh] flex-col gap-1.5 overflow-visible border-t border-[var(--ui-line,#333)] bg-[var(--ui-panel)] px-2 py-1.5 text-[var(--ui-text)]";

export const ANIM_ACTION_BTN_CLASS =
  "anim-bar-action inline-flex min-h-7 cursor-pointer items-center justify-center rounded-[9px] border border-transparent bg-[color-mix(in_srgb,var(--ui-panel-3)_80%,transparent)] px-2.5 text-[12px] font-medium text-inherit [transition:background_120ms_ease,color_120ms_ease] hover:bg-[var(--ui-panel-3)] aria-expanded:bg-[color-mix(in_srgb,var(--ui-accent)_16%,transparent)] aria-expanded:text-[var(--ui-accent)]";

export const ANIM_MENU_CLASS =
  "anim-frame-menu absolute bottom-[calc(100%+8px)] left-1/2 z-[5] flex -translate-x-1/2 origin-bottom items-center gap-1 whitespace-nowrap rounded-[14px] border border-[color-mix(in_srgb,var(--ui-line)_70%,transparent)] bg-[color-mix(in_srgb,var(--ui-panel)_90%,transparent)] p-1.5 shadow-[var(--ui-shadow-2)] backdrop-blur-[var(--ui-glass-blur)] backdrop-saturate-[140%]";

export const ANIM_MENU_BTN_CLASS =
  "inline-flex min-h-7 cursor-pointer items-center justify-center rounded-[8px] border-0 bg-transparent px-2 text-[12px] font-medium text-inherit [transition:background_120ms_ease,color_120ms_ease] hover:bg-[var(--ui-hover)] active:bg-[var(--ui-panel-3)] disabled:cursor-not-allowed disabled:opacity-40";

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
  "anim-frame-no h-11 w-11 rounded-[6px] border border-[var(--ui-line)] bg-transparent p-0 text-base text-inherit [transition:background_120ms_ease] hover:bg-[var(--ui-hover)]";
export const ANIM_CELL_CLASS =
  "anim-cell h-11 w-11 overflow-hidden rounded-[6px] border border-[var(--ui-line)] bg-transparent p-0";
