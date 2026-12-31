// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

//! Dependency-inversion platform ports for Hello Creating! Painter.
//!
//! All platform-specific capabilities (byte storage, system file dialogs / share sheets,
//! native canvas surface presentation, high-frequency stylus/touch input, and OS lifecycle /
//! safe-area insets) are defined here as pure Rust traits and plain data structures.
//! Each target platform implements a single adapter at its entry point instead of scattering
//! platform checks across domain crates or UI modules.

pub mod key_codec;

#[cfg(not(target_arch = "wasm32"))]
pub mod fs_store;

use serde::{Deserialize, Serialize};

/// Unified error returned by platform port implementations.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum PlatformError {
    InvalidKey(String),
    Io(String),
    Unsupported(String),
    Cancelled,
}

impl core::fmt::Display for PlatformError {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        match self {
            Self::InvalidKey(k) => write!(f, "invalid gallery key: {k}"),
            Self::Io(msg) => write!(f, "{msg}"),
            Self::Unsupported(msg) => write!(f, "unsupported platform capability: {msg}"),
            Self::Cancelled => write!(f, "operation cancelled by user"),
        }
    }
}

impl std::error::Error for PlatformError {}

/// Stored gallery index JSON paired with its monotonic write revision.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StoredIndex {
    pub json: String,
    pub rev: u64,
}

/// Stored binary blob paired with its monotonic write revision.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StoredBytes {
    pub bytes: Vec<u8>,
    pub rev: u64,
}

/// Logical safe-area insets in DIP / CSS pixels reported by the native window host.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
pub struct SafeAreaInsets {
    pub top: f32,
    pub right: f32,
    pub bottom: f32,
    pub left: f32,
}

/// Request payload for saving an exported file via the OS native "Save As" picker.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SaveFileRequest {
    pub suggested_name: String,
    pub mime_type: String,
    pub bytes: Vec<u8>,
}

/// Request payload for sharing an exported file via the OS native share sheet.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShareFileRequest {
    pub file_name: String,
    pub mime_type: String,
    pub bytes: Vec<u8>,
}

/// Canvas viewport transform pushed from core/controller to the native [`SurfacePresenter`].
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct ViewportTransform {
    pub scale: f32,
    pub pan_x: f32,
    pub pan_y: f32,
    pub rotation_rad: f32,
}

impl Default for ViewportTransform {
    fn default() -> Self {
        Self {
            scale: 1.0,
            pan_x: 0.0,
            pan_y: 0.0,
            rotation_rad: 0.0,
        }
    }
}

/// One straight-RGBA8 dirty rectangle produced by `hcp-document` / `hcp-brush` for GPU upload.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RgbaDirtyPatch {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

/// Pointer phase normalized across Wintab, Apple Pencil, Android MotionEvent, OHOS XComponent, and Web.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum PointerPhase {
    Begin,
    Move,
    End,
    Cancel,
}

/// Physical input device kind normalized by the platform [`InputSource`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum PointerToolKind {
    Stylus,
    Eraser,
    Touch,
    Mouse,
}

/// One normalized pointer/stylus sample ready for `hcp-brush`.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct NormalizedPointerSample {
    pub phase: PointerPhase,
    pub kind: PointerToolKind,
    pub doc_x: f32,
    pub doc_y: f32,
    pub pressure: f32,
    pub xtilt: f32,
    pub ytilt: f32,
    pub dtime_sec: f64,
}

/// Port 1: Key-value byte storage for gallery index, `.hcpcan` projects, drafts, and thumbnails.
pub trait ByteStore: Send + Sync {
    fn read_index(&self) -> Result<Option<StoredIndex>, PlatformError>;
    fn write_index(&self, json: &str, rev: u64) -> Result<u64, PlatformError>;
    fn read_blob(&self, key: &str) -> Result<Option<StoredBytes>, PlatformError>;
    fn write_blob(&self, key: &str, bytes: &[u8], rev: u64) -> Result<u64, PlatformError>;
    fn delete_blob(&self, key: &str) -> Result<(), PlatformError>;
    /// Reads only the stored revision for `key` (`None` if absent) without loading the blob payload.
    fn blob_rev(&self, key: &str) -> Result<Option<u64>, PlatformError> {
        Ok(self.read_blob(key)?.map(|b| b.rev))
    }
}

/// Port 2: System file export / share sheet dialog.
pub trait FileDialogPort: Send + Sync {
    fn save_file(&self, req: SaveFileRequest) -> Result<bool, PlatformError>;
    fn share_file(&self, req: ShareFileRequest) -> Result<bool, PlatformError>;
}

/// Port 3: Native GPU/Surface canvas presenter (zero WebView dependency on native platforms).
pub trait SurfacePresenter: Send + Sync {
    fn set_document_size(&self, width: u32, height: u32) -> Result<(), PlatformError>;
    fn set_viewport(&self, viewport: ViewportTransform) -> Result<(), PlatformError>;
    fn present_dirty_rects(&self, patches: &[RgbaDirtyPatch]) -> Result<(), PlatformError>;
}

/// Port 4: High-frequency native stylus/touch sample stream.
pub trait InputSource: Send + Sync {
    fn drain_samples(&self, out: &mut Vec<NormalizedPointerSample>);
}

/// Port 5: OS window lifecycle, safe-area insets, status-bar visibility, and back-navigation fallback.
pub trait AppLifecyclePort: Send + Sync {
    fn safe_area_insets(&self) -> SafeAreaInsets;
    fn set_status_bar_hidden(&self, hidden: bool) -> Result<(), PlatformError>;
    fn on_back_unhandled(&self);
}

/// Single-point composite host injected once per platform executable.
pub struct PlatformHost {
    pub store: Box<dyn ByteStore>,
    pub dialogs: Option<Box<dyn FileDialogPort>>,
    pub presenter: Option<Box<dyn SurfacePresenter>>,
    pub input: Option<Box<dyn InputSource>>,
    pub lifecycle: Option<Box<dyn AppLifecyclePort>>,
}

impl PlatformHost {
    /// Constructs a minimal host from a required [`ByteStore`] implementation.
    pub fn new(store: Box<dyn ByteStore>) -> Self {
        Self {
            store,
            dialogs: None,
            presenter: None,
            input: None,
            lifecycle: None,
        }
    }
}
