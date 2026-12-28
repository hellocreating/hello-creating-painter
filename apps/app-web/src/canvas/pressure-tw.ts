// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/** Tailwind utility bundles for the pressure settings page: curve editor, meters, and pad. */

export const PRESSURE_SETTINGS_CLASS = "pressure-settings flex flex-col gap-3";
export const PRESSURE_ROW_CLASS = "pressure-row flex items-center gap-1.5 text-[13px]";
export const PRESSURE_LABEL_CLASS = "pressure-label [.pressure-row_&]:flex-1";
export const PRESSURE_GAIN_CLASS =
  "pressure-gain flex flex-col gap-1 [&.is-disabled]:pointer-events-none [&.is-disabled]:opacity-40";
export const PRESSURE_GAIN_LABEL_CLASS =
  "pressure-gain-label text-[12px] text-[var(--ui-muted)]";
export const PRESSURE_GAIN_RANGE_CLASS =
  "pressure-gain-range w-full [accent-color:var(--ui-accent)]";
export const PRESSURE_GAIN_ENDS_CLASS =
  "pressure-gain-ends flex justify-between text-[11px] text-[var(--ui-muted)]";
export const PRESSURE_WORK_CLASS =
  "pressure-work grid grid-cols-[148px_minmax(120px,1fr)_180px] items-start gap-3 [&.is-disabled]:pointer-events-none [&.is-disabled]:opacity-40 [html[data-chrome=float]_&]:max-[640px]:!grid-cols-1 [html[data-chrome=float]_&]:max-[640px]:!justify-items-center";
export const PRESSURE_CURVE_CLASS = "pressure-curve flex flex-col items-stretch gap-1";
export const PRESSURE_CURVE_SVG_CLASS =
  "pressure-curve-svg h-[148px] w-[148px] touch-none rounded-[6px] border border-[var(--ui-line)] bg-[var(--ui-bg)]";
export const PRESSURE_AXIS_CLASS =
  "pressure-axis flex justify-between text-[10px] text-[var(--ui-muted)]";
export const PC_GRID_CLASS = "pc-grid [stroke:var(--ui-line)] [stroke-width:0.5]";
export const PC_IDENTITY_CLASS =
  "pc-identity [stroke:var(--ui-line)] [stroke-width:0.5] [stroke-dasharray:2_2]";
export const PC_ARM_CLASS =
  "pc-arm opacity-35 [stroke:var(--ui-text)] [stroke-width:0.75]";
export const PC_PATH_CLASS = "pc-path [stroke:var(--ui-accent)] [stroke-width:1.6]";
export const PC_LIVE_CLASS =
  "pc-live pointer-events-none [fill:var(--ui-accent)] [stroke:var(--ui-panel)] [stroke-width:1]";
export const PC_HANDLE_CLASS =
  "pc-handle cursor-grab active:cursor-grabbing [fill:var(--ui-panel)] [stroke:var(--ui-accent)] [stroke-width:1.5]";
export const PRESSURE_METERS_CLASS =
  "pressure-meters flex min-w-0 flex-col gap-2.5 pt-1 [html[data-chrome=float]_&]:max-[640px]:!w-full";
export const PRESSURE_METER_HEAD_CLASS =
  "pressure-meter-head mb-1 flex justify-between gap-2 text-[12px]";
export const PRESSURE_METER_VALUE_CLASS =
  "pressure-meter-value tabular-nums text-[var(--ui-accent)]";
export const PRESSURE_METER_TRACK_CLASS =
  "pressure-meter-track h-2 overflow-hidden rounded-full border border-[var(--ui-line)] bg-[var(--ui-bg)]";
export const PRESSURE_METER_FILL_CLASS =
  "pressure-meter-fill h-full w-0 rounded-[inherit] bg-[var(--ui-accent)] [transition:width_40ms_linear] [&.is-raw]:opacity-55";
export const PRESSURE_METER_HINT_CLASS =
  "pressure-meter-hint mt-1 text-[10px] leading-[1.3] text-[var(--ui-muted)]";
export const PRESSURE_PAD_WRAP_CLASS = "pressure-pad-wrap flex flex-col gap-1";
export const PRESSURE_PAD_CLASS =
  "pressure-pad h-[148px] w-[180px] cursor-crosshair touch-none rounded-[6px] border border-dashed border-[var(--ui-line)] bg-[var(--ui-bg)]";
export const PRESSURE_PAD_ACTIONS_CLASS =
  "pressure-pad-actions flex items-center justify-between gap-2";
export const PRESSURE_PAD_HINT_CLASS =
  "pressure-pad-hint text-[11px] text-[var(--ui-muted)]";
export const PRESSURE_FOOTER_CLASS = "pressure-footer flex justify-end";
