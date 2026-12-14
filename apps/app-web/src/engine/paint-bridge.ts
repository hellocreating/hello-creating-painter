/**
 * Main-thread bridge to the paint Dedicated Worker.
 * Stroke calls use one-in-flight backpressure so sample floods cannot queue-debt.
 */

import type { WorkerRequest, WorkerResponse } from "./paint-worker";
import wasmUrl from "../../../../packages/gallery/src/wasm/hcp_wasm_bg.wasm?url";

type Pending = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
};

/**
 * Owns the worker lifetime and RPC. UI code awaits `call` for results; stroke
 * helpers coalesce moves while a batch is in flight.
 */
export class PaintBridge {
  private readonly worker: Worker;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private strokeBusy = false;
  private strokeQueue: WorkerRequest[] = [];
  private onDirty: ((rect: Uint32Array | number[]) => void) | null = null;

  private constructor(worker: Worker) {
    this.worker = worker;
    this.worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const response = event.data;
      const waiter = this.pending.get(response.id);
      if (!waiter) return;
      this.pending.delete(response.id);
      if (response.ok) waiter.resolve(response.result);
      else waiter.reject(new Error(response.error));
    };
  }

  /** Boots the worker and loads wasm inside it. */
  static async create(): Promise<PaintBridge> {
    const worker = new Worker(new URL("./paint-worker.ts", import.meta.url), {
      type: "module",
    });
    const bridge = new PaintBridge(worker);
    await bridge.request({ id: 0, op: "init", wasmUrl });
    return bridge;
  }

  /** Registers a listener for dirty rectangles after stroke batches settle. */
  setDirtyHandler(handler: ((rect: Uint32Array | number[]) => void) | null): void {
    this.onDirty = handler;
  }

  /** Stops the worker. */
  destroy(): void {
    this.worker.terminate();
    this.pending.clear();
    this.strokeQueue = [];
  }

  /** Low-level RPC used by document / layer / undo paths. */
  request(body: WorkerRequest): Promise<unknown> {
    const id = this.nextId++;
    const message = { ...body, id } as WorkerRequest;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage(message);
    });
  }

  /**
   * Queues a stroke sample with backpressure: at most one worker stroke call
   * in flight; further moves replace the queued move (path stays continuous).
   */
  enqueueStroke(request: Extract<WorkerRequest, { op: "stroke" }>): void {
    if (!this.strokeBusy) {
      this.strokeBusy = true;
      void this.runStroke(request);
      return;
    }
    const last = this.strokeQueue[this.strokeQueue.length - 1];
    if (request.phase === 1 && last && last.op === "stroke" && last.phase === 1) {
      this.strokeQueue[this.strokeQueue.length - 1] = { ...request, id: 0 };
      return;
    }
    this.strokeQueue.push({ ...request, id: 0 });
  }

  /** Runs one stroke (or batch) then drains the coalesce queue. */
  private async runStroke(request: Extract<WorkerRequest, { op: "stroke" }>): Promise<void> {
    try {
      await this.request({ ...request, id: 0 });
      const dirty = (await this.request({ id: 0, op: "lastDirty" })) as number[];
      if (dirty && dirty.length === 4) this.onDirty?.(dirty);
    } finally {
      const next = this.strokeQueue.shift();
      if (next && next.op === "stroke") {
        void this.runStroke(next);
      } else {
        this.strokeBusy = false;
      }
    }
  }
}
