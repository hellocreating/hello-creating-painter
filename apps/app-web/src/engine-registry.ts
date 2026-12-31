// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Maps engine ids to factories without cross-importing engine packages into each other.
 */

import type { BrushEngineId, WebBrushEngine, WebBrushEngineOptions } from "@hcp/brush-api";
import { createStubBrushEngine } from "@hcp/brush-engine-stub";
import { createCoreBrushEngine } from "./engine/core-engine";
import { createNativeBrushEngine } from "./engine/native-engine";
import { platformHost } from "./platform-host";

/**
 * Creates a brush engine by id. `core` is the only product path; `stub` stays
 * as a deliberate fallback for engine-swap testing.
 */
export async function createEngineById(
  id: BrushEngineId,
  options: WebBrushEngineOptions,
): Promise<WebBrushEngine> {
  if (id === "stub") return createStubBrushEngine(options);
  if (platformHost.hasNativeCanvas()) return createNativeBrushEngine(options);
  return createCoreBrushEngine(options);
}

/**
 * Reads `?engine=core|stub`. Missing or unknown values use the Rust core.
 */
export function engineIdFromLocation(search = window.location.search): BrushEngineId {
  const value = new URLSearchParams(search).get("engine");
  if (value === "stub") return value;
  return "core";
}
