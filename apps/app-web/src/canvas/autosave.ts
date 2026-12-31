// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Debounced autosave into `draft/{docId}`.
 *
 * The project bytes are not rewritten here. A quota error on the draft must
 * not replace a save the user asked for. When the engine exposes raw `HCPD`
 * bytes, `.hcpcan` draft zipping runs on `PersistBridge` (a dedicated worker
 * separate from `paint-worker`) so neither strokes nor the main UI thread stall.
 */

import type { BrushEngine, DocumentView } from "@hcp/brush-api";
import { isNativeGalleryShell, type GalleryLibrary } from "@hcp/gallery";
import { PersistBridge } from "../engine/persist-bridge";

/** Autosave state surfaced to the board chrome. */
export type AutosaveState = "idle" | "saving" | "saved" | "error";

/** Optional fast binary draft export exposed by `CoreBrushEngine` / `NativeBrushEngine`. */
export type DraftBytesEngine = BrushEngine & {
  nativeDirectPersist?: boolean;
  background?: string;
  docEpoch?: () => number | null;
  exportDraftBytes?(): Promise<{
    width: number;
    height: number;
    background: string;
    bytes: Uint8Array;
    head?: number;
  }>;
};

export type AutosaveOptions = {
  library: GalleryLibrary;
  docId: string;
  engine: DraftBytesEngine;
  /** Current title, resolved at write time so a rename does not fork drafts. */
  getTitle: () => string;
  /** Viewport at write time, stored on the draft next to the engine snapshot. */
  getView?: () => DocumentView;
  /** True while a stroke or S/O drag is live; writes are deferred until it ends. */
  isDrawing: () => boolean;
  /** Called on every write attempt; errors are throttled to one per episode. */
  onState?: (state: AutosaveState, detail?: string) => void;
  /** Quiet period after the last edit before writing. */
  delayMs?: number;
  /** Optional shared off-main persist worker owned by the host. */
  getPersistBridge?: () => PersistBridge | null;
  /** Called if the shared persist worker errors so the host can drop it. */
  onPersistBridgeError?: () => void;
};

export type AutosaveHandle = {
  /** Marks the document dirty; coalesces edits into one write. */
  schedule(): void;
  /** Writes now (no-op while drawing, so the stroke is never cut in half). */
  flush(): Promise<void>;
  /** Cancels pending work and awaits any in-flight write before manual save deletes drafts. */
  cancelPendingAndWait(): Promise<void>;
  /** Drops pending work and deletes the draft (after a manual save). */
  discard(opts?: { alreadyCleared?: boolean }): Promise<void>;
  /** Removes listeners, worker, and the pending timer. */
  destroy(): void;
};

const DEFAULT_DELAY_MS = 2200;
/** Retry space while a stroke is still live, so we never spin. */
const BUSY_RETRY_MS = 1000;

