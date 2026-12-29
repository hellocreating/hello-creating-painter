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
import type { AnimationEngine, TimelineMarker } from "./animation-state";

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
  /** Longest edge requested from `frameThumbAt` fallback. */
  maxSize: number;
  format: AnimationExportFormat;
  /** Base filename without extension. */
  baseName: string;
  /** Optional inclusive 0-based export span (defaults to `0..frameCount-1`). */
  startFrame?: number;
  endFrame?: number;
  /** PNG sequence ZIP: omit paper & bottom static background layer. */
  transparentBackground?: boolean;
  /** Timeline markers for optional `markers.json` export. */
  markers?: TimelineMarker[];
  includeMarkersJson?: boolean;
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

/** Converts packed `[width: u32, height: u32, rgba...]` bytes into PNG bytes via canvas. */
async function packedRgbaToPngBytes(packed: Uint8Array): Promise<Uint8Array> {
  if (packed.length < 8) throw new Error("帧像素数据为空");
  const view = new DataView(packed.buffer, packed.byteOffset, packed.byteLength);
  const width = view.getUint32(0, true);
  const height = view.getUint32(4, true);
  const rgba = packed.subarray(8, 8 + width * height * 4);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d context unavailable");
  const image = new ImageData(width, height);
  image.data.set(rgba);
  ctx.putImageData(image, 0, 0);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((out) => (out ? resolve(out) : reject(new Error("PNG 编码失败"))), "image/png");
  });
  return new Uint8Array(await blob.arrayBuffer());
}

/** Captures composited animation frames within `startFrame..=endFrame` as real PNG bytes. */
async function collectPngFrames(
  engine: AnimationEngine,
  startFrame: number,
  endFrame: number,
  maxSize: number,
  transparent: boolean,
  onProgress?: (label: string, ratio: number) => void,
): Promise<Uint8Array[]> {
  const frames: Uint8Array[] = [];
  const total = Math.max(1, endFrame - startFrame + 1);
  for (let frame = startFrame; frame <= endFrame; frame += 1) {
    const bytes = engine.exportFramePngAt
      ? await engine.exportFramePngAt(frame, transparent)
      : await packedRgbaToPngBytes(await engine.frameThumbAt(frame, maxSize));
    frames.push(bytes);
    const done = frame - startFrame + 1;
    onProgress?.(`渲染帧 ${done}/${total}`, done / total);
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

/** Exports an animation document as GIF, MP4, or a ZIP of numbered PNG frames (with optional transparent bg & markers.json). */
export async function exportAnimationFile(options: AnimationExportOptions): Promise<void> {
  const {
    engine,
    frameCount,
    fps,
    maxSize,
    format,
    baseName,
    audio,
    markers,
    includeMarkersJson,
    onProgress,
  } = options;
  if (frameCount <= 0) throw new Error("没有可导出的动画帧");

  const startFrame = Math.max(0, Math.min(frameCount - 1, options.startFrame ?? 0));
  const endFrame = Math.max(startFrame, Math.min(frameCount - 1, options.endFrame ?? frameCount - 1));
  const transparent = format === "png-zip" && Boolean(options.transparentBackground);
  const pngFrames = await collectPngFrames(engine, startFrame, endFrame, maxSize, transparent, onProgress);

  if (format === "png-zip") {
    onProgress?.("打包序列帧 ZIP…", 0.9);
    const files: Array<{ name: string; data: Uint8Array }> = pngFrames.map((data, index) => ({
      name: `frame-${String(index + 1).padStart(4, "0")}.png`,
      data,
    }));
    if (includeMarkersJson && markers && markers.length > 0) {
      const safeFps = Math.max(1, Math.min(60, Math.round(fps || 12)));
      const inRange = markers
        .filter((m) => m.frame >= startFrame && m.frame <= endFrame)
        .map((m) => ({
          id: m.id,
          frame: m.frame - startFrame,
          documentFrame: m.frame,
          timeMs: Math.round(((m.frame - startFrame) * 1000) / safeFps),
          label: m.label,
          color: m.color,
        }));
      const payload = JSON.stringify(
        { fps: safeFps, startFrame, endFrame, frameCount: pngFrames.length, markers: inRange },
        null,
        2,
      );
      files.push({ name: "markers.json", data: new TextEncoder().encode(payload) });
    }
    const blob = buildStoreZip(files);
    await saveBlobAs(blob, `${baseName}-frames.zip`, {
      description: "PNG 序列帧 ZIP",
      mime: "application/zip",
      extension: ".zip",
    });
    return;
  }

  // Shift audio offset when exporting a mid-timeline Tag range so audio aligns with segment frame 0.
  const safeFps = Math.max(1, Math.min(60, Math.round(fps || 12)));
  const alignedAudio =
    audio && startFrame > 0
      ? { ...audio, offsetMs: audio.offsetMs - Math.round((startFrame * 1000) / safeFps) }
      : audio;

  const blob = await encodeWithFfmpeg(pngFrames, fps, format, alignedAudio, onProgress);
  const ext = format === "gif" ? ".gif" : ".mp4";
  const mime = format === "gif" ? "image/gif" : "video/mp4";
  await saveBlobAs(blob, `${baseName}${ext}`, {
    description: format === "gif" ? "GIF 动图" : "MP4 视频",
    mime,
    extension: ext,
  });
}
