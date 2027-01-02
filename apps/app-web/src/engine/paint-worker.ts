// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Dedicated worker that owns the painting `hcp-wasm` Session.
 * The UI thread only posts samples and blits dirty RGBA — dab work stays off-main.
 */

import init, {
  core_dirty_rects,
  core_document_export,
  core_document_export_draft,
  core_document_import,
  core_export_psd,
  core_export_composite,
  core_export_frame_at,
  core_export_frame_at_transparent,
  core_frame,
  core_frame_rect,
  core_frame_thumb,
  core_last_dirty,
  core_selection_info,
  core_selection_all,
  core_selection_outline,
  core_set_brush,
  core_set_feel,
  core_set_ink_wetness,
  core_set_tolerance,
  core_set_sample_all_layers,
  core_set_selection_mode,
  core_set_view_rotation,
  core_update_open_shape_style,
  core_layer,
  core_plugin_doc,
  core_layer_rgba,
  core_layer_thumb,
  core_load_rgba,
  core_open,
  core_open_animation,
  core_open_painting,
  core_animation,
  core_frame_thumb_at,
  core_cel_thumb_at,
  core_paper_alpha,
  core_paper_hex,
  core_picked,
  core_redo,
  core_selection_clear,
  core_selection_clipboard,
  core_selection_copy,
  core_selection_cut,
  core_selection_invert,
  core_selection_mask,
  core_selection_paste,
  core_selection_polygon,
  core_stroke,
  core_stroke_batch,
  core_quick_shape_hold,
  core_quick_shape_drag,
  core_quick_shape_cancel,
  core_quick_shape_commit,
  core_quick_shape_perfect,
  core_quick_shape_snapshot,
  core_quick_shape_apply,
  core_undo,
  core_undo_label,
  core_history_state,
  core_bump_next_rev,
  core_peek_spill_chunk,
  core_confirm_spill_chunk,
  core_restore_spill_chunk,
  file_hcpcan_read_document_bytes,
  view_command,
} from "../../../../packages/gallery/src/wasm/hcp_wasm.js";

