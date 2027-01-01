// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Renders one plugin panel in one of four shared HCP chrome modes:
 * - `window` (default, also `side` / `bottom`): draggable & resizable floating card with bounds memory.
 * - `page` (also `fullscreen`): full-viewport page with back button, optional side tabs, and dialog-shell focus trap.
 * - `popup`: button-anchored flyout with smart edge flipping and popover expand motion.
 * - `modal`: centered dialog reusing `ui/dialog.ts` directly (single title and single close lifecycle).
 */

import { UI_BTN_CLASS } from "../ui/ui-tw";
import {
  SETTINGS_BODY_CLASS,
  SETTINGS_HEAD_CLASS,
  SETTINGS_MAIN_CLASS,
  SETTINGS_NAV_CLASS,
  SETTINGS_NAV_ITEM_CLASS,
  SETTINGS_TITLE_CLASS,
} from "../ui/settings-tw";
import { iconHtml } from "../icons";
import { confirmAction } from "../ui/confirm";
import { openDialog, type DialogHandle } from "../ui/dialog";
import { attachDialogShell, type DialogShell } from "../ui/dialog-shell";
import { mountExpandOpen, setExpandOpen } from "../ui/expand-motion";
import { platformHost } from "../platform-host";
import {
  extractPageTabs,
  patchPluginMeters,
  readPluginValues,
  renderPluginTree,
  type ExtractedPageTabs,
} from "./plugin-ui";
import { bindFloatingWindow, placeAnchoredPopup } from "./plugin-window";

type PanelEventSender = (pluginId: string, panelId: string, event: string) => Promise<void>;
let sendPanelEvent: PanelEventSender | null = null;

/** Bridge installs the worker call. The panel module does not import the bridge. */
export function bindPanelEventSender(sender: PanelEventSender | null): void {
  sendPanelEvent = sender;
}

export type PanelRequest = {
  plugin: string;
  pluginName: string;
  id: string;
  title: string;
  location: string;
  tree: unknown;
  width?: number;
  height?: number;
  minWidth?: number;
  minHeight?: number;
  resizable?: boolean;
  rememberBounds?: boolean;
};

type PanelMode = "window" | "page" | "popup" | "modal";

/** Shared glass card chrome for floating and popup plugin panels (`--ui-z-sheet-float` keeps windows above `#mobilePalettePuck`). */
const PANEL_BASE_CLASS =
  "plugin-panel box-border z-[var(--ui-z-sheet-float)] rounded-[var(--ui-radius-card)] border border-[var(--ui-line-strong)] bg-[var(--ui-panel-glass,var(--ui-panel))] text-[var(--ui-text)] shadow-[var(--ui-shadow-3)] backdrop-blur-[var(--ui-glass-blur,12px)]";

/** Hides the board shell while a full-viewport plugin page is open. */
function setBoardShellHidden(hidden: boolean): void {
  document.querySelectorAll(".hcp-shell.room-screen").forEach((el) => {
    el.classList.toggle("invisible", hidden);
  });
}

type OpenPanel = {
  plugin: string;
  id: string;
  mode: PanelMode;
  root: HTMLElement;
  host: HTMLElement;
  body: HTMLElement;
  values: Record<string, unknown>;
  dispose: (() => void) | null;
  dialogHandle?: DialogHandle;
  pageTabs?: { id: string; activeId: string; nav: HTMLElement } | null;
};

let openPanel: OpenPanel | null = null;
let liveFrame = 0;
let liveSend: (() => void) | null = null;
/** Button rectangle captured when a rail, corner, or menu click starts a command. */
let popupAnchor: DOMRect | null = null;

/**
 * Remembers the button that should anchor the next plugin popup.
 * Pass null when the command did not start from a specific button.
 */
export function notePluginPopupAnchor(anchor: HTMLElement | null): void {
  popupAnchor = anchor ? anchor.getBoundingClientRect() : null;
}

