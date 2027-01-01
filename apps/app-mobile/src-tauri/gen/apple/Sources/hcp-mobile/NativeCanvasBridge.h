// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

#pragma once

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/// Platform-neutral C-ABI exports from `apps/app-mobile/src-tauri/src/native_canvas.rs` (`libapp.a`).
uint8_t hcp_native_canvas_c_push_pointer(
    int32_t phase_code,
    int32_t kind_code,
    float screen_x,
    float screen_y,
    float pressure,
    float xtilt,
    float ytilt,
    double dtime_sec
);

void hcp_native_canvas_c_set_viewport(
    float scale,
    float pan_x,
    float pan_y,
    float rotation_rad
);

void hcp_native_canvas_c_get_doc_size(
    uint32_t *out_w,
    uint32_t *out_h
);

size_t hcp_native_canvas_c_copy_rgba(
    uint8_t *dst,
    size_t capacity
);

void hcp_native_canvas_c_set_plugin_tool_active(uint8_t active);

#ifdef __cplusplus
}
#endif
