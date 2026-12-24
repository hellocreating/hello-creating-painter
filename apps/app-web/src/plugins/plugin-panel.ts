// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Shows one plugin panel as a floating window, a modal, a settings card, a board page, or a small popup.
 * Panels open only from that plugin's command. The right dock gets no plugin button.
 * Sliders and dropdowns report as soon as they change. Refresh keeps a field the user is dragging.
 */

import { openDialog } from "../ui/dialog";
import { confirmAction } from "../ui/confirm";
import { iconHtml } from "../icons";
import { shellScale } from "../shell-scale";
import { readPluginValues, renderPluginTree } from "./plugin-ui";
import { bindFloatingWindow } from "./plugin-window";

type PanelEventSender = (pluginId: string, panelId: string, event: string) => Promise<void>;
let sendPanelEvent: PanelEventSender | null = null;

/** Bridge installs the worker call. The panel module does not import the bridge. */
export function bindPanelEventSender(sender: PanelEventSender | null): void {
  sendPanelEvent = sender;
}

type PanelRequest = {
  plugin: string;
  pluginName: string;
  id: string;
  title: string;
  location: string;
  tree: unknown;
};

type OpenPanel = {
  plugin: string;
  id: string;
  root: HTMLElement;
  host: HTMLElement;
  values: Record<string, unknown>;
  dispose: (() => void) | null;
};

let openPanel: OpenPanel | null = null;
let liveFrame = 0;
let liveSend: (() => void) | null = null;
/** Button rectangle captured when a rail or corner click starts a command. */
let popupAnchor: DOMRect | null = null;

/**
 * Remembers the button that should anchor the next plugin popup.
 * Pass null when the command did not start from a rail or corner button.
 */
export function notePluginPopupAnchor(anchor: HTMLElement | null): void {
  popupAnchor = anchor ? anchor.getBoundingClientRect() : null;
}

/**
 * Opens one panel. A later open from the same plugin replaces the previous one.
 * Fullscreen panels use the settings card. A page covers the board. A popup sits by its button.
 * Opening the same popup again closes it.
 */
export function openPluginPanel(request: PanelRequest): void {
  const location = normalizeLocation(request.location);
  if (
    location === "popup" &&
    openPanel &&
    openPanel.plugin === request.plugin &&
    openPanel.id === request.id &&
    openPanel.host.classList.contains("plugin-popup")
  ) {
    closePluginPanel(request.plugin);
    return;
  }
  closePluginPanel(request.plugin);
  const root = document.createElement("section");
  root.className = `plugin-panel plugin-panel-${location === "side" || location === "bottom" ? "window" : location}`;
  root.dataset.pluginPanel = request.plugin;
  root.setAttribute("role", location === "fullscreen" || location === "page" ? "dialog" : "region");
  if (location === "fullscreen") {
    root.classList.add("settings-dialog");
    root.setAttribute("aria-modal", "true");
  }
  if (location === "page") {
    root.classList.add("plugin-page");
    root.setAttribute("aria-modal", "true");
  }
  const head = document.createElement("header");
  head.className =
    location === "fullscreen" ? "settings-head" : location === "page" ? "plugin-page-head" : "plugin-panel-head";
  const title = document.createElement("span");
  title.className =
    location === "fullscreen" ? "settings-title" : location === "page" ? "plugin-page-title" : "plugin-panel-title";
  title.textContent = `${request.pluginName} · ${request.title}`;
  const body = document.createElement("div");
  body.className = location === "fullscreen" ? "plugin-dialog-body settings-body" : "plugin-dialog-body";
  const values: Record<string, unknown> = {};
  renderPluginTree(request.tree, body, values);
  bindPanelControls(request, body, values);
  if (location === "page") {
    const back = document.createElement("button");
    back.type = "button";
    back.className = "plugin-page-back";
    back.setAttribute("aria-label", "返回");
    const backIcon = document.createElement("span");
    backIcon.innerHTML = iconHtml("arrow_back");
    const backLabel = document.createElement("span");
    backLabel.textContent = "返回";
    back.append(backIcon, backLabel);
    back.addEventListener("click", () => closePluginPanel(request.plugin));
    head.append(back, title);
    root.append(head, body);
  } else if (location === "popup") {
    head.append(title);
    root.append(head, body);
  } else {
    const close = document.createElement("button");
    close.type = "button";
    if (location === "fullscreen") {
      close.className = "ui-btn is-icon";
      close.setAttribute("aria-label", "关闭");
      close.innerHTML = iconHtml("close");
    } else {
      close.className = "ui-btn";
      close.textContent = "关闭";
    }
    close.addEventListener("click", () => closePluginPanel(request.plugin));
    head.append(title, close);
  }
  if (location === "fullscreen") {
    const main = document.createElement("div");
    main.className = "settings-main";
    const nav = document.createElement("nav");
    nav.className = "settings-nav";
    nav.setAttribute("aria-label", "面板分类");
    const navItem = document.createElement("button");
    navItem.type = "button";
    navItem.className = "settings-nav-item is-active";
    const navIcon = document.createElement("span");
    navIcon.innerHTML = iconHtml("tune");
    const navLabel = document.createElement("span");
    navLabel.textContent = request.title;
    navItem.append(navIcon, navLabel);
    nav.append(navItem);
    main.append(nav, body);
    root.append(head, main);
  } else if (location !== "page" && location !== "popup") {
    root.append(head, body);
  }

  let host: HTMLElement = root;
  let dispose: (() => void) | null = null;
  if (location === "modal") {
    openDialog({ title: title.textContent ?? request.title, body: root, buttons: [{ label: "关闭", value: "close" }] });
  } else if (location === "fullscreen") {
    host = document.createElement("div");
    host.className = "plugin-fullscreen settings-backdrop";
    host.append(root);
    host.addEventListener("click", (event) => {
      if (event.target === host) closePluginPanel(request.plugin);
    });
    document.body.append(host);
    dispose = bindFullscreenClose(request.plugin);
  } else if (location === "page") {
    document.documentElement.dataset.pluginPage = "1";
    document.body.append(root);
    dispose = bindFullscreenClose(request.plugin);
  } else if (location === "popup") {
    host = document.createElement("div");
    host.className = "plugin-popup";
    const backdrop = document.createElement("div");
    backdrop.className = "plugin-popup-backdrop";
    backdrop.addEventListener("click", () => closePluginPanel(request.plugin));
    root.classList.add("plugin-popup-panel", "is-enter");
    host.append(backdrop, root);
    document.body.append(host);
    placePluginPopup(root, popupAnchor);
    window.requestAnimationFrame(() => root.classList.remove("is-enter"));
    dispose = bindFullscreenClose(request.plugin);
  } else {
    const handle = document.createElement("div");
    handle.className = "plugin-panel-resize";
    handle.setAttribute("aria-hidden", "true");
    root.append(handle);
    document.body.append(root);
    dispose = bindFloatingWindow(root, head, handle);
  }
  openPanel = { plugin: request.plugin, id: request.id, root, host, values, dispose };
}

