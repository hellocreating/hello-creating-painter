// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

//! Reusable POSIX/Windows filesystem implementation of [`ByteStore`].
//!
//! Six native targets (Android, iOS, HarmonyOS, Windows, macOS, Linux) share this
//! single implementation by injecting their app-sandbox data directory root.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use crate::key_codec::encode_key_to_rel_blob_path;
use crate::{ByteStore, PlatformError, StoredBytes, StoredIndex};

static TMP_SEQ: AtomicU64 = AtomicU64::new(0);

/// Atomic local-filesystem [`ByteStore`] rooted at `<root>/`.
#[derive(Debug, Clone)]
pub struct FsByteStore {
    root: PathBuf,
    io_lock: Arc<Mutex<()>>,
}

impl FsByteStore {
    /// Creates or opens an [`FsByteStore`] at `root`, ensuring the directory exists.
    pub fn open(root: impl Into<PathBuf>) -> Result<Self, PlatformError> {
        let root = root.into();
        fs::create_dir_all(&root).map_err(|e| PlatformError::Io(format!("create store root: {e}")))?;
        Ok(Self {
            root,
            io_lock: Arc::new(Mutex::new(())),
        })
    }

    /// Returns the root directory backing this store.
    pub fn root(&self) -> &Path {
        &self.root
    }
}

/// Returns the sidecar `.rev` path next to a data file.
fn rev_path_for(data_path: &Path) -> PathBuf {
    let mut name = data_path
        .file_name()
        .map(|s| s.to_os_string())
        .unwrap_or_default();
    name.push(".rev");
    data_path.with_file_name(name)
}

/// Writes `bytes` atomically via a unique sibling `.tmp.<pid>.<seq>` file + rename.
fn write_atomic(target: &Path, bytes: &[u8]) -> Result<(), PlatformError> {
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| PlatformError::Io(format!("create_dir_all: {e}")))?;
    }
    let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let mut tmp_name = target
        .file_name()
        .map(|s| s.to_os_string())
        .unwrap_or_default();
    tmp_name.push(format!(".tmp.{}.{seq}", std::process::id()));
    let tmp = target.with_file_name(tmp_name);
    if let Err(e) = fs::write(&tmp, bytes) {
        let _ = fs::remove_file(&tmp);
        return Err(PlatformError::Io(format!("write tmp: {e}")));
    }
    if let Err(e) = fs::rename(&tmp, target) {
        let _ = fs::remove_file(&tmp);
        return Err(PlatformError::Io(format!("rename tmp: {e}")));
    }
    Ok(())
}

/// Reads an ASCII decimal revision sidecar; defaults to 0 when absent.
fn read_rev(data_path: &Path) -> u64 {
    fs::read_to_string(rev_path_for(data_path))
        .ok()
        .and_then(|s| s.trim().parse::<u64>().ok())
        .unwrap_or(0)
}

impl ByteStore for FsByteStore {
    fn read_index(&self) -> Result<Option<StoredIndex>, PlatformError> {
        let _guard = self
            .io_lock
            .lock()
            .map_err(|_| PlatformError::Io("store mutex poisoned".to_string()))?;
        let data = self.root.join("index.json");
        if !data.exists() {
            return Ok(None);
        }
        let json = fs::read_to_string(&data).map_err(|e| PlatformError::Io(format!("read index: {e}")))?;
        let rev = read_rev(&data);
        Ok(Some(StoredIndex { json, rev }))
    }

    fn write_index(&self, json: &str, rev: u64) -> Result<u64, PlatformError> {
        let _guard = self
            .io_lock
            .lock()
            .map_err(|_| PlatformError::Io("store mutex poisoned".to_string()))?;
        let next = rev + 1;
        let data = self.root.join("index.json");
        write_atomic(&data, json.as_bytes())?;
        write_atomic(&rev_path_for(&data), next.to_string().as_bytes())?;
        Ok(next)
    }

    fn read_blob(&self, key: &str) -> Result<Option<StoredBytes>, PlatformError> {
        let _guard = self
            .io_lock
            .lock()
            .map_err(|_| PlatformError::Io("store mutex poisoned".to_string()))?;
        let data = self.root.join(encode_key_to_rel_blob_path(key)?);
        if !data.exists() {
            return Ok(None);
        }
        let bytes = fs::read(&data).map_err(|e| PlatformError::Io(format!("read blob: {e}")))?;
        let rev = read_rev(&data);
        Ok(Some(StoredBytes { bytes, rev }))
    }

