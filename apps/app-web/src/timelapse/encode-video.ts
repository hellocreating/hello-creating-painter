// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Encodes sampled frame canvases to WebM, optionally converting to mp4/mov via ffmpeg.
 */

import { ffmpegConvertArgs, formatInfo, type TimelapseFormat } from "./formats";

export type EncodeTimelapseOptions = {
  frames: HTMLCanvasElement[];
  /** Displayed strokes (frames) per second. */
  rate: number;
  format: TimelapseFormat;
  onProgress?: (phase: "record" | "convert", ratio: number) => void;
};

/**
 * Builds a video blob from frame canvases.
 * Always records WebM first; converts with ffmpeg when format is mp4/mov.
 */
export async function encodeTimelapseVideo(options: EncodeTimelapseOptions): Promise<Blob> {
  const { frames, rate, format, onProgress } = options;
  if (!frames.length) throw new Error("没有可导出的帧");
  const safeRate = Math.max(0.01, rate);
  const webm = await recordWebm(frames, safeRate, (ratio) => onProgress?.("record", ratio));
  if (format === "webm") return webm;
  onProgress?.("convert", 0);
  const converted = await convertWithFfmpeg(webm, format, (ratio) => onProgress?.("convert", ratio));
  onProgress?.("convert", 1);
  return converted;
}

/** Records frames to WebM by stepping a canvas at `rate` frames per second. */
async function recordWebm(
  frames: HTMLCanvasElement[],
  rate: number,
  onProgress?: (ratio: number) => void,
): Promise<Blob> {
  const width = frames[0]!.width;
  const height = frames[0]!.height;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法创建录制画布");

  const stream = canvas.captureStream(0);
  const mime = pickWebmMime();
  const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const chunks: Blob[] = [];
  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) chunks.push(event.data);
  };

  const done = new Promise<Blob>((resolve, reject) => {
    recorder.onerror = () => reject(new Error("视频录制失败"));
    recorder.onstop = () => {
      resolve(new Blob(chunks, { type: mime || "video/webm" }));
    };
  });

  recorder.start();
  const frameMs = 1000 / rate;
  const track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack | undefined;
  for (let i = 0; i < frames.length; i++) {
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(frames[i]!, 0, 0);
    track?.requestFrame?.();
    onProgress?.((i + 1) / frames.length);
    await wait(frameMs);
  }
  // Hold the last frame briefly so the last sample is not truncated.
  await wait(Math.min(frameMs, 200));
  recorder.stop();
  stream.getTracks().forEach((t) => t.stop());
  return done;
}

/** Converts a WebM blob to mp4/mov with lazily loaded ffmpeg.wasm. */
async function convertWithFfmpeg(
  webm: Blob,
  format: TimelapseFormat,
  onProgress?: (ratio: number) => void,
): Promise<Blob> {
  const { FFmpeg } = await import("@ffmpeg/ffmpeg");
  const { fetchFile, toBlobURL } = await import("@ffmpeg/util");
  const ffmpeg = new FFmpeg();
  ffmpeg.on("progress", ({ progress }) => {
    onProgress?.(Math.min(1, Math.max(0, progress)));
  });
  const base = "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm";
  await ffmpeg.load({
    coreURL: await toBlobURL(`${base}/ffmpeg-core.js`, "text/javascript"),
    wasmURL: await toBlobURL(`${base}/ffmpeg-core.wasm`, "application/wasm"),
  });
  await ffmpeg.writeFile("input.webm", await fetchFile(webm));
  const args = ffmpegConvertArgs(format);
  const code = await ffmpeg.exec(args);
  if (code !== 0) throw new Error("视频转码失败");
  const info = formatInfo(format);
  const outName = `output.${info.extension}`;
  const data = await ffmpeg.readFile(outName);
  if (typeof data === "string") {
    return new Blob([data], { type: info.mime });
  }
  // Copy into a fresh ArrayBuffer-backed view for BlobPart typing across TS libs.
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  return new Blob([copy], { type: info.mime });
}

/** Picks a WebM mime type the browser can record. */
function pickWebmMime(): string | undefined {
  const candidates = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"];
  for (const type of candidates) {
    if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(type)) return type;
  }
  return undefined;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}
