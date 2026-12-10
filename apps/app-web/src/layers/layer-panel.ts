/**
 * Layer strip shared by the desktop dock and the mobile layer drawer.
 *
 * Rows stay minimal, the way Sketchbook shows them: visibility eye, a preview
 * thumbnail, layer name and opacity. Every editing command lives in a
 * floating secondary menu that opens when the active layer's preview is
 * clicked again, so the strip never grows a toolbar of its own.
 *
 * Groups are drawn as a parent row plus indented children; a fold toggle shows
 * or hides a group's contents. The panel itself never touches a brush engine:
 * rows are rendered from the snapshot the host passes in, and every intent goes
 * back through callbacks.
 */

import { LAYER_BLEND_MODES, type LayerBlendMode } from "@hcp/brush-api";
import { escapeHtml } from "../util/html";
import { iconHtml } from "../icons";
import { startInlineEdit } from "../ui/inline-edit";

export type LayerView = {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  /** 0..1, matching the engine's layer model. */
  opacity: number;
  /** PNG data URL previewing the layer's own pixels; null when unavailable. */
  thumbnail: string | null;
  /** Paint layer or organisational group. */
  kind: "paint" | "group";
  /** Owning group id; empty for root layers. */
  parentId: string;
  blend: LayerBlendMode;
  /** Whether a paintable mask is attached (paint layers only). */
  maskEnabled: boolean;
};

/** Strip-level commands; the secondary menu reuses the same union. */
export type LayerAction = "add" | "up" | "down" | "merge" | "clear" | "delete";

/** Commands only the secondary menu offers. */
type DetailAction =
  | "up"
  | "down"
  | "merge"
  | "clear"
  | "delete"
  | "lock"
  | "visible"
  | "group"
  | "ungroup";

/** Engine features the panel may use; false hides the matching controls. */
export type LayerPanelCapabilities = {
  groups: boolean;
  blend: boolean;
  masks: boolean;
};

/** Vertical band of a row a drag is pointing at. */
type DropMode = "above" | "below" | "inside";

/** One in-flight drag; `active` flips once the pointer clears the dead zone. */
type DragState = {
  id: string;
  /** Layers that move together (selection roots). Empty until the drag arms. */
  ids: string[];
  pointerId: number;
  startX: number;
  startY: number;
  lastY: number;
  active: boolean;
  target: { parentId: string; index: number; rowId: string; mode: DropMode } | null;
  line: HTMLElement | null;
  raf: number;
};

/** Render-time flags the host owns (not derivable from the layer list). */
export type LayerPanelState = {
  /** Active layer's strokes currently target its mask. */
  maskEditing: boolean;
};

export type LayerPanelOptions = {
  /** Element the panel body is rendered into; it fills this node. */
  mount: HTMLElement;
  /** Read on every interaction so an engine swap can change the feature set. */
  capabilities(): LayerPanelCapabilities;
  /**
   * A row was picked. `keepOpen` is set when the tap came from the preview
   * (the user is inspecting that layer), so mobile drawers stay expanded.
   */
  onSelect(id: string, keepOpen: boolean): void;
  onToggleVisible(id: string): void;
  onToggleLock(id: string): void;
  /** New layer name from the in-place rename field (never called when cancelled). */
  onRename(id: string, name: string): void;
  /** Committed opacity in percent (0..100) for one layer. */
  onOpacityCommit(id: string, percent: number): void;
  /** Adds an empty group and selects it. */
  onCreateGroup(): void;
  /** Creates a group and moves this root layer into it (the "wrap" command). */
  onWrapInGroup(id: string): void;
  /** Moves a layer out of its group, or dissolves the group when `id` is one. */
  onUnparent(id: string): void;
  onBlend(id: string, mode: LayerBlendMode): void;
  onToggleMask(id: string): void;
  onToggleMaskEditing(id: string): void;
  onAction(action: LayerAction): void;
  /**
   * Absolute placement from drag-and-drop. `ids` is one layer, or the roots of
   * a Shift-selection (ancestors omitted when a descendant is also selected).
   * Omitted when the engine has no `insertLayer`, which also disables dragging.
   */
  onMove?(ids: string[], parentId: string, index: number): void;
};

export type LayerPanelHandle = {
  /** Re-renders rows and the secondary menu from an engine snapshot. */
  render(layers: LayerView[], activeId: string, state?: LayerPanelState): void;
  /** Closes the secondary menu, e.g. when its drawer collapses. */
  closeDetail(): void;
  destroy(): void;
};

/** Panel body markup; callers wrap it with their own chrome. */
export function layerPanelHtml(): string {
  return `
    <div class="layer-strip">
      <div class="layer-strip-tools">
        <button type="button" class="layer-strip-add" data-layer-add>
          ${iconHtml("add", "layer-strip-add-icon")}<span>新建图层</span>
        </button>
        <button type="button" class="layer-strip-add layer-strip-group-add" data-layer-group-add hidden>
          ${iconHtml("create_new_folder", "layer-strip-add-icon")}<span>新建组</span>
        </button>
      </div>
      <div class="layer-strip-list" data-layer-list role="listbox" aria-label="图层列表"></div>
    </div>`;
}

