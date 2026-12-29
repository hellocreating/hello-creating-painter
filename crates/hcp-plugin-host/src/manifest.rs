// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

//! Validates `plugin.json` without running plugin code.

use serde::{Deserialize, Serialize};

use crate::package::check_package_path;

/// Host API version plugins declare against.
pub const HOST_API: &str = "1.5.0";

/// A rejected package or activation, with a sentence the shell can show.
#[derive(Debug, Clone)]
pub struct HostError {
    pub message: String,
}

impl HostError {
    /// Builds an error from a user-facing sentence.
    pub fn new(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
        }
    }
}

/// Checked plugin manifest. Unknown fields are ignored so a newer package can still be read.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Manifest {
    #[serde(rename = "schemaVersion")]
    pub schema_version: u32,
    pub id: String,
    pub name: String,
    pub version: String,
    pub api: String,
    pub runtime: String,
    pub entry: String,
    #[serde(rename = "mainClass", default)]
    pub main_class: Option<String>,
    #[serde(default)]
    pub permissions: Vec<String>,
    #[serde(default)]
    pub contributes: Contributes,
    #[serde(default)]
    pub platforms: Option<Vec<String>>,
    #[serde(default)]
    pub author: Option<String>,
    #[serde(default)]
    pub license: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub icon: Option<String>,
}

/// Declared contribution ids. Install reads this and does not run code.
/// Unknown contribution keys are ignored until this host learns that kind.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Contributes {
    #[serde(default)]
    pub commands: Vec<Contribution>,
    #[serde(default)]
    pub panels: Vec<Contribution>,
    #[serde(default, rename = "railButtons", alias = "rail_buttons")]
    pub rail_buttons: Vec<Contribution>,
    #[serde(default)]
    pub tools: Vec<Contribution>,
    #[serde(default)]
    pub formats: Vec<Contribution>,
    #[serde(default)]
    pub brushes: Vec<Contribution>,
}

/// One contributed item with a stable id and a title.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Contribution {
    pub id: String,
    #[serde(default)]
    pub title: String,
    /// Command a rail button runs. Other contribution kinds leave this empty.
    #[serde(default)]
    pub command: String,
    /// File extensions claimed by a format. Other contribution kinds leave this empty.
    #[serde(default)]
    pub extensions: Vec<String>,
    /// Package-relative `.abcbru` path for a brush contribution. Other kinds leave this empty.
    #[serde(default)]
    pub path: String,
}

/// Parses and checks one manifest. Does not touch plugin source.
pub fn inspect_manifest(raw: &str) -> Result<Manifest, HostError> {
    let mut manifest: Manifest = serde_json::from_str(raw).map_err(|_| HostError::new("plugin.json 无法解析"))?;
    if manifest.schema_version != 1 {
        return Err(HostError::new("不支持的清单版本"));
    }
    if !valid_plugin_id(&manifest.id) {
        return Err(HostError::new("插件 id 必须是反向域名"));
    }
    if manifest.name.trim().is_empty() {
        return Err(HostError::new("缺少插件名称"));
    }
    if !valid_semver(&manifest.version) {
        return Err(HostError::new("插件版本必须是 x.y.z"));
    }
    if !api_matches(&manifest.api, HOST_API) {
        return Err(HostError::new("插件需要的接口版本与当前宿主不合"));
    }
    if manifest.runtime == "pyawa" {
        return Err(HostError::new("Pyawa 运行时已废弃，请迁移至 runtime: lua"));
    }
    if manifest.runtime != "lua" {
        return Err(HostError::new("插件运行时必须是 lua"));
    }
    check_package_path(&manifest.entry)?;
    if let Some(class_name) = &manifest.main_class {
        if !valid_class_name(class_name) {
            return Err(HostError::new("mainClass 不是合法的类名"));
        }
    }
    for permission in &manifest.permissions {
        if !known_permission(permission) {
            return Err(HostError::new(format!("未知权限：{permission}")));
        }
        if let Some(host) = permission.strip_prefix("network:") {
            if !valid_network_host(host) {
                return Err(HostError::new("network 权限必须是主机名"));
            }
        }
        if let Some(scope) = permission
            .strip_prefix("files.read:")
            .or_else(|| permission.strip_prefix("files.write:"))
        {
            if !matches!(scope, "package" | "plugin-data" | "user-selected") {
                return Err(HostError::new("文件权限只能是 package、plugin-data 或 user-selected"));
            }
        }
    }
    check_contributions(&manifest)?;
    for format in &mut manifest.contributes.formats {
        format.extensions = format
            .extensions
            .iter()
            .map(|extension| normalize_extension(extension))
            .collect();
    }
    let command_ids: std::collections::BTreeSet<&str> = manifest
        .contributes
        .commands
        .iter()
        .map(|item| item.id.as_str())
        .collect();
    for button in &manifest.contributes.rail_buttons {
        if button.id.trim().is_empty() {
            return Err(HostError::new("左侧栏按钮缺少 id"));
        }
        if !button.command.is_empty() && !command_ids.contains(button.command.as_str()) {
            return Err(HostError::new("左侧栏按钮必须指向本插件的命令"));
        }
    }
    if let Some(icon) = &manifest.icon {
        check_package_path(icon)?;
    }
    Ok(manifest)
}

