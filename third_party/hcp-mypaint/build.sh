#!/bin/bash
# bash, not sh: emsdk_env.sh uses BASH_SOURCE, and Ubuntu's /bin/sh is dash.
# Builds libmypaint v1.6.1 and json-c the way
# `./configure --without-glib --disable-introspection` does:
# no GLib, no GObject introspection, no GEGL.
# Host output is static libraries. Emscripten output is the web brush module.
set -eu
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
MP="$ROOT/third_party/libmypaint"
JSON="$ROOT/third_party/json-c"
HERE="$ROOT/third_party/hcp-mypaint"
OUT="$HERE/out"
mkdir -p "$OUT"

JSON_SRC="
arraylist.c debug.c json_c_version.c json_object.c json_object_iterator.c
json_pointer.c json_tokener.c json_util.c json_visit.c linkhash.c printbuf.c
random_seed.c strerror_override.c
"
MP_SRC="
brushmodes.c fifo.c helpers.c mypaint-brush.c mypaint-brush-settings.c
mypaint-mapping.c mypaint-rectangle.c mypaint-surface.c rng-double.c
"

compile_one() {
  cc="$1"
  shift
  src="$1"
  shift
  extra="$*"
  base=$(basename "$src" .c)
  # gnu11 plus _GNU_SOURCE matches the emscripten build. c11 hides strdup,
  # and Ubuntu gcc then rejects json-c.
  "$cc" -c "$src" -O2 -std=gnu11 -D_GNU_SOURCE -fPIC $extra -o "$OUT/$base.o"
}

build_host() {
  rm -f "$OUT"/*.o "$OUT"/*.a
  for name in $JSON_SRC; do
    compile_one cc "$JSON/$name" -I"$HERE/json-config" -I"$JSON" -DHAVE_CONFIG_H
  done
  ar rcs "$OUT/libjson-c.a" "$OUT"/*.o
  rm -f "$OUT"/*.o
  for name in $MP_SRC; do
    compile_one cc "$MP/$name" -I"$HERE/mypaint-config" -I"$MP" -I"$HERE/json-config" -I"$JSON" -DHAVE_CONFIG_H
  done
  ar rcs "$OUT/libmypaint.a" "$OUT"/*.o
  rm -f "$OUT"/*.o
  cc -c "$HERE/surface.c" -O2 -std=gnu11 -D_GNU_SOURCE -fPIC -I"$HERE" -I"$HERE/mypaint-config" -I"$MP" -I"$HERE/json-config" -I"$JSON" -o "$OUT/surface.o"
  ar rcs "$OUT/libhcp_mypaint.a" "$OUT/surface.o"
  cc -o "$OUT/dump" "$HERE/dump.c" -I"$HERE/mypaint-config" -I"$MP" -L"$OUT" -lhcp_mypaint -lmypaint -ljson-c -lm
  (cd "$ROOT" && "$OUT/dump")
  echo "host libs in $OUT"
}

build_emscripten() {
  # shellcheck disable=SC1091
  . /tmp/emsdk/emsdk_env.sh
  EMS="$HERE/em-out"
  mkdir -p "$EMS"
  rm -f "$EMS"/*.o
  # gnu11 plus _GNU_SOURCE so json-c sees strdup and vasprintf.
  # -std=c11 hides both in this libc.
  cflags="-O2 -std=gnu11 -D_GNU_SOURCE"
  for name in $JSON_SRC; do
    emcc -c "$JSON/$name" $cflags -I"$HERE/json-config" -I"$JSON" -DHAVE_CONFIG_H -o "$EMS/$(basename "$name" .c).o"
  done
  for name in $MP_SRC; do
    emcc -c "$MP/$name" $cflags -I"$HERE/mypaint-config" -I"$MP" -I"$HERE/json-config" -I"$JSON" -DHAVE_CONFIG_H -o "$EMS/$(basename "$name" .c).o"
  done
  emcc -c "$HERE/surface.c" $cflags -I"$HERE" -I"$HERE/mypaint-config" -I"$MP" -I"$HERE/json-config" -I"$JSON" -o "$EMS/surface.o"
  emcc "$EMS"/*.o -O2 \
    -sMODULARIZE=1 \
    -sEXPORT_ES6=1 \
    -sSINGLE_FILE=1 \
    -sEXPORT_NAME=createHcpMyPaint \
    -sEXPORTED_FUNCTIONS='["_hcp_mp_stroke","_malloc","_free"]' \
    -sEXPORTED_RUNTIME_METHODS='["cwrap","HEAPU8","HEAP32"]' \
    -sALLOW_MEMORY_GROWTH=1 \
    -sENVIRONMENT=web,node \
    -o "$ROOT/apps/app-web/src/brush/hcp-mypaint.js"
  echo "emscripten module written"
}

build_host
if [ -x /tmp/emsdk/emsdk ]; then
  build_emscripten
else
  echo "emsdk missing; host libraries only" >&2
  exit 1
fi
