// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/** Tailwind utility bundles for the chrome rail rows, shelf popover, and floating layout-edit tool tray. */

import { BOARD_POPOVER_SURFACE_CLASS } from "../ui/popover-surface-tw";

export const CHROME_ROW_CLASS =
  "chrome-row relative flex [html[data-chrome=float][data-toolbar=top]_#dockLeft_&]:!h-10 [html[data-chrome=float][data-toolbar=top]_#dockLeft_&]:!w-10 [html[data-chrome=float][data-toolbar=top]_#dockLeft_&]:!flex-none [[data-layout-edit='1']_&]:cursor-grab [[data-layout-edit='1']_&]:touch-none [[data-layout-edit='1']_&]:select-none [[data-layout-edit='1']_&]:[transition:margin_140ms_ease] [[data-layout-edit='1']_&]:rounded-[10px] [[data-layout-edit='1']_&]:ring-1 [[data-layout-edit='1']_&]:ring-[color-mix(in_srgb,var(--ui-accent)_35%,transparent)] [[data-layout-edit='1']_&.is-dragging]:opacity-35 [[data-layout-edit='1']_&.is-drop-before]:mt-7 [[data-layout-edit='1']_&.is-drop-after]:mb-7 [html[data-chrome=float][data-toolbar=top][data-layout-edit='1']_#dockLeft_&.is-drop-before]:mt-0 [html[data-chrome=float][data-toolbar=top][data-layout-edit='1']_#dockLeft_&.is-drop-before]:ml-7 [html[data-chrome=float][data-toolbar=top][data-layout-edit='1']_#dockLeft_&.is-drop-after]:mb-0 [html[data-chrome=float][data-toolbar=top][data-layout-edit='1']_#dockLeft_&.is-drop-after]:mr-7 [[data-layout-edit='1']_&.is-drop-before::before]:pointer-events-none [[data-layout-edit='1']_&.is-drop-before::before]:absolute [[data-layout-edit='1']_&.is-drop-before::before]:bottom-auto [[data-layout-edit='1']_&.is-drop-before::before]:left-0.5 [[data-layout-edit='1']_&.is-drop-before::before]:right-0.5 [[data-layout-edit='1']_&.is-drop-before::before]:top-[-2px] [[data-layout-edit='1']_&.is-drop-before::before]:z-[2] [[data-layout-edit='1']_&.is-drop-before::before]:h-0.5 [[data-layout-edit='1']_&.is-drop-before::before]:w-auto [[data-layout-edit='1']_&.is-drop-before::before]:rounded-[1px] [[data-layout-edit='1']_&.is-drop-before::before]:bg-[var(--ui-accent)] [[data-layout-edit='1']_&.is-drop-before::before]:content-[''] [[data-layout-edit='1']_&.is-drop-after::after]:pointer-events-none [[data-layout-edit='1']_&.is-drop-after::after]:absolute [[data-layout-edit='1']_&.is-drop-after::after]:bottom-[-2px] [[data-layout-edit='1']_&.is-drop-after::after]:left-0.5 [[data-layout-edit='1']_&.is-drop-after::after]:right-0.5 [[data-layout-edit='1']_&.is-drop-after::after]:top-auto [[data-layout-edit='1']_&.is-drop-after::after]:z-[2] [[data-layout-edit='1']_&.is-drop-after::after]:h-0.5 [[data-layout-edit='1']_&.is-drop-after::after]:w-auto [[data-layout-edit='1']_&.is-drop-after::after]:rounded-[1px] [[data-layout-edit='1']_&.is-drop-after::after]:bg-[var(--ui-accent)] [[data-layout-edit='1']_&.is-drop-after::after]:content-[''] [html[data-chrome=float][data-toolbar=top][data-layout-edit='1']_#dockLeft_&.is-drop-before::before]:left-[-3px] [html[data-chrome=float][data-toolbar=top][data-layout-edit='1']_#dockLeft_&.is-drop-before::before]:right-auto [html[data-chrome=float][data-toolbar=top][data-layout-edit='1']_#dockLeft_&.is-drop-before::before]:top-0.5 [html[data-chrome=float][data-toolbar=top][data-layout-edit='1']_#dockLeft_&.is-drop-before::before]:bottom-0.5 [html[data-chrome=float][data-toolbar=top][data-layout-edit='1']_#dockLeft_&.is-drop-before::before]:h-auto [html[data-chrome=float][data-toolbar=top][data-layout-edit='1']_#dockLeft_&.is-drop-before::before]:w-0.5 [html[data-chrome=float][data-toolbar=top][data-layout-edit='1']_#dockLeft_&.is-drop-after::after]:left-auto [html[data-chrome=float][data-toolbar=top][data-layout-edit='1']_#dockLeft_&.is-drop-after::after]:right-[-3px] [html[data-chrome=float][data-toolbar=top][data-layout-edit='1']_#dockLeft_&.is-drop-after::after]:top-0.5 [html[data-chrome=float][data-toolbar=top][data-layout-edit='1']_#dockLeft_&.is-drop-after::after]:bottom-0.5 [html[data-chrome=float][data-toolbar=top][data-layout-edit='1']_#dockLeft_&.is-drop-after::after]:h-auto [html[data-chrome=float][data-toolbar=top][data-layout-edit='1']_#dockLeft_&.is-drop-after::after]:w-0.5";

