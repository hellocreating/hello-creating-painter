// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/** Tailwind utility bundles for the mobile palette floater, its sheet, and picker overrides. */

import { FLOAT_ICON_18_CLASS, PAINT_DODGE_CLASS, PROXIMITY_HIDE_CLASS, SHELL_HIDE_FADE_CLASS } from "../ui/shell-tw";

export const MOBILE_PALETTE_CLASS = `mobile-palette [display:none] ${SHELL_HIDE_FADE_CLASS} ${PAINT_DODGE_CLASS} [html[data-chrome=float]_&]:block`;

export const MOBILE_PALETTE_SHEET_CLASS =
  "mobile-palette-sheet [html[data-chrome=float]_&]:absolute [html[data-chrome=float]_&]:top-[calc(36px_+_8px_+_46px_+_8px)] [html[data-chrome=float]_&]:right-[8px] [html[data-chrome=float]_&]:bottom-auto [html[data-chrome=float]_&]:z-[var(--ui-z-sheet)] [html[data-chrome=float]_&]:flex [html[data-chrome=float]_&]:flex-col [html[data-chrome=float]_&]:gap-[var(--ui-space-2)] [html[data-chrome=float]_&]:w-[min(340px,calc(100%_-_16px))] [html[data-chrome=float]_&]:max-h-[min(72vh,640px)] [html[data-chrome=float]_&]:overflow-hidden [html[data-chrome=float]_&]:overscroll-none [html[data-chrome=float]_&]:border [html[data-chrome=float]_&]:border-[var(--ui-line)] [html[data-chrome=float]_&]:rounded-[8px] [html[data-chrome=float]_&]:bg-[var(--ui-panel-glass)] [html[data-chrome=float]_&]:p-[var(--ui-space-3)] [html[data-chrome=float]_&]:shadow-[var(--ui-shadow-2)] [html[data-chrome=float]_&]:backdrop-blur-[var(--ui-glass-blur)] [html[data-chrome=float]_&]:backdrop-saturate-[140%] [html[data-chrome=float]_&]:[@media(max-height:520px)]:!top-[calc(36px_+_8px_+_46px_+_4px)] [html[data-chrome=float]_&]:[@media(max-height:520px)]:!w-[min(560px,calc(100%_-_76px))] [html[data-chrome=float]_&]:[@media(max-height:520px)]:!max-h-[calc(100dvh_-_102px)] [html[data-chrome=float]_&]:[@media(max-height:520px)]:!overflow-y-auto [html[data-chrome=float]_&]:[@media(max-height:520px)]:!grid [html[data-chrome=float]_&]:[@media(max-height:520px)]:!grid-cols-[minmax(210px,1.05fr)_minmax(200px,1fr)] [html[data-chrome=float]_&]:[@media(max-height:520px)]:!grid-rows-[auto_auto_auto_minmax(0,1fr)] [html[data-chrome=float]_&]:[@media(max-height:520px)]:!gap-x-[var(--ui-space-3)] [html[data-chrome=float]_&]:[@media(max-height:520px)]:!gap-y-[var(--ui-space-2)] [html[data-chrome=float]_&]:[@media(max-height:520px)]:!items-start [html[data-chrome=float]_&]:[@media(max-height:520px)]:!px-[var(--ui-space-3)] [html[data-chrome=float]_&]:[@media(max-height:520px)]:!py-[var(--ui-space-2)] [html[data-chrome=float][data-toolbar=top]_&]:!top-[calc(48px_+_8px_+_46px_+_6px_+_var(--hcp-safe-top))]";

export const MOBILE_PALETTE_HEAD_CLASS =
  "mobile-palette-head [html[data-chrome=float]_&]:m-0 [html[data-chrome=float]_&]:flex [html[data-chrome=float]_&]:flex-none [html[data-chrome=float]_&]:items-center [html[data-chrome=float]_&]:justify-between [html[data-chrome=float]_&]:gap-[var(--ui-space-2)] [html[data-chrome=float]_&]:[@media(max-height:520px)]:col-span-full [html[data-chrome=float]_&]:[@media(max-height:520px)]:row-start-1";

export const MOBILE_PALETTE_MODE_CLASS =
  "color-mode-select mobile-palette-mode [html[data-chrome=float]_&]:!h-[28px] [html[data-chrome=float]_&]:min-w-0 [html[data-chrome=float]_&]:!px-[8px]";

