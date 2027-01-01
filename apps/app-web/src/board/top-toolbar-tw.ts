// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/** Tailwind utility bundles for float chrome when the toolbar is pinned to the top edge. */

import { PROXIMITY_HIDE_CLASS } from "../ui/shell-tw";

export const TOOLBAR_DOCK_LEFT_CLASS =
  "[html[data-chrome=float][data-toolbar=top]_&]:!fixed [html[data-chrome=float][data-toolbar=top]_&]:!left-0 [html[data-chrome=float][data-toolbar=top]_&]:!right-0 [html[data-chrome=float][data-toolbar=top]_&]:!top-0 [html[data-chrome=float][data-toolbar=top]_&]:!bottom-auto [html[data-chrome=float][data-toolbar=top]_&]:!z-[var(--ui-z-sheet)] [html[data-chrome=float][data-toolbar=top]_&]:!h-[calc(48px_+_var(--hcp-safe-top))] [html[data-chrome=float][data-toolbar=top]_&]:!max-h-[calc(48px_+_var(--hcp-safe-top))] [html[data-chrome=float][data-toolbar=top]_&]:!min-h-[calc(48px_+_var(--hcp-safe-top))] [html[data-chrome=float][data-toolbar=top]_&]:!w-auto [html[data-chrome=float][data-toolbar=top]_&]:!flex-row [html[data-chrome=float][data-toolbar=top]_&]:!items-center [html[data-chrome=float][data-toolbar=top]_&]:!justify-end [html[data-chrome=float][data-toolbar=top]_&]:!gap-[2px] [html[data-chrome=float][data-toolbar=top]_&]:!m-0 [html[data-chrome=float][data-toolbar=top]_&]:!box-border [html[data-chrome=float][data-toolbar=top]_&]:!border-t-0 [html[data-chrome=float][data-toolbar=top]_&]:!border-l-0 [html[data-chrome=float][data-toolbar=top]_&]:!border-r-0 [html[data-chrome=float][data-toolbar=top]_&]:!border-b [html[data-chrome=float][data-toolbar=top]_&]:!border-b-[var(--ui-line)] [html[data-chrome=float][data-toolbar=top]_&]:!rounded-none [html[data-chrome=float][data-toolbar=top]_&]:!bg-[var(--ui-panel)] [html[data-chrome=float][data-toolbar=top]_&]:![backdrop-filter:none] [html[data-chrome=float][data-toolbar=top]_&]:![-webkit-backdrop-filter:none] [html[data-chrome=float][data-toolbar=top]_&]:!shadow-[var(--ui-shadow-1)] [html[data-chrome=float][data-toolbar=top]_&]:!overflow-visible [html[data-chrome=float][data-toolbar=top]_&]:!transform-none [html[data-chrome=float][data-toolbar=top]_&]:!pt-[var(--hcp-safe-top)] [html[data-chrome=float][data-toolbar=top]_&]:!pr-[calc(132px_+_var(--hcp-safe-right))] [html[data-chrome=float][data-toolbar=top]_&]:!pb-0 [html[data-chrome=float][data-toolbar=top]_&]:!pl-[calc(128px_+_var(--hcp-safe-left))] [html[data-chrome=float][data-toolbar=top][data-toolbar-dir=ltr]_&]:!justify-start [html[data-chrome=float][data-handset='1'][data-toolbar=top]_&]:!pt-[var(--hcp-safe-top)] [html[data-chrome=float][data-handset='1'][data-toolbar=top]_&]:!pr-[calc(136px_+_var(--hcp-safe-right))] [html[data-chrome=float][data-handset='1'][data-toolbar=top]_&]:!pb-0 [html[data-chrome=float][data-handset='1'][data-toolbar=top]_&]:!pl-[calc(8px_+_var(--hcp-safe-left))] [html[data-chrome=float][data-handset='1'][data-toolbar=top]_&]:!overflow-hidden [html[data-chrome=float][data-handset='1'][data-toolbar=top]_&]:!justify-start";

