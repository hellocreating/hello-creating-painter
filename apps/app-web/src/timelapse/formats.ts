// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Timelapse export container choices and ffmpeg remux arguments.
 */

export type TimelapseFormat = "webm" | "mp4" | "mov";

export type TimelapseFormatInfo = {
  id: TimelapseFormat;
  label: string;
  extension: string;
  mime: string;
};

/** Formats offered in the export dialog. */
export const TIMELAPSE_FORMATS: TimelapseFormatInfo[] = [
  { id: "webm", label: "WebM", extension: "webm", mime: "video/webm" },
  { id: "mp4", label: "MP4", extension: "mp4", mime: "video/mp4" },
  { id: "mov", label: "MOV", extension: "mov", mime: "video/quicktime" },
];

/** Looks up format metadata; unknown ids fall back to WebM. */
export function formatInfo(id: string): TimelapseFormatInfo {
  return TIMELAPSE_FORMATS.find((row) => row.id === id) ?? TIMELAPSE_FORMATS[0]!;
}

/**
 * ffmpeg args that remux/transcode a WebM input into the requested container.
 * Input is always `input.webm`; output name is `output.<ext>`.
 */
export function ffmpegConvertArgs(format: TimelapseFormat): string[] {
  if (format === "webm") {
    return ["-i", "input.webm", "-c", "copy", "output.webm"];
  }
  // H.264 + AAC-less video; mov and mp4 share the same encode, different muxer.
  const out = format === "mov" ? "output.mov" : "output.mp4";
  return [
    "-i",
    "input.webm",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    "-an",
    out,
  ];
}
