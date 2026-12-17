// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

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
        // One gesture step: pan, then zoom and twist about the finger midpoint.
        "pinch" => {
            view = view.pan_by(metrics, num(&command, "dx"), num(&command, "dy"));
            view = view.zoom_by(
                metrics,
                num(&command, "factor"),
                (num(&command, "anchorX"), num(&command, "anchorY")),
            );
            let delta = num(&command, "rotation");
            if delta != 0.0 {
                view = view.rotate_by(
                    metrics,
                    delta,
                    (num(&command, "anchorX"), num(&command, "anchorY")),
                );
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

#[cfg(test)]
mod tests {
    use super::*;

    /// One view command with a fixed stage, plus the fields a step needs.
    fn command(op: &str, extra: Value) -> String {
        let mut body = json!({
            "op": op,
            "stageW": 200, "stageH": 200,
            "surfaceW": 100, "surfaceH": 100,
            "docW": 100, "docH": 100
        });
        let map = body.as_object_mut().unwrap();
        for (key, value) in extra.as_object().unwrap() {
            map.insert(key.clone(), value.clone());
        }
        body.to_string()
    }

    #[test]
    fn pinch_twist_stays_on_the_finger_midpoint_after_zoom() {
        let fitted = view_command(
            r#"{"scale":1,"panX":0,"panY":0,"rotation":0}"#,
            &command("fit", json!({})),
        );
        let zoomed = view_command(&fitted, &command("zoomBy", json!({ "factor": 2, "anchorX": 40, "anchorY": -10 })));
        let twisted = view_command(
            &zoomed,
            &command("pinch", json!({
                "dx": 0, "dy": 0, "factor": 1, "rotation": 0.6,
                "anchorX": 40, "anchorY": -10
            })),
        );
        let before = serde_json::from_str::<Value>(&view_command(
            &zoomed,
            &command("screen", json!({ "dx": 40, "dy": -10 })),
        ))
        .unwrap();
        let after = serde_json::from_str::<Value>(&view_command(
            &twisted,
            &command("screen", json!({ "dx": 40, "dy": -10 })),
        ))
        .unwrap();
        let zoomed_view = serde_json::from_str::<Value>(&zoomed).unwrap();
        let twisted_view = serde_json::from_str::<Value>(&twisted).unwrap();
        let pan_dx = (twisted_view["panX"].as_f64().unwrap() - zoomed_view["panX"].as_f64().unwrap()).abs();
        let pan_dy = (twisted_view["panY"].as_f64().unwrap() - zoomed_view["panY"].as_f64().unwrap()).abs();
        assert!(pan_dx > 0.5 || pan_dy > 0.5, "twist about an off-centre midpoint must move the pan");
        assert!((before["x"].as_f64().unwrap() - after["x"].as_f64().unwrap()).abs() < 1.0e-4);
        assert!((before["y"].as_f64().unwrap() - after["y"].as_f64().unwrap()).abs() < 1.0e-4);
    }
}
