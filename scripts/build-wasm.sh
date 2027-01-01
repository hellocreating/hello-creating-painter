#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 baitang_bt
# SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
#
# SPDX-License-Identifier: MPL-2.0
#
# Builds hcp-wasm with the vendored Lua C runtime for the browser.
# Linux: install wasi-libc + clang, or point WASI_SDK_PATH at a WASI SDK.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

cc="${WASI_CC:-clang}"
ar="${WASI_AR:-llvm-ar}"

if [[ -n "${WASI_SDK_PATH:-}" ]]; then
  sysroot="$WASI_SDK_PATH/share/wasi-sysroot"
  cc="$WASI_SDK_PATH/bin/clang"
  ar="$WASI_SDK_PATH/bin/llvm-ar"
  libdir="$sysroot/lib/wasm32-wasip1"
  rustflags="-Lnative=$libdir -Lnative=$libdir/eh -lstatic=c -lstatic=c++abi -lstatic=unwind -lstatic=wasi-emulated-process-clocks"
else
  if [[ -n "${WASI_SYSROOT:-}" ]]; then
    sysroot="$WASI_SYSROOT"
  elif [[ -f /usr/lib/wasm32-wasi/libc.a && -d /usr/include/wasm32-wasi ]]; then
    sysroot="/usr"
  else
    echo "WASI libc not found. Install wasi-libc (Ubuntu/Debian) or set WASI_SDK_PATH." >&2
    exit 1
  fi

  if [[ -f "$sysroot/lib/wasm32-wasi/libc.a" ]]; then
    libdir="$sysroot/lib/wasm32-wasi"
  elif [[ -f "$sysroot/lib/wasm32-wasip1/libc.a" ]]; then
    libdir="$sysroot/lib/wasm32-wasip1"
  else
    echo "Could not find libc.a under $sysroot." >&2
    exit 1
  fi
  rustflags="-Lnative=$libdir -lstatic=c -lstatic=wasi-emulated-process-clocks"
fi

if ! command -v "$cc" >/dev/null 2>&1; then
  echo "C compiler '$cc' not found. Install clang or set WASI_CC." >&2
  exit 1
fi
if ! command -v "$ar" >/dev/null 2>&1; then
  echo "llvm-ar '$ar' not found. Install llvm or set WASI_AR." >&2
  exit 1
fi
if ! command -v wasm-bindgen >/dev/null 2>&1; then
  echo "wasm-bindgen not found. Install wasm-bindgen-cli 0.2.130." >&2
  exit 1
fi

export HCP_WASI_REAL_CC="$cc"
export CC_wasm32_unknown_unknown="$root/scripts/wasi-cc-wrapper.sh"
export AR_wasm32_unknown_unknown="$ar"
export CFLAGS_wasm32_unknown_unknown="--target=wasm32-wasip1 --sysroot=$sysroot"
export CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS="$rustflags"

cargo build -p hcp-wasm --target wasm32-unknown-unknown --release
wasm-bindgen --target web \
  --out-dir packages/gallery/src/wasm \
  --out-name hcp_wasm \
  "${CARGO_TARGET_DIR:-target}/wasm32-unknown-unknown/release/hcp_wasm.wasm"
node scripts/patch-wasm-wasi.mjs