/** Chinese label for a blend mode; unknown values fall back to 正常. */
function blendLabel(mode: LayerBlendMode): string {
  return LAYER_BLEND_MODES.find((item) => item.id === mode)?.label ?? "正常";
}

/**
 * Builds one layer strip inside `mount`.
 * Two instances (dock pane + mobile drawer) may coexist; each renders the same
 * snapshot and forwards intents to the host.
 */
export function createLayerPanel(options: LayerPanelOptions): LayerPanelHandle {
  const { mount } = options;
  mount.innerHTML = layerPanelHtml();

  /** Typed lookup that fails loudly when the markup drifts from this module. */
  function required<T extends Element>(selector: string): T {
    const el = mount.querySelector<T>(selector);
    if (!el) throw new Error(`layer panel missing ${selector}`);
    return el;
  }

  const list = required<HTMLElement>("[data-layer-list]");
  const addButton = required<HTMLButtonElement>("[data-layer-add]");
  const groupButton = required<HTMLButtonElement>("[data-layer-group-add]");

  let views: LayerView[] = [];
  let activeId = "";
  let state: LayerPanelState = { maskEditing: false };
  /** Groups whose children are hidden; expanded is the default. */
  const collapsed = new Set<string>();
  /** Floating secondary menu; created on first use and reused afterwards. */
  let detail: HTMLElement | null = null;
  /** Layer the menu belongs to, or null when it is closed. */
  let detailId: string | null = null;
  /** Viewport point a right-click menu opened at; null for tap-opened menus. */
  let detailAnchor: { x: number; y: number } | null = null;
  /** Live drag, or null. Mouse/pen only: touch keeps scrolling the strip. */
  let drag: DragState | null = null;
  /**
   * Click that follows a drop must not re-select the row. A timestamp (not a
   * boolean) so a drag that ends outside the strip can never swallow a later,
   * unrelated click.
   */
  let suppressClickUntil = 0;
  /**
   * Shift-click selection. Always contains the active layer after a render,
   * so a plain click (which replaces it with one id) and an engine-driven
   * active change stay in agreement.
   */
  const multi = new Set<string>();

  /** Drops ids that no longer exist, and collapses to the active layer when it left the set. */
  function reconcileMulti(layers: LayerView[], active: string): void {
    const live = new Set(layers.map((layer) => layer.id));
    for (const id of multi) {
      if (!live.has(id)) multi.delete(id);
    }
    if (!multi.has(active)) {
      multi.clear();
      if (active) multi.add(active);
    }
  }

  /**
   * Selected layers whose ancestor is not also selected.
   * Moving a group already moves its children, so those children stay out.
   */
  function selectionRoots(ids: Iterable<string>): string[] {
    const picked = new Set(ids);
    return views
      .filter((view) => picked.has(view.id))
      .filter((view) => !ancestorIds(view.id).some((ancestor) => picked.has(ancestor)))
      .map((view) => view.id);
  }

  /** Layers the current drag will move; the grabbed row until the drag arms. */
  function draggedIds(): string[] {
    if (!drag) return [];
    return drag.ids.length ? drag.ids : [drag.id];
  }

  /** Children of one parent in the order the engine reports them (bottom → top). */
  function childrenByParent(): Map<string, LayerView[]> {
    const map = new Map<string, LayerView[]>();
    for (const view of views) {
      const key = view.parentId || "";
      const bucket = map.get(key);
      if (bucket) bucket.push(view);
      else map.set(key, [view]);
    }
    return map;
  }

  /** Visible rows top → bottom, expanding groups unless they are folded. */
  function displayRows(): Array<{ view: LayerView; depth: number }> {
    const byParent = childrenByParent();
    const out: Array<{ view: LayerView; depth: number }> = [];
    const walk = (parentId: string, depth: number): void => {
      const children = (byParent.get(parentId) || []).slice().reverse();
      for (const view of children) {
        out.push({ view, depth });
        if (view.kind === "group" && !collapsed.has(view.id)) walk(view.id, depth + 1);
      }
    };
    walk("", 0);
    return out;
  }

  /** Direct children of one parent, bottom → top, from the current snapshot. */
  function siblingsOf(parentId: string): LayerView[] {
    return views.filter((view) => (view.parentId || "") === (parentId || ""));
  }

  /** Ancestor ids of a layer, used to forbid dropping a group into itself. */
  function ancestorIds(id: string): string[] {
    const byId = new Map(views.map((view) => [view.id, view]));
    const out: string[] = [];
    let current = byId.get(id);
    while (current?.parentId) {
      out.push(current.parentId);
      current = byId.get(current.parentId);
    }
    return out;
  }

  /**
   * Turns a hovered row + band into an absolute slot. `index` counts siblings
   * bottom → top with the dragged layer already removed, which is exactly what
   * the engine's `insertLayer` expects.
   */
  function dropSlot(
    view: LayerView,
    mode: DropMode,
  ): { parentId: string; index: number } | null {
    const moving = new Set(draggedIds());
    if (!moving.size || moving.has(view.id)) return null;
    const blocked = (parentId: string): boolean =>
      moving.has(parentId) || ancestorIds(parentId).some((ancestor) => moving.has(ancestor));
    if (mode === "inside") {
      if (blocked(view.id)) return null;
      const kids = siblingsOf(view.id).filter((item) => !moving.has(item.id));
      return { parentId: view.id, index: kids.length };
    }
    const parentId = view.parentId || "";
    if (blocked(parentId)) return null;
    const siblings = siblingsOf(parentId).filter((item) => !moving.has(item.id));
    const anchor = siblings.findIndex((item) => item.id === view.id);
    if (anchor < 0) return null;
    return { parentId, index: mode === "above" ? anchor + 1 : anchor };
  }

  /** Drop slot under the pointer; null in the dead space beside the list. */
  function resolveTarget(clientY: number): DragState["target"] {
    if (!drag) return null;
    const rows = [...list.querySelectorAll<HTMLElement>(".layer-strip-row")];
    if (!rows.length) return null;
    const first = rows[0].getBoundingClientRect();
    const last = rows[rows.length - 1].getBoundingClientRect();

    // Above everything = top of the root stack.
    if (clientY < first.top) {
      const moving = new Set(draggedIds());
      const index = siblingsOf("").filter((item) => !moving.has(item.id)).length;
      return { parentId: "", index, rowId: rows[0].dataset.layerId || "", mode: "above" };
    }
    // Below everything = bottom of the root stack, even when the last visible
    // row is nested inside a group.
    if (clientY >= last.bottom) {
      return { parentId: "", index: 0, rowId: rows[rows.length - 1].dataset.layerId || "", mode: "below" };
    }

    const rowEl = rows.find((el) => {
      const rect = el.getBoundingClientRect();
      return clientY >= rect.top && clientY < rect.bottom;
    });
    if (!rowEl) return null;
    const view = views.find((item) => item.id === rowEl.dataset.layerId);
    if (!view) return null;
    const rect = rowEl.getBoundingClientRect();
    const ratio = (clientY - rect.top) / Math.max(1, rect.height);
    // A group's middle band means "inside", so folders are targets, not just
    // boundaries; paint rows only ever split into above / below.
    const mode: DropMode =
      view.kind === "group"
        ? ratio < 0.3
          ? "above"
          : ratio > 0.7
            ? "below"
            : "inside"
        : ratio < 0.5
          ? "above"
          : "below";
    const slot = dropSlot(view, mode);
    if (!slot) return null;
    return { ...slot, rowId: view.id, mode };
  }

  /** Removes the insertion line and any "inside group" highlight. */
  function clearDropMarks(): void {
    drag?.line?.remove();
    if (drag) drag.line = null;
    for (const el of list.querySelectorAll<HTMLElement>(".is-drop-inside")) {
      el.classList.remove("is-drop-inside");
    }
  }

  /** Draws the line (or group outline) for a drop slot. */
  function paintDropMarks(target: DragState["target"]): void {
    clearDropMarks();
    if (!drag || !target) return;
    const rowEl = list.querySelector<HTMLElement>(
      `.layer-strip-row[data-layer-id="${target.rowId}"]`,
    );
    if (!rowEl) return;
    if (target.mode === "inside") {
      rowEl.classList.add("is-drop-inside");
      return;
    }
    const line = document.createElement("div");
    line.className = "layer-drop-line";
    line.setAttribute("aria-hidden", "true");
    const depth = Number(rowEl.style.getPropertyValue("--layer-depth")) || 0;
    line.style.marginLeft = `calc(2px + ${depth} * 14px)`;
    if (target.mode === "above") rowEl.before(line);
    else rowEl.after(line);
    drag.line = line;
  }

  /** Recomputes the drop slot and repaints only when it actually changed. */
  function updateDragTarget(clientY: number): void {
    if (!drag) return;
    drag.lastY = clientY;
    const next = resolveTarget(clientY);
    const prev = drag.target;
    const same =
      next != null &&
      prev != null &&
      next.parentId === prev.parentId &&
      next.index === prev.index &&
      next.mode === prev.mode &&
      next.rowId === prev.rowId;
    if (same) return;
    drag.target = next;
    paintDropMarks(next);
  }

  /** Scrolls the strip while a drag hovers near its top or bottom edge. */
  function autoScrollDrag(): void {
    if (!drag?.active) return;
    const rect = list.getBoundingClientRect();
    const edge = 28;
    const y = drag.lastY;
    let delta = 0;
    if (y < rect.top + edge) delta = -Math.ceil((rect.top + edge - y) / 4);
    else if (y > rect.bottom - edge) delta = Math.ceil((y - (rect.bottom - edge)) / 4);
    if (delta !== 0) {
      const before = list.scrollTop;
      list.scrollTop = before + Math.max(-12, Math.min(12, delta));
      if (list.scrollTop !== before) updateDragTarget(y);
    }
    drag.raf = requestAnimationFrame(autoScrollDrag);
  }

  /**
   * True when the drop slot is where this block already sits, in the same order.
   * Skipping the commit keeps a no-op drag out of the undo stack.
   */
  function isCurrentSlot(ids: string[], target: NonNullable<DragState["target"]>): boolean {
    const moving = new Set(ids);
    const members = views.filter((view) => moving.has(view.id));
    if (!members.length || members.length !== ids.length) return false;
    if (members.some((view) => (view.parentId || "") !== (target.parentId || ""))) return false;
    const positions = siblingsOf(target.parentId)
      .map((view, index) => (moving.has(view.id) ? index : -1))
      .filter((index) => index >= 0);
    for (let i = 1; i < positions.length; i += 1) {
      if (positions[i] !== positions[0] + i) return false;
    }
    return positions[0] === target.index;
  }

  /** Ends the drag, committing the highlighted slot when asked to. */
  function endDrag(commit: boolean): void {
    if (!drag) return;
    const state = drag;
    cancelAnimationFrame(state.raf);
    clearDropMarks();
    for (const el of list.querySelectorAll<HTMLElement>(".is-drag-source")) {
      el.classList.remove("is-drag-source");
    }
    list.classList.remove("is-drag-active");
    drag = null;
    if (state.active) suppressClickUntil = performance.now() + 300;
    if (commit && state.active && state.target) {
      const ids = state.ids.length ? state.ids : [state.id];
      if (!isCurrentSlot(ids, state.target)) {
        options.onMove?.(ids, state.target.parentId, state.target.index);
      }
    }
  }

  /** Mouse/pen presses on a row arm a possible drag; touch keeps scrolling. */
  function onDragPointerDown(event: PointerEvent): void {
    if (!options.onMove || event.button !== 0) return;
    if (event.pointerType !== "mouse" && event.pointerType !== "pen") return;
    const target = event.target as HTMLElement;
    if (target.closest(".is-editing, [data-layer-fold], [data-layer-eye]")) return;
    const row = target.closest<HTMLElement>(".layer-strip-row");
    const id = row?.dataset.layerId;
    if (!row || !id) return;
    drag = {
      id,
      ids: [],
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastY: event.clientY,
      active: false,
      target: null,
      line: null,
      raf: 0,
    };
  }

  /** Past a 5px dead zone the drag becomes real and starts tracking slots. */
  function onDragPointerMove(event: PointerEvent): void {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (!drag.active) {
      const movedX = Math.abs(event.clientX - drag.startX);
      const movedY = Math.abs(event.clientY - drag.startY);
      if (movedX < 5 && movedY < 5) return;
      drag.active = true;
      // A row outside the Shift-set moves alone; the set itself updates when
      // the host re-renders with the new active layer.
      const basis = multi.has(drag.id) ? multi : [drag.id];
      drag.ids = selectionRoots(basis);
      for (const movedId of drag.ids) {
        list
          .querySelector<HTMLElement>(`.layer-strip-row[data-layer-id="${movedId}"]`)
          ?.classList.add("is-drag-source");
      }
      const rowEl = list.querySelector<HTMLElement>(
        `.layer-strip-row[data-layer-id="${drag.id}"]`,
      );
      // Capture now, not on pointerdown: plain taps must stay ordinary taps.
      // Capture can throw when the pointer already ended (or is synthetic), and
      // losing it only costs tracking outside the strip, never the drag itself.
      try {
        rowEl?.setPointerCapture(event.pointerId);
      } catch {
        // No capture: pointermove still arrives while over the panel.
      }
      list.classList.add("is-drag-active");
      drag.raf = requestAnimationFrame(autoScrollDrag);
    }
    event.preventDefault();
    updateDragTarget(event.clientY);
  }

  /** Drop on release, abandon on cancel. */
  function onDragPointerUp(event: PointerEvent): void {
    if (!drag || event.pointerId !== drag.pointerId) return;
    endDrag(event.type !== "pointercancel");
  }

  /** One compact row: fold, eye, preview, name, badges and opacity. */
  function rowHtml(layer: LayerView, active: boolean, depth: number): string {
    const inMulti = multi.size > 1 && multi.has(layer.id);
    const classes = ["layer-strip-row", active ? "is-active" : ""]
      .concat(inMulti ? ["is-multi"] : [])
      .concat(layer.visible ? [] : ["is-hidden"])
      .concat(layer.kind === "group" ? ["is-group"] : [])
      .filter(Boolean)
      .join(" ");
    const preview = layer.thumbnail
      ? `<img class="layer-thumb-image" src="${layer.thumbnail}" alt="" draggable="false">`
      : "";
    const groupMark = layer.kind === "group"
      ? `<span class="layer-thumb-group" aria-hidden="true">${iconHtml("folder", "layer-thumb-group-icon")}</span>`
      : "";
    const lock = layer.locked
      ? `<span class="layer-thumb-lock" aria-hidden="true">${iconHtml("lock", "layer-thumb-lock-icon")}</span>`
      : "";
    const eyeLabel = layer.visible ? "隐藏图层" : "显示图层";
    const fold = layer.kind === "group"
      ? `<button type="button" class="layer-fold" data-layer-fold aria-label="${collapsed.has(layer.id) ? "展开组" : "折叠组"}" aria-expanded="${!collapsed.has(layer.id)}">${iconHtml(collapsed.has(layer.id) ? "chevron_right" : "expand_more", "layer-fold-icon")}</button>`
      : `<span class="layer-fold layer-fold-spacer" aria-hidden="true"></span>`;
    const blend =
      layer.kind === "paint" && layer.blend !== "source-over"
        ? `<span class="layer-strip-blend">${escapeHtml(blendLabel(layer.blend))}</span>`
        : "";
    const mask = layer.kind === "paint" && layer.maskEnabled
      ? `<span class="layer-strip-mask" title="已附加蒙版">${iconHtml("contrast", "layer-strip-mask-icon")}</span>`
      : "";
    return `<div class="${classes}" data-layer-id="${layer.id}" data-layer-kind="${layer.kind}" role="option" aria-selected="${active || inMulti}" style="--layer-depth:${depth}">
      ${fold}
      <button type="button" class="layer-eye" data-layer-eye aria-label="${eyeLabel}" aria-pressed="${layer.visible}">
        ${iconHtml(layer.visible ? "visibility" : "visibility_off", "layer-eye-icon")}
      </button>
      <button type="button" class="layer-thumb" data-layer-thumb aria-label="图层预览 ${escapeHtml(layer.name)}" aria-expanded="false">
        ${preview}${groupMark}${lock}
      </button>
      <span class="layer-strip-meta">
        <span class="layer-strip-title">
          <span class="layer-strip-name" title="双击重命名">${escapeHtml(layer.name)}</span>
          ${blend}${mask}
        </span>
        <span class="layer-strip-opacity">${layer.kind === "group" ? "组" : `${Math.round(layer.opacity * 100)}%`}</span>
      </span>
    </div>`;
  }

  /** Mirrors the open menu onto the matching preview's aria-expanded. */
  function syncExpanded(): void {
    for (const thumb of list.querySelectorAll<HTMLElement>("[data-layer-thumb]")) {
      const id = thumb.closest<HTMLElement>(".layer-strip-row")?.dataset.layerId;
      thumb.setAttribute("aria-expanded", detailId != null && id === detailId ? "true" : "false");
    }
  }

  /**
   * Commands of the secondary menu, resolved against the current snapshot.
   * Groups get the folder-specific subset: no merge into a folder, no opacity
   * (the compositor only applies paint-layer opacity), and dissolve instead of
   * "remove from group".
   *
   * Movement and merge are judged against the *siblings*, not the global list:
   * a nested layer's global index says nothing about whether it can go up, and
   * a group directly below makes "merge down" impossible.
   */
  function detailActions(
    view: LayerView,
    index: number,
    total: number,
  ): Array<{ action: DetailAction; icon: string; label: string; disabled: boolean; active: boolean }> {
    const caps = options.capabilities();
    const isGroup = view.kind === "group";
    const siblings = siblingsOf(view.parentId || "");
    const siblingIndex = siblings.findIndex((item) => item.id === view.id);
    const lower = siblingIndex > 0 ? siblings[siblingIndex - 1] : null;
    const actions: Array<{
      action: DetailAction;
      icon: string;
      label: string;
      disabled: boolean;
      active: boolean;
    }> = [
      {
        action: "up",
        icon: "arrow_upward",
        label: "上移",
        disabled: siblingIndex < 0 || siblingIndex >= siblings.length - 1,
        active: false,
      },
      {
        action: "down",
        icon: "arrow_downward",
        label: "下移",
        disabled: !lower,
        active: false,
      },
    ];
    if (!isGroup) {
      actions.push({
        action: "merge",
        icon: "merge_type",
        label: "向下合并",
        // Merging only folds strokes into another *paint* layer.
        disabled: !lower || lower.kind === "group",
        active: false,
      });
      actions.push({ action: "clear", icon: "layers_clear", label: "清空", disabled: false, active: false });
    }
    if (!isGroup) {
      actions.push({
        action: "delete",
        icon: "delete",
        label: "删除",
        disabled: total <= 1,
        active: false,
      });
    }
    actions.push({
      action: "lock",
      icon: view.locked ? "lock" : "lock_open",
      label: view.locked ? "已锁定" : "锁定",
      disabled: false,
      active: view.locked,
    });
    actions.push({
      action: "visible",
      icon: view.visible ? "visibility" : "visibility_off",
      label: view.visible ? "隐藏" : "显示",
      disabled: false,
      active: !view.visible,
    });
    if (caps.groups) {
      // A group can be dissolved; a layer either joins a new group or leaves one.
      if (isGroup) {
        actions.push({ action: "ungroup", icon: "folder_off", label: "解散组", disabled: false, active: false });
      } else if (view.parentId) {
        actions.push({ action: "ungroup", icon: "folder_off", label: "移出组", disabled: false, active: false });
      } else {
        actions.push({ action: "group", icon: "create_new_folder", label: "移入新组", disabled: false, active: false });
      }
    }
    return actions;
  }

  /** Blend-mode select for paint layers, when the engine supports blending. */
  function blendFieldHtml(view: LayerView): string {
    if (view.kind === "group" || !options.capabilities().blend) return "";
    const items = LAYER_BLEND_MODES.map(
      (mode) =>
        `<option value="${mode.id}"${mode.id === view.blend ? " selected" : ""}>${mode.label}</option>`,
    ).join("");
    return `<label class="layer-detail-field">
      <span class="layer-detail-field-label">混合</span>
      <select class="layer-detail-select" data-detail-blend aria-label="图层混合模式">${items}</select>
    </label>`;
  }

  /** Mask attach / paint toggles for paint layers, when masks are supported. */
  function maskFieldHtml(view: LayerView): string {
    if (view.kind === "group" || !options.capabilities().masks) return "";
    const editing = state.maskEditing;
    const paint = view.maskEnabled
      ? `<button type="button" class="layer-detail-mask-toggle${editing ? " is-active" : ""}" data-detail-mask-edit aria-pressed="${editing}">
          ${iconHtml("brush", "layer-detail-icon")}<span>${editing ? "退出蒙版" : "画蒙版"}</span>
        </button>`
      : "";
    return `<div class="layer-detail-mask">
      <button type="button" class="layer-detail-mask-toggle${view.maskEnabled ? " is-active" : ""}" data-detail-mask aria-pressed="${view.maskEnabled}">
        ${iconHtml("contrast", "layer-detail-icon")}<span>${view.maskEnabled ? "蒙版已开" : "加蒙版"}</span>
      </button>
      ${paint}
    </div>`;
  }

  /** Fills the secondary menu with the given layer's state. */
  function renderDetail(): void {
    if (!detail || detailId == null) return;
    const index = views.findIndex((view) => view.id === detailId);
    const view = index >= 0 ? views[index] : null;
    if (!view) {
      closeDetail();
      return;
    }
    const total = views.length;
    const percent = Math.round(view.opacity * 100);
    const actions = detailActions(view, index, total)
      .map(
        (item) =>
          `<button type="button" class="layer-detail-action${item.active ? " is-active" : ""}" data-detail-action="${item.action}"${item.disabled ? " disabled" : ""}>
            ${iconHtml(item.icon, "layer-detail-icon")}<span>${item.label}</span>
          </button>`,
      )
      .join("");
    // Group opacity is not composited by the engine, so the slider would lie.
    const opacityField = view.kind === "group"
      ? ""
      : `<label class="layer-detail-opacity">
        <span class="layer-detail-opacity-label">不透明度</span>
        <input type="range" min="0" max="100" step="1" value="${percent}" data-detail-opacity aria-label="图层不透明度" />
        <span class="layer-detail-opacity-value" data-detail-opacity-value>${percent}%</span>
      </label>`;

    detail.innerHTML = `
      <div class="layer-detail-head">
        <span class="layer-detail-name" data-detail-rename role="button" tabindex="0" title="重命名图层">${escapeHtml(view.name)}</span>
        <span class="layer-detail-index">${total - index} / ${total}</span>
        <button type="button" class="layer-detail-dismiss" data-detail-close aria-label="关闭图层菜单">
          ${iconHtml("close", "layer-detail-close-icon")}
        </button>
      </div>
      <div class="layer-detail-grid">${actions}</div>
      ${maskFieldHtml(view)}
      ${blendFieldHtml(view)}
      ${opacityField}`;
  }

  /** Places the menu beside the strip or at the pointer, kept inside the viewport. */
  function positionDetail(): void {
    if (!detail || detailId == null) return;
    const width = detail.offsetWidth;
    const height = detail.offsetHeight;
    const viewport = window.innerWidth;
    // Right-click menus open at the cursor, the way a desktop context menu does.
    if (detailAnchor) {
      let left = detailAnchor.x;
      let top = detailAnchor.y;
      if (left + width > viewport - 8) left = Math.max(8, left - width);
      if (top + height > window.innerHeight - 8) top = Math.max(8, window.innerHeight - height - 8);
      detail.style.left = `${Math.round(left)}px`;
      detail.style.top = `${Math.round(top)}px`;
      return;
    }
    const row = [...list.querySelectorAll<HTMLElement>(".layer-strip-row")].find(
      (item) => item.dataset.layerId === detailId,
    );
    const anchor = row?.querySelector<HTMLElement>("[data-layer-thumb]");
    if (!anchor) return;
    const rowRect = anchor.getBoundingClientRect();
    // Align with the whole panel, not the preview, so the menu never covers
    // the row's own controls. Sketchbook floats it over the canvas this way.
    const panelRect = mount.getBoundingClientRect();
    let left: number;
    if (viewport < 480) {
      // Phones have no room beside the drawer; centre the menu instead.
      left = Math.max(8, Math.round((viewport - width) / 2));
    } else {
      left = panelRect.left - width - 10;
      if (left < 8) left = Math.max(8, Math.min(panelRect.right + 10, viewport - width - 8));
    }
    const top = Math.max(8, Math.min(rowRect.top, window.innerHeight - height - 8));
    detail.style.left = `${Math.round(left)}px`;
    detail.style.top = `${Math.round(top)}px`;
  }

  /** Opens the secondary menu for one layer, optionally at a pointer point. */
  function openDetail(id: string, anchor?: { x: number; y: number }): void {
    if (!detail) {
      detail = document.createElement("div");
      detail.className = "layer-detail";
      detail.setAttribute("role", "dialog");
      detail.setAttribute("aria-label", "图层设置");
      detail.addEventListener("click", onDetailClick);
      detail.addEventListener("keydown", onDetailKey);
      detail.addEventListener("pointerdown", (event) => event.stopPropagation());
      detail.addEventListener("input", onDetailInput);
      detail.addEventListener("change", onDetailChange);
      document.body.appendChild(detail);
    }
    detailId = id;
    detailAnchor = anchor ?? null;
    renderDetail();
    detail.classList.add("is-open");
    positionDetail();
    syncExpanded();
  }

  /** Hides the secondary menu and forgets which layer owned it. */
  function closeDetail(): void {
    if (detailId == null) return;
    detailId = null;
    detailAnchor = null;
    detail?.classList.remove("is-open");
    syncExpanded();
  }

  /**
   * Turns the menu's title into a text field.
   * The name is a span (not a button) precisely so an input can live inside it;
   * committing goes back through `onRename`, which re-renders and drops the input.
   */
  function renameInDetail(id: string): void {
    const view = views.find((item) => item.id === id);
    const host = detail?.querySelector<HTMLElement>("[data-detail-rename]");
    if (!view || !host) return;
    startInlineEdit(host, {
      value: view.name,
      onCommit: (next) => options.onRename(id, next),
    });
  }

  /** Enter/Space on the focused menu title starts renaming, like a button would. */
  const onDetailKey = (event: KeyboardEvent): void => {
    const target = event.target as HTMLElement;
    if (target.dataset.detailRename == null || detailId == null) return;
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    renameInDetail(detailId);
  };

  /** Menu clicks: close, rename, mask toggles, or one of the layer commands. */
  const onDetailClick = (event: MouseEvent): void => {
    const id = detailId;
    if (!id) return;
    const target = event.target as HTMLElement;
    // Taps inside the rename input must not be read as commands.
    if (target.closest(".is-editing")) return;
    if (target.closest("[data-detail-close]")) {
      closeDetail();
      return;
    }
    if (target.closest("[data-detail-rename]")) {
      renameInDetail(id);
      return;
    }
    if (target.closest("[data-detail-mask]")) {
      options.onToggleMask(id);
      return;
    }
    if (target.closest("[data-detail-mask-edit]")) {
      options.onToggleMaskEditing(id);
      return;
    }
    const action = (target.closest<HTMLElement>("[data-detail-action]")?.dataset
      .detailAction ?? null) as DetailAction | null;
    if (!action) return;
    if (action === "lock") options.onToggleLock(id);
    else if (action === "visible") options.onToggleVisible(id);
    else if (action === "group") options.onWrapInGroup(id);
    else if (action === "ungroup") options.onUnparent(id);
    else {
      // Destructive commands drop the layer itself, so the menu must go too.
      if (action === "delete" || action === "clear") closeDetail();
      options.onAction(action);
    }
  };

  /** Live percentage while the opacity slider is dragged. */
  const onDetailInput = (event: Event): void => {
    const input = event.target as HTMLInputElement;
    if (input.dataset.detailOpacity == null) return;
    const value = detail?.querySelector<HTMLElement>("[data-detail-opacity-value]");
    if (value) value.textContent = `${Math.round(Number(input.value))}%`;
  };

  /** Commits opacity / blend changes once the control settles. */
  const onDetailChange = (event: Event): void => {
    const target = event.target as HTMLElement;
    if (detailId == null) return;
    if (target instanceof HTMLSelectElement && target.dataset.detailBlend != null) {
      options.onBlend(detailId, target.value as LayerBlendMode);
      return;
    }
    if (target instanceof HTMLInputElement && target.dataset.detailOpacity != null) {
      options.onOpacityCommit(detailId, Number(target.value));
    }
  };

  /** Row clicks: fold, eye toggles visibility, preview inspects, body selects. */
  const onClick = (event: MouseEvent): void => {
    const target = event.target as HTMLElement;
    // Clicking into a rename field is text editing, not a row command.
    if (target.closest(".is-editing")) return;
    // The click that a drop synthesises must not re-select or re-open a row.
    if (performance.now() < suppressClickUntil) return;
    const row = target.closest<HTMLElement>(".layer-strip-row");
    const id = row?.dataset.layerId;
    if (!row || !id) return;

    // Shift toggles membership before onSelect, or the following render
    // would collapse the set back to the newly active row.
    if (
      event.shiftKey &&
      options.onMove &&
      !target.closest("[data-layer-fold], [data-layer-eye]")
    ) {
      if (multi.has(id) && multi.size > 1) multi.delete(id);
      else multi.add(id);
      const next = multi.has(id) ? id : [...multi][0] || id;
      closeDetail();
      options.onSelect(next, false);
      return;
    }

    if (target.closest("[data-layer-fold]")) {
      if (collapsed.has(id)) collapsed.delete(id);
      else collapsed.add(id);
      render(views, activeId, state);
      return;
    }
    if (target.closest("[data-layer-eye]")) {
      options.onToggleVisible(id);
      return;
    }
    if (target.closest("[data-layer-thumb]")) {
      // First tap selects (keeping a mobile drawer open); tapping the already
      // selected layer again reveals its secondary menu.
      if (id !== activeId) {
        closeDetail();
        multi.clear();
        multi.add(id);
        options.onSelect(id, true);
        return;
      }
      if (detailId === id) closeDetail();
      else openDetail(id);
      return;
    }
    closeDetail();
    multi.clear();
    multi.add(id);
    options.onSelect(id, false);
  };

  /**
   * Right-click opens the same menu the preview tap opens, but anchored to the
   * cursor. Desktop-only in practice; touch fires `contextmenu` only on
   * long-press, where a menu at the finger is still the right answer.
   */
  const onContextMenu = (event: MouseEvent): void => {
    const target = event.target as HTMLElement;
    const row = target.closest<HTMLElement>(".layer-strip-row");
    const id = row?.dataset.layerId;
    if (!row || !id || drag) return;
    event.preventDefault();
    if (target.closest(".is-editing")) return;
    if (id !== activeId) options.onSelect(id, true);
    openDetail(id, { x: event.clientX, y: event.clientY });
  };

  /** Double-clicking a name starts an in-place rename. */
  const onDblClick = (event: MouseEvent): void => {
    const target = (event.target as HTMLElement).closest<HTMLElement>(".layer-strip-name");
    const id = target?.closest<HTMLElement>(".layer-strip-row")?.dataset.layerId;
    if (!target || !id || target.classList.contains("is-editing")) return;
    const view = views.find((item) => item.id === id);
    if (!view) return;
    startInlineEdit(target, {
      value: view.name,
      onCommit: (next) => options.onRename(id, next),
    });
  };

  /** Any tap outside the menu and the strip dismisses it. */
  const onDocPointerDown = (event: PointerEvent): void => {
    if (detailId == null) return;
    const target = event.target as Node | null;
    if (!target) return;
    if (detail?.contains(target) || list.contains(target) || mount.contains(target)) return;
    closeDetail();
  };

  const onDocKey = (event: KeyboardEvent): void => {
    // Escape inside a rename field cancels the rename; it must not also close
    // the menu (the input stops propagation, but this listener runs on capture).
    if (event.target instanceof HTMLInputElement) return;
    if (event.key !== "Escape") return;
    if (drag?.active) {
      event.preventDefault();
      endDrag(false);
      return;
    }
    if (detailId == null) return;
    event.preventDefault();
    closeDetail();
  };

  /** Follows the row while the strip scrolls; drops the menu when it is gone. */
  const onLayout = (): void => {
    if (detailId == null) return;
    // The panel is display:none when the dock is hidden or the drawer closed,
    // so a menu left over from that state has to go.
    if (!mount.offsetParent) {
      closeDetail();
      return;
    }
    positionDetail();
  };

  /** Expands the groups above `activeId` so the selected row is never hidden. */
  function revealActive(nextViews: LayerView[], nextActiveId: string): void {
    const byId = new Map(nextViews.map((view) => [view.id, view]));
    let current = byId.get(nextActiveId);
    while (current?.parentId) {
      collapsed.delete(current.parentId);
      current = byId.get(current.parentId);
    }
  }

  /** Renders the strip and keeps the menu in sync with engine state. */
  function render(nextViews: LayerView[], nextActiveId: string, nextState?: LayerPanelState): void {
    const prevActiveId = activeId;
    views = nextViews;
    activeId = nextActiveId;
    if (nextState) state = nextState;
    const caps = options.capabilities();
    addButton.hidden = false;
    groupButton.hidden = !caps.groups;
    // Only a *new* selection forces its ancestors open; otherwise collapsing a
    // group that holds the active layer would undo itself on the next render.
    if (prevActiveId !== nextActiveId) revealActive(views, activeId);
    reconcileMulti(views, activeId);
    list.setAttribute("aria-multiselectable", options.onMove ? "true" : "false");
    // innerHTML replacement would jump the list back to the top on every
    // stroke, so restore the scroll offset around it.
    const scrollTop = list.scrollTop;
    list.innerHTML = displayRows()
      .map(({ view, depth }) => rowHtml(view, view.id === activeId, depth))
      .join("");
    list.scrollTop = scrollTop;
    if (detailId != null) {
      if (!nextViews.some((layer) => layer.id === detailId)) closeDetail();
      else {
        renderDetail();
        positionDetail();
      }
    }
    syncExpanded();
  }

  addButton.addEventListener("click", () => options.onAction("add"));
  groupButton.addEventListener("click", () => options.onCreateGroup());
  list.addEventListener("click", onClick);
  list.addEventListener("dblclick", onDblClick);
  list.addEventListener("contextmenu", onContextMenu);
  list.addEventListener("pointerdown", onDragPointerDown);
  list.addEventListener("pointermove", onDragPointerMove);
  list.addEventListener("pointerup", onDragPointerUp);
  list.addEventListener("pointercancel", onDragPointerUp);
  list.addEventListener("scroll", onLayout, { passive: true });
  window.addEventListener("resize", onLayout);
  window.addEventListener("scroll", onLayout, true);
  document.addEventListener("pointerdown", onDocPointerDown, true);
  document.addEventListener("keydown", onDocKey, true);

  return {
    render,
    closeDetail,
    destroy(): void {
      endDrag(false);
      list.removeEventListener("click", onClick);
      list.removeEventListener("dblclick", onDblClick);
      list.removeEventListener("contextmenu", onContextMenu);
      list.removeEventListener("pointerdown", onDragPointerDown);
      list.removeEventListener("pointermove", onDragPointerMove);
      list.removeEventListener("pointerup", onDragPointerUp);
      list.removeEventListener("pointercancel", onDragPointerUp);
      list.removeEventListener("scroll", onLayout);
      window.removeEventListener("resize", onLayout);
      window.removeEventListener("scroll", onLayout, true);
      document.removeEventListener("pointerdown", onDocPointerDown, true);
      document.removeEventListener("keydown", onDocKey, true);
      detail?.remove();
      detail = null;
      detailId = null;
    },
  };
}
