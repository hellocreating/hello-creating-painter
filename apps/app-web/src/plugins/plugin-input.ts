// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Canvas samples for plugin tools and the stroke-sample stream.
 * Tool pointers stay ordered. Sample batches do not block the current stroke.
 */

import type { PointerSample } from "@hcp/brush-api";
import { platformHost } from "../platform-host";
import { pluginCall } from "./plugin-bridge";
import { activePluginTool, pluginTools } from "./plugin-state";

export type PluginPointerPhase = "down" | "move" | "up" | "cancel";

type SampleSink = {
  width: number;
  height: number;
  pressure: (sample: PointerSample) => number;
  isEraser?: () => boolean;
  brushInfo?: () => { id: string; size: number };
};

type QueuedPointer = {
  pluginId: string;
  toolId: string;
  phase: PluginPointerPhase;
  payload: string;
};

let sink: SampleSink | null = null;
let pointerBusy = 0;
let pointerLoopRunning = false;
let pointerQueue: QueuedPointer[] = [];
let sampleInflight = 0;
let pendingMove: string | null = null;
let pendingEnds: string[] = [];
let lastPoint: { x: number; y: number; time: number } | null = null;
let subscribed: string[] = [];

/** Binds document size and pressure so plugin samples match the brush engine. */
export function bindPluginInput(next: SampleSink | null): void {
  sink = next;
  if (!next) {
    subscribed = [];
    pointerQueue = [];
    pendingMove = null;
    pendingEnds = [];
    lastPoint = null;
  }
}

/** Remembers plugins that may receive stroke samples. The host still checks `input.stroke`. */
export function setSamplePlugins(pluginIds: string[]): void {
  subscribed = pluginIds;
}

/** True when a plugin tool owns the canvas pointer. */
export function pluginToolActive(): boolean {
  return activePluginTool.value != null;
}

/**
 * Sends one pointer phase to the active plugin tool in single-flight order.
 * Coalesces superseded `move` samples while Lua is still processing the previous move
 * so 120Hz/240Hz touch or stylus bursts never build an unbounded lag backlog.
 */
export function sendPluginPointer(phase: PluginPointerPhase, sample: PointerSample): void {
  const tool = activePluginTool.value;
  if (!tool || !sink) return;
  const payload = JSON.stringify(toPluginSample(phase, sample));
  const last = pointerQueue[pointerQueue.length - 1];
  if (
    phase === "move" &&
    last &&
    last.phase === "move" &&
    last.pluginId === tool.pluginId &&
    last.toolId === tool.toolId
  ) {
    last.payload = payload;
  } else {
    pointerQueue.push({
      pluginId: tool.pluginId,
      toolId: tool.toolId,
      phase,
      payload,
    });
  }
  void pumpPointerQueue();
}

async function pumpPointerQueue(): Promise<void> {
  if (pointerLoopRunning) return;
  pointerLoopRunning = true;
  pointerBusy += 1;
  try {
    while (pointerQueue.length > 0) {
      const item = pointerQueue.shift()!;
      await pluginCall({
        op: "pointer",
        pluginId: item.pluginId,
        toolId: item.toolId,
        sample: item.payload,
      }).catch(() => undefined);
      if (item.phase === "up" || item.phase === "cancel") {
        window.dispatchEvent(new Event("hcp-plugin-document"));
      } else if (!platformHost.hasNativeCanvas()) {
        // On Web Canvas 2D/WebGL, flush dirty pixels without regenerating layer thumbnails mid-stroke.
        window.dispatchEvent(new CustomEvent("hcp-plugin-document", { detail: { live: true } }));
      }
    }
  } finally {
    pointerLoopRunning = false;
    pointerBusy = Math.max(0, pointerBusy - 1);
    if (pointerQueue.length > 0) {
      void pumpPointerQueue();
    } else if (pointerBusy === 0) {
      flushDeferredSamples();
    }
  }
}

/**
 * Offers one sample batch to subscribed plugins.
 * A move batch replaces an older unsent move batch. Down and up are kept.
 */
export function offerStrokeSamples(phase: PluginPointerPhase, samples: PointerSample[]): void {
  if (!sink || subscribed.length === 0 || samples.length === 0) return;
  const batch = JSON.stringify({
    samples: samples.map((sample) => toPluginSample(phase, sample)),
  });
  if (pointerBusy > 0 || sampleInflight > 0) {
    if (phase === "move") pendingMove = batch;
    else pendingEnds.push(batch);
    return;
  }
  flushSamples(batch);
}

/** Cancels the plugin tool stroke when the host switches tools or closes the document. */
export function cancelPluginPointer(sample?: PointerSample): void {
  if (!pluginToolActive()) return;
  sendPluginPointer("cancel", sample ?? { x: 0, y: 0 });
}

/** Enabled plugin ids that registered a tool or may subscribe to samples. */
export function enabledPluginIds(): string[] {
  return [...new Set(pluginTools.value.map((tool) => tool.pluginId))];
}

/** Sends sample batches that waited until the plugin tool finished its pointer. */
function flushDeferredSamples(): void {
  if (pointerBusy > 0 || sampleInflight > 0) return;
  const ended = pendingEnds.shift();
  if (ended) {
    flushSamples(ended);
    return;
  }
  const move = pendingMove;
  pendingMove = null;
  if (move) flushSamples(move);
}

/** Delivers one batch. The painting thread does not wait for these calls. */
function flushSamples(batch: string): void {
  sampleInflight += 1;
  const jobs = subscribed.map((pluginId) =>
    pluginCall({
      op: "samples",
      pluginId,
      batch,
    }).catch(() => undefined),
  );
  void Promise.all(jobs).finally(() => {
    sampleInflight = Math.max(0, sampleInflight - 1);
    if (sampleInflight === 0) flushDeferredSamples();
  });
}

function toPluginSample(phase: PluginPointerPhase, sample: PointerSample): Record<string, unknown> {
  const width = sink?.width ?? 1;
  const height = sink?.height ?? 1;
  const x = sample.x * width;
  const y = sample.y * height;
  const time = sample.time ?? performance.now();
  let speed = 0;
  if (lastPoint && phase !== "down") {
    const dt = Math.max(0.001, (time - lastPoint.time) / 1000);
    speed = Math.hypot(x - lastPoint.x, y - lastPoint.y) / dt;
  }
  if (phase === "down") lastPoint = { x, y, time };
  else lastPoint = { x, y, time };
  if (phase === "up" || phase === "cancel") lastPoint = null;
  const brush = sink?.brushInfo?.();
  return {
    phase,
    x,
    y,
    pressure: sink?.pressure(sample) ?? sample.pressure ?? 0.5,
    speed,
    tilt_x: sample.tiltX ? sample.tiltX / 90 : 0,
    tilt_y: sample.tiltY ? sample.tiltY / 90 : 0,
    time,
    pointer_type: sample.pointerType === "pen" || sample.pointerType === "touch" ? sample.pointerType : "mouse",
    eraser: sink?.isEraser?.() ?? false,
    ...(brush ? { brush_id: brush.id, brush_size: brush.size } : {}),
  };
}
