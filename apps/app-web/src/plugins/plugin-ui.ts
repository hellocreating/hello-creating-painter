// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Draws one declarative plugin dialog with the shared dialog chrome.
 * Only the control types in the plugin spec are accepted. Plugins cannot submit HTML.
 */

import { openDialog } from "../ui/dialog";
import { bindNumericKeypad } from "../ui/numeric-keypad";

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
]);

type Control = {
  type?: string;
  id?: string;
  text?: string;
  value?: unknown;
  min?: number;
  max?: number;
  options?: { value?: string; label?: string }[];
  children?: Control[];
  tone?: string;
};

/** Draws a control tree into `parent`. Dialogs and panels share this renderer. */
export function renderPluginTree(tree: unknown, parent: HTMLElement, values: Record<string, unknown>): void {
  const root = asControl(tree);
  if (!root) return;
  renderControl(root, parent, values);
}

/** Copies current field values out of a rendered control tree. */
export function readPluginValues(body: HTMLElement, values: Record<string, unknown>): void {
  readValues(body, values);
}

/** Shows a control tree and resolves with confirm state plus field values. */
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

/** Accepts a plain object control, or null when the tree is not a control. */
function asControl(value: unknown): Control | null {
  if (!value || typeof value !== "object") return null;
  return value as Control;
}

/** Appends one control and its children. Unknown types are skipped. */
function renderControl(control: Control, parent: HTMLElement, values: Record<string, unknown>): void {
  const type = control.type ?? "";
  if (!CONTROLS.has(type)) return;
  if (type === "row" || type === "column") {
    const box = document.createElement("div");
    box.className = type === "row" ? "plugin-dialog-row" : "plugin-dialog-column";
    for (const child of control.children ?? []) renderControl(child, box, values);
    parent.append(box);
    return;
  }
  if (type === "separator") {
    const line = document.createElement("hr");
    line.className = "plugin-dialog-separator";
    parent.append(line);
    return;
  }
  if (type === "label" || type === "button") {
    const node = document.createElement(type === "button" ? "button" : "p");
    node.className = type === "button" ? "ui-btn" : "plugin-dialog-label";
    node.textContent = control.text ?? "";
    if (control.id) node.dataset.pluginField = control.id;
    if (type === "button" && (control as { tone?: string }).tone) {
      node.dataset.tone = (control as { tone?: string }).tone;
      if ((control as { tone?: string }).tone === "danger") node.classList.add("is-danger");
    }
    parent.append(node);
    return;
  }
  const field = document.createElement(type === "select" ? "select" : "input");
  field.className = "plugin-dialog-field";
  if (control.id) field.dataset.pluginField = control.id;
  if (field instanceof HTMLInputElement) {
    if (type === "checkbox" || type === "radio") {
      field.type = type;
      field.checked = Boolean(control.value);
    } else if (type === "number" || type === "slider") {
      field.type = type === "slider" ? "range" : "number";
      if (control.min != null) field.min = String(control.min);
      if (control.max != null) field.max = String(control.max);
      field.value = String(control.value ?? control.min ?? 0);
      // Number fields use the built-in pad on float chrome. Sliders stay ranges.
      if (type === "number") {
        field.step = "any";
        bindNumericKeypad(field);
      }
    } else if (type === "color") {
      field.type = "color";
      field.value = typeof control.value === "string" ? control.value : "#000000";
    } else {
      field.type = "text";
      field.value = control.value == null ? "" : String(control.value);
    }
  }
  if (field instanceof HTMLSelectElement) {
    for (const option of control.options ?? []) {
      const item = document.createElement("option");
      item.value = option.value ?? option.label ?? "";
      item.textContent = option.label ?? item.value;
      field.append(item);
    }
    if (control.value != null) field.value = String(control.value);
  }
  parent.append(field);
  values[control.id ?? ""] = control.value;
}

/** Copies current field values out of the dialog body. */
function readValues(body: HTMLElement, values: Record<string, unknown>): void {
  for (const node of body.querySelectorAll<HTMLElement>("[data-plugin-field]")) {
    const id = node.dataset.pluginField;
    if (!id) continue;
    if (node instanceof HTMLInputElement) {
      values[id] = node.type === "checkbox" || node.type === "radio" ? node.checked : node.value;
    } else if (node instanceof HTMLSelectElement) {
      values[id] = node.value;
    }
  }
}
