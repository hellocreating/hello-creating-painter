// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/** Emscripten module built from libmypaint v1.6.1 and json-c. */
export interface HcpMyPaintModule {
  /** Looks up an exported C function. Pointers and numbers are both `number`. */
  cwrap(name: string, returnType: string | null, argTypes: string[]): (...args: number[]) => number;
  /** Allocates bytes inside the module heap. */
  _malloc(bytes: number): number;
  /** Releases a pointer from `_malloc`. */
  _free(ptr: number): void;
  /** Straight-RGBA bytes of the layer buffer. */
  HEAPU8: Uint8Array;
  /** Dirty-rectangle integers written by `hcp_mp_stroke`. */
  HEAP32: Int32Array;
}

/** Loads the brush module. The factory name matches `-sEXPORT_NAME`. */
export default function createHcpMyPaint(): Promise<HcpMyPaintModule>;