/// Human sentence for one permission id, used by the install page.
pub fn permission_label(permission: &str) -> String {
    match permission {
        "document.read" => "查看当前作品的图层和选区".into(),
        "document.write" => "修改作品。修改可以撤销".into(),
        "document.export" => "导出图片或工程副本".into(),
        "document.pixels.read" => "读取像素".into(),
        "document.pixels.write" => "改写像素".into(),
        "gallery.read" => "查看图库".into(),
        "gallery.write" => "整理图库".into(),
        "animation.read" => "查看动画帧".into(),
        "animation.write" => "修改动画帧".into(),
        "clipboard.read" => "读取剪贴板".into(),
        "clipboard.write" => "写入剪贴板".into(),
        "ui.panel" => "在界面上增加面板".into(),
        "audio.output" => "播放声音".into(),
        "audio.input" => "使用麦克风或录音。系统还会再问一次".into(),
        "input.stroke" => "查看正在绘制的笔画".into(),
        other if other.starts_with("files.read:") || other.starts_with("files.write:") => {
            "读或写插件自己的数据、导出位置，或你当场选的文件".into()
        }
        other if other.starts_with("network:") => "访问列出的网站".into(),
        other => other.to_string(),
    }
}

fn valid_plugin_id(id: &str) -> bool {
    let mut parts = id.split('.');
    let Some(first) = parts.next() else {
        return false;
    };
    if !label_ok(first) {
        return false;
    }
    let mut count = 1;
    for part in parts {
        if !label_ok(part) {
            return false;
        }
        count += 1;
    }
    count >= 2
}

fn label_ok(label: &str) -> bool {
    let mut chars = label.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    if !first.is_ascii_lowercase() && !first.is_ascii_digit() {
        return false;
    }
    chars.all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '-')
}

fn valid_semver(version: &str) -> bool {
    let parts: Vec<&str> = version.split('.').collect();
    parts.len() == 3 && parts.iter().all(|part| !part.is_empty() && part.chars().all(|ch| ch.is_ascii_digit()))
}

fn valid_class_name(name: &str) -> bool {
    let mut chars = name.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    (first.is_ascii_alphabetic() || first == '_') && chars.all(|ch| ch.is_ascii_alphanumeric() || ch == '_')
}