export const MOBILE_PALETTE_CLOSE_CLASS =
  "mobile-palette-close [@media(pointer:coarse)]:min-h-[var(--ui-hit-touch)] [@media(pointer:coarse)]:min-w-[var(--ui-hit-touch)] [html[data-chrome=float]_&]:inline-flex [html[data-chrome=float]_&]:h-[28px] [html[data-chrome=float]_&]:w-[28px] [html[data-chrome=float]_&]:shrink-0 [html[data-chrome=float]_&]:cursor-pointer [html[data-chrome=float]_&]:items-center [html[data-chrome=float]_&]:justify-center [html[data-chrome=float]_&]:border [html[data-chrome=float]_&]:border-[var(--ui-line)] [html[data-chrome=float]_&]:bg-[var(--ui-panel-2)] [html[data-chrome=float]_&]:p-0 [html[data-chrome=float]_&]:text-[var(--ui-muted)] [html[data-chrome=float]_&]:hover:text-[var(--ui-text)]";

export const MOBILE_PALETTE_CLOSE_ICON_CLASS = `mobile-palette-close-icon text-[length:var(--ui-icon-sm)] ${FLOAT_ICON_18_CLASS}`;

export const MOBILE_PALETTE_HERO_CLASS =
  "mobile-palette-hero [html[data-chrome=float]_&]:grid [html[data-chrome=float]_&]:flex-none [html[data-chrome=float]_&]:grid-cols-[72px_minmax(0,1fr)] [html[data-chrome=float]_&]:items-stretch [html[data-chrome=float]_&]:gap-[8px] [html[data-chrome=float]_&]:[@media(max-height:520px)]:col-start-2 [html[data-chrome=float]_&]:[@media(max-height:520px)]:row-start-2 [html[data-chrome=float]_&]:[@media(max-height:520px)]:!grid-cols-[56px_minmax(0,1fr)] [html[data-chrome=float]_&]:[@media(max-height:520px)]:!gap-[6px]";

export const MOBILE_PALETTE_HERO_PAIR_CLASS =
  "mobile-palette-hero-pair [html[data-chrome=float]_&]:flex [html[data-chrome=float]_&]:items-stretch";
export const MOBILE_PALETTE_HERO_SIDE_CLASS =
  "mobile-palette-hero-side [html[data-chrome=float]_&]:flex [html[data-chrome=float]_&]:min-w-0 [html[data-chrome=float]_&]:flex-col [html[data-chrome=float]_&]:gap-[6px]";

export const MOBILE_PALETTE_COMPLEMENT_CLASS =
  "mobile-palette-complement [html[data-chrome=float]_&]:relative [html[data-chrome=float]_&]:block [html[data-chrome=float]_&]:h-[28px] [html[data-chrome=float]_&]:w-full [html[data-chrome=float]_&]:cursor-pointer [html[data-chrome=float]_&]:overflow-hidden [html[data-chrome=float]_&]:rounded-[4px] [html[data-chrome=float]_&]:border [html[data-chrome=float]_&]:border-[var(--ui-line)] [html[data-chrome=float]_&]:p-0 [html[data-chrome=float]_&]:[@media(max-height:520px)]:!h-[24px] [html[data-chrome=float]_&]:[@media(max-height:520px)]:!min-h-[24px]";
export const MOBILE_PALETTE_COMPLEMENT_LABEL_CLASS =
  "mobile-palette-complement-label [html[data-chrome=float]_&]:pointer-events-none [html[data-chrome=float]_&]:absolute [html[data-chrome=float]_&]:left-[6px] [html[data-chrome=float]_&]:top-1/2 [html[data-chrome=float]_&]:rounded-[2px] [html[data-chrome=float]_&]:bg-[var(--ui-label-scrim)] [html[data-chrome=float]_&]:px-[4px] [html[data-chrome=float]_&]:py-0 [html[data-chrome=float]_&]:text-[10px] [html[data-chrome=float]_&]:font-bold [html[data-chrome=float]_&]:tracking-[0.04em] [html[data-chrome=float]_&]:text-[var(--ui-paper)] [html[data-chrome=float]_&]:[transform:translateY(-50%)]";

export const MOBILE_PALETTE_HISTORY_CLASS =
  "mobile-palette-history [html[data-chrome=float]_&]:flex [html[data-chrome=float]_&]:min-h-[28px] [html[data-chrome=float]_&]:flex-1 [html[data-chrome=float]_&]:items-stretch [html[data-chrome=float]_&]:gap-0 [html[data-chrome=float]_&]:overflow-hidden [html[data-chrome=float]_&]:rounded-[4px] [html[data-chrome=float]_&]:border [html[data-chrome=float]_&]:border-[var(--ui-line)] [html[data-chrome=float]_&]:[@media(max-height:520px)]:!h-[24px] [html[data-chrome=float]_&]:[@media(max-height:520px)]:!min-h-[24px]";