/** Normalizes panel location aliases onto the four supported chrome modes. */
function normalizeMode(location: string): PanelMode {
  if (location === "modal") return "modal";
  if (location === "popup") return "popup";
  if (location === "page" || location === "fullscreen") return "page";
  return "window";
}

/** Builds the display title shown in window headers and dialog bars. */
function panelTitleText(request: PanelRequest): string {
  return request.title ? `${request.pluginName} · ${request.title}` : request.pluginName;
}

/** Opens one panel, replacing any previously open panel from the same plugin (or toggling an identical popup). */
export function openPluginPanel(request: PanelRequest): void {
  const mode = normalizeMode(request.location);
  if (mode === "popup" && openPanel && openPanel.mode === "popup" && openPanel.plugin === request.plugin && openPanel.id === request.id) {
    closePluginPanel(request.plugin);
    return;
  }
  closePluginPanel(request.plugin);

  if (mode === "modal") {
    openModalPanel(request);
    return;
  }
  if (mode === "page") {
    openPagePanel(request);
    return;
  }
  if (mode === "popup") {
    openPopupPanel(request);
    return;
  }
  openFloatingPanel(request);
}

/** Opens a centered modal dialog using `openDialog` directly without nested headers. */
function openModalPanel(request: PanelRequest): void {
  const values: Record<string, unknown> = {};
  const body = document.createElement("div");
  body.className = "plugin-dialog-body mt-2 flex max-h-[min(60vh,460px)] flex-col gap-2.5 overflow-auto";
  renderPluginTree(request.tree, body, values, (controlId, tabId) => {
    void sendLivePanelEvent(request, body, values, controlId, tabId);
  });
  bindPanelControls(request, body, values);

  const handle = openDialog({
    title: panelTitleText(request),
    body,
    buttons: [{ label: "关闭", value: "close" }],
    className: "plugin-modal-dialog",
  });
  const entry: OpenPanel = {
    plugin: request.plugin,
    id: request.id,
    mode: "modal",
    root: handle.dialog,
    host: handle.dialog,
    body,
    values,
    dispose: null,
    dialogHandle: handle,
  };
  openPanel = entry;
  void handle.result.then(() => {
    if (openPanel === entry) openPanel = null;
  });
}

