import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import path from "node:path";

/**
 * Vite config for the still-image Web shell; aliases workspace packages.
 */
export default defineConfig({
  root: path.resolve(__dirname),
  plugins: [vue()],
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
  resolve: {
    alias: {
      "@hcp/brush-api": path.resolve(__dirname, "../../packages/brush-api/src/index.ts"),
      "@hcp/brush-engine-ink": path.resolve(__dirname, "../../packages/brush-engine-ink/src/index.ts"),
      "@hcp/brush-engine-stub": path.resolve(
        __dirname,
        "../../packages/brush-engine-stub/src/index.ts"
      ),
      "@hcp/gallery": path.resolve(__dirname, "../../packages/gallery/src/index.ts"),
    },
  },
});