/// Tools and formats must have ids. Format extensions cannot steal built-in types.
fn check_contributions(manifest: &Manifest) -> Result<(), HostError> {
    for tool in &manifest.contributes.tools {
        if tool.id.trim().is_empty() || tool.title.trim().is_empty() {
            return Err(HostError::new("工具缺少 id 或标题"));
        }
    }
    for format in &manifest.contributes.formats {
        if format.id.trim().is_empty() || format.title.trim().is_empty() {
            return Err(HostError::new("格式缺少 id 或标题"));
        }
        if format.extensions.is_empty() {
            return Err(HostError::new("格式缺少扩展名"));
        }
        for extension in &format.extensions {
            let ext = normalize_extension(extension);
            if ext.is_empty() || reserved_extension(&ext) {
                return Err(HostError::new("格式扩展名不能覆盖已有格式"));
            }
        }
    }
    for panel in &manifest.contributes.panels {
        if panel.id.trim().is_empty() {
            return Err(HostError::new("面板缺少 id"));
        }
    }
    for brush in &manifest.contributes.brushes {
        if brush.id.trim().is_empty() {
            return Err(HostError::new("笔刷缺少 id"));
        }
        check_package_path(&brush.path)?;
        if !brush.path.ends_with(".abcbru") {
            return Err(HostError::new("笔刷路径必须是包内的 .abcbru"));
        }
    }
    Ok(())
}

/// Lowercases an extension and drops a leading dot.
pub fn normalize_extension(extension: &str) -> String {
    extension.trim().trim_start_matches('.').to_ascii_lowercase()
}

/// Built-in open and export suffixes plugins may not claim.
fn reserved_extension(extension: &str) -> bool {
    matches!(extension, "hcpcan" | "psd" | "png" | "jpeg" | "jpg" | "webp")
}

/// `network:` may name one host. Paths and wildcards are rejected.
fn valid_network_host(host: &str) -> bool {
    if host.is_empty() || host.contains('/') || host.contains('*') || host.contains(':') || host.contains(' ') {
        return false;
    }
    host.chars()
        .all(|ch| ch.is_ascii_alphanumeric() || ch == '.' || ch == '-')
        && host.contains('.')
        && !host.starts_with('.')
        && !host.ends_with('.')
}

fn known_permission(permission: &str) -> bool {
    matches!(
        permission,
        "document.read"
            | "document.write"
            | "document.export"
            | "document.pixels.read"
            | "document.pixels.write"
            | "gallery.read"
            | "gallery.write"
            | "animation.read"
            | "animation.write"
            | "clipboard.read"
            | "clipboard.write"
            | "ui.panel"
            | "audio.output"
            | "audio.input"
            | "input.stroke"
    ) || permission.starts_with("files.read:")
        || permission.starts_with("files.write:")
        || permission.starts_with("network:")
}

/// Returns true when `version` satisfies a space-separated range such as `>=1.0 <2`.
fn api_matches(range: &str, version: &str) -> bool {
    let current = parse_version(version);
    let Some(current) = current else {
        return false;
    };
    let clauses: Vec<&str> = range.split_whitespace().collect();
    if clauses.is_empty() {
        return false;
    }
    clauses.iter().all(|clause| clause_matches(clause, current))
}

fn clause_matches(clause: &str, current: (u32, u32, u32)) -> bool {
    let (op, rest) = if let Some(rest) = clause.strip_prefix(">=") {
        (">=", rest)
    } else if let Some(rest) = clause.strip_prefix("<=") {
        ("<=", rest)
    } else if let Some(rest) = clause.strip_prefix('>') {
        (">", rest)
    } else if let Some(rest) = clause.strip_prefix('<') {
        ("<", rest)
    } else if let Some(rest) = clause.strip_prefix('=') {
        ("=", rest)
    } else {
        ("=", clause)
    };
    let Some(wanted) = parse_version(rest) else {
        return false;
    };
    match op {
        ">=" => current >= wanted,
        "<=" => current <= wanted,
        ">" => current > wanted,
        "<" => current < wanted,
        _ => current == wanted,
    }
}

fn parse_version(text: &str) -> Option<(u32, u32, u32)> {
    let mut parts = text.split('.');
    let major = parts.next()?.parse().ok()?;
    let minor = parts.next().unwrap_or("0").parse().ok()?;
    let patch = parts.next().unwrap_or("0").parse().ok()?;
    if parts.next().is_some() {
        return None;
    }
    Some((major, minor, patch))
}
