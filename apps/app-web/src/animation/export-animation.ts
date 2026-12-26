// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Client-side animation export (GIF, MP4, PNG sequence ZIP).
 *
 * Captures composited frames via `engine.frameThumbAt` (onion skin is view-only
 * and never baked into exported bytes). MP4/GIF lazily load `@ffmpeg/ffmpeg`
 * using the same CDN core as timelapse export; PNG sequence uses a tiny
 * zero-dependency STORE ZIP builder.
 */

import { saveBlobAs } from "../util/download";
import type { AnimationEngine } from "./animation-state";

export type AnimationExportFormat = "gif" | "mp4" | "png-zip";

export type AnimationExportAudio = {
  bytes: Uint8Array;
  fileName: string;
  offsetMs: number;
  volume: number;
};

export type AnimationExportOptions = {
  engine: AnimationEngine;
  frameCount: number;
  fps: number;
  /** Longest edge requested from `frameThumbAt`. */
  maxSize: number;
  format: AnimationExportFormat;
  /** Base filename without extension. */
  baseName: string;
  /** Optional reference audio track to mux into MP4 (ignored for GIF / PNG ZIP). */
  audio?: AnimationExportAudio | null;
  onProgress?: (label: string, ratio: number) => void;
};

const FFMPEG_CORE_BASE = "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm";

/** Builds the CRC-32 lookup table used by ZIP headers. */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

/** Computes standard IEEE CRC-32 for one byte slice. */
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Packs named PNG byte buffers into an uncompressed (STORE) ZIP blob. */
function buildStoreZip(files: Array<{ name: string; data: Uint8Array }>): Blob {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const sum = crc32(file.data);
    const size = file.data.byteLength;

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, sum, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, sum, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);

    localParts.push(local, file.data);
    centralParts.push(central);
    offset += local.byteLength + file.data.byteLength;
  }

  let centralSize = 0;
  for (const part of centralParts) centralSize += part.byteLength;
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  return new Blob([...localParts, ...centralParts, end] as BlobPart[], { type: "application/zip" });
}

/** Captures every composited animation frame as PNG bytes. */
async function collectPngFrames(
  engine: AnimationEngine,
  frameCount: number,
  maxSize: number,
  onProgress?: (label: string, ratio: number) => void,
): Promise<Uint8Array[]> {
  const frames: Uint8Array[] = [];
  for (let i = 0; i < frameCount; i += 1) {
    const bytes = await engine.frameThumbAt(i, maxSize);
    frames.push(bytes);
    onProgress?.(`渲染帧 ${i + 1}/${frameCount}`, (i + 1) / Math.max(1, frameCount));
  }
  return frames;
}