export const MOBILE_PALETTE_HISTORY_SWATCH_CLASS =
  "mobile-palette-history-swatch [html[data-chrome=float]_&]:m-0 [html[data-chrome=float]_&]:min-w-0 [html[data-chrome=float]_&]:flex-[1_1_0] [html[data-chrome=float]_&]:cursor-pointer [html[data-chrome=float]_&]:rounded-none [html[data-chrome=float]_&]:border-0 [html[data-chrome=float]_&]:p-0";

export const MOBILE_PALETTE_PUCK_CLASS = `mobile-palette-puck [transition:opacity_var(--ui-dur)_var(--ui-ease),visibility_var(--ui-dur)_var(--ui-ease)] ${PAINT_DODGE_CLASS} [html[data-chrome=float]_&]:absolute [html[data-chrome=float]_&]:top-[calc(36px_+_8px_+_var(--hcp-safe-top))] [html[data-chrome=float]_&]:right-[8px] [html[data-chrome=float]_&]:bottom-auto [html[data-chrome=float]_&]:z-[var(--ui-z-sheet)] [html[data-chrome=float]_&]:flex [html[data-chrome=float]_&]:h-[44px] [html[data-chrome=float]_&]:w-[44px] [html[data-chrome=float]_&]:cursor-pointer [html[data-chrome=float]_&]:items-center [html[data-chrome=float]_&]:justify-center [html[data-chrome=float]_&]:rounded-full [html[data-chrome=float]_&]:border-0 [html[data-chrome=float]_&]:bg-transparent [html[data-chrome=float]_&]:p-0 [html[data-chrome=float]_&]:text-[var(--ui-text)] [html[data-chrome=float]_&]:shadow-none [html[data-chrome=float]_&]:[touch-action:manipulation] [html[data-chrome=float][data-toolbar=top]_&]:!top-[calc(48px_+_8px_+_var(--hcp-safe-top))] ${PROXIMITY_HIDE_CLASS}`;

export const MOBILE_PALETTE_CHIP_CLASS =
  "mobile-palette-chip [html[data-chrome=float]_&]:relative [html[data-chrome=float]_&]:box-border [html[data-chrome=float]_&]:h-[30px] [html[data-chrome=float]_&]:w-[30px] [html[data-chrome=float]_&]:overflow-visible [html[data-chrome=float]_&]:rounded-full [html[data-chrome=float]_&]:border-2 [html[data-chrome=float]_&]:border-[var(--ui-paper)] [html[data-chrome=float]_&]:bg-[var(--chip-bg,var(--ui-checker-bg))] [html[data-chrome=float]_&]:shadow-[0_0_0_1px_var(--ui-scrim),var(--ui-shadow-1)] [html[data-chrome=float]_&]:[transform:translate(3px,2px)]";

export const MOBILE_PALETTE_CHIP_FG_CLASS =
  "mobile-palette-chip-fg [html[data-chrome=float]_&]:absolute [html[data-chrome=float]_&]:left-[-8px] [html[data-chrome=float]_&]:top-[-6px] [html[data-chrome=float]_&]:box-border [html[data-chrome=float]_&]:h-[34px] [html[data-chrome=float]_&]:w-[34px] [html[data-chrome=float]_&]:rounded-full [html[data-chrome=float]_&]:border-[2.5px] [html[data-chrome=float]_&]:border-[var(--ui-paper)] [html[data-chrome=float]_&]:bg-[var(--chip-fg,var(--ui-text))] [html[data-chrome=float]_&]:shadow-[0_0_0_1px_var(--ui-scrim),var(--ui-shadow-2)] [html[data-chrome=float]_&]:[transition:transform_var(--ui-dur-fast)_var(--ui-ease)] [.mobile-palette-puck:active_&]:[transform:scale(0.94)] [.mobile-palette.is-open_&]:shadow-[0_0_0_2px_var(--ui-accent),var(--ui-shadow-2)]";

export const MOBILE_PALETTE_CARET_CLASS = "mobile-palette-puck-caret [html[data-chrome=float]_&]:hidden";

export const MOBILE_PICKER_MOUNT_CLASS =
  "flex-auto min-h-0 overflow-hidden [@media(max-height:520px)]:!contents";

export const MOBILE_PICKER_ROOT_CLASS =
  "color-picker-root [.mobile-palette-sheet_&]:[@media(max-height:520px)]:!contents";
