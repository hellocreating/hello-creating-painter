// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

//! Empirical Gate 2 challenger probes for `NativeCanvasController`:
//! boundary thumbnail dimensions, multi-layer/blend/opacity/fill invariants,
//! dirty-patch emission on `open_document` vs `import_state_bytes`, and
//! concurrent multi-thread stress safety.

use std::sync::{Arc, Mutex};
use std::thread;

use hcp_native_canvas::{NativeBrushState, NativeCanvasController};
use hcp_platform_api::{NormalizedPointerSample, PointerPhase, PointerToolKind, ViewportTransform};

static GLOBAL_LOCK: Mutex<()> = Mutex::new(());

fn paint_stroke(
    ctrl: &NativeCanvasController,
    x0: f32,
    y0: f32,
    x1: f32,
    y1: f32,
    color: [u8; 4],
    diameter: f32,
    tool_code: u32,
) -> bool {
    ctrl.set_brush_state(NativeBrushState {
        preset_id: "default".to_string(),
        diameter,
        color,
        color2: [255, 255, 255, 255],
        tool_code,
        erase: tool_code == 1,
        filled: false,
    })
    .unwrap();

    let b = ctrl.push_pointer_sample(NormalizedPointerSample {
        phase: PointerPhase::Begin,
        kind: PointerToolKind::Touch,
        doc_x: x0,
        doc_y: y0,
        pressure: 0.9,
        xtilt: 0.0,
        ytilt: 0.0,
        dtime_sec: 0.1,
    });
    let m = ctrl.push_pointer_sample(NormalizedPointerSample {
        phase: PointerPhase::Move,
        kind: PointerToolKind::Touch,
        doc_x: x1,
        doc_y: y1,
        pressure: 0.9,
        xtilt: 0.0,
        ytilt: 0.0,
        dtime_sec: 0.016,
    });
    let e = ctrl.push_pointer_sample(NormalizedPointerSample {
        phase: PointerPhase::End,
        kind: PointerToolKind::Touch,
        doc_x: x1,
        doc_y: y1,
        pressure: 0.0,
        xtilt: 0.0,
        ytilt: 0.0,
        dtime_sec: 0.016,
    });
    b || m || e
}

fn parse_patch_header(packed: &[u8]) -> (u32, u32, u32, u32, &[u8]) {
    assert!(packed.len() > 16, "expected packed patch > 16 bytes, got {}", packed.len());
    let x = u32::from_le_bytes(packed[0..4].try_into().unwrap());
    let y = u32::from_le_bytes(packed[4..8].try_into().unwrap());
    let w = u32::from_le_bytes(packed[8..12].try_into().unwrap());
    let h = u32::from_le_bytes(packed[12..16].try_into().unwrap());
    (x, y, w, h, &packed[16..])
}

fn extract_json_str(json: &str, key: &str) -> Option<String> {
    let needle = format!("\"{key}\":\"");
    let start = json.find(&needle)? + needle.len();
    let end = json[start..].find('"')? + start;
    Some(json[start..end].to_string())
}

#[test]
fn thumb_boundary_dimensions_and_aspect_ratios() {
    let _guard = GLOBAL_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let ctrl = NativeCanvasController::global();

    // 1. Wide aspect ratio 320x80
    ctrl.open_document(320, 80, [255, 255, 255]).unwrap();
    paint_stroke(&ctrl, 20.0, 40.0, 300.0, 40.0, [20, 60, 220, 255], 16.0, 0);

    // max_edge = 0 must return Err cleanly (no division-by-zero panic)
    assert!(ctrl.export_thumb_rgba(0).is_err(), "max_edge=0 must fail cleanly");

    // max_edge = 1 must return 1x1 valid RGBA
    let (w1, h1, rgba1) = ctrl.export_thumb_rgba(1).expect("max_edge=1 must succeed");
    assert_eq!((w1, h1), (1, 1));
    assert_eq!(rgba1.len(), 4);

    // max_edge = 320 equals doc max edge -> exact composite dimensions & pixels
    let (w320, h320, rgba320) = ctrl.export_thumb_rgba(320).expect("max_edge=320 must succeed");
    assert_eq!((w320, h320), (320, 80));
    let (cw, ch, comp_rgba) = ctrl.export_composite_rgba().unwrap();
    assert_eq!((cw, ch), (320, 80));
    assert_eq!(rgba320, comp_rgba, "max_edge == max(w,h) must match composite pixel-exact");

    // max_edge = 10000 clamps to 1.0 scale (never upscales)
    let (w_big, h_big, rgba_big) = ctrl.export_thumb_rgba(10000).expect("max_edge=10000 must succeed");
    assert_eq!((w_big, h_big), (320, 80));
    assert_eq!(rgba_big, comp_rgba, "max_edge > max(w,h) must not upscale");

    // 2. Extreme skinny aspect ratios: 1x100 and 100x1 and 1x1
    for &(dw, dh) in &[(1u32, 100u32), (100, 1), (1, 1)] {
        ctrl.open_document(dw, dh, [240, 230, 220]).unwrap();
        for &edge in &[1u32, 10, 320, 10000] {
            let (tw, th, tr) = ctrl.export_thumb_rgba(edge).unwrap();
            assert!(tw >= 1 && th >= 1, "thumb dims must be >=1 for {dw}x{dh} edge={edge}");
            assert!(tw <= edge && th <= edge, "thumb dims {tw}x{th} exceeded edge={edge}");
            assert_eq!(tr.len(), (tw as usize) * (th as usize) * 4);
        }
    }
}

