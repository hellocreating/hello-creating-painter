// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Shows one plugin panel as a floating window, a modal, or a fullscreen popup.
 * Panels open only from that plugin's command. The right dock gets no plugin button.
 * Sliders and dropdowns report as soon as they change. Refresh keeps a field the user is dragging.
 */

import { openDialog } from "../ui/dialog";
import { confirmAction } from "../ui/confirm";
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

/** Opens one panel. A later open from the same plugin replaces the previous one. */
export function openPluginPanel(request: PanelRequest): void {
  closePluginPanel(request.plugin);
  const location = normalizeLocation(request.location);
  const root = document.createElement("section");
  root.className = `plugin-panel plugin-panel-${location === "side" || location === "bottom" ? "window" : location}`;
  root.dataset.pluginPanel = request.plugin;
  root.setAttribute("role", location === "fullscreen" ? "dialog" : "region");
  if (location === "fullscreen") root.setAttribute("aria-modal", "true");
  const head = document.createElement("header");
  head.className = "plugin-panel-head";
  const title = document.createElement("span");
  title.className = "plugin-panel-title";
  title.textContent = `${request.pluginName} · ${request.title}`;
  const close = document.createElement("button");
  close.type = "button";
  close.className = "ui-btn";
  close.textContent = "关闭";
  close.addEventListener("click", () => closePluginPanel(request.plugin));
  head.append(title, close);
  const body = document.createElement("div");
  body.className = "plugin-dialog-body";
  const values: Record<string, unknown> = {};
  renderPluginTree(request.tree, body, values);
  bindPanelControls(request, body, values);
  root.append(head, body);

  let host: HTMLElement = root;
  let dispose: (() => void) | null = null;
  if (location === "modal") {
    openDialog({ title: title.textContent ?? request.title, body: root, buttons: [{ label: "关闭", value: "close" }] });
  } else if (location === "fullscreen") {
    host = document.createElement("div");
    host.className = "plugin-fullscreen";
    host.append(root);
    document.body.append(host);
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

/** Rebuilds an open panel. A field the user is editing keeps its value and focus. */
export function refreshPluginPanel(request: PanelRequest): void {
  if (!openPanel || openPanel.plugin !== request.plugin || openPanel.id !== request.id) {
    openPluginPanel(request);
    return;
  }
  const body = openPanel.root.querySelector<HTMLElement>(".plugin-dialog-body");
  if (!body) {
    openPluginPanel(request);
    return;
  }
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
}

/** Maps a plugin location to a host presentation. Side and bottom are floating windows. */
function normalizeLocation(location: string): "window" | "modal" | "fullscreen" | "side" | "bottom" {
  if (location === "fullscreen" || location === "modal") return location;
  if (location === "bottom") return "bottom";
  return "side";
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