/** Opens a draggable, resizable floating window card with bounds persistence and popover motion. */
function openFloatingPanel(request: PanelRequest): void {
  const root = document.createElement("section");
  root.className = `${PANEL_BASE_CLASS} plugin-panel-window fixed flex min-h-0 min-w-0 flex-col overflow-hidden`;
  root.dataset.pluginPanel = request.plugin;
  root.setAttribute("role", "region");
  root.setAttribute("aria-label", panelTitleText(request));

  const head = document.createElement("header");
  head.className =
    "plugin-panel-head flex cursor-move select-none items-center justify-between gap-2 border-b border-[var(--ui-line)] py-2 pl-3.5 pr-2.5 [touch-action:none]";
  const title = document.createElement("span");
  title.className = "plugin-panel-title min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-[13px] font-semibold";
  title.textContent = panelTitleText(request);
  const close = document.createElement("button");
  close.type = "button";
  close.className = `${UI_BTN_CLASS} is-icon plugin-panel-close h-9 w-9 shrink-0 rounded-[var(--ui-radius-card)] p-0 [touch-action:manipulation]`;
  close.setAttribute("aria-label", "关闭");
  close.innerHTML = iconHtml("close");
  close.addEventListener("pointerdown", (event) => {
    event.stopPropagation();
  });
  close.addEventListener("click", () => closePluginPanel(request.plugin));
  head.append(title, close);

  const body = document.createElement("div");
  body.className = "plugin-dialog-body flex min-h-0 flex-1 flex-col gap-2.5 overflow-auto px-3.5 py-3";
  const values: Record<string, unknown> = {};
  renderPluginTree(request.tree, body, values, (controlId, tabId) => {
    void sendLivePanelEvent(request, body, values, controlId, tabId);
  });
  bindPanelControls(request, body, values);

  root.append(head, body);

  const canResize = request.resizable !== false;
  let handle: HTMLElement | null = null;
  if (canResize) {
    handle = document.createElement("div");
    handle.className =
      "plugin-panel-resize absolute bottom-0.5 right-0.5 h-4 w-4 cursor-nwse-resize rounded-br-[var(--ui-radius-card)] opacity-55 [touch-action:none] [background:linear-gradient(135deg,transparent_45%,var(--ui-line-strong)_45%,var(--ui-line-strong)_55%,transparent_55%,transparent_70%,var(--ui-line-strong)_70%,var(--ui-line-strong)_80%,transparent_80%)] hover:opacity-100";
    handle.setAttribute("aria-hidden", "true");
    root.append(handle);
  }

  document.body.append(root);
  mountExpandOpen(root, "popover");

  const disposeWindow = bindFloatingWindow(root, head, handle, {
    storageKey: request.rememberBounds === false ? undefined : `${request.plugin}:${request.id}`,
    defaultWidth: request.width,
    defaultHeight: request.height,
    minWidth: request.minWidth,
    minHeight: request.minHeight,
    resizable: canResize,
    onBoundsChange: () => {
      platformHost.scheduleUiOverlayRefresh();
    },
  });
  platformHost.scheduleUiOverlayRefresh();
  const onKey = (event: KeyboardEvent): void => {
    if (event.key !== "Escape") return;
    if (!root.contains(document.activeElement)) return;
    event.preventDefault();
    closePluginPanel(request.plugin);
  };
  root.addEventListener("keydown", onKey);

  openPanel = {
    plugin: request.plugin,
    id: request.id,
    mode: "window",
    root,
    host: root,
    body,
    values,
    dispose: () => {
      root.removeEventListener("keydown", onKey);
      disposeWindow();
    },
  };
}

/** Opens a full-viewport page window reusing `SettingsDialog` header/nav/body classes. */
function openPagePanel(request: PanelRequest): void {
  const root = document.createElement("section");
  root.className = "plugin-page fixed inset-0 z-[var(--ui-z-modal)] flex flex-col bg-[var(--ui-bg)] text-[var(--ui-text)]";
  root.dataset.pluginPanel = request.plugin;
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-label", panelTitleText(request));

  const head = document.createElement("header");
  head.className = `${SETTINGS_HEAD_CLASS} plugin-page-head !justify-start !gap-2.5 !bg-[var(--ui-panel)]`;
  const back = document.createElement("button");
  back.type = "button";
  back.className =
    "plugin-page-back inline-flex cursor-pointer items-center gap-1.5 rounded-[var(--ui-radius-card)] border-0 bg-transparent px-2.5 py-1.5 text-[13px] text-[var(--ui-text)] hover:bg-[var(--ui-panel-3)]";
  back.setAttribute("aria-label", "返回");
  const backIcon = document.createElement("span");
  backIcon.innerHTML = iconHtml("arrow_back");
  const backLabel = document.createElement("span");
  backLabel.textContent = "返回";
  back.append(backIcon, backLabel);
  back.addEventListener("click", () => closePluginPanel(request.plugin));

  const title = document.createElement("span");
  title.className = `${SETTINGS_TITLE_CLASS} plugin-page-title`;
  title.textContent = panelTitleText(request);
  head.append(back, title);

  const body = document.createElement("div");
  body.className =
    `${SETTINGS_BODY_CLASS} plugin-dialog-body !flex !min-h-0 !flex-1 !flex-col !gap-2.5 !overflow-auto !px-5 !py-4`;
  const values: Record<string, unknown> = {};
  const extracted = extractPageTabs(request.tree);
  let pageTabs: OpenPanel["pageTabs"] = null;

  if (extracted) {
    const main = document.createElement("div");
    main.className = `${SETTINGS_MAIN_CLASS} plugin-page-main !flex !min-h-0 !flex-1 max-[640px]:!flex-col`;
    const nav = document.createElement("nav");
    nav.className =
      `${SETTINGS_NAV_CLASS} plugin-page-nav !w-[160px] !bg-[var(--ui-panel)] max-[640px]:!w-auto max-[640px]:!flex-row max-[640px]:!overflow-x-auto max-[640px]:!border-r-0 max-[640px]:!border-b max-[640px]:!border-[var(--ui-line)] max-[640px]:!px-2 max-[640px]:!py-1.5`;
    nav.setAttribute("aria-label", "页面分类");
    pageTabs = { id: extracted.id, activeId: extracted.activeId, nav };
    renderPageTabs(request, extracted, nav, body, values, pageTabs);
    main.append(nav, body);
    root.append(head, main);
  } else {
    renderPluginTree(request.tree, body, values, (controlId, tabId) => {
      void sendLivePanelEvent(request, body, values, controlId, tabId);
    });
    root.append(head, body);
  }
  bindPanelControls(request, body, values);

  setBoardShellHidden(true);
  document.body.append(root);
  mountExpandOpen(root, "modal");

  const shell: DialogShell = attachDialogShell({
    dialog: root,
    onDismiss: () => closePluginPanel(request.plugin),
  });

  openPanel = {
    plugin: request.plugin,
    id: request.id,
    mode: "page",
    root,
    host: root,
    body,
    values,
    pageTabs,
    dispose: () => {
      shell.release();
      setBoardShellHidden(false);
    },
  };
}

