/* Writes the direct libmypaint RGBA for the shared stroke fixture. */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "mypaint-brush.h"
#include "mypaint-surface.h"

MyPaintSurface *hcp_mp_surface(uint8_t *pixels, int width, int height);
MyPaintBrush *hcp_mp_brush(void);

int main(void) {
    const int width = 64;
    const int height = 64;
    uint8_t *pixels = calloc((size_t)width * (size_t)height * 4, 1);
    MyPaintSurface *surface = hcp_mp_surface(pixels, width, height);
    MyPaintBrush *brush = hcp_mp_brush();
    mypaint_brush_new_stroke(brush);
    mypaint_brush_stroke_to(brush, surface, 8.0f, 32.0f, 0.2f, 0.15f, -0.1f, 0.0);
    mypaint_brush_stroke_to(brush, surface, 48.0f, 32.0f, 1.0f, 0.15f, -0.1f, 0.016);
    mypaint_brush_stroke_to(brush, surface, 48.0f, 32.0f, 1.0f, 0.15f, -0.1f, 0.016);
    FILE *out = fopen("third_party/hcp-mypaint/out/stroke.rgba", "wb");
    if (out == NULL) return 1;
    fwrite(pixels, 1, (size_t)width * (size_t)height * 4, out);
    fclose(out);
    free(pixels);
    return 0;
}
