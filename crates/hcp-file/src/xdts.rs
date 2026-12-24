// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Pure-Rust XDTS (eXchange Digital Time Sheet) codec.
//!
//! Follows the Clip Studio Paint / OpenToonz / Toei `exchangeDigitalTimeSheet Save Data`
//! JSON-line format so animation exposure sheets can round-trip with zero extra deps.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// Standard header line required by the XDTS specification.
pub const XDTS_HEADER: &str = "exchangeDigitalTimeSheet Save Data";
/// Standard marker for an empty / held-off exposure frame.
pub const NULL_CELL: &str = "SYMBOL_NULL_CELL";

/// A parsed XDTS exposure sheet.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct XdtsSheet {
    pub version: u32,
    pub tables: Vec<XdtsTable>,
}

/// One timetable (cut) inside an XDTS sheet.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct XdtsTable {
    pub name: String,
    pub duration: u32,
    pub columns: Vec<String>,
    /// Each track corresponds to a column and holds `(frame_index, cell_symbol)` pairs.
    pub tracks: Vec<Vec<(u32, String)>>,
}

/// Parses an XDTS document string into `XdtsSheet`.
pub fn decode_xdts(text: &str) -> Result<XdtsSheet, String> {
    let trimmed = text.trim_start_matches('\u{feff}');
    let (first_line, body) = trimmed
        .split_once('\n')
        .ok_or_else(|| "xdts: missing header line".to_string())?;
    if first_line.trim() != XDTS_HEADER {
        return Err("xdts: invalid header line".into());
    }
    let root: Value = serde_json::from_str(body.trim())
        .map_err(|err| format!("xdts: invalid JSON body: {err}"))?;
    let version = root.get("version").and_then(Value::as_u64).unwrap_or(5) as u32;
    let mut tables = Vec::new();
    if let Some(arr) = root.get("timeTables").and_then(Value::as_array) {
        for item in arr {
            let name = item
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("Cut")
                .to_string();
            let duration = item.get("duration").and_then(Value::as_u64).unwrap_or(1) as u32;
            let mut columns = Vec::new();
            let mut tracks = Vec::new();
            if let Some(fields) = item.get("fields").and_then(Value::as_array) {
                for field in fields {
                    if field.get("fieldId").and_then(Value::as_u64) != Some(0) {
                        continue;
                    }
                    if let Some(t_arr) = field.get("tracks").and_then(Value::as_array) {
                        for track in t_arr {
                            let track_no = track.get("trackNo").and_then(Value::as_u64).unwrap_or(0);
                            columns.push(format!("C{}", track_no + 1));
                            let mut frames = Vec::new();
                            if let Some(f_arr) = track.get("frames").and_then(Value::as_array) {
                                for f in f_arr {
                                    let frame_idx =
                                        f.get("frame").and_then(Value::as_u64).unwrap_or(0) as u32;
                                    let val = f
                                        .get("data")
                                        .and_then(Value::as_array)
                                        .and_then(|d| d.first())
                                        .and_then(|d| d.get("values"))
                                        .and_then(Value::as_array)
                                        .and_then(|v| v.first())
                                        .and_then(Value::as_str)
                                        .unwrap_or(NULL_CELL)
                                        .to_string();
                                    frames.push((frame_idx, val));
                                }
                            }
                            tracks.push(frames);
                        }
                    }
                }
            }
            if let Some(header) = item.get("timeTableHeaders").and_then(Value::as_array) {
                for h in header {
                    if h.get("fieldId").and_then(Value::as_u64) == Some(0) {
                        if let Some(names) = h.get("names").and_then(Value::as_array) {
                            columns = names
                                .iter()
                                .filter_map(Value::as_str)
                                .map(str::to_string)
                                .collect();
                        }
                    }
                }
            }
            tables.push(XdtsTable {
                name,
                duration,
                columns,
                tracks,
            });
        }
    }
    Ok(XdtsSheet { version, tables })
}

/// Serializes an `XdtsSheet` back into the standard XDTS text format.
pub fn encode_xdts(sheet: &XdtsSheet) -> Result<String, String> {
    let mut time_tables = Vec::with_capacity(sheet.tables.len());
    for table in &sheet.tables {
        let mut tracks_json = Vec::with_capacity(table.tracks.len());
        for (track_no, frames) in table.tracks.iter().enumerate() {
            let frames_json: Vec<Value> = frames
                .iter()
                .map(|(frame, symbol)| {
                    json!({
                        "data": [{ "id": 0, "values": [symbol] }],
                        "frame": frame
                    })
                })
                .collect();
            tracks_json.push(json!({
                "frames": frames_json,
                "trackNo": track_no
            }));
        }
        time_tables.push(json!({
            "duration": table.duration,
            "fields": [{ "fieldId": 0, "tracks": tracks_json }],
            "name": table.name,
            "timeTableHeaders": [{ "fieldId": 0, "names": table.columns }]
        }));
    }
    let body = json!({
        "header": { "cut": "", "scene": "" },
        "timeTables": time_tables,
        "version": sheet.version
    });
    let pretty = serde_json::to_string_pretty(&body).map_err(|err| err.to_string())?;
    Ok(format!("{XDTS_HEADER}\n{pretty}\n"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn xdts_round_trip_keeps_tracks_and_frames() {
        let sheet = XdtsSheet {
            version: 5,
            tables: vec![XdtsTable {
                name: "cut001".into(),
                duration: 24,
                columns: vec!["A".into()],
                tracks: vec![vec![
                    (0, "1".into()),
                    (12, "2".into()),
                    (24, NULL_CELL.into()),
                ]],
            }],
        };
        let encoded = encode_xdts(&sheet).unwrap();
        assert!(encoded.starts_with(XDTS_HEADER));
        let decoded = decode_xdts(&encoded).unwrap();
        assert_eq!(decoded, sheet);
    }
}
