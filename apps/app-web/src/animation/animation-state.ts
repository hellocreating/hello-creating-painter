// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Shared animation view state for the desktop timeline and the mobile bar.
 * Frame pixels stay in the Rust document. Playback and the onion toggle live here.
 */

import {
  AUDIO_SOFT_LIMIT_BYTES,
  audioAssetPath,
  frameForAudioMs,
  referenceAudioClock,
  type ReferenceAudioMeta,
  type StoredAudioAsset,
} from "./audio-clock";

export type { ReferenceAudioMeta, StoredAudioAsset };

export type TimelineMarker = {
  id: string;
  frame: number;
  label: string;
  color: string | null;
};

export type FrameTag = {
  id: string;
  name: string;
  startFrame: number;
  endFrame: number;
  color: string | null;
};

export type AnimationLayerRow = {
  id: string;
  name: string;
  animated: boolean;
  cels: number[];
  painted: boolean[];
  holds: number[];
  /** Per-cel link group id (`0` = independent cel, `> 0` = shared Linked Cel group). */
  linked?: number[];
};

export type AnimationSnapshot = {
  ok: boolean;
  animation: boolean;
  frameCount: number;
  current: number;
  fps: number;
  looping: boolean;
  playMode: number;
  playStart: number;
  playEnd: number;
  onionOpacity: number;
  onionBlend: boolean;
  onionBefore: number;
  onionAfter: number;
  onionPrev: number[];
  onionNext: number[];
  onionOn: boolean;
  active: string;
  audio?: ReferenceAudioMeta | null;
  markers: TimelineMarker[];
  tags: FrameTag[];
  activeTagId: string | null;
  uniqueCelCount?: number;
  uniqueCelSoftLimit?: number;
  layers: AnimationLayerRow[];
};

export type AnimationEngine = {
  animationCommand(body: object): Promise<string>;
  frameThumbAt(frame: number, maxSize: number): Promise<Uint8Array>;
  /** Full-resolution PNG bytes for one frame (optionally transparent without bottom background). */
  exportFramePngAt?(frame: number, transparent?: boolean): Promise<Uint8Array>;
  /** One layer on one frame. Missing on engines that only composite the whole frame. */
  celThumbAt?(id: string, frame: number, maxSize: number): Promise<Uint8Array>;
  setActiveLayer(id: string): void;
  /** Waits until the worker has applied the layer command. Missing on engines that select synchronously. */
  applyLayer?(body: { op: string; id: string }): Promise<unknown>;
};

type Listener = () => void;
type AudioAssetListener = (asset: StoredAudioAsset | null) => void;

const listeners = new Set<Listener>();
let editListener: Listener | null = null;
let audioAssetListener: AudioAssetListener | null = null;
let engine: AnimationEngine | null = null;
let snapshot: AnimationSnapshot | null = null;
let playing = false;
let audioClockActive = false;
let lastRequestedFrame = -1;
let frameSwitchPending = false;
/** Increments whenever decoded waveform peaks change so canvases redraw. */
let waveformVersion = 0;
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

/** Board host uses this to persist or strip `audio/*` bytes in `.hcpcan`. */
export function onAnimationAudioAssetChange(listener: AudioAssetListener | null): void {
  audioAssetListener = listener;
}