/** Encodes a PNG frame list into GIF or MP4 via lazily loaded ffmpeg.wasm (with optional MP4 audio mux). */
async function encodeWithFfmpeg(
  pngFrames: Uint8Array[],
  fps: number,
  format: "gif" | "mp4",
  audio?: AnimationExportAudio | null,
  onProgress?: (label: string, ratio: number) => void,
): Promise<Blob> {
  const { FFmpeg } = await import("@ffmpeg/ffmpeg");
  const { toBlobURL } = await import("@ffmpeg/util");
  const ffmpeg = new FFmpeg();
  ffmpeg.on("progress", ({ progress }) => {
    onProgress?.(
      format === "gif" ? "生成 GIF 动图…" : "编码 MP4 视频…",
      Math.min(1, Math.max(0, progress)),
    );
  });
  onProgress?.("加载编码器…", 0);
  await ffmpeg.load({
    coreURL: await toBlobURL(`${FFMPEG_CORE_BASE}/ffmpeg-core.js`, "text/javascript"),
    wasmURL: await toBlobURL(`${FFMPEG_CORE_BASE}/ffmpeg-core.wasm`, "application/wasm"),
  });

  for (let i = 0; i < pngFrames.length; i += 1) {
    const name = `f_${String(i + 1).padStart(4, "0")}.png`;
    await ffmpeg.writeFile(name, pngFrames[i]!);
  }

  let audioFileName = "";
  if (format === "mp4" && audio && audio.bytes.length > 0) {
    const ext = audio.fileName.match(/\.([a-zA-Z0-9]{1,8})$/)?.[1]?.toLowerCase() || "mp3";
    audioFileName = `ref_audio.${ext}`;
    await ffmpeg.writeFile(audioFileName, audio.bytes);
  }

  const safeFps = String(Math.max(1, Math.min(60, Math.round(fps || 12))));
  const outName = format === "gif" ? "output.gif" : "output.mp4";
  let args: string[];
  if (format === "gif") {
    args = [
      "-framerate",
      safeFps,
      "-i",
      "f_%04d.png",
      "-vf",
      "split[s0][s1];[s0]palettegen=reserve_transparent=on[p];[s1][p]paletteuse",
      "-loop",
      "0",
      outName,
    ];
  } else if (audioFileName && audio) {
    const audioInputArgs: string[] = [];
    if (audio.offsetMs < 0) {
      // Negative offset skips the audio intro by |offsetMs|.
      audioInputArgs.push("-ss", (Math.abs(audio.offsetMs) / 1000).toFixed(3));
    } else if (audio.offsetMs > 0) {
      // Positive offset delays audio start relative to frame 0.
      audioInputArgs.push("-itsoffset", (audio.offsetMs / 1000).toFixed(3));
    }
    audioInputArgs.push("-i", audioFileName);

    const vol = Math.max(0, Math.min(1, audio.volume ?? 1));
    const audioFilterArgs = vol < 0.99 ? ["-af", `volume=${vol.toFixed(3)}`] : [];
    args = [
      "-framerate",
      safeFps,
      "-i",
      "f_%04d.png",
      ...audioInputArgs,
      "-map",
      "0:v:0",
      "-map",
      "1:a:0",
      "-vf",
      "pad=ceil(iw/2)*2:ceil(ih/2)*2",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      ...audioFilterArgs,
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-shortest",
      "-movflags",
      "+faststart",
      outName,
    ];
  } else {
    args = [
      "-framerate",
      safeFps,
      "-i",
      "f_%04d.png",
      "-vf",
      "pad=ceil(iw/2)*2:ceil(ih/2)*2",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      outName,
    ];
  }

  const code = await ffmpeg.exec(args);
  if (code !== 0) throw new Error(format === "gif" ? "GIF 编码失败" : "MP4 编码失败");
  const raw = await ffmpeg.readFile(outName);
  const mime = format === "gif" ? "image/gif" : "video/mp4";
  if (typeof raw === "string") return new Blob([raw], { type: mime });
  const copy = new Uint8Array(raw.byteLength);
  copy.set(raw);
  return new Blob([copy], { type: mime });
}

/** Exports an animation document as GIF, MP4, or a ZIP of numbered PNG frames. */
export async function exportAnimationFile(options: AnimationExportOptions): Promise<void> {
  const { engine, frameCount, fps, maxSize, format, baseName, audio, onProgress } = options;
  if (frameCount <= 0) throw new Error("没有可导出的动画帧");

  const pngFrames = await collectPngFrames(engine, frameCount, maxSize, onProgress);

  if (format === "png-zip") {
    onProgress?.("打包序列帧 ZIP…", 0.9);
    const files = pngFrames.map((data, index) => ({
      name: `frame-${String(index + 1).padStart(4, "0")}.png`,
      data,
    }));
    const blob = buildStoreZip(files);
    await saveBlobAs(blob, `${baseName}-frames.zip`, {
      description: "PNG 序列帧 ZIP",
      mime: "application/zip",
      extension: ".zip",
    });
    return;
  }

  const blob = await encodeWithFfmpeg(pngFrames, fps, format, audio, onProgress);
  const ext = format === "gif" ? ".gif" : ".mp4";
  const mime = format === "gif" ? "image/gif" : "video/mp4";
  await saveBlobAs(blob, `${baseName}${ext}`, {
    description: format === "gif" ? "GIF 动图" : "MP4 视频",
    mime,
    extension: ext,
  });
}
