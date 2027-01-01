// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Single-point frontend platform host adapter (Dependency Inversion boundary).
 *
 * UI components and utilities (`App.vue`, `download.ts`, etc.) MUST NOT access
 * `window.__TAURI_INTERNALS__`, `window.HcpNative`, or `window.__hcpAndroid*`
 * directly — every OS/container capability goes through `platformHost` here.
 */

import { bytesToBase64, registerGalleryNativeBackend } from "@hcp/gallery";

type HcpNativeInterface = {
  hasNativeCanvas?: () => boolean;
  setNativeCanvasActive?: (active: boolean) => void;
  requestNativeCanvasRedraw?: () => void;
  fitNativeCanvas?: () => void;
  setRotationSnapEnabled?: (enabled: boolean) => void;
  setUiOverlayState?: (blocking: boolean, rectsJson: string) => void;
  setPluginPointerMode?: (toolActive: boolean, sampleActive: boolean) => void;
  saveFile?: (fileName: string, mimeType: string, base64Data: string) => void;
  shareFile?: (fileName: string, mimeType: string, base64Data: string) => void;
};

export type NativeCanvasViewport = {
  scale: number;
  panX: number;
  panY: number;
  rotationRad: number;
};

export type NativeCanvasBrush = {
  presetId: string;
  diameter: number;
  color: [number, number, number, number];
  color2: [number, number, number, number];
  toolCode: number;
  erase: boolean;
  filled: boolean;
};

export type NativePluginPointerSample = {
  phaseCode: number;
  kindCode: number;
  normX: number;
  normY: number;
  pressure: number;
  xtilt: number;
  ytilt: number;
  timeMs: number;
};

type HostWindow = {
  __TAURI_INTERNALS__?: {
    invoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  };
  HcpNative?: HcpNativeInterface;
  __hcpAndroidBack?: () => boolean;
  __hcpAndroidPause?: () => void;
  __hcpNativeStrokeBegan?: () => void;
  __hcpNativeEdit?: () => void;
  __hcpNativeViewport?: (scale: number, panX: number, panY: number, rotationRad: number) => void;
  __hcpNativeColorPicked?: (hex: string, commit: boolean) => void;
  __hcpNativeTouchGesture?: (gesture: string) => void;
  __hcpNativePluginSample?: (
    phaseCode: number,
    kindCode: number,
    normX: number,
    normY: number,
    pressure: number,
    xtilt: number,
    ytilt: number,
    timeMs: number,
  ) => void;
  __hcpNativePluginShell?: (id: number, rawRequest: string) => void;
};

function toUint8Array(bytes: ArrayBuffer | Uint8Array | number[]): Uint8Array {
  if (bytes instanceof Uint8Array) return bytes;
  if (bytes instanceof ArrayBuffer) return new Uint8Array(bytes);
  return new Uint8Array(bytes);
}

let lastNativeDocEpoch: number | null = null;

const nativeStrokeBeganListeners = new Set<() => void>();
const nativeEditListeners = new Set<() => void>();
const nativeViewportListeners = new Set<(vp: NativeCanvasViewport) => void>();
const nativeColorPickedListeners = new Set<(hex: string, commit: boolean) => void>();
const nativeTouchGestureListeners = new Set<(gesture: string) => void>();
const nativePluginSampleListeners = new Set<(sample: NativePluginPointerSample) => void>();

function ensureNativeStrokeBeganHook(): void {
  if (typeof window === "undefined") return;
  const w = window as unknown as HostWindow;
  if (!w.__hcpNativeStrokeBegan) {
    w.__hcpNativeStrokeBegan = () => {
      for (const cb of [...nativeStrokeBeganListeners]) {
        cb();
      }
    };
  }
}

function ensureNativeEditHook(): void {
  if (typeof window === "undefined") return;
  const w = window as unknown as HostWindow;
  if (!w.__hcpNativeEdit) {
    w.__hcpNativeEdit = () => {
      for (const cb of [...nativeEditListeners]) {
        cb();
      }
    };
  }
}

function ensureNativeViewportHook(): void {
  if (typeof window === "undefined") return;
  const w = window as unknown as HostWindow;
  if (!w.__hcpNativeViewport) {
    w.__hcpNativeViewport = (scale: number, panX: number, panY: number, rotationRad: number) => {
      const vp: NativeCanvasViewport = { scale, panX, panY, rotationRad };
      for (const cb of [...nativeViewportListeners]) {
        cb(vp);
      }
    };
  }
}

function ensureNativeColorPickedHook(): void {
  if (typeof window === "undefined") return;
  const w = window as unknown as HostWindow;
  if (!w.__hcpNativeColorPicked) {
    w.__hcpNativeColorPicked = (hex: string, commit: boolean) => {
      for (const cb of [...nativeColorPickedListeners]) {
        cb(hex, commit);
      }
    };
  }
}

function ensureNativeTouchGestureHook(): void {
  if (typeof window === "undefined") return;
  const w = window as unknown as HostWindow;
  if (!w.__hcpNativeTouchGesture) {
    w.__hcpNativeTouchGesture = (gesture: string) => {
      for (const cb of [...nativeTouchGestureListeners]) {
        cb(gesture);
      }
    };
  }
}

