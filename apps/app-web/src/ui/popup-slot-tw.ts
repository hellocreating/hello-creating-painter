// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/** Tailwind utility bundles for the radial palette slot editor and its beside-slot picker. */

export const POPUP_SLOT_SETTINGS_CLASS = "popup-slot-settings mt-2";
export const POPUP_SLOT_EDITOR_CLASS = "popup-slot-editor mt-2 flex items-stretch gap-3";
export const POPUP_SLOT_WHEEL_CLASS =
  "popup-slot-wheel popup-palette-wheel !relative !inset-auto !flex-none";
export const POPUP_SLOT_WHEEL_CENTER_CLASS =
  "popup-slot-wheel-center pointer-events-none absolute left-1/2 top-1/2 z-[5] w-[120px] -translate-x-1/2 -translate-y-1/2 text-center";
export const POPUP_SLOT_WHEEL_CURRENT_CLASS =
  "popup-slot-wheel-current m-0 overflow-hidden text-ellipsis whitespace-nowrap text-[12px] font-semibold text-[var(--ui-text)]";
export const POPUP_SLOT_WHEEL_HINT_CLASS =
  "popup-slot-wheel-hint mx-0 mb-0 mt-1 text-[11px] text-[var(--ui-muted)]";
export const POPUP_SLOT_PICKER_CLASS =
  "popup-slot-picker fixed z-[calc(var(--ui-z-modal)_+_1)] text-[var(--ui-text)]";
export const POPUP_SLOT_PICKER_MAIN_CLASS =
  "popup-slot-picker-main flex w-[168px] flex-col rounded-[8px] border border-[var(--ui-line)] bg-[var(--ui-panel)] p-2 shadow-[var(--ui-shadow-2)]";
export const POPUP_SLOT_SUBMENU_CLASS =
  "popup-slot-submenu absolute left-[calc(100%_+_4px)] top-0 flex max-h-[min(420px,calc((100dvh_-_24px)/var(--shell-scale,1)))] w-[268px] flex-col overflow-auto rounded-[8px] border border-[var(--ui-line)] bg-[var(--ui-panel)] p-2 shadow-[var(--ui-shadow-2)] [&.is-left]:left-auto [&.is-left]:right-[calc(100%_+_4px)]";
export const POPUP_SLOT_PICKER_TITLE_CLASS =
  "popup-slot-picker-title m-0 mb-1.5 text-[12px] font-[650]";
export const POPUP_SLOT_CHOICES_CLASS =
  "popup-slot-choices flex min-h-0 min-w-0 flex-1 flex-col gap-1 overflow-auto";
export const POPUP_SLOT_CHOICE_CLASS =
  "popup-slot-choice flex min-h-[26px] w-full cursor-pointer items-center gap-1.5 rounded-[6px] border-0 bg-transparent px-1.5 py-0.5 text-left text-[12px] text-[var(--ui-text)] [&.is-on]:bg-[var(--ui-accent)] [&.is-on]:text-[var(--ui-on-accent)] [&.is-taken]:opacity-45";
export const POPUP_SLOT_CHOICE_ICON_CLASS =
  "popup-slot-choice-icon h-4 w-4 text-[length:16px]";
export const POPUP_SLOT_CHOICE_MORE_CLASS =
  "popup-slot-choice-more ml-auto inline-flex h-3.5 w-3.5 [&_svg]:!h-3.5 [&_svg]:!w-3.5";
export const POPUP_SLOT_BRUSH_CARD_CLASS =
  "popup-slot-brush-card flex w-full cursor-pointer flex-col gap-1 rounded border border-transparent bg-[var(--ui-panel-3)] p-1.5 text-left text-inherit [&.is-on]:border-[var(--ui-accent)] [&.is-on]:shadow-[inset_0_0_0_1px_var(--ui-accent)] [&.is-taken]:opacity-45";
export const POPUP_SLOT_ACTIONS_CLASS = "popup-slot-actions mt-3 flex flex-wrap gap-2";
