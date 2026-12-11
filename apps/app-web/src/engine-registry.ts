/**
 * Maps engine ids to factories without cross-importing engine packages into each other.
 */

import type { BrushEngineId, WebBrushEngine, WebBrushEngineOptions } from "@hcp/brush-api";
import { createStubBrushEngine } from "@hcp/brush-engine-stub";
import { createCoreBrushEngine } from "./engine/core-engine";

/**
 * Creates a brush engine by id. The default path does not import the ink vendor.
 */
export async function createEngineById(
  id: BrushEngineId,
  options: WebBrushEngineOptions,
): Promise<WebBrushEngine> {
  if (id === "stub") return createStubBrushEngine(options);
  if (id === "ink") {
    const { createInkBrushEngine } = await import("@hcp/brush-engine-ink");
    return createInkBrushEngine(options);
  }
  return createCoreBrushEngine(options);
}

/**
 * Reads `?engine=core|ink|stub`. Missing or unknown values use the Rust core.
 */
export function engineIdFromLocation(search = window.location.search): BrushEngineId {
  const value = new URLSearchParams(search).get("engine");
  if (value === "ink" || value === "stub") return value;
  return "core";
}
