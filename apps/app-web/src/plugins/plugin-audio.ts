// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/**
 * WebAudio sessions for plugins. The plugin never receives an AudioContext.
 * Looping playback keeps its own source so a sample callback can ramp gain,
 * playback rate, and filter cutoff smoothly without clicks or buffer copies.
 */

type Session = {
  context: AudioContext;
  output: boolean;
  input: boolean;
  pending: number[];
  stream: MediaStream | null;
  processor: ScriptProcessorNode | null;
  gainNode: GainNode;
  filter: BiquadFilterNode;
  loopSource: AudioBufferSourceNode | null;
  stopTimer: number | null;
  buffers: Map<string, AudioBuffer>;
  gain: number;
  rate: number;
  roughness: number;
};

const sessions = new Map<string, Session>();
let nextId = 1;

/** Opens playback, capture, or both. Returns Unsupported when the browser blocks audio. */
export async function openPluginAudio(output: boolean, input: boolean): Promise<Record<string, unknown>> {
  try {
    const context = new AudioContext();
    if (context.state === "suspended") {
      await context.resume();
    }
    if (context.state !== "running") {
      await context.close();
      return { ok: true, unsupported: true };
    }
    const id = `audio-${nextId++}`;
    const gainNode = context.createGain();
    const filter = context.createBiquadFilter();
    filter.type = "lowpass";
    filter.connect(gainNode);
    gainNode.connect(context.destination);
    const session: Session = {
      context,
      output,
      input,
      pending: [],
      stream: null,
      processor: null,
      gainNode,
      filter,
      loopSource: null,
      stopTimer: null,
      buffers: new Map(),
      gain: 1,
      rate: 1,
      roughness: 0.35,
    };
    gainNode.gain.value = session.gain;
    filter.frequency.value = 500 + session.roughness * 7000;
    filter.Q.value = 0.7 + session.roughness * 2;
    if (input) {
      if (!navigator.mediaDevices?.getUserMedia) {
        await context.close();
        return { ok: true, unsupported: true };
      }
      session.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const source = context.createMediaStreamSource(session.stream);
      const processor = context.createScriptProcessor(1024, 1, 1);
      processor.onaudioprocess = (event) => {
        const channel = event.inputBuffer.getChannelData(0);
        for (let i = 0; i < channel.length; i += 1) session.pending.push(channel[i] ?? 0);
      };
      source.connect(processor);
      processor.connect(context.destination);
      session.processor = processor;
    }
    sessions.set(id, session);
    return { ok: true, id, sampleRate: context.sampleRate, channels: 1 };
  } catch (error) {
    const name = error instanceof DOMException ? error.name : "";
    if (name === "NotAllowedError") return { ok: false, error: "PermissionDenied" };
    return { ok: true, unsupported: true };
  }
}

/** Decodes a plugin-packaged audio file (WAV/OGG/MP3) and caches it under `key`. */
export async function loadPluginAudioBuffer(
  id: string,
  key: string,
  bytes: number[] | Uint8Array,
): Promise<Record<string, unknown>> {
  const session = sessions.get(id);
  if (!session || !session.output) return { ok: false, error: "音频会话不存在" };
  if (!key) return { ok: false, error: "缺少音频键名" };
  try {
    const raw = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const copy = raw.slice().buffer;
    const buffer = await session.context.decodeAudioData(copy);
    session.buffers.set(key, buffer);
    return { ok: true, key, duration: buffer.duration, sampleRate: buffer.sampleRate };
  } catch {
    return { ok: false, error: "音频解码失败" };
  }
}

/** Plays interleaved float samples or a cached buffer key once on an output session. */
export function writePluginAudio(id: string, pcm: number[], bufferKey?: string): Record<string, unknown> {
  const session = sessions.get(id);
  if (!session || !session.output) return { ok: false, error: "音频会话不存在" };
  const cached = bufferKey ? session.buffers.get(bufferKey) : undefined;
  const source = cached ? startDecodedBuffer(session, cached, false) : startBuffer(session, pcm, false);
  source.start();
  return { ok: true };
}

/** Starts or replaces a looping buffer (cached key, PCM array, or built-in friction noise). */
export function loopPluginAudio(
  id: string,
  pcm: number[] | null,
  bufferKey?: string,
): Record<string, unknown> {
  const session = sessions.get(id);
  if (!session || !session.output) return { ok: false, error: "音频会话不存在" };
  cancelPendingStop(session);
  stopLoopSource(session);
  const cached = bufferKey ? session.buffers.get(bufferKey) : undefined;
  const source = cached
    ? startDecodedBuffer(session, cached, true)
    : startBuffer(session, pcm && pcm.length > 0 ? pcm : frictionPcm(session.context.sampleRate, session.roughness), true);
  source.start();
  session.loopSource = source;
  applySessionParams(session, 12);
  return { ok: true };
}

