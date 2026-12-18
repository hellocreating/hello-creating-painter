// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Main-thread bridge to `persist-worker.ts` for off-main `.hcpcan` draft zipping.
 * Falls back cleanly to `null` when workers are unavailable.
 */

import type { PersistRequest, PersistResponse } from "./persist-worker";
import wasmUrl from "../../../../packages/gallery/src/wasm/hcp_wasm_bg.wasm?url";

type PersistResult = {
  zip: Uint8Array;
  docSha256?: string;
};

type Waiter = {
  resolve: (result: PersistResult) => void;
  reject: (err: Error) => void;
};

function ownedBytes(bytes: Uint8Array): Uint8Array {
  return bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
    ? bytes
    : bytes.slice();
}

export class PersistBridge {
  private readonly worker: Worker;
  private readonly pending = new Map<number, Waiter>();
  private nextId = 1;
  private readonly ready: Promise<void>;

  private constructor(worker: Worker) {
    this.worker = worker;
    this.worker.onmessage = (event: MessageEvent<PersistResponse>) => {
      const msg = event.data;
      const waiter = this.pending.get(msg.id);
      if (!waiter) return;
      this.pending.delete(msg.id);
      if (msg.ok) waiter.resolve({ zip: msg.zip ?? new Uint8Array(), docSha256: msg.docSha256 });
      else waiter.reject(new Error(msg.error));
    };
    this.worker.onerror = (event) => {
      const err = new Error(event.message || "草稿后台出错");
      for (const waiter of this.pending.values()) waiter.reject(err);
      this.pending.clear();
    };
    this.ready = this.send({ id: 0, op: "init", wasmUrl }).then(() => undefined);
  }

  /** Spawns the persist worker; returns null if the environment blocks module workers. */
  static create(): PersistBridge | null {
    if (typeof Worker === "undefined") return null;
    try {
      const worker = new Worker(new URL("./persist-worker.ts", import.meta.url), {
        type: "module",
      });
      return new PersistBridge(worker);
    } catch {
      return null;
    }
  }

  private send(body: PersistRequest, transfer?: Transferable[]): Promise<PersistResult> {
    const id = this.nextId++;
    const message = { ...body, id } as PersistRequest;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      if (transfer && transfer.length > 0) this.worker.postMessage(message, transfer);
      else this.worker.postMessage(message);
    });
  }

  /** Packs raw `HCPD` bytes into a draft `.hcpcan` zip off the main thread. */
  async createDraftZip(options: {
    docId: string;
    width: number;
    height: number;
    background: string;
    savedAt: string;
    head: number;
    hcpd: Uint8Array;
  }): Promise<Uint8Array> {
    await this.ready;
    const owned = ownedBytes(options.hcpd);
    const result = await this.send(
      {
        id: 0,
        op: "createDraft",
        docId: options.docId,
        width: options.width,
        height: options.height,
        background: options.background,
        savedAt: options.savedAt,
        head: options.head,
        hcpd: owned,
      },
      [owned.buffer as ArrayBuffer],
    );
    return result.zip;
  }

  /** Updates `manifest.json` + replaces `document.hcpd` in a `.hcpcan` zip off the main thread. */
  async putProjectZip(options: {
    existingZip?: Uint8Array | null;
    docId: string;
    width: number;
    height: number;
    background: string;
    savedAt: string;
    head?: number | null;
    opsBytes?: Uint8Array | null;
    hcpd: Uint8Array;
  }): Promise<{ zip: Uint8Array; docSha256: string }> {
    await this.ready;
    const ownedHcpd = ownedBytes(options.hcpd);
    const ownedExisting = options.existingZip ? ownedBytes(options.existingZip) : new Uint8Array();
    const ownedOps = options.opsBytes && options.opsBytes.length > 0 ? ownedBytes(options.opsBytes) : new Uint8Array();
    const transfer: Transferable[] = [ownedHcpd.buffer as ArrayBuffer];
    if (ownedExisting.byteLength > 0 && ownedExisting.buffer !== ownedHcpd.buffer) {
      transfer.push(ownedExisting.buffer as ArrayBuffer);
    }
    if (ownedOps.byteLength > 0 && ownedOps.buffer !== ownedHcpd.buffer && ownedOps.buffer !== ownedExisting.buffer) {
      transfer.push(ownedOps.buffer as ArrayBuffer);
    }
    const result = await this.send(
      {
        id: 0,
        op: "putProject",
        existingZip: ownedExisting,
        docId: options.docId,
        width: options.width,
        height: options.height,
        background: options.background,
        savedAt: options.savedAt,
        head: options.head != null && options.head >= 0 ? options.head : -1,
        opsBytes: ownedOps,
        hcpd: ownedHcpd,
      },
      transfer,
    );
    return { zip: result.zip, docSha256: result.docSha256 ?? "" };
  }

  destroy(): void {
    this.worker.terminate();
    for (const waiter of this.pending.values()) waiter.reject(new Error("后台已关闭"));
    this.pending.clear();
  }
}
