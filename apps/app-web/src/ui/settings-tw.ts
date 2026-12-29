// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/** Tailwind utility bundles for the settings window, accent picker, and shortcut page. */

export const SETTINGS_BACKDROP_CLASS =
  "settings-backdrop fixed inset-0 z-[var(--ui-z-modal)] flex items-center justify-center bg-[var(--ui-scrim)]";
export const SETTINGS_DIALOG_CLASS =
  "settings-dialog flex h-[min(640px,calc((100dvh_-_48px)/var(--shell-scale,1)))] w-[min(720px,calc((100vw_-_32px)/var(--shell-scale,1)))] flex-col rounded-[var(--ui-radius-card)] border border-[var(--ui-line-strong)] bg-[var(--ui-panel)] text-[var(--ui-text)] shadow-[var(--ui-shadow-3)]";
export const SETTINGS_HEAD_CLASS =
  "settings-head flex items-center justify-between border-b border-[var(--ui-line)] px-3.5 py-2.5";
export const SETTINGS_TITLE_CLASS = "settings-title text-[14px] font-semibold";
export const SETTINGS_MAIN_CLASS =
  "settings-main flex min-h-0 flex-auto overflow-hidden";
export const SETTINGS_NAV_CLASS =
  "settings-nav flex w-32 flex-col gap-0.5 overflow-auto border-r border-[var(--ui-line)] px-2 py-2.5";
export const SETTINGS_NAV_ITEM_CLASS =
  "settings-nav-item flex cursor-pointer items-center gap-2 rounded-[9px] border-0 bg-transparent px-2.5 py-[7px] text-left text-[13px] font-medium text-[var(--ui-text)] [transition:background_120ms_ease,color_120ms_ease] hover:bg-[var(--ui-hover)] [&.is-active]:!bg-[color-mix(in_srgb,var(--ui-accent)_16%,transparent)] [&.is-active]:!font-semibold [&.is-active]:!text-[var(--ui-accent)]";
export const SETTINGS_BODY_CLASS = "settings-body flex-1 overflow-auto px-4 py-3.5";
export const SETTINGS_SECTION_TITLE_CLASS =
  "settings-section-title m-0 mb-2 text-[length:var(--ui-font-md)] font-semibold [.settings-body_&:not(:first-child)]:mt-[18px] [.settings-body_&:not(:first-child)]:border-t [.settings-body_&:not(:first-child)]:border-[var(--ui-line)] [.settings-body_&:not(:first-child)]:pt-4";
export const SETTINGS_SECTION_TEXT_CLASS =
  "settings-section-text m-0 mb-3.5 max-w-[46ch] text-[length:var(--ui-font-sm)] leading-[1.6] text-[var(--ui-muted)]";
export const SETTINGS_FIELD_CLASS =
  "settings-field m-0 mb-2 flex items-center gap-2.5 text-[length:var(--ui-font-sm)]";
export const SETTINGS_FIELD_LABEL_CLASS =
  "settings-field-label shrink-0 text-[var(--ui-muted)]";

export const ACCENT_SETTINGS_SWATCH_CLASS =
  "accent-settings-swatch h-7 w-[42px] cursor-pointer rounded-[8px] border border-[var(--ui-line)] bg-transparent p-0";
export const ACCENT_PICKER_CLASS =
  "accent-picker fixed z-[calc(var(--ui-z-modal)_+_1)] w-[240px] rounded-[var(--ui-radius-card)] border border-[var(--ui-line-strong)] bg-[var(--ui-panel)] p-[10px] text-[var(--ui-text)] shadow-[var(--ui-shadow-3)]";
export const ACCENT_PICKER_MODE_CLASS =
  "accent-picker-mode m-0 mb-2 flex items-center gap-2 text-[length:var(--ui-font-sm)] text-[var(--ui-muted)]";

export const SHORTCUT_TOOLBAR_CLASS =
  "shortcut-toolbar m-0 mb-3 flex flex-wrap gap-2";
export const SHORTCUT_FILE_CLASS = "shortcut-file hidden";
export const SHORTCUT_MESSAGE_CLASS =
  "shortcut-message m-0 mb-2.5 text-[length:var(--ui-font-sm)] text-[var(--ui-muted)]";
export const SHORTCUT_CATEGORY_CLASS =
  "shortcut-category mx-0 mb-1.5 mt-4 text-[length:var(--ui-font-sm)] font-bold text-[var(--ui-muted)]";
export const SHORTCUT_ROW_CLASS =
  "shortcut-row !grid !grid-cols-[minmax(0,1fr)_108px_108px_auto] items-center !gap-2 border-b !border-[var(--ui-line)] !py-1.5";
export const SHORTCUT_LABEL_CLASS = "shortcut-label text-[length:var(--ui-font-sm)]";
export const SHORTCUT_BIND_CLASS =
  "shortcut-bind h-7 min-w-0 cursor-pointer overflow-hidden text-ellipsis whitespace-nowrap rounded-[8px] border border-[var(--ui-line)] bg-[color-mix(in_srgb,var(--ui-panel-2)_90%,transparent)] px-2 py-0 text-[12px] tabular-nums text-[var(--ui-text)] [transition:background_120ms_ease,border-color_120ms_ease] hover:bg-[var(--ui-panel-3)] [&.is-capturing]:border-[var(--ui-accent)] [&.is-capturing]:bg-[color-mix(in_srgb,var(--ui-accent)_14%,transparent)] [&.is-capturing]:text-[var(--ui-accent)]";
export const SHORTCUT_RESET_CLASS =
  "shortcut-reset !px-2.5 !py-1 !text-[length:12px]";
export const THEME_MODE_SELECT_CLASS =
  "theme-mode-select min-w-[8em] !rounded-[9px]";
