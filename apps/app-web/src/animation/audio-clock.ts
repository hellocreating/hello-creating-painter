// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Single reference-audio master clock and memory-only waveform peak cache for animations.
 *
 * Audio decoding and playback stay strictly in the web shell (Web Audio API);
 * the Rust core only owns metadata (`ReferenceAudioMeta`) and `.hcpcan` zip storage.
 */

/** Soft warning threshold (20 MB) matching `hcp_animation::AUDIO_SOFT_LIMIT_BYTES`. */
export const AUDIO_SOFT_LIMIT_BYTES = 20 * 1024 * 1024;
/** Resolution of the memory-only waveform peak cache (milliseconds per bucket). */
export const WAVEFORM_BUCKET_MS = 20;

export type ReferenceAudioMeta = {
  assetId: string;
  fileName: string;
  mimeType: string;
  durationMs: number;
  /** Animation timestamp (ms) aligned to audio 0ms; negative skips the audio intro. */
  offsetMs: number;
  /** Gain in 0..1. */
  volume: number;
  muted: boolean;
};

export type StoredAudioAsset = {
  meta: ReferenceAudioMeta;
  assetPath: string;
  bytes: Uint8Array;
};

/** Derives a safe `.hcpcan` archive member path (`audio/<asset_id>.<ext>`) for a track. */
export function audioAssetPath(meta: Pick<ReferenceAudioMeta, "assetId" | "fileName" | "mimeType">): string {
  const safeId = meta.assetId.replace(/[^a-zA-Z0-9_-]/g, "") || "track";
  const extFromName = meta.fileName.match(/\.([a-zA-Z0-9]{1,8})$/)?.[1]?.toLowerCase() ?? "";
  let ext = extFromName;
  if (!ext) {
    if (meta.mimeType.includes("wav")) ext = "wav";
    else if (meta.mimeType.includes("ogg")) ext = "ogg";
    else if (meta.mimeType.includes("mp4") || meta.mimeType.includes("m4a")) ext = "m4a";
    else ext = "mp3";
  }
  return `audio/${safeId}.${ext}`;
}

/** Maps an audio timestamp (ms) to the clamped timeline frame index (matches `hcp_animation::frame_for_audio_ms`). */
export function frameForAudioMs(audioMs: number, offsetMs: number, fps: number, frameCount: number): number {
  if (frameCount <= 0) return 0;
  const safeFps = Math.max(1, Math.min(60, Math.round(fps || 12)));
  const animMs = audioMs + offsetMs;
  if (animMs <= 0) return 0;
  const frame = Math.floor((animMs * safeFps) / 1000);
  return Math.min(frameCount - 1, Math.max(0, frame));
}

/** Maps a timeline frame index to the corresponding audio timestamp in ms (matches `hcp_animation::audio_ms_for_frame`). */
export function audioMsForFrame(frame: number, offsetMs: number, fps: number): number {
  const safeFps = Math.max(1, Math.min(60, Math.round(fps || 12)));
  const animMs = Math.ceil((Math.max(0, frame) * 1000) / safeFps);
  return animMs - offsetMs;
}

/** Formats milliseconds as `m:ss.d` for compact timeline/settings readouts. */
export function formatAudioDuration(ms: number): string {
  const totalSec = Math.max(0, ms) / 1000;
  const mins = Math.floor(totalSec / 60);
  const secs = (totalSec % 60).toFixed(1).padStart(4, "0");
  return `${mins}:${secs}`;
}

/** Downsamples an `AudioBuffer` into mono peak amplitudes (0..1) at `WAVEFORM_BUCKET_MS` intervals. */
function buildWaveformPeaks(buffer: AudioBuffer): Float32Array {
  const bucketSamples = Math.max(1, Math.round((buffer.sampleRate * WAVEFORM_BUCKET_MS) / 1000));
  const bucketCount = Math.max(1, Math.ceil(buffer.length / bucketSamples));
  const peaks = new Float32Array(bucketCount);
  const channels = buffer.numberOfChannels;
  const channelData: Float32Array[] = [];
  for (let ch = 0; ch < channels; ch += 1) {
    channelData.push(buffer.getChannelData(ch));
  }
  for (let b = 0; b < bucketCount; b += 1) {
    const start = b * bucketSamples;
    const end = Math.min(buffer.length, start + bucketSamples);
    // Stride through samples when buckets are large so decoding stays snappy on mobile.
    const stride = Math.max(1, Math.floor((end - start) / 64));
    let peak = 0;
    for (let i = start; i < end; i += stride) {
      for (let ch = 0; ch < channels; ch += 1) {
        const v = Math.abs(channelData[ch]![i]!);
        if (v > peak) peak = v;
      }
    }
    peaks[b] = Math.min(1, peak);
  }
  return peaks;
}

/**
 * Manages the single decoded reference audio track, Web Audio master clock,
 * short scrub preview snippets, and memory-only waveform peaks.
 */
class ReferenceAudioClock {
  private ctx: AudioContext | null = null;
  private buffer: AudioBuffer | null = null;
  private peaks: Float32Array | null = null;
  private rawBytes: Uint8Array | null = null;
  private assetId = "";
  private activeSource: AudioBufferSourceNode | null = null;
  private activeGain: GainNode | null = null;
  private scrubSource: AudioBufferSourceNode | null = null;
  private anchorCtxTime = 0;
  private anchorAudioMs = 0;
  private clockRunning = false;