/** Touch-friendly circular minus badge on shelvable rail buttons in layout-edit mode. */
export const CHROME_FOLD_BADGE_CLASS =
  "chrome-fold absolute top-[-5px] right-[-5px] [html[data-handset='1']_&]:top-0 [html[data-handset='1']_&]:right-0 z-[3] inline-flex h-[18px] w-[18px] cursor-pointer items-center justify-center rounded-full border border-[var(--ui-panel)] bg-[var(--ui-danger,#ef4444)] p-0 text-[13px] font-bold leading-none text-white shadow-[var(--ui-shadow-1)] [transition:transform_120ms_ease] hover:scale-110";

/** Subtle circular lock badge on pinned rail items (brush/eraser) in layout-edit mode. */
export const CHROME_LOCK_BADGE_CLASS =
  "chrome-lock pointer-events-none absolute top-[-5px] right-[-5px] [html[data-handset='1']_&]:top-0 [html[data-handset='1']_&]:right-0 z-[3] inline-flex h-[18px] w-[18px] items-center justify-center rounded-full border border-[var(--ui-line-strong)] bg-[var(--ui-panel-2)] text-[var(--ui-muted)] shadow-[var(--ui-shadow-1)] [&_svg]:h-[10px] [&_svg]:w-[10px] [&_.material-symbols-outlined]:text-[11px]";

/** Circular plus badge on Tool Tray tiles indicating one-tap restore to the toolbar. */
export const CHROME_TRAY_PLUS_BADGE_CLASS =
  "chrome-unshelve-badge pointer-events-none absolute top-1 right-1 inline-flex h-[18px] w-[18px] items-center justify-center rounded-full bg-[var(--ui-accent)] text-[13px] font-bold leading-none text-[var(--ui-on-accent)] shadow-[var(--ui-shadow-1)]";

export const CHROME_BTN_CLASS =
  "chrome-btn flex-auto [.chrome-shelf_&]:!min-h-14 [.chrome-shelf_&]:flex-col [.chrome-shelf_&]:gap-0.5 [.chrome-shelf_&]:!border [.chrome-shelf_&]:!border-[var(--ui-line)] [.chrome-shelf_&]:!rounded-[4px]";

export const CHROME_DRAG_GHOST_CLASS =
  "chrome-drag-ghost pointer-events-none fixed z-[10000] m-0 scale-[1.08] rounded-[10px] bg-[color-mix(in_srgb,var(--ui-panel)_96%,transparent)] opacity-[0.95] shadow-[var(--ui-shadow-3)] ring-1 ring-[color-mix(in_srgb,var(--ui-accent)_45%,transparent)]";

