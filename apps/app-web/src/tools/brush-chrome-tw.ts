// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/** Tailwind utility bundles for the brush library, brush params panel, and S/O preview card. */

/** Nested `svg` size overrides for icon spans; the global icon rule is unlayered. */
export const BRUSH_ICON_14_CLASS = "[&_svg]:!h-3.5 [&_svg]:!w-3.5";
export const BRUSH_ICON_15_CLASS = "[&_svg]:!h-[15px] [&_svg]:!w-[15px]";
export const BRUSH_ICON_12_CLASS = "[&_svg]:!h-3 [&_svg]:!w-3";

export const BRUSH_PREVIEW_CARD_CLASS =
  "brush-preview-card pointer-events-none fixed z-[2100] h-[120px] w-[120px] rounded-[6px] border border-[var(--ui-line)] bg-[var(--ui-panel)] text-[var(--ui-text)] shadow-[var(--ui-shadow-2)]";
export const BRUSH_PREVIEW_LABEL_CLASS =
  "brush-preview-label absolute left-2.5 top-2 text-[13px] font-[650]";
export const BRUSH_PREVIEW_DOT_CLASS =
  "brush-preview-dot absolute left-1/2 top-[58%] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--ui-text)]";

const BRUSH_DROP_MARK_CLASS =
  "[&.is-drop-before::before]:pointer-events-none [&.is-drop-before::before]:absolute [&.is-drop-before::before]:inset-x-0.5 [&.is-drop-before::before]:top-[-2px] [&.is-drop-before::before]:z-[4] [&.is-drop-before::before]:h-0.5 [&.is-drop-before::before]:rounded-[1px] [&.is-drop-before::before]:bg-[var(--ui-accent)] [&.is-drop-before::before]:content-[''] [&.is-drop-after::after]:pointer-events-none [&.is-drop-after::after]:absolute [&.is-drop-after::after]:inset-x-0.5 [&.is-drop-after::after]:bottom-[-2px] [&.is-drop-after::after]:z-[4] [&.is-drop-after::after]:h-0.5 [&.is-drop-after::after]:rounded-[1px] [&.is-drop-after::after]:bg-[var(--ui-accent)] [&.is-drop-after::after]:content-['']";

export const BRUSH_LIBRARY_CLASS =
  "brush-library fixed z-[2100] flex h-auto max-h-[calc(100svh_-_52px_-_12px_-_env(safe-area-inset-bottom,0px))] max-w-[min(396px,calc(100vw_-_16px))] flex-col overflow-hidden rounded-r-[var(--ui-radius-card)] border border-[var(--ui-line)] bg-[color-mix(in_srgb,var(--ui-panel)_95%,transparent)] text-[var(--ui-text)] shadow-[var(--ui-shadow-2)] backdrop-blur-[var(--ui-glass-blur)] backdrop-saturate-[140%] [html[data-chrome=float][data-toolbar=top]_&]:origin-top";
export const BRUSH_LIBRARY_HEAD_CLASS =
  "brush-library-head flex flex-none items-center justify-between gap-2 px-2.5 py-2";
export const BRUSH_LIBRARY_FOOT_CLASS =
  "brush-library-foot flex flex-none items-center justify-between gap-2 px-2.5 py-2";
export const BRUSH_LIBRARY_HEAD_TITLE_CLASS = "text-[13px]";
export const BRUSH_LIBRARY_HEAD_ACTIONS_CLASS =
  "brush-library-head-actions inline-flex items-center gap-0.5";
export const BRUSH_LIBRARY_HEAD_BTN_CLASS =
  "brush-library-head-btn inline-flex h-7 w-7 cursor-pointer items-center justify-center gap-1 rounded-[var(--ui-radius-xs,4px)] border-0 bg-transparent text-[var(--ui-text)] [transition:background_120ms_ease,color_120ms_ease] hover:bg-[var(--ui-hover)] [&.is-active]:!bg-[color-mix(in_srgb,var(--ui-accent)_18%,transparent)] [&.is-active]:!text-[var(--ui-accent)]";
export const BRUSH_LIBRARY_TUNE_CLASS =
  "brush-library-tune inline-flex h-7 w-7 cursor-pointer items-center justify-center gap-1 rounded-[var(--ui-radius-xs,4px)] border-0 bg-transparent text-[var(--ui-text)] [transition:background_120ms_ease,color_120ms_ease] hover:bg-[var(--ui-hover)] [&.is-active]:!bg-[color-mix(in_srgb,var(--ui-accent)_18%,transparent)] [&.is-active]:!text-[var(--ui-accent)]";
