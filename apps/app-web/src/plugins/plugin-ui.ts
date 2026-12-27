// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Renders declarative plugin control trees using shared HCP UI classes and design tokens.
 * Only whitelisted control types are accepted. Plugins cannot inject raw HTML.
 */

import { iconHtml } from "../icons";
import { openDialog } from "../ui/dialog";

const CONTROLS = new Set([
  "label",
  "button",
  "input",
  "number",
  "slider",
  "checkbox",
  "radio",
  "select",
  "color",
  "separator",
  "row",
  "column",
  "tabs",
  "meter",
]);

export type PluginTabSpec = {
  id: string;
  label: string;
  icon?: string;
  children?: PluginControl[];
};

export type PluginControl = {
  type?: string;
  id?: string;
  text?: string;
  label?: string;
  value?: unknown;
  min?: number;
  max?: number;
  step?: number;
  placeholder?: string;
  options?: { value?: string; label?: string }[];
  children?: PluginControl[];
  tabs?: PluginTabSpec[];
  tone?: string;
  name?: string;
};

export type ExtractedPageTabs = {
  id: string;
  activeId: string;
  tabs: PluginTabSpec[];
};

/** Draws a declarative control tree into `parent`. Dialogs and panels share this renderer. */
export function renderPluginTree(
  tree: unknown,
  parent: HTMLElement,
  values: Record<string, unknown>,
  onTabChange?: (tabControlId: string, tabId: string) => void,
): void {
  const root = asControl(tree);
  if (!root) return;
  renderControl(root, parent, values, onTabChange);
}

/**
 * Extracts top-level `tabs` when a page panel wants to promote them into the full-page nav bar.
 * Returns null if the root control is not a `tabs` node with at least one tab.
 */
export function extractPageTabs(tree: unknown): ExtractedPageTabs | null {
  const root = asControl(tree);
  if (!root || root.type !== "tabs" || !Array.isArray(root.tabs) || root.tabs.length === 0) return null;
  const activeCandidate = typeof root.value === "string" ? root.value : "";
  const activeId = root.tabs.some((tab) => tab.id === activeCandidate) ? activeCandidate : root.tabs[0].id;
  return {
    id: root.id ?? "",
    activeId,
    tabs: root.tabs,
  };
}

/** Copies current field values out of a rendered control tree. */
export function readPluginValues(body: HTMLElement, values: Record<string, unknown>): void {
  for (const node of body.querySelectorAll<HTMLElement>("[data-plugin-field]")) {
    const id = node.dataset.pluginField;
    if (!id) continue;
    if (node instanceof HTMLInputElement) {
      values[id] = node.type === "checkbox" || node.type === "radio" ? node.checked : node.value;
    } else if (node instanceof HTMLSelectElement) {
      values[id] = node.value;
    } else if (node.dataset.pluginTabsActive) {
      values[id] = node.dataset.pluginTabsActive;
    }
  }
}

/** Updates live `meter` bars inside a rendered panel body without rebuilding the DOM tree. */
export function patchPluginMeters(body: HTMLElement, values: Record<string, unknown>): void {
  for (const [id, raw] of Object.entries(values)) {
    const num = typeof raw === "number" ? raw : Number(raw);
    if (!Number.isFinite(num)) continue;
    const node = body.querySelector<HTMLElement>(`[data-plugin-meter="${CSS.escape(id)}"]`);
    if (!node) continue;
    const min = Number(node.dataset.min ?? "0");
    const max = Number(node.dataset.max ?? "1");
    const ratio = max > min ? Math.min(1, Math.max(0, (num - min) / (max - min))) : 0;
    const fill = node.querySelector<HTMLElement>(".plugin-meter-fill");
    if (fill) fill.style.width = `${(ratio * 100).toFixed(1)}%`;
    const readout = node.querySelector<HTMLElement>(".plugin-dialog-slider-value");
    if (readout) readout.textContent = max <= 1 ? `${Math.round(ratio * 100)}%` : num.toFixed(1);
    node.setAttribute("aria-valuenow", String(num));
  }
}

/** Shows a declarative control tree in the shared modal dialog and resolves with confirm + values. */
export async function showPluginDialog(tree: unknown): Promise<{ confirmed: boolean; values: Record<string, unknown> }> {
  const root = asControl(tree);
  if (!root) return { confirmed: false, values: {} };
  const body = document.createElement("div");
  body.className = "plugin-dialog-body";
  const values: Record<string, unknown> = {};
  renderPluginTree(root, body, values);
  const handle = openDialog({
    title: "插件",
    body,
    buttons: [
      { label: "取消", value: "cancel" },
      { label: "确定", value: "ok", primary: true },
    ],
  });
  const choice = await handle.result;
  readPluginValues(body, values);
  return { confirmed: choice === "ok", values };
}

