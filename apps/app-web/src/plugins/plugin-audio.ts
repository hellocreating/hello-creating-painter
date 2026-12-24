// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * WebAudio sessions for plugins. The plugin never receives an AudioContext.
 * Looping playback keeps its own source so a sample callback can change gain,
 * rate, and roughness without waiting on audio read or write.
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
      gain: 1,
      rate: 1,
      roughness: 0.35,
    };
    applySessionParams(session);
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

/** Plays interleaved float samples on an open output session. */
export function writePluginAudio(id: string, pcm: number[]): Record<string, unknown> {
  const session = sessions.get(id);
  if (!session || !session.output) return { ok: false, error: "音频会话不存在" };
  const source = startBuffer(session, pcm, false);
  source.start();
  return { ok: true };
}

/** Starts or replaces a looping buffer. Empty PCM asks the host for a short friction loop. */
export function loopPluginAudio(id: string, pcm: number[] | null): Record<string, unknown> {
  const session = sessions.get(id);
  if (!session || !session.output) return { ok: false, error: "音频会话不存在" };
  stopLoopSource(session);
  const samples = pcm && pcm.length > 0 ? pcm : frictionPcm(session.context.sampleRate, session.roughness);
  const source = startBuffer(session, samples, true);
  source.start();
  session.loopSource = source;
  return { ok: true };
}

/** Stops the looping source. One-shot writes keep playing until they end. */
export function stopPluginAudio(id: string): Record<string, unknown> {
  const session = sessions.get(id);
  if (!session) return { ok: true };
  stopLoopSource(session);
  return { ok: true };
}

/** Updates live gain, playback rate, and roughness without copying audio buffers. */
export function setPluginAudio(
  id: string,
  params: { gain?: number; rate?: number; roughness?: number },
): Record<string, unknown> {
  const session = sessions.get(id);
  if (!session) return { ok: false, error: "音频会话不存在" };
  if (params.gain != null) session.gain = clamp(params.gain, 0, 1);
  if (params.rate != null) session.rate = clamp(params.rate, 0.25, 4);
  if (params.roughness != null) session.roughness = clamp(params.roughness, 0, 1);
  applySessionParams(session);
  return { ok: true };
}

/** Returns captured samples and clears the queue. Does not block. */
export function readPluginAudio(id: string): Record<string, unknown> {
  const session = sessions.get(id);
  if (!session) return { ok: false, error: "音频会话不存在" };
  const pcm = session.pending.splice(0, session.pending.length);
  return { ok: true, pcm };
}

/** Closes one session. */
export function closePluginAudio(id: string): Record<string, unknown> {
  const session = sessions.get(id);
  if (!session) return { ok: true };
  stopLoopSource(session);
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

/** Builds one buffer source on the session filter so live params apply. */
function startBuffer(session: Session, pcm: number[], loop: boolean): AudioBufferSourceNode {
  const frames = Math.max(1, pcm.length);
  const buffer = session.context.createBuffer(1, frames, session.context.sampleRate);
  const channel = buffer.getChannelData(0);
  for (let i = 0; i < pcm.length; i += 1) channel[i] = pcm[i] ?? 0;
  const source = session.context.createBufferSource();
  source.buffer = buffer;
  source.loop = loop;
  source.playbackRate.value = session.rate;
  source.connect(session.filter);
  return source;
}

/** Stops the current loop source if one is running. */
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

/** Applies gain, rate, and roughness to the live nodes. */
function applySessionParams(session: Session): void {
  session.gainNode.gain.value = session.gain;
  session.filter.frequency.value = 500 + session.roughness * 7000;
  session.filter.Q.value = 0.7 + session.roughness * 2;
  if (session.loopSource) session.loopSource.playbackRate.value = session.rate;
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