/** Binds the board engine and loads the timeline after a document opens. */
export async function bindAnimationEngine(next: AnimationEngine | null): Promise<void> {
  stopAnimationPlayback();
  referenceAudioClock.clear();
  waveformVersion += 1;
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

/** Returns the clamped inclusive playback span (`playStart..=playEnd`) for the current snapshot. */
function effectivePlaySpan(s: AnimationSnapshot): { start: number; end: number } {
  const last = Math.max(0, s.frameCount - 1);
  const start = Math.min(last, Math.max(0, s.playStart ?? 0));
  const end = Math.min(last, Math.max(start, s.playEnd ?? last));
  return { start, end };
}

/** Starts or stops playback. Uses Web Audio master clock when unmuted reference audio is loaded. */
export function toggleAnimationPlayback(): void {
  if (playing) {
    stopAnimationPlayback();
    return;
  }
  if (!snapshot?.animation) return;
  const { start, end } = effectivePlaySpan(snapshot);
  const mode = snapshot.playMode ?? (snapshot.looping ? 1 : 0);
  let startFrame = snapshot.current;
  if (startFrame < start || startFrame > end || (mode === 0 && startFrame >= end)) {
    startFrame = start;
  }
  playing = true;
  playForward = true;
  frameSwitchPending = false;
  lastRequestedFrame = startFrame;
  lastTick = performance.now();

  if (startFrame !== snapshot.current) {
    void runAnimation({ op: "frame", frame: startFrame });
  }

  const audio = snapshot.audio;
  if (audio && !audio.muted && mode !== 2 && referenceAudioClock.isLoaded(audio.assetId)) {
    audioClockActive = referenceAudioClock.start(
      startFrame,
      snapshot.fps,
      audio.offsetMs,
      audio.volume,
      audio.muted,
    );
  } else {
    audioClockActive = false;
  }

  emit();
  playRaf = requestAnimationFrame(tickPlayback);
}

/** Adds or updates a timeline marker (undoable in Rust). */
export async function setAnimationMarker(input: {
  id?: string;
  frame?: number;
  label: string;
  color?: string;
}): Promise<void> {
  await runAnimation({
    op: "marker.set",
    ...(input.id ? { id: input.id } : {}),
    ...(input.frame !== undefined ? { frame: input.frame } : {}),
    label: input.label,
    ...(input.color ? { color: input.color } : {}),
  });
}

/** Removes one timeline marker by id. */
export async function deleteAnimationMarker(id: string): Promise<void> {
  await runAnimation({ op: "marker.delete", id });
}

/** Drops a live beat marker on the current playhead frame without stopping playback. */
export async function tapBeatMarker(): Promise<void> {
  const s = snapshot;
  if (!s?.animation) return;
  const frame = playing && lastRequestedFrame >= 0 ? lastRequestedFrame : s.current;
  const existing = s.markers.find((m) => m.frame === frame);
  await setAnimationMarker({
    id: existing?.id,
    frame,
    label: existing?.label || `拍点 ${frame + 1}`,
    color: existing?.color || "accent",
  });
}

/** Creates or updates a named frame tag (undoable in Rust). */
export async function setAnimationTag(input: {
  id?: string;
  name: string;
  startFrame: number;
  endFrame: number;
  color?: string;
}): Promise<void> {
  await runAnimation({
    op: "tag.set",
    ...(input.id ? { id: input.id } : {}),
    name: input.name,
    startFrame: input.startFrame,
    endFrame: input.endFrame,
    ...(input.color ? { color: input.color } : {}),
  });
}

/** Removes a frame tag by id. */
export async function deleteAnimationTag(id: string): Promise<void> {
  await runAnimation({ op: "tag.delete", id });
}

/** Sets playback span to a tag or explicit frame range. */
export async function setAnimationPlayRange(
  start: number,
  end: number,
  tagId?: string | null,
): Promise<void> {
  stopAnimationPlayback();
  await runAnimation({
    op: "playRange",
    start,
    end,
    ...(tagId ? { tagId } : {}),
  });
}

/** Toggles looping playback restricted to `tagId` (clicking the active tag restores full range). */
export async function toggleTagLoop(tagId: string): Promise<void> {
  const s = snapshot;
  if (!s?.animation) return;
  if (s.activeTagId === tagId) {
    await setAnimationPlayRange(0, Math.max(0, s.frameCount - 1), null);
    return;
  }
  const tag = s.tags.find((t) => t.id === tagId);
  if (!tag) return;
  await setAnimationPlayRange(tag.startFrame, tag.endFrame, tag.id);
}

/** Links `dstFrame` on `layerId` to share the pixel buffer of `srcFrame` (undoable). */
export async function linkAnimationCel(layerId: string, srcFrame: number, dstFrame: number): Promise<void> {
  await runAnimation({ op: "linkCel", id: layerId, srcFrame, dstFrame });
}

/** Deep-copies `frame` on `layerId` so it is no longer linked to sibling frames (undoable). */
export async function unlinkAnimationCel(layerId: string, frame: number): Promise<void> {
  await runAnimation({ op: "unlinkCel", id: layerId, frame });
}

/** Imports a local audio file as the single reference track and decodes its waveform peaks. */
export async function importReferenceAudioFile(
  file: File,
): Promise<{ ok: boolean; warning?: string; error?: string }> {
  if (!engine || !snapshot?.animation) {
    return { ok: false, error: "当前不是动画作品" };
  }
  const warning =
    file.size > AUDIO_SOFT_LIMIT_BYTES
      ? `音频大小为 ${(file.size / (1024 * 1024)).toFixed(1)} MB，已超过 20 MB 软上限，可能增加工程体积与内存占用。`
      : undefined;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const assetId = `aud-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  let durationMs = 0;
  try {
    const decoded = await referenceAudioClock.load(assetId, bytes);
    durationMs = decoded.durationMs;
  } catch {
    return { ok: false, error: "无法解码该音频文件，请使用 MP3 / WAV / OGG 格式" };
  }
  const meta: ReferenceAudioMeta = {
    assetId,
    fileName: file.name || "reference.mp3",
    mimeType: file.type || "audio/mpeg",
    durationMs,
    offsetMs: 0,
    volume: 1.0,
    muted: false,
  };
  await runAnimation({
    op: "audio.set",
    assetId: meta.assetId,
    fileName: meta.fileName,
    mimeType: meta.mimeType,
    durationMs: meta.durationMs,
    offsetMs: meta.offsetMs,
    volume: meta.volume,
    muted: meta.muted,
  });
  waveformVersion += 1;
  audioAssetListener?.({ meta, assetPath: audioAssetPath(meta), bytes });
  emit();
  return { ok: true, warning };
}

/** Hydrates decoded audio bytes read from a `.hcpcan` archive without pushing an undo step. */
export async function restoreReferenceAudioBytes(meta: ReferenceAudioMeta, bytes: Uint8Array): Promise<void> {
  if (!bytes.length) return;
  try {
    await referenceAudioClock.load(meta.assetId, bytes);
    waveformVersion += 1;
    emit();
  } catch {
    // Keep metadata intact even if the browser cannot decode a foreign codec.
  }
}

/** Updates offset, volume, or mute state on the attached reference audio track. */
export async function updateReferenceAudio(patch: {
  offsetMs?: number;
  volume?: number;
  muted?: boolean;
}): Promise<void> {
  if (!snapshot?.audio) return;
  const nextVolume = patch.volume ?? snapshot.audio.volume;
  const nextMuted = patch.muted ?? snapshot.audio.muted;
  referenceAudioClock.setGain(nextVolume, nextMuted);
  await runAnimation({
    op: "audio.update",
    ...(patch.offsetMs !== undefined ? { offsetMs: Math.round(patch.offsetMs) } : {}),
    ...(patch.volume !== undefined ? { volume: nextVolume } : {}),
    ...(patch.muted !== undefined ? { muted: nextMuted } : {}),
  });
}

/** Detaches the reference audio track from the document and clears decoded buffers. */
export async function clearReferenceAudio(): Promise<void> {
  stopAnimationPlayback();
  referenceAudioClock.clear();
  waveformVersion += 1;
  await runAnimation({ op: "audio.clear" });
  audioAssetListener?.(null);
  emit();
}

/** Plays a 50ms reference audio snippet at `frame` during timeline scrubbing. */
export function previewAudioScrub(frame: number): void {
  const s = snapshot;
  const audio = s?.audio;
  if (!s?.animation || !audio || audio.muted) return;
  if (!referenceAudioClock.isLoaded(audio.assetId)) return;
  referenceAudioClock.scrubPreview(frame, s.fps, audio.offsetMs, audio.volume, audio.muted, 50);
}

/** Returns memory-only waveform peaks (1 value per 20ms), or null if no audio is decoded. */
export function animationWaveformPeaks(): Float32Array | null {
  return referenceAudioClock.waveformPeaks();
}

/** Monotonic version counter bumped whenever waveform peaks load or clear. */
export function animationWaveformVersion(): number {
  return waveformVersion;
}

/** Returns the active reference audio asset and raw bytes for `.hcpcan` save or MP4 export. */
export function animationStoredAudioAsset(): StoredAudioAsset | null {
  const audio = snapshot?.audio;
  if (!audio) return null;
  const bytes = referenceAudioClock.encodedBytes(audio.assetId);
  if (!bytes || !bytes.length) return null;
  return { meta: audio, assetPath: audioAssetPath(audio), bytes };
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
  referenceAudioClock.stop();
  audioClockActive = false;
  frameSwitchPending = false;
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

/** Advances the playhead from the Web Audio master clock (when active) or the document frame rate. */
function tickPlayback(now: number): void {
  if (!playing || !snapshot?.animation) return;
  const mode = snapshot.playMode ?? (snapshot.looping ? 1 : 0);
  const { start, end } = effectivePlaySpan(snapshot);
  const audio = snapshot.audio;

  if (audioClockActive && audio && !audio.muted && mode !== 2) {
    const audioMs = referenceAudioClock.currentAudioMs();
    if (audioMs !== null) {
      const fps = Math.max(1, snapshot.fps);
      const spanEndMs = ((end + 1) * 1000) / fps;
      const animMs = audioMs + audio.offsetMs;
      if (animMs >= spanEndMs) {
        if (mode === 0) {
          if (snapshot.current !== end && !frameSwitchPending) {
            void runAnimation({ op: "frame", frame: end });
          }
          stopAnimationPlayback();
          return;
        }
        // Loop mode: wrap cleanly to `start` (Tag start or 0) and restart the audio master clock.
        referenceAudioClock.start(start, fps, audio.offsetMs, audio.volume, audio.muted);
        lastRequestedFrame = start;
        if (!frameSwitchPending) {
          frameSwitchPending = true;
          void runAnimation({ op: "frame", frame: start }).finally(() => {
            frameSwitchPending = false;
          });
        }
      } else {
        const rawTarget = frameForAudioMs(audioMs, audio.offsetMs, fps, snapshot.frameCount);
        const target = Math.min(end, Math.max(start, rawTarget));
        if (target !== lastRequestedFrame && !frameSwitchPending) {
          lastRequestedFrame = target;
          frameSwitchPending = true;
          void runAnimation({ op: "frame", frame: target }).finally(() => {
            frameSwitchPending = false;
          });
        }
      }
      playRaf = requestAnimationFrame(tickPlayback);
      return;
    }
  }

  const step = 1000 / Math.max(1, snapshot.fps);
  if (now - lastTick >= step) {
    lastTick = now;
    if (mode === 2) {
      const next = nextPingpong(snapshot.current, start, end, playForward);
      playForward = next.forward;
      void runAnimation({ op: "frame", frame: next.frame });
    } else if (snapshot.current >= end) {
      if (mode === 0) {
        stopAnimationPlayback();
        return;
      }
      void runAnimation({ op: "frame", frame: start });
    } else {
      void runAnimation({ op: "frame", frame: Math.max(start, snapshot.current + 1) });
    }
  }
  playRaf = requestAnimationFrame(tickPlayback);
}

/** Next ping-pong frame within `start..=end`. A single-frame span stays on `start`. */
function nextPingpong(
  current: number,
  start: number,
  end: number,
  forward: boolean,
): { frame: number; forward: boolean } {
  if (end <= start) return { frame: start, forward };
  if (forward) {
    if (current < end) return { frame: Math.max(start, current + 1), forward: true };
    return { frame: Math.max(start, end - 1), forward: false };
  }
  if (current > start) return { frame: Math.min(end, current - 1), forward: false };
  return { frame: Math.min(end, start + 1), forward: true };
}

function parseSnapshot(raw: string): AnimationSnapshot | null {
  try {
    const value = JSON.parse(raw) as AnimationSnapshot;
    if (!value || value.animation !== true) return null;
    value.playMode = value.playMode ?? (value.looping ? 1 : 0);
    value.playStart = value.playStart ?? 0;
    value.playEnd = value.playEnd ?? Math.max(0, (value.frameCount ?? 1) - 1);
    value.onionOpacity = value.onionOpacity ?? 70;
    value.onionBlend = Boolean(value.onionBlend);
    value.audio = value.audio ?? null;
    value.markers = Array.isArray(value.markers) ? value.markers : [];
    value.tags = Array.isArray(value.tags) ? value.tags : [];
    value.activeTagId = value.activeTagId ?? null;
    return value;
  } catch {
    return null;
  }
}

function emit(): void {
  for (const listener of listeners) listener();
}
