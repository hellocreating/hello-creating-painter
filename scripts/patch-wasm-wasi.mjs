// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/**
 * wasm-bindgen emits one bare JS import per WASI function and does not merge
 * them into a single import object. Replace those imports with the browser
 * shim before Vite sees the generated loader.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { WASI_IMPORT_NAMES } from "../packages/gallery/src/wasi-shim.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const wasm = resolve(root, "packages/gallery/src/wasm/hcp_wasm_bg.wasm");
const required = WebAssembly.Module.imports(new WebAssembly.Module(readFileSync(wasm)))
  .filter((entry) => entry.module === "wasi_snapshot_preview1")
  .map((entry) => entry.name);
const missing = required.filter((name) => !WASI_IMPORT_NAMES.includes(name));
if (missing.length > 0) {
  throw new Error(`Browser WASI shim is missing: ${missing.join(", ")}`);
}

const loader = resolve(root, "packages/gallery/src/wasm/hcp_wasm.js");
let code = readFileSync(loader, "utf8");

if (code.includes("__hcpWasiImports")) {
  console.log("WASI shim already injected");
  process.exit(0);
}

const wasiImport = /^import \* as (\w+) from ["']wasi_snapshot_preview1["'];?\s*$/gm;
const names = [];
code = code.replace(wasiImport, (_line, name) => {
  names.push(name);
  return "";
});
if (names.length === 0) {
  throw new Error("No WASI imports found in hcp_wasm.js; wasm-bindgen output changed");
}
for (const name of names) {
  code = code.replace(
    new RegExp(`^\\s*["']wasi_snapshot_preview1["']\\s*:\\s*${name},?\\s*$`, "gm"),
    "",
  );
  if (new RegExp(`\\b${name}\\b`).test(code)) {
    throw new Error(`WASI import ${name} is still referenced after removal`);
  }
}
if (/["']wasi_snapshot_preview1["']\s*:\s*\w+/.test(code)) {
  throw new Error("Unpatched WASI import object remains in hcp_wasm.js");
}

const firstImport = code.search(/^import /m);
if (firstImport < 0) throw new Error("hcp_wasm.js has no imports");
code =
  code.slice(0, firstImport) +
  'import { createWasiImports } from "../wasi-shim.js";\n' +
  code.slice(firstImport);

const wasmDecl = /^let wasmModule, wasmInstance, wasm;$/m;
if (!wasmDecl.test(code)) throw new Error("wasm-bindgen wasm variable declaration changed");
code = code.replace(
  wasmDecl,
  (line) => `${line}\nconst __hcpWasiImports = createWasiImports(() => wasm.memory);`,
);

const bgModule = /["']\.\/hcp_wasm_bg\.js["']\s*:\s*\w+,/;
if (!bgModule.test(code)) throw new Error("wasm-bindgen import object shape changed");
code = code.replace(
  bgModule,
  (entry) => `${entry}\n        "wasi_snapshot_preview1": __hcpWasiImports,`,
);

writeFileSync(loader, code);
console.log(`Injected browser WASI imports into ${loader}`);
