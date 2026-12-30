// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";
import path from "node:path";
import { execSync } from "node:child_process";

function resolveBuildCommit(): string {
  const envSha = process.env.GITHUB_SHA?.trim();
  if (envSha) return envSha.slice(0, 7);
  try {
    return execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] })
      .toString("utf8")
      .trim();
  } catch {
    return "dev";
  }
}

const BUILD_COMMIT = resolveBuildCommit();

/**
 * Vite config for the still-image Web shell; aliases workspace packages.
 * The PWA plugin only emits a service worker on `vite build`. Dev stays
 * uncached so a stale worker cannot pin a half-reloaded page.
 */
export default defineConfig({
  root: path.resolve(__dirname),
  define: {
    __HCP_BUILD_COMMIT__: JSON.stringify(BUILD_COMMIT),
  },
  plugins: [
    tailwindcss(),
    vue(),
    VitePWA({
      registerType: "autoUpdate",
      injectRegister: null,
      includeAssets: ["pwa-192.png", "pwa-512.png", "manifest.webmanifest"],
      manifest: false,
      workbox: {
        globPatterns: ["**/*.{js,css,html,wasm,png,svg,ico,webmanifest}"],
        // The Lua runtime is compiled into the same wasm, which is larger than the 2 MiB default.
        maximumFileSizeToCacheInBytes: 20 * 1024 * 1024,
      },
      devOptions: { enabled: false },
    }),
  ],
  server: {
    host: "127.0.0.1",
    port: 5173,
    open: false,
    // Enable SharedArrayBuffer for optional sync worker bridges in local dev.
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
    },
  },
  preview: {
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
    },
  },
  resolve: {
    alias: {
      "@hcp/brush-api": path.resolve(__dirname, "../../packages/brush-api/src/index.ts"),
      "@hcp/brush-engine-stub": path.resolve(
        __dirname,
        "../../packages/brush-engine-stub/src/index.ts"
      ),
      "@hcp/collab/settings": path.resolve(__dirname, "../../packages/collab/src/settings.ts"),
      "@hcp/collab": path.resolve(__dirname, "../../packages/collab/src/index.ts"),
      "@hcp/gallery": path.resolve(__dirname, "../../packages/gallery/src/index.ts"),
    },
  },
});
