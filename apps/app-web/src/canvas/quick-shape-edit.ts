// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Post-lift quick-shape editor.
 *
 * Recognition stays in the core. This layer only shows the edit bar, places
 * constant-screen-size circular handles (plus a rotation knob and center move
 * knob) from the core snapshot, and sends node, rotate, translate, scale, and
 * kind edits back.
 */

import type { BrushEngine } from "@hcp/brush-api";
import { platformHost } from "../platform-host";

const QUICK_SHAPE_EDIT_BTN_CLASS =
  "quick-shape-edit-btn h-7 cursor-pointer !rounded-[8px] border border-[var(--ui-line)] bg-[var(--ui-panel)] px-2.5 py-0 text-[length:var(--ui-font-xs)] text-[var(--ui-text)] [font:inherit] data-[active=true]:border-[var(--ui-accent)] data-[active=true]:text-[var(--ui-accent-strong)]";

/** Transparent 28×28 screen-pixel touch hit-target centered on the handle point, counter-scaled against `#canvasStageSurface`. */
const QUICK_SHAPE_HANDLE_HIT_CLASS =
  "quick-shape-node pointer-events-auto absolute flex h-[28px] w-[28px] cursor-grab items-center justify-center !rounded-full !border-0 !bg-transparent p-0 !shadow-none outline-none [touch-action:none] [transform:translate(-50%,-50%)_scale(var(--qs-inv-scale,1))]";

/** Crisp 11×11 circular vertex dot inside the transparent hit target (`!rounded-full` beats `.room-screen button`). */
const QUICK_SHAPE_VERTEX_DOT_CLASS =
  "pointer-events-none block h-[11px] w-[11px] !rounded-full border-2 border-[var(--ui-accent)] bg-[var(--ui-panel)] shadow-[0_1px_3px_rgba(0,0,0,0.32)]";

/** 20×20 circular badge for the rotation knob. */
const QUICK_SHAPE_ROTATE_BADGE_CLASS =
  "pointer-events-none flex h-[20px] w-[20px] items-center justify-center !rounded-full border-[1.75px] border-[var(--ui-accent)] bg-[var(--ui-panel)] text-[var(--ui-accent)] shadow-[0_1px_4px_rgba(0,0,0,0.34)]";

/** 16×16 subtle circular badge for the center move knob. */
const QUICK_SHAPE_MOVE_BADGE_CLASS =
  "pointer-events-none flex h-[16px] w-[16px] items-center justify-center !rounded-full border-[1.5px] border-[var(--ui-accent)] bg-[var(--ui-panel)]/90 text-[var(--ui-accent)] shadow-[0_1px_3px_rgba(0,0,0,0.28)]";

const ROTATE_ICON_SVG =
  '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>';

const MOVE_ICON_SVG =
  '<svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v18"/><path d="M3 12h18"/></svg>';

/** Screen-pixel distance between the shape anchor edge/radius and the rotation knob. */
const ROTATE_STEM_SCREEN_PX = 28;

