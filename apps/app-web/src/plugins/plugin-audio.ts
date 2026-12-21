// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * WebAudio sessions for plugins. The plugin never receives an AudioContext.
 */

type Session = {
  context: AudioContext;
  output: boolean;
  input: boolean;
  pending: number[];
  stream: MediaStream | null;
  processor: ScriptProcessorNode | null;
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
    const session: Session = {
      context,
      output,
      input,
      pending: [],
      stream: null,
      processor: null,
    };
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
  const frames = pcm.length;
  const buffer = session.context.createBuffer(1, Math.max(1, frames), session.context.sampleRate);
  const channel = buffer.getChannelData(0);
  for (let i = 0; i < frames; i += 1) channel[i] = pcm[i] ?? 0;
  const source = session.context.createBufferSource();
  source.buffer = buffer;
  source.connect(session.context.destination);
  source.start();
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