export const BRUSH_LIBRARY_CLOSE_CLASS =
  "brush-library-close inline-flex h-7 w-7 cursor-pointer items-center justify-center gap-1 rounded-[var(--ui-radius-xs,4px)] border-0 bg-transparent text-[var(--ui-text)] [transition:background_120ms_ease,color_120ms_ease] hover:bg-[var(--ui-hover)]";
export const BRUSH_LIBRARY_IMPORT_CLASS =
  "brush-library-import inline-flex cursor-pointer items-center justify-center gap-1 border-0 bg-transparent text-inherit disabled:cursor-default disabled:opacity-40";
export const BRUSH_LIBRARY_SEARCH_CLASS =
  "brush-library-search mx-2.5 mb-2 mt-0 h-7 rounded border border-[var(--ui-line)] bg-[var(--ui-panel-2)] px-2 py-0 text-inherit";
export const BRUSH_LIBRARY_BODY_CLASS =
  "brush-library-body flex min-h-0 flex-auto overflow-hidden border-t border-[var(--ui-line)]";
export const BRUSH_LIBRARY_NAV_CLASS =
  "brush-library-nav w-[84px] flex-none touch-pan-y overflow-x-hidden overflow-y-auto border-r border-[var(--ui-line)] bg-[var(--ui-panel-2)] [.brush-library.is-managing_&]:w-[132px]";
export const BRUSH_LIBRARY_CAT_ROW_CLASS =
  "brush-library-cat-row relative flex min-h-9 items-center border-l-2 border-l-transparent [&.is-active]:border-l-[var(--ui-accent)] [&.is-active]:bg-[var(--ui-panel-3)] [&.is-hidden-cat]:opacity-48 [&.is-dragging]:opacity-35 [&.is-drop-target]:bg-[color-mix(in_srgb,var(--ui-accent)_18%,transparent)] [&.is-drop-target]:shadow-[inset_0_0_0_1px_var(--ui-accent)] " +
  BRUSH_DROP_MARK_CLASS;
export const BRUSH_LIBRARY_CAT_CLASS =
  "brush-library-cat flex min-h-9 min-w-0 flex-auto cursor-pointer items-center border-0 bg-transparent px-1.5 py-2 text-left text-[length:12px] text-[var(--ui-muted)] [&.is-active]:text-[var(--ui-text)]";
export const BRUSH_LIBRARY_CAT_LABEL_CLASS =
  "brush-library-cat-label overflow-hidden text-ellipsis whitespace-nowrap";
export const BRUSH_LIBRARY_CAT_ACTIONS_CLASS =
  "brush-library-cat-actions inline-flex flex-none items-center gap-px pr-[3px]";
export const BRUSH_LIBRARY_CAT_BTN_CLASS =
  "brush-library-cat-btn inline-flex h-[22px] w-[22px] cursor-pointer items-center justify-center rounded-[3px] border-0 bg-transparent p-0 text-[var(--ui-muted)] hover:bg-[var(--ui-hover)] hover:text-[var(--ui-text)]";
export const BRUSH_LIBRARY_GRIP_CLASS =
  "brush-library-grip inline-flex h-6 w-[18px] flex-none cursor-grab touch-none items-center justify-center text-[var(--ui-muted)]";
export const BRUSH_LIBRARY_LIST_CLASS =
  "brush-library-list flex min-h-0 min-w-0 flex-auto touch-pan-y flex-col gap-2 overflow-auto px-2 pb-4 pt-2";
export const BRUSH_LIBRARY_CARD_CLASS =
  "brush-library-card relative flex cursor-pointer select-none flex-col gap-1 rounded border border-transparent bg-[var(--ui-panel-3)] p-1.5 text-left text-inherit focus-visible:[outline:1px_solid_var(--ui-accent)] [&.is-active]:border-[var(--ui-accent)] [&.is-picked]:border-[var(--ui-accent)] [&.is-active]:shadow-[inset_0_0_0_1px_var(--ui-accent)] [&.is-picked]:shadow-[inset_0_0_0_1px_var(--ui-accent)] [&.is-dragging]:opacity-35 " +
  BRUSH_DROP_MARK_CLASS;
