// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Renders declarative plugin control trees using shared HCP UI classes and design tokens.
 * Only whitelisted control types are accepted. Plugins cannot inject raw HTML.
 */

import { UI_BTN_CLASS } from "../ui/ui-tw";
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
  icon?: string;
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

/** Parses a numeric `<input type="range" | "number">` value, falling back cleanly if temporarily blank. */
function parseNumericFieldValue(field: HTMLInputElement, fallback: unknown): number {
  const raw = field.value.trim();
  if (raw !== "") {
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  if (Number.isFinite(field.valueAsNumber)) return field.valueAsNumber;
  if (typeof fallback === "number" && Number.isFinite(fallback)) return fallback;
  const min = Number(field.min);
  return Number.isFinite(min) ? min : 0;
}

/**
 * Normalizes a `tabs` control's pages from either `tabs: [...]` or `children: [...]`
 * (e.g. `{ type = "tabs", children = { { type = "column", id = "tab.a", label = "A", children = ... } } }`).
 */
function resolveTabSpecs(control: PluginControl): PluginTabSpec[] {
  if (Array.isArray(control.tabs) && control.tabs.length > 0) {
    return control.tabs;
  }
  if (!Array.isArray(control.children) || control.children.length === 0) {
    return [];
  }
  return control.children.map((child, index) => {
    const id = child.id || `tab-${index + 1}`;
    const label = child.label || child.text || child.id || `${index + 1}`;
    const children =
      !child.type || child.type === "column"
        ? (child.children ?? [])
        : [child];
    return {
      id,
      label,
      icon: child.icon,
      children,
    };
  });
}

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
  if (!root || root.type !== "tabs") return null;
  const tabs = resolveTabSpecs(root);
  if (tabs.length === 0) return null;
  const activeCandidate = typeof root.value === "string" ? root.value : "";
  const activeId = tabs.some((tab) => tab.id === activeCandidate) ? activeCandidate : tabs[0].id;
  return {
    id: root.id ?? "",
    activeId,
    tabs,
  };
}

/** Copies current field values out of a rendered control tree with proper numeric/boolean types. */
export function readPluginValues(body: HTMLElement, values: Record<string, unknown>): void {
  for (const node of body.querySelectorAll<HTMLElement>("[data-plugin-field]")) {
    const id = node.dataset.pluginField;
    if (!id) continue;
    if (node instanceof HTMLInputElement) {
      if (node.type === "checkbox") {
        values[id] = node.checked;
      } else if (node.type === "radio") {
        if (node.dataset.pluginRadioValue !== undefined) {
          if (node.checked) values[id] = node.dataset.pluginRadioValue;
        } else {
          values[id] = node.checked;
        }
      } else if (node.type === "range" || node.type === "number") {
        values[id] = parseNumericFieldValue(node, values[id]);
      } else {
        values[id] = node.value;
      }
    } else if (node instanceof HTMLSelectElement) {
      values[id] = node.value;
    } else if (node.dataset.pluginTabsActive) {
      values[id] = node.dataset.pluginTabsActive;
    }
  }
}

/**
 * Updates live `meter` bars and control values/labels inside a rendered panel body
 * without rebuilding the DOM tree or stealing focus.
 */
