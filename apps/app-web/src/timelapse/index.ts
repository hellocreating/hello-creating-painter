// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Timelapse export: build frames from `.hcpcan`, encode to webm/mp4/mov.
 */

export { buildTimelapseFrames, type TimelapseFrameBuildResult } from "./build-frames";
export { encodeTimelapseVideo } from "./encode-video";
export { openTimelapseExportDialog, type TimelapseExportSettings } from "./export-dialog";
export { openTimelapseProgressDialog, type TimelapseProgressHandle } from "./progress-dialog";
export {
  countReplayableStrokes,
  runTimelapseExport,
  type RunTimelapseExportResult,
} from "./export";
export {
  TIMELAPSE_FORMATS,
  formatInfo,
  type TimelapseFormat,
  type TimelapseFormatInfo,
} from "./formats";
export {
  formatDurationPreview,
  formatRatePreview,
  resolveTiming,
  sampleFrameIndexes,
  type TimingMode,
  type TimingResolved,
} from "./timing";
