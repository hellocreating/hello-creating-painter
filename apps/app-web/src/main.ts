// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Web shell entry: Vue app with gallery first, then the still board.
 * Kicks off WASM/gallery initialization before Vue mounts so download and
 * compilation overlap with initial rendering.
 */

import { createApp } from "vue";
import { initGalleryCore } from "@hcp/gallery";
import "./styles.css";
import App from "./App.vue";
import { installBrowserGuards } from "./browser-guards";
import { initShellPlatform } from "./platform";
import { installPwaPromptListener, registerProductionServiceWorker } from "./pwa-install";

// Theme and platform must be tagged before the first shell renders, otherwise
// the platform token overrides and color-scheme arrive a frame late.
initShellPlatform();
installBrowserGuards();
installPwaPromptListener();
registerProductionServiceWorker();
// Start loading the gallery/WASM core in parallel with Vue app creation and mount.
void initGalleryCore().catch(() => undefined);

const appRoot = document.querySelector<HTMLElement>("#app");
if (!appRoot) {
  throw new Error("#app root missing");
}

createApp(App).mount(appRoot);