export const BRUSH_LIBRARY_STAR_CLASS =
  "brush-library-star absolute right-1.5 top-1.5 z-[2] inline-flex h-[26px] w-[26px] cursor-pointer items-center justify-center rounded border-0 bg-[color-mix(in_srgb,var(--ui-panel)_65%,transparent)] p-0 text-[var(--ui-muted)] [transition:color_120ms_ease,background_120ms_ease,transform_120ms_ease] hover:bg-[var(--ui-hover)] hover:text-[var(--ui-text)] [&.is-fav]:!text-[var(--ui-accent)]";
export const BRUSH_LIBRARY_CARD_TOOLS_CLASS =
  "brush-library-card-tools absolute left-1.5 top-1.5 z-[2] inline-flex items-center gap-0.5 rounded bg-[color-mix(in_srgb,var(--ui-panel)_78%,transparent)] px-0.5 py-px";
export const BRUSH_LIBRARY_ASSIGN_BTN_CLASS =
  "brush-library-assign-btn inline-flex h-[22px] w-[22px] cursor-pointer items-center justify-center rounded-[3px] border-0 bg-transparent p-0 text-[var(--ui-muted)] hover:bg-[var(--ui-hover)] hover:text-[var(--ui-text)]";
export const BRUSH_LIBRARY_ASSIGN_POP_CLASS =
  "brush-library-assign-pop flex flex-wrap gap-1 rounded border border-[var(--ui-line)] bg-[var(--ui-panel-2)] p-1";
export const BRUSH_LIBRARY_ASSIGN_ITEM_CLASS =
  "brush-library-assign-item inline-flex h-6 cursor-pointer items-center gap-[3px] rounded-full border border-[var(--ui-line)] bg-[var(--ui-panel-3)] px-[7px] py-0 text-[11px] text-[var(--ui-muted)] [&.is-checked]:border-[var(--ui-accent)] [&.is-checked]:bg-[color-mix(in_srgb,var(--ui-accent)_14%,transparent)] [&.is-checked]:text-[var(--ui-accent)]";
export const BRUSH_DRAG_GHOST_CLASS =
  "brush-drag-ghost pointer-events-none fixed z-[10000] m-0 opacity-[0.92] shadow-[var(--ui-shadow-2)]";
export const BRUSH_LIBRARY_FOOT_HINT_CLASS =
  "brush-library-foot-hint text-[11px] text-[var(--ui-muted)]";
export const BRUSH_LIBRARY_CHECK_CLASS =
  "brush-library-check absolute right-2 top-1.5 text-[var(--ui-muted)] [.brush-library-card.is-picked_&]:text-[var(--ui-accent)]";
export const BRUSH_LIBRARY_STROKE_CLASS =
  "brush-library-stroke block h-14 w-full rounded-[2px] bg-[var(--ui-panel-2)] [&.is-leaf]:mx-auto [&.is-leaf]:!h-20 [&.is-leaf]:w-[min(100%,280px)] [&.is-leaf]:object-fill [.popup-slot-brush-card_&]:h-12";
export const BRUSH_LIBRARY_META_CLASS =
  "brush-library-meta flex justify-between gap-2 text-[length:12px]";
export const BRUSH_LIBRARY_SIZE_CLASS = "brush-library-size text-[var(--ui-muted)]";
export const BRUSH_LIBRARY_EMPTY_CLASS =
  "brush-library-empty mx-1 my-3 text-[length:12px] text-[var(--ui-muted)]";

export const BRUSH_PARAMS_PANEL_CLASS =
  "brush-params-panel fixed z-[2105] flex min-h-0 flex-col overflow-hidden rounded-r-[var(--ui-radius-card)] border border-[var(--ui-line)] bg-[color-mix(in_srgb,var(--ui-panel)_95%,transparent)] text-[var(--ui-text)] shadow-[var(--ui-shadow-2)] backdrop-blur-[var(--ui-glass-blur)] backdrop-saturate-[140%]";
export const BRUSH_PARAMS_HEAD_CLASS =
  "brush-params-head flex flex-none items-center justify-between gap-2 border-b border-[var(--ui-line)] px-2.5 py-2";
export const BRUSH_PARAMS_TITLE_CLASS =
  "brush-params-title flex min-w-0 items-baseline gap-1.5";
