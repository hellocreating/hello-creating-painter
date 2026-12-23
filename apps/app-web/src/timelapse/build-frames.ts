// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Replays `.hcpcan` stroke lines onto an offscreen core engine and captures frames.
 */

import type { BrushTool, PointerSample } from "@hcp/brush-api";
import type { HcpcanHistoryLine } from "@hcp/gallery";
import { createCoreBrushEngine } from "../engine/core-engine";
import { sampleFrameIndexes } from "./timing";

export type TimelapseFrameBuildOptions = {
  width: number;
  height: number;
  background: string;
  /** Replay a painting created with a transparent substrate and a white fill layer. */
  paintingStack?: boolean;
  lines: HcpcanHistoryLine[];
  /** How many timelapse frames to keep. Omitted means keep every timelapse step. */
  frameCount?: number;
  onProgress?: (done: number, total: number) => void;
};

export type TimelapseFrameBuildResult = {
  /** One ImageBitmap (or canvas) per successfully replayed stroke/layer step. */
  frames: HTMLCanvasElement[];
  /** History lines that could not be replayed. */
  skipped: number;
};

type StrokePayload = {
  tool?: string;
  color?: string;
  size?: number;
  layerId?: string;
  samples?: { x: number; y: number; pressure?: number }[];
  /** Engine preset key used by the stroke; older logs only carry `dynamics`. */
  presetId?: string;
  /** Symmetry recorded with the stroke. Older logs omit it and replay without copies. */
  symmetry?: {
    enabled: boolean;
    mode: "axis" | "radial";
    cx: number;
    cy: number;
    angle: number;
    count: number;
  };
};

type LayerPayload = {
  action?: string;
  id?: string;
  name?: string;
  value?: unknown;
  parentId?: string;
  index?: number;
  blend?: string;
  delta?: number;
  ids?: unknown;
};

const PAINT_TOOLS = new Set<string>([
  "brush",
  "eraser",
  "fill",
  "line",
  "rect",
  "ellipse",
  "eyedropper",
  "gradient",
  "selectRect",
  "selectLasso",
  "selectWand",
]);

/**
 * Builds one frame canvas per replayable timelapse stroke (and some layer ops).
 * Caller owns destroying the returned canvases after encode.
 */
