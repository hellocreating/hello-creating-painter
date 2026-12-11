//! `.abcbru` v1: a readable JSON list of brush presets.
//!
//! Unknown dynamics keys are dropped. The pretty text is what the shell writes
//! to disk; this module does not open files.

use serde_json::{Map, Number, Value};

const TOOLS: &[&str] = &[
    "brush",
    "eraser",
    "glow",
    "spray",
    "fill",
    "gradient",
    "line",
    "rect",
    "ellipse",
    "eyedropper",
];

/// Builds pretty `.abcbru` JSON from presets. Empty or unusable lists error.
pub fn encode_abcbru(presets: &[Value], name: Option<&str>) -> Result<String, String> {
    let presets = sanitize_all(presets)?;
    let mut object = Map::new();
    object.insert("format".to_string(), Value::String("abcbru".to_string()));
    object.insert("version".to_string(), Value::Number(Number::from(1)));
    object.insert("presets".to_string(), Value::Array(presets));
    if let Some(name) = name.map(str::trim).filter(|name| !name.is_empty()) {
        object.insert("name".to_string(), Value::String(name.to_string()));
    }
    serde_json::to_string_pretty(&Value::Object(object)).map_err(|err| err.to_string())
}

/// Validates `.abcbru` text and returns the sanitized package as pretty JSON.
pub fn decode_abcbru(text: &str) -> Result<String, String> {
    let value: Value = serde_json::from_str(text).map_err(|_| "文件不是有效的 JSON".to_string())?;
    let record = value.as_object().ok_or("文件内容不是笔刷包")?;
    if record.get("format").and_then(Value::as_str) != Some("abcbru") {
        return Err("不是 .abcbru 笔刷包（format 字段不符）".to_string());
    }
    if record.get("version").and_then(Value::as_u64) != Some(1) {
        let version = record.get("version").map(|item| item.to_string()).unwrap_or_else(|| "未知".to_string());
        return Err(format!("不支持的笔刷包版本：{version}"));
    }
    let presets = record.get("presets").and_then(Value::as_array).ok_or("笔刷包缺少 presets 数组")?;
    let name = record.get("name").and_then(Value::as_str);
    encode_abcbru(presets, name)
}

fn sanitize_all(presets: &[Value]) -> Result<Vec<Value>, String> {
    let presets: Vec<Value> = presets.iter().filter_map(sanitize_preset).collect();
    if presets.is_empty() {
        return Err("笔刷包里没有可用的预设".to_string());
    }
    Ok(presets)
}

/// Keeps one preset when id, label and tool are usable. Bad dynamics are dropped.
fn sanitize_preset(value: &Value) -> Option<Value> {
    let record = value.as_object()?;
    let id = record.get("id").and_then(Value::as_str).map(str::trim).filter(|id| !id.is_empty())?;
    let label = record.get("label").and_then(Value::as_str).map(str::trim).filter(|label| !label.is_empty())?;
    let tool = record.get("tool").and_then(Value::as_str)?;
    if !TOOLS.contains(&tool) {
        return None;
    }
    let mut preset = Map::new();
    preset.insert("id".to_string(), Value::String(id.to_string()));
    preset.insert("label".to_string(), Value::String(label.to_string()));
    preset.insert("tool".to_string(), Value::String(tool.to_string()));
    preset.insert("dynamics".to_string(), sanitize_dynamics(record.get("dynamics")));
    if let Some(icon) = record.get("icon").and_then(Value::as_str).filter(|icon| !icon.is_empty()) {
        preset.insert("icon".to_string(), Value::String(icon.to_string()));
    }
    if let Some(path) = record.get("previewPath").and_then(Value::as_str) {
        preset.insert("previewPath".to_string(), Value::String(path.to_string()));
    }
    Some(Value::Object(preset))
}

/// Copies only the numeric and boolean dynamics the ink engine understands.
fn sanitize_dynamics(value: Option<&Value>) -> Value {
    let mut out = Map::new();
    let Some(record) = value.and_then(Value::as_object) else {
        return Value::Object(out);
    };
    copy_unit(&mut out, record, "thinning", 0.0, 1.0);
    copy_unit(&mut out, record, "smoothing", 0.0, 1.0);
    copy_unit(&mut out, record, "streamline", 0.0, 1.0);
    copy_unit(&mut out, record, "opacity", 0.0, 1.0);
    copy_unit(&mut out, record, "flow", 0.0, 1.0);
    copy_unit(&mut out, record, "spacing", 0.01, 4.0);
    copy_unit(&mut out, record, "randomJitter", 0.0, 2.0);
    if let Some(flag) = record.get("taperStart").and_then(Value::as_bool) {
        out.insert("taperStart".to_string(), Value::Bool(flag));
    }
    if let Some(flag) = record.get("taperEnd").and_then(Value::as_bool) {
        out.insert("taperEnd".to_string(), Value::Bool(flag));
    }
    Value::Object(out)
}

fn copy_unit(out: &mut Map<String, Value>, record: &Map<String, Value>, key: &str, min: f64, max: f64) {
    let Some(number) = record.get(key).and_then(Value::as_f64) else {
        return;
    };
    if !number.is_finite() {
        return;
    }
    let clamped = number.clamp(min, max);
    if let Some(stored) = Number::from_f64(clamped) {
        out.insert(key.to_string(), Value::Number(stored));
    }
}
