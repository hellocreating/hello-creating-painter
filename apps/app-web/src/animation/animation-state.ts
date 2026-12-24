// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Shared animation view state for the desktop timeline and the mobile bar.
 * Frame pixels stay in the Rust document. Playback and the onion toggle live here.
 */

export type AnimationLayerRow = {
  id: string;
  name: string;
  animated: boolean;
  cels: number[];
  painted: boolean[];
  holds: number[];
};

export type AnimationSnapshot = {
  ok: boolean;
  animation: boolean;
  frameCount: number;
  current: number;
  fps: number;
  looping: boolean;
  playMode: number;
  onionOpacity: number;
  onionBlend: boolean;
  onionBefore: number;
  onionAfter: number;
  onionPrev: number[];
  onionNext: number[];
  onionOn: boolean;
  active: string;
  layers: AnimationLayerRow[];
};

export type AnimationEngine = {
  animationCommand(body: object): Promise<string>;
  frameThumbAt(frame: number, maxSize: number): Promise<Uint8Array>;
  /** One layer on one frame. Missing on engines that only composite the whole frame. */
  celThumbAt?(id: string, frame: number, maxSize: number): Promise<Uint8Array>;
  setActiveLayer(id: string): void;
  /** Waits until the worker has applied the layer command. Missing on engines that select synchronously. */
  applyLayer?(body: { op: string; id: string }): Promise<unknown>;
};

type Listener = () => void;

const listeners = new Set<Listener>();
let editListener: Listener | null = null;
let engine: AnimationEngine | null = null;
let snapshot: AnimationSnapshot | null = null;
let playing = false;
/** True after a canvas press stopped playback, so that same press must not paint. */
let suppressPaintAfterPlaybackStop = false;
let playRaf = 0;
let lastTick = 0;
/** Ping-pong direction. True while the playhead moves toward the last frame. */
let playForward = true;
/** Frame sequence visibility on mobile and desktop. View state, not saved with the document. */
let frameStripVisible = true;

/** True while playback should ignore brush strokes. */
export function animationPlaybackBlocksPaint(): boolean {
  return playing;
}

/** Current timeline snapshot, or null before the board binds an engine. */
export function animationSnapshot(): AnimationSnapshot | null {
  return snapshot;
}

/** Subscribes a view to snapshot and playback changes. */
export function onAnimationChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Board host uses this to autosave timeline edits. Playback frame changes do not call it. */
export function onAnimationEdit(listener: Listener | null): void {
  editListener = listener;
}

/** Binds the board engine and loads the timeline after a document opens. */
export async function bindAnimationEngine(next: AnimationEngine | null): Promise<void> {
  stopAnimationPlayback();
  engine = next;
  snapshot = null;
  if (engine) await refreshAnimation();
  else emit();
}

/** Reloads the timeline from the document. */
export async function refreshAnimation(): Promise<AnimationSnapshot | null> {
  if (!engine) return null;
  snapshot = parseSnapshot(await engine.animationCommand({ op: "query" }));
  emit();
  return snapshot;
}

/** Sends one edit, then refreshes the canvas-facing snapshot. */
export async function runAnimation(body: object): Promise<void> {
  if (!engine) return;
  snapshot = parseSnapshot(await engine.animationCommand(body));
  emit();
  const op = "op" in body ? String((body as { op?: string }).op ?? "") : "";
  if (op && op !== "query" && op !== "frame" && op !== "onionPreview") editListener?.();
  if (op === "enable") frameStripVisible = true;
}

/** Selects a frame and, when given, the layer under the clicked cell. */
export async function selectAnimationCell(frame: number, layerId?: string): Promise<void> {
  stopAnimationPlayback();
  if (layerId && engine) {
    // The worker applies layer commands after this call returns. Wait, or the frame query still reports the previous layer.
    if (engine.applyLayer) await engine.applyLayer({ op: "active", id: layerId });
    else engine.setActiveLayer(layerId);
  }
  await runAnimation({ op: "frame", frame });
}

/** Starts or stops playback. Stopping leaves the current frame on screen. */
export function toggleAnimationPlayback(): void {
  if (playing) {
    stopAnimationPlayback();
    return;
  }
  if (!snapshot?.animation) return;
  playing = true;
  playForward = true;
  lastTick = performance.now();
  emit();
  playRaf = requestAnimationFrame(tickPlayback);
}

/** Turns the open still painting into a one-frame animation. */
export async function enableAnimation(): Promise<boolean> {
  if (!engine || snapshot?.animation) return false;
  await runAnimation({ op: "enable" });
  return Boolean(snapshot?.animation);
}

