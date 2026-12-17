// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Main-thread bridge to `persist-worker.ts` for off-main `.hcpcan` draft zipping.
 * Falls back cleanly to `null` when workers are unavailable.
 */

import type { PersistRequest, PersistResponse } from "./persist-worker";
import wasmUrl from "../../../../packages/gallery/src/wasm/hcp_wasm_bg.wasm?url";

type Waiter = {
  resolve: (zip: Uint8Array) => void;
  reject: (err: Error) => void;
};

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
      if (msg.ok) waiter.resolve(msg.zip ?? new Uint8Array());
      else waiter.reject(new Error(msg.error));
    };
    this.worker.onerror = (event) => {
      const err = new Error(event.message || "草稿后台出错");
      for (const waiter of this.pending.values()) waiter.reject(err);
      this.pending.clear();
    };
    this.ready = this.send({ id: 0, op: "init", wasmUrl }).then(() => undefined);
  }

  /** Spawns the draft worker; returns null if the environment blocks module workers. */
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

  private send(body: PersistRequest, transfer?: Transferable[]): Promise<Uint8Array> {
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
    hcpd: Uint8Array;
  }): Promise<Uint8Array> {
    await this.ready;
    // Transfer an owned buffer so zero bytes are copied on the main thread.
    const owned =
      options.hcpd.byteOffset === 0 && options.hcpd.byteLength === options.hcpd.buffer.byteLength
        ? options.hcpd
        : options.hcpd.slice();
    return this.send(
      {
        id: 0,
        op: "createDraft",
        docId: options.docId,
        width: options.width,
        height: options.height,
        background: options.background,
        hcpd: owned,
      },
      [owned.buffer as ArrayBuffer],
    );
  }

  destroy(): void {
    this.worker.terminate();
    for (const waiter of this.pending.values()) waiter.reject(new Error("草稿后台已关闭"));
    this.pending.clear();
  }
}