export function patchPluginMeters(
  body: HTMLElement,
  values: Record<string, unknown>,
  stateValues?: Record<string, unknown>,
): void {
  for (const [id, raw] of Object.entries(values)) {
    const escaped = CSS.escape(id);
    const meterNode = body.querySelector<HTMLElement>(`[data-plugin-meter="${escaped}"]`);
    if (meterNode) {
      const num = typeof raw === "number" ? raw : Number(raw);
      if (!Number.isFinite(num)) continue;
      const min = Number(meterNode.dataset.min ?? "0");
      const max = Number(meterNode.dataset.max ?? "1");
      const ratio = max > min ? Math.min(1, Math.max(0, (num - min) / (max - min))) : 0;
      const fill = meterNode.querySelector<HTMLElement>(".plugin-meter-fill");
      if (fill) fill.style.width = `${(ratio * 100).toFixed(1)}%`;
      const readout = meterNode.querySelector<HTMLElement>(".plugin-dialog-slider-value");
      if (readout) readout.textContent = max <= 1 ? `${Math.round(ratio * 100)}%` : num.toFixed(1);
      meterNode.setAttribute("aria-valuenow", String(num));
      continue;
    }

    const fieldNode = body.querySelector<HTMLElement>(`[data-plugin-field="${escaped}"]`);
    if (!fieldNode) continue;
    if (fieldNode instanceof HTMLInputElement) {
      if (fieldNode.type === "checkbox" || fieldNode.type === "radio") {
        const next = Boolean(raw);
        fieldNode.checked = next;
        if (stateValues) stateValues[id] = next;
      } else if (fieldNode.type === "range" || fieldNode.type === "number") {
        const num = typeof raw === "number" ? raw : Number(raw);
        if (!Number.isFinite(num)) continue;
        fieldNode.value = String(num);
        if (fieldNode.type === "range") {
          const group = fieldNode.closest(".plugin-dialog-slider-group");
          const readout = group?.querySelector<HTMLElement>(".plugin-dialog-slider-value");
          if (readout) readout.textContent = fieldNode.value;
        }
        if (stateValues) stateValues[id] = num;
      } else if (raw != null) {
        fieldNode.value = String(raw);
        if (stateValues) stateValues[id] = fieldNode.value;
      }
    } else if (fieldNode instanceof HTMLSelectElement && raw != null) {
      fieldNode.value = String(raw);
      if (stateValues) stateValues[id] = fieldNode.value;
    } else if (fieldNode.classList.contains("plugin-dialog-label") && raw != null) {
      fieldNode.textContent = String(raw);
    }
  }
}

/** Shows a declarative control tree in the shared modal dialog and resolves with confirm + values. */
export async function showPluginDialog(tree: unknown): Promise<{ confirmed: boolean; values: Record<string, unknown> }> {
  const root = asControl(tree);
  if (!root) return { confirmed: false, values: {} };
  const body = document.createElement("div");
  body.className = "plugin-dialog-body flex flex-col gap-2.5";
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
    box.className =
      type === "row"
        ? "plugin-dialog-row flex flex-wrap items-center gap-2"
        : "plugin-dialog-column flex flex-col gap-2.5";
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
    wrap.className = "plugin-meter flex flex-col gap-1";
    if (control.id) wrap.dataset.pluginMeter = control.id;
    wrap.dataset.min = String(min);
    wrap.dataset.max = String(max);
    wrap.setAttribute("role", "progressbar");
    wrap.setAttribute("aria-valuemin", String(min));
    wrap.setAttribute("aria-valuemax", String(max));
    wrap.setAttribute("aria-valuenow", String(current));

    const labelText = controlLabel(control);
    const head = document.createElement("div");
    head.className = "plugin-dialog-slider-head flex items-center justify-between gap-2";
    const lbl = document.createElement("span");
    lbl.className = "plugin-dialog-field-label text-xs leading-[1.3] text-[var(--ui-muted)]";
    lbl.textContent = labelText;
    const readout = document.createElement("span");
    readout.className =
      "plugin-dialog-slider-value min-w-[2.5ch] text-right text-xs tabular-nums text-[var(--ui-text)]";
    readout.textContent = max <= 1 ? `${Math.round(ratio * 100)}%` : current.toFixed(1);
    head.append(lbl, readout);

    const track = document.createElement("div");
    track.className =
      "plugin-meter-track h-1.5 w-full overflow-hidden rounded-full border border-[var(--ui-line)] bg-[var(--ui-panel-2)]";
    const fill = document.createElement("div");
    fill.className =
      "plugin-meter-fill h-full rounded-[inherit] bg-[var(--ui-accent)] [transition:width_60ms_linear]";
    fill.style.width = `${(ratio * 100).toFixed(1)}%`;
    track.append(fill);

    wrap.append(head, track);
    parent.append(wrap);
    return;
  }

  if (type === "separator") {
    const line = document.createElement("hr");
    line.className = "plugin-dialog-separator my-1 border-0 border-t border-[var(--ui-line)]";
    parent.append(line);
    return;
  }

  if (type === "label") {
    const node = document.createElement("p");
    node.className =
      "plugin-dialog-label m-0 text-[length:var(--ui-font-md,13px)] leading-[1.45] text-[var(--ui-text)]";
    node.textContent = controlLabel(control);
    if (control.id) node.dataset.pluginField = control.id;
    parent.append(node);
    return;
  }

  if (type === "button") {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = UI_BTN_CLASS;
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
    wrap.className = "plugin-dialog-check inline-flex cursor-pointer items-center gap-2 text-[13px] text-[var(--ui-text)]";
    const field = document.createElement("input");
    field.type = type;
    field.className = "plugin-dialog-check-input m-0 [accent-color:var(--ui-accent)]";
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
    wrap.className = "plugin-dialog-slider-group flex flex-col gap-1";
    const readout = document.createElement("span");
    readout.className =
      "plugin-dialog-slider-value min-w-[2.5ch] text-right text-xs tabular-nums text-[var(--ui-text)]";
    if (labelText) {
      const head = document.createElement("div");
      head.className = "plugin-dialog-slider-head flex items-center justify-between gap-2";
      const lbl = document.createElement("span");
      lbl.className = "plugin-dialog-field-label text-xs leading-[1.3] text-[var(--ui-muted)]";
      lbl.textContent = labelText;
      head.append(lbl, readout);
      wrap.append(head);
    }
    const field = document.createElement("input");
    field.type = "range";
    field.className = "plugin-dialog-slider min-w-0 w-full flex-1 [accent-color:var(--ui-accent)]";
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
      row.className = "plugin-dialog-slider-inline flex items-center justify-between gap-2";
      row.append(field, readout);
      wrap.append(row);
    }
    parent.append(wrap);
    if (control.id) values[control.id] = parseNumericFieldValue(field, control.min ?? 0);
    return;
  }

  const field = document.createElement(type === "select" ? "select" : "input");
  field.className =
    type === "color"
      ? "plugin-dialog-color box-border h-8 w-full cursor-pointer rounded-[var(--ui-radius-card)] border border-[var(--ui-line-control,var(--ui-line-strong))] bg-[var(--ui-panel-2)] p-0.5"
      : "plugin-dialog-field box-border min-h-8 w-full min-w-0 rounded-[var(--ui-radius-card)] border border-[var(--ui-line-control,var(--ui-line-strong))] bg-[var(--ui-panel-2)] px-2 py-1 text-[13px] text-[var(--ui-text)] outline-none [transition:border-color_var(--ui-dur-fast)_var(--ui-ease)] focus:border-[var(--ui-accent)]";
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
    group.className = "plugin-dialog-field-group flex flex-col gap-1";
    const lbl = document.createElement("span");
    lbl.className = "plugin-dialog-field-label text-xs leading-[1.3] text-[var(--ui-muted)]";
    lbl.textContent = labelText;
    group.append(lbl, field);
    parent.append(group);
  } else {
    parent.append(field);
  }
  if (control.id) {
    values[control.id] =
      field instanceof HTMLInputElement && field.type === "number"
        ? parseNumericFieldValue(field, control.min ?? 0)
        : field.value;
  }
}

