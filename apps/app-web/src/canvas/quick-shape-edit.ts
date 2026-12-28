// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Post-lift quick-shape editor.
 *
 * Recognition stays in the core. This layer only shows the edit bar, places
 * handles from the core snapshot, and sends node, scale, and kind edits back.
 */

import type { BrushEngine } from "@hcp/brush-api";

const QUICK_SHAPE_EDIT_BTN_CLASS =
  "quick-shape-edit-btn h-6 cursor-pointer border border-[var(--ui-line)] bg-[var(--ui-panel)] px-2 py-0 text-[length:var(--ui-font-xs)] text-[var(--ui-text)] [font:inherit] data-[active=true]:border-[var(--ui-accent)] data-[active=true]:text-[var(--ui-accent-strong)]";
const QUICK_SHAPE_NODE_CLASS =
  "quick-shape-node pointer-events-auto absolute -ml-[7px] -mt-[7px] h-3.5 w-3.5 cursor-grab rounded-full border-2 border-[var(--ui-accent)] bg-[var(--ui-panel)] p-0";

export type QuickShapeEditHandle = {
  /** Shows the edit entry after a shaped stroke is released. */
  showPending(): void;
  /** True while handles are visible and the canvas pointer should not paint. */
  isEditing(): boolean;
  /** True while a released shape is waiting or being edited. */
  isOpen(): boolean;
  /** Commits the open shape and hides the bar. */
  commit(): void;
  /** Removes listeners and the bar contents. */
  destroy(): void;
};

type Snapshot = {
  kind: string;
  nodes: Array<[number, number]>;
};

const KIND_BUTTONS: Record<string, Array<{ kind: string; label: string }>> = {
  line: [
    { kind: "line", label: "直线" },
    { kind: "arc", label: "弧" },
  ],
  arc: [
    { kind: "line", label: "直线" },
    { kind: "arc", label: "弧" },
  ],
  ellipse: [
    { kind: "ellipse", label: "椭圆" },
    { kind: "circle", label: "正圆" },
  ],
  circle: [
    { kind: "ellipse", label: "椭圆" },
    { kind: "circle", label: "正圆" },
  ],
  quad: [
    { kind: "quad", label: "四边形" },
    { kind: "rect", label: "矩形" },
    { kind: "square", label: "正方形" },
    { kind: "polyline", label: "折线" },
    { kind: "ellipse", label: "椭圆" },
  ],
  rect: [
    { kind: "quad", label: "四边形" },
    { kind: "rect", label: "矩形" },
    { kind: "square", label: "正方形" },
    { kind: "polyline", label: "折线" },
    { kind: "ellipse", label: "椭圆" },
  ],
  square: [
    { kind: "quad", label: "四边形" },
    { kind: "rect", label: "矩形" },
    { kind: "square", label: "正方形" },
    { kind: "polyline", label: "折线" },
    { kind: "ellipse", label: "椭圆" },
  ],
  triangle: [
    { kind: "triangle", label: "三角" },
    { kind: "quad", label: "四边形" },
    { kind: "polyline", label: "折线" },
  ],
  polyline: [{ kind: "polyline", label: "折线" }],
};

/**
 * Mounts the edit bar on `stage` and the handles on `surface`.
 * `commitStroke` ends the open core stroke after the user accepts the shape.
 */