function ensureNativePluginSampleHook(): void {
  if (typeof window === "undefined") return;
  const w = window as unknown as HostWindow;
  if (!w.__hcpNativePluginSample) {
    w.__hcpNativePluginSample = (
      phaseCode: number,
      kindCode: number,
      normX: number,
      normY: number,
      pressure: number,
      xtilt: number,
      ytilt: number,
      timeMs: number,
    ) => {
      const sample: NativePluginPointerSample = {
        phaseCode,
        kindCode,
        normX,
        normY,
        pressure,
        xtilt,
        ytilt,
        timeMs,
      };
      for (const cb of [...nativePluginSampleListeners]) {
        cb(sample);
      }
    };
  }
}

export type PlatformLifecycleHandlers = {
  onBack: () => boolean;
  onPause: () => void;
};

/** Encodes a `Blob` into raw base64 (without `data:` prefix) for native bridge calls. */
async function blobToBase64(blob: Blob): Promise<string> {
  return bytesToBase64(new Uint8Array(await blob.arrayBuffer()));
}

/** True when running inside an iOS / iPadOS WebView where `navigator.share` opens the native Files sheet. */
function isIosUserAgent(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

/** Selector for full-screen blocking modals / pages where native canvas must yield 100% of touches. */
const UI_BLOCKING_SELECTOR =
  ".settings-backdrop, .ui-dialog-backdrop, .plugin-page, .plugin-popup, [aria-modal='true']";

/** Selector for floating UI controls, toolbars, sliders, sheets, popovers, and submenus over the canvas. */
const UI_HIT_RECT_SELECTOR = [
  "#dockTop",
  "#dockLeft",
  "#dockRight",
  "#soRail",
  "#soRailSliders",
  ".so-rail",
  ".so-rail-sliders",
  ".so-rail-card",
  "#mobileCornerLeft",
  "#mobileSizeBar",
  "#mobilePalettePuck",
  ".mobile-palette.is-open #mobilePaletteSheet",
  "#mobileLayers.is-open #mobileLayersSheet",
  "#studioCluster",
  ".studio-more-menu[data-expand='open']",
  ".studio-wrench-menu[data-expand='open']",
  ".studio-topbar",
  ".chrome-shelf",
  ".chrome-popover",
  ".brush-library",
  ".brush-params-panel",
  "#soPrecise",
  "#soMarkPop",
  ".canvas-corner",
  ".filled-bar",
  ".tolerance-bar",
  ".selection-tool-bar",
  ".selection-actions-bar",
  ".selection-mode-pop",
  ".ui-restore-badge",
  ".canvas-zoom-badge",
  ".canvas-mask-badge",
  ".quick-shape-bar",
  ".quick-shape-node",
  ".layer-props-popover",
  ".animation-bar",
  ".anim-bar",
  ".plugin-panel",
  ".plugin-window",
  ".plugin-task-bar",
  "#pluginTaskBar",
  ".ui-expand[data-expand='open']",
  "[role='dialog']",
  "[role='alertdialog']",
  "[role='menu']",
  "[role='listbox']",
  ".overflow-menu",
  ".popover",
].join(", ");

let overlayObserverStop: (() => void) | null = null;
let lastOverlayKey = "";

function isElementVisibleForHit(el: Element): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  if (el.hidden || el.getAttribute("aria-hidden") === "true") return false;
  const style = window.getComputedStyle(el);
  const opening =
    el.getAttribute("data-expand") === "open" || el.classList.contains("is-open");
  if (
    style.display === "none" ||
    (!opening &&
      (style.visibility === "hidden" ||
        style.pointerEvents === "none" ||
        Number.parseFloat(style.opacity || "1") <= 0.02))
  ) {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width >= 2 && rect.height >= 2;
}

function pushUiOverlayStateNow(): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const bridge = (window as unknown as HostWindow).HcpNative;
  if (typeof bridge?.setUiOverlayState !== "function") return;

  let blocking = false;
  const modals = document.querySelectorAll(UI_BLOCKING_SELECTOR);
  for (const el of modals) {
    if (isElementVisibleForHit(el)) {
      blocking = true;
      break;
    }
  }

  if (blocking) {
    if (lastOverlayKey !== "1:[]") {
      lastOverlayKey = "1:[]";
      bridge.setUiOverlayState(true, "[]");
    }
    return;
  }

  const dpr = window.devicePixelRatio || 1;
  const rects: number[][] = [];
  const seen = new Set<Element>();
  const nodes = document.querySelectorAll(UI_HIT_RECT_SELECTOR);
  for (const el of nodes) {
    if (seen.has(el)) continue;
    seen.add(el);
    if (!isElementVisibleForHit(el)) continue;
    const r = el.getBoundingClientRect();
    // Ignore full-screen transparent wrapper containers that happen to match a role
    if (r.width >= window.innerWidth * 0.96 && r.height >= window.innerHeight * 0.92) {
      continue;
    }
    rects.push([
      Math.floor(r.left * dpr),
      Math.floor(r.top * dpr),
      Math.ceil(r.right * dpr),
      Math.ceil(r.bottom * dpr),
    ]);
  }
  const serialized = JSON.stringify(rects);
  const nextKey = `0:${serialized}`;
  if (nextKey !== lastOverlayKey) {
    lastOverlayKey = nextKey;
    bridge.setUiOverlayState(false, serialized);
  }
}

