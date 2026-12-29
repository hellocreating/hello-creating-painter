// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

//! Reads a plugin zip and keeps every path inside the package.

use std::collections::BTreeMap;
use std::io::{Cursor, Read};

use crate::manifest::HostError;

/// One plugin package after path checks. File bytes stay in memory.
pub struct Package {
    pub manifest_json: String,
    pub files: BTreeMap<String, Vec<u8>>,
}

/// Opens a zip, rejects absolute paths and `..`, and requires `plugin.json`.
pub fn read_package(bytes: &[u8]) -> Result<Package, HostError> {
    let cursor = Cursor::new(bytes);
    let mut archive = zip::ZipArchive::new(cursor).map_err(|_| HostError::new("插件包不是有效的 zip"))?;
    let mut files = BTreeMap::new();
    for index in 0..archive.len() {
        let mut file = archive
            .by_index(index)
            .map_err(|_| HostError::new("插件包无法读取"))?;
        if file.is_dir() {
            continue;
        }
        let name = file.name().replace('\\', "/");
        check_package_path(&name)?;
        let mut body = Vec::new();
        file.read_to_end(&mut body)
            .map_err(|_| HostError::new("插件包无法读取"))?;
        files.insert(name, body);
    }
    let manifest = files
        .get("plugin.json")
        .ok_or_else(|| HostError::new("缺少 plugin.json"))?;
    let manifest_json = String::from_utf8(manifest.clone()).map_err(|_| HostError::new("plugin.json 不是 UTF-8"))?;
    Ok(Package {
        manifest_json,
        files,
    })
}

/// Rejects a path that would leave the package root.
pub fn check_package_path(path: &str) -> Result<(), HostError> {
    if path.is_empty() || path.starts_with('/') || path.contains('\0') {
        return Err(HostError::new("插件包路径不合法"));
    }
    for part in path.split('/') {
        if part.is_empty() || part == "." || part == ".." {
            return Err(HostError::new("插件包路径不合法"));
        }
    }
    Ok(())
}
