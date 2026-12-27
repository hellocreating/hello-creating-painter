// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Single-point frontend platform host adapter (Dependency Inversion boundary).
 *
 * UI components and utilities (`App.vue`, `download.ts`, etc.) MUST NOT access
 * `window.__TAURI_INTERNALS__`, `window.HcpNative`, or `window.__hcpAndroid*`
 * directly — every OS/container capability goes through `platformHost` here.
 */

type HcpNativeInterface = {
  saveFile?: (fileName: string, mimeType: string, base64Data: string) => void;
  shareFile?: (fileName: string, mimeType: string, base64Data: string) => void;
};

type HostWindow = {
  __TAURI_INTERNALS__?: {
    invoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  };
  HcpNative?: HcpNativeInterface;
  __hcpAndroidBack?: () => boolean;
  __hcpAndroidPause?: () => void;
};

export type PlatformLifecycleHandlers = {
  onBack: () => boolean;
  onPause: () => void;
};

/** Encodes a `Blob` into raw base64 (without `data:` prefix) for native bridge calls. */
async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/** Single-point platform host facade used by the frontend shell. */
export const platformHost = {
  /** True when running inside a native container (Tauri Android / iOS / desktop). */
  isNativeShell(): boolean {
    if (typeof window === "undefined") return false;
    return typeof (window as unknown as HostWindow).__TAURI_INTERNALS__?.invoke === "function";
  },

  /** True when the native container exposes an OS-level file save dialog (`FileDialogPort`). */
  hasNativeFileDialog(): boolean {
    if (typeof window === "undefined") return false;
    return typeof (window as unknown as HostWindow).HcpNative?.saveFile === "function";
  },

  /** Saves `blob` via the native OS "Save As" picker when available. */
  async saveFile(blob: Blob, fileName: string, mimeType: string): Promise<boolean> {
    const bridge = (window as unknown as HostWindow).HcpNative;
    if (typeof bridge?.saveFile !== "function") return false;
    const base64 = await blobToBase64(blob);
    bridge.saveFile(fileName, mimeType || "application/octet-stream", base64);
    return true;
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
};
