// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/** Tailwind utility bundles for the layer strip rows, fold/eye/thumb controls, and meta labels. */

export const LAYER_STRIP_CLASS = "layer-strip flex min-h-0 flex-auto flex-col";
export const LAYER_STRIP_TOOLS_CLASS = "layer-strip-tools flex flex-none gap-0.5";
export const LAYER_STRIP_ADD_CLASS =
  "layer-strip-add m-0 mb-0.5 flex h-[30px] min-w-0 flex-[1_1_0] cursor-pointer items-center justify-center gap-1 border border-[var(--ui-line)] bg-[var(--ui-panel-2)] text-[length:var(--ui-font-sm)] font-semibold text-[var(--ui-text)] hover:bg-[var(--ui-panel)]";
export const LAYER_STRIP_ADD_ICON_CLASS = "layer-strip-add-icon text-[length:var(--ui-icon-sm)]";
export const LAYER_STRIP_LIST_CLASS =
  "layer-strip-list min-h-0 flex-auto overflow-auto [&.is-drag-active]:cursor-grabbing [&.is-drag-active]:select-none";
export const LAYER_STRIP_ROW_CLASS =
  "layer-strip-row flex min-h-12 cursor-pointer items-center gap-[var(--ui-space-2)] border-b border-[var(--ui-line)] border-l-2 border-l-transparent bg-[var(--ui-panel-2)] py-[var(--ui-space-1)] pr-[var(--ui-space-1)] pl-[calc(2px_+_var(--layer-depth,0)_*_14px)] text-[var(--ui-text)] hover:bg-[var(--ui-panel-3)] [&.has-tag]:relative [&.is-active]:border-l-[var(--ui-accent)] [&.is-active]:!bg-[var(--ui-accent-weak)] [&.is-active]:text-[var(--ui-text)] [&.is-drag-source]:opacity-40 [&.is-drop-inside]:!bg-[var(--ui-accent-weak)] [&.is-drop-inside]:shadow-[inset_0_0_0_2px_var(--ui-accent)] [&.is-group]:bg-[var(--ui-panel-3)] [&.is-hidden_.layer-strip-name]:opacity-45 [&.is-hidden_.layer-strip-opacity]:opacity-45 [&.is-hidden_.layer-thumb-image]:opacity-45 [&.is-multi:not(.is-active)]:!bg-[color-mix(in_srgb,var(--ui-accent)_8%,transparent)] [&.is-multi]:[outline:1px_solid_var(--ui-accent)] [&.is-multi]:[outline-offset:-1px] [@media(pointer:coarse)]:min-h-14";
export const LAYER_DROP_LINE_CLASS =
  "layer-drop-line pointer-events-none h-0 border-t-2 border-[var(--ui-accent)]";
export const LAYER_FOLD_CLASS =
  "layer-fold inline-flex h-7 w-5 flex-none cursor-pointer items-center justify-center border-0 bg-transparent p-0 text-[var(--ui-muted)] hover:text-[var(--ui-text)] [&.layer-fold-spacer]:cursor-default";
export const LAYER_FOLD_ICON_CLASS =
  "layer-fold-icon text-[length:var(--ui-icon-sm)] [transition:transform_var(--ui-dur)_var(--ui-ease)]";
export const LAYER_THUMB_GROUP_CLASS =
  "layer-thumb-group absolute inset-0 flex items-center justify-center text-[var(--ui-muted)]";
export const LAYER_THUMB_GROUP_ICON_CLASS = "layer-thumb-group-icon text-[length:var(--ui-icon-md)]";
export const LAYER_EYE_CLASS =
  "layer-eye inline-flex h-[var(--ui-hit-pointer)] w-[var(--ui-hit-pointer)] flex-none cursor-pointer items-center justify-center border-0 bg-transparent p-0 text-[var(--ui-muted)] hover:text-[var(--ui-text)] [.layer-strip-row:not(.is-hidden)_&]:text-[var(--ui-text)] [@media(pointer:coarse)]:h-[var(--ui-hit-touch)] [@media(pointer:coarse)]:w-[var(--ui-hit-touch)]";
export const LAYER_EYE_ICON_CLASS = "layer-eye-icon text-[length:var(--ui-icon-sm)]";
export const LAYER_THUMB_CLASS =
  "layer-thumb relative h-[38px] w-[38px] flex-none cursor-pointer border border-[var(--ui-line-control)] bg-[var(--ui-checker-bg)] p-0 [background-image:linear-gradient(45deg,var(--ui-checker)_25%,transparent_25%),linear-gradient(-45deg,var(--ui-checker)_25%,transparent_25%),linear-gradient(45deg,transparent_75%,var(--ui-checker)_75%),linear-gradient(-45deg,transparent_75%,var(--ui-checker)_75%)] [background-position:0_0,0_5px,5px_-5px,-5px_0] [background-size:10px_10px]";
