/**
 * Dedicated worker that owns the painting `hcp-wasm` Session.
 * The UI thread only posts samples and blits dirty RGBA — dab work stays off-main.
 */

import init, {
  core_document_export,
  core_document_import,
  core_frame,
  core_frame_rect,
  core_last_dirty,
  core_layer,
  core_layer_rgba,
  core_load_rgba,
  core_open,
  core_paper_hex,
  core_picked,
  core_redo,
  core_selection_clear,
  core_selection_info,
  core_selection_invert,
  core_selection_mask,
  core_stroke,
  core_stroke_batch,
  core_undo,
  core_undo_label,
  view_command,
} from "../../../../packages/gallery/src/wasm/hcp_wasm.js";

export type WorkerRequest =
  | { id: number; op: "init"; wasmUrl: string }
  | { id: number; op: "open"; width: number; height: number; red: number; green: number; blue: number }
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
  | { id: number; op: "layer"; command: string }
  | { id: number; op: "undo" }
  | { id: number; op: "redo" }
  | { id: number; op: "undoLabel" }
  | { id: number; op: "picked" }
  | { id: number; op: "paperHex" }
  | { id: number; op: "documentExport" }
  | { id: number; op: "documentImport"; bytes: Uint8Array }
  | { id: number; op: "loadRgba"; bytes: Uint8Array }
  | { id: number; op: "layerRgba"; idKey: string }
  | { id: number; op: "selectionInfo" }
  | { id: number; op: "selectionMask" }
  | { id: number; op: "selectionInvert" }
  | { id: number; op: "selectionClear" }
  | { id: number; op: "view"; state: string; command: string };

export type WorkerResponse =
  | { id: number; ok: true; result?: unknown; transfer?: ArrayBuffer[] }
  | { id: number; ok: false; error: string };

/** Handles one RPC from the paint bridge. */
async function handle(msg: WorkerRequest): Promise<WorkerResponse> {
  try {
    switch (msg.op) {
      case "init":
        await init(msg.wasmUrl);
        return { id: msg.id, ok: true };
      case "open":
        return { id: msg.id, ok: true, result: core_open(msg.width, msg.height, msg.red, msg.green, msg.blue) };
      case "stroke": {
        const color2 = msg.rgba2 ?? msg.rgba;
        return {
          id: msg.id,
          ok: true,
          result: core_stroke(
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
          ),
        };
      }
      case "strokeBatch":
        return {
          id: msg.id,
          ok: true,
          result: core_stroke_batch(msg.phases, msg.coords, msg.colors, msg.tools, msg.flags),
        };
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
      case "layer":
        return { id: msg.id, ok: true, result: core_layer(msg.command) };
      case "undo":
        return { id: msg.id, ok: true, result: core_undo() };
      case "redo":
        return { id: msg.id, ok: true, result: core_redo() };
      case "undoLabel":
        return { id: msg.id, ok: true, result: core_undo_label() };
      case "picked":
        return { id: msg.id, ok: true, result: core_picked() };
      case "paperHex":
        return { id: msg.id, ok: true, result: core_paper_hex() };
      case "documentExport": {
        const copy = Uint8Array.from(core_document_export());
        return { id: msg.id, ok: true, result: copy, transfer: [copy.buffer] };
      }
      case "documentImport":
        return { id: msg.id, ok: true, result: core_document_import(msg.bytes) };
      case "loadRgba":
        return { id: msg.id, ok: true, result: core_load_rgba(msg.bytes) };
      case "layerRgba": {
        const copy = Uint8Array.from(core_layer_rgba(msg.idKey));
        return { id: msg.id, ok: true, result: copy, transfer: [copy.buffer] };
      }
      case "selectionInfo":
        return { id: msg.id, ok: true, result: core_selection_info() };
      case "selectionMask": {
        const copy = Uint8Array.from(core_selection_mask());
        return { id: msg.id, ok: true, result: copy, transfer: [copy.buffer] };
      }
      case "selectionInvert":
        return { id: msg.id, ok: true, result: core_selection_invert() };
      case "selectionClear":
        return { id: msg.id, ok: true, result: core_selection_clear() };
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
