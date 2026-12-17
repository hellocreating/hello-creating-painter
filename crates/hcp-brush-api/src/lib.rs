// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Brush engine API skeleton (Rust).
//!
//! The Web MVP implements the live engine boundary in TypeScript
//! (`packages/brush-api`). This crate mirrors the same vocabulary for later
//! native / Wasm hosts.

use hcp_document::LayerId;

/// Normalized pointer sample in document space (0..1) plus optional pressure.
#[derive(Clone, Debug)]
pub struct PointerSample {
    pub x: f32,
    pub y: f32,
    pub pressure: Option<f32>,
    pub tilt_x: Option<f32>,
    pub tilt_y: Option<f32>,
}

/// Declared engine capabilities so hosts can degrade UI.
#[derive(Clone, Debug, Default)]
pub struct BrushCapabilities {
    pub pressure: bool,
    pub tilt: bool,
    pub eraser: bool,
}

/// Host-facing brush engine contract (implementations live in other crates later).
pub trait BrushEngine {
    /// Returns capability flags for the current implementation.
    fn capabilities(&self) -> BrushCapabilities;

    /// Begins a stroke on the given layer.
    fn begin_stroke(&mut self, layer: &LayerId, tool: &str);

    /// Appends a pointer sample to the active stroke.
    fn add_sample(&mut self, sample: PointerSample);

    /// Ends the active stroke and commits it into the document surface.
    fn end_stroke(&mut self);
}
