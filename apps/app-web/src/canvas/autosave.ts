// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Debounced autosave into `draft/{docId}`.
 *
 * The project bytes are not rewritten here. A quota error on the draft must
 * not replace a save the user asked for. The board decides at open time
 * whether a draft is newer than the package and offers recovery.
 */

import type { BrushEngine, DocumentView } from "@hcp/brush-api";
import type { GalleryLibrary } from "@hcp/gallery";

/** Autosave state surfaced to the board chrome. */
export type AutosaveState = "idle" | "saving" | "saved" | "error";

export type AutosaveOptions = {
  library: GalleryLibrary;
  docId: string;
  engine: BrushEngine;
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
};

export type AutosaveHandle = {
  /** Marks the document dirty; coalesces edits into one write. */
  schedule(): void;
  /** Writes now (no-op while drawing, so the stroke is never cut in half). */
  flush(): Promise<void>;
  /** Drops pending work and deletes the draft (after a manual save). */
  discard(): Promise<void>;
  /** Removes listeners and the pending timer. */
  destroy(): void;
};

const DEFAULT_DELAY_MS = 1500;
/** Retry space while a stroke is still live, so we never spin. */
const BUSY_RETRY_MS = 800;

/** Creates the autosave controller for one open document. */
export function createAutosave(options: AutosaveOptions): AutosaveHandle {
  const delayMs = options.delayMs ?? DEFAULT_DELAY_MS;
  let timer: number | null = null;
  let dirty = false;
  let running: Promise<void> | null = null;
  /**
   * Bumped by `discard` so a write that was already past the dirty check
   * cannot recreate the draft after a manual save.
   */
  let epoch = 0;
  /** True after a failed write; blocks automatic retries until a new edit. */
  let failing = false;

  const emit = (state: AutosaveState, detail?: string) => options.onState?.(state, detail);
  const clearTimer = () => {
    if (timer == null) return;
    window.clearTimeout(timer);
    timer = null;
  };

  /**
   * Runs one draft write. Returns false when a manual save cancelled it.
   * Keeps `dirty` for a follow-up edit during the write.
   */
  async function writeOnce(token: number): Promise<boolean> {
    const exportSnapshot = options.engine.exportSnapshot;
    if (!exportSnapshot) {
      // Composite-only engine: autosave would duplicate the whole bitmap on
      // every edit for no recovery benefit, so it stays manual-save only.
      dirty = false;
      return true;
    }
    const snapshot = await exportSnapshot.call(options.engine, { previews: false });
    // Manual save won the race: drop this snapshot instead of resurrecting a draft.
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
        requestIdle(() => {
          void flush();
        }, { timeout: 2000 });
      } else {
        void flush();
      }
    }, delayMs);
  }

  async function discard(): Promise<void> {
    epoch += 1;
    clearTimer();
    dirty = false;
    failing = false;
    if (running) await running;
    await options.library.clearDraft(options.docId);
    emit("idle");
  }

  // Browsers give no reliable "before close" hook, so both of these are best
  // effort: `pagehide` fires on close/refresh, `hidden` on tab switch and
  // mobile backgrounding. The 1.5 s debounce bounds what a hard kill can lose.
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
    discard,
    destroy: () => {
      clearTimer();
      window.removeEventListener("pagehide", onPageHide);
      document.removeEventListener("visibilitychange", onVisibility);
    },
  };
}
