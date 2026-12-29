// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Minimal browser WASI Preview 1 imports for the Lua runtime embedded through
 * mlua. Pipe descriptors 0/1/2 are emulated so Lua's stdio works; file-system
 * calls are denied. The wasm-bindgen loader injects this object.
 */
export const WASI_IMPORT_NAMES = Object.freeze([
  "environ_get",
  "environ_sizes_get",
  "clock_time_get",
  "fd_close",
  "fd_fdstat_get",
  "fd_fdstat_set_flags",
  "fd_prestat_get",
  "fd_prestat_dir_name",
  "fd_read",
  "fd_renumber",
  "fd_seek",
  "fd_write",
  "path_open",
  "path_remove_directory",
  "path_rename",
  "path_unlink_file",
  "proc_exit",
  "random_get",
]);

export function createWasiImports(getMemory) {
  const view = () => new DataView(getMemory().buffer);
  const bytes = () => new Uint8Array(getMemory().buffer);
  const u32 = (ptr, value) => view().setUint32(ptr >>> 0, value >>> 0, true);
  const decoder = new TextDecoder();

  function fdWrite(fd, iovs, iovsLen, nwritten) {
    if (fd !== 1 && fd !== 2) return 8; // EBADF
    const dv = view();
    const memory = bytes();
    let total = 0;
    let output = "";
    for (let i = 0; i < iovsLen; i += 1) {
      const base = (iovs + i * 8) >>> 0;
      const ptr = dv.getUint32(base, true) >>> 0;
      const len = dv.getUint32(base + 4, true) >>> 0;
      total += len;
      output += decoder.decode(memory.subarray(ptr, ptr + len), { stream: true });
    }
    output += decoder.decode();
    if (output.length > 0) {
      if (fd === 2) console.error(output);
      else console.log(output);
    }
    u32(nwritten, total);
    return 0;
  }

  function fdFdstatGet(fd, ptr) {
    if (fd !== 0 && fd !== 1 && fd !== 2) return 8; // EBADF
    const dv = view();
    const base = ptr >>> 0;
    for (let i = 0; i < 24; i += 1) dv.setUint8(base + i, 0);
    dv.setUint8(base, 2); // character device
    return 0;
  }

  return {
    environ_get: () => 0,
    environ_sizes_get: (countPtr, sizePtr) => {
      u32(countPtr, 0);
      u32(sizePtr, 0);
      return 0;
    },
    clock_time_get: (_clockId, _precision, timePtr) => {
      view().setBigUint64(timePtr >>> 0, BigInt(Date.now()) * 1_000_000n, true);
      return 0;
    },
    fd_close: (fd) => (fd >= 0 && fd <= 2 ? 0 : 8),
    fd_fdstat_get: fdFdstatGet,
    fd_fdstat_set_flags: (fd) => (fd >= 0 && fd <= 2 ? 0 : 8),
    fd_prestat_get: () => 8,
    fd_prestat_dir_name: () => 8,
    fd_read: (fd, _iovs, _iovsLen, nreadPtr) => {
      if (fd !== 0) return 8;
      u32(nreadPtr, 0);
      return 0;
    },
    fd_renumber: () => 8,
    fd_seek: () => 70, // ESPIPE
    fd_write: fdWrite,
    path_open: () => 2, // EACCES
    path_remove_directory: () => 2,
    path_rename: () => 2,
    path_unlink_file: () => 2,
    proc_exit: (code) => {
      throw new Error(`Lua plugin process exited (${code})`);
    },
    random_get: (ptr, len) => {
      const target = bytes();
      const start = ptr >>> 0;
      const length = len >>> 0;
      let offset = 0;
      if (globalThis.crypto?.getRandomValues) {
        while (offset < length) {
          const end = Math.min(offset + 65536, length);
          globalThis.crypto.getRandomValues(target.subarray(start + offset, start + end));
          offset = end;
        }
      } else {
        for (let i = 0; i < length; i += 1) target[start + i] = Math.floor(Math.random() * 256);
      }
      return 0;
    },
  };
}
