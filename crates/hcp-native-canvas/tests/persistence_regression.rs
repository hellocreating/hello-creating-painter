// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

//! Black-box integration & regression tests for `NativeCanvasController` persistence,
//! stroke dirty-patch emission, layer commands, and undo/redo contracts.

use std::sync::Mutex;

use hcp_native_canvas::{NativeBrushState, NativeCanvasController};
use hcp_platform_api::{NormalizedPointerSample, PointerPhase, PointerToolKind, ViewportTransform};

static GLOBAL_CTRL_LOCK: Mutex<()> = Mutex::new(());

fn count_non_white_pixels(rgba: &[u8]) -> usize {
    rgba.chunks_exact(4)
        .filter(|px| px[0] < 245 || px[1] < 245 || px[2] < 245)
        .count()
}

fn draw_line(ctrl: &NativeCanvasController, x0: f32, y0: f32, x1: f32, y1: f32) -> (bool, bool, bool) {
    let b = ctrl.push_pointer_sample(NormalizedPointerSample {
        phase: PointerPhase::Begin,
        kind: PointerToolKind::Touch,
        doc_x: x0,
        doc_y: y0,
        pressure: 0.85,
        xtilt: 0.0,
        ytilt: 0.0,
        dtime_sec: 0.1,
    });
    let m = ctrl.push_pointer_sample(NormalizedPointerSample {
        phase: PointerPhase::Move,
        kind: PointerToolKind::Touch,
        doc_x: x1,
        doc_y: y1,
        pressure: 0.85,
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
    (b, m, e)
}

#[test]
fn state_round_trip_preserves_strokes_across_blank_reset_and_history() {
    let _guard = GLOBAL_CTRL_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let ctrl = NativeCanvasController::global();

    ctrl.open_document(160, 120, [255, 255, 255]).unwrap();
    let _ = ctrl.drain_dirty_patches();
    ctrl.update_viewport(ViewportTransform::default()).unwrap();
    ctrl.set_brush_state(NativeBrushState {
        preset_id: "default".to_string(),
        diameter: 12.0,
        color: [16, 32, 200, 255],
        color2: [255, 255, 255, 255],
        tool_code: 0,
        erase: false,
        filled: false,
    })
    .unwrap();

    let (b, m, _e) = draw_line(&ctrl, 24.0, 24.0, 130.0, 96.0);
    assert!(b || m, "drawn stroke must report canvas mutation");
    assert!(!ctrl.drain_merged_dirty_patch_bytes().is_empty(), "stroke must emit dirty patch");

    let drawn_rgba = ctrl.snapshot_frame_rgba().unwrap().rgba;
    let drawn_ink = count_non_white_pixels(&drawn_rgba);
    assert!(drawn_ink > 20, "expected visible stroke pixels, got {drawn_ink}");

    let (comp_w, comp_h, comp_rgba) = ctrl.export_composite_rgba().expect("export_composite_rgba must succeed");
    assert_eq!((comp_w, comp_h), (160, 120));
    assert_eq!(comp_rgba.len(), 160 * 120 * 4);
    assert!(count_non_white_pixels(&comp_rgba) > 20, "composite export must retain drawn stroke");

    let (thumb_w, thumb_h, thumb_rgba) = ctrl.export_thumb_rgba(80).expect("export_thumb_rgba must succeed");
    assert!(thumb_w <= 80 && thumb_h <= 80 && thumb_w > 0 && thumb_h > 0);
    assert_eq!(thumb_rgba.len(), (thumb_w as usize) * (thumb_h as usize) * 4);
    assert!(count_non_white_pixels(&thumb_rgba) > 5, "downsampled thumb export must retain drawn stroke");

    let exported_state = ctrl.export_state_bytes();
    assert!(!exported_state.is_empty(), "export_state_bytes must be non-empty");
    let exported_draft = ctrl.export_draft_bytes();
    assert!(!exported_draft.is_empty(), "export_draft_bytes must be non-empty");

    // Simulate opening a fresh blank document (e.g., exiting and creating/opening) before import.
    ctrl.open_document(160, 120, [255, 255, 255]).unwrap();
    let blank_rgba = ctrl.snapshot_frame_rgba().unwrap().rgba;
    assert_eq!(count_non_white_pixels(&blank_rgba), 0, "freshly opened canvas must be solid white");

    assert!(ctrl.import_state_bytes(&exported_state), "import_state_bytes must succeed");
    assert!(!ctrl.drain_merged_dirty_patch_bytes().is_empty(), "import_state_bytes must queue full-frame refresh");
    let restored_rgba = ctrl.snapshot_frame_rgba().unwrap().rgba;
    assert_eq!(restored_rgba, drawn_rgba, "restored pixels must match pre-save pixels exactly");

    // History state must remain undoable after state import.
    assert!(ctrl.undo(), "undo after state import must revert stroke");
    let after_undo_rgba = ctrl.snapshot_frame_rgba().unwrap().rgba;
    assert_eq!(count_non_white_pixels(&after_undo_rgba), 0, "undo must restore blank canvas");
    assert!(ctrl.redo(), "redo after undo must restore stroke");
    let after_redo_rgba = ctrl.snapshot_frame_rgba().unwrap().rgba;
    assert_eq!(after_redo_rgba, drawn_rgba, "redo must restore exact drawn pixels");

    // Draft bytes must also re-import with the drawn pixels intact.
    ctrl.open_document(160, 120, [255, 255, 255]).unwrap();
    assert!(ctrl.import_state_bytes(&exported_draft), "import_state_bytes(draft) must succeed");
    let restored_draft_rgba = ctrl.snapshot_frame_rgba().unwrap().rgba;
    assert_eq!(restored_draft_rgba, drawn_rgba, "draft import must preserve drawn pixels");
}

#[test]
fn layer_commands_and_fill_tool_mutation_behave_consistently() {
    let _guard = GLOBAL_CTRL_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let ctrl = NativeCanvasController::global();

    ctrl.open_document(96, 96, [255, 255, 255]).unwrap();
    let _ = ctrl.drain_dirty_patches();

    let list_reply = ctrl.layer_command(r#"{"op":"list"}"#);
    assert!(list_reply.contains("layers"), "layer list must return layers JSON: {list_reply}");

    let add_reply = ctrl.layer_command(r#"{"op":"add","name":"Ink"}"#);
    assert!(!add_reply.contains(r#""ok":false"#), "layer add must succeed: {add_reply}");

    // Tool code 2 = Fill: mutates on Begin, returns false on End.
    ctrl.set_brush_state(NativeBrushState {
        preset_id: "default".to_string(),
        diameter: 8.0,
        color: [220, 40, 40, 255],
        color2: [255, 255, 255, 255],
        tool_code: 2,
        erase: false,
        filled: false,
    })
    .unwrap();

    let begin_changed = ctrl.push_pointer_sample(NormalizedPointerSample {
        phase: PointerPhase::Begin,
        kind: PointerToolKind::Touch,
        doc_x: 48.0,
        doc_y: 48.0,
        pressure: 1.0,
        xtilt: 0.0,
        ytilt: 0.0,
        dtime_sec: 0.1,
    });
    let _end_changed = ctrl.push_pointer_sample(NormalizedPointerSample {
        phase: PointerPhase::End,
        kind: PointerToolKind::Touch,
        doc_x: 48.0,
        doc_y: 48.0,
        pressure: 0.0,
        xtilt: 0.0,
        ytilt: 0.0,
        dtime_sec: 0.016,
    });
    assert!(begin_changed, "Fill tool must report mutation on Begin");
    let filled_rgba = ctrl.snapshot_frame_rgba().unwrap().rgba;
    assert!(count_non_white_pixels(&filled_rgba) > 1000, "Fill must color the canvas");

    // Visibility toggle via Session::layer {"op":"visible","id":...,"value":false}
    let list_json = ctrl.layer_command(r#"{"op":"list"}"#);
    let active_id = extract_json_string_field(&list_json, "active")
        .expect("active layer id must be present in list JSON");

    let vis_off = ctrl.layer_command(&format!(r#"{{"op":"visible","id":"{active_id}","value":false}}"#));
    assert!(!vis_off.contains(r#""ok":false"#), "visible toggle must succeed: {vis_off}");
    let hidden_rgba = ctrl.snapshot_frame_rgba().unwrap().rgba;
    assert_eq!(count_non_white_pixels(&hidden_rgba), 0, "hiding active painted layer must reveal white paper");
}

#[test]
fn doc_epoch_draft_snapshot_state_and_thumb_and_readonly_layer_list_work() {
    let _guard = GLOBAL_CTRL_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let ctrl = NativeCanvasController::global();

    ctrl.open_document(120, 90, [18, 52, 86]).unwrap();
    let epoch1 = ctrl.doc_epoch();
    assert_eq!(ctrl.doc_size(), (120, 90));
    assert_eq!(ctrl.paper_hex(), "#123456");

    // Single full-frame patch queued by open_document drains cleanly via fast path.
    let full_patch = ctrl.drain_merged_dirty_patch_bytes();
    assert_eq!(full_patch.len(), 16 + 120 * 90 * 4);
    assert_eq!(u32::from_le_bytes(full_patch[8..12].try_into().unwrap()), 120);
    assert_eq!(u32::from_le_bytes(full_patch[12..16].try_into().unwrap()), 90);

    // Read-only layer list must NOT queue dirty patches.
    let list_reply = ctrl.layer_command(r#"{"op":"list"}"#);
    assert!(list_reply.contains("layers"));
    assert!(ctrl.drain_dirty_patches().is_empty(), "layer list must not enqueue dirty patches");

    // Draw and export draft snapshot with expected epoch.
    ctrl.set_brush_state(NativeBrushState {
        preset_id: "default".to_string(),
        diameter: 10.0,
        color: [240, 200, 40, 255],
        color2: [255, 255, 255, 255],
        tool_code: 0,
        erase: false,
        filled: false,
    })
    .unwrap();
    let _ = draw_line(&ctrl, 16.0, 16.0, 90.0, 70.0);

    let (dw, dh, rev, got_epoch, hcpd) = ctrl.export_draft_snapshot(Some(epoch1)).unwrap();
    assert_eq!((dw, dh), (120, 90));
    assert_eq!(got_epoch, epoch1);
    assert!(rev >= 1);
    assert!(!hcpd.is_empty());

    // Stale expected epoch must fail cleanly.
    let stale_err = ctrl.export_draft_snapshot(Some(epoch1 + 99)).unwrap_err();
    assert_eq!(stale_err, "stale_doc_epoch");

    // Combined state + thumb snapshot captures both under one lock.
    let snap = ctrl.export_state_and_thumb_rgba(60).unwrap();
    assert_eq!((snap.width, snap.height), (120, 90));
    assert_eq!(snap.rev, rev);
    assert!(!snap.hcpd.is_empty());
    assert!(snap.thumb_width <= 60 && snap.thumb_height <= 60);
    assert_eq!(
        snap.thumb_rgba.len(),
        (snap.thumb_width as usize) * (snap.thumb_height as usize) * 4
    );

    // Importing state bumps doc_epoch and updates doc_size.
    ctrl.open_document(64, 64, [255, 255, 255]).unwrap();
    let epoch2 = ctrl.doc_epoch();
    assert!(epoch2 > epoch1);
    assert_eq!(ctrl.doc_size(), (64, 64));

    assert!(ctrl.import_state_bytes(&snap.hcpd));
    let epoch3 = ctrl.doc_epoch();
    assert!(epoch3 > epoch2);
    assert_eq!(ctrl.doc_size(), (120, 90));
    assert_eq!(ctrl.paper_hex(), "#123456");
}

fn extract_json_string_field(json: &str, key: &str) -> Option<String> {
    let needle = format!("\"{key}\":\"");
    let start = json.find(&needle)? + needle.len();
    let end = json[start..].find('"')? + start;
    Some(json[start..end].to_string())
}
