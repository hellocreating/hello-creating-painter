/* Flat MyPaint surface over one straight-RGBA8 layer.
 *
 * draw_dab writes that buffer. It is not a tile store. begin_atomic on the
 * first sample of a stroke and end_atomic on the last sample line up with
 * hcp-document begin_stroke / end_stroke, which stay the undo boundary.
 *
 * The brush itself is libmypaint v1.6.1: mypaint_brush_from_string loads
 * classic/pen.myb, and every sample goes through mypaint_brush_stroke_to.
 */

#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "helpers.h"
#include "mypaint-brush.h"
#include "mypaint-surface.h"

#include "brush_json.h"

typedef struct HcpSurface {
    MyPaintSurface base;
    uint8_t *pixels;
    int width;
    int height;
    int dirty_x0;
    int dirty_y0;
    int dirty_x1;
    int dirty_y1;
    int atomic_open;
    /* Pixels touched by the current stroke_to call, not the whole stroke. */
    int dab_x0;
    int dab_y0;
    int dab_x1;
    int dab_y1;
    int dab_open;
} HcpSurface;

static HcpSurface *g_surface;
static MyPaintBrush *g_brush;
static MyPaintBrush *brush(void);

/** Grows one integer rectangle so it contains the pixel at `x`, `y`. */
static void expand_rect(int *x0, int *y0, int *x1, int *y1, int *open, int x, int y) {
    if (!*open) {
        *x0 = x;
        *y0 = y;
        *x1 = x + 1;
        *y1 = y + 1;
        *open = 1;
        return;
    }
    if (x < *x0) *x0 = x;
    if (y < *y0) *y0 = y;
    if (x + 1 > *x1) *x1 = x + 1;
    if (y + 1 > *y1) *y1 = y + 1;
}

/**
 * Marks one pixel on the stroke rectangle and on this sample's rectangle.
 * The stroke rectangle stays open until end_atomic. The sample rectangle
 * is cleared at the start of each hcp_mp_stroke so the shell can upload
 * only the dabs just painted.
 */
static void touch(HcpSurface *self, int x, int y) {
    expand_rect(&self->dirty_x0, &self->dirty_y0, &self->dirty_x1, &self->dirty_y1, &self->atomic_open, x, y);
    expand_rect(&self->dab_x0, &self->dab_y0, &self->dab_x1, &self->dab_y1, &self->dab_open, x, y);
}

/** Blends one straight-RGBA pixel. `src_a` is 0..1. */
static void blend_pixel(uint8_t *px, float red, float green, float blue, float src_a) {
    if (src_a <= 0.0f) return;
    if (src_a > 1.0f) src_a = 1.0f;
    float dst_a = px[3] / 255.0f;
    float out_a = src_a + dst_a * (1.0f - src_a);
    if (out_a <= 0.0001f) {
        px[0] = px[1] = px[2] = px[3] = 0;
        return;
    }
    px[0] = (uint8_t)fminf(255.0f, (red * src_a + (px[0] / 255.0f) * dst_a * (1.0f - src_a)) / out_a * 255.0f);
    px[1] = (uint8_t)fminf(255.0f, (green * src_a + (px[1] / 255.0f) * dst_a * (1.0f - src_a)) / out_a * 255.0f);
    px[2] = (uint8_t)fminf(255.0f, (blue * src_a + (px[2] / 255.0f) * dst_a * (1.0f - src_a)) / out_a * 255.0f);
    px[3] = (uint8_t)fminf(255.0f, out_a * 255.0f);
}