export function createQuickShapeEdit(options: {
  stage: HTMLElement;
  surface: HTMLElement;
  engine: BrushEngine;
  commitStroke(): void;
}): QuickShapeEditHandle {
  const { stage, surface, engine, commitStroke } = options;
  const barMount = stage.querySelector<HTMLElement>("#quickShapeBar");
  const layerMount = surface.querySelector<HTMLElement>("#quickShapeLayer");
  if (!barMount || !layerMount) {
    throw new Error("board markup missing quick shape edit mounts");
  }
  // Nested painters run later, so keep the narrowed mounts in consts TypeScript still trusts.
  const bar = barMount;
  const layer = layerMount;

  let open = false;
  let editing = false;
  let snapshot: Snapshot | null = null;
  let drag:
    | { mode: "node"; index: number }
    | {
        mode: "scale";
        startDist: number;
        cx: number;
        cy: number;
        kind: string;
        nodes: Array<[number, number]>;
      }
    | null = null;
  let applyRaf = 0;
  let pendingCommand = "";

  /** Parses the core snapshot. Empty or invalid payloads close the editor. */
  async function readSnapshot(): Promise<Snapshot | null> {
    const text = await engine.quickShapeSnapshot?.();
    if (!text) return null;
    try {
      const parsed = JSON.parse(text) as Snapshot;
      if (!parsed.kind || !Array.isArray(parsed.nodes)) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  /** Sends one edit and refreshes handles from the new snapshot. */
  function queueApply(command: string): void {
    pendingCommand = command;
    if (applyRaf) return;
    applyRaf = requestAnimationFrame(() => {
      applyRaf = 0;
      const next = pendingCommand;
      pendingCommand = "";
      if (!next) return;
      void Promise.resolve(engine.quickShapeApply?.(next)).then(() => refresh());
    });
  }

  /** Rebuilds the bar and handles from the latest snapshot. */
  async function refresh(): Promise<void> {
    snapshot = await readSnapshot();
    if (!snapshot) return;
    renderBar();
    renderNodes();
  }

  /** Draws the pending entry, or the kind buttons while editing. */
  function renderBar(): void {
    bar.hidden = !open;
    bar.replaceChildren();
    if (!open) return;
    if (!editing) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = QUICK_SHAPE_EDIT_BTN_CLASS;
      button.textContent = "编辑形状";
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        editing = true;
        layer.hidden = false;
        void refresh();
      });
      bar.append(button);
      return;
    }
    const kinds = KIND_BUTTONS[snapshot?.kind ?? ""] ?? [];
    for (const item of kinds) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = QUICK_SHAPE_EDIT_BTN_CLASS;
      button.textContent = item.label;
      if (item.kind === snapshot?.kind) button.dataset.active = "true";
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        queueApply(JSON.stringify({ op: "convert", kind: item.kind }));
      });
      bar.append(button);
    }
  }

  /** Places one handle per snapshot node, in surface percentages. */
  function renderNodes(): void {
    layer.replaceChildren();
    if (!editing || !snapshot) {
      layer.hidden = true;
      return;
    }
    layer.hidden = false;
    snapshot.nodes.forEach((node, index) => {
      const handle = document.createElement("button");
      handle.type = "button";
      handle.className = QUICK_SHAPE_NODE_CLASS;
      handle.style.left = `${node[0] * 100}%`;
      handle.style.top = `${node[1] * 100}%`;
      handle.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        event.stopPropagation();
        drag = { mode: "node", index };
        handle.setPointerCapture(event.pointerId);
      });
      layer.append(handle);
    });
  }

  /** Converts a client point into normalized surface coordinates. */
  function surfacePoint(event: PointerEvent): { x: number; y: number } {
    const rect = surface.getBoundingClientRect();
    return {
      x: rect.width > 0 ? (event.clientX - rect.left) / rect.width : 0,
      y: rect.height > 0 ? (event.clientY - rect.top) / rect.height : 0,
    };
  }

  /** Average of the current nodes, used as the uniform-scale center. */
  function nodeCenter(): { x: number; y: number } {
    const nodes = snapshot?.nodes ?? [];
    if (nodes.length === 0) return { x: 0.5, y: 0.5 };
    const x = nodes.reduce((sum, node) => sum + node[0], 0) / nodes.length;
    const y = nodes.reduce((sum, node) => sum + node[1], 0) / nodes.length;
    return { x, y };
  }

  /** Moves the grabbed node, or scales the shape from the outline drag. */
  function onLayerMove(event: PointerEvent): void {
    const current = drag;
    if (!current || !editing) return;
    const point = surfacePoint(event);
    if (current.mode === "node") {
      queueApply(JSON.stringify({ op: "node", index: current.index, x: point.x, y: point.y }));
      return;
    }
    const dist = Math.hypot(point.x - current.cx, point.y - current.cy) || current.startDist;
    const factor = dist / current.startDist;
    const nodes = current.nodes.map((node) => [
      current.cx + (node[0] - current.cx) * factor,
      current.cy + (node[1] - current.cy) * factor,
    ]);
    queueApply(JSON.stringify({ kind: current.kind, nodes }));
  }

  /** Ends the current node or scale drag. */
  function onLayerUp(): void {
    drag = null;
  }

  /** Distance from a normalized point to the current node outline, in normalized units. */
  function outlineDistance(point: { x: number; y: number }): number {
    const nodes = snapshot?.nodes ?? [];
    if (nodes.length < 2) return 1;
    let best = 1;
    const closed = snapshot?.kind !== "line" && snapshot?.kind !== "arc" && snapshot?.kind !== "polyline";
    const last = closed ? nodes.length : nodes.length - 1;
    for (let i = 0; i < last; i += 1) {
      const a = nodes[i];
      const b = nodes[(i + 1) % nodes.length];
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const len2 = dx * dx + dy * dy || 1e-6;
      const t = Math.max(0, Math.min(1, ((point.x - a[0]) * dx + (point.y - a[1]) * dy) / len2));
      best = Math.min(best, Math.hypot(point.x - (a[0] + dx * t), point.y - (a[1] + dy * t)));
    }
    return best;
  }

  /**
   * Commits a waiting shape. Before edit mode, the same press continues into a
   * new stroke. While editing, outline presses scale, and a blank press only
   * commits.
   */
  function onStageDown(event: PointerEvent): void {
    if (!open) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest("#quickShapeBar") || target?.classList.contains("quick-shape-node")) return;
    if (editing && snapshot) {
      const point = surfacePoint(event);
      if (outlineDistance(point) < 0.03) {
        event.preventDefault();
        event.stopPropagation();
        const center = nodeCenter();
        const startDist = Math.hypot(point.x - center.x, point.y - center.y) || 0.01;
        drag = {
          mode: "scale",
          startDist,
          cx: center.x,
          cy: center.y,
          kind: snapshot.kind,
          nodes: snapshot.nodes.map((node) => [node[0], node[1]]),
        };
        stage.setPointerCapture(event.pointerId);
        return;
      }
      // Editing: a blank press commits and does not start another stroke.
      event.preventDefault();
      event.stopPropagation();
      commit();
      return;
    }
    // Waiting after lift: commit, then let the canvas start the next stroke.
    commit();
  }

  /** Hides the editor chrome without ending the stroke. */
  function hide(): void {
    open = false;
    editing = false;
    snapshot = null;
    drag = null;
    bar.hidden = true;
    layer.hidden = true;
    bar.replaceChildren();
    layer.replaceChildren();
  }

  /** Ends the open stroke and hides the editor. */
  function commit(): void {
    if (!open) return;
    hide();
    commitStroke();
  }

  stage.addEventListener("pointerdown", onStageDown, true);
  stage.addEventListener("pointermove", onLayerMove);
  stage.addEventListener("pointerup", onLayerUp);
  stage.addEventListener("pointercancel", onLayerUp);

  return {
    showPending(): void {
      open = true;
      editing = true;
      layer.hidden = false;
      void refresh();
    },
    isEditing(): boolean {
      return editing;
    },
    isOpen(): boolean {
      return open;
    },
    commit,
    destroy(): void {
      hide();
      stage.removeEventListener("pointerdown", onStageDown, true);
      stage.removeEventListener("pointermove", onLayerMove);
      stage.removeEventListener("pointerup", onLayerUp);
      stage.removeEventListener("pointercancel", onLayerUp);
    },
  };
}
