/**
 * Maps engine ids to factories without cross-importing engine packages into each other.
 */

import type { BrushEngineId, WebBrushEngine, WebBrushEngineOptions } from "@hcp/brush-api";
import { createInkBrushEngine } from "@hcp/brush-engine-ink";
import { createStubBrushEngine } from "@hcp/brush-engine-stub";

/**
 * Creates a brush engine by id for the still Web shell.
 */
export async function createEngineById(
  id: BrushEngineId,
  options: WebBrushEngineOptions,
): Promise<WebBrushEngine> {
  if (id === "stub") return createStubBrushEngine(options);
  return createInkBrushEngine(options);
}

/**
 * Reads the preferred engine from the URL (?engine=stub|ink), defaulting to ink.
 */
export function engineIdFromLocation(search = window.location.search): BrushEngineId {
  const value = new URLSearchParams(search).get("engine");
  return value === "stub" ? "stub" : "ink";
}
