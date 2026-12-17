// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Web shell entry: Vue app with gallery first, then the still board.
 * Element Plus is registered globally; its dark CSS variables follow the
 * `dark` class that platform.ts keeps in sync with `data-theme`.
 */

import { createApp } from "vue";
import ElementPlus from "element-plus";
import "element-plus/dist/index.css";
import "element-plus/theme-chalk/dark/css-vars.css";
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

const appRoot = document.querySelector<HTMLElement>("#app");
if (!appRoot) {
  throw new Error("#app root missing");
}

createApp(App).use(ElementPlus).mount(appRoot);
