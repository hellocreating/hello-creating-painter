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
const wasmBytes = readFileSync(wasm);
const required = WebAssembly.Module.imports(new WebAssembly.Module(wasmBytes))
  .filter((entry) => entry.module === "wasi_snapshot_preview1")
  .map((entry) => entry.name);
const missing = required.filter((name) => !WASI_IMPORT_NAMES.includes(name));
if (missing.length > 0) {
  throw new Error(`Browser WASI shim is missing: ${missing.join(", ")}`);
}

/** Reads an unsigned LEB128 integer from `bytes` starting at `offset`. */
function readUleb128(bytes, offset) {
  let val = 0;
  let shift = 0;
  let pos = offset;
  while (true) {
    const byte = bytes[pos++];
    val |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return [val, pos];
    shift += 7;
  }
}

/**
 * Ensures Lua and wasm-bindgen export wrappers do not emit modern `try_table`
 * (opcode 0x1f / 31), which crashes Safari / iPadOS < 18.4 on module parse.
 */
function assertNoModernTryTable(bytes) {
  let pos = 8;
  let fnImports = 0;
  let codeStart = -1;
  const names = new Map();
  const decoder = new TextDecoder();

  while (pos < bytes.length) {
    const secId = bytes[pos++];
    const [secLen, bodyStart] = readUleb128(bytes, pos);
    const bodyEnd = bodyStart + secLen;
    if (secId === 2) {
      let [cnt, p] = readUleb128(bytes, bodyStart);
      for (let i = 0; i < cnt; i += 1) {
        let len;
        [len, p] = readUleb128(bytes, p);
        p += len;
        [len, p] = readUleb128(bytes, p);
        p += len;
        const kind = bytes[p++];
        if (kind === 0) {
          fnImports += 1;
          [, p] = readUleb128(bytes, p);
        } else if (kind === 1) {
          p += 1;
          let flags;
          [flags, p] = readUleb128(bytes, p);
          [, p] = readUleb128(bytes, p);
          if (flags & 1) [, p] = readUleb128(bytes, p);
        } else if (kind === 2) {
          let flags;
          [flags, p] = readUleb128(bytes, p);
          [, p] = readUleb128(bytes, p);
          if (flags & 1) [, p] = readUleb128(bytes, p);
        } else if (kind === 3) {
          p += 2;
        } else if (kind === 4) {
          p += 1;
          [, p] = readUleb128(bytes, p);
        }
      }
    } else if (secId === 10) {
      codeStart = bodyStart;
    } else if (secId === 0) {
      const [nameLen, namePos] = readUleb128(bytes, bodyStart);
      const secName = decoder.decode(bytes.subarray(namePos, namePos + nameLen));
      if (secName === "name") {
        let p = namePos + nameLen;
        while (p < bodyEnd) {
          const subId = bytes[p++];
          const [subLen, subStart] = readUleb128(bytes, p);
          if (subId === 1) {
            let [cnt, q] = readUleb128(bytes, subStart);
            for (let i = 0; i < cnt; i += 1) {
              let idx;
              let slen;
              [idx, q] = readUleb128(bytes, q);
              [slen, q] = readUleb128(bytes, q);
              names.set(idx, decoder.decode(bytes.subarray(q, q + slen)));
              q += slen;
            }
          }
          p = subStart + subLen;
        }
      }
    }
    pos = bodyEnd;
  }

  if (codeStart < 0 || names.size === 0) return;
  let [cnt, p] = readUleb128(bytes, codeStart);
  const offenders = [];
  for (let i = 0; i < cnt; i += 1) {
    let blen;
    [blen, p] = readUleb128(bytes, p);
    const fnName = names.get(i + fnImports) ?? "";
    if (fnName === "luaD_rawrunprotected" || fnName.endsWith(" sp wrapper")) {
      const body = bytes.subarray(p, p + blen);
      for (let j = 0; j + 2 < body.length; j += 1) {
        if (body[j] === 0x1f && (body[j + 1] === 0x40 || body[j + 1] === 0x7f) && body[j + 2] === 0x01) {
          offenders.push(fnName);
          break;
        }
      }
    }
    p += blen;
  }
  if (offenders.length > 0) {
    throw new Error(
      `WASM contains modern try_table (opcode 0x1f) incompatible with Safari < 18.4 in ${offenders.length} function(s): ${offenders.slice(0, 5).join(", ")}`,
    );
  }
  console.log("Verified Safari < 18.4 Wasm EH compatibility (0 try_table in Lua/sp wrappers)");
}

assertNoModernTryTable(wasmBytes);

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