export const TOOLBAR_MOUNT_CLASS =
  "[html[data-chrome=float][data-toolbar=top]_#dockLeft_&]:!flex-row [html[data-chrome=float][data-toolbar=top]_#dockLeft_&]:!items-center [html[data-chrome=float][data-toolbar=top]_#dockLeft_&]:!flex-none [html[data-chrome=float][data-toolbar=top]_#dockLeft_&]:!min-w-0 [html[data-chrome=float][data-toolbar=top]_#dockLeft_&]:!min-h-0 [html[data-chrome=float][data-toolbar=top]_#dockLeft_&]:!overflow-visible [html[data-chrome=float][data-handset='1'][data-toolbar=top]_#dockLeft_&]:!flex-[0_1_auto] [html[data-chrome=float][data-handset='1'][data-toolbar=top]_#dockLeft_&]:!min-w-0 [html[data-chrome=float][data-handset='1'][data-toolbar=top]_#dockLeft_&]:!overflow-x-auto [html[data-chrome=float][data-handset='1'][data-toolbar=top]_#dockLeft_&]:![scrollbar-width:none]";

export const TOOLBAR_TOOL_RAIL_ACTIVE_CLASS =
  "[html[data-chrome=float][data-toolbar=top]_#dockLeft_&.is-active]:!shadow-[inset_0_3px_0_var(--ui-accent)]";

export const STUDIO_CLUSTER_TOP_TOOLBAR_CLASS =
  "[html[data-chrome=float][data-toolbar=top]_&]:!fixed [html[data-chrome=float][data-toolbar=top]_&]:!top-[calc(6px_+_var(--hcp-safe-top))] [html[data-chrome=float][data-toolbar=top]_&]:!right-[8px] [html[data-chrome=float][data-toolbar=top]_&]:!z-[calc(var(--ui-z-tooltip)_-_1)] [html[data-chrome=float][data-toolbar=top]_&]:!bg-transparent [html[data-chrome=float][data-toolbar=top]_&]:!border-transparent [html[data-chrome=float][data-toolbar=top]_&]:!shadow-none [html[data-chrome=float][data-toolbar=top]_&]:![backdrop-filter:none] [html[data-chrome=float][data-toolbar=top]_&]:![-webkit-backdrop-filter:none] [html[data-chrome=float][data-handset='1'][data-toolbar=top]_&]:!top-[calc(4px_+_var(--hcp-safe-top))]";

export const STUDIO_CLUSTER_HANDSET_CLASS = "[html[data-handset='1']_&]:!h-10";

export const STUDIO_CLUSTER_BTN_HANDSET_CLASS =
  "[html[data-handset='1']_&]:!h-9 [html[data-handset='1']_&]:!w-9 [html[data-handset='1']_&]:!min-h-9 [html[data-handset='1']_&]:!min-w-9";

export const STUDIO_CLUSTER_SEP_TOP_TOOLBAR_CLASS =
  "[html[data-chrome=float][data-toolbar=top]_&]:hidden";

export const STUDIO_HISTORY_TOP_TOOLBAR_CLASS = `studio-history-group ${PROXIMITY_HIDE_CLASS} [html[data-chrome=float][data-toolbar=top]_&]:!fixed [html[data-chrome=float][data-toolbar=top]_&]:!left-0 [html[data-chrome=float][data-toolbar=top]_&]:!top-[calc(50%_+_16px_+_min(132px,24dvh)_+_2px)] [html[data-chrome=float][data-toolbar=top]_&]:!w-[44px] [html[data-chrome=float][data-toolbar=top]_&]:!z-[calc(var(--ui-z-sheet)_+_1)] [html[data-chrome=float][data-toolbar=top]_&]:!inline-flex [html[data-chrome=float][data-toolbar=top]_&]:!flex-col [html[data-chrome=float][data-toolbar=top]_&]:!items-center [html[data-chrome=float][data-toolbar=top]_&]:!gap-[2px]`;
