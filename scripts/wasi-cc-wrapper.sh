#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 baitang_bt
#
# SPDX-License-Identifier: MPL-2.0
#
# Wraps the WASI C compiler so vendored lua-src emits legacy WebAssembly EH
# (try/catch, supported since Safari 15.2 / Chrome 95 / Firefox 100) instead of
# modern try_table (opcode 0x1f / 31), which Safari / iPadOS < 18.4 rejects with
# "invalid opcode 31". wasm-bindgen 0.2.130 then auto-detects Legacy EH and
# generates matching legacy export wrappers.
set -euo pipefail

real_cc="${HCP_WASI_REAL_CC:-clang}"
args=()
for arg in "$@"; do
  if [[ "$arg" == "-wasm-use-legacy-eh=false" ]]; then
    args+=("-wasm-use-legacy-eh=true")
  else
    args+=("$arg")
  fi
done

exec "$real_cc" "${args[@]}"
