// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/** Tailwind utility bundles for the foreground/background colour pair and color mode rows. */

export const COLOR_TOP_ROW_CLASS =
  "color-top-row mb-[var(--ui-space-3)] flex items-center gap-[var(--ui-space-3)]";
export const COLOR_PAIR_MOUNT_CLASS = "color-pair-mount flex-none";
export const COLOR_MODE_FIELD_CLASS =
  "color-mode-field flex min-w-0 flex-1 flex-col gap-[var(--ui-space-1)]";
export const COLOR_MODE_LABEL_CLASS =
  "color-mode-label text-[length:var(--ui-font-xs)] text-[var(--ui-muted)]";

export const COLOR_PAIR_CLASS =
  "color-pair relative h-[58px] w-[58px] [@media(pointer:coarse)]:h-[66px] [@media(pointer:coarse)]:w-[66px] [.mobile-palette-hero-pair_&]:h-[72px] [.mobile-palette-hero-pair_&]:w-[72px] [.mobile-palette-hero-pair_&]:[@media(max-height:520px)]:!h-[56px] [.mobile-palette-hero-pair_&]:[@media(max-height:520px)]:!w-[56px]";
export const COLOR_PAIR_SLOT_CLASS =
  "color-pair-slot absolute h-[38px] w-[38px] cursor-pointer overflow-hidden border border-[var(--ui-line-strong)] p-0 [background:none] !rounded-[calc(var(--ui-radius-card)*2)] ![box-shadow:0_0_0_2px_var(--ui-panel)] hover:border-[var(--ui-line-control)] active:!border-[var(--ui-accent)] active:![box-shadow:0_0_0_2px_var(--ui-panel),inset_0_0_0_1px_var(--ui-accent)] focus:!border-[var(--ui-accent)] focus:![box-shadow:0_0_0_2px_var(--ui-panel),inset_0_0_0_1px_var(--ui-accent)] focus-visible:!border-[var(--ui-accent)] focus-visible:![box-shadow:0_0_0_2px_var(--ui-panel),inset_0_0_0_1px_var(--ui-accent)] [&.is-active]:!border-[var(--ui-accent)] [&.is-active]:![box-shadow:0_0_0_2px_var(--ui-panel),inset_0_0_0_1px_var(--ui-accent)] [&[data-slot=fg]]:left-0 [&[data-slot=fg]]:top-0 [&[data-slot=fg]]:z-[var(--ui-z-raised)] [&[data-slot=bg]]:left-[20px] [&[data-slot=bg]]:top-[20px] [@media(pointer:coarse)]:h-[var(--ui-hit-touch)] [@media(pointer:coarse)]:w-[var(--ui-hit-touch)] [@media(pointer:coarse)]:[&[data-slot=bg]]:left-[22px] [@media(pointer:coarse)]:[&[data-slot=bg]]:top-[22px] [.mobile-palette-hero-pair_&]:h-[48px] [.mobile-palette-hero-pair_&]:w-[48px] [.mobile-palette-hero-pair_&]:[&[data-slot=bg]]:left-[22px] [.mobile-palette-hero-pair_&]:[&[data-slot=bg]]:top-[22px] [.mobile-palette-hero-pair_&]:[@media(max-height:520px)]:!h-[38px] [.mobile-palette-hero-pair_&]:[@media(max-height:520px)]:!w-[38px] [.mobile-palette-hero-pair_&]:[@media(max-height:520px)]:[&[data-slot=bg]]:!left-[16px] [.mobile-palette-hero-pair_&]:[@media(max-height:520px)]:[&[data-slot=bg]]:!top-[16px]";
export const COLOR_PAIR_FILL_CLASS = "color-pair-fill absolute inset-0 block rounded-[inherit]";