export async function buildTimelapseFrames(
  options: TimelapseFrameBuildOptions,
): Promise<TimelapseFrameBuildResult> {
  const { width, height, background, lines, onProgress } = options;
  const work = document.createElement("canvas");
  work.width = width;
  work.height = height;
  const engine = (await createCoreBrushEngine({
    canvas: work,
    width,
    height,
    background,
    paintingStack: Boolean(options.paintingStack),
  })) as Awaited<
    ReturnType<typeof createCoreBrushEngine>
  > & {
    whenIdle(): Promise<void>;
    syncFullCanvas(): Promise<void>;
    selectLayerAlpha?(id: string): Promise<boolean>;
  };
  const frames: HTMLCanvasElement[] = [];
  let skipped = 0;
  const replayable = lines.filter((line) => line.kind !== "checkpoint");
  const timelapseTotal = replayable.filter((line) => line.timelapse).length;
  const keepCount = Math.min(
    Math.max(1, Math.floor(options.frameCount ?? timelapseTotal)),
    Math.max(1, timelapseTotal),
  );
  const keep = new Set(timelapseTotal > 0 ? sampleFrameIndexes(timelapseTotal, keepCount) : []);
  let done = 0;
  let timelapseIndex = 0;

  for (const line of replayable) {
    let captured = false;
    try {
      if (line.kind === "stroke") {
        captured = replayStroke(engine, line.payload as StrokePayload, width, height);
      } else if (line.kind === "layer") {
        captured = replayLayer(engine, line.payload as LayerPayload);
      }
    } catch {
      captured = false;
    }
    if (captured) {
      await engine.whenIdle();
      await engine.syncFullCanvas();
    }
    if (captured && line.timelapse) {
      if (keep.has(timelapseIndex)) {
        const frame = document.createElement("canvas");
        frame.width = width;
        frame.height = height;
        const ctx = frame.getContext("2d");
        if (ctx) {
          ctx.drawImage(work, 0, 0);
          frames.push(frame);
        } else {
          skipped += 1;
        }
      }
      timelapseIndex += 1;
    } else if (!captured) {
      skipped += 1;
    }
    done += 1;
    onProgress?.(done, replayable.length);
    if (done % 8 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
  }

  engine.destroy();
  return { frames, skipped };
}

/** Replays one recorded stroke payload. Returns false when samples are missing. */
function replayStroke(
  engine: Awaited<ReturnType<typeof createCoreBrushEngine>>,
  payload: StrokePayload,
  width: number,
  height: number,
): boolean {
  const samples = payload.samples;
  if (!samples?.length) return false;
  const tool = (PAINT_TOOLS.has(payload.tool ?? "") ? payload.tool : "brush") as BrushTool;
  engine.setParams({
    tool,
    color: typeof payload.color === "string" ? payload.color : "#111827",
    size: typeof payload.size === "number" && payload.size > 0 ? payload.size : 8,
    presetId: typeof payload.presetId === "string" ? payload.presetId : undefined,
  });
  const symmetry = payload.symmetry;
  engine.setSymmetry?.(
    symmetry && symmetry.enabled
      ? {
          enabled: true,
          mode: symmetry.mode === "radial" ? "radial" : "axis",
          cx: symmetry.cx,
          cy: symmetry.cy,
          angle: symmetry.angle,
          count: symmetry.count,
        }
      : { enabled: false, mode: "axis", cx: 0.5, cy: 0.5, angle: 0, count: 6 },
  );
  if (payload.layerId) {
    try {
      engine.setActiveLayer(payload.layerId);
    } catch {
      // Layer may not exist yet; paint on current active.
    }
  }
  // History stores document pixels; PointerSample expects 0..1.
  const toSample = (point: { x: number; y: number; pressure?: number }, index: number): PointerSample => ({
    x: clamp01(point.x / width),
    y: clamp01(point.y / height),
    pressure: point.pressure,
    time: index * 16,
  });
  engine.beginStroke(toSample(samples[0]!, 0));
  for (let i = 1; i < samples.length; i++) {
    engine.addSample(toSample(samples[i]!, i));
  }
  engine.endStroke(toSample(samples[samples.length - 1]!, samples.length));
  return true;
}

/** Applies a subset of layer records that the core engine exposes. */
function replayLayer(
  engine: Awaited<ReturnType<typeof createCoreBrushEngine>>,
  payload: LayerPayload,
): boolean {
  const action = payload.action;
  if (!action) return false;
  switch (action) {
    case "add":
      engine.addLayer(typeof payload.name === "string" ? payload.name : undefined);
      return true;
    case "delete":
      if (typeof payload.id !== "string") return false;
      return engine.deleteLayer(payload.id);
    case "visible":
      if (typeof payload.id !== "string") return false;
      engine.setLayerVisible(payload.id, Boolean(payload.value));
      return true;
    case "lock":
      if (typeof payload.id !== "string") return false;
      engine.setLayerLocked(payload.id, Boolean(payload.value));
      return true;
    case "opacity":
      if (typeof payload.id !== "string" || typeof payload.value !== "number") return false;
      engine.setLayerOpacity(payload.id, payload.value);
      return true;
    case "rename":
      if (typeof payload.id !== "string" || typeof payload.name !== "string") return false;
      engine.renameLayer(payload.id, payload.name);
      return true;
    case "move":
      if (typeof payload.id !== "string") return false;
      return engine.moveLayer(payload.id, payload.delta === -1 ? -1 : 1);
    case "active":
      if (typeof payload.id !== "string") return false;
      engine.setActiveLayer(payload.id);
      return true;
    case "clear":
      if (typeof payload.id !== "string") return false;
      return engine.clearLayer(payload.id);
    case "mergeDown":
      if (typeof payload.id !== "string") return false;
      return engine.mergeLayerDown(payload.id);
    case "mergeSelected":
      if (!Array.isArray(payload.ids) || !engine.mergeSelectedLayers) return false;
      return engine.mergeSelectedLayers(payload.ids.filter((id): id is string => typeof id === "string"));
    case "blend":
      if (typeof payload.id !== "string" || typeof payload.blend !== "string") return false;
      engine.setLayerBlend?.(payload.id, payload.blend as never);
      return true;
    case "mask":
      if (typeof payload.id !== "string") return false;
      engine.setLayerMaskEnabled?.(payload.id, Boolean(payload.value));
      return true;
    case "group":
      engine.createGroup?.(typeof payload.name === "string" ? payload.name : undefined);
      return true;
    case "parent":
      if (typeof payload.id !== "string") return false;
      return engine.setLayerParent?.(payload.id, typeof payload.parentId === "string" ? payload.parentId : "") ?? false;
    case "selectRect":
    case "selectLasso":
    case "selectWand":
    case "selectionPolygon":
      // Pixel frames do not change when a selection is drawn; later clipped strokes
      // still replay from their recorded samples.
      return true;
    case "selectionAll":
      return engine.selectAll?.() ?? false;
    case "selectionInvert":
      return engine.invertSelection?.() ?? false;
    case "selectionClear":
      return engine.clearSelection?.() ?? false;
    case "selectionAlpha": {
      const alpha = engine as typeof engine & { selectLayerAlpha?(id: string): Promise<boolean> };
      if (typeof payload.id !== "string" || !alpha.selectLayerAlpha) return false;
      void alpha.selectLayerAlpha(payload.id);
      return true;
    }
    default:
      return false;
  }
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}
