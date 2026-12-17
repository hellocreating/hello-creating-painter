// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Loads the Emscripten build of libmypaint and feeds it one stroke.
 * The layer bytes live in the module heap. Dirty rectangles go back to wasm.
 */

import createHcpMyPaint, { type HcpMyPaintModule } from "./hcp-mypaint.js";

export interface MyPaintStroke {
  /** Module heap, kept for the life of the page. */
  readonly module: HcpMyPaintModule;
  /**
   * Paints one sample into `pixels` and reports the stroke's dirty rectangle.
   * `x` and `y` are document pixels. `dtime` is seconds. Tilt is -1..1.
   * `red`, `green`, and `blue` are straight sRGB in 0..1.
   */
  stroke(
    pixels: number,
    width: number,
    height: number,
    phase: number,
    x: number,
    y: number,
    pressure: number,
    xtilt: number,
    ytilt: number,
    red: number,
    green: number,
    blue: number,
    dtime: number,
  ): { x: number; y: number; width: number; height: number };
}

/** Starts the brush module. Call this before the first dab. */
export async function loadMyPaint(): Promise<MyPaintStroke> {
  const module = await createHcpMyPaint();
  const stroke = module.cwrap("hcp_mp_stroke", "number", [
    "number",
    "number",
    "number",
    "number",
    "number",
    "number",
    "number",
    "number",
    "number",
    "number",
    "number",
    "number",
    "number",
    "number",
    "number",
    "number",
    "number",
  ]);
  const dirty = module._malloc(16);
  return {
    module,
    stroke(pixels, width, height, phase, x, y, pressure, xtilt, ytilt, red, green, blue, dtime) {
      stroke(
        pixels,
        width,
        height,
        phase,
        x,
        y,
        pressure,
        xtilt,
        ytilt,
        red,
        green,
        blue,
        dtime,
        dirty,
        dirty + 4,
        dirty + 8,
        dirty + 12,
      );
      const base = dirty >> 2;
      const heap = module.HEAP32;
      return {
        x: heap[base] ?? 0,
        y: heap[base + 1] ?? 0,
        width: heap[base + 2] ?? 0,
        height: heap[base + 3] ?? 0,
      };
    },
  };
}