/** Populates the full-page side nav from top-level `tabs` and switches body content smoothly. */
function renderPageTabs(
  request: PanelRequest,
  extracted: ExtractedPageTabs,
  nav: HTMLElement,
  body: HTMLElement,
  values: Record<string, unknown>,
  state: NonNullable<OpenPanel["pageTabs"]>,
): void {
  const buttons = new Map<string, HTMLButtonElement>();

  /** Activates one page tab and renders its child controls inside the shared settings body. */
  function activateTab(tabId: string, notifyHost: boolean): void {
    const spec = extracted.tabs.find((tab) => tab.id === tabId) ?? extracted.tabs[0];
    if (!spec) return;
    state.activeId = spec.id;
    if (extracted.id) values[extracted.id] = spec.id;
    for (const [id, btn] of buttons.entries()) {
      const selected = id === spec.id;
      btn.classList.toggle("is-active", selected);
      btn.setAttribute("aria-selected", selected ? "true" : "false");
    }
    body.replaceChildren();
    for (const child of spec.children ?? []) {
      renderPluginTree(child, body, values, (controlId, nextTabId) => {
        void sendLivePanelEvent(request, body, values, controlId, nextTabId);
      });
    }
    if (notifyHost && extracted.id) {
      void sendLivePanelEvent(request, body, values, extracted.id, spec.id);
    }
  }

  nav.replaceChildren();
  for (const tab of extracted.tabs) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = SETTINGS_NAV_ITEM_CLASS;
    item.setAttribute("role", "tab");
    if (tab.icon) {
      const icon = document.createElement("span");
      icon.innerHTML = iconHtml(tab.icon);
      item.append(icon);
    }
    const label = document.createElement("span");
    label.textContent = tab.label;
    item.append(label);
    item.addEventListener("click", () => activateTab(tab.id, true));
    buttons.set(tab.id, item);
    nav.append(item);
  }
  activateTab(state.activeId, false);
}

