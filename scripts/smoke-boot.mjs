#!/usr/bin/env node

// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Production-boot smoke: serve apps/app-web/dist, open the gallery, assert
 * there is no 「启动失败」 banner and the page console has no TDZ errors.
 *
 * Expects `npm run build` (or at least app-web dist) already done.
 * Usage: node scripts/smoke-boot.mjs
 */
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = join(fileURLToPath(new URL("..", import.meta.url)));
const dist = join(root, "apps/app-web/dist");
const indexHtml = join(dist, "index.html");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".json": "application/json",
  ".map": "application/json",
};

const TDZ_RE = /Cannot access '.+' before initialization/;
const BOOT_FAIL = /启动失败/;

if (!existsSync(indexHtml)) {
  console.error(`smoke:boot: missing ${indexHtml} — run npm run build first`);
  process.exit(1);
}

/** Minimal static file server for the Vite dist folder. */
function listenStatic() {
  const server = createServer((req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    let file = normalize(join(dist, decodeURIComponent(url.pathname)));
    if (!file.startsWith(dist)) {
      res.writeHead(403);
      res.end();
      return;
    }
    if (existsSync(file) && statSync(file).isDirectory()) {
      file = join(file, "index.html");
    }
    if (!existsSync(file) || statSync(file).isDirectory()) {
      res.writeHead(404);
      res.end();
      return;
    }
    const type = MIME[extname(file)] || "application/octet-stream";
    res.writeHead(200, { "Content-Type": type });
    res.end(readFileSync(file));
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

const server = await listenStatic();
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}/`;

const consoleLines = [];
const browser = await chromium.launch();
let exitCode = 0;

try {
  const page = await browser.newPage();
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      consoleLines.push(msg.text());
    }
  });
  page.on("pageerror", (err) => {
    consoleLines.push(err.message);
  });

  await page.goto(baseUrl, { waitUntil: "networkidle", timeout: 120_000 });
  await page.waitForTimeout(3000);

  const bootVisible = await page.locator(".boot-error").isVisible().catch(() => false);
  if (bootVisible) {
    const text = await page.locator(".boot-error").innerText();
    console.error(`smoke:boot: boot-error banner: ${text}`);
    exitCode = 1;
  }

  const blob = consoleLines.join("\n");
  if (BOOT_FAIL.test(blob) || consoleLines.some((line) => TDZ_RE.test(line))) {
    console.error("smoke:boot: console TDZ / boot failure:\n", blob);
    exitCode = 1;
  }

  if (exitCode === 0) {
    console.log("smoke:boot: OK");
  }
} finally {
  await browser.close();
  server.close();
}

process.exit(exitCode);