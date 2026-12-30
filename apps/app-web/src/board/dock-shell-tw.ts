// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/** Tailwind utility bundles for shell layout, dock collapse, studio cluster, and engine switch. */

import {
  BOARD_MENU_ITEM_CLASS,
  BOARD_MENU_LIST_CLASS,
  BOARD_POPOVER_SURFACE_CLASS,
} from "../ui/popover-surface-tw";

export const COLLAB_WORKSPACE_LAYOUT_CLASS =
  "[transition:grid-template-columns_var(--ui-dur)_var(--ui-ease)] [&[id=collabWorkspace][data-dock-left=collapsed]:not(.is-sides-swapped):not([data-dock-right=collapsed])]:!grid-cols-[28px_1fr_var(--ws-right-w)] [&.is-sides-swapped[id=collabWorkspace][data-dock-left=collapsed]:not([data-dock-right=collapsed])]:!grid-cols-[var(--ws-right-w)_1fr_28px] [&[id=collabWorkspace][data-dock-right=collapsed]:not(.is-sides-swapped):not([data-dock-left=collapsed])]:!grid-cols-[var(--ws-left-w)_1fr_28px] [&.is-sides-swapped[id=collabWorkspace][data-dock-right=collapsed]:not([data-dock-left=collapsed])]:!grid-cols-[28px_1fr_var(--ws-left-w)] [&[id=collabWorkspace][data-dock-left=collapsed][data-dock-right=collapsed]:not(.is-sides-swapped)]:!grid-cols-[28px_1fr_28px] [&.is-sides-swapped[id=collabWorkspace][data-dock-left=collapsed][data-dock-right=collapsed]]:!grid-cols-[28px_1fr_28px] [html[data-chrome=float]_&[id=collabWorkspace]]:!grid-cols-1 [html[data-chrome=float]_&[id=collabWorkspace][data-dock-left=collapsed]:not([data-dock-right=collapsed])]:!grid-cols-1 [html[data-chrome=float]_&[id=collabWorkspace][data-dock-right=collapsed]:not([data-dock-left=collapsed])]:!grid-cols-1 [html[data-chrome=float]_&[id=collabWorkspace][data-dock-left=collapsed][data-dock-right=collapsed]]:!grid-cols-1 [html[data-handset='1']_&[id=collabWorkspace]]:!grid-cols-1 [html[data-handset='1']_&[id=collabWorkspace][data-dock-left=collapsed]:not([data-dock-right=collapsed])]:!grid-cols-1 [html[data-handset='1']_&[id=collabWorkspace][data-dock-right=collapsed]:not([data-dock-left=collapsed])]:!grid-cols-1 [html[data-handset='1']_&[id=collabWorkspace][data-dock-left=collapsed][data-dock-right=collapsed]]:!grid-cols-1";

export const DOCK_LEFT_LAYOUT_CLASS =
  "[html[data-chrome=float]_&]:!absolute [html[data-chrome=float]_&]:!left-0 [html[data-chrome=float]_&]:!top-1/2 [html[data-chrome=float]_&]:!bottom-auto [html[data-chrome=float]_&]:!w-[var(--ui-rail-w)] [html[data-chrome=float]_&]:!h-max [html[data-chrome=float]_&]:!max-h-[calc(100%_-_16px)] [html[data-chrome=float]_&]:!z-[var(--ui-z-dock)] [html[data-chrome=float]_&]:!overflow-x-hidden [html[data-chrome=float]_&]:!overflow-y-hidden [html[data-chrome=float]_&]:!border-t [html[data-chrome=float]_&]:!border-r [html[data-chrome=float]_&]:!border-b [html[data-chrome=float]_&]:!border-l-0 [html[data-chrome=float]_&]:!border-[var(--ui-line)] [html[data-chrome=float]_&]:!rounded-r-[var(--ui-radius-card)] [html[data-chrome=float]_&]:!bg-[color-mix(in_srgb,var(--ui-panel)_95%,transparent)] [html[data-chrome=float]_&]:!shadow-[var(--ui-shadow-2)] [html[data-chrome=float]_&]:!backdrop-blur-[var(--ui-glass-blur)] [html[data-chrome=float]_&]:!backdrop-saturate-[140%] [html[data-chrome=float]_&]:![transform:translateY(-50%)] [html[data-handset='1']_&]:!absolute [html[data-handset='1']_&]:!left-0 [html[data-handset='1']_&]:!top-1/2 [html[data-handset='1']_&]:!bottom-auto [html[data-handset='1']_&]:!w-[var(--ui-rail-w)] [html[data-handset='1']_&]:!h-max [html[data-handset='1']_&]:!max-h-[calc(100%_-_16px)] [html[data-handset='1']_&]:!z-[var(--ui-z-dock)] [html[data-handset='1']_&]:!overflow-x-hidden [html[data-handset='1']_&]:!overflow-y-hidden [html[data-handset='1']_&]:!border-t [html[data-handset='1']_&]:!border-r [html[data-handset='1']_&]:!border-b [html[data-handset='1']_&]:!border-l-0 [html[data-handset='1']_&]:!border-[var(--ui-line)] [html[data-handset='1']_&]:!rounded-r-[var(--ui-radius-card)] [html[data-handset='1']_&]:!bg-[color-mix(in_srgb,var(--ui-panel)_95%,transparent)] [html[data-handset='1']_&]:!shadow-[var(--ui-shadow-2)] [html[data-handset='1']_&]:!backdrop-blur-[var(--ui-glass-blur)] [html[data-handset='1']_&]:!backdrop-saturate-[140%] [html[data-handset='1']_&]:![transform:translateY(-50%)] [html[data-handset='1']_&]:[@media(orientation:portrait)]:!top-[var(--hcp-safe-top)] [html[data-handset='1']_&]:[@media(orientation:portrait)]:!max-h-[calc(100%_-_var(--hcp-safe-top))] [html[data-handset='1']_&]:[@media(orientation:portrait)]:![transform:none] [#collabWorkspace[data-dock-left=collapsed]_&[id=dockLeft]]:!overflow-hidden";

