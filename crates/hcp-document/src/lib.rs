// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

//! Layer document: straight RGBA8, undo, source-over, and optional animation cels.
//!
//! This crate does not read the disk, a canvas, or a browser. `hcp-brush`
//! stamps into the active layer; shells only display `composite`.

#![forbid(unsafe_code)]

mod animation;
mod blend;
mod document;
mod filters;
mod outline;
mod persist;
mod selection;
mod undo_tiles;
mod view;

pub use blend::BlendMode;
pub use hcp_animation::{FrameTag, TimelineMarker};
pub use document::{
    AnimationState, Composite, Document, ImportedLayer, LayerKind, LayerView, ReferenceAudioMeta,
    SpillChunkMeta, UndoKind, UndoOutcome,
};
pub use filters::{EdgeMode, FilterOp};
pub use outline::mask_outline;
pub use persist::{plugin_data_json_from_snapshot, PERSIST_UNDO_CAP};
pub use selection::SelectionMode;
pub use view::{contain_layout, CanvasView, ViewFrame, ViewMetrics};

/// Identifier for a paint layer. Kept so `hcp-brush-api` can name a target.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LayerId(pub String);

/// Identifier for a stroke. The core brush does not persist ink stroke JSON.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StrokeId(pub String);
