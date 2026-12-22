// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Shows one plugin panel beside the canvas, in a bottom drawer, or as a modal.
 * Panels open only from that plugin's command. The right dock gets no plugin button.
 * Sliders and dropdowns report as soon as they change. Refresh keeps a field the user is dragging.
 */

import { openDialog } from "../ui/dialog";
import { confirmAction } from "../ui/confirm";
import { readPluginValues, renderPluginTree } from "./plugin-ui";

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

let openPanel: { plugin: string; id: string; root: HTMLElement; values: Record<string, unknown> } | null = null;
let liveFrame = 0;
let liveSend: (() => void) | null = null;

/** Opens one panel. A later open from the same plugin replaces the previous one. */
export function openPluginPanel(request: PanelRequest): void {
  closePluginPanel(request.plugin);
  const narrow = window.matchMedia("(max-width: 720px)").matches;
  const location = request.location === "side" && narrow ? "bottom" : request.location || "side";
  const root = document.createElement("section");
  root.className = `plugin-panel plugin-panel-${location}`;
  root.dataset.pluginPanel = request.plugin;
  const head = document.createElement("header");
  head.className = "plugin-panel-head";
  head.textContent = `${request.pluginName} · ${request.title}`;
  const close = document.createElement("button");
  close.type = "button";
  close.className = "ui-btn";
  close.textContent = "关闭";
  close.addEventListener("click", () => closePluginPanel(request.plugin));
  head.append(close);
  const body = document.createElement("div");
  body.className = "plugin-dialog-body";
  const values: Record<string, unknown> = {};
  renderPluginTree(request.tree, body, values);
  bindPanelControls(request, body, values);
  root.append(head, body);
  if (location === "modal") {
    openDialog({ title: head.textContent ?? request.title, body: root, buttons: [{ label: "关闭", value: "close" }] });
  } else {
    const mount = document.getElementById("pluginPanelMount") ?? document.body;
    mount.append(root);
  }
  openPanel = { plugin: request.plugin, id: request.id, root, values };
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
  openPanel.root.remove();
  openPanel = null;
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