#[test]
fn multilayer_blend_opacity_hidden_and_fill_boundaries() {
    let _guard = GLOBAL_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let ctrl = NativeCanvasController::global();

    ctrl.open_document(120, 90, [255, 255, 255]).unwrap();
    let _ = ctrl.drain_dirty_patches();

    // Paint red on base layer
    paint_stroke(&ctrl, 10.0, 45.0, 110.0, 45.0, [255, 0, 0, 255], 20.0, 0);
    let base_id = extract_json_str(&ctrl.layer_command(r#"{"op":"list"}"#), "active").unwrap();

    // Add second layer, apply Fill on blank layer, test multiply blend + opacity + hidden
    let add_res = ctrl.layer_command(r#"{"op":"add","name":"BlueLayer"}"#);
    assert!(!add_res.contains(r#""ok":false"#), "add layer failed: {add_res}");
    let top_id = extract_json_str(&add_res, "active").unwrap();
    assert_ne!(base_id, top_id);

    // Fill blank top layer with solid blue (tool_code=2)
    ctrl.set_brush_state(NativeBrushState {
        preset_id: "default".to_string(),
        diameter: 8.0,
        color: [0, 0, 255, 255],
        color2: [255, 255, 255, 255],
        tool_code: 2,
        erase: false,
        filled: false,
    })
    .unwrap();
    let changed = ctrl.push_pointer_sample(NormalizedPointerSample {
        phase: PointerPhase::Begin,
        kind: PointerToolKind::Touch,
        doc_x: 60.0,
        doc_y: 45.0,
        pressure: 1.0,
        xtilt: 0.0,
        ytilt: 0.0,
        dtime_sec: 0.1,
    });
    assert!(changed, "Fill on blank layer must report change");
    let _ = ctrl.push_pointer_sample(NormalizedPointerSample {
        phase: PointerPhase::End,
        kind: PointerToolKind::Touch,
        doc_x: 60.0,
        doc_y: 45.0,
        pressure: 0.0,
        xtilt: 0.0,
        ytilt: 0.0,
        dtime_sec: 0.016,
    });

    // Set blend = multiply, opacity = 0.5
    let blend_res = ctrl.layer_command(&format!(r#"{{"op":"blend","id":"{top_id}","blend":"multiply"}}"#));
    assert!(!blend_res.contains(r#""ok":false"#), "blend failed: {blend_res}");
    let op_res = ctrl.layer_command(&format!(r#"{{"op":"opacity","id":"{top_id}","value":0.5}}"#));
    assert!(!op_res.contains(r#""ok":false"#), "opacity failed: {op_res}");

    let (_, _, comp_semi) = ctrl.export_composite_rgba().unwrap();
    // Center pixel (60,45) has red [255,0,0] underneath + 50% multiply blue [0,0,255]:
    // multiply([255,0,0], [0,0,255]) = [0,0,0], blended at 50% over [255,0,0] -> ~[127, 0, 0, 255].
    let center = (45 * 120 + 60) * 4;
    assert!(
        (comp_semi[center] as i32 - 127).abs() <= 2
            && comp_semi[center + 1] <= 2
            && comp_semi[center + 2] <= 2
            && comp_semi[center + 3] == 255,
        "unexpected semi-transparent multiply pixel: {:?}",
        &comp_semi[center..center + 4]
    );
    let corner_semi = (5 * 120 + 5) * 4;
    // White [255,255,255] + 50% multiply blue [0,0,255] -> ~[127, 127, 255, 255].
    assert!(
        (comp_semi[corner_semi] as i32 - 127).abs() <= 2
            && (comp_semi[corner_semi + 1] as i32 - 127).abs() <= 2
            && comp_semi[corner_semi + 2] >= 253,
        "unexpected corner multiply pixel: {:?}",
        &comp_semi[corner_semi..corner_semi + 4]
    );

    // Hide top layer -> composite & thumb must only show base red stroke
    let hide_res = ctrl.layer_command(&format!(r#"{{"op":"visible","id":"{top_id}","value":false}}"#));
    assert!(!hide_res.contains(r#""ok":false"#), "hide failed: {hide_res}");
    let (_, _, comp_hidden) = ctrl.export_composite_rgba().unwrap();
    // Corner (5,5) has no red stroke, so hiding top blue layer restores white
    let corner = (5 * 120 + 5) * 4;
    assert_eq!(&comp_hidden[corner..corner + 4], &[255, 255, 255, 255]);

    // Bounded Fill test: draw closed box on a fresh blank layer, fill inside, verify outside stays white
    ctrl.open_document(100, 100, [255, 255, 255]).unwrap();
    paint_stroke(&ctrl, 20.0, 20.0, 80.0, 20.0, [0, 0, 0, 255], 6.0, 0);
    paint_stroke(&ctrl, 80.0, 20.0, 80.0, 80.0, [0, 0, 0, 255], 6.0, 0);
    paint_stroke(&ctrl, 80.0, 80.0, 20.0, 80.0, [0, 0, 0, 255], 6.0, 0);
    paint_stroke(&ctrl, 20.0, 80.0, 20.0, 20.0, [0, 0, 0, 255], 6.0, 0);

    ctrl.set_brush_state(NativeBrushState {
        preset_id: "default".to_string(),
        diameter: 8.0,
        color: [0, 200, 0, 255],
        color2: [255, 255, 255, 255],
        tool_code: 2,
        erase: false,
        filled: false,
    })
    .unwrap();
    ctrl.push_pointer_sample(NormalizedPointerSample {
        phase: PointerPhase::Begin,
        kind: PointerToolKind::Touch,
        doc_x: 50.0,
        doc_y: 50.0,
        pressure: 1.0,
        xtilt: 0.0,
        ytilt: 0.0,
        dtime_sec: 0.1,
    });
    ctrl.push_pointer_sample(NormalizedPointerSample {
        phase: PointerPhase::End,
        kind: PointerToolKind::Touch,
        doc_x: 50.0,
        doc_y: 50.0,
        pressure: 0.0,
        xtilt: 0.0,
        ytilt: 0.0,
        dtime_sec: 0.016,
    });
    let (_, _, filled_comp) = ctrl.export_composite_rgba().unwrap();
    let inside = (50 * 100 + 50) * 4;
    let outside = (5 * 100 + 5) * 4;
    assert_eq!(&filled_comp[inside..inside + 4], &[0, 200, 0, 255], "interior must be filled green");
    assert_eq!(&filled_comp[outside..outside + 4], &[255, 255, 255, 255], "exterior must stay white");
}

#[test]
fn dirty_patch_contract_on_open_vs_import_and_resize() {
    let _guard = GLOBAL_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let ctrl = NativeCanvasController::global();

    // 1. open_document queues full-frame dirty patch
    ctrl.open_document(80, 60, [255, 255, 255]).unwrap();
    let open_patch = ctrl.drain_merged_dirty_patch_bytes();
    let (ox, oy, ow, oh, orgba) = parse_patch_header(&open_patch);
    assert_eq!((ox, oy, ow, oh), (0, 0, 80, 60));
    assert_eq!(orgba, ctrl.snapshot_frame_rgba().unwrap().rgba.as_slice());
    assert!(ctrl.drain_merged_dirty_patch_bytes().is_empty(), "second drain must be empty");

    // Draw stroke & export state
    paint_stroke(&ctrl, 10.0, 10.0, 70.0, 50.0, [180, 20, 180, 255], 10.0, 0);
    let _ = ctrl.drain_merged_dirty_patch_bytes();
    let saved_80x60 = ctrl.export_state_bytes();
    let saved_frame = ctrl.snapshot_frame_rgba().unwrap().rgba;

    // 2. Open a DIFFERENT dimension document (120x90) and add a stroke leaving a pending patch
    ctrl.open_document(120, 90, [255, 255, 255]).unwrap();
    paint_stroke(&ctrl, 5.0, 5.0, 20.0, 20.0, [10, 10, 10, 255], 6.0, 0);
    // Intentionally do NOT drain dirty patches before import_state_bytes!

    // 3. import_state_bytes must clear stale patches, resize to 80x60, and emit full-frame patch
    assert!(ctrl.import_state_bytes(&saved_80x60));
    assert_eq!(ctrl.doc_size(), (80, 60));
    let import_patch = ctrl.drain_merged_dirty_patch_bytes();
    let (ix, iy, iw, ih, irgba) = parse_patch_header(&import_patch);
    assert_eq!((ix, iy, iw, ih), (0, 0, 80, 60), "import_state_bytes must emit full-frame dirty patch");
    assert_eq!(irgba, saved_frame.as_slice(), "import dirty patch pixels must match restored frame exactly");
    assert!(ctrl.drain_merged_dirty_patch_bytes().is_empty(), "second drain after import must be empty");

    // 4. Pixel-exact differential check: export_composite_rgba == snapshot_frame_rgba when no guide layers
    let (cw, ch, comp) = ctrl.export_composite_rgba().unwrap();
    assert_eq!((cw, ch), (80, 60));
    assert_eq!(comp, saved_frame);
}

#[test]
fn concurrent_interleaved_strokes_export_import_and_undo_do_not_deadlock_or_corrupt() {
    let _guard = GLOBAL_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let ctrl: Arc<NativeCanvasController> = NativeCanvasController::global();
    ctrl.open_document(128, 128, [255, 255, 255]).unwrap();
    let _ = ctrl.drain_dirty_patches();

    let c1 = Arc::clone(&ctrl);
    let c2 = Arc::clone(&ctrl);
    let c3 = Arc::clone(&ctrl);

    let t1 = thread::spawn(move || {
        for i in 0..20 {
            let y = 10.0 + (i as f32) * 5.0;
            paint_stroke(&c1, 10.0, y, 118.0, y, [200, 40, 40, 255], 6.0, 0);
            let _ = c1.drain_merged_dirty_patch_bytes();
        }
    });
    let t2 = thread::spawn(move || {
        for _ in 0..20 {
            let state = c2.export_state_bytes();
            assert!(!state.is_empty());
            let (w, h, comp) = c2.export_composite_rgba().unwrap();
            assert_eq!(comp.len(), (w as usize) * (h as usize) * 4);
            let (tw, th, thumb) = c2.export_thumb_rgba(64).unwrap();
            assert_eq!(thumb.len(), (tw as usize) * (th as usize) * 4);
        }
    });
    let t3 = thread::spawn(move || {
        for i in 0..10 {
            c3.update_viewport(ViewportTransform {
                scale: 1.0 + (i as f32) * 0.1,
                pan_x: i as f32,
                pan_y: -(i as f32),
                rotation_rad: 0.0,
            })
            .unwrap();
            let _ = c3.history_state_json();
        }
    });

    t1.join().unwrap();
    t2.join().unwrap();
    t3.join().unwrap();

    // After concurrent workload, state round-trip + undo/redo must still be pixel-exact.
    let final_snap = ctrl.export_state_bytes();
    let (_, _, final_comp) = ctrl.export_composite_rgba().unwrap();
    let (_, _, final_thumb) = ctrl.export_thumb_rgba(64).unwrap();

    ctrl.open_document(128, 128, [255, 255, 255]).unwrap();
    assert!(ctrl.import_state_bytes(&final_snap));
    let (_, _, restored_comp) = ctrl.export_composite_rgba().unwrap();
    let (_, _, restored_thumb) = ctrl.export_thumb_rgba(64).unwrap();
    assert_eq!(restored_comp, final_comp);
    assert_eq!(restored_thumb, final_thumb);

    assert!(ctrl.undo());
    let (_, _, after_undo) = ctrl.export_composite_rgba().unwrap();
    assert_ne!(after_undo, restored_comp);
    assert!(ctrl.redo());
    let (_, _, after_redo) = ctrl.export_composite_rgba().unwrap();
    assert_eq!(after_redo, restored_comp);
}