    fn write_blob(&self, key: &str, bytes: &[u8], rev: u64) -> Result<u64, PlatformError> {
        let _guard = self
            .io_lock
            .lock()
            .map_err(|_| PlatformError::Io("store mutex poisoned".to_string()))?;
        let next = rev + 1;
        let data = self.root.join(encode_key_to_rel_blob_path(key)?);
        write_atomic(&data, bytes)?;
        write_atomic(&rev_path_for(&data), next.to_string().as_bytes())?;
        Ok(next)
    }

    fn delete_blob(&self, key: &str) -> Result<(), PlatformError> {
        let _guard = self
            .io_lock
            .lock()
            .map_err(|_| PlatformError::Io("store mutex poisoned".to_string()))?;
        let data = self.root.join(encode_key_to_rel_blob_path(key)?);
        if data.exists() {
            fs::remove_file(&data).map_err(|e| PlatformError::Io(format!("delete blob: {e}")))?;
        }
        let rev = rev_path_for(&data);
        if rev.exists() {
            fs::remove_file(&rev).map_err(|e| PlatformError::Io(format!("delete rev: {e}")))?;
        }
        Ok(())
    }

    fn blob_rev(&self, key: &str) -> Result<Option<u64>, PlatformError> {
        let _guard = self
            .io_lock
            .lock()
            .map_err(|_| PlatformError::Io("store mutex poisoned".to_string()))?;
        let data = self.root.join(encode_key_to_rel_blob_path(key)?);
        if !data.exists() {
            return Ok(None);
        }
        Ok(Some(read_rev(&data)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(tag: &str) -> PathBuf {
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        std::env::temp_dir().join(format!("hcp_platform_fs_{tag}_{nanos}"))
    }

    #[test]
    fn fs_store_round_trips_and_handles_draft_prefix_keys() {
        let dir = temp_dir("rt");
        let store = FsByteStore::open(&dir).unwrap();

        assert!(store.read_index().unwrap().is_none());
        assert_eq!(store.write_index("{\"ok\":true}", 0).unwrap(), 1);
        let idx = store.read_index().unwrap().unwrap();
        assert_eq!(idx.json, "{\"ok\":true}");
        assert_eq!(idx.rev, 1);

        // Regression for Android real-device `os error 17`: draft/<id> + draft/<id>/view.
        assert_eq!(store.write_blob("draft/d1", b"draft-bytes", 0).unwrap(), 1);
        assert_eq!(store.write_blob("draft/d1/view", b"{\"scale\":1.5}", 0).unwrap(), 1);
        assert_eq!(store.read_blob("draft/d1").unwrap().unwrap().bytes, b"draft-bytes");
        assert_eq!(store.read_blob("draft/d1/view").unwrap().unwrap().bytes, b"{\"scale\":1.5}");

        store.delete_blob("draft/d1").unwrap();
        assert!(store.read_blob("draft/d1").unwrap().is_none());
        assert_eq!(store.blob_rev("draft/d1").unwrap(), None);
        assert_eq!(store.blob_rev("draft/d1/view").unwrap(), Some(1));
        assert!(store.read_blob("draft/d1/view").unwrap().is_some());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn fs_store_concurrent_writes_stay_consistent() {
        let dir = temp_dir("concurrent");
        let store = FsByteStore::open(&dir).unwrap();
        std::thread::scope(|s| {
            for t in 0..4usize {
                let st = store.clone();
                s.spawn(move || {
                    for i in 0..20u64 {
                        let payload = vec![(t as u8) ^ (i as u8); 512];
                        let rev = st.blob_rev("doc/shared/hcpcan").unwrap().unwrap_or(0);
                        let _ = st.write_blob("doc/shared/hcpcan", &payload, rev).unwrap();
                    }
                });
            }
        });
        assert!(store.blob_rev("doc/shared/hcpcan").unwrap().unwrap_or(0) >= 1);
        assert_eq!(store.read_blob("doc/shared/hcpcan").unwrap().unwrap().bytes.len(), 512);
        let _ = fs::remove_dir_all(&dir);
    }
}
