// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/** Tailwind utility bundles for shell visibility, float icon sizing, and paint-dodge fades. */

export const SHELL_FADE_CLASS =
  "[transition:opacity_var(--ui-dur)_var(--ui-ease),visibility_var(--ui-dur)_var(--ui-ease)]";

export const UI_HIDDEN_CLASS =
  "[.hcp-shell[data-ui-hidden='true']_&]:pointer-events-none [.hcp-shell[data-ui-hidden='true']_&]:invisible [.hcp-shell[data-ui-hidden='true']_&]:opacity-0";

export const SHELL_HIDE_FADE_CLASS = `${SHELL_FADE_CLASS} ${UI_HIDDEN_CLASS}`;

export const PAINT_DODGE_CLASS =
  "[&[data-paint-dodge='1']]:pointer-events-none [&[data-paint-dodge='1']]:opacity-0 [&[data-paint-dodge='1']]:![transition-duration:80ms]";

export const PROXIMITY_HIDE_CLASS =
  "[&.is-proximity-hidden]:!pointer-events-none [&.is-proximity-hidden]:!opacity-0 [&.is-proximity-hidden]:![transition:opacity_90ms_ease]";

export const FLOAT_ICON_18_CLASS =
  "[html[data-chrome=float]_&_svg]:!h-[18px] [html[data-chrome=float]_&_svg]:!w-[18px]";

export const COLLAB_WORKSPACE_UI_HIDDEN_CLASS =
  "[.hcp-shell[data-ui-hidden='true']_&]:!grid-cols-[0_1fr_0] [html[data-chrome=float]_.hcp-shell[data-ui-hidden='true']_&]:!grid-cols-1 [html[data-handset='1']_.hcp-shell[data-ui-hidden='true']_&]:!grid-cols-1";

export const DOCK_LEFT_UI_HIDDEN_CLASS = "[.hcp-shell[data-ui-hidden='true']_&[id=dockLeft]]:!overflow-hidden";

/** Thumb-reach undo/redo cluster, only shown in float chrome. */
export const MOBILE_CORNER_CLASS = `mobile-corner-left [display:none] ${SHELL_HIDE_FADE_CLASS} ${PAINT_DODGE_CLASS} [html[data-chrome=float]_&]:fixed [html[data-chrome=float]_&]:bottom-[calc(12px_+_env(safe-area-inset-bottom))] [html[data-chrome=float]_&]:left-[calc(var(--ui-rail-w)_+_12px_+_env(safe-area-inset-left))] [html[data-chrome=float]_&]:z-[var(--ui-z-sheet)] [html[data-chrome=float]_&]:flex [html[data-chrome=float]_&]:gap-[var(--ui-space-2)]`;

export const MOBILE_CORNER_BTN_CLASS =
  "mobile-corner-btn [html[data-chrome=float]_&]:inline-flex [html[data-chrome=float]_&]:h-[46px] [html[data-chrome=float]_&]:w-[46px] [html[data-chrome=float]_&]:cursor-pointer [html[data-chrome=float]_&]:items-center [html[data-chrome=float]_&]:justify-center [html[data-chrome=float]_&]:border [html[data-chrome=float]_&]:border-[var(--ui-line-strong)] [html[data-chrome=float]_&]:bg-[var(--ui-panel-2)] [html[data-chrome=float]_&]:p-0 [html[data-chrome=float]_&]:text-[var(--ui-text)] [html[data-chrome=float]_&]:shadow-[var(--ui-shadow-2)] [html[data-chrome=float]_&]:[touch-action:manipulation] [html[data-chrome=float]_&]:active:bg-[var(--ui-panel)] [html[data-chrome=float]_&]:active:!shadow-[inset_0_0_0_1px_var(--ui-accent)]";

export const MOBILE_CORNER_BTN_HIDDEN_CLASS = `${MOBILE_CORNER_BTN_CLASS} [html[data-chrome=float]_&]:!hidden`;

export const MOBILE_CORNER_ICON_CLASS = `mobile-corner-icon text-[length:var(--ui-icon-lg)] ${FLOAT_ICON_18_CLASS}`;
