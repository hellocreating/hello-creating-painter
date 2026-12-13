//! JSON adapter for the document view. Wasm and the C ABI both call this.

use hcp_document::{contain_layout, CanvasView, ViewMetrics};
use serde_json::{json, Value};

/// Applies one view command and returns the resulting numbers as JSON.
pub fn view_command(state_json: &str, command_json: &str) -> String {
    let state = match serde_json::from_str::<Value>(state_json) {
        Ok(state) => state,
        Err(_) => return fail("bad_state"),
    };
    let command = match serde_json::from_str::<Value>(command_json) {
        Ok(command) => command,
        Err(_) => return fail("bad_command"),
    };
    let mut view = read_view(&state);
    let metrics = read_metrics(&command);
    let op = command.get("op").and_then(Value::as_str).unwrap_or("");
    let mut point = None;
    match op {
        "fit" => view = CanvasView::fit(metrics),
        "fitRect" => {
            view = view.fit_rect(
                metrics,
                (num(&command, "ax"), num(&command, "ay")),
                (num(&command, "bx"), num(&command, "by")),
            );
        }
        "refresh" => view = view.refresh(metrics, num(&command, "lastFit")),
        "setScale" => view = view.set_scale(metrics, num(&command, "scale"), (num(&command, "anchorX"), num(&command, "anchorY"))),
        "zoomBy" => view = view.zoom_by(metrics, num(&command, "factor"), (num(&command, "anchorX"), num(&command, "anchorY"))),
        "panBy" => view = view.pan_by(metrics, num(&command, "dx"), num(&command, "dy")),
        // One gesture step: pan + zoom + twist without three JSON/wasm round-trips.
        "pinch" => {
            view = view.pan_by(metrics, num(&command, "dx"), num(&command, "dy"));
            view = view.zoom_by(
                metrics,
                num(&command, "factor"),
                (num(&command, "anchorX"), num(&command, "anchorY")),
            );
            let delta = num(&command, "rotation");
            if delta != 0.0 {
                view = view.set_rotation(view.rotation + delta);
            }
        }
        "rotate" => view = view.set_rotation(num(&command, "radians")),
        "restore" => {
            view = view.restore(
                metrics,
                CanvasView {
                    scale: num(&command, "scale"),
                    pan_x: num(&command, "panX"),
                    pan_y: num(&command, "panY"),
                    rotation: num(&command, "rotation"),
                },
            );
        }
        "screen" => point = Some(view.screen_to_document(metrics, num(&command, "dx"), num(&command, "dy"))),
        "ratio" => {}
        "layout" => return layout_box(&metrics),
        _ => return fail("bad_command"),
    }
    let frame = view.frame(metrics);
    let mut body = json!({
        "ok": true,
        "scale": frame.view.scale,
        "panX": frame.view.pan_x,
        "panY": frame.view.pan_y,
        "rotation": frame.view.rotation,
        "fitScale": frame.fit_scale,
        "ratio": frame.ratio
    });
    if let Some((x, y)) = point {
        body["x"] = json!(x);
        body["y"] = json!(y);
    }
    body.to_string()
}

fn read_view(state: &Value) -> CanvasView {
    CanvasView {
        scale: num(state, "scale").max(0.000_001),
        pan_x: num(state, "panX"),
        pan_y: num(state, "panY"),
        rotation: num(state, "rotation"),
    }
}

fn read_metrics(command: &Value) -> ViewMetrics {
    ViewMetrics {
        stage_w: num(command, "stageW"),
        stage_h: num(command, "stageH"),
        surface_w: num(command, "surfaceW"),
        surface_h: num(command, "surfaceH"),
        doc_w: num(command, "docW"),
        doc_h: num(command, "docH"),
        min_scale: {
            let value = num(command, "minScale");
            if value == 0.0 { 0.02 } else { value }
        },
        max_scale: {
            let value = num(command, "maxScale");
            if value == 0.0 { 8.0 } else { value }
        },
        min_visible: {
            let value = command.get("minVisible").and_then(Value::as_f64);
            value.map(|value| value as f32).unwrap_or(80.0)
        },
    }
}

fn num(value: &Value, key: &str) -> f32 {
    value.get(key).and_then(Value::as_f64).unwrap_or(0.0) as f32
}

/// Reports the fitted CSS box without changing the current view.
fn layout_box(metrics: &ViewMetrics) -> String {
    match contain_layout(metrics.stage_w, metrics.stage_h, metrics.doc_w, metrics.doc_h) {
        Some((width, height)) => json!({ "ok": true, "layoutW": width, "layoutH": height }).to_string(),
        None => json!({ "ok": true }).to_string(),
    }
}

fn fail(error: &str) -> String {
    json!({ "ok": false, "error": error }).to_string()
}