/** Writes one dab into the straight-RGBA layer the surface points at. */
static int hcp_draw_dab(
    MyPaintSurface *base, float x, float y, float radius, float color_r, float color_g, float color_b, float opaque,
    float hardness, float alpha_eraser, float aspect_ratio, float angle, float lock_alpha, float colorize) {
    HcpSurface *self = (HcpSurface *)base;
    (void)colorize;
    if (radius < 0.1f || opaque <= 0.0f || self->pixels == NULL) return 0;
    if (aspect_ratio < 1.0f) aspect_ratio = 1.0f;
    if (hardness < 0.0f) hardness = 0.0f;
    if (hardness > 1.0f) hardness = 1.0f;
    float reach = radius + 1.0f;
    int x0 = (int)floorf(x - reach);
    int y0 = (int)floorf(y - reach);
    int x1 = (int)ceilf(x + reach);
    int y1 = (int)ceilf(y + reach);
    if (x0 < 0) x0 = 0;
    if (y0 < 0) y0 = 0;
    if (x1 >= self->width) x1 = self->width - 1;
    if (y1 >= self->height) y1 = self->height - 1;
    float cs = cosf(angle);
    float sn = sinf(angle);
    int painted = 0;
    for (int py = y0; py <= y1; py++) {
        for (int px = x0; px <= x1; px++) {
            float dx = (px + 0.5f) - x;
            float dy = (py + 0.5f) - y;
            float rx = dx * cs + dy * sn;
            float ry = (-dx * sn + dy * cs) * aspect_ratio;
            float dist = sqrtf(rx * rx + ry * ry);
            if (dist > radius) continue;
            float rr = dist / radius;
            float fade = 1.0f;
            if (rr > hardness) {
                fade = (1.0f - rr) / fmaxf(1.0f - hardness, 0.0001f);
            }
            float src_a = opaque * fade;
            if (alpha_eraser < 1.0f) src_a *= fmaxf(alpha_eraser, 0.0f);
            uint8_t *pixel = self->pixels + ((py * self->width + px) * 4);
            uint8_t kept = pixel[3];
            blend_pixel(pixel, color_r, color_g, color_b, src_a);
            if (lock_alpha > 0.0f) pixel[3] = kept;
            touch(self, px, py);
            painted = 1;
        }
    }
    return painted;
}

/** Samples one straight-RGBA pixel for the brush's color pickup. */
static void hcp_get_color(
    MyPaintSurface *base, float x, float y, float radius, float *color_r, float *color_g, float *color_b, float *color_a) {
    HcpSurface *self = (HcpSurface *)base;
    (void)radius;
    int px = (int)floorf(x);
    int py = (int)floorf(y);
    if (px < 0 || py < 0 || px >= self->width || py >= self->height) {
        *color_r = *color_g = *color_b = *color_a = 0.0f;
        return;
    }
    uint8_t *pixel = self->pixels + ((py * self->width + px) * 4);
    *color_r = pixel[0] / 255.0f;
    *color_g = pixel[1] / 255.0f;
    *color_b = pixel[2] / 255.0f;
    *color_a = pixel[3] / 255.0f;
}

/** Opens the dirty rectangle for this stroke. Undo stays in begin_stroke. */
static void hcp_begin_atomic(MyPaintSurface *base) {
    HcpSurface *self = (HcpSurface *)base;
    self->atomic_open = 0;
}

/** Closes the dirty rectangle. The caller commits it with end_stroke. */
static void hcp_end_atomic(MyPaintSurface *base, MyPaintRectangle *roi) {
    HcpSurface *self = (HcpSurface *)base;
    if (roi == NULL) return;
    if (!self->atomic_open) {
        roi->x = 0;
        roi->y = 0;
        roi->width = 0;
        roi->height = 0;
        return;
    }
    roi->x = self->dirty_x0;
    roi->y = self->dirty_y0;
    roi->width = self->dirty_x1 - self->dirty_x0;
    roi->height = self->dirty_y1 - self->dirty_y0;
}

static void hcp_destroy(MyPaintSurface *base) { (void)base; }

static void hcp_save_png(MyPaintSurface *base, const char *path, int x, int y, int width, int height) {
    (void)base;
    (void)path;
    (void)x;
    (void)y;
    (void)width;
    (void)height;
}

/** Points the process surface at a straight-RGBA buffer. The buffer is not copied. */
static void bind_surface(uint8_t *pixels, int width, int height) {
    if (g_surface == NULL) {
        g_surface = calloc(1, sizeof(HcpSurface));
        mypaint_surface_init(&g_surface->base);
        g_surface->base.draw_dab = hcp_draw_dab;
        g_surface->base.get_color = hcp_get_color;
        g_surface->base.begin_atomic = hcp_begin_atomic;
        g_surface->base.end_atomic = hcp_end_atomic;
        g_surface->base.destroy = hcp_destroy;
        g_surface->base.save_png = hcp_save_png;
    }
    g_surface->pixels = pixels;
    g_surface->width = width;
    g_surface->height = height;
}

/** Surface pointer for a direct `mypaint_brush_stroke_to` call on this buffer. */
MyPaintSurface *hcp_mp_surface(uint8_t *pixels, int width, int height) {
    bind_surface(pixels, width, height);
    return &g_surface->base;
}

/**
 * Web and tablet streams send many samples per frame. MyPaint's slow_tracking
 * uses fac = 1 - exp(-100 * dtime / T), so a 1 ms gap with T = 0.65 only moves
 * about 14% toward the pointer. The tip drifts through a fast turn, then snaps
 * into a sharp corner when dtime grows again. Dense input already damps jitter,
 * so tracking stays off.
 */
