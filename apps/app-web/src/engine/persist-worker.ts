// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Dedicated background worker for `.hcpcan` draft zipping.
 *
 * Kept separate from `paint-worker.ts` so autosave deflate compression never
 * blocks brush dabs or tile compositing, and never stalls the main UI thread.
 */

import init, { file_hcpcan_create_draft } from "../../../../packages/gallery/src/wasm/hcp_wasm.js";

export type PersistRequest =
  | { id: number; op: "init"; wasmUrl: string }
  | {
      id: number;
      op: "createDraft";
      docId: string;
      width: number;
      height: number;
      background: string;
      hcpd: Uint8Array;
    };

export type PersistResponse =
  | { id: number; ok: true; zip?: Uint8Array }
  | { id: number; ok: false; error: string };

async function handle(msg: PersistRequest): Promise<{ res: PersistResponse; transfer?: ArrayBuffer[] }> {
  try {
    if (msg.op === "init") {
      await init(msg.wasmUrl);
      return { res: { id: msg.id, ok: true } };
    }
    const zip = Uint8Array.from(
      file_hcpcan_create_draft(msg.docId, msg.width, msg.height, msg.background, msg.hcpd),
    );
    if (!zip.length) {
      return { res: { id: msg.id, ok: false, error: "草稿打包失败" } };
    }
    return {
      res: { id: msg.id, ok: true, zip },
      transfer: [zip.buffer],
    };
  } catch (error) {
    return {
      res: {
        id: msg.id,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      },
    };
  }
}

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<PersistRequest>) => void) | null;
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
};

workerScope.onmessage = (event: MessageEvent<PersistRequest>) => {
  void handle(event.data).then(({ res, transfer }) => {
    if (transfer && transfer.length > 0) workerScope.postMessage(res, transfer);
    else workerScope.postMessage(res);
  });
};
