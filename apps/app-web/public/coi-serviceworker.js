// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Fallback Cross-Origin Isolation Service Worker.
 *
 * When a CDN/edge layer (such as ESA) strips or omits COOP/COEP headers,
 * browsers disable SharedArrayBuffer. This worker intercepts same-origin
 * responses and injects COOP (`same-origin`) + COEP (`credentialless`) so
 * `window.crossOriginIsolated` becomes true without blocking third-party
 * stylesheets/fonts that lack CORP headers.
 */
if (typeof window === "undefined") {
  self.addEventListener("install", () => {
    self.skipWaiting();
  });

  self.addEventListener("activate", (event) => {
    event.waitUntil(self.clients.claim());
  });

  self.addEventListener("fetch", (event) => {
    const req = event.request;
    if (req.cache === "only-if-cached" && req.mode !== "same-origin") {
      return;
    }
    const url = new URL(req.url);
    if (url.origin !== self.location.origin) {
      return;
    }

    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.status === 0) return res;
          const headers = new Headers(res.headers);
          if (!headers.has("Cross-Origin-Opener-Policy")) {
            headers.set("Cross-Origin-Opener-Policy", "same-origin");
          }
          if (!headers.has("Cross-Origin-Embedder-Policy")) {
            headers.set("Cross-Origin-Embedder-Policy", "credentialless");
          }
          return new Response(res.body, {
            status: res.status,
            statusText: res.statusText,
            headers,
          });
        })
        .catch(() => fetch(req)),
    );
  });
} else if (!window.crossOriginIsolated && window.isSecureContext && "serviceWorker" in navigator) {
  const RELOAD_FLAG = "hcp-coi-sw-reloaded";
  const scriptEl = document.currentScript;
  const swUrl = scriptEl && scriptEl.src ? scriptEl.src : "/coi-serviceworker.js";

  navigator.serviceWorker
    .register(swUrl)
    .then((reg) => {
      if (reg.active && !navigator.serviceWorker.controller) {
        if (!window.sessionStorage.getItem(RELOAD_FLAG)) {
          window.sessionStorage.setItem(RELOAD_FLAG, "1");
          window.location.reload();
        }
        return;
      }
      reg.addEventListener("updatefound", () => {
        const worker = reg.installing;
        if (!worker) return;
        worker.addEventListener("statechange", () => {
          if (worker.state === "activated" && !window.crossOriginIsolated) {
            if (!window.sessionStorage.getItem(RELOAD_FLAG)) {
              window.sessionStorage.setItem(RELOAD_FLAG, "1");
              window.location.reload();
            }
          }
        });
      });
    })
    .catch(() => {
      // Service worker registration may fail in restricted private contexts.
    });
}
