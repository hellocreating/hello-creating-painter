// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/** Tailwind utility bundles for the selection overlay, action bar, and drag previews. */

export const ZOOM_MARQUEE_CLASS =
  "zoom-marquee pointer-events-none fixed z-[var(--ui-z-float)] box-border border border-[var(--ui-accent)] bg-[var(--ui-accent-weak)]";
export const SELECT_MARQUEE_CLASS =
  "select-marquee pointer-events-none fixed z-[var(--ui-z-float)] box-border border border-dashed border-white [outline:1px_dashed_#111] [outline-offset:-1px]";
export const SELECT_LASSO_PREVIEW_CLASS =
  "select-lasso-preview pointer-events-none fixed inset-0 z-[var(--ui-z-float)] h-full w-full overflow-visible";
export const LASSO_DARK_CLASS =
  "lasso-dark [fill:none] [stroke:#111] [stroke-width:1px] [stroke-linejoin:round] [stroke-linecap:butt] [stroke-dasharray:4_4] animate-selection-march motion-reduce:animate-none";
export const LASSO_LIGHT_CLASS =
  "lasso-light [fill:none] [stroke:#fff] [stroke-width:1px] [stroke-linejoin:round] [stroke-linecap:butt] [stroke-dasharray:4_4] animate-selection-march-offset motion-reduce:animate-none";

export const SELECTION_OVERLAY_CLASS =
  "selection-overlay pointer-events-none absolute inset-0 z-[4] overflow-hidden";
export const SELECTION_ANTS_CLASS =
  "selection-ants pointer-events-none absolute inset-0 h-full w-full overflow-visible";
export const ANTS_DARK_CLASS =
  "ants-dark [fill:none] [stroke:#111] [stroke-width:1px] [vector-effect:non-scaling-stroke] [stroke-dasharray:4_4] animate-selection-march motion-reduce:animate-none";
export const ANTS_LIGHT_CLASS =
  "ants-light [fill:none] [stroke:#fff] [stroke-width:1px] [vector-effect:non-scaling-stroke] [stroke-dasharray:4_4] animate-selection-march-offset motion-reduce:animate-none";

export const SELECTION_ACTIONS_BAR_CLASS =
  "selection-actions-bar pointer-events-auto !absolute !z-[34] !flex !gap-0.5 !rounded-[14px] border border-[color-mix(in_srgb,var(--ui-line)_70%,transparent)] bg-[var(--ui-panel-glass)] !p-1.5 shadow-[var(--ui-shadow-2)] backdrop-blur-[var(--ui-glass-blur)] backdrop-saturate-[140%] [.is-tiled-viewport_&]:pointer-events-auto [&[hidden]]:hidden";
export const SELECTION_ACTIONS_BTN_CLASS =
  "selection-actions-btn inline-flex h-auto min-w-[44px] cursor-pointer flex-col items-center justify-center gap-0.5 border-0 !rounded-[10px] bg-transparent p-[4px_6px_3px] text-[11px] leading-[1.2] text-[var(--ui-text)] [&_svg]:!h-[18px] [&_svg]:!w-[18px] hover:bg-[var(--ui-wash)] [&.is-open]:bg-[var(--ui-wash)] [&.is-active]:bg-[var(--ui-wash)] [&.has-flyout]:relative [&.has-flyout::after]:pointer-events-none [&.has-flyout::after]:absolute [&.has-flyout::after]:bottom-1 [&.has-flyout::after]:right-1 [&.has-flyout::after]:h-0 [&.has-flyout::after]:w-0 [&.has-flyout::after]:border-solid [&.has-flyout::after]:[border-width:0_0_4px_4px] [&.has-flyout::after]:[border-color:transparent_transparent_currentColor_transparent] [&.has-flyout::after]:content-[''] [&[hidden]]:hidden [.selection-mode-pop_&.is-active]:!bg-[var(--ui-accent)] [.selection-mode-pop_&.is-active]:!text-[var(--ui-on-accent)]";
export const SELECTION_MODE_POP_CLASS =
  "selection-mode-pop absolute bottom-[calc(100%_+_6px)] left-0 z-[6] flex -translate-x-1/2 gap-0.5 rounded-[14px] border border-[color-mix(in_srgb,var(--ui-line)_70%,transparent)] bg-[var(--ui-panel-glass)] p-1.5 shadow-[var(--ui-shadow-2)] backdrop-blur-[var(--ui-glass-blur)] backdrop-saturate-[140%] [&.is-below]:bottom-auto [&.is-below]:top-[calc(100%_+_6px)] [&[hidden]]:hidden";