export const CHROME_SHELF_BTN_CLASS =
  "chrome-shelf-btn [[data-layout-edit='1']_&.is-drop]:!shadow-[inset_0_0_0_2px_var(--ui-accent)]";

export const CHROME_SHELF_CLASS =
  "chrome-shelf fixed z-[var(--ui-z-sheet-float)] w-[min(196px,calc(100vw_-_16px))] rounded-r-[var(--ui-radius-card)] border border-[var(--ui-line)] bg-[color-mix(in_srgb,var(--ui-panel)_95%,transparent)] p-2 text-[var(--ui-text)] shadow-[var(--ui-shadow-2)] backdrop-blur-[var(--ui-glass-blur)] backdrop-saturate-[140%]";

export const CHROME_SHELF_GRID_CLASS = "chrome-shelf-grid grid grid-cols-2 gap-1";

export const CHROME_LABEL_CLASS = "chrome-label text-[10px] leading-[1.2]";

export const CHROME_SHELF_EMPTY_CLASS =
  "chrome-shelf-empty m-0 text-[length:var(--ui-font-xs)] text-[var(--ui-muted)]";

/** Subtle non-blocking canvas scrim rendered while layout-edit mode is active. */
export const LAYOUT_EDIT_SCRIM_CLASS =
  "layout-edit-scrim pointer-events-none fixed inset-0 z-[calc(var(--ui-z-dock)-1)] bg-black/22";

/** Positioning wrapper for the floating Tool Tray (centered on desktop, bottom-docked on narrow/mobile). */
export const CHROME_TRAY_HOST_CLASS =
  "chrome-tray-host pointer-events-none fixed inset-0 z-[var(--ui-z-sheet-float)] flex items-center justify-center p-3 [@media(max-width:640px)]:items-end [@media(max-width:640px)]:pb-[calc(14px+env(safe-area-inset-bottom,0px))] [html[data-handset='1']_&]:items-end [html[data-handset='1']_&]:pb-[calc(14px+env(safe-area-inset-bottom,0px))]";

/** Procreate-style floating glass Tool Tray card shown during layout-edit mode. */
export const CHROME_TRAY_CLASS = `chrome-tray pointer-events-auto flex w-full max-w-[min(420px,calc(100vw-24px))] max-h-[min(68vh,520px)] [@media(max-width:640px)]:max-h-[min(52dvh,400px)] [html[data-handset='1']_&]:max-h-[min(52dvh,400px)] flex-col overflow-hidden p-3.5 [transition:border-color_140ms_ease,box-shadow_140ms_ease] ${BOARD_POPOVER_SURFACE_CLASS}`;

/** Tray border highlight when a shelvable rail item hovers over the tray. */
export const CHROME_TRAY_DROP_ACCEPT_CLASS =
  "!border-[var(--ui-accent)] shadow-[0_0_0_2px_color-mix(in_srgb,var(--ui-accent)_32%,transparent),var(--ui-shadow-2)]";

/** Tray border highlight when a pinned rail item (brush/eraser) hovers over the tray. */
export const CHROME_TRAY_DROP_REJECT_CLASS =
  "!border-[color-mix(in_srgb,var(--ui-danger)_65%,transparent)] shadow-[0_0_0_2px_color-mix(in_srgb,var(--ui-danger)_24%,transparent),var(--ui-shadow-2)]";

export const CHROME_TRAY_HEAD_CLASS =
  "mb-2.5 flex flex-none flex-col gap-1 border-b border-[var(--ui-line)] pb-2.5";

export const CHROME_TRAY_HEAD_ROW_CLASS = "flex items-center justify-between gap-2";

export const CHROME_TRAY_TITLE_CLASS =
  "m-0 text-[14px] font-semibold tracking-[0.01em] text-[var(--ui-text)]";

export const CHROME_TRAY_ACTIONS_CLASS = "flex flex-none items-center gap-1.5";

