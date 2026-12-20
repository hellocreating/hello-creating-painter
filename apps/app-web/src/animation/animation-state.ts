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
  setActiveLayer(id: string): void;
};

type Listener = () => void;

const listeners = new Set<Listener>();
let editListener: Listener | null = null;
let engine: AnimationEngine | null = null;
let snapshot: AnimationSnapshot | null = null;
let playing = false;
let playRaf = 0;
let lastTick = 0;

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
}

/** Selects a frame and, when given, the layer under the clicked cell. */
export async function selectAnimationCell(frame: number, layerId?: string): Promise<void> {
  stopAnimationPlayback();
  if (layerId && engine) engine.setActiveLayer(layerId);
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
  lastTick = performance.now();
  emit();
  playRaf = requestAnimationFrame(tickPlayback);
}

/** Stops playback without changing the frame. */
export function stopAnimationPlayback(): void {
  if (!playing && playRaf === 0) return;
  playing = false;
  if (playRaf) cancelAnimationFrame(playRaf);
  playRaf = 0;
  emit();
}

/** Whether playback is running. */
export function animationPlaying(): boolean {
  return playing;
}

/** Loads one composited thumbnail as a data URL. */
export async function animationThumbUrl(frame: number): Promise<string> {
  if (!engine) return "";
  const packed = await engine.frameThumbAt(frame, 72);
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
    const next = snapshot.current + 1;
    const end = snapshot.frameCount - 1;
    if (next > end) {
      if (!snapshot.looping) {
        stopAnimationPlayback();
        return;
      }
      void runAnimation({ op: "frame", frame: 0 });
    } else {
      void runAnimation({ op: "frame", frame: next });
    }
  }
  playRaf = requestAnimationFrame(tickPlayback);
}

function parseSnapshot(raw: string): AnimationSnapshot | null {
  try {
    const value = JSON.parse(raw) as AnimationSnapshot;
    if (!value || value.animation !== true) return null;
    return value;
  } catch {
    return null;
  }
}

function emit(): void {
  for (const listener of listeners) listener();
}