/** Accepts a plain object control, or null when the value is not a control spec. */
function asControl(value: unknown): PluginControl | null {
  if (!value || typeof value !== "object") return null;
  return value as PluginControl;
}

/** Returns the display label for a control (`text` preferred, then `label`). */
function controlLabel(control: PluginControl): string {
  if (typeof control.text === "string" && control.text.length > 0) return control.text;
  if (typeof control.label === "string" && control.label.length > 0) return control.label;
  return "";
}

/** Renders one whitelisted control and its children into `parent`. */
function renderControl(
  control: PluginControl,
  parent: HTMLElement,
  values: Record<string, unknown>,
  onTabChange?: (tabControlId: string, tabId: string) => void,
): void {
  const type = control.type ?? "";
  if (!CONTROLS.has(type)) return;

  if (type === "row" || type === "column") {
    const box = document.createElement("div");
    box.className = type === "row" ? "plugin-dialog-row" : "plugin-dialog-column";
    for (const child of control.children ?? []) renderControl(child, box, values, onTabChange);
    parent.append(box);
    return;
  }

  if (type === "tabs") {
    renderTabs(control, parent, values, onTabChange);
    return;
  }

  if (type === "meter") {
    const min = control.min ?? 0;
    const max = control.max ?? 1;
    const current = typeof control.value === "number" ? control.value : Number(control.value ?? min);
    const ratio = max > min ? Math.min(1, Math.max(0, (current - min) / (max - min))) : 0;
    const wrap = document.createElement("div");
    wrap.className = "plugin-meter";
    if (control.id) wrap.dataset.pluginMeter = control.id;
    wrap.dataset.min = String(min);
    wrap.dataset.max = String(max);
    wrap.setAttribute("role", "progressbar");
    wrap.setAttribute("aria-valuemin", String(min));
    wrap.setAttribute("aria-valuemax", String(max));
    wrap.setAttribute("aria-valuenow", String(current));

    const labelText = controlLabel(control);
    const head = document.createElement("div");
    head.className = "plugin-dialog-slider-head";
    const lbl = document.createElement("span");
    lbl.className = "plugin-dialog-field-label";
    lbl.textContent = labelText;
    const readout = document.createElement("span");
    readout.className = "plugin-dialog-slider-value";
    readout.textContent = max <= 1 ? `${Math.round(ratio * 100)}%` : current.toFixed(1);
    head.append(lbl, readout);

    const track = document.createElement("div");
    track.className = "plugin-meter-track";
    const fill = document.createElement("div");
    fill.className = "plugin-meter-fill";
    fill.style.width = `${(ratio * 100).toFixed(1)}%`;
    track.append(fill);

    wrap.append(head, track);
    parent.append(wrap);
    return;
  }

  if (type === "separator") {
    const line = document.createElement("hr");
    line.className = "plugin-dialog-separator";
    parent.append(line);
    return;
  }

  if (type === "label") {
    const node = document.createElement("p");
    node.className = "plugin-dialog-label";
    node.textContent = controlLabel(control);
    if (control.id) node.dataset.pluginField = control.id;
    parent.append(node);
    return;
  }

  if (type === "button") {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ui-btn";
    btn.textContent = controlLabel(control);
    if (control.id) btn.dataset.pluginField = control.id;
    if (control.tone) {
      btn.dataset.tone = control.tone;
      if (control.tone === "primary") btn.classList.add("is-primary");
      else if (control.tone === "danger") btn.classList.add("is-danger");
      else if (control.tone === "ghost") btn.classList.add("is-ghost");
    }
    parent.append(btn);
    return;
  }

  if (type === "checkbox" || type === "radio") {
    const wrap = document.createElement("label");
    wrap.className = "plugin-dialog-check";
    const field = document.createElement("input");
    field.type = type;
    field.className = "plugin-dialog-check-input";
    if (control.name) field.name = control.name;
    if (control.id) field.dataset.pluginField = control.id;
    field.checked = Boolean(control.value);
    const caption = document.createElement("span");
    caption.className = "plugin-dialog-check-label";
    caption.textContent = controlLabel(control);
    wrap.append(field, caption);
    parent.append(wrap);
    if (control.id) values[control.id] = field.checked;
    return;
  }

  const labelText = controlLabel(control);
  if (type === "slider") {
    const wrap = document.createElement("div");
    wrap.className = "plugin-dialog-slider-group";
    const readout = document.createElement("span");
    readout.className = "plugin-dialog-slider-value";
    if (labelText) {
      const head = document.createElement("div");
      head.className = "plugin-dialog-slider-head";
      const lbl = document.createElement("span");
      lbl.className = "plugin-dialog-field-label";
      lbl.textContent = labelText;
      head.append(lbl, readout);
      wrap.append(head);
    }
    const field = document.createElement("input");
    field.type = "range";
    field.className = "plugin-dialog-slider";
    if (control.id) field.dataset.pluginField = control.id;
    if (control.min != null) field.min = String(control.min);
    if (control.max != null) field.max = String(control.max);
    if (control.step != null) field.step = String(control.step);
    field.value = String(control.value ?? control.min ?? 0);
    readout.textContent = field.value;
    field.addEventListener("input", () => {
      readout.textContent = field.value;
    });
    if (labelText) wrap.append(field);
    else {
      const row = document.createElement("div");
      row.className = "plugin-dialog-slider-inline";
      row.append(field, readout);
      wrap.append(row);
    }
    parent.append(wrap);
    if (control.id) values[control.id] = field.value;
    return;
  }

  const field = document.createElement(type === "select" ? "select" : "input");
  field.className = type === "color" ? "plugin-dialog-color" : "plugin-dialog-field";
  if (control.id) field.dataset.pluginField = control.id;
  if (field instanceof HTMLInputElement) {
    if (type === "number") {
      field.type = "number";
      if (control.min != null) field.min = String(control.min);
      if (control.max != null) field.max = String(control.max);
      if (control.step != null) field.step = String(control.step);
      field.value = String(control.value ?? control.min ?? 0);
    } else if (type === "color") {
      field.type = "color";
      field.value = typeof control.value === "string" ? control.value : "#000000";
    } else {
      field.type = "text";
      if (control.placeholder) field.placeholder = control.placeholder;
      field.value = control.value == null ? "" : String(control.value);
    }
  } else if (field instanceof HTMLSelectElement) {
    for (const option of control.options ?? []) {
      const item = document.createElement("option");
      item.value = option.value ?? option.label ?? "";
      item.textContent = option.label ?? item.value;
      field.append(item);
    }
    if (control.value != null) field.value = String(control.value);
  }

  if (labelText) {
    const group = document.createElement("label");
    group.className = "plugin-dialog-field-group";
    const lbl = document.createElement("span");
    lbl.className = "plugin-dialog-field-label";
    lbl.textContent = labelText;
    group.append(lbl, field);
    parent.append(group);
  } else {
    parent.append(field);
  }
  if (control.id) values[control.id] = field.value;
}

