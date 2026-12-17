// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * End-to-end timelapse: history lines → frames → subsample → video blob.
 */

import type { HcpcanHistoryLine } from "@hcp/gallery";
import { buildTimelapseFrames } from "./build-frames";
import { encodeTimelapseVideo } from "./encode-video";
import { formatInfo, type TimelapseFormat } from "./formats";
import { resolveTiming, sampleFrameIndexes, type TimingMode } from "./timing";

export type RunTimelapseExportOptions = {
  lines: HcpcanHistoryLine[];
  width: number;
  height: number;
  background: string;
  frameCount: number;
  mode: TimingMode;
  rate: number;
  duration: number;
  format: TimelapseFormat;
  onProgress?: (message: string, ratio: number) => void;
};

export type RunTimelapseExportResult = {
  blob: Blob;
  fileName: string;
  /** Frames after subsample. */
  frameCount: number;
  skipped: number;
};

/**
 * Counts history lines that look like replayable strokes (timelapse + samples).
 * Used as the dialog upper bound before a full offline replay.
 */
export function countReplayableStrokes(lines: HcpcanHistoryLine[]): number {
  let count = 0;
  for (const line of lines) {
    if (!line.timelapse || line.kind !== "stroke") continue;
    const payload = line.payload as { samples?: unknown };
    if (!Array.isArray(payload.samples) || payload.samples.length === 0) continue;
    count += 1;
  }
  return count;
}

/**
 * Builds, samples, and encodes a timelapse video from `.hcpcan` history lines.
 */
export async function runTimelapseExport(
  options: RunTimelapseExportOptions,
): Promise<RunTimelapseExportResult> {
  const { lines, width, height, background, format, onProgress } = options;
  // Overall progress: replay 0–50%, record 50–85% (webm to 100%), convert 85–100%.
  const needsConvert = format !== "webm";
  onProgress?.("回放笔画…", 0);
  const built = await buildTimelapseFrames({
    width,
    height,
    background,
    lines,
    onProgress: (done, total) => {
      const local = total ? done / total : 1;
      onProgress?.(`回放笔画 ${done}/${total}`, local * 0.5);
    },
  });
  if (!built.frames.length) {
    throw new Error("没有可回放的笔画，无法生成延时摄影");
  }

  const sourceCount = built.frames.length;
  const frameCount = Math.min(Math.max(1, Math.floor(options.frameCount)), sourceCount);
  const timing = resolveTiming({
    mode: options.mode,
    frameCount,
    rate: options.rate,
    duration: options.duration,
  });
  const indexes = sampleFrameIndexes(sourceCount, frameCount);
  const sampled = indexes.map((index) => built.frames[index]!);

  onProgress?.("录制视频…", 0.5);
  const blob = await encodeTimelapseVideo({
    frames: sampled,
    rate: timing.rate,
    format,
    onProgress: (phase, ratio) => {
      if (phase === "record") {
        const end = needsConvert ? 0.85 : 1;
        onProgress?.("录制 WebM…", 0.5 + ratio * (end - 0.5));
        return;
      }
      onProgress?.("转码…", 0.85 + ratio * 0.15);
    },
  });

  for (const frame of built.frames) {
    frame.width = 0;
    frame.height = 0;
  }

  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
  const info = formatInfo(format);
  return {
    blob,
    fileName: `hcp-timelapse-${stamp}.${info.extension}`,
    frameCount: sampled.length,
    skipped: built.skipped,
  };
}