function startUiOverlayTracking(): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  if (overlayObserverStop) {
    lastOverlayKey = "";
    pushUiOverlayStateNow();
    return;
  }
  let rafId = 0;
  const schedule = () => {
    if (rafId) return;
    rafId = window.requestAnimationFrame(() => {
      rafId = 0;
      pushUiOverlayStateNow();
    });
  };
  const mo = new MutationObserver(schedule);
  mo.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["class", "hidden", "aria-hidden", "aria-expanded", "data-expand", "data-open"],
  });
  window.addEventListener("resize", schedule, { passive: true });
  window.addEventListener("click", schedule, { capture: true, passive: true });
  window.addEventListener("transitionend", schedule, { capture: true, passive: true });
  lastOverlayKey = "";
  pushUiOverlayStateNow();

  overlayObserverStop = () => {
    if (rafId) window.cancelAnimationFrame(rafId);
    mo.disconnect();
    window.removeEventListener("resize", schedule);
    window.removeEventListener("click", schedule, { capture: true });
    window.removeEventListener("transitionend", schedule, { capture: true });
    overlayObserverStop = null;
  };
}

function stopUiOverlayTracking(): void {
  overlayObserverStop?.();
  const bridge = (window as unknown as HostWindow).HcpNative;
  bridge?.setUiOverlayState?.(true, "[]");
}