/**
 * Rebuilds an already open panel. A closed panel stays closed.
 * A field the user is editing keeps its value and focus.
 */
export function refreshPluginPanel(request: PanelRequest): void {
  if (!openPanel || openPanel.plugin !== request.plugin || openPanel.id !== request.id) return;
  const body = openPanel.root.querySelector<HTMLElement>(".plugin-dialog-body");
  if (!body) return;
  const active = document.activeElement;
  const keepId =
    active instanceof HTMLElement && body.contains(active) ? (active.dataset.pluginField ?? "") : "";
  const keepValue = keepId ? openPanel.values[keepId] : undefined;
  body.replaceChildren();
  renderPluginTree(request.tree, body, openPanel.values);
  if (keepId) restorePanelField(body, keepId, keepValue);
}

/** Closes the panel owned by one plugin, or every panel when the id is omitted. */
export function closePluginPanel(pluginId?: string): void {
  if (!openPanel) return;
  if (pluginId && openPanel.plugin !== pluginId) return;
  openPanel.dispose?.();
  openPanel.host.remove();
  openPanel = null;
  delete document.documentElement.dataset.pluginPage;
}

/** Maps a plugin location to a host presentation. Side and bottom are floating windows. */
function normalizeLocation(location: string): "window" | "modal" | "fullscreen" | "page" | "popup" | "side" | "bottom" {
  if (location === "fullscreen" || location === "modal" || location === "page" || location === "popup") return location;
  if (location === "bottom") return "bottom";
  return "side";
}

/**
 * Places a small popup beside the button that opened it, clamped to the window.
 * Without a button, the popup sits at the upper right of the board.
 */
function placePluginPopup(panel: HTMLElement, anchor: DOMRect | null): void {
  const margin = 12;
  const gap = 8;
  const inv = 1 / shellScale();
  const width = panel.offsetWidth || 220;
  const height = panel.offsetHeight || 120;
  const viewW = window.innerWidth * inv;
  const viewH = window.innerHeight * inv;
  let left = viewW - width - margin;
  let top = margin + 48;
  if (anchor) {
    left = anchor.right * inv + gap;
    top = anchor.top * inv;
    if (left + width > viewW - margin) left = anchor.left * inv - width - gap;
  }
  left = Math.max(margin, Math.min(viewW - width - margin, left));
  top = Math.max(margin, Math.min(viewH - height - margin, top));
  panel.style.left = `${left}px`;
  panel.style.top = `${top}px`;
}

/** Closes a fullscreen popup on Escape. */
function bindFullscreenClose(pluginId: string): () => void {
  /** Leaves the fullscreen popup when the user presses Escape. */
  function onKey(event: KeyboardEvent): void {
    if (event.key !== "Escape") return;
    event.preventDefault();
    closePluginPanel(pluginId);
  }
  window.addEventListener("keydown", onKey);
  return () => window.removeEventListener("keydown", onKey);
}

/** Listens for buttons and for slider or dropdown changes. */
function bindPanelControls(request: PanelRequest, body: HTMLElement, values: Record<string, unknown>): void {
  body.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement | null)?.closest("button");
    if (!button || !body.contains(button)) return;
    const controlId = button.dataset.pluginField ?? "";
    void onPanelButton(request, body, values, controlId, button.classList.contains("is-danger") || button.dataset.tone === "danger");
  });
  body.addEventListener("input", (event) => {
    const field = event.target;
    if (!(field instanceof HTMLInputElement) || field.type !== "range") return;
    queueLivePanelEvent(request, body, values, field.dataset.pluginField ?? "");
  });
  body.addEventListener("change", (event) => {
    const field = event.target;
    if (!(field instanceof HTMLElement) || !body.contains(field)) return;
    if (field instanceof HTMLInputElement && field.type === "range") return;
    if (!(field instanceof HTMLSelectElement) && !(field instanceof HTMLInputElement)) return;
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

/** Sends the current field values without waiting for a button. */
async function sendLivePanelEvent(
  request: PanelRequest,
  body: HTMLElement,
  values: Record<string, unknown>,
  controlId: string,
): Promise<void> {
  readPluginValues(body, values);
  await sendPanelEvent?.(request.plugin, request.id, JSON.stringify({ id: controlId, values }));
}

/** Sends one panel button back to the plugin. Danger buttons ask first. */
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

/** Puts focus and the in-progress value back onto a rebuilt field. */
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