/** Creates the autosave controller for one open document. */
export function createAutosave(options: AutosaveOptions): AutosaveHandle {
  const delayMs = options.delayMs ?? DEFAULT_DELAY_MS;
  let timer: number | null = null;
  let idleHandle: number | null = null;
  let dirty = false;
  let running: Promise<void> | null = null;
  let persistBridge: PersistBridge | null = null;
  let persistInitAttempted = false;
  /**
   * Bumped by `discard` so a write that was already past the dirty check
   * cannot recreate the draft after a manual save.
   */
  let epoch = 0;
  /** True after a failed write; blocks automatic retries until a new edit. */
  let failing = false;

  const emit = (state: AutosaveState, detail?: string) => options.onState?.(state, detail);
  const clearTimer = () => {
    if (timer != null) {
      window.clearTimeout(timer);
      timer = null;
    }
    if (idleHandle != null) {
      const cancelIdle = (window as Window & { cancelIdleCallback?: (id: number) => void })
        .cancelIdleCallback;
      if (cancelIdle) cancelIdle(idleHandle);
      idleHandle = null;
    }
  };

  /** Lazily spawns the off-main draft zipper on first binary autosave. */
  function getPersistBridge(): PersistBridge | null {
    if (isNativeGalleryShell()) return null;
    if (options.getPersistBridge) return options.getPersistBridge();
    if (!persistInitAttempted) {
      persistInitAttempted = true;
      persistBridge = PersistBridge.create();
    }
    return persistBridge;
  }

  /**
   * Runs one draft write. Returns false when a manual save cancelled it.
   * Keeps `dirty` for a follow-up edit during the write.
   */
  async function writeOnce(token: number): Promise<boolean> {
    if (options.engine.nativeDirectPersist && options.library.canSaveNativeDraftDirect()) {
      const view = options.getView?.();
      if (token !== epoch) return false;
      const savedAt = new Date().toISOString();
      const expectedDocEpoch = options.engine.docEpoch ? options.engine.docEpoch() : null;
      await options.library.saveNativeDraftDirect(options.docId, {
        background: options.engine.background ?? "#ffffff",
        savedAt,
        view,
        expectedDocEpoch,
      });
      return token === epoch;
    }

    if (typeof options.engine.exportDraftBytes === "function") {
      const draft = await options.engine.exportDraftBytes();
      if (token !== epoch) return false;
      const view = options.getView?.();
      if (token !== epoch) return false;
      const savedAt = new Date().toISOString();

      let zipBytes: Uint8Array | undefined;
      const worker = getPersistBridge();
      if (worker) {
        try {
          zipBytes = await worker.createDraftZip({
            docId: options.docId,
            width: draft.width,
            height: draft.height,
            background: draft.background,
            savedAt,
            head: draft.head ?? 0,
            hcpd: draft.bytes,
          });
        } catch {
          // Worker crashed or was blocked; fall back to binary wasm below.
          if (options.onPersistBridgeError) {
            options.onPersistBridgeError();
          } else {
            worker.destroy();
            persistBridge = null;
          }
        }
      }
      if (token !== epoch) return false;
      await options.library.saveDraftRaw(options.docId, {
        width: draft.width,
        height: draft.height,
        background: draft.background,
        savedAt,
        hcpdBytes: zipBytes ? undefined : draft.bytes,
        zipBytes,
        view,
        head: draft.head ?? 0,
      });
      return token === epoch;
    }

    const exportSnapshot = options.engine.exportSnapshot;
    if (!exportSnapshot) {
      dirty = false;
      return true;
    }
    const snapshot = await exportSnapshot.call(options.engine, { previews: false });
    if (token !== epoch) return false;
    if (options.getView) snapshot.view = options.getView();
    if (token !== epoch) return false;
    await options.library.saveDraft(options.docId, {
      title: options.getTitle(),
      document: snapshot,
      savedAt: new Date().toISOString(),
      engineHint: options.engine.id,
    });
    return token === epoch;
  }

  /** Single-flight flush: concurrent calls share one in-progress promise. */
  function flush(): Promise<void> {
    if (running) return running;
    clearTimer();
    if (!dirty) return Promise.resolve();
    if (options.isDrawing()) {
      // Mid-stroke: try again shortly instead of writing a half-baked stroke.
      timer = window.setTimeout(() => {
        timer = null;
        void flush();
      }, BUSY_RETRY_MS);
      return Promise.resolve();
    }

    dirty = false;
    const token = epoch;
    running = (async () => {
      try {
        emit("saving");
        const wrote = await writeOnce(token);
        if (token !== epoch) return;
        failing = false;
        if (wrote) emit("saved");
      } catch (err) {
        if (token !== epoch) return;
        dirty = true;
        const detail = err instanceof Error ? err.message : String(err);
        // One toast per failure episode; the next successful write resets it.
        if (!failing) emit("error", detail);
        failing = true;
      } finally {
        running = null;
      }
      // An edit landed while writing: schedule one more quiet period.
      if (dirty && !failing) schedule();
    })();
    return running;
  }

  /**
   * Queues a write after `delayMs`, then prefers an idle slot so export work
   * does not land on the same frame as the next stroke.
   */
  function schedule(): void {
    dirty = true;
    failing = false;
    clearTimer();
    timer = window.setTimeout(() => {
      timer = null;
      const requestIdle = (window as Window & {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      }).requestIdleCallback;
      if (requestIdle) {
        idleHandle = requestIdle(() => {
          idleHandle = null;
          void flush();
        }, { timeout: 2500 });
      } else {
        void flush();
      }
    }, delayMs);
  }

  async function cancelPendingAndWait(): Promise<void> {
    epoch += 1;
    clearTimer();
    dirty = false;
    failing = false;
    if (running) await running;
  }

  async function discard(opts?: { alreadyCleared?: boolean }): Promise<void> {
    const hadRunning = running !== null;
    await cancelPendingAndWait();
    if (!opts?.alreadyCleared || hadRunning) {
      await options.library.clearDraft(options.docId);
    }
    emit("idle");
  }

  // Browsers give no reliable "before close" hook, so both of these are best
  // effort: `pagehide` fires on close/refresh, `hidden` on tab switch and
  // mobile backgrounding. Because zipping now runs on PersistBridge, foreground
  // resume is never blocked by a synchronous main-thread Deflate pass.
  const onPageHide = () => {
    void flush();
  };
  const onVisibility = () => {
    if (document.visibilityState === "hidden") void flush();
  };
  window.addEventListener("pagehide", onPageHide);
  document.addEventListener("visibilitychange", onVisibility);

  return {
    schedule,
    flush,
    cancelPendingAndWait,
    discard,
    destroy: () => {
      clearTimer();
      persistBridge?.destroy();
      persistBridge = null;
      window.removeEventListener("pagehide", onPageHide);
      document.removeEventListener("visibilitychange", onVisibility);
    },
  };
}