export type WorkerRequest =
  | { id: number; op: "init"; wasmUrl: string }
  | { id: number; op: "open"; width: number; height: number; red: number; green: number; blue: number; painting?: boolean; animation?: boolean }
  | {
      id: number;
      op: "stroke";
      phase: number;
      x: number;
      y: number;
      pressure: number;
      diameter: number;
      rgba: [number, number, number, number];
      /** Gradient end; defaults to `rgba` when omitted. */
      rgba2?: [number, number, number, number];
      erase: boolean;
      tool: number;
      filled: boolean;
      dtime: number;
      xtilt: number;
      ytilt: number;
    }
  | { id: number; op: "quickShapeHold"; snapAngle: boolean; perfect: boolean }
  | { id: number; op: "quickShapeDrag"; x: number; y: number; snapAngle: boolean; magnet15: boolean }
  | { id: number; op: "quickShapeCancel" }
  | { id: number; op: "quickShapeCommit" }
  | { id: number; op: "quickShapePerfect" }
  | { id: number; op: "quickShapeSnapshot" }
  | { id: number; op: "quickShapeApply"; command: string }
  | { id: number; op: "setViewRotation"; rotationRad: number }
  | {
      id: number;
      op: "updateOpenShapeStyle";
      diameter: number;
      rgba: [number, number, number, number];
      filled: boolean;
    }
  | {
      id: number;
      op: "strokeBatch";
      phases: Uint8Array;
      coords: Float32Array;
      colors: Uint8Array;
      tools: Uint8Array;
      flags: Uint8Array;
    }
  | { id: number; op: "lastDirty" }
  | { id: number; op: "frame" }
  | { id: number; op: "frameRect"; x: number; y: number; width: number; height: number }
  | { id: number; op: "frameThumb"; maxSize: number }
  | { id: number; op: "frameTiles"; rects: number[] }
  | { id: number; op: "layer"; command: string }
  | { id: number; op: "pluginDoc"; command: string }
  | { id: number; op: "animation"; command: string }
  | { id: number; op: "frameThumbAt"; frame: number; maxSize: number }
  | { id: number; op: "celThumbAt"; idKey: string; frame: number; maxSize: number }
  | { id: number; op: "undo" }
  | { id: number; op: "redo" }
  | { id: number; op: "undoLabel" }
  | { id: number; op: "pick"; x: number; y: number }
  | { id: number; op: "picked" }
  | { id: number; op: "paperHex" }
  | { id: number; op: "paperAlpha" }
  | { id: number; op: "documentExport" }
  | { id: number; op: "documentImport"; bytes: Uint8Array }
  | { id: number; op: "documentImportHcpcan"; zipBytes: Uint8Array }
  | { id: number; op: "loadRgba"; bytes: Uint8Array }
  | { id: number; op: "layerRgba"; idKey: string }
  | { id: number; op: "layerThumb"; idKey: string; maxSize: number }
  | { id: number; op: "selectionInfo" }
  | { id: number; op: "selectionMask" }
  | { id: number; op: "selectionOutline" }
  | { id: number; op: "selectionAll" }
  | { id: number; op: "selectionInvert" }
  | { id: number; op: "selectionClear" }
  | { id: number; op: "selectionCopy" }
  | { id: number; op: "selectionCut" }
  | { id: number; op: "selectionPaste" }
  | { id: number; op: "selectionClipboard" }
  | { id: number; op: "selectionPolygon"; points: string }
  | { id: number; op: "view"; state: string; command: string }
  | { id: number; op: "setBrush"; presetId: string }
  | {
      id: number;
      op: "setFeel";
      posSmoothing: number;
      pressureSmoothing: number;
      startTaper: number;
      endTaper: number;
    }
  | { id: number; op: "setInkWetness"; wetness: number }
  | { id: number; op: "setTolerance"; value: number }
  | { id: number; op: "setSampleAllLayers"; allLayers: boolean }
  | { id: number; op: "setSelectionMode"; mode: number }
  | { id: number; op: "history"; delta: number }
  | { id: number; op: "historyState" }
  | { id: number; op: "bumpNextRev"; minNext: number }
  | { id: number; op: "peekSpillChunk"; maxSteps: number }
  | { id: number; op: "confirmSpillChunk"; chunkId: number; stepCount: number; firstRev: number; lastRev: number }
  | { id: number; op: "restoreSpillChunk"; chunkId: number; bytes: Uint8Array }
  | { id: number; op: "exportPsd" }
  | { id: number; op: "exportComposite" }
  | { id: number; op: "exportFrameAt"; frame: number; transparent?: boolean }
  | { id: number; op: "documentExportDraft" };

export type WorkerResponse =
  | { id: number; ok: true; result?: unknown; transfer?: ArrayBuffer[] }
  | { id: number; ok: false; error: string };

/**
 * Flushes tiles and composites each dirty band.
 * One buffer so the main thread can blit every rectangle from a single transfer.
 * Selection JSON is fetched only when requested (select tools), avoiding per-batch
 * JSON string allocation & parsing during regular brush strokes.
 */
function presentDirty(includeSelection = false): { rects: number[]; pixels: Uint8Array; selection?: string } {
  const rects = Array.from(core_dirty_rects());
  if (rects.length === 4) {
    // Fast path for the common single dirty band: transfer directly without a second copy.
    const pixels = new Uint8Array(core_frame_rect(rects[0]!, rects[1]!, rects[2]!, rects[3]!));
    return includeSelection
      ? { rects, pixels, selection: core_selection_info() }
      : { rects, pixels };
  }
  const parts: Uint8Array[] = [];
  let total = 0;
  for (let i = 0; i + 3 < rects.length; i += 4) {
    const part = new Uint8Array(core_frame_rect(rects[i]!, rects[i + 1]!, rects[i + 2]!, rects[i + 3]!));
    parts.push(part);
    total += part.length;
  }
  const pixels = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    pixels.set(part, at);
    at += part.length;
  }
  return includeSelection
    ? { rects, pixels, selection: core_selection_info() }
    : { rects, pixels };
}