/** Fades out and stops the looping source to avoid clicks on pen up. */
export function stopPluginAudio(id: string, fadeMs = 20): Record<string, unknown> {
  const session = sessions.get(id);
  if (!session) return { ok: true };
  if (!session.loopSource) return { ok: true };
  cancelPendingStop(session);
  const duration = clamp(fadeMs, 0, 500);
  if (duration <= 0) {
    stopLoopSource(session);
    return { ok: true };
  }
  const now = session.context.currentTime;
  session.gainNode.gain.cancelScheduledValues(now);
  session.gainNode.gain.setTargetAtTime(0, now, Math.max(0.002, duration / 1000 / 3));
  session.stopTimer = window.setTimeout(() => {
    session.stopTimer = null;
    stopLoopSource(session);
  }, duration + 10);
  return { ok: true };
}

/** Updates live gain, playback rate, and roughness smoothly without copying buffers. */
export function setPluginAudio(
  id: string,
  params: { gain?: number; rate?: number; roughness?: number; fadeMs?: number },
): Record<string, unknown> {
  const session = sessions.get(id);
  if (!session) return { ok: false, error: "音频会话不存在" };
  if (params.gain != null) session.gain = clamp(params.gain, 0, 1);
  if (params.rate != null) session.rate = clamp(params.rate, 0.25, 4);
  if (params.roughness != null) session.roughness = clamp(params.roughness, 0, 1);
  applySessionParams(session, params.fadeMs ?? 12);
  return { ok: true };
}

/** Returns captured samples and clears the queue. Does not block. */
export function readPluginAudio(id: string): Record<string, unknown> {
  const session = sessions.get(id);
  if (!session) return { ok: false, error: "音频会话不存在" };
  const pcm = session.pending.splice(0, session.pending.length);
  return { ok: true, pcm };
}

/** Closes one session and clears all cached audio buffers. */
export function closePluginAudio(id: string): Record<string, unknown> {
  const session = sessions.get(id);
  if (!session) return { ok: true };
  cancelPendingStop(session);
  stopLoopSource(session);
  session.buffers.clear();
  session.filter.disconnect();
  session.gainNode.disconnect();
  session.processor?.disconnect();
  session.stream?.getTracks().forEach((track) => track.stop());
  void session.context.close();
  sessions.delete(id);
  return { ok: true };
}

/** Closes every open plugin audio session. Used when a plugin or document stops. */
export function closeAllPluginAudio(): void {
  for (const id of [...sessions.keys()]) closePluginAudio(id);
}

/** Starts a decoded AudioBuffer on the session filter chain. */
function startDecodedBuffer(session: Session, buffer: AudioBuffer, loop: boolean): AudioBufferSourceNode {
  const source = session.context.createBufferSource();
  source.buffer = buffer;
  source.loop = loop;
  source.playbackRate.value = session.rate;
  source.connect(session.filter);
  return source;
}

/** Builds one buffer source from raw float PCM samples. */
function startBuffer(session: Session, pcm: number[], loop: boolean): AudioBufferSourceNode {
  const frames = Math.max(1, pcm.length);
  const buffer = session.context.createBuffer(1, frames, session.context.sampleRate);
  const channel = buffer.getChannelData(0);
  for (let i = 0; i < pcm.length; i += 1) channel[i] = pcm[i] ?? 0;
  return startDecodedBuffer(session, buffer, loop);
}

/** Cancels a delayed stop timer if playback resumes before fade-out finishes. */
function cancelPendingStop(session: Session): void {
  if (session.stopTimer == null) return;
  window.clearTimeout(session.stopTimer);
  session.stopTimer = null;
}

/** Stops and disconnects the active loop source immediately. */
function stopLoopSource(session: Session): void {
  if (!session.loopSource) return;
  try {
    session.loopSource.stop();
  } catch {
    // The source may already have stopped.
  }
  session.loopSource.disconnect();
  session.loopSource = null;
}

/** Smoothly ramps gain, filter cutoff, resonance, and playback rate to prevent clicks. */
function applySessionParams(session: Session, fadeMs: number): void {
  const now = session.context.currentTime;
  const tau = Math.max(0.002, clamp(fadeMs, 0, 500) / 1000 / 3);
  session.gainNode.gain.cancelScheduledValues(now);
  session.gainNode.gain.setTargetAtTime(session.gain, now, tau);
  session.filter.frequency.setTargetAtTime(500 + session.roughness * 7000, now, tau);
  session.filter.Q.setTargetAtTime(0.7 + session.roughness * 2, now, tau);
  if (session.loopSource) {
    session.loopSource.playbackRate.setTargetAtTime(session.rate, now, tau);
  }
}

/** Makes a short paper-friction loop. Original synthesis, not a recorded sample. */
function frictionPcm(sampleRate: number, roughness: number): number[] {
  const frames = Math.max(64, Math.floor(sampleRate * 0.18));
  const pcm: number[] = [];
  let state = 2463534242;
  let prev = 0;
  for (let i = 0; i < frames; i += 1) {
    state = (state * 1664525 + 1013904223) >>> 0;
    const noise = (state / 4294967296) * 2 - 1;
    const bright = noise - prev;
    prev = noise;
    pcm.push((noise * (1 - roughness) + bright * roughness) * 0.22);
  }
  return pcm;
}

/** Clamps one live parameter into the host range. */
function clamp(value: number, min: number, max: number): number {
  if (Number.isNaN(value)) return min;
  return Math.min(max, Math.max(min, value));
}
