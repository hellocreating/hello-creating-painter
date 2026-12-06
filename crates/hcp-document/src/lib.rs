//! HCP document model skeleton.
//!
//! Web MVP keeps stroke authority in the brush host for now; this crate holds
//! shared types so later Wasm / native shells share one document vocabulary.

/// Identifier for a paint or group layer.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LayerId(pub String);

/// Identifier for a stroke within a document.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StrokeId(pub String);

/// Minimal still-image document placeholder used by the Rust workspace scaffold.
#[derive(Clone, Debug, Default)]
pub struct StillDocument {
    /// Logical canvas width in pixels.
    pub width: u32,
    /// Logical canvas height in pixels.
    pub height: u32,
}

impl StillDocument {
    /// Creates an empty still document with the given logical size.
    pub fn new(width: u32, height: u32) -> Self {
        Self { width, height }
    }
}
