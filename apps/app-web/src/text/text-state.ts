// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Editable text layer metadata persisted alongside the canvas raster cache.
 */

export type TextAlign = "left" | "center" | "right";

export type TextLayerMeta = {
  text: string;
  fontId: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  italic: boolean;
  underline: boolean;
  align: TextAlign;
  lineHeight: number;
  letterSpacing: number;
  color: string;
  strokeColor: string;
  strokeWidth: number;
  shadowEnabled: boolean;
  x: number;
  y: number;
  width: number;
  rotation: number;
};

/** Creates default styling for a newly placed text box centered on the canvas. */
export function createDefaultTextMeta(docWidth: number, docHeight: number, color = "#000000"): TextLayerMeta {
  return {
    text: "双击输入文字",
    fontId: "system",
    fontFamily: "system-ui, -apple-system, sans-serif",
    fontSize: Math.max(24, Math.round(Math.min(docWidth, docHeight) * 0.06)),
    fontWeight: 400,
    italic: false,
    underline: false,
    align: "left",
    lineHeight: 1.3,
    letterSpacing: 0,
    color,
    strokeColor: "#ffffff",
    strokeWidth: 0,
    shadowEnabled: false,
    x: docWidth * 0.5,
    y: docHeight * 0.5,
    width: Math.max(200, docWidth * 0.6),
    rotation: 0,
  };
}