export const DOCK_RIGHT_CLASS =
  "relative !grid-rows-[auto_0_minmax(0,1fr)] [[data-dock-right=collapsed]_&]:!flex [html[data-chrome=float]_[data-dock-right=collapsed]_&]:!hidden";

export const DOCK_RIGHT_TOP_CLASS =
  "[[data-dock-right=collapsed]_&]:!hidden [&_.ws-panel-head]:!pr-[32px]";
export const DOCK_RIGHT_BOTTOM_CLASS = "[[data-dock-right=collapsed]_&]:!hidden";

export const DOCK_COLLAPSE_CLASS =
  "dock-collapse [[data-layout-edit='1']_&]:pointer-events-none absolute right-[2px] top-[2px] z-[4] m-0 h-7 w-7 p-0 !inline-flex !flex-none !cursor-pointer !items-center !justify-center !rounded-none !border-0 !bg-transparent !text-[var(--ui-muted)] hover:!bg-[var(--ui-panel-3)] hover:!text-[var(--ui-text)] [[data-dock-right=collapsed]_&]:static [[data-dock-right=collapsed]_&]:!flex-1 [[data-dock-right=collapsed]_&]:!w-full [[data-dock-right=collapsed]_&]:!h-full";

export const DOCK_COLLAPSE_ICON_CLASS =
  "dock-collapse-icon block h-2 w-2 -mt-0.5 overflow-hidden border-r-2 border-b-2 border-current text-[0px] leading-[0] [transform:rotate(-45deg)] [&>*]:hidden [[data-dock-right=collapsed]_[data-dock-collapse=right]_&]:[transform:rotate(135deg)]";

export const TOOL_RAIL_MOUNT_CLASS =
  "flex flex-none min-h-0 flex-col items-stretch overflow-visible [[data-dock-left=collapsed]_&]:hidden [html[data-chrome=float]_[data-dock-left=collapsed]_&]:flex [html[data-handset='1']_[data-dock-left=collapsed]_&]:flex";

export const CHROME_SHELF_MOUNT_CLASS =
  "flex flex-none flex-col border-t border-[var(--ui-line)] [[data-dock-left=collapsed]_&]:hidden [html[data-chrome=float]_[data-dock-left=collapsed]_&]:flex [html[data-handset='1']_[data-dock-left=collapsed]_&]:flex";

export const STUDIO_CLUSTER_CLASS =
  "studio-cluster absolute right-0 top-[var(--hcp-safe-top)] z-[calc(var(--ui-z-tooltip)_-_1)] flex h-[36px] box-border items-center overflow-hidden border-b border-l border-r-0 border-t-0 border-[var(--ui-line)] rounded-l-[8px] bg-[color-mix(in_srgb,var(--ui-panel)_95%,transparent)] px-[2px] shadow-[var(--ui-shadow-2)] backdrop-blur-[var(--ui-glass-blur)] backdrop-saturate-[140%] [[data-layout-edit='1']_&]:pointer-events-none [&.is-more-open]:overflow-visible [&.is-wrench-open]:overflow-visible";

export const STUDIO_CLUSTER_BTN_CLASS =
  "ws-btn studio-cluster-btn inline-flex h-[32px] w-[32px] items-center justify-center !min-h-[32px] !min-w-[32px] !cursor-pointer !rounded-[4px] !border-0 !bg-transparent !p-0 !text-[var(--ui-muted)] !shadow-none hover:!bg-[var(--ui-panel-3)] hover:!text-[var(--ui-text)] hover:!shadow-none active:!shadow-none [&.is-layers-open]:!bg-[var(--ui-panel-3)] [&.is-layers-open]:!text-[var(--ui-accent)] [&.is-layers-open]:!shadow-none [&.is-layers-open]:hover:!bg-[var(--ui-panel-3)] [&.is-layers-open]:hover:!text-[var(--ui-accent)] [&.is-layers-open]:hover:!shadow-none";

export const STUDIO_CLUSTER_SEP_CLASS =
  "studio-cluster-sep mx-1 my-0 h-4 w-px bg-[var(--ui-line-strong)]";

export const STUDIO_MORE_CLASS = "studio-more relative inline-flex";

export const STUDIO_MORE_MENU_CLASS = `studio-more-menu absolute right-0 top-[calc(100%_+_8px)] z-[6] min-w-[172px] !origin-top-right ${BOARD_POPOVER_SURFACE_CLASS} ${BOARD_MENU_LIST_CLASS}`;

export const STUDIO_WRENCH_MENU_CLASS = `studio-wrench-menu absolute right-0 top-[calc(100%_+_8px)] z-[6] min-w-[164px] !origin-top-right ${BOARD_POPOVER_SURFACE_CLASS} ${BOARD_MENU_LIST_CLASS}`;

export const STUDIO_MORE_ITEM_CLASS = BOARD_MENU_ITEM_CLASS;

export const STUDIO_PLUGIN_MENU_CLASS = "studio-plugin-menu flex flex-col gap-0.5 pl-3";

export const ENGINE_SWITCH_CLASS =
  "engine-switch gap-[6px] cursor-pointer !hidden [html[data-debug='1']_&]:!inline-flex";