/** Composites multiple requested document tiles into one transferable buffer. */
function packTiles(rects: number[]): { rects: number[]; pixels: Uint8Array } {
  const packedRects: number[] = [];
  const parts: Uint8Array[] = [];
  let total = 0;
  for (let i = 0; i + 3 < rects.length; i += 4) {
    const x = rects[i]!;
    const y = rects[i + 1]!;
    const w = rects[i + 2]!;
    const h = rects[i + 3]!;
    const part = new Uint8Array(core_frame_rect(x, y, w, h));
    if (part.length !== w * h * 4) continue;
    packedRects.push(x, y, w, h);
    parts.push(part);
    total += part.length;
  }
  const pixels = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    pixels.set(part, at);
    at += part.length;
  }
  return { rects: packedRects, pixels };
}

/** The present buffer is a fresh ArrayBuffer. The DOM lib types it as ArrayBufferLike. */
function ownedBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer as ArrayBuffer;
}

/** Handles one RPC from the paint bridge. */
async function handle(msg: WorkerRequest): Promise<WorkerResponse> {
  try {
    switch (msg.op) {
      case "init":
        await init(msg.wasmUrl);
        return { id: msg.id, ok: true };
      case "open":
        return {
          id: msg.id,
          ok: true,
          result: msg.animation
            ? core_open_animation(msg.width, msg.height, msg.red, msg.green, msg.blue)
            : msg.painting
              ? core_open_painting(msg.width, msg.height, msg.red, msg.green, msg.blue)
              : core_open(msg.width, msg.height, msg.red, msg.green, msg.blue),
        };
      case "stroke": {
        const color2 = msg.rgba2 ?? msg.rgba;
        const painted = core_stroke(
          msg.phase,
          msg.x,
          msg.y,
          msg.pressure,
          msg.diameter,
          msg.rgba[0],
          msg.rgba[1],
          msg.rgba[2],
          msg.rgba[3],
          color2[0],
          color2[1],
          color2[2],
          color2[3],
          msg.erase,
          msg.tool,
          msg.filled,
          msg.dtime,
          msg.xtilt,
          msg.ytilt,
        );
        const isSelect = msg.tool === 7 || msg.tool === 8 || msg.tool === 9;
        const presented = presentDirty(isSelect);
        return {
          id: msg.id,
          ok: true,
          result: { painted, ...presented },
          transfer: [ownedBuffer(presented.pixels)],
        };
      }
      case "quickShapeHold": {
        const painted = core_quick_shape_hold(msg.snapAngle, msg.perfect);
        const presented = presentDirty(false);
        return {
          id: msg.id,
          ok: true,
          result: { painted, ...presented },
          transfer: [ownedBuffer(presented.pixels)],
        };
      }
      case "quickShapeDrag": {
        const painted = core_quick_shape_drag(msg.x, msg.y, msg.snapAngle, msg.magnet15);
        const presented = presentDirty(false);
        return {
          id: msg.id,
          ok: true,
          result: { painted, ...presented },
          transfer: [ownedBuffer(presented.pixels)],
        };
      }
      case "quickShapeCancel": {
        const painted = core_quick_shape_cancel();
        const presented = presentDirty(false);
        return {
          id: msg.id,
          ok: true,
          result: { painted, ...presented },
          transfer: [ownedBuffer(presented.pixels)],
        };
      }
      case "quickShapeCommit": {
        const committed = core_quick_shape_commit();
        return {
          id: msg.id,
          ok: true,
          result: {
            committed,
            undoLabel: core_undo_label(),
            historyState: core_history_state(),
          },
        };
      }
      case "setViewRotation": {
        return {
          id: msg.id,
          ok: true,
          result: core_set_view_rotation(msg.rotationRad),
        };
      }
      case "updateOpenShapeStyle": {
        const painted = core_update_open_shape_style(
          msg.diameter,
          msg.rgba[0],
          msg.rgba[1],
          msg.rgba[2],
          msg.rgba[3],
          msg.filled,
        );
        const presented = presentDirty(false);
        return {
          id: msg.id,
          ok: true,
          result: { painted, ...presented },
          transfer: [ownedBuffer(presented.pixels)],
        };
      }
      case "quickShapePerfect": {
        const painted = core_quick_shape_perfect();
        const presented = presentDirty(false);
        return {
          id: msg.id,
          ok: true,
          result: { painted, ...presented },
          transfer: [ownedBuffer(presented.pixels)],
        };
      }
      case "quickShapeSnapshot": {
        return { id: msg.id, ok: true, result: core_quick_shape_snapshot() };
      }
      case "quickShapeApply": {
        const painted = core_quick_shape_apply(msg.command);
        const presented = presentDirty(false);
        return {
          id: msg.id,
          ok: true,
          result: { painted, ...presented },
          transfer: [ownedBuffer(presented.pixels)],
        };
      }
      case "strokeBatch": {
        const painted = core_stroke_batch(msg.phases, msg.coords, msg.colors, msg.tools, msg.flags);
        const presented = presentDirty(false);
        let ended = false;
        for (let i = 0; i < msg.phases.length; i += 1) {
          if (msg.phases[i] === 2) {
            ended = true;
            break;
          }
        }
        const result = ended
          ? {
              painted,
              ...presented,
              undoLabel: core_undo_label(),
              historyState: core_history_state(),
            }
          : { painted, ...presented };
        return {
          id: msg.id,
          ok: true,
          result,
          transfer: [ownedBuffer(presented.pixels)],
        };
      }
      case "setBrush":
        return { id: msg.id, ok: true, result: core_set_brush(msg.presetId) };
      case "setFeel":
        return {
          id: msg.id,
          ok: true,
          result: core_set_feel(
            msg.posSmoothing,
            msg.pressureSmoothing,
            msg.startTaper,
            msg.endTaper,
          ),
        };
      case "setInkWetness":
        return {
          id: msg.id,
          ok: true,
          result: core_set_ink_wetness(msg.wetness),
        };
      case "setTolerance":
        return { id: msg.id, ok: true, result: core_set_tolerance(msg.value) };
      case "setSampleAllLayers":
        return { id: msg.id, ok: true, result: core_set_sample_all_layers(msg.allLayers) };
      case "historyState":
        return { id: msg.id, ok: true, result: core_history_state() };
      case "bumpNextRev":
        return { id: msg.id, ok: true, result: core_bump_next_rev(msg.minNext) };
      case "peekSpillChunk": {
        const copy = Uint8Array.from(core_peek_spill_chunk(msg.maxSteps));
        return { id: msg.id, ok: true, result: copy, transfer: [copy.buffer] };
      }
      case "confirmSpillChunk":
        return {
          id: msg.id,
          ok: true,
          result: core_confirm_spill_chunk(msg.chunkId, msg.stepCount, msg.firstRev, msg.lastRev),
        };
      case "restoreSpillChunk":
        return {
          id: msg.id,
          ok: true,
          result: core_restore_spill_chunk(msg.chunkId, msg.bytes),
        };
      case "history": {
        const prevSelection = core_selection_info();
        let moved = 0;
        if (msg.delta < 0) {
          while (moved > msg.delta && core_undo()) moved -= 1;
        } else if (msg.delta > 0) {
          while (moved < msg.delta && core_redo()) moved += 1;
        }
        if (!moved) {
          return { id: msg.id, ok: true, result: { moved: 0 } };
        }
        const presented = presentDirty(false);
        const selection = core_selection_info();
        let selectionActive = false;
        try {
          selectionActive = Boolean((JSON.parse(selection) as { active?: boolean }).active);
        } catch {
          selectionActive = false;
        }
        const transfer: ArrayBuffer[] = [ownedBuffer(presented.pixels)];
        let fullFrame: Uint8Array | undefined;
        // Fallback for older WASM binaries that do not record dirty rects on undo/redo.
        if (presented.rects.length === 0 && selection === prevSelection) {
          fullFrame = Uint8Array.from(core_frame());
          transfer.push(ownedBuffer(fullFrame));
        }
        let selectionOutline: string | undefined;
        if (selectionActive) {
          selectionOutline = core_selection_outline();
        }
        return {
          id: msg.id,
          ok: true,
          result: {
            moved,
            ...presented,
            fullFrame,
            layers: core_layer('{"op":"list"}'),
            undoLabel: core_undo_label(),
            historyState: core_history_state(),
            selection,
            selectionOutline,
          },
          transfer,
        };
      }
      case "exportPsd": {
        const copy = Uint8Array.from(core_export_psd());
        return { id: msg.id, ok: true, result: copy, transfer: [copy.buffer] };
      }
      case "exportComposite": {
        const copy = Uint8Array.from(core_export_composite());
        return { id: msg.id, ok: true, result: copy, transfer: [copy.buffer] };
      }
      case "exportFrameAt": {
        const copy = Uint8Array.from(
          msg.transparent ? core_export_frame_at_transparent(msg.frame) : core_export_frame_at(msg.frame),
        );
        return { id: msg.id, ok: true, result: copy, transfer: [copy.buffer] };
      }
      case "documentExportDraft": {
        const copy = Uint8Array.from(core_document_export_draft());
        return { id: msg.id, ok: true, result: copy, transfer: [copy.buffer] };
      }
      case "lastDirty": {
        const dirty = core_last_dirty();
        return { id: msg.id, ok: true, result: dirty };
      }
      case "frame": {
        const copy = Uint8Array.from(core_frame());
        return { id: msg.id, ok: true, result: copy, transfer: [copy.buffer] };
      }
      case "frameRect": {
        const copy = Uint8Array.from(core_frame_rect(msg.x, msg.y, msg.width, msg.height));
        return { id: msg.id, ok: true, result: copy, transfer: [copy.buffer] };
      }
      case "frameThumb": {
        const copy = Uint8Array.from(core_frame_thumb(msg.maxSize));
        return { id: msg.id, ok: true, result: copy, transfer: [copy.buffer] };
      }
      case "frameTiles": {
        const packed = packTiles(msg.rects);
        return {
          id: msg.id,
          ok: true,
          result: packed,
          transfer: [ownedBuffer(packed.pixels)],
        };
      }
      case "layer":
        return { id: msg.id, ok: true, result: core_layer(msg.command) };
      case "pluginDoc": {
        // Plugin transactions, plugin data, and plugin strokes: return dirty pixels
        // in the same RPC so the host can blit incrementally without pulling a full frame.
        const json = core_plugin_doc(msg.command);
        const presented = presentDirty(false);
        const transfer = presented.rects.length > 0 ? [ownedBuffer(presented.pixels)] : undefined;
        return { id: msg.id, ok: true, result: { json, ...presented }, transfer };
      }
      case "animation":
        return { id: msg.id, ok: true, result: core_animation(msg.command) };
      case "frameThumbAt": {
        const copy = Uint8Array.from(core_frame_thumb_at(msg.frame, msg.maxSize));
        return { id: msg.id, ok: true, result: copy, transfer: [copy.buffer] };
      }
      case "celThumbAt": {
        const copy = Uint8Array.from(core_cel_thumb_at(msg.idKey, msg.frame, msg.maxSize));
        return { id: msg.id, ok: true, result: copy, transfer: [copy.buffer] };
      }
      case "undo":
        return { id: msg.id, ok: true, result: core_undo() };
      case "redo":
        return { id: msg.id, ok: true, result: core_redo() };
      case "undoLabel":
        return { id: msg.id, ok: true, result: core_undo_label() };
      case "pick": {
        core_stroke(0, msg.x, msg.y, 0.5, 1, 0, 0, 0, 255, 0, 0, 0, 255, false, 6, false, 0, 0, 0);
        return { id: msg.id, ok: true, result: core_picked() };
      }
      case "picked":
        return { id: msg.id, ok: true, result: core_picked() };
      case "paperHex":
        return { id: msg.id, ok: true, result: core_paper_hex() };
      case "paperAlpha":
        return { id: msg.id, ok: true, result: core_paper_alpha() };
      case "documentExport": {
        const copy = Uint8Array.from(core_document_export());
        return { id: msg.id, ok: true, result: copy, transfer: [copy.buffer] };
      }
      case "documentImport":
        return { id: msg.id, ok: true, result: core_document_import(msg.bytes) };
      case "documentImportHcpcan": {
        const hcpd = file_hcpcan_read_document_bytes(msg.zipBytes);
        if (!hcpd.length) {
          return { id: msg.id, ok: false, error: "工程包缺少文档快照" };
        }
        let width = 0;
        let height = 0;
        if (hcpd.byteLength >= 13) {
          const view = new DataView(hcpd.buffer, hcpd.byteOffset, hcpd.byteLength);
          width = view.getUint32(5, true);
          height = view.getUint32(9, true);
        }
        const ok = core_document_import(hcpd);
        return { id: msg.id, ok: true, result: { ok, width, height } };
      }
      case "loadRgba":
        return { id: msg.id, ok: true, result: core_load_rgba(msg.bytes) };
      case "layerRgba": {
        const copy = Uint8Array.from(core_layer_rgba(msg.idKey));
        return { id: msg.id, ok: true, result: copy, transfer: [copy.buffer] };
      }
      case "layerThumb": {
        const copy = Uint8Array.from(core_layer_thumb(msg.idKey, msg.maxSize));
        return { id: msg.id, ok: true, result: copy, transfer: [copy.buffer] };
      }
      case "selectionInfo":
        return { id: msg.id, ok: true, result: core_selection_info() };
      case "selectionMask": {
        const copy = Uint8Array.from(core_selection_mask());
        return { id: msg.id, ok: true, result: copy, transfer: [copy.buffer] };
      }
      case "selectionOutline":
        return { id: msg.id, ok: true, result: core_selection_outline() };
      case "selectionAll": {
        const ok = core_selection_all();
        const selection = core_selection_info();
        let selectionOutline: string | undefined;
        try {
          if ((JSON.parse(selection) as { active?: boolean }).active) {
            selectionOutline = core_selection_outline();
          }
        } catch {
          selectionOutline = undefined;
        }
        return {
          id: msg.id,
          ok: true,
          result: {
            ok,
            selection,
            selectionOutline,
            undoLabel: core_undo_label(),
            historyState: core_history_state(),
          },
        };
      }
      case "selectionInvert": {
        const ok = core_selection_invert();
        const selection = core_selection_info();
        let selectionOutline: string | undefined;
        try {
          if ((JSON.parse(selection) as { active?: boolean }).active) {
            selectionOutline = core_selection_outline();
          }
        } catch {
          selectionOutline = undefined;
        }
        return {
          id: msg.id,
          ok: true,
          result: {
            ok,
            selection,
            selectionOutline,
            undoLabel: core_undo_label(),
            historyState: core_history_state(),
          },
        };
      }
      case "selectionClear": {
        const ok = core_selection_clear();
        return {
          id: msg.id,
          ok: true,
          result: {
            ok,
            selection: core_selection_info(),
            undoLabel: core_undo_label(),
            historyState: core_history_state(),
          },
        };
      }
      case "selectionCopy": {
        const ok = core_selection_copy();
        return {
          id: msg.id,
          ok: true,
          result: { ok, clipboard: core_selection_clipboard() },
        };
      }
      case "selectionCut": {
        const ok = core_selection_cut();
        return {
          id: msg.id,
          ok: true,
          result: {
            ok,
            clipboard: core_selection_clipboard(),
            undoLabel: core_undo_label(),
            historyState: core_history_state(),
          },
        };
      }
      case "selectionPaste": {
        const ok = core_selection_paste();
        return {
          id: msg.id,
          ok: true,
          result: {
            ok,
            undoLabel: core_undo_label(),
            historyState: core_history_state(),
          },
        };
      }
      case "selectionClipboard":
        return { id: msg.id, ok: true, result: core_selection_clipboard() };
      case "selectionPolygon": {
        const ok = core_selection_polygon(msg.points);
        const selection = core_selection_info();
        let selectionOutline: string | undefined;
        try {
          if ((JSON.parse(selection) as { active?: boolean }).active) {
            selectionOutline = core_selection_outline();
          }
        } catch {
          selectionOutline = undefined;
        }
        return {
          id: msg.id,
          ok: true,
          result: {
            ok,
            selection,
            selectionOutline,
            undoLabel: core_undo_label(),
            historyState: core_history_state(),
          },
        };
      }
      case "setSelectionMode":
        return { id: msg.id, ok: true, result: core_set_selection_mode(msg.mode) };
      case "view":
        return { id: msg.id, ok: true, result: view_command(msg.state, msg.command) };
      default:
        return { id: (msg as WorkerRequest).id, ok: false, error: "unknown op" };
    }
  } catch (error) {
    return {
      id: msg.id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
};

workerScope.onmessage = (event: MessageEvent<WorkerRequest>) => {
  void handle(event.data).then((response) => {
    const transfer = response.ok ? response.transfer : undefined;
    if (transfer && transfer.length > 0) {
      workerScope.postMessage(response, transfer);
    } else {
      workerScope.postMessage(response);
    }
  });
};
