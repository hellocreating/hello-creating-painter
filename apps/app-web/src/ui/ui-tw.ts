// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/** Tailwind utility bundles for shared shell controls: ui-btn, ui-switch, engine select, brush pack. */

import { FLOAT_ICON_18_CLASS } from "./shell-tw";

export const UI_BTN_CLASS =
  "ui-btn inline-flex cursor-pointer items-center justify-center gap-[var(--ui-space-2)] min-h-[var(--ui-hit-touch)] rounded-[var(--ui-radius-card)] border border-[var(--ui-line-strong)] bg-[var(--ui-panel-2)] px-[var(--ui-space-4)] py-0 text-[length:var(--ui-font-sm)] font-semibold text-[var(--ui-text)] [font-family:inherit] hover:bg-[var(--ui-panel-3)] active:!shadow-[inset_0_0_0_1px_var(--ui-accent)] [&.is-primary]:border-[var(--ui-accent)] [&.is-primary]:bg-[var(--ui-accent)] [&.is-primary]:text-[var(--ui-on-accent)] [&.is-primary:hover]:border-[var(--ui-accent-strong)] [&.is-primary:hover]:bg-[var(--ui-accent-strong)] [&.is-danger]:border-[var(--ui-danger-strong)] [&.is-danger]:bg-[var(--ui-danger-strong)] [&.is-danger]:text-[var(--ui-on-accent)] [&.is-danger:hover]:border-[var(--ui-danger)] [&.is-danger:hover]:bg-[var(--ui-danger)] [&.is-quiet]:border-[var(--ui-line)] [&.is-quiet]:bg-transparent [&.is-quiet]:font-normal [&.is-quiet:hover]:border-[var(--ui-accent)] [&.is-quiet:hover]:bg-transparent [&.is-quiet:hover]:text-[var(--ui-accent)] [&.is-icon]:min-h-0 [&.is-icon]:min-w-0 [&.is-icon]:border-0 [&.is-icon]:bg-transparent [&.is-icon]:p-0.5 [&.is-icon]:font-normal [&.is-icon:hover]:bg-[var(--ui-line)] [&.is-icon:active]:!shadow-none [&.is-sm]:min-h-0 [&.is-sm]:px-2 [&.is-sm]:py-0.5 [&.is-sm]:text-[length:12px] [&.is-sm]:font-normal";
export const UI_DIALOG_BTN_CLASS = "ui-dialog-btn min-w-[84px]";

export const UI_SWITCH_CLASS = "ui-switch relative inline-flex h-7 w-[46px] flex-none align-middle";
export const UI_SWITCH_INPUT_CLASS =
  "absolute inset-0 z-[1] m-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-default";
export const UI_SWITCH_TRACK_CLASS =
  "ui-switch-track pointer-events-none absolute inset-0 rounded-full bg-[#d8d8dc] shadow-[inset_0_0_0_1px_color-mix(in_srgb,#000_8%,transparent)] [transition:background_140ms_ease] after:absolute after:left-[3px] after:top-[3px] after:h-[22px] after:w-[22px] after:rounded-full after:bg-white after:shadow-[0_1px_2px_rgb(0_0_0_/_0.22)] after:content-[''] after:[transition:transform_140ms_ease] motion-reduce:[transition:none] after:motion-reduce:[transition:none] [input:checked+&]:bg-[var(--ui-accent)] [input:checked+&::after]:[transform:translateX(18px)] [input:focus-visible+&]:[outline:2px_solid_var(--ui-accent)] [input:focus-visible+&]:[outline-offset:2px] [input:disabled+&]:opacity-45";

export const ENGINE_SELECT_CLASS =
  "engine-select rounded-[var(--ui-radius-control)] border border-[var(--ui-line)] bg-[var(--ui-panel-2)] px-[var(--ui-space-3)] py-[var(--ui-space-1)] text-[length:var(--ui-font-sm)] font-semibold text-[var(--ui-text)] hover:bg-[var(--ui-panel-3)]";

export const BRUSH_PACK_ROW_CLASS =
  "brush-pack-row flex gap-[var(--ui-space-2)] px-[var(--ui-space-3)] pb-0 pt-[var(--ui-space-1)]";
export const BRUSH_PACK_BTN_CLASS =
  "brush-pack-btn flex-[1_1_0] justify-center !px-[6px] !py-[4px] !text-[length:var(--ui-font-xs)]";

export const WS_BTN_ICON_CLASS = `ws-btn-icon mr-0.5 text-[length:var(--ui-icon-sm)] ${FLOAT_ICON_18_CLASS}`;
export const POPUP_PALETTE_TOOL_ICON_CLASS =
  "popup-palette-tool-icon [&_svg]:!h-5 [&_svg]:!w-5";
