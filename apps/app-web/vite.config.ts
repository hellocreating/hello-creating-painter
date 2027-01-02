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
import { SITE_INFO } from "./src/site-info";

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
const MOBILE_NO_WASM = process.env.HCP_MOBILE_NO_WASM === "1";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/** Injects legal/site metadata from `src/site-info.ts` (or VITE_SITE_ICP_* env) into index.html. */
function siteInfoPlugin() {
  const icpNumber = process.env.VITE_SITE_ICP_NUMBER?.trim() || SITE_INFO.icpNumber;
  const icpUrl = process.env.VITE_SITE_ICP_URL?.trim() || SITE_INFO.icpUrl;
  return {
    name: "hcp-site-info",
    transformIndexHtml(html: string) {
      // Native mobile bundles do not publish a website homepage footer.
      let cleaned = html;
      if (MOBILE_NO_WASM) {
        cleaned = cleaned
          .replace(/\s*<!--\s*ICP:[\s\S]*?-->/i, "")
          .replace(/\s*<footer[^>]*class="[^"]*\bsite-footer\b[^"]*"[^>]*>[\s\S]*?<\/footer>/i, "");
      }
      return cleaned
        .replaceAll("__SITE_ICP_NUMBER__", escapeHtml(icpNumber))
        .replaceAll("__SITE_ICP_URL__", escapeHtml(icpUrl))
        .replaceAll("__SITE_PRIVACY_URL__", escapeHtml(SITE_INFO.privacyUrl));
    },
  };
}

/**
 * Virtual stub plugin used when building the mobile native shell (`HCP_MOBILE_NO_WASM=1`).
 * Native Android/iOS shells route gallery/file/canvas directly to Rust and never load WASM.
 */
function mobileNoWasmPlugin() {
  const STUB_JS_ID = "\0hcp-wasm-stub";
  const STUB_URL_ID = "\0hcp-wasm-url-stub";
  return {
    name: "hcp-mobile-no-wasm",
    enforce: "pre" as const,
    resolveId(id: string) {
      if (!MOBILE_NO_WASM) return null;
      if (id.includes("hcp_wasm_bg.wasm")) return STUB_URL_ID;
      if (id.includes("hcp_wasm.js")) return STUB_JS_ID;
      return null;
    },
    load(id: string) {
      if (id === STUB_URL_ID) return 'export default "";';
      if (id === STUB_JS_ID) {
        const noopNames = [
          "core_animation", "core_bump_next_rev", "core_cel_thumb_at", "core_confirm_spill_chunk",
          "core_dirty_rects", "core_document_export", "core_document_export_draft", "core_document_import",
          "core_export_composite", "core_export_frame_at", "core_export_frame_at_transparent", "core_export_psd",
          "core_frame", "core_frame_rect", "core_frame_thumb", "core_frame_thumb_at",
          "core_history_state", "core_last_dirty", "core_layer", "core_layer_rgba",
          "core_layer_thumb", "core_load_rgba", "core_open", "core_open_animation",
          "core_open_painting", "core_paper_alpha", "core_paper_hex", "core_peek_spill_chunk",
          "core_picked", "core_plugin_doc", "core_quick_shape_apply", "core_quick_shape_cancel",
          "core_quick_shape_commit", "core_quick_shape_drag", "core_quick_shape_hold", "core_quick_shape_perfect", "core_quick_shape_snapshot",
          "core_redo", "core_restore_spill_chunk", "core_selection_all", "core_selection_clear",
          "core_selection_clipboard", "core_selection_copy", "core_selection_cut", "core_selection_info",
          "core_selection_invert", "core_selection_mask", "core_selection_outline", "core_selection_paste",
          "core_selection_polygon", "core_set_brush", "core_set_feel", "core_set_ink_wetness",
          "core_set_sample_all_layers", "core_set_selection_mode", "core_set_tolerance", "core_set_view_rotation", "core_stroke",
          "core_stroke_batch", "core_undo", "core_undo_label", "core_update_open_shape_style", "core_willow_preview",
          "file_decode_abcbru", "file_decode_v0", "file_decode_v1", "file_encode_abcbru",
          "file_encode_v0", "file_encode_v1", "file_hcpcan", "file_hcpcan_create_draft",
          "file_hcpcan_last_sha256", "file_hcpcan_put_audio_asset_bytes", "file_hcpcan_put_document_bytes",
          "file_hcpcan_read_audio_asset_bytes", "file_hcpcan_read_document_bytes", "file_hcpcan_read_manifest",
          "file_hcpcan_read_ops_bytes", "file_hcpcan_remove_audio_asset_bytes", "file_psd",
          "file_psd_last_error", "file_psd_to_hcpd", "gallery_apply", "gallery_load", "gallery_query",
          "plugin_activate", "plugin_brushes", "plugin_command_enabled", "plugin_commands",
          "plugin_deactivate", "plugin_event", "plugin_export", "plugin_formats",
          "plugin_import", "plugin_inspect", "plugin_panel_event", "plugin_panels",
          "plugin_pointer", "plugin_probe", "plugin_rails", "plugin_run",
          "plugin_samples", "plugin_task_item", "plugin_tools", "view_command",
        ];
        const exports = noopNames
          .map((n) => `export function ${n}() { throw new Error("WASM disabled in native mobile build: ${n}"); }`)
          .join("\n");
        return `export default async function init() {}\n${exports}\n`;
      }
      return null;
    },
  };
}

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
  worker: {
    plugins: () => [mobileNoWasmPlugin()],
  },
  plugins: [
    mobileNoWasmPlugin(),
    siteInfoPlugin(),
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
      "@hcp/gallery": path.resolve(__dirname, "../../packages/gallery/src/index.ts"),
    },
  },
});