/** Whether the frame sequence is shown. */
export function animationFrameStripVisible(): boolean {
  return frameStripVisible;
}

/** Shows or hides the frame sequence without changing the document. */
export function setAnimationFrameStripVisible(visible: boolean): void {
  frameStripVisible = visible;
  emit();
}

/** Stops playback without changing the frame. */
export function stopAnimationPlayback(): void {
  if (!playing && playRaf === 0) return;
  playing = false;
  if (playRaf) cancelAnimationFrame(playRaf);
  playRaf = 0;
  emit();
}

/** Stops playback from a canvas press and marks that press so it does not paint. */
export function stopAnimationPlaybackFromPointer(): void {
  if (playing) suppressPaintAfterPlaybackStop = true;
  stopAnimationPlayback();
}

/** True once for the press that stopped playback. Later presses paint normally. */
export function consumePlaybackPaintSuppress(): boolean {
  if (!suppressPaintAfterPlaybackStop) return false;
  suppressPaintAfterPlaybackStop = false;
  return true;
}

/** Drops a leftover stop-press mark after that pointer is released. */
export function clearPlaybackPaintSuppress(): void {
  suppressPaintAfterPlaybackStop = false;
}

/** Whether playback is running. */
export function animationPlaying(): boolean {
  return playing;
}

/** Loads one composited thumbnail as a data URL. */
export async function animationThumbUrl(frame: number): Promise<string> {
  if (!engine) return "";
  return packedThumbUrl(await engine.frameThumbAt(frame, 72));
}

/** Loads one layer's drawing on one frame. Other layers are not included. */
export async function animationCelThumbUrl(id: string, frame: number): Promise<string> {
  if (!engine?.celThumbAt) return "";
  return packedThumbUrl(await engine.celThumbAt(id, frame, 72));
}

/** Turns packed thumbnail bytes into a PNG data URL. Empty when the buffer is short. */
function packedThumbUrl(packed: Uint8Array): string {
  if (packed.length < 8) return "";
  const view = new DataView(packed.buffer, packed.byteOffset, packed.byteLength);
  const width = view.getUint32(0, true);
  const height = view.getUint32(4, true);
  const rgba = packed.subarray(8);
  if (!width || !height || rgba.length < width * height * 4) return "";
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";
  const image = new ImageData(width, height);
  image.data.set(rgba.subarray(0, width * height * 4));
  ctx.putImageData(image, 0, 0);
  return canvas.toDataURL("image/png");
}

/** Advances the playhead from the document frame rate. */
function tickPlayback(now: number): void {
  if (!playing || !snapshot?.animation) return;
  const step = 1000 / Math.max(1, snapshot.fps);
  if (now - lastTick >= step) {
    lastTick = now;
    const end = snapshot.frameCount - 1;
    const mode = snapshot.playMode ?? (snapshot.looping ? 1 : 0);
    if (mode === 2) {
      const next = nextPingpong(snapshot.current, end, playForward);
      playForward = next.forward;
      void runAnimation({ op: "frame", frame: next.frame });
    } else if (snapshot.current >= end) {
      if (mode === 0) {
        stopAnimationPlayback();
        return;
      }
      void runAnimation({ op: "frame", frame: 0 });
    } else {
      void runAnimation({ op: "frame", frame: snapshot.current + 1 });
    }
  }
  playRaf = requestAnimationFrame(tickPlayback);
}

/** Next ping-pong frame. A single-frame document stays on frame 0. */
function nextPingpong(current: number, end: number, forward: boolean): { frame: number; forward: boolean } {
  if (end <= 0) return { frame: 0, forward };
  if (forward) {
    if (current < end) return { frame: current + 1, forward: true };
    return { frame: Math.max(0, end - 1), forward: false };
  }
  if (current > 0) return { frame: current - 1, forward: false };
  return { frame: Math.min(end, 1), forward: true };
}

function parseSnapshot(raw: string): AnimationSnapshot | null {
  try {
    const value = JSON.parse(raw) as AnimationSnapshot;
    if (!value || value.animation !== true) return null;
    value.playMode = value.playMode ?? (value.looping ? 1 : 0);
    value.onionOpacity = value.onionOpacity ?? 70;
    value.onionBlend = Boolean(value.onionBlend);
    return value;
  } catch {
    return null;
  }
}

function emit(): void {
  for (const listener of listeners) listener();
}
