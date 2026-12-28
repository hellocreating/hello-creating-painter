// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/** Tailwind utility bundles for the animation bar, timeline, and frame menus. */

import { PROXIMITY_HIDE_CLASS } from "../ui/shell-tw";

export const ANIM_BAR_CLASS =
  "anim-bar absolute inset-x-0 bottom-2.5 z-[4] mx-auto box-border flex w-fit min-w-[min(320px,calc(100%-24px))] max-w-[min(760px,calc(100%-24px))] max-h-none flex-col items-stretch gap-1.5 overflow-visible rounded-2xl border border-[color-mix(in_srgb,var(--ui-line)_70%,transparent)] bg-[color-mix(in_srgb,var(--ui-panel)_25%,transparent)] p-[8px_10px_10px] text-[var(--ui-text)] shadow-[var(--ui-shadow-2)] backdrop-blur-[var(--ui-glass-blur)] backdrop-saturate-[140%] ${PROXIMITY_HIDE_CLASS}";

export const ANIM_TIMELINE_CLASS =
  "anim-timeline relative flex max-h-[33vh] flex-col gap-1.5 overflow-visible border-t border-[var(--ui-line,#333)] bg-[var(--ui-panel)] px-2 py-1.5 text-[var(--ui-text)]";

export const ANIM_ACTION_BTN_CLASS =
  "anim-bar-action min-h-7 rounded-full border border-[color-mix(in_srgb,var(--ui-line)_70%,transparent)] bg-[var(--ui-panel-glass)] px-2 text-inherit backdrop-blur-[var(--ui-glass-blur)] backdrop-saturate-[140%] aria-expanded:bg-[color-mix(in_srgb,var(--ui-panel)_55%,transparent)]";

export const ANIM_MENU_CLASS =
  "anim-frame-menu absolute bottom-[calc(100%+8px)] left-1/2 z-[5] flex -translate-x-1/2 origin-bottom items-center gap-1.5 whitespace-nowrap rounded-[14px] border border-[color-mix(in_srgb,var(--ui-line)_70%,transparent)] bg-[color-mix(in_srgb,var(--ui-panel)_88%,transparent)] p-1.5 shadow-[var(--ui-shadow-2)] backdrop-blur-[var(--ui-glass-blur)] backdrop-saturate-[140%]";

export const ANIM_MENU_BTN_CLASS = "min-h-7 border-0 bg-transparent px-2 text-inherit disabled:opacity-40";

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
  "anim-frame-no h-11 w-11 border border-[#555] bg-transparent p-0 text-base";
export const ANIM_CELL_CLASS =
  "anim-cell h-11 w-11 overflow-hidden border border-[#555] bg-transparent p-0";