/** Renders an inline tab bar and panel area for Aseprite-style multi-page forms. */
function renderTabs(
  control: PluginControl,
  parent: HTMLElement,
  values: Record<string, unknown>,
  onTabChange?: (tabControlId: string, tabId: string) => void,
): void {
  const tabs = Array.isArray(control.tabs) ? control.tabs : [];
  if (!tabs.length) return;
  const controlId = control.id ?? "";
  const requested = typeof control.value === "string" ? control.value : "";
  let activeId = tabs.some((tab) => tab.id === requested) ? requested : tabs[0].id;

  const container = document.createElement("div");
  container.className = "plugin-tabs";
  if (controlId) container.dataset.pluginField = controlId;
  container.dataset.pluginTabsActive = activeId;

  const bar = document.createElement("div");
  bar.className = "plugin-tabs-bar";
  bar.setAttribute("role", "tablist");

  const content = document.createElement("div");
  content.className = "plugin-tabs-content";
  content.setAttribute("role", "tabpanel");

  const buttons = new Map<string, HTMLButtonElement>();

  /** Switches the active tab, redraws its controls, and notifies the host callback. */
  function selectTab(tabId: string, notifyHost: boolean): void {
    const spec = tabs.find((tab) => tab.id === tabId);
    if (!spec) return;
    activeId = tabId;
    container.dataset.pluginTabsActive = tabId;
    if (controlId) values[controlId] = tabId;
    for (const [id, button] of buttons.entries()) {
      const selected = id === tabId;
      button.classList.toggle("is-active", selected);
      button.setAttribute("aria-selected", selected ? "true" : "false");
    }
    content.replaceChildren();
    for (const child of spec.children ?? []) {
      renderControl(child, content, values, onTabChange);
    }
    if (notifyHost && controlId) onTabChange?.(controlId, tabId);
  }

  for (const tab of tabs) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "plugin-tab-btn";
    btn.setAttribute("role", "tab");
    if (tab.icon) {
      const icon = document.createElement("span");
      icon.className = "plugin-tab-icon";
      icon.innerHTML = iconHtml(tab.icon);
      btn.append(icon);
    }
    const text = document.createElement("span");
    text.textContent = tab.label;
    btn.append(text);
    btn.addEventListener("click", () => selectTab(tab.id, true));
    buttons.set(tab.id, btn);
    bar.append(btn);
  }

  container.append(bar, content);
  parent.append(container);
  selectTab(activeId, false);
}
