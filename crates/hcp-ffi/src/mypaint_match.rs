//! Same `.myb` and the same `mypaint_brush_stroke_to` inputs, twice.
//! One call goes straight to libmypaint. The other goes through `hcp_core_stroke`.

use std::os::raw::{c_int, c_void};

use crate::core::{hcp_core_layer_rgba, hcp_core_open, hcp_core_stroke};

const WIDTH: i32 = 64;
const HEIGHT: i32 = 64;

/// phase, pixel x, pixel y, pressure, xtilt, ytilt, dtime seconds.
const SAMPLES: [(i32, f32, f32, f32, f32, f32, f64); 3] = [
    (0, 8.0, 32.0, 0.2, 0.15, -0.1, 0.0),
    (1, 48.0, 32.0, 1.0, 0.15, -0.1, 0.016),
    (2, 48.0, 32.0, 1.0, 0.15, -0.1, 0.016),
];

extern "C" {
    fn hcp_mp_surface(pixels: *mut u8, width: c_int, height: c_int) -> *mut c_void;
    fn hcp_mp_brush_new() -> *mut c_void;
    fn mypaint_brush_new_stroke(brush: *mut c_void);
    fn mypaint_brush_stroke_to(
        brush: *mut c_void,
        surface: *mut c_void,
        x: f32,
        y: f32,
        pressure: f32,
        xtilt: f32,
        ytilt: f32,
        dtime: f64,
    ) -> c_int;
}

/// Direct libmypaint and the ffi stroke land on the same straight RGBA.
#[test]
fn direct_stroke_matches_ffi_layer() {
    let mut direct = vec![0u8; (WIDTH * HEIGHT * 4) as usize];
    unsafe {
        let surface = hcp_mp_surface(direct.as_mut_ptr(), WIDTH, HEIGHT);
        let brush = hcp_mp_brush_new();
        assert!(!brush.is_null());
        mypaint_brush_new_stroke(brush);
        for (_phase, x, y, pressure, xtilt, ytilt, dtime) in SAMPLES {
            mypaint_brush_stroke_to(brush, surface, x, y, pressure, xtilt, ytilt, dtime);
        }
        assert_eq!(hcp_core_open(WIDTH as u32, HEIGHT as u32, 255, 255, 255), 0);
        for (phase, x, y, pressure, xtilt, ytilt, dtime) in SAMPLES {
            assert_eq!(
                hcp_core_stroke(
                    phase as u32,
                    x / WIDTH as f32,
                    y / HEIGHT as f32,
                    pressure,
                    12.0,
                    0,
                    0,
                    0,
                    255,
                    0,
                    0,
                    0,
                    dtime,
                    xtilt,
                    ytilt,
                ),
                0
            );
        }
        let mut needed = 0usize;
        assert_eq!(hcp_core_layer_rgba(std::ptr::null_mut(), 0, &mut needed), 1);
        let mut layer = vec![0u8; needed];
        assert_eq!(hcp_core_layer_rgba(layer.as_mut_ptr(), layer.len(), &mut needed), 0);
        assert_eq!(layer, direct);

        // The .myb color is black. A picked red must reach the same stroke path.
        assert_eq!(hcp_core_open(WIDTH as u32, HEIGHT as u32, 255, 255, 255), 0);
        for (phase, x, y, pressure, xtilt, ytilt, dtime) in SAMPLES {
            let gap = if phase == 0 { 6.0 } else { dtime };
            assert_eq!(
                hcp_core_stroke(
                    phase as u32,
                    x / WIDTH as f32,
                    y / HEIGHT as f32,
                    pressure,
                    12.0,
                    220,
                    30,
                    40,
                    255,
                    0,
                    0,
                    0,
                    gap,
                    xtilt,
                    ytilt,
                ),
                0
            );
        }
        assert_eq!(hcp_core_layer_rgba(layer.as_mut_ptr(), layer.len(), &mut needed), 0);
        let colored = layer.chunks(4).any(|px| px[0] > px[1].saturating_add(40) && px[0] > px[2].saturating_add(40));
        assert!(colored, "picked red did not reach the layer");
    }
}
