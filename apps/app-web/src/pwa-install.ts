// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Install prompt for the gallery settings button.
 *
 * Chromium fires `beforeinstallprompt` once the production build has a
 * manifest and a service worker. We keep that event and let the settings
 * button call it, instead of letting the browser show its own bar first.
 * Dev does not register a worker, so the prompt stays absent there.
 */

import { reactive } from "vue";

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

let deferred: BeforeInstallPromptEvent | null = null;

/** Shared install state for the gallery settings panel. */
export const pwaInstall = reactive({
  /** True after the browser offers an install prompt. */
  canPrompt: false,
  /** True when this window is already the installed app. */
  installed: isStandalone(),
});

/** True when launched from the home screen or an installed window. */
function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const ios = navigator as Navigator & { standalone?: boolean };
  return window.matchMedia("(display-mode: standalone)").matches || ios.standalone === true;
}

/** Remembers the install event. Call once at startup, including in dev. */
export function installPwaPromptListener(): void {
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferred = event as BeforeInstallPromptEvent;
    pwaInstall.canPrompt = true;
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    pwaInstall.canPrompt = false;
    pwaInstall.installed = true;
  });
}

/**
 * Opens the system install dialog.
 * Returns false when this browser never offered a prompt.
 */
export async function promptPwaInstall(): Promise<boolean> {
  if (!deferred) return false;
  await deferred.prompt();
  const choice = await deferred.userChoice;
  deferred = null;
  pwaInstall.canPrompt = false;
  if (choice.outcome === "accepted") pwaInstall.installed = true;
  return choice.outcome === "accepted";
}

/**
 * Registers the production service worker.
 * Skipped in dev so a cached shell cannot hide the latest source.
 */
export function registerProductionServiceWorker(): void {
  if (!import.meta.env.PROD) return;
  // Tauri bundles static assets inside the app; a service worker is unnecessary and can pin stale code.
  if ("__TAURI_INTERNALS__" in window) return;
  if (!("serviceWorker" in navigator)) return;
  void import("virtual:pwa-register").then(({ registerSW }) => {
    registerSW({ immediate: true });
  });
}