export const MOBILE_PICKER_PREVIEW_CLASS =
  "color-swatch-preview [.mobile-palette-sheet_&]:[@media(max-height:520px)]:col-start-2 [.mobile-palette-sheet_&]:[@media(max-height:520px)]:row-start-3 [.mobile-palette-sheet_&]:[@media(max-height:520px)]:m-0 [.mobile-palette-sheet_&]:[@media(max-height:520px)]:self-start";
export const MOBILE_PICKER_BODY_CLASS =
  "[.mobile-palette-sheet_&]:[@media(max-height:520px)]:!contents";

export const MOBILE_KRITA_PICKER_CLASS =
  "krita-picker [.mobile-palette-sheet_&]:!grid-cols-[minmax(0,1fr)] [.mobile-palette-sheet_&]:[@media(max-height:520px)]:!contents";
export const MOBILE_KRITA_FIELD_CLASS =
  "krita-picker-field [.mobile-palette-sheet_&]:[@media(max-height:520px)]:col-start-1 [.mobile-palette-sheet_&]:[@media(max-height:520px)]:row-start-2 [.mobile-palette-sheet_&]:[@media(max-height:520px)]:row-end-5 [.mobile-palette-sheet_&]:[@media(max-height:520px)]:min-w-0";
export const MOBILE_SV_AREA_CLASS =
  "color-sv-area [.mobile-palette-sheet_&]:!max-h-[168px] [.mobile-palette-sheet_&]:[@media(max-height:520px)]:!max-h-[calc(100dvh_-_180px)] [.mobile-palette-sheet_&]:[@media(max-height:520px)]:min-h-[112px]";
export const MOBILE_KRITA_HISTORY_CLASS = "krita-picker-history [.mobile-palette-sheet_&]:!hidden";
export const MOBILE_KRITA_CHANNELS_CLASS =
  "krita-picker-channels [.mobile-palette-sheet_&]:!gap-[8px] [.mobile-palette-sheet_&]:mt-[4px] [.mobile-palette-sheet_&]:[@media(max-height:520px)]:col-start-2 [.mobile-palette-sheet_&]:[@media(max-height:520px)]:row-start-4 [.mobile-palette-sheet_&]:[@media(max-height:520px)]:!mt-0 [.mobile-palette-sheet_&]:[@media(max-height:520px)]:min-w-0";
export const MOBILE_KRITA_CHANNEL_STACK_CLASS = "krita-channel-stack [.mobile-palette-sheet_&]:!gap-0";
export const MOBILE_KRITA_CHANNEL_CLASS =
  "krita-channel [.mobile-palette-sheet_&]:!h-[16px] [.mobile-palette-sheet_&]:![touch-action:none] [.mobile-palette-sheet_&::-webkit-slider-thumb]:![margin-top:-5px] [.mobile-palette-sheet_&::-webkit-slider-thumb]:!h-[15px] [.mobile-palette-sheet_&::-webkit-slider-thumb]:!w-[15px] [.mobile-palette-sheet_&::-moz-range-thumb]:!h-[15px] [.mobile-palette-sheet_&::-moz-range-thumb]:!w-[15px]";
export const MOBILE_WHEEL_WRAP_CLASS =
  "color-wheel-wrap [.mobile-palette-sheet_&]:[@media(max-height:520px)]:col-start-1 [.mobile-palette-sheet_&]:[@media(max-height:520px)]:row-start-2 [.mobile-palette-sheet_&]:[@media(max-height:520px)]:row-end-5 [.mobile-palette-sheet_&]:[@media(max-height:520px)]:min-w-0";
export const MOBILE_TRIANGLE_WRAP_CLASS =
  "color-triangle-wrap [.mobile-palette-sheet_&]:[@media(max-height:520px)]:col-start-1 [.mobile-palette-sheet_&]:[@media(max-height:520px)]:row-start-2 [.mobile-palette-sheet_&]:[@media(max-height:520px)]:row-end-5 [.mobile-palette-sheet_&]:[@media(max-height:520px)]:min-w-0";
export const MOBILE_COLOR_SLIDERS_CLASS =
  "color-sliders [.mobile-palette-sheet_&]:[@media(max-height:520px)]:col-start-2 [.mobile-palette-sheet_&]:[@media(max-height:520px)]:row-start-4 [.mobile-palette-sheet_&]:[@media(max-height:520px)]:mt-0 [.mobile-palette-sheet_&]:[@media(max-height:520px)]:min-w-0";
