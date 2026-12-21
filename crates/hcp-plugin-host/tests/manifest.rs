// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Manifest checks reject bad packages before any plugin code runs.

use std::io::{Cursor, Write};

use hcp_plugin_host::inspect_package_json;
use zip::write::SimpleFileOptions;
use zip::ZipWriter;

fn zip_with(files: &[(&str, &str)]) -> Vec<u8> {
    let mut cursor = Cursor::new(Vec::new());
    {
        let mut writer = ZipWriter::new(&mut cursor);
        let options = SimpleFileOptions::default();
        for (name, body) in files {
            writer.start_file(*name, options).unwrap();
            writer.write_all(body.as_bytes()).unwrap();
        }
        writer.finish().unwrap();
    }
    cursor.into_inner()
}

fn hello_manifest() -> String {
    std::fs::read_to_string("tests/fixtures/hello/plugin.json").unwrap()
}

#[test]
fn accepts_hello_manifest() {
    let main = std::fs::read_to_string("tests/fixtures/hello/main.py").unwrap();
    let bytes = zip_with(&[("plugin.json", &hello_manifest()), ("main.py", &main)]);
    let result = inspect_package_json(&bytes);
    assert!(result.contains("\"ok\":true"), "{result}");
    assert!(result.contains("org.example.hello"), "{result}");
}

#[test]
fn rejects_missing_manifest() {
    let bytes = zip_with(&[("main.py", "pass\n")]);
    let result = inspect_package_json(&bytes);
    assert!(result.contains("缺少 plugin.json"), "{result}");
}

#[test]
fn accepts_unknown_manifest_fields() {
    let manifest = hello_manifest().replace(
        "\"schemaVersion\": 1,",
        "\"schemaVersion\": 1, \"futureField\": true,",
    ).replace(
        "\"commands\":",
        "\"futureKind\": [{ \"id\": \"org.example.hello.future\" }], \"commands\":",
    );
    let main = std::fs::read_to_string("tests/fixtures/hello/main.py").unwrap();
    let bytes = zip_with(&[("plugin.json", &manifest), ("main.py", &main)]);
    let result = inspect_package_json(&bytes);
    assert!(result.contains("\"ok\":true"), "{result}");
}

#[test]
fn rejects_api_newer_than_host() {
    let manifest = hello_manifest().replace("\">=1.0 <2\"", "\">=1.1 <2\"");
    let main = std::fs::read_to_string("tests/fixtures/hello/main.py").unwrap();
    let bytes = zip_with(&[("plugin.json", &manifest), ("main.py", &main)]);
    let result = inspect_package_json(&bytes);
    assert!(result.contains("接口版本"), "{result}");
}

#[test]
fn rejects_unknown_permission() {
    let manifest = hello_manifest().replace(
        "\"permissions\": [\"document.read\", \"document.write\"]",
        "\"permissions\": [\"disk.admin\"]",
    );
    let bytes = zip_with(&[("plugin.json", &manifest), ("main.py", "pass\n")]);
    let result = inspect_package_json(&bytes);
    assert!(result.contains("未知权限"), "{result}");
}

#[test]
fn rejects_lua_runtime() {
    let manifest = hello_manifest().replace("\"pyawa\"", "\"lua\"");
    let bytes = zip_with(&[("plugin.json", &manifest), ("main.py", "pass\n")]);
    let result = inspect_package_json(&bytes);
    assert!(result.contains("Lua"), "{result}");
}

#[test]
fn rejects_path_escape() {
    let bytes = zip_with(&[
        ("plugin.json", &hello_manifest()),
        ("../escape.py", "pass\n"),
        ("main.py", "pass\n"),
    ]);
    let result = inspect_package_json(&bytes);
    assert!(result.contains("路径不合法"), "{result}");
}

#[test]
fn rejects_illegal_main_class() {
    let manifest = hello_manifest().replace("HelloPlugin", "1Bad");
    let bytes = zip_with(&[("plugin.json", &manifest), ("main.py", "pass\n")]);
    let result = inspect_package_json(&bytes);
    assert!(result.contains("mainClass"), "{result}");
}

#[test]
fn rejects_api_mismatch() {
    let manifest = hello_manifest().replace(">=1.0 <2", ">=9");
    let bytes = zip_with(&[("plugin.json", &manifest), ("main.py", "pass\n")]);
    let result = inspect_package_json(&bytes);
    assert!(result.contains("接口版本"), "{result}");
}