  /** Lazily creates the shared AudioContext. */
  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtor =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtor();
    }
    return this.ctx;
  }

  /** Decodes encoded audio bytes into an AudioBuffer and builds the waveform peak cache. */
  async load(assetId: string, bytes: Uint8Array): Promise<{ durationMs: number; peaks: Float32Array }> {
    this.stop();
    const ctx = this.ensureContext();
    const copy = bytes.slice();
    const decoded = await ctx.decodeAudioData(copy.buffer);
    this.assetId = assetId;
    this.rawBytes = bytes;
    this.buffer = decoded;
    this.peaks = buildWaveformPeaks(decoded);
    return {
      durationMs: Math.round(decoded.duration * 1000),
      peaks: this.peaks,
    };
  }

  /** True when the given `assetId` is decoded and ready for master-clock playback. */
  isLoaded(assetId?: string): boolean {
    if (!this.buffer) return false;
    return assetId ? this.assetId === assetId : true;
  }

  /** Returns the decoded waveform peaks (1 value per `WAVEFORM_BUCKET_MS`), or null. */
  waveformPeaks(): Float32Array | null {
    return this.peaks;
  }

  /** Returns the raw encoded audio bytes for `.hcpcan` persistence or MP4 export. */
  encodedBytes(assetId?: string): Uint8Array | null {
    if (!this.rawBytes) return null;
    if (assetId && this.assetId !== assetId) return null;
    return this.rawBytes;
  }

  /** Starts audio playback synchronized to `fromFrame` and establishes the master clock anchor. */
  start(fromFrame: number, fps: number, offsetMs: number, volume: number, muted: boolean): boolean {
    this.stop();
    if (!this.buffer) return false;
    const ctx = this.ensureContext();
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }
    const targetAudioMs = audioMsForFrame(fromFrame, offsetMs, fps);
    const now = ctx.currentTime;
    this.anchorCtxTime = now;
    this.anchorAudioMs = targetAudioMs;
    this.clockRunning = true;

    const durationSec = this.buffer.duration;
    if (targetAudioMs / 1000 >= durationSec) {
      return true;
    }

    const source = ctx.createBufferSource();
    source.buffer = this.buffer;
    const gain = ctx.createGain();
    gain.gain.value = muted ? 0 : Math.max(0, Math.min(1, volume));
    source.connect(gain);
    gain.connect(ctx.destination);

    if (targetAudioMs < 0) {
      source.start(now + Math.abs(targetAudioMs) / 1000, 0);
    } else {
      source.start(now, targetAudioMs / 1000);
    }

    this.activeSource = source;
    this.activeGain = gain;
    return true;
  }

  /** Returns the current master-clock audio timestamp in ms, or null if not running. */
  currentAudioMs(): number | null {
    if (!this.clockRunning || !this.ctx) return null;
    return this.anchorAudioMs + (this.ctx.currentTime - this.anchorCtxTime) * 1000;
  }

  /** Updates live playback gain without restarting the master clock. */
  setGain(volume: number, muted: boolean): void {
    if (!this.activeGain) return;
    this.activeGain.gain.value = muted ? 0 : Math.max(0, Math.min(1, volume));
  }

  /** Stops playback and tears down the active source node. */
  stop(): void {
    this.clockRunning = false;
    if (this.activeSource) {
      try {
        this.activeSource.stop();
      } catch {
        // Source may have already finished naturally.
      }
      this.activeSource.disconnect();
      this.activeSource = null;
    }
    if (this.activeGain) {
      this.activeGain.disconnect();
      this.activeGain = null;
    }
  }

  /** Plays a short 45–60ms audio slice at `frame` for timeline scrubbing feedback. */
  scrubPreview(frame: number, fps: number, offsetMs: number, volume: number, muted: boolean, sliceMs = 50): void {
    if (!this.buffer || muted || volume <= 0) return;
    const audioSec = audioMsForFrame(frame, offsetMs, fps) / 1000;
    if (audioSec < 0 || audioSec >= this.buffer.duration) return;
    const ctx = this.ensureContext();
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }
    if (this.scrubSource) {
      try {
        this.scrubSource.stop();
      } catch {
        // Ignore already-stopped scrub slice.
      }
      this.scrubSource.disconnect();
      this.scrubSource = null;
    }
    const source = ctx.createBufferSource();
    source.buffer = this.buffer;
    const gain = ctx.createGain();
    gain.gain.value = Math.max(0, Math.min(1, volume)) * 0.85;
    source.connect(gain);
    gain.connect(ctx.destination);
    const dur = Math.min(sliceMs / 1000, Math.max(0.01, this.buffer.duration - audioSec));
    source.start(ctx.currentTime, audioSec, dur);
    this.scrubSource = source;
  }

  /** Releases decoded buffers and raw audio bytes (called when closing a document). */
  clear(): void {
    this.stop();
    if (this.scrubSource) {
      try {
        this.scrubSource.stop();
      } catch {
        // Ignore.
      }
      this.scrubSource.disconnect();
      this.scrubSource = null;
    }
    this.buffer = null;
    this.peaks = null;
    this.rawBytes = null;
    this.assetId = "";
  }
}

export const referenceAudioClock = new ReferenceAudioClock();
