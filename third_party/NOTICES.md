# Third-party notices

The default brush calls libmypaint. These trees keep their own copyright headers.

| Piece | Version | License file |
|---|---|---|
| [libmypaint](https://github.com/mypaint/libmypaint) | tag `v1.6.1` (`2768251`) | `third_party/libmypaint/COPYING` (ISC) |
| [json-c](https://github.com/json-c/json-c) | tag `json-c-0.17-20230812` | `third_party/json-c/COPYING` (MIT) |
| Brush `brushes/classic/pen.myb` from [mypaint-brushes](https://github.com/mypaint/mypaint-brushes) | tag `v2.0.2` | `third_party/mypaint-brushes/COPYING` (CC0-1.0) |

`mypaint/mypaint` (GPL) is not included. GEGL and GLib are not linked.
The git tag omits generated headers, so `mypaint-config.h`, `brushsettings-gen.h`, and `mypaint-brush-settings-gen.h` are the copies from the v1.6.1 release tarball. `config.h` in this glue directory forces `MYPAINT_CONFIG_USE_GLIB` off, which is what `./configure --without-glib --disable-introspection` writes.