/** Single-point platform host facade used by the frontend shell. */
export const platformHost = {
  /** True when running inside a native container (Tauri Android / iOS / desktop). */
  isNativeShell(): boolean {
    if (typeof window === "undefined") return false;
    return typeof (window as unknown as HostWindow).__TAURI_INTERNALS__?.invoke === "function";
  },

  /** True when the native container exposes an OS-level file save handler (`FileDialogPort`). */
  hasNativeFileDialog(): boolean {
    if (typeof window === "undefined") return false;
    const w = window as unknown as HostWindow;
    if (typeof w.HcpNative?.saveFile === "function") return true;
    // Desktop Tauri shells (Windows / macOS / Linux) route exports through `hcp_platform_save_file`
    // because WebKitGTK / WKWebView do not reliably honor `<a download href="blob:...">`.
    // iOS/iPadOS keeps using `navigator.share` in `download.ts` so the native iOS Share/Files sheet opens.
    return typeof w.__TAURI_INTERNALS__?.invoke === "function" && !isIosUserAgent();
  },

  /** Saves `blob` via the native OS "Save As" picker or desktop Tauri Downloads folder. */
  async saveFile(blob: Blob, fileName: string, mimeType: string): Promise<boolean> {
    const w = window as unknown as HostWindow;
    const bridge = w.HcpNative;
    if (typeof bridge?.saveFile === "function") {
      const base64 = await blobToBase64(blob);
      bridge.saveFile(fileName, mimeType || "application/octet-stream", base64);
      return true;
    }
    const invoke = w.__TAURI_INTERNALS__?.invoke;
    if (typeof invoke === "function" && !isIosUserAgent()) {
      const bytes = bytesToBase64(new Uint8Array(await blob.arrayBuffer()));
      await invoke<string>("hcp_platform_save_file", {
        suggestedName: fileName,
        bytes,
      });
      return true;
    }
    return false;
  },

  /** Shares `blob` via the native OS share sheet when available. */
  async shareFile(blob: Blob, fileName: string, mimeType: string): Promise<boolean> {
    const bridge = (window as unknown as HostWindow).HcpNative;
    if (typeof bridge?.shareFile !== "function") return false;
    const base64 = await blobToBase64(blob);
    bridge.shareFile(fileName, mimeType || "application/octet-stream", base64);
    return true;
  },

  /** Subscribes to native system back-navigation and background pause lifecycle events. */
  registerLifecycle(handlers: PlatformLifecycleHandlers): () => void {
    const w = window as unknown as HostWindow;
    w.__hcpAndroidBack = handlers.onBack;
    w.__hcpAndroidPause = handlers.onPause;
    return () => {
      if (w.__hcpAndroidBack === handlers.onBack) delete w.__hcpAndroidBack;
      if (w.__hcpAndroidPause === handlers.onPause) delete w.__hcpAndroidPause;
    };
  },

  /** True when the native container provides a zero-WebView native SurfaceView / Metal canvas. */
  hasNativeCanvas(): boolean {
    if (typeof window === "undefined") return false;
    const bridge = (window as unknown as HostWindow).HcpNative;
    return typeof bridge?.hasNativeCanvas === "function" && Boolean(bridge.hasNativeCanvas());
  },

  /** Toggles native canvas visibility/input routing and marks `<html data-native-canvas>` for transparent overlay styling. */
  async setNativeCanvasActive(active: boolean): Promise<void> {
    if (typeof window === "undefined") return;
    const w = window as unknown as HostWindow;
    if (typeof document !== "undefined") {
      if (active) {
        document.documentElement.dataset.nativeCanvas = "1";
      } else {
        delete document.documentElement.dataset.nativeCanvas;
      }
    }
    w.HcpNative?.setNativeCanvasActive?.(active);
    if (active) {
      startUiOverlayTracking();
    } else {
      stopUiOverlayTracking();
    }
    const invoke = w.__TAURI_INTERNALS__?.invoke;
    if (typeof invoke === "function") {
      await invoke<void>("hcp_native_canvas_set_active", { active }).catch(() => {});
    }
  },

  /** Returns the last known Rust native canvas document epoch, or `null` if unknown. */
  getNativeDocEpoch(): number | null {
    return lastNativeDocEpoch;
  },

  /** Opens or resizes the native Rust canvas document and triggers a native surface redraw. */
  async syncNativeCanvasDocument(width: number, height: number, paper: [number, number, number]): Promise<void> {
    const w = window as unknown as HostWindow;
    const invoke = w.__TAURI_INTERNALS__?.invoke;
    if (typeof invoke !== "function") return;
    const res = await invoke<{ width: number; height: number; docEpoch: number } | number | undefined | null>(
      "hcp_native_canvas_open",
      {
        width,
        height,
        paper,
      },
    ).catch(() => null);
    if (typeof res === "number" && Number.isFinite(res)) {
      lastNativeDocEpoch = res;
    } else if (res && typeof res === "object" && typeof res.docEpoch === "number" && Number.isFinite(res.docEpoch)) {
      lastNativeDocEpoch = res.docEpoch;
    } else {
      lastNativeDocEpoch = null;
    }
    if (typeof w.HcpNative?.fitNativeCanvas === "function") {
      w.HcpNative.fitNativeCanvas();
    } else {
      w.HcpNative?.requestNativeCanvasRedraw?.();
    }
  },

  /** Syncs viewport transform from the UI shell to the native Rust surface presenter. */
  async syncNativeCanvasViewport(vp: NativeCanvasViewport): Promise<void> {
    // When Android/iOS native canvas owns the physical-pixel viewport directly, do not overwrite it
    // with WebView CSS-pixel viewport transforms.
    if (this.hasNativeCanvas()) return;
    const w = window as unknown as HostWindow;
    const invoke = w.__TAURI_INTERNALS__?.invoke;
    if (typeof invoke !== "function") return;
    await invoke<void>("hcp_native_canvas_set_viewport", {
      scale: vp.scale,
      panX: vp.panX,
      panY: vp.panY,
      rotationRad: vp.rotationRad,
    }).catch(() => {});
    w.HcpNative?.requestNativeCanvasRedraw?.();
  },

  /** Syncs active brush / tool parameters from the WebView UI overlay to the native Rust session. */
  async syncNativeCanvasBrush(brush: NativeCanvasBrush): Promise<void> {
    const w = window as unknown as HostWindow;
    const invoke = w.__TAURI_INTERNALS__?.invoke;
    if (typeof invoke !== "function") return;
    const repainted = await invoke<boolean | void>("hcp_native_canvas_set_brush", {
      presetId: brush.presetId,
      diameter: brush.diameter,
      color: brush.color,
      color2: brush.color2,
      toolCode: brush.toolCode,
      erase: brush.erase,
      filled: brush.filled,
    }).catch(() => false);
    if (repainted === true) {
      w.HcpNative?.requestNativeCanvasRedraw?.();
    }
  },

  /** Triggers undo on the native Rust canvas session and refreshes the native surface. */
  async nativeCanvasUndo(): Promise<boolean> {
    const w = window as unknown as HostWindow;
    const invoke = w.__TAURI_INTERNALS__?.invoke;
    if (typeof invoke !== "function") return false;
    const ok = await invoke<boolean>("hcp_native_canvas_undo").catch(() => false);
    if (ok) w.HcpNative?.requestNativeCanvasRedraw?.();
    return ok;
  },

  /** Triggers redo on the native Rust canvas session and refreshes the native surface. */
  async nativeCanvasRedo(): Promise<boolean> {
    const w = window as unknown as HostWindow;
    const invoke = w.__TAURI_INTERNALS__?.invoke;
    if (typeof invoke !== "function") return false;
    const ok = await invoke<boolean>("hcp_native_canvas_redo").catch(() => false);
    if (ok) w.HcpNative?.requestNativeCanvasRedraw?.();
    return ok;
  },

  /** Executes one layer JSON command on the native Rust session and refreshes the native surface. */
  async nativeCanvasLayerCommand(command: Record<string, unknown>): Promise<string> {
    const w = window as unknown as HostWindow;
    const invoke = w.__TAURI_INTERNALS__?.invoke;
    if (typeof invoke !== "function") return "{}";
    const res = await invoke<string>("hcp_native_canvas_layer", {
      commandJson: JSON.stringify(command),
    }).catch(() => "{}");
    if (command.op !== "list") {
      w.HcpNative?.requestNativeCanvasRedraw?.();
    }
    return res;
  },

  /** Imports an HCPD snapshot into the native Rust session and refreshes the native surface. */
  async nativeCanvasImportState(bytes: Uint8Array): Promise<boolean> {
    const w = window as unknown as HostWindow;
    const invoke = w.__TAURI_INTERNALS__?.invoke;
    if (typeof invoke !== "function") return false;
    const res = await invoke<
      boolean | { ok: boolean; width: number; height: number; docEpoch: number }
    >("hcp_native_canvas_import_state", {
      bytes: bytesToBase64(bytes),
    }).catch(() => false);
    const ok = typeof res === "boolean" ? res : Boolean(res?.ok);
    if (ok) {
      if (res && typeof res === "object" && typeof res.docEpoch === "number") {
        lastNativeDocEpoch = res.docEpoch;
      } else if (lastNativeDocEpoch !== null) {
        lastNativeDocEpoch += 1;
      }
      w.HcpNative?.fitNativeCanvas?.();
      w.HcpNative?.requestNativeCanvasRedraw?.();
    }
    return ok;
  },

  /** Imports stored `.hcpcan` or draft bytes directly inside Rust without crossing WebView. */
  async nativeCanvasImportStored(key: string): Promise<{
    ok: boolean;
    width: number;
    height: number;
    docEpoch: number;
  }> {
    const w = window as unknown as HostWindow;
    const invoke = w.__TAURI_INTERNALS__?.invoke;
    if (typeof invoke !== "function") {
      return { ok: false, width: 0, height: 0, docEpoch: 0 };
    }
    const res = await invoke<{
      ok: boolean;
      width: number;
      height: number;
      docEpoch: number;
    }>("hcp_native_canvas_import_stored", { key }).catch(() => ({
      ok: false,
      width: 0,
      height: 0,
      docEpoch: 0,
    }));
    if (res.ok) {
      lastNativeDocEpoch = res.docEpoch;
      w.HcpNative?.fitNativeCanvas?.();
      w.HcpNative?.requestNativeCanvasRedraw?.();
    }
    return res;
  },

  /** Exports full HCPD snapshot bytes from the native Rust session. */
  async nativeCanvasExportState(): Promise<Uint8Array> {
    const w = window as unknown as HostWindow;
    const invoke = w.__TAURI_INTERNALS__?.invoke;
    if (typeof invoke !== "function") return new Uint8Array();
    const bytes = await invoke<ArrayBuffer | Uint8Array | number[]>("hcp_native_canvas_export_state").catch(
      () => new Uint8Array(0),
    );
    return toUint8Array(bytes);
  },

  /** Exports HCPD draft bytes from the native Rust session for autosave. */
  async nativeCanvasExportDraft(): Promise<Uint8Array> {
    const w = window as unknown as HostWindow;
    const invoke = w.__TAURI_INTERNALS__?.invoke;
    if (typeof invoke !== "function") return new Uint8Array();
    const bytes = await invoke<ArrayBuffer | Uint8Array | number[]>("hcp_native_canvas_export_draft").catch(
      () => new Uint8Array(0),
    );
    return toUint8Array(bytes);
  },

  /** Exports full-resolution composited PNG bytes from the native Rust session. */
  async nativeCanvasExportCompositePng(): Promise<Uint8Array> {
    const w = window as unknown as HostWindow;
    const invoke = w.__TAURI_INTERNALS__?.invoke;
    if (typeof invoke !== "function") return new Uint8Array();
    const bytes = await invoke<ArrayBuffer | Uint8Array | number[]>("hcp_native_canvas_export_composite_png");
    return toUint8Array(bytes);
  },

  /** Exports downsampled thumbnail PNG bytes from the native Rust session. */
  async nativeCanvasExportThumbPng(maxEdge: number): Promise<Uint8Array> {
    const w = window as unknown as HostWindow;
    const invoke = w.__TAURI_INTERNALS__?.invoke;
    if (typeof invoke !== "function") return new Uint8Array();
    const bytes = await invoke<ArrayBuffer | Uint8Array | number[]>("hcp_native_canvas_export_thumb_png", {
      maxEdge: Math.max(1, Math.round(maxEdge)),
    });
    return toUint8Array(bytes);
  },

  /** Reads undo/redo history state JSON from the native Rust session. */
  async nativeCanvasHistoryState(): Promise<string> {
    const w = window as unknown as HostWindow;
    const invoke = w.__TAURI_INTERNALS__?.invoke;
    if (typeof invoke !== "function") return "{}";
    return invoke<string>("hcp_native_canvas_history_state").catch(() => "{}");
  },

  /** Executes a selection command on the native Rust session and returns updated selection state JSON. */
  async nativeCanvasSelectionCommand(command: Record<string, unknown>): Promise<string> {
    const w = window as unknown as HostWindow;
    const invoke = w.__TAURI_INTERNALS__?.invoke;
    if (typeof invoke !== "function") {
      return '{"ok":false,"hasSelection":false,"bounds":null,"outline":{"loops":[]},"hasClipboard":false}';
    }
    const res = await invoke<string>("hcp_native_canvas_selection", {
      commandJson: JSON.stringify(command),
    }).catch(
      () => '{"ok":false,"hasSelection":false,"bounds":null,"outline":{"loops":[]},"hasClipboard":false}',
    );
    if (command.op === "cut" || command.op === "paste") {
      w.HcpNative?.requestNativeCanvasRedraw?.();
    }
    return res;
  },

  /** Executes a shape-editing command (`snapshot`, `apply`, `commit`, `cancel`) on the native Rust session. */
  async nativeCanvasQuickShapeCommand(
    op: "snapshot" | "apply" | "commit" | "cancel",
    commandJson?: string,
  ): Promise<string> {
    const w = window as unknown as HostWindow;
    const invoke = w.__TAURI_INTERNALS__?.invoke;
    if (typeof invoke !== "function") {
      return op === "snapshot" ? "" : '{"ok":false}';
    }
    const res = await invoke<string>("hcp_native_canvas_quick_shape", {
      op,
      commandJson: commandJson ?? null,
    }).catch(() => (op === "snapshot" ? "" : '{"ok":false}'));
    if (op === "apply" || op === "cancel") {
      w.HcpNative?.requestNativeCanvasRedraw?.();
    }
    return res;
  },

  /** Executes a plugin document command on the native Rust session and schedules a redraw for mutating ops. */
  async nativeCanvasPluginDoc(commandJson: string): Promise<string> {
    const w = window as unknown as HostWindow;
    const invoke = w.__TAURI_INTERNALS__?.invoke;
    if (typeof invoke !== "function") {
      return '{"ok":false,"error":"native_unavailable"}';
    }
    const res = await invoke<string>("hcp_native_canvas_plugin_doc", {
      commandJson,
    }).catch(() => '{"ok":false,"error":"ipc_failed"}');
    try {
      const parsed = JSON.parse(commandJson) as { op?: string };
      if (
        parsed.op &&
        parsed.op !== "snapshot" &&
        parsed.op !== "dataGet" &&
        parsed.op !== "dataSet" &&
        parsed.op !== "begin" &&
        parsed.op !== "color" &&
        parsed.op !== "brush"
      ) {
        w.HcpNative?.requestNativeCanvasRedraw?.();
      }
    } catch {
      w.HcpNative?.requestNativeCanvasRedraw?.();
    }
    return res;
  },

  /** Requests an immediate redraw on the native OpenGL / Metal canvas surface. */
  requestNativeCanvasRedraw(): void {
    const w = window as unknown as HostWindow;
    w.HcpNative?.requestNativeCanvasRedraw?.();
  },

  /** Dispatches a Lua plugin host call onto the dedicated native `"hcp-plugin-lua"` worker thread. */
  async nativePluginCall(request: Record<string, unknown>): Promise<string> {
    const w = window as unknown as HostWindow;
    const invoke = w.__TAURI_INTERNALS__?.invoke;
    if (typeof invoke !== "function") {
      throw new Error("原生插件宿主不可用");
    }
    const payload: Record<string, unknown> = { ...request };
    if (payload.bytes instanceof Uint8Array) {
      payload.bytes = bytesToBase64(payload.bytes);
    } else if (payload.bytes instanceof ArrayBuffer) {
      payload.bytes = bytesToBase64(new Uint8Array(payload.bytes));
    }
    delete payload.sab;
    delete payload.id;
    return invoke<string>("hcp_plugin_call", { request: payload });
  },

  /** Installs the main-thread handler answering synchronous shell callbacks from the native Lua plugin thread. */
  bindNativePluginShellHandler(handler: ((rawRequest: string) => Promise<string>) | null): void {
    if (typeof window === "undefined") return;
    const w = window as unknown as HostWindow;
    if (!handler) {
      delete w.__hcpNativePluginShell;
      return;
    }
    w.__hcpNativePluginShell = (id: number, rawRequest: string) => {
      void (async () => {
        let response = '{"ok":false,"error":"宿主调用失败"}';
        try {
          response = await handler(rawRequest);
        } catch (err) {
          response = JSON.stringify({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
        }
        const invoke = w.__TAURI_INTERNALS__?.invoke;
        if (typeof invoke === "function") {
          await invoke<boolean>("hcp_plugin_shell_reply", { id, response }).catch(() => false);
        }
      })();
    };
  },

  /** Syncs whether an interactive canvas plugin tool or `input.stroke` sample listener is active on the native canvas. */
  setNativePluginPointerMode(toolActive: boolean, sampleActive: boolean): void {
    if (typeof window === "undefined") return;
    const w = window as unknown as HostWindow;
    w.HcpNative?.setPluginPointerMode?.(toolActive, sampleActive);
    const invoke = w.__TAURI_INTERNALS__?.invoke;
    if (typeof invoke === "function") {
      void invoke<void>("hcp_native_canvas_set_plugin_tool_active", { active: toolActive }).catch(() => {});
    }
  },

  /** Subscribes to normalized pointer samples emitted by the native canvas while a plugin tool or `input.stroke` is active. */
  onNativePluginPointerSample(cb: (sample: NativePluginPointerSample) => void): () => void {
    ensureNativePluginSampleHook();
    nativePluginSampleListeners.add(cb);
    return () => {
      nativePluginSampleListeners.delete(cb);
    };
  },

  /** Fits the native canvas document back into the view bounds. */
  fitNativeCanvas(): void {
    const w = window as unknown as HostWindow;
    w.HcpNative?.fitNativeCanvas?.();
  },

  /** Forces an immediate refresh of the native UI overlay hit-test rectangles on the next animation frame. */
  scheduleUiOverlayRefresh(): void {
    if (typeof window === "undefined" || !this.hasNativeCanvas()) return;
    window.requestAnimationFrame(() => {
      pushUiOverlayStateNow();
    });
  },

  /** Enables or disables 0°/90°/180°/270° magnetic rotation snapping on the native canvas view. */
  setNativeRotationSnap(enabled: boolean): void {
    const w = window as unknown as HostWindow;
    w.HcpNative?.setRotationSnapEnabled?.(enabled);
  },

  /** Subscribes to native viewport transform changes (scale in physical px/doc px, panX, panY, rotationRad). */
  onNativeCanvasViewport(cb: (vp: NativeCanvasViewport) => void): () => void {
    ensureNativeViewportHook();
    nativeViewportListeners.add(cb);
    return () => {
      nativeViewportListeners.delete(cb);
    };
  },

  /** Subscribes to eyedropper color picks emitted by the native canvas view. */
  onNativeCanvasColorPicked(cb: (hex: string, commit: boolean) => void): () => void {
    ensureNativeColorPickedHook();
    nativeColorPickedListeners.add(cb);
    return () => {
      nativeColorPickedListeners.delete(cb);
    };
  },

  /** Subscribes to stroke-start notifications emitted by the native canvas view. */
  onNativeCanvasStrokeBegan(cb: () => void): () => void {
    ensureNativeStrokeBeganHook();
    nativeStrokeBeganListeners.add(cb);
    return () => {
      nativeStrokeBeganListeners.delete(cb);
    };
  },

  /** Subscribes to stroke-commit notifications emitted by the native canvas view. */
  onNativeCanvasEdit(cb: () => void): () => void {
    ensureNativeEditHook();
    nativeEditListeners.add(cb);
    return () => {
      nativeEditListeners.delete(cb);
    };
  },

  /** Subscribes to discrete multi-finger gestures (`tap-2`, `tap-3`, `tap-4`, `two-swipe-*`, `three-swipe-*`) emitted by the native canvas view. */
  onNativeCanvasTouchGesture(cb: (gesture: string) => void): () => void {
    ensureNativeTouchGestureHook();
    nativeTouchGestureListeners.add(cb);
    return () => {
      nativeTouchGestureListeners.delete(cb);
    };
  },

  /** Syncs fill/wand tolerance, sample-all-layers, ink wetness, and stroke feel to the native Rust session. */
  async nativeCanvasSetToolOptions(opts: {
    tolerance?: number;
    sampleAllLayers?: boolean;
    inkWetness?: number;
    posSmoothing?: number;
    pressureSmoothing?: number;
    startTaper?: number;
    endTaper?: number;
  }): Promise<void> {
    const w = window as unknown as HostWindow;
    const invoke = w.__TAURI_INTERNALS__?.invoke;
    if (typeof invoke !== "function") return;
    await invoke<void>("hcp_native_canvas_set_tool_options", {
      tolerance: opts.tolerance ?? null,
      sampleAllLayers: opts.sampleAllLayers ?? null,
      inkWetness: opts.inkWetness ?? null,
      posSmoothing: opts.posSmoothing ?? null,
      pressureSmoothing: opts.pressureSmoothing ?? null,
      startTaper: opts.startTaper ?? null,
      endTaper: opts.endTaper ?? null,
    }).catch(() => {});
  },
};

// Single-point DIP wiring: inject Tauri native Rust commands into `@hcp/gallery`
// so `packages/gallery` stays completely free of Tauri/window globals.
if (platformHost.isNativeShell()) {
  const invoke = (window as unknown as HostWindow).__TAURI_INTERNALS__!.invoke!;
  registerGalleryNativeBackend({
    loadGallery: (raw, now) => invoke<string>("hcp_gallery_load", { raw, now }),
    applyGallery: (indexJson, commandJson, allowCross) =>
      invoke<string>("hcp_gallery_apply", { indexJson, commandJson, allowCross }),
    exportNativeDraft: async () =>
      toUint8Array(await invoke<ArrayBuffer | Uint8Array | number[]>("hcp_native_canvas_export_draft")),
    exportNativeState: async () =>
      toUint8Array(await invoke<ArrayBuffer | Uint8Array | number[]>("hcp_native_canvas_export_state")),
    createHcpcanDraft: async (docId, width, height, background, hcpdBytes, savedAt, head) =>
      toUint8Array(
        await invoke<ArrayBuffer | Uint8Array | number[]>("hcp_file_hcpcan_create_draft", {
          docId,
          width,
          height,
          background,
          savedAt,
          head: Math.max(0, Math.trunc(head)),
          hcpdBytes: bytesToBase64(hcpdBytes),
        }),
      ),
    putHcpcanDocumentBytes: async (args) => {
      const raw = toUint8Array(
        await invoke<ArrayBuffer | Uint8Array | number[]>(
          "hcp_file_hcpcan_put_document_bytes",
          {
            existingZip:
              args.existingZip && args.existingZip.length > 0
                ? bytesToBase64(args.existingZip)
                : "",
            docId: args.docId,
            width: args.width,
            height: args.height,
            background: args.background,
            savedAt: args.savedAt,
            head: args.head != null && args.head >= 0 ? Math.trunc(args.head) : null,
            opsBytes:
              args.opsBytes && args.opsBytes.length > 0
                ? bytesToBase64(args.opsBytes)
                : null,
            hcpdBytes: bytesToBase64(args.hcpdBytes),
          },
        ),
      );
      if (raw.byteLength < 64) {
        throw new Error("写入工程包失败：返回格式无效");
      }
      const docSha256 = new TextDecoder().decode(raw.subarray(0, 64));
      const zip = raw.subarray(64);
      return { zip, docSha256 };
    },
    readHcpcanManifest: (zip) =>
      invoke<string>("hcp_file_hcpcan_read_manifest", {
        zip: bytesToBase64(zip),
      }).catch(() => ""),
    readHcpcanDocumentBytes: async (zip) =>
      toUint8Array(
        await invoke<ArrayBuffer | Uint8Array | number[]>("hcp_file_hcpcan_read_document_bytes", {
          zip: bytesToBase64(zip),
        }).catch(() => new Uint8Array(0)),
      ),
    readHcpcanOpsBytes: async (zip) =>
      toUint8Array(
        await invoke<ArrayBuffer | Uint8Array | number[]>("hcp_file_hcpcan_read_ops_bytes", {
          zip: bytesToBase64(zip),
        }).catch(() => new Uint8Array(0)),
      ),
    putHcpcanAudioAssetBytes: async (existingZip, assetPath, bytes) =>
      toUint8Array(
        await invoke<ArrayBuffer | Uint8Array | number[]>("hcp_file_hcpcan_put_audio_asset_bytes", {
          existingZip: bytesToBase64(existingZip),
          assetPath,
          bytes: bytesToBase64(bytes),
        }),
      ),
    removeHcpcanAudioAssetBytes: async (existingZip) =>
      toUint8Array(
        await invoke<ArrayBuffer | Uint8Array | number[]>("hcp_file_hcpcan_remove_audio_asset_bytes", {
          existingZip: bytesToBase64(existingZip),
        }),
      ),
    readHcpcanAudioAssetBytes: async (zip, assetPath = "") =>
      toUint8Array(
        await invoke<ArrayBuffer | Uint8Array | number[]>("hcp_file_hcpcan_read_audio_asset_bytes", {
          zip: bytesToBase64(zip),
          assetPath,
        }).catch(() => new Uint8Array(0)),
      ),
    autosaveNativeDraft: (args) =>
      invoke("hcp_native_canvas_autosave_draft", {
        docId: args.docId,
        background: args.background,
        savedAt: args.savedAt,
        draftBlobRev: args.draftBlobRev ?? null,
        viewJson: args.viewJson ?? null,
        viewBlobRev: args.viewBlobRev ?? null,
        expectedDocEpoch: args.expectedDocEpoch ?? null,
      }),
    saveNativeProject: (args) =>
      invoke("hcp_native_canvas_save_project", {
        docId: args.docId,
        background: args.background,
        savedAt: args.savedAt,
        projectBlobRev: args.projectBlobRev ?? null,
        viewJson: args.viewJson ?? null,
        viewBlobRev: args.viewBlobRev ?? null,
        thumbBlobRev: args.thumbBlobRev ?? null,
        audioMode: args.audioMode ?? null,
        audioAssetPath: args.audioAssetPath ?? null,
        audioBytes:
          args.audioBytes && args.audioBytes.length > 0
            ? bytesToBase64(args.audioBytes)
            : null,
      }),
    loadNativeOpenMeta: (docId) =>
      invoke("hcp_native_canvas_load_open_meta", { docId }),
    importNativeStoredState: (key) =>
      platformHost.nativeCanvasImportStored(key),
    readNativeStoredAudio: async (key, assetPath = "") =>
      toUint8Array(
        await invoke<ArrayBuffer | Uint8Array | number[]>(
          "hcp_native_canvas_read_stored_audio",
          { key, assetPath },
        ).catch(() => new Uint8Array(0)),
      ),
    psdToHcpd: async (bytes) =>
      toUint8Array(
        await invoke<ArrayBuffer | Uint8Array | number[]>("hcp_file_psd_to_hcpd", {
          bytes: bytesToBase64(bytes),
        }),
      ),
    hcpcan: (requestJson) =>
      invoke<string>("hcp_file_hcpcan", { requestJson }),
    decodePackageV0: (requestJson) =>
      invoke<string>("hcp_file_decode_v0", { requestJson }),
    decodePackageV1: (requestJson) =>
      invoke<string>("hcp_file_decode_v1", { requestJson }),
    encodeAbcbru: (requestJson) =>
      invoke<string>("hcp_file_encode_abcbru", { requestJson }),
    decodeAbcbru: (text) =>
      invoke<string>("hcp_file_decode_abcbru", { text }),
  });
}