/** Opens a small button-anchored popover with smart edge placement and expand-motion enter/leave. */
function openPopupPanel(request: PanelRequest): void {
  const host = document.createElement("div");
  host.className = "plugin-popup pointer-events-none fixed inset-0 z-[var(--ui-z-ring)]";

  const backdrop = document.createElement("div");
  backdrop.className = "plugin-popup-backdrop pointer-events-auto absolute inset-0 bg-transparent";
  backdrop.addEventListener("click", () => closePluginPanel(request.plugin));

  const root = document.createElement("section");
  root.className = `${PANEL_BASE_CLASS} plugin-popup-panel pointer-events-auto absolute max-w-[300px] min-w-[200px] overflow-hidden`;
  root.dataset.pluginPanel = request.plugin;
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-label", panelTitleText(request));

  const head = document.createElement("header");
  head.className =
    "plugin-panel-head plugin-popup-head flex cursor-default select-none items-center justify-between gap-2 border-b border-[var(--ui-line)] px-3 py-2";
  const title = document.createElement("span");
  title.className = "plugin-panel-title min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-[13px] font-semibold";
  title.textContent = panelTitleText(request);
  head.append(title);

  const body = document.createElement("div");
  body.className =
    "plugin-dialog-body flex max-h-[min(60vh,420px)] flex-col gap-2.5 overflow-auto px-3 pb-3 pt-2.5";
  const values: Record<string, unknown> = {};
  renderPluginTree(request.tree, body, values, (controlId, tabId) => {
    void sendLivePanelEvent(request, body, values, controlId, tabId);
  });
  bindPanelControls(request, body, values);

  root.append(head, body);
  host.append(backdrop, root);
  document.body.append(host);

  const anchorSnapshot = popupAnchor;
  placeAnchoredPopup(root, anchorSnapshot);
  mountExpandOpen(root, "popover");

  const onResize = () => placeAnchoredPopup(root, anchorSnapshot);
  const onKey = (event: KeyboardEvent): void => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    closePluginPanel(request.plugin);
  };
  window.addEventListener("resize", onResize);
  window.addEventListener("keydown", onKey);

  openPanel = {
    plugin: request.plugin,
    id: request.id,
    mode: "popup",
    root,
    host,
    body,
    values,
    dispose: () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("keydown", onKey);
    },
  };
}

/**
 * Rebuilds an already open panel while preserving focus and value on the field being edited.
 * A closed panel stays closed.
 */
export function refreshPluginPanel(request: PanelRequest): void {
  const current = openPanel;
  if (!current || current.plugin !== request.plugin || current.id !== request.id) return;
  const active = document.activeElement;
  const keepId =
    active instanceof HTMLElement && current.body.contains(active) ? (active.dataset.pluginField ?? "") : "";
  const keepValue = keepId ? current.values[keepId] : undefined;

  if (current.mode === "page" && current.pageTabs) {
    const extracted = extractPageTabs(request.tree);
    if (extracted) {
      renderPageTabs(request, extracted, current.pageTabs.nav, current.body, current.values, current.pageTabs);
      if (keepId) restorePanelField(current.body, keepId, keepValue);
      return;
    }
  }

  current.body.replaceChildren();
  renderPluginTree(request.tree, current.body, current.values, (controlId, tabId) => {
    void sendLivePanelEvent(request, current.body, current.values, controlId, tabId);
  });
  if (keepId) restorePanelField(current.body, keepId, keepValue);
}

/** Updates live meter readouts and patched control values/labels in an open panel without rebuilding controls. */
export function patchPluginPanelValues(pluginId: string, panelId: string, values: Record<string, unknown>): void {
  const current = openPanel;
  if (!current || current.plugin !== pluginId) return;
  if (panelId && current.id !== panelId) return;
  patchPluginMeters(current.body, values, current.values);
}

/** Flushes any coalesced rAF control update immediately so final values are never lost on release or close. */
function flushPendingLivePanelEvent(): void {
  if (liveFrame) {
    window.cancelAnimationFrame(liveFrame);
    liveFrame = 0;
  }
  const pending = liveSend;
  liveSend = null;
  pending?.();
}

/** Closes the active panel (or only when owned by `pluginId`), running its leave motion before removal. */
export function closePluginPanel(pluginId?: string): void {
  if (!openPanel) return;
  if (pluginId && openPanel.plugin !== pluginId) return;
  flushPendingLivePanelEvent();
  const closing = openPanel;
  openPanel = null;
  closing.dispose?.();

  if (closing.mode === "modal") {
    closing.dialogHandle?.trigger("close");
    return;
  }

  const kind = closing.mode === "page" ? "modal" : "popover";
  setExpandOpen(closing.root, false, kind, {
    afterClosed: () => {
      closing.host.remove();
      platformHost.scheduleUiOverlayRefresh();
    },
  });
  platformHost.scheduleUiOverlayRefresh();
}