static void tune_brush_for_dense_input(MyPaintBrush *pen) {
    mypaint_brush_set_base_value(pen, MYPAINT_BRUSH_SETTING_SLOW_TRACKING, 0.0);
    mypaint_brush_set_base_value(pen, MYPAINT_BRUSH_SETTING_SLOW_TRACKING_PER_DAB, 0.0);
}

/** Brush loaded from classic/pen.myb. Direct callers use this with stroke_to. */
MyPaintBrush *hcp_mp_brush(void) { return brush(); }

/** A new brush from the same .myb, so a comparison does not share stroke state. */
MyPaintBrush *hcp_mp_brush_new(void) {
    MyPaintBrush *pen = mypaint_brush_new();
    if (pen == NULL) return NULL;
    if (!mypaint_brush_from_string(pen, HCP_CLASSIC_PEN_MYB)) return NULL;
    tune_brush_for_dense_input(pen);
    return pen;
}

/** Loads classic/pen.myb once. Later calls keep the same brush. */
static MyPaintBrush *brush(void) {
    if (g_brush != NULL) return g_brush;
    g_brush = mypaint_brush_new();
    if (!mypaint_brush_from_string(g_brush, HCP_CLASSIC_PEN_MYB)) {
        return NULL;
    }
    tune_brush_for_dense_input(g_brush);
    return g_brush;
}

/** Missing or non-positive pressure is a constant 0.5. Speed is not written into it. */
static float pressure_or_half(float pressure) {
    if (!isfinite(pressure) || pressure <= 0.0f) return 0.5f;
    /* Settings gain may amplify past 1; match PRESSURE_GAIN_MAX in the web app. */
    if (pressure > 3.0f) return 3.0f;
    return pressure;
}

/** Clamps one sRGB channel to the 0..1 range the brush color uses. */
static float unit_channel(float channel) {
    if (!isfinite(channel) || channel < 0.0f) return 0.0f;
    if (channel > 1.0f) return 1.0f;
    return channel;
}

/**
 * Writes the picked sRGB color into the brush's HSV base values.
 * Curves stay in the .myb. This only replaces color_h, color_s, and color_v.
 */
static void set_brush_color(MyPaintBrush *pen, float red, float green, float blue) {
    red = unit_channel(red);
    green = unit_channel(green);
    blue = unit_channel(blue);
    rgb_to_hsv_float(&red, &green, &blue);
    mypaint_brush_set_base_value(pen, MYPAINT_BRUSH_SETTING_COLOR_H, red);
    mypaint_brush_set_base_value(pen, MYPAINT_BRUSH_SETTING_COLOR_S, green);
    mypaint_brush_set_base_value(pen, MYPAINT_BRUSH_SETTING_COLOR_V, blue);
}

/**
 * Runs one sample through mypaint_brush_stroke_to.
 * phase 0 starts the atomic interval and the brush stroke; phase 2 ends it.
 * x and y are document pixels. dtime is seconds. xtilt and ytilt are -1..1.
 * red, green, and blue are straight sRGB 0..1 and become the brush HSV.
 * The dirty rectangle is only the pixels this call painted.
 * Returns 0 on success.
 */
int hcp_mp_stroke(
    uint8_t *pixels, int width, int height, int phase, float x, float y, float pressure, float xtilt, float ytilt,
    float red, float green, float blue, double dtime, int *dirty_x, int *dirty_y, int *dirty_w, int *dirty_h) {
    if (pixels == NULL || width <= 0 || height <= 0) return 1;
    MyPaintBrush *pen = brush();
    if (pen == NULL) return 2;
    bind_surface(pixels, width, height);
    set_brush_color(pen, red, green, blue);
    g_surface->dab_open = 0;
    if (phase == 0) {
        hcp_begin_atomic(&g_surface->base);
        mypaint_brush_new_stroke(pen);
    }
    mypaint_brush_stroke_to(
        pen, &g_surface->base, x, y, pressure_or_half(pressure), xtilt, ytilt, dtime);
    if (dirty_x && dirty_y && dirty_w && dirty_h) {
        if (!g_surface->dab_open) {
            *dirty_x = *dirty_y = *dirty_w = *dirty_h = 0;
        } else {
            *dirty_x = g_surface->dab_x0;
            *dirty_y = g_surface->dab_y0;
            *dirty_w = g_surface->dab_x1 - g_surface->dab_x0;
            *dirty_h = g_surface->dab_y1 - g_surface->dab_y0;
        }
    }
    if (phase == 2) {
        MyPaintRectangle roi;
        hcp_end_atomic(&g_surface->base, &roi);
    }
    return 0;
}
