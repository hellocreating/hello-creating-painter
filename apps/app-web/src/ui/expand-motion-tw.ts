// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/** Tailwind utility bundles for the shared expand/collapse motion system. */

export const EXPAND_SHEET_CLASS =
  "ui-expand is-sheet box-border origin-top [transition:opacity_var(--ui-spring),transform_var(--ui-spring),visibility_var(--ui-spring)] [transform:translate3d(0,-6px,0)] invisible pointer-events-none opacity-0 data-[expand=open]:visible data-[expand=open]:[transform:none] data-[expand=open]:pointer-events-auto data-[expand=open]:opacity-100";

export const EXPAND_SHEET_FROM_RIGHT_CLASS =
  "ui-expand is-sheet is-from-right box-border origin-top [transition:opacity_var(--ui-spring),transform_var(--ui-spring),visibility_var(--ui-spring)] [transform:translate3d(8px,0,0)] invisible pointer-events-none opacity-0 data-[expand=open]:visible data-[expand=open]:[transform:none] data-[expand=open]:pointer-events-auto data-[expand=open]:opacity-100";

export const EXPAND_POPOVER_CLASS =
  "ui-expand is-popover [transition:opacity_var(--ui-dur-fast)_var(--ui-ease),transform_var(--ui-dur-fast)_var(--ui-ease),visibility_var(--ui-dur-fast)_var(--ui-ease)] [transform:translate3d(0,2px,0)] invisible pointer-events-none opacity-0 data-[expand=open]:visible data-[expand=open]:[transform:none] data-[expand=open]:pointer-events-auto data-[expand=open]:opacity-100";

export const EXPAND_FOLD_CLASS =
  "ui-expand is-fold grid grid-rows-[0fr] [transition:grid-template-rows_var(--ui-dur)_var(--ui-ease)] data-[expand=open]:grid-rows-[1fr]";

export const EXPAND_MODAL_CLASS =
  "ui-expand is-modal [transition:opacity_var(--ui-spring),transform_var(--ui-spring),visibility_var(--ui-spring)] [transform:translate3d(0,6px,0)] invisible pointer-events-none opacity-0 data-[expand=open]:visible data-[expand=open]:[transform:none] data-[expand=open]:pointer-events-auto data-[expand=open]:opacity-100";

export const EXPAND_SCRIM_CLASS =
  "ui-expand is-scrim [transition:opacity_var(--ui-dur)_var(--ui-ease),visibility_var(--ui-dur)_var(--ui-ease)] invisible pointer-events-none opacity-0 data-[expand=open]:visible data-[expand=open]:pointer-events-auto data-[expand=open]:opacity-100";

export const EXPAND_MODAL_PANEL_CLASS =
  "ui-expand-modal-panel [.ui-expand-scrim-enter-active_&]:[transition:opacity_var(--ui-spring),transform_var(--ui-spring)] [.ui-expand-scrim-leave-active_&]:[transition:opacity_var(--ui-spring),transform_var(--ui-spring)] [.ui-expand-scrim-enter-from_&]:[transform:translate3d(0,6px,0)] [.ui-expand-scrim-enter-from_&]:opacity-0 [.ui-expand-scrim-leave-to_&]:[transform:translate3d(0,6px,0)] [.ui-expand-scrim-leave-to_&]:opacity-0";

export const EXPAND_POPOVER_TRANSITION = {
  enterActiveClass:
    "[transition:opacity_var(--ui-dur-fast)_var(--ui-ease),transform_var(--ui-dur-fast)_var(--ui-ease)]",
  leaveActiveClass:
    "[transition:opacity_var(--ui-dur-fast)_var(--ui-ease),transform_var(--ui-dur-fast)_var(--ui-ease)]",
  enterFromClass: "[transform:translate3d(0,2px,0)] opacity-0",
  leaveToClass: "[transform:translate3d(0,2px,0)] opacity-0",
};

export const EXPAND_POP_TRANSITION = {
  enterActiveClass: "origin-center [transition:opacity_var(--ui-spring),transform_var(--ui-spring)]",
  leaveActiveClass: "origin-center [transition:opacity_var(--ui-spring),transform_var(--ui-spring)]",
  enterFromClass: "[transform:scale(0.94)] opacity-0",
  leaveToClass: "[transform:scale(0.94)] opacity-0",
};

export const EXPAND_SCRIM_TRANSITION = {
  enterActiveClass: "[transition:opacity_var(--ui-dur)_var(--ui-ease),visibility_var(--ui-dur)_var(--ui-ease)]",
  leaveActiveClass: "[transition:opacity_var(--ui-dur)_var(--ui-ease),visibility_var(--ui-dur)_var(--ui-ease)]",
  enterFromClass: "opacity-0",
  leaveToClass: "opacity-0",
};

export const EXPAND_SHEET_TRANSITION = {
  enterActiveClass: "[transition:opacity_var(--ui-spring),transform_var(--ui-spring)]",
  leaveActiveClass: "[transition:opacity_var(--ui-spring),transform_var(--ui-spring)]",
  enterFromClass: "[transform:translate3d(0,-6px,0)] opacity-0",
  leaveToClass: "[transform:translate3d(0,-6px,0)] opacity-0",
};

export const EXPAND_MODAL_TRANSITION = {
  enterActiveClass: "[transition:opacity_var(--ui-spring),transform_var(--ui-spring)]",
  leaveActiveClass: "[transition:opacity_var(--ui-spring),transform_var(--ui-spring)]",
  enterFromClass: "[transform:translate3d(0,6px,0)] opacity-0",
  leaveToClass: "[transform:translate3d(0,6px,0)] opacity-0",
};