/** Listens for buttons, sliders, and form changes inside a panel body. */
function bindPanelControls(request: PanelRequest, body: HTMLElement, values: Record<string, unknown>): void {
  body.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement | null)?.closest("button");
    if (!button || !body.contains(button) || button.getAttribute("role") === "tab") return;
    const controlId = button.dataset.pluginField ?? "";
    const isDanger = button.classList.contains("is-danger") || button.dataset.tone === "danger";
    void onPanelButton(request, body, values, controlId, isDanger);
  });
  body.addEventListener("input", (event) => {
    const field = event.target;
    if (!(field instanceof HTMLInputElement) || !body.contains(field)) return;
    if (field.type === "checkbox" || field.type === "radio") return;
    if (field.type === "number" && (field.value.trim() === "" || !Number.isFinite(Number(field.value)))) {
      return;
    }
    queueLivePanelEvent(request, body, values, field.dataset.pluginField ?? "");
  });
  body.addEventListener("change", (event) => {
    const field = event.target;
    if (!(field instanceof HTMLElement) || !body.contains(field)) return;
    if (!(field instanceof HTMLSelectElement) && !(field instanceof HTMLInputElement)) return;
    if (liveFrame) {
      window.cancelAnimationFrame(liveFrame);
      liveFrame = 0;
      liveSend = null;
    }
    void sendLivePanelEvent(request, body, values, field.dataset.pluginField ?? "");
  });
}

/** Coalesces slider drags so the plugin is not called on every pixel. */
function queueLivePanelEvent(
  request: PanelRequest,
  body: HTMLElement,
  values: Record<string, unknown>,
  controlId: string,
): void {
  liveSend = () => {
    void sendLivePanelEvent(request, body, values, controlId);
  };
  if (liveFrame) return;
  liveFrame = window.requestAnimationFrame(() => {
    liveFrame = 0;
    const send = liveSend;
    liveSend = null;
    send?.();
  });
}

/** Sends current field values immediately to the plugin host. */
async function sendLivePanelEvent(
  request: PanelRequest,
  body: HTMLElement,
  values: Record<string, unknown>,
  controlId: string,
  overrideValue?: unknown,
): Promise<void> {
  readPluginValues(body, values);
  if (controlId && overrideValue !== undefined) values[controlId] = overrideValue;
  const value = controlId ? values[controlId] : undefined;
  await sendPanelEvent?.(request.plugin, request.id, JSON.stringify({ id: controlId, value, values }));
}

/** Sends one panel button press to the plugin; danger buttons prompt for confirmation first. */
async function onPanelButton(
  request: PanelRequest,
  body: HTMLElement,
  values: Record<string, unknown>,
  controlId: string,
  danger: boolean,
): Promise<void> {
  if (danger) {
    const ok = await confirmAction({ title: "确认", message: "这个按钮会执行插件操作。", confirmLabel: "继续" });
    if (!ok) return;
  }
  readPluginValues(body, values);
  await sendPanelEvent?.(request.plugin, request.id, JSON.stringify({ id: controlId, values }));
}

/** Restores focus and in-progress value onto a rebuilt field after refresh. */
function restorePanelField(body: HTMLElement, id: string, value: unknown): void {
  const field = body.querySelector<HTMLElement>(`[data-plugin-field="${CSS.escape(id)}"]`);
  if (!field) return;
  if (field instanceof HTMLInputElement) {
    if (field.type === "checkbox" || field.type === "radio") field.checked = Boolean(value);
    else if (value != null) field.value = String(value);
  } else if (field instanceof HTMLSelectElement && value != null) {
    field.value = String(value);
  }
  field.focus();
}
