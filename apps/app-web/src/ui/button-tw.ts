// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Shared Procreate-inspired Tailwind button primitives for HCP.
 *
 * Establishes one consistent visual hierarchy across dialogs, popovers,
 * settings, gallery bars, and canvas floating overlays:
 * - Soft 10px radius for standard buttons, 9px for compact/menu rows.
 * - Tonal surface fills instead of harsh heavy outlines.
 * - Soft 16% accent tint + accent foreground for toggled/selected states.
 * - Tiered danger styling: soft red tint for persistent actions, solid red
 *   reserved for final destructive confirmations inside modal dialogs.
 */

/** Shared structural base for interactive buttons. */
export const BTN_BASE_CLASS =
  "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-[10px] border border-transparent text-[13px] font-medium leading-none [font-family:inherit] select-none [transition:background_120ms_ease,color_120ms_ease,border-color_120ms_ease,opacity_120ms_ease] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ui-accent)] disabled:cursor-not-allowed disabled:opacity-40";

/** Standard touch-friendly height and horizontal padding. */
export const BTN_MD_CLASS = "min-h-[34px] [@media(pointer:coarse)]:min-h-[40px] px-3.5 py-1.5";

/** Compact size for inline toolbars, settings rows, and secondary controls. */
export const BTN_SM_CLASS = "min-h-[28px] [@media(pointer:coarse)]:min-h-[34px] rounded-[8px] px-2.5 py-1 text-[12px]";

/** Primary solid accent action (confirm, create, save, done). */
export const BTN_PRIMARY_CLASS =
  `${BTN_BASE_CLASS} bg-[var(--ui-accent)] text-[var(--ui-on-accent)] font-semibold hover:bg-[var(--ui-accent-strong)] active:opacity-90`;

/** Soft tonal secondary button (cancel, neutral actions, tool chips). */
export const BTN_SECONDARY_CLASS =
  `${BTN_BASE_CLASS} bg-[color-mix(in_srgb,var(--ui-panel-3)_82%,transparent)] text-[var(--ui-text)] hover:bg-[var(--ui-panel-3)] active:bg-[color-mix(in_srgb,var(--ui-text)_12%,var(--ui-panel-3))]`;

/** Borderless transparent button that gains a soft wash on hover. */
export const BTN_GHOST_CLASS =
  `${BTN_BASE_CLASS} bg-transparent text-[var(--ui-text)] hover:bg-[var(--ui-hover)] active:bg-[var(--ui-panel-3)]`;

/** Quiet subtle bordered button for low-emphasis actions. */
export const BTN_QUIET_CLASS =
  `${BTN_BASE_CLASS} border-[var(--ui-line)] bg-transparent text-[var(--ui-text)] hover:border-[var(--ui-line-strong)] hover:bg-[var(--ui-hover)]`;

/** Toggleable chip/button (inactive state). */
export const BTN_TOGGLE_CLASS =
  `${BTN_BASE_CLASS} bg-[color-mix(in_srgb,var(--ui-panel-3)_68%,transparent)] text-[var(--ui-text)] hover:bg-[var(--ui-panel-3)]`;

/** Active/checked highlight for toggleable chips and option buttons. */
export const BTN_TOGGLE_ACTIVE_CLASS =
  "!bg-[color-mix(in_srgb,var(--ui-accent)_16%,transparent)] !text-[var(--ui-accent)] !border-[color-mix(in_srgb,var(--ui-accent)_32%,transparent)] font-semibold";

/** Soft danger button for persistent destructive entry points (empty trash, uninstall, delete font). */
export const BTN_DANGER_SOFT_CLASS =
  `${BTN_BASE_CLASS} bg-[color-mix(in_srgb,var(--ui-danger)_14%,transparent)] text-[var(--ui-danger)] hover:bg-[color-mix(in_srgb,var(--ui-danger)_22%,transparent)] active:bg-[color-mix(in_srgb,var(--ui-danger)_28%,transparent)]`;

/** Borderless soft danger text button for dense list rows (e.g. font storage items). */
export const BTN_DANGER_GHOST_CLASS =
  `${BTN_BASE_CLASS} bg-transparent text-[var(--ui-danger)] hover:bg-[color-mix(in_srgb,var(--ui-danger)_14%,transparent)] active:bg-[color-mix(in_srgb,var(--ui-danger)_22%,transparent)]`;

/** Solid danger button reserved for final destructive confirmation in modal dialogs. */
export const BTN_DANGER_SOLID_CLASS =
  `${BTN_BASE_CLASS} bg-[var(--ui-danger-strong)] text-[var(--ui-on-accent)] font-semibold hover:bg-[var(--ui-danger)] active:opacity-90`;

/** Compact square icon button for floating bars and headers. */
export const BTN_ICON_CLASS =
  `${BTN_BASE_CLASS} h-7 w-7 shrink-0 rounded-[8px] bg-transparent p-0 text-[var(--ui-muted)] hover:bg-[var(--ui-hover)] hover:text-[var(--ui-text)]`;

/** Procreate / iPadOS segmented control track container. */
export const BTN_SEGMENT_GROUP_CLASS =
  "inline-flex flex-wrap items-center gap-0.5 rounded-[10px] bg-[color-mix(in_srgb,var(--ui-bg)_55%,var(--ui-panel-2))] p-0.5 border border-[var(--ui-line)]";

/** Individual option inside a segmented control track. */
export const BTN_SEGMENT_ITEM_CLASS =
  "inline-flex min-h-[28px] min-w-[38px] cursor-pointer items-center justify-center rounded-[8px] border border-transparent bg-transparent px-2.5 py-1 text-[12px] font-medium text-[var(--ui-muted)] [font-family:inherit] [transition:background_120ms_ease,color_120ms_ease,box-shadow_120ms_ease] hover:text-[var(--ui-text)] hover:bg-[var(--ui-hover)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ui-accent)]";

/** Active option inside a segmented control track. */
export const BTN_SEGMENT_ACTIVE_CLASS =
  "!bg-[color-mix(in_srgb,var(--ui-accent)_16%,transparent)] !text-[var(--ui-accent)] font-semibold shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ui-accent)_28%,transparent)]";

/** Uniform 18x18 centered icon slot for menu rows (eliminates .ws-btn-icon baseline drift). */
export const MENU_ITEM_ICON_CLASS =
  "inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center text-[var(--ui-muted)] [&_svg]:block [&_svg]:h-[17px] [&_svg]:w-[17px]";