export const BRUSH_PARAMS_TITLE_STRONG_CLASS =
  "text-[13px] whitespace-nowrap overflow-hidden text-ellipsis";
export const BRUSH_PARAMS_SUB_CLASS =
  "brush-params-sub flex-none text-[11px] text-[var(--ui-muted)]";
export const BRUSH_PARAMS_HEAD_ACTIONS_CLASS =
  "brush-params-head-actions inline-flex flex-none items-center gap-0.5";
export const BRUSH_PARAMS_ICON_BTN_CLASS =
  "brush-params-icon-btn inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[var(--ui-radius-xs,4px)] border-0 bg-transparent text-[var(--ui-text)] [transition:background_120ms_ease,color_120ms_ease] hover:bg-[var(--ui-hover)]";
export const BRUSH_PARAMS_PREVIEW_CLASS =
  "brush-params-preview mx-2.5 mb-1 mt-2 h-14 flex-none overflow-hidden rounded-[var(--ui-radius-sm,6px)] border border-[var(--ui-line)] bg-[var(--ui-panel-2)] [background-image:linear-gradient(45deg,color-mix(in_srgb,var(--ui-text)_6%,transparent)_25%,transparent_25%),linear-gradient(-45deg,color-mix(in_srgb,var(--ui-text)_6%,transparent)_25%,transparent_25%),linear-gradient(45deg,transparent_75%,color-mix(in_srgb,var(--ui-text)_6%,transparent)_75%),linear-gradient(-45deg,transparent_75%,color-mix(in_srgb,var(--ui-text)_6%,transparent)_75%)] [background-position:0_0,0_7px,7px_-7px,-7px_0] [background-size:14px_14px]";
export const BRUSH_PARAMS_PREVIEW_CANVAS_CLASS =
  "brush-params-preview-canvas block h-full w-full";
export const BRUSH_PARAMS_BODY_CLASS =
  "brush-params-body flex min-h-0 flex-auto flex-col gap-2.5 overflow-y-auto px-2.5 pb-2 pt-1.5";
export const BRUSH_PARAMS_GROUP_CLASS =
  "brush-params-group flex flex-col gap-2 [.brush-params-group_+_&]:border-t [.brush-params-group_+_&]:border-[var(--ui-line)] [.brush-params-group_+_&]:pt-2";
export const BRUSH_PARAMS_GROUP_TITLE_CLASS =
  "brush-params-group-title text-[11px] font-semibold tracking-[0.02em] text-[var(--ui-muted)]";
export const BRUSH_PARAMS_ROW_CLASS =
  "brush-params-row flex cursor-pointer flex-col gap-1 [&.brush-params-check]:flex-row [&.brush-params-check]:items-center [&.brush-params-check]:justify-between";
export const BRUSH_PARAMS_ROW_HEAD_CLASS =
  "brush-params-row-head flex items-center justify-between gap-2 text-[length:12px]";
export const BRUSH_PARAMS_LABEL_CLASS = "brush-params-label text-[var(--ui-text)]";
export const BRUSH_PARAMS_VAL_CLASS =
  "brush-params-val rounded-full border border-[var(--ui-line)] bg-[var(--ui-panel-2)] px-1.5 py-px text-[11px] tabular-nums text-[var(--ui-muted)]";
export const BRUSH_PARAMS_SLIDER_CLASS =
  "brush-params-slider m-0 w-full cursor-pointer [accent-color:var(--ui-accent)]";
export const BRUSH_PARAMS_FOOT_CLASS =
  "brush-params-foot flex flex-none flex-col gap-2 border-t border-[var(--ui-line)] px-2.5 pb-2.5 pt-2";
export const BRUSH_PARAMS_NOTE_CLASS =
  "brush-params-note m-0 text-[11px] leading-[1.45] text-[var(--ui-muted)]";
export const BRUSH_PARAMS_RESET_CLASS =
  "brush-params-reset h-[30px] w-full cursor-pointer rounded-[var(--ui-radius-sm,6px)] border border-[var(--ui-line)] bg-[var(--ui-panel-2)] text-[length:12px] font-medium text-[var(--ui-text)] [transition:background_120ms_ease,border-color_120ms_ease] hover:border-[var(--ui-accent)] hover:bg-[var(--ui-hover)]";