export const CHROME_TRAY_HINT_CLASS =
  "m-0 text-[11px] leading-[1.4] text-[var(--ui-muted)]";

export const CHROME_TRAY_CUE_ACCEPT_CLASS =
  "mb-2 flex items-center justify-center rounded-[9px] bg-[color-mix(in_srgb,var(--ui-accent)_14%,transparent)] px-2.5 py-1.5 text-[12px] font-medium text-[var(--ui-accent)]";

export const CHROME_TRAY_CUE_REJECT_CLASS =
  "mb-2 flex items-center justify-center rounded-[9px] bg-[color-mix(in_srgb,var(--ui-danger)_14%,transparent)] px-2.5 py-1.5 text-[12px] font-medium text-[var(--ui-danger)]";

export const CHROME_TRAY_BODY_CLASS = "min-h-0 flex-1 overflow-y-auto";

export const CHROME_TRAY_GRID_CLASS =
  "chrome-tray-grid grid grid-cols-3 gap-2 [@media(min-width:420px)]:grid-cols-4";

export const CHROME_TRAY_ROW_CLASS =
  "chrome-row is-shelved relative flex cursor-grab touch-none select-none [transition:opacity_140ms_ease,transform_140ms_ease] [&.is-dragging]:opacity-35 [&.is-drop-before::before]:pointer-events-none [&.is-drop-before::before]:absolute [&.is-drop-before::before]:left-[-5px] [&.is-drop-before::before]:top-1 [&.is-drop-before::before]:bottom-1 [&.is-drop-before::before]:z-[2] [&.is-drop-before::before]:w-0.5 [&.is-drop-before::before]:rounded-[1px] [&.is-drop-before::before]:bg-[var(--ui-accent)] [&.is-drop-before::before]:content-[''] [&.is-drop-after::after]:pointer-events-none [&.is-drop-after::after]:absolute [&.is-drop-after::after]:right-[-5px] [&.is-drop-after::after]:top-1 [&.is-drop-after::after]:bottom-1 [&.is-drop-after::after]:z-[2] [&.is-drop-after::after]:w-0.5 [&.is-drop-after::after]:rounded-[1px] [&.is-drop-after::after]:bg-[var(--ui-accent)] [&.is-drop-after::after]:content-['']";

export const CHROME_TRAY_TILE_CLASS =
  "chrome-tray-tile relative flex min-h-[64px] w-full cursor-pointer flex-col items-center justify-center gap-1 rounded-[12px] border border-[var(--ui-line)] bg-[color-mix(in_srgb,var(--ui-panel-2)_74%,transparent)] px-2 py-2 text-[var(--ui-text)] [font-family:inherit] [transition:background_120ms_ease,border-color_120ms_ease] hover:border-[var(--ui-accent)] hover:bg-[var(--ui-panel-3)]";

export const CHROME_TRAY_TILE_LABEL_CLASS =
  "text-[11px] font-medium leading-[1.2] text-[var(--ui-text)]";

export const CHROME_TRAY_EMPTY_CLASS =
  "chrome-tray-empty flex min-h-[112px] flex-col items-center justify-center gap-1.5 rounded-[12px] border border-dashed border-[var(--ui-line-strong)] bg-[color-mix(in_srgb,var(--ui-panel-2)_45%,transparent)] px-4 py-6 text-center text-[12px] text-[var(--ui-muted)] [transition:border-color_140ms_ease,background_140ms_ease,color_140ms_ease]";

export const CHROME_TRAY_EMPTY_ACCEPT_CLASS =
  "!border-[var(--ui-accent)] !bg-[color-mix(in_srgb,var(--ui-accent)_10%,transparent)] !text-[var(--ui-accent)]";

export const CHROME_TRAY_EMPTY_REJECT_CLASS =
  "!border-[color-mix(in_srgb,var(--ui-danger)_65%,transparent)] !bg-[color-mix(in_srgb,var(--ui-danger)_8%,transparent)] !text-[var(--ui-danger)]";
