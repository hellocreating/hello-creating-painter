// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! `.abcbru` v1: a readable JSON list of brush presets.
//!
//! A preset is `{ id, label, tool, presetId }`. `presetId` names the engine-side
//! `.myb` preset, so this format carries no UI shaping knobs. Legacy `dynamics`
//! objects from older packages are dropped on read instead of being preserved,
//! because no engine consumes them any more. The pretty text is what the shell
//! writes to disk; this module does not open files.

use serde_json::{Map, Number, Value};

const TOOLS: &[&str] = &[
    "brush",
    "eraser",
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

/// Keeps one preset when id, label and tool are usable.
/// `presetId` is optional; legacy `dynamics` from older packages is dropped.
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
    if let Some(preset_id) = record
        .get("presetId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|preset_id| !preset_id.is_empty() && preset_id.len() <= 64)
    {
        preset.insert("presetId".to_string(), Value::String(preset_id.to_string()));
    }
    if let Some(icon) = record.get("icon").and_then(Value::as_str).filter(|icon| !icon.is_empty()) {
        preset.insert("icon".to_string(), Value::String(icon.to_string()));
    }
    if let Some(path) = record.get("previewPath").and_then(Value::as_str) {
        preset.insert("previewPath".to_string(), Value::String(path.to_string()));
    }
    Some(Value::Object(preset))
}