/** Renders an inline tab bar and panel area for Aseprite-style multi-page forms. */
function renderTabs(
  control: PluginControl,
  parent: HTMLElement,
  values: Record<string, unknown>,
  onTabChange?: (tabControlId: string, tabId: string) => void,
): void {
  const tabs = resolveTabSpecs(control);
  if (!tabs.length) return;
  const controlId = control.id ?? "";
  const requested = typeof control.value === "string" ? control.value : "";
  let activeId = tabs.some((tab) => tab.id === requested) ? requested : tabs[0].id;

  const container = document.createElement("div");
  container.className = "plugin-tabs flex flex-col gap-2.5";
  if (controlId) container.dataset.pluginField = controlId;
  container.dataset.pluginTabsActive = activeId;

  const bar = document.createElement("div");
  bar.className = "plugin-tabs-bar flex flex-wrap gap-1 border-b border-[var(--ui-line)] pb-1.5";
  bar.setAttribute("role", "tablist");

  const content = document.createElement("div");
  content.className = "plugin-tabs-content flex flex-col gap-2.5";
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
    btn.className =
      "plugin-tab-btn inline-flex cursor-pointer items-center gap-1.5 rounded-[var(--ui-radius-card)] border-0 bg-transparent px-2.5 py-1.5 text-[13px] text-[var(--ui-muted)] [transition:background_var(--ui-dur-fast)_var(--ui-ease),color_var(--ui-dur-fast)_var(--ui-ease)] hover:bg-[var(--ui-panel-3)] hover:text-[var(--ui-text)] aria-selected:bg-[var(--ui-accent)] aria-selected:text-[var(--ui-on-accent)]";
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