export type QuickShapeEditHandle = {
  /** Shows the edit entry after a shaped stroke is released. */
  showPending(): void;
  /** True while handles are visible and the canvas pointer should not paint. */
  isEditing(): boolean;
  /** True while a released shape is waiting or being edited. */
  isOpen(): boolean;
  /** Keeps handle visual size & hit rects constant in screen pixels when the canvas zooms/rotates. */
  followView(): void;
  /** Commits the open shape and hides the bar. */
  commit(): void;
  /** Hides the edit bar and handles when the engine already committed the shape externally. */
  dismiss(): void;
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
  screenToCanvas?(clientX: number, clientY: number): { x: number; y: number };
  getDocumentSize?(): { width: number; height: number };
}): QuickShapeEditHandle {
  const { stage, surface, engine, commitStroke, screenToCanvas, getDocumentSize } = options;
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
  let activeDisplayNodes: Array<[number, number]> | null = null;
  let renderedBarKey = "";
  let handles: HTMLButtonElement[] = [];
  let rotateHandle: HTMLButtonElement | null = null;
  let moveHandle: HTMLButtonElement | null = null;
  let guideSvg: SVGSVGElement | null = null;
  let guideOutline: SVGPathElement | null = null;
  let guideStem: SVGLineElement | null = null;
  let lastInvScale = 1;

  let drag:
    | {
        mode: "node";
        index: number;
        baseKind: string;
        baseNodes: Array<[number, number]>;
      }
    | {
        mode: "rotate";
        baseKind: string;
        baseNodes: Array<[number, number]>;
        cxPx: number;
        cyPx: number;
        startAngle: number;
      }
    | {
        mode: "translate";
        baseKind: string;
        baseNodes: Array<[number, number]>;
        startX: number;
        startY: number;
      }
    | {
        mode: "scale";
        startDist: number;
        cx: number;
        cy: number;
        kind: string;
        nodes: Array<[number, number]>;
      }
    | null = null;
  let applyInFlight = false;
  let pendingCommand = "";

  type InlineSnapshotCarrier = BrushEngine & {
    takeQuickShapeInlineSnapshot?: () => Snapshot | null;
  };

  /** True document pixel aspect dimensions (used so rotation preserves angles on 16:9 / non-square canvases). */
  function docPixelDims(): { w: number; h: number } {
    const doc = getDocumentSize?.();
    if (doc && doc.width > 0 && doc.height > 0) {
      return { w: doc.width, h: doc.height };
    }
    return {
      w: Math.max(1, surface.offsetWidth || surface.clientWidth || 1),
      h: Math.max(1, surface.offsetHeight || surface.clientHeight || 1),
    };
  }

  /** Reads `#canvasStageSurface`'s current CSS `scale(ratio)` without forcing layout. */
  function readSurfaceRatio(): number {
    const match = /scale\(([-\d.eE]+)\)/.exec(surface.style.transform);
    const ratio = match ? Number(match[1]) : 1;
    return ratio > 0 && Number.isFinite(ratio) ? ratio : 1;
  }

  /** Updates `--qs-inv-scale` on `#quickShapeLayer` so handles stay a fixed screen size at any zoom. */
  function syncInverseScale(): boolean {
    const ratio = readSurfaceRatio();
    const inv = 1 / Math.max(0.05, ratio);
    if (Math.abs(inv - lastInvScale) < 1e-4) {
      return false;
    }
    lastInvScale = inv;
    layer.style.setProperty("--qs-inv-scale", inv.toFixed(5));
    return true;
  }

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

  /** Applies `nextSnap` to the DOM in place without destroying active pointer-captured handles. */
  function applySnapshotToDom(nextSnap: Snapshot, syncOverlay: boolean): void {
    snapshot = nextSnap;
    renderBar();
    renderNodes();
    if (syncOverlay) {
      platformHost.scheduleUiOverlayRefresh();
    }
  }

  /** Single-flight coalescing sender: never stacks IPC backlog during high-rate pointer drags. */
  async function pumpApplyQueue(): Promise<void> {
    if (applyInFlight) return;
    applyInFlight = true;
    try {
      while (pendingCommand && open) {
        const next = pendingCommand;
        pendingCommand = "";
        await Promise.resolve(engine.quickShapeApply?.(next));
        if (!open) break;
        const inline = (engine as InlineSnapshotCarrier).takeQuickShapeInlineSnapshot?.() ?? null;
        const nextSnap = inline ?? (await readSnapshot());
        if (!nextSnap) {
          if (open) hide();
          break;
        }
        // While actively dragging, optimistic handle updates already lead at 120Hz; only adopt
        // server snapshot immediately when idle (or after a kind conversion) so handles never rubber-band.
        if (!drag) {
          applySnapshotToDom(nextSnap, true);
        } else {
          snapshot = nextSnap;
          if (renderedBarKey !== `${editing ? "1" : "0"}:${nextSnap.kind}`) {
            renderBar();
          }
        }
      }
    } finally {
      applyInFlight = false;
      if (pendingCommand && open) {
        void pumpApplyQueue();
      } else if (!drag && open && snapshot) {
        applySnapshotToDom(snapshot, true);
      }
    }
  }

  /** Queues one edit command for single-flight execution. */
  function queueApply(command: string): void {
    pendingCommand = command;
    void pumpApplyQueue();
  }

  /** Rebuilds the bar and handles from the latest snapshot. */
  async function refresh(): Promise<void> {
    const nextSnap = await readSnapshot();
    if (!nextSnap) {
      if (open) hide();
      return;
    }
    applySnapshotToDom(nextSnap, true);
  }

  /** Draws the pending entry, or the kind buttons while editing (only mutating DOM when kind/mode changes). */
  function renderBar(): void {
    bar.hidden = !open;
    if (!open) {
      if (renderedBarKey !== "") {
        renderedBarKey = "";
        bar.replaceChildren();
      }
      return;
    }
    const nextKey = `${editing ? "1" : "0"}:${snapshot?.kind ?? ""}`;
    if (nextKey === renderedBarKey) return;
    renderedBarKey = nextKey;
    bar.replaceChildren();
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
    const doneBtn = document.createElement("button");
    doneBtn.type = "button";
    doneBtn.className = QUICK_SHAPE_EDIT_BTN_CLASS;
    doneBtn.dataset.active = "true";
    doneBtn.textContent = "完成";
    doneBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      commit();
    });
    bar.append(doneBtn);
  }

  /** Shape center in normalized `[0..1, 0..1]` coordinates, matching Rust `shape_center`. */
  function computeCenter(kind: string, nodes: Array<[number, number]>): { x: number; y: number } {
    if (nodes.length === 0) return { x: 0.5, y: 0.5 };
    if ((kind === "ellipse" || kind === "circle") && nodes.length >= 4) {
      return {
        x: (nodes[0]![0] + nodes[2]![0]) * 0.5,
        y: (nodes[0]![1] + nodes[2]![1]) * 0.5,
      };
    }
    if (kind === "arc" && nodes.length >= 3) {
      const { w, h } = docPixelDims();
      const ax = nodes[0]![0] * w;
      const ay = nodes[0]![1] * h;
      const bx = nodes[1]![0] * w;
      const by = nodes[1]![1] * h;
      const cx = nodes[2]![0] * w;
      const cy = nodes[2]![1] * h;
      const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
      if (Math.abs(d) >= 1e-3) {
        const a2 = ax * ax + ay * ay;
        const b2 = bx * bx + by * by;
        const c2 = cx * cx + cy * cy;
        const ux = (a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d;
        const uy = (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d;
        return { x: ux / w, y: uy / h };
      }
      return {
        x: (nodes[0]![0] + nodes[2]![0]) * 0.5,
        y: (nodes[0]![1] + nodes[2]![1]) * 0.5,
      };
    }
    const x = nodes.reduce((sum, node) => sum + node[0], 0) / nodes.length;
    const y = nodes.reduce((sum, node) => sum + node[1], 0) / nodes.length;
    return { x, y };
  }

  /** Computes the stem base & rotation knob positions in surface-CSS pixels (`0..surfaceW`, `0..surfaceH`). */
  function computeRotationPlacement(
    kind: string,
    nodes: Array<[number, number]>,
    surfaceW: number,
    surfaceH: number,
  ): { stemX: number; stemY: number; knobX: number; knobY: number } {
    const center = computeCenter(kind, nodes);
    const cx = center.x * surfaceW;
    const cy = center.y * surfaceH;
    const stemLen = ROTATE_STEM_SCREEN_PX * lastInvScale;

    let stemX = cx;
    let stemY = cy;
    let nx = 0;
    let ny = -1;

    if ((kind === "rect" || kind === "square" || kind === "quad" || kind === "triangle") && nodes.length >= 3) {
      // Pick the edge midpoint highest on the canvas (smallest Y) and extend outward from center.
      let bestMidY = Number.POSITIVE_INFINITY;
      for (let i = 0; i < nodes.length; i += 1) {
        const a = nodes[i]!;
        const b = nodes[(i + 1) % nodes.length]!;
        const mx = ((a[0] + b[0]) * 0.5) * surfaceW;
        const my = ((a[1] + b[1]) * 0.5) * surfaceH;
        if (my < bestMidY) {
          bestMidY = my;
          stemX = mx;
          stemY = my;
        }
      }
      const vx = stemX - cx;
      const vy = stemY - cy;
      const vlen = Math.hypot(vx, vy);
      if (vlen > 1e-3) {
        nx = vx / vlen;
        ny = vy / vlen;
      }
    } else if ((kind === "ellipse" || kind === "circle") && nodes.length >= 4) {
      // Anchor to the axis tip with smallest Y and extend outward along that axis.
      let bestIdx = 0;
      for (let i = 1; i < 4; i += 1) {
        if (nodes[i]![1] < nodes[bestIdx]![1]) {
          bestIdx = i;
        }
      }
      stemX = nodes[bestIdx]![0] * surfaceW;
      stemY = nodes[bestIdx]![1] * surfaceH;
      const vx = stemX - cx;
      const vy = stemY - cy;
      const vlen = Math.hypot(vx, vy);
      if (vlen > 1e-3) {
        nx = vx / vlen;
        ny = vy / vlen;
      }
    } else if (nodes.length >= 2) {
      // Line / arc / polyline: perpendicular to chord `nodes[0] -> nodes[last]` pointing toward -Y.
      const first = nodes[0]!;
      const last = nodes[nodes.length - 1]!;
      if (kind === "arc" && nodes.length >= 3) {
        stemX = nodes[1]![0] * surfaceW;
        stemY = nodes[1]![1] * surfaceH;
      } else {
        stemX = ((first[0] + last[0]) * 0.5) * surfaceW;
        stemY = ((first[1] + last[1]) * 0.5) * surfaceH;
      }
      const dx = (last[0] - first[0]) * surfaceW;
      const dy = (last[1] - first[1]) * surfaceH;
      const dlen = Math.hypot(dx, dy);
      if (dlen > 1e-3) {
        nx = dy / dlen;
        ny = -dx / dlen;
        if (ny > 0) {
          nx = -nx;
          ny = -ny;
        }
      }
    }

    return {
      stemX,
      stemY,
      knobX: stemX + nx * stemLen,
      knobY: stemY + ny * stemLen,
    };
  }

  /** Builds the SVG guide path in surface-CSS pixels for the current shape outline. */
  function buildGuidePath(
    kind: string,
    nodes: Array<[number, number]>,
    surfaceW: number,
    surfaceH: number,
  ): string {
    if (nodes.length < 2) return "";
    if ((kind === "ellipse" || kind === "circle") && nodes.length >= 4) {
      const cx = ((nodes[0]![0] + nodes[2]![0]) * 0.5) * surfaceW;
      const cy = ((nodes[0]![1] + nodes[2]![1]) * 0.5) * surfaceH;
      const ux = nodes[0]![0] * surfaceW - cx;
      const uy = nodes[0]![1] * surfaceH - cy;
      const vx = nodes[1]![0] * surfaceW - cx;
      const vy = nodes[1]![1] * surfaceH - cy;
      const steps = 40;
      const parts: string[] = [];
      for (let i = 0; i <= steps; i += 1) {
        const t = (i / steps) * Math.PI * 2;
        const cos = Math.cos(t);
        const sin = Math.sin(t);
        const px = cx + ux * cos + vx * sin;
        const py = cy + uy * cos + vy * sin;
        parts.push(`${i === 0 ? "M" : "L"}${px.toFixed(1)},${py.toFixed(1)}`);
      }
      return `${parts.join(" ")} Z`;
    }
    if (kind === "arc" && nodes.length >= 3) {
      const p0x = nodes[0]![0] * surfaceW;
      const p0y = nodes[0]![1] * surfaceH;
      const p1x = nodes[1]![0] * surfaceW;
      const p1y = nodes[1]![1] * surfaceH;
      const p2x = nodes[2]![0] * surfaceW;
      const p2y = nodes[2]![1] * surfaceH;
      const d = 2 * (p0x * (p1y - p2y) + p1x * (p2y - p0y) + p2x * (p0y - p1y));
      if (Math.abs(d) >= 1e-2) {
        const a2 = p0x * p0x + p0y * p0y;
        const b2 = p1x * p1x + p1y * p1y;
        const c2 = p2x * p2x + p2y * p2y;
        const ux = (a2 * (p1y - p2y) + b2 * (p2y - p0y) + c2 * (p0y - p1y)) / d;
        const uy = (a2 * (p2x - p1x) + b2 * (p0x - p2x) + c2 * (p1x - p0x)) / d;
        const r = Math.hypot(p0x - ux, p0y - uy);
        const wrapTau = (ang: number): number => {
          const m = ang % (Math.PI * 2);
          return m < 0 ? m + Math.PI * 2 : m;
        };
        const a0 = Math.atan2(p0y - uy, p0x - ux);
        const am = Math.atan2(p1y - uy, p1x - ux);
        const a2Ang = Math.atan2(p2y - uy, p2x - ux);
        const ccw = wrapTau(a2Ang - a0);
        const midCcw = wrapTau(am - a0);
        const sweep = midCcw <= ccw + 1e-3 ? ccw : ccw - Math.PI * 2;
        const steps = 28;
        const parts: string[] = [];
        for (let i = 0; i <= steps; i += 1) {
          const t = a0 + sweep * (i / steps);
          parts.push(
            `${i === 0 ? "M" : "L"}${(ux + r * Math.cos(t)).toFixed(1)},${(uy + r * Math.sin(t)).toFixed(1)}`,
          );
        }
        return parts.join(" ");
      }
    }
    const closed = kind !== "line" && kind !== "arc" && kind !== "polyline";
    const segs = nodes.map(
      (n, idx) =>
        `${idx === 0 ? "M" : "L"}${(n[0] * surfaceW).toFixed(1)},${(n[1] * surfaceH).toFixed(1)}`,
    );
    return closed ? `${segs.join(" ")} Z` : segs.join(" ");
  }

  /** Ensures the SVG guide layer, rotation handle, move handle, and `count` vertex handles exist. */
  function ensureDomControls(count: number): void {
    if (handles.length === count && rotateHandle && moveHandle && guideSvg) {
      return;
    }
    handles = [];
    layer.replaceChildren();

    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "pointer-events-none absolute inset-0 h-full w-full overflow-visible");
    const outline = document.createElementNS("http://www.w3.org/2000/svg", "path");
    outline.setAttribute("fill", "none");
    outline.setAttribute("stroke", "var(--ui-accent)");
    outline.setAttribute("stroke-opacity", "0.75");
    const stem = document.createElementNS("http://www.w3.org/2000/svg", "line");
    stem.setAttribute("stroke", "var(--ui-accent)");
    stem.setAttribute("stroke-opacity", "0.85");
    svg.append(outline, stem);
    guideSvg = svg;
    guideOutline = outline;
    guideStem = stem;
    layer.append(svg);

    for (let index = 0; index < count; index += 1) {
      const handle = document.createElement("button");
      handle.type = "button";
      handle.className = QUICK_SHAPE_HANDLE_HIT_CLASS;
      handle.dataset.qsRole = "vertex";
      handle.setAttribute("aria-label", `调整点 ${index + 1}`);
      const dot = document.createElement("span");
      dot.className = QUICK_SHAPE_VERTEX_DOT_CLASS;
      handle.append(dot);
      handle.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        event.stopPropagation();
        const curNodes = (snapshot?.nodes ?? []).map((n): [number, number] => [n[0], n[1]]);
        drag = {
          mode: "node",
          index,
          baseKind: snapshot?.kind ?? "",
          baseNodes: curNodes,
        };
        handle.setPointerCapture(event.pointerId);
      });
      handles.push(handle);
      layer.append(handle);
    }

    const mvBtn = document.createElement("button");
    mvBtn.type = "button";
    mvBtn.className = QUICK_SHAPE_HANDLE_HIT_CLASS;
    mvBtn.dataset.qsRole = "move";
    mvBtn.title = "拖动平移图形";
    mvBtn.setAttribute("aria-label", "拖动平移图形");
    const mvBadge = document.createElement("span");
    mvBadge.className = QUICK_SHAPE_MOVE_BADGE_CLASS;
    mvBadge.innerHTML = MOVE_ICON_SVG;
    mvBtn.append(mvBadge);
    mvBtn.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const pt = surfacePoint(event);
      const curNodes = (snapshot?.nodes ?? []).map((n): [number, number] => [n[0], n[1]]);
      drag = {
        mode: "translate",
        baseKind: snapshot?.kind ?? "",
        baseNodes: curNodes,
        startX: pt.x,
        startY: pt.y,
      };
      mvBtn.setPointerCapture(event.pointerId);
    });
    moveHandle = mvBtn;
    layer.append(mvBtn);

    const rotBtn = document.createElement("button");
    rotBtn.type = "button";
    rotBtn.className = QUICK_SHAPE_HANDLE_HIT_CLASS;
    rotBtn.dataset.qsRole = "rotate";
    rotBtn.title = "拖动旋转图形";
    rotBtn.setAttribute("aria-label", "拖动旋转图形");
    const rotBadge = document.createElement("span");
    rotBadge.className = QUICK_SHAPE_ROTATE_BADGE_CLASS;
    rotBadge.innerHTML = ROTATE_ICON_SVG;
    rotBtn.append(rotBadge);
    rotBtn.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const baseKind = snapshot?.kind ?? "";
      const curNodes = (snapshot?.nodes ?? []).map((n): [number, number] => [n[0], n[1]]);
      const center = computeCenter(baseKind, curNodes);
      const { w, h } = docPixelDims();
      const cxPx = center.x * w;
      const cyPx = center.y * h;
      const pt = surfacePoint(event);
      const startAngle = Math.atan2(pt.y * h - cyPx, pt.x * w - cxPx);
      drag = {
        mode: "rotate",
        baseKind,
        baseNodes: curNodes,
        cxPx,
        cyPx,
        startAngle,
      };
      rotBtn.setPointerCapture(event.pointerId);
    });
    rotateHandle = rotBtn;
    layer.append(rotBtn);
  }

  /** Updates handle positions & guide lines in place (rebuilding DOM only when node count changes). */
  function renderNodes(nodesOverride?: Array<[number, number]>, kindOverride?: string): void {
    const activeNodes = nodesOverride ?? snapshot?.nodes;
    const activeKind = kindOverride ?? snapshot?.kind ?? "";
    if (!editing || !activeNodes || activeNodes.length === 0) {
      activeDisplayNodes = null;
      layer.hidden = true;
      if (handles.length > 0 || rotateHandle || moveHandle || guideSvg) {
        handles = [];
        rotateHandle = null;
        moveHandle = null;
        guideSvg = null;
        guideOutline = null;
        guideStem = null;
        layer.replaceChildren();
      }
      return;
    }
    activeDisplayNodes = activeNodes;
    layer.hidden = false;
    syncInverseScale();
    ensureDomControls(activeNodes.length);

    for (let i = 0; i < activeNodes.length; i += 1) {
      const node = activeNodes[i]!;
      const handle = handles[i]!;
      handle.style.left = `${node[0] * 100}%`;
      handle.style.top = `${node[1] * 100}%`;
    }

    const surfaceW = Math.max(1, surface.offsetWidth || surface.clientWidth || 1);
    const surfaceH = Math.max(1, surface.offsetHeight || surface.clientHeight || 1);
    const center = computeCenter(activeKind, activeNodes);
    if (moveHandle) {
      // Hide center move handle on a 3-point arc if its middle bend handle sits right on top of center.
      const overlapsArcBend =
        activeKind === "arc" &&
        activeNodes.length >= 3 &&
        Math.hypot(
          (activeNodes[1]![0] - center.x) * surfaceW,
          (activeNodes[1]![1] - center.y) * surfaceH,
        ) <
          22 * lastInvScale;
      moveHandle.hidden = overlapsArcBend;
      moveHandle.style.left = `${center.x * 100}%`;
      moveHandle.style.top = `${center.y * 100}%`;
    }

    const rot = computeRotationPlacement(activeKind, activeNodes, surfaceW, surfaceH);
    if (rotateHandle) {
      rotateHandle.style.left = `${(rot.knobX / surfaceW) * 100}%`;
      rotateHandle.style.top = `${(rot.knobY / surfaceH) * 100}%`;
    }

    if (guideSvg && guideOutline && guideStem) {
      guideSvg.setAttribute("viewBox", `0 0 ${surfaceW} ${surfaceH}`);
      const strokeW = (1.5 * lastInvScale).toFixed(3);
      const dash = `${(5 * lastInvScale).toFixed(2)} ${(4 * lastInvScale).toFixed(2)}`;
      guideOutline.setAttribute("d", buildGuidePath(activeKind, activeNodes, surfaceW, surfaceH));
      guideOutline.setAttribute("stroke-width", strokeW);
      guideOutline.setAttribute("stroke-dasharray", dash);
      guideStem.setAttribute("x1", rot.stemX.toFixed(1));
      guideStem.setAttribute("y1", rot.stemY.toFixed(1));
      guideStem.setAttribute("x2", rot.knobX.toFixed(1));
      guideStem.setAttribute("y2", rot.knobY.toFixed(1));
      guideStem.setAttribute("stroke-width", strokeW);
    }
  }

  /** Converts a client point into normalized document/surface coordinates (rotation-aware). */
  function surfacePoint(event: PointerEvent): { x: number; y: number } {
    if (screenToCanvas) {
      return screenToCanvas(event.clientX, event.clientY);
    }
    const rect = surface.getBoundingClientRect();
    return {
      x: rect.width > 0 ? (event.clientX - rect.left) / rect.width : 0,
      y: rect.height > 0 ? (event.clientY - rect.top) / rect.height : 0,
    };
  }

  /** Rotates `baseNodes` around `(cxPx, cyPx)` in true document-pixel space by `delta` radians. */
  function predictRotateNodes(
    baseNodes: Array<[number, number]>,
    cxPx: number,
    cyPx: number,
    delta: number,
  ): Array<[number, number]> {
    const { w, h } = docPixelDims();
    const cos = Math.cos(delta);
    const sin = Math.sin(delta);
    return baseNodes.map((n): [number, number] => {
      const dx = n[0] * w - cxPx;
      const dy = n[1] * h - cyPx;
      return [(cxPx + dx * cos - dy * sin) / w, (cyPx + dx * sin + dy * cos) / h];
    });
  }

  /** Computes optimistic handle positions during a vertex drag so handles follow the finger at 120Hz. */
  function predictNodeDrag(
    kind: string,
    baseNodes: Array<[number, number]>,
    index: number,
    point: { x: number; y: number },
  ): Array<[number, number]> {
    const next = baseNodes.map((n): [number, number] => [n[0], n[1]]);
    if (index < 0 || index >= next.length) return next;
    const { w: wPx, h: hPx } = docPixelDims();

    if ((kind === "rect" || kind === "square") && baseNodes.length === 4) {
      const oppIdx = (index + 2) % 4;
      const adjAIdx = (index + 1) % 4;
      const adjBIdx = (index + 3) % 4;
      const opp = baseNodes[oppIdx]!;
      const adjA = baseNodes[adjAIdx]!;
      const adjB = baseNodes[adjBIdx]!;
      const ox = opp[0] * wPx;
      const oy = opp[1] * hPx;
      const ax = adjA[0] * wPx - ox;
      const ay = adjA[1] * hPx - oy;
      const bx = adjB[0] * wPx - ox;
      const by = adjB[1] * hPx - oy;
      const lenA = Math.hypot(ax, ay);
      const lenB = Math.hypot(bx, by);
      if (lenA > 1e-3 && lenB > 1e-3) {
        const ux = ax / lenA;
        const uy = ay / lenA;
        const vx = bx / lenB;
        const vy = by / lenB;
        const dx = point.x * wPx - ox;
        const dy = point.y * hPx - oy;
        const projA = dx * ux + dy * uy;
        const projB = dx * vx + dy * vy;
        next[index] = [point.x, point.y];
        next[adjAIdx] = [(ox + ux * projA) / wPx, (oy + uy * projA) / hPx];
        next[adjBIdx] = [(ox + vx * projB) / wPx, (oy + vy * projB) / hPx];
        return next;
      }
    }

    if ((kind === "ellipse" || kind === "circle") && baseNodes.length === 4) {
      const cx = ((baseNodes[0]![0] + baseNodes[2]![0]) * 0.5) * wPx;
      const cy = ((baseNodes[0]![1] + baseNodes[2]![1]) * 0.5) * hPx;
      const oppIdx = (index + 2) % 4;
      const ax = baseNodes[index]![0] * wPx - cx;
      const ay = baseNodes[index]![1] * hPx - cy;
      const alen = Math.hypot(ax, ay);
      const r = Math.max(1, Math.hypot(point.x * wPx - cx, point.y * hPx - cy));
      if (alen > 1e-3) {
        const ux = ax / alen;
        const uy = ay / alen;
        next[index] = [(cx + ux * r) / wPx, (cy + uy * r) / hPx];
        next[oppIdx] = [(cx - ux * r) / wPx, (cy - uy * r) / hPx];
        return next;
      }
    }

    next[index] = [point.x, point.y];
    return next;
  }

  /** Moves the grabbed node, rotates, translates, or scales the shape. */
  function onLayerMove(event: PointerEvent): void {
    const current = drag;
    if (!current || !editing) return;
    const point = surfacePoint(event);
    if (current.mode === "node") {
      const predicted = predictNodeDrag(current.baseKind, current.baseNodes, current.index, point);
      renderNodes(predicted, current.baseKind);
      if (current.baseKind === "rect" || current.baseKind === "square") {
        // Send explicit corner quad so Rust order_corners() cannot swap handle indices mid-drag.
        queueApply(JSON.stringify({ kind: "rect", nodes: predicted }));
      } else {
        queueApply(JSON.stringify({ op: "node", index: current.index, x: point.x, y: point.y }));
      }
      return;
    }
    if (current.mode === "rotate") {
      const { w, h } = docPixelDims();
      const angle = Math.atan2(point.y * h - current.cyPx, point.x * w - current.cxPx);
      let delta = angle - current.startAngle;
      if (event.shiftKey) {
        const step = Math.PI / 12; // 15° snap with Shift
        delta = Math.round(delta / step) * step;
      }
      const predicted = predictRotateNodes(current.baseNodes, current.cxPx, current.cyPx, delta);
      renderNodes(predicted, current.baseKind);
      queueApply(
        JSON.stringify({
          op: "rotate",
          delta,
          base: { kind: current.baseKind, nodes: current.baseNodes },
        }),
      );
      return;
    }
    if (current.mode === "translate") {
      const dx = point.x - current.startX;
      const dy = point.y - current.startY;
      const predicted: Array<[number, number]> = current.baseNodes.map((n) => [
        n[0] + dx,
        n[1] + dy,
      ]);
      renderNodes(predicted, current.baseKind);
      queueApply(
        JSON.stringify({
          op: "translate",
          dx,
          dy,
          base: { kind: current.baseKind, nodes: current.baseNodes },
        }),
      );
      return;
    }
    const dist = Math.hypot(point.x - current.cx, point.y - current.cy) || current.startDist;
    const factor = dist / current.startDist;
    const nodes: Array<[number, number]> = current.nodes.map((node) => [
      current.cx + (node[0] - current.cx) * factor,
      current.cy + (node[1] - current.cy) * factor,
    ]);
    renderNodes(nodes, current.kind);
    queueApply(JSON.stringify({ kind: current.kind, nodes }));
  }

  /** Ends the current handle drag and syncs hit-test rects once. */
  function onLayerUp(): void {
    if (!drag) return;
    drag = null;
    if (open && snapshot && !applyInFlight && !pendingCommand) {
      applySnapshotToDom(snapshot, true);
    } else if (open) {
      platformHost.scheduleUiOverlayRefresh();
    }
  }

  /** Distance from a normalized point to the current node outline, in normalized units. */
  function outlineDistance(point: { x: number; y: number }): number {
    const nodes = snapshot?.nodes ?? [];
    if (nodes.length < 2) return 1;
    let best = 1;
    const closed =
      snapshot?.kind !== "line" && snapshot?.kind !== "arc" && snapshot?.kind !== "polyline";
    const last = closed ? nodes.length : nodes.length - 1;
    for (let i = 0; i < last; i += 1) {
      const a = nodes[i]!;
      const b = nodes[(i + 1) % nodes.length]!;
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
    if (target?.closest("#quickShapeBar") || target?.closest(".quick-shape-node")) return;
    if (editing && snapshot) {
      const point = surfacePoint(event);
      if (outlineDistance(point) < 0.03) {
        event.preventDefault();
        event.stopPropagation();
        const center = computeCenter(snapshot.kind, snapshot.nodes);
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
    activeDisplayNodes = null;
    drag = null;
    pendingCommand = "";
    renderedBarKey = "";
    handles = [];
    rotateHandle = null;
    moveHandle = null;
    guideSvg = null;
    guideOutline = null;
    guideStem = null;
    bar.hidden = true;
    layer.hidden = true;
    bar.replaceChildren();
    layer.replaceChildren();
    platformHost.scheduleUiOverlayRefresh();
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
      syncInverseScale();
      void refresh();
    },
    isEditing(): boolean {
      return editing;
    },
    isOpen(): boolean {
      return open;
    },
    followView(): void {
      if (!open || !editing) return;
      const scaleChanged = syncInverseScale();
      if (scaleChanged && activeDisplayNodes) {
        renderNodes(activeDisplayNodes);
      }
      platformHost.scheduleUiOverlayRefresh();
    },
    commit,
    dismiss(): void {
      if (open) hide();
    },
    destroy(): void {
      hide();
      stage.removeEventListener("pointerdown", onStageDown, true);
      stage.removeEventListener("pointermove", onLayerMove);
      stage.removeEventListener("pointerup", onLayerUp);
      stage.removeEventListener("pointercancel", onLayerUp);
    },
  };
}