export const LAYER_THUMB_IMAGE_CLASS =
  "layer-thumb-image pointer-events-none block h-full w-full object-contain";
export const LAYER_THUMB_LOCK_CLASS =
  "layer-thumb-lock absolute bottom-[-5px] right-[-5px] flex h-4 w-4 items-center justify-center border border-[var(--ui-bg)] bg-[var(--ui-warn)] text-[var(--ui-bg)]";
export const LAYER_THUMB_ALPHA_LOCK_CLASS =
  "layer-thumb-alpha-lock absolute bottom-[-5px] right-[-5px] flex h-4 w-4 items-center justify-center border border-[var(--ui-bg)] bg-[var(--ui-accent)] text-[var(--ui-on-accent)]";
export const LAYER_THUMB_LOCK_ICON_CLASS = "layer-thumb-lock-icon text-[length:var(--ui-font-sm)]";
export const LAYER_TAG_BAR_CLASS =
  "layer-tag-bar pointer-events-none absolute bottom-[2px] left-0 top-[2px] w-[3px] bg-[var(--layer-tag-color)]";
export const LAYER_CLIP_MARK_CLASS =
  "layer-clip-mark inline-flex w-4 flex-none items-center justify-center text-[var(--ui-accent-strong)]";
export const LAYER_STRIP_REF_CLASS =
  "layer-strip-ref flex-none whitespace-nowrap border border-[var(--ui-accent-line)] bg-[var(--ui-accent-weak)] px-1 py-0 text-[length:var(--ui-font-xs)] leading-[1.4] text-[var(--ui-accent-strong)]";
export const LAYER_ALPHA_LOCK_BTN_CLASS =
  "layer-alpha-lock-btn ml-auto inline-flex h-[var(--ui-hit-pointer)] w-[var(--ui-hit-pointer)] flex-none cursor-pointer items-center justify-center border border-transparent bg-transparent p-0 text-[var(--ui-muted)] hover:border-[var(--ui-line)] hover:bg-[var(--ui-panel-2)] hover:text-[var(--ui-text)] [&.is-on]:!border-[var(--ui-accent-line)] [&.is-on]:bg-[var(--ui-panel-2)] [&.is-on]:!text-[var(--ui-accent-strong)]";
export const LAYER_SETTINGS_BTN_CLASS =
  "layer-settings-btn ml-auto inline-flex h-[var(--ui-hit-pointer)] w-[var(--ui-hit-pointer)] flex-none cursor-pointer items-center justify-center border border-transparent bg-transparent p-0 text-[var(--ui-muted)] hover:border-[var(--ui-line)] hover:bg-[var(--ui-panel-2)] hover:text-[var(--ui-text)] [.layer-alpha-lock-btn_+_&]:ml-0 [&.is-open]:!border-[var(--ui-accent-line)] [&.is-open]:bg-[var(--ui-panel-2)] [&.is-open]:!text-[var(--ui-accent-strong)]";
export const LAYER_STRIP_META_CLASS = "layer-strip-meta flex min-w-0 flex-auto flex-col gap-px";
export const LAYER_STRIP_TITLE_CLASS = "layer-strip-title flex min-w-0 items-center gap-1";
export const LAYER_STRIP_NAME_CLASS =
  "layer-strip-name min-w-0 flex-[0_1_auto] overflow-hidden text-ellipsis whitespace-nowrap text-[length:var(--ui-font-sm)] font-semibold [.layer-strip-row.is-group_&]:font-bold";
export const LAYER_STRIP_BLEND_CLASS =
  "layer-strip-blend flex-none whitespace-nowrap border border-[var(--ui-line)] px-1 py-0 text-[length:var(--ui-font-xs)] leading-[1.4] text-[var(--ui-muted)]";
export const LAYER_STRIP_MASK_CLASS =
  "layer-strip-mask inline-flex flex-none items-center text-[var(--ui-accent-strong)]";
export const LAYER_STRIP_MASK_ICON_CLASS = "layer-strip-mask-icon text-[length:var(--ui-font-sm)]";
export const LAYER_STRIP_OPACITY_CLASS =
  "layer-strip-opacity text-[length:var(--ui-font-xs)] opacity-70";

export const LAYER_CLIP_ICON_CLASS = "layer-clip-icon [&_svg]:!h-3.5 [&_svg]:!w-3.5";
export const LAYER_ALPHA_LOCK_ICON_CLASS = "layer-alpha-lock-icon [&_svg]:!h-4 [&_svg]:!w-4";
export const LAYER_SETTINGS_ICON_CLASS = "layer-settings-icon [&_svg]:!h-4 [&_svg]:!w-4";
