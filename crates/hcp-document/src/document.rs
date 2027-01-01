// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

//! Layer stack and the undo log. Pixel bytes are straight RGBA8, row-major.

use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;

use crate::blend::{blend_pixel, BlendMode};
use crate::filters::{apply_filter, FilterOp};
use crate::outline::mask_outline;
use crate::selection::{combine_masks, SelectionMode};
use crate::undo_tiles::{SparseA8Patch, SparseRgbaPatch, HOT_UNDO_WINDOW, UNDO_TILE};

/// Safety ceiling on in-memory undo steps. Sparse 64×64 tile patches + CoW layer
/// buffers keep thousands of strokes within a few megabytes so normal sessions
/// always undo all the way back to the freshly opened canvas (`rev = 0`).
pub(crate) const MAX_UNDO: usize = 8192;

/// Safety ceiling on undo plus redo heap bytes. Oldest steps drop first when a
/// session would otherwise keep more than this much history in memory.
pub(crate) const MAX_UNDO_BYTES: usize = 192 * 1024 * 1024;

/// Straight-alpha source-over. A transparent source leaves the destination unchanged.
fn over_straight(dst: [u8; 4], src: [u8; 4]) -> [u8; 4] {
    let src_a = u32::from(src[3]);
    if src_a == 0 {
        return dst;
    }
    if src_a == 255 {
        return src;
    }
    let dst_a = u32::from(dst[3]);
    let inv = 255 - src_a;
    let out_a = src_a + (dst_a * inv) / 255;
    if out_a == 0 {
        return [0, 0, 0, 0];
    }
    let mut out = [0u8; 4];
    for channel in 0..3 {
        let blended = u32::from(src[channel]) * src_a + (u32::from(dst[channel]) * dst_a * inv) / 255;
        out[channel] = (blended / out_a) as u8;
    }
    out[3] = out_a as u8;
    out
}

/// Turns an optional dirty rectangle into an exclusive pixel span inside the document.
fn clip_span(bounds: Option<(u32, u32, u32, u32)>, width: u32, height: u32) -> (u32, u32, u32, u32) {
    let Some((x, y, w, h)) = bounds else {
        return (0, 0, width, height);
    };
    let x0 = x.min(width);
    let y0 = y.min(height);
    let x1 = x.saturating_add(w).min(width).max(x0);
    let y1 = y.saturating_add(h).min(height).max(y0);
    (x0, y0, x1, y1)
}

/// Paint layer or an organisational group. Groups have no pixels of their own.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LayerKind {
    Paint,
    Group,
}

/// One layer handed to [`Document::load_imported_layers`], bottom to top.
pub struct ImportedLayer {
    pub id: String,
    pub name: String,
    pub visible: bool,
    pub opacity: f32,
    pub kind: LayerKind,
    pub parent_id: String,
    pub blend: BlendMode,
    pub pixels: Vec<u8>,
    pub mask: Option<Vec<u8>>,
}

/// Read-only description of one layer, bottom to top in `layers()`.
#[derive(Clone, Debug, PartialEq)]
pub struct LayerView {
    pub id: String,
    pub name: String,
    pub visible: bool,
    pub locked: bool,
    pub opacity: f32,
    pub kind: LayerKind,
    pub parent_id: String,
    pub blend: BlendMode,
    pub mask_enabled: bool,
    pub alpha_lock: bool,
    pub clipping: bool,
    pub reference: bool,
    pub tag_color: u8,
    /// True when the layer is a guide/reference layer visible on canvas but omitted on export.
    pub exclude_from_export: bool,
    /// True when the layer draws a separate cel on each frame.
    pub animated: bool,
}

/// Metadata for the single optional reference audio track attached to an animation.
/// Encoded audio bytes are stored separately in the `.hcpcan` archive under `audio/<asset_id>.<ext>`.
#[derive(Clone, Debug, PartialEq)]
pub struct ReferenceAudioMeta {
    pub asset_id: String,
    pub file_name: String,
    pub mime_type: String,
    pub duration_ms: u64,
    /// Animation timestamp (in ms) aligned to audio 0ms; negative skips the audio intro.
    pub offset_ms: i64,
    /// Playback gain in `0.0..=1.0`.
    pub volume: f32,
    pub muted: bool,
}

/// Saved animation header. Current frame is view state kept here so a session can resume.
#[derive(Clone, Debug, PartialEq)]
pub struct AnimationState {
    pub frame_count: u32,
    pub current: u32,
    pub fps: u32,
    /// True when playback repeats. Kept in step with `play_mode`.
    pub looping: bool,
    /// 0 = once, 1 = loop, 2 = ping-pong.
    pub play_mode: u8,
    pub play_start: u32,
    pub play_end: u32,
    pub onion_before: u8,
    pub onion_after: u8,
    pub onion_prev: [u8; 3],
    pub onion_next: [u8; 3],
    /// Onion ghost strength, 0–100.
    pub onion_opacity: u8,
    /// When true, the current frame is drawn softer so neighbor ghosts stay visible.
    pub onion_blend: bool,
    /// Optional single reference audio track for beat-synced animation playback.
    pub audio: Option<ReferenceAudioMeta>,
    /// Beat/lyric markers sorted by frame.
    pub markers: Vec<hcp_animation::TimelineMarker>,
    /// Named inclusive frame ranges for segmented looping and export.
    pub tags: Vec<hcp_animation::FrameTag>,
    /// Active segment tag id driving `play_start..=play_end`, if any.
    pub active_tag_id: Option<String>,
}

/// What the last undo step restored. Tests use this to tell a dab from a structure edit.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum UndoKind {
    Pixels,
    Structure,
}

/// Result of one undo or redo step, including the affected pixel rectangle when known.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct UndoOutcome {
    pub kind: UndoKind,
    /// Document-pixel rectangle `(x, y, width, height)` needing re-composite, or `None` for selection-only edits.
    pub dirty: Option<(u32, u32, u32, u32)>,
}

#[derive(Clone)]
pub(crate) struct Layer {
    pub(crate) id: String,
    pub(crate) name: String,
    pub(crate) visible: bool,
    pub(crate) locked: bool,
    pub(crate) opacity: f32,
    pub(crate) kind: LayerKind,
    pub(crate) parent_id: String,
    pub(crate) blend: BlendMode,
    pub(crate) pixels: Arc<Vec<u8>>,
    /// One byte per pixel. `None` means the mask is off. 0 hides, 255 reveals.
    pub(crate) mask: Option<Arc<Vec<u8>>>,
    /// When set, painting/fills/filters preserve existing per-pixel alpha.
    pub(crate) alpha_lock: bool,
    /// When set, effective alpha is clipped to the nearest non-clipping sibling below.
    pub(crate) clipping: bool,
    /// When set (at most one per document), fill & magic-wand sample this layer's boundaries.
    pub(crate) reference: bool,
    /// Optional color tag: 0 = none, 1..=7 = red, orange, yellow, green, cyan, blue, purple.
    pub(crate) tag_color: u8,
    /// When true, visible on canvas but omitted from PNG/JPG/GIF/MP4/PNG-ZIP exports.
    pub(crate) exclude_from_export: bool,
    /// When true, this layer has its own drawing per frame. Static layers share `pixels`.
    pub(crate) animated: bool,
    /// Owned cels keyed by frame. The current frame's cel is also mirrored in `pixels` when owned.
    pub(crate) cels: BTreeMap<u32, Arc<Vec<u8>>>,
    /// Optional shared cel-buffer group id per frame. Frames sharing one id stay linked on edits.
    pub(crate) cel_buffer_ids: BTreeMap<u32, u64>,
    /// False while `pixels` is only a hold preview of an earlier cel.
    pub(crate) owns_current: bool,
}

/// Active non-destructive filter preview snapshot, cancelled or committed as one undo step.
pub(crate) struct FilterPreview {
    pub(crate) index: usize,
    pub(crate) pixels: Arc<Vec<u8>>,
    /// Hold preview restored if the filter is cancelled after creating a blank cel.
    pub(crate) created_cel: bool,
}

pub(crate) struct StrokeBase {
    pub(crate) index: usize,
    /// Full pre-stroke snapshot when using `begin_stroke()` (shapes/fill/legacy);
    /// `None` for O(1) sparse brush strokes started via `begin_stroke_sparse()`.
    pub(crate) pixels: Option<Arc<Vec<u8>>>,
    pub(crate) mask: Option<Arc<Vec<u8>>>,
    /// Sparse 64×64 RGBA tile backups captured lazily before first overwrite.
    pub(crate) backup_tiles: HashMap<(u32, u32), Vec<u8>>,
    /// Sparse 64×64 A8 mask tile backups captured lazily before first overwrite.
    pub(crate) backup_mask_tiles: HashMap<(u32, u32), Vec<u8>>,
    /// True when this stroke uses sparse tile backups instead of a full-layer clone.
    pub(crate) sparse: bool,
    /// Union of the rectangles this stroke wrote, so the undo step can save just
    /// that region instead of the whole layer.
    pub(crate) touched: Option<PixelRect>,
    /// Frame the stroke paints. Still documents stay at 0.
    pub(crate) frame: u32,
    /// Whether the layer already owned a cel when the stroke began.
    pub(crate) owned_before: bool,
    /// Hold image shown before a stroke created a blank cel. Undo restores this.
    pub(crate) hold_pixels: Option<Arc<Vec<u8>>>,
}

/// Half-open document rectangle in pixels, used by rectangle-level undo.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct PixelRect {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

impl PixelRect {
    /// Whole document.
    pub(crate) fn full(width: u32, height: u32) -> Self {
        Self {
            x: 0,
            y: 0,
            width,
            height,
        }
    }

    /// True when the rectangle covers no pixel.
    pub(crate) fn is_empty(self) -> bool {
        self.width == 0 || self.height == 0
    }

    /// Pixel count.
    pub(crate) fn area(self) -> u64 {
        u64::from(self.width) * u64::from(self.height)
    }

    /// Clips into a document; `None` when nothing remains.
    pub(crate) fn clip(self, width: u32, height: u32) -> Option<Self> {
        let x0 = self.x.min(width);
        let y0 = self.y.min(height);
        let x1 = self.x.saturating_add(self.width).min(width);
        let y1 = self.y.saturating_add(self.height).min(height);
        if x1 <= x0 || y1 <= y0 {
            return None;
        }
        Some(Self {
            x: x0,
            y: y0,
            width: x1 - x0,
            height: y1 - y0,
        })
    }
}

/// Swaps a rectangle between a layer buffer and a saved copy, in place.
fn swap_rect(pixels: &mut [u8], doc_w: u32, rect: PixelRect, buf: &mut [u8]) {
    let row_bytes = (rect.width as usize) * 4;
    for row in 0..rect.height {
        let dst = (((rect.y + row) * doc_w + rect.x) as usize) * 4;
        let src = (row as usize) * row_bytes;
        if dst + row_bytes > pixels.len() || src + row_bytes > buf.len() {
            continue;
        }
        for i in 0..row_bytes {
            core::mem::swap(&mut pixels[dst + i], &mut buf[src + i]);
        }
    }
}

/// Swaps an A8 mask rectangle with a saved copy, in place.
fn swap_mask_rect(mask: &mut [u8], doc_w: u32, rect: PixelRect, buf: &mut [u8]) {
    for row in 0..rect.height {
        let dst = ((rect.y + row) * doc_w + rect.x) as usize;
        let src = (row * rect.width) as usize;
        if dst + rect.width as usize > mask.len() || src + rect.width as usize > buf.len() {
            continue;
        }
        for i in 0..rect.width as usize {
            core::mem::swap(&mut mask[dst + i], &mut buf[src + i]);
        }
    }
}

pub(crate) enum UndoStep {
    /// Sparse 64×64 changed-tile diff (`HCPD` v6+).
    Tiles {
        index: usize,
        rect: PixelRect,
        rgba: Option<SparseRgbaPatch>,
        mask: Option<SparseA8Patch>,
        before_rev: u64,
        label: String,
        /// Animation frame this patch belongs to. Still documents use 0.
        frame: u32,
        /// Cel ownership to restore when this step is undone.
        owned_before: bool,
    },
    /// Legacy dense rectangle step (`HCPD` v1–v5 import compatibility).
    Pixels {
        index: usize,
        rect: PixelRect,
        /// Straight RGBA of `rect` before the edit (`rect.area() * 4` bytes).
        before: Vec<u8>,
        /// Mask bytes of `rect` before the edit, when the layer has a mask.
        before_mask: Option<Vec<u8>>,
        before_rev: u64,
        /// Short name shown as “撤销 {label}”.
        label: String,
        frame: u32,
        owned_before: bool,
    },
    Structure {
        layers: Vec<Layer>,
        active: usize,
        before_rev: u64,
        /// Short name shown as “撤销 {label}”.
        label: String,
        /// Animation header before the edit. `None` on a still document.
        animation: Option<AnimationState>,
        /// Plugin data before the edit. Undo restores it with the layers.
        plugin_data: String,
    },
    /// Document-level selection mask before the edit (`None` = no selection).
    Selection {
        before: Option<Arc<Vec<u8>>>,
        before_rev: u64,
        label: String,
    },
}

impl UndoStep {
    pub(crate) fn before_rev(&self) -> u64 {
        match self {
            Self::Tiles { before_rev, .. }
            | Self::Pixels { before_rev, .. }
            | Self::Structure { before_rev, .. }
            | Self::Selection { before_rev, .. } => *before_rev,
        }
    }

    pub(crate) fn compact(&mut self) {
        if let Self::Tiles { rgba, mask, .. } = self {
            if let Some(patch) = rgba {
                patch.compact();
            }
            if let Some(patch) = mask {
                patch.compact();
            }
        }
    }
}

/// Pixels copied from the active layer's selection. Lives only for this session.
struct SelectionClipboard {
    x: u32,
    y: u32,
    width: u32,
    height: u32,
    doc_width: u32,
    doc_height: u32,
    rgba: Vec<u8>,
}

/// Metadata for one immutable cold undo chunk spilled outside RAM.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SpillChunkMeta {
    pub chunk_id: u32,
    pub step_count: u32,
    pub first_rev: u64,
    pub last_rev: u64,
}

/// Low-watermark of hot in-RAM undo steps before requesting a cold chunk reload.
pub(crate) const SPILL_LOW_WATERMARK: usize = 16;

/// One still document. Index 0 is the bottom layer.
pub struct Document {
    pub(crate) width: u32,
    pub(crate) height: u32,
    pub(crate) paper: [u8; 4],
    pub(crate) layers: Vec<Layer>,
    pub(crate) active: usize,
    pub(crate) next_id: u32,
    pub(crate) undo: Vec<UndoStep>,
    pub(crate) redo: Vec<UndoStep>,
    /// Oldest undo steps evicted from RAM, awaiting durable cold-tier spill.
    /// Never dropped silently: if storage is full, steps stay here until flushed.
    pub(crate) pending_spill: Vec<UndoStep>,
    /// Ordered stack of durably spilled cold undo chunks (oldest at index 0).
    pub(crate) spilled_chunks: Vec<SpillChunkMeta>,
    /// Monotonic id assigned to the next spilled chunk.
    pub(crate) next_spill_id: u32,
    /// Authoritative revision of the current document state (`0` = initial open state).
    pub(crate) current_rev: u64,
    /// Monotonic counter assigned to the next forward edit.
    pub(crate) next_rev: u64,
    /// Pixels captured at `begin_stroke`. `None` while no stroke is open.
    pub(crate) live: Option<StrokeBase>,
    /// When set, dabs write the mask of the open layer instead of its color.
    pub(crate) mask_editing: bool,
    /// Document selection (A8, 255 = selected). `None` means the whole canvas is editable.
    pub(crate) selection: Option<Arc<Vec<u8>>>,
    /// Ephemeral snapshot for live filter/adjustment preview. Never serialized.
    pub(crate) filter_preview: Option<FilterPreview>,
    /// Original opacity before live slider preview so commit records a clean undo step.
    pub(crate) opacity_preview: Option<(usize, f32)>,
    /// Present only on animation documents. Still documents stay `None`.
    pub(crate) animation: Option<AnimationState>,
    /// Onion skin is a preview toggle and is not written into saved pixels.
    pub(crate) onion_on: bool,
    /// Per-plugin document data. Handles are not stored. JSON object text.
    pub(crate) plugin_data: String,
    /// Nesting depth of an open plugin transaction. Zero when none is open.
    pub(crate) plugin_txn_depth: u32,
    /// Lightweight CoW snapshot taken at the outermost plugin transaction, used to roll back in O(L) without serializing HCPD bytes.
    pub(crate) plugin_txn_before: Option<PluginTxnSnapshot>,
    /// While set, edits join the open plugin transaction instead of adding undo steps.
    pub(crate) plugin_txn_suppress: bool,
    /// Last selection copy or cut. Cleared when a saved document is restored.
    selection_clipboard: Option<SelectionClipboard>,
}

#[derive(Clone)]
pub(crate) struct PluginTxnSnapshot {
    layers: Vec<Layer>,
    active: usize,
    selection: Option<Arc<Vec<u8>>>,
    animation: Option<AnimationState>,
    plugin_data: String,
    before_rev: u64,
    had_undo_step: bool,
}

/// A finished frame. `bytes` length is `width * height * 4`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Composite {
    pub width: u32,
    pub height: u32,
    pub bytes: Vec<u8>,
}

impl Document {
    /// Creates a document with one unlocked transparent layer over `paper`.
    pub fn new(width: u32, height: u32, paper: [u8; 4]) -> Result<Self, &'static str> {
        if width == 0 || height == 0 || width > 8192 || height > 8192 {
            return Err("文档尺寸无效");
        }
        let mut doc = Self {
            width,
            height,
            paper,
            layers: Vec::new(),
            active: 0,
            next_id: 1,
            undo: Vec::new(),
            redo: Vec::new(),
            pending_spill: Vec::new(),
            spilled_chunks: Vec::new(),
            next_spill_id: 1,
            current_rev: 0,
            next_rev: 1,
            live: None,
            mask_editing: false,
            selection: None,
            filter_preview: None,
            opacity_preview: None,
            animation: None,
            onion_on: false,
            plugin_data: "{}".to_string(),
            plugin_txn_depth: 0,
            plugin_txn_before: None,
            plugin_txn_suppress: false,
            selection_clipboard: None,
        };
        let id = doc.alloc_id();
        doc.layers.push(doc.blank_layer(id, "图层 1"));
        Ok(doc)
    }

    /// New painting: transparent paper, a white `图层 1`, and an empty `图层 2` selected.
    /// The white fill is the starting state, so it is not an undo step.
    pub fn new_painting(width: u32, height: u32, paper: [u8; 3]) -> Result<Self, &'static str> {
        let mut doc = Self::new(width, height, [paper[0], paper[1], paper[2], 0])?;
        let white = [255u8, 255, 255, 255];
        if let Some(layer) = doc.layers.first_mut() {
            let pixels = Arc::make_mut(&mut layer.pixels);
            for pixel in pixels.chunks_exact_mut(4) {
                pixel.copy_from_slice(&white);
            }
        }
        let id = doc.alloc_id();
        doc.layers.push(doc.blank_layer(id, "图层 2"));
        doc.active = 1;
        Ok(doc)
    }

    /// Current history revision (`0` at initial blank / newly imported canvas).
    pub fn current_rev(&self) -> u64 {
        self.current_rev
    }

    /// Next forward revision id to be allocated on the next edit.
    pub fn next_rev(&self) -> u64 {
        self.next_rev
    }

    /// Number of undoable steps currently available.
    pub fn undo_depth(&self) -> usize {
        self.undo.len()
    }

    /// Revision the newest undo step would restore, or `0` when the stack is empty.
    pub fn undo_parent_rev(&self) -> u64 {
        self.undo.last().map(UndoStep::before_rev).unwrap_or(0)
    }

    /// Number of redoable steps currently available.
    pub fn redo_depth(&self) -> usize {
        self.redo.len()
    }

    /// Ensures future forward edits allocate revisions strictly at or above `min_next`,
    /// avoiding collisions with discarded branches in append-only `.hcpcan` `ops.jsonl`.
    pub fn bump_next_rev(&mut self, min_next: u64) {
        let floor = self.current_rev.saturating_add(1).max(min_next);
        if floor > self.next_rev {
            self.next_rev = floor;
        }
    }

    /// Document width in pixels.
    pub fn width(&self) -> u32 {
        self.width
    }

    /// Document height in pixels.
    pub fn height(&self) -> u32 {
        self.height
    }

    /// Paper color under the layer stack. Alpha `0` leaves the composite transparent.
    pub fn paper(&self) -> [u8; 4] {
        self.paper
    }

    /// Straight RGBA of one paint layer. Groups and unknown ids return `None`.
    pub fn layer_rgba(&self, id: &str) -> Option<Vec<u8>> {
        let layer = self.layers.iter().find(|layer| layer.id == id)?;
        if layer.kind != LayerKind::Paint {
            return None;
        }
        let expected = (self.width * self.height * 4) as usize;
        if layer.pixels.len() != expected {
            return None;
        }
        Some(layer.pixels.as_ref().clone())
    }

    /// A8 mask of one layer. `None` when the layer has no mask.
    pub fn layer_mask(&self, id: &str) -> Option<Vec<u8>> {
        self.layers
            .iter()
            .find(|layer| layer.id == id)?
            .mask
            .as_ref()
            .map(|mask| mask.as_ref().clone())
    }

    /// Serializes layers plus capped undo/redo for snapshot round-trips.
    pub fn export_state(&self) -> Vec<u8> {
        crate::persist::encode(self)
    }

    /// Serializes layers, selection, and the full undo/redo stacks for autosave drafts.
    pub fn export_draft(&self) -> Vec<u8> {
        crate::persist::encode_draft(self)
    }

    /// Restores a prior [`export_state`](Self::export_state) blob. Fails while a stroke is open.
    pub fn import_state(&mut self, bytes: &[u8]) -> Result<(), &'static str> {
        self.cancel_filter_preview();
        self.opacity_preview = None;
        crate::persist::decode(self, bytes)
    }

    /// JSON object of plugin id to that plugin's document data.
    pub fn plugin_data_json(&self) -> String {
        self.plugin_data.clone()
    }

    /// Replaces plugin document data. The text must be a JSON object.
    pub fn set_plugin_data_json(&mut self, raw: &str) -> bool {
        let trimmed = raw.trim();
        if trimmed.len() > 1_000_000 || !trimmed.starts_with('{') || !trimmed.ends_with('}') {
            return false;
        }
        self.plugin_data = trimmed.to_string();
        true
    }

    /// Starts a plugin transaction. Nested calls join the outer one.
    /// Uses O(L) `Arc` reference-count clones instead of serializing multi-MB HCPD snapshots.
    pub fn begin_plugin_transaction(&mut self, title: &str) {
        if self.plugin_txn_depth == 0 {
            self.flush_cels();
            let before_rev = self.current_rev;
            let snap = PluginTxnSnapshot {
                layers: self.layers.clone(),
                active: self.active,
                selection: self.selection.clone(),
                animation: self.animation.clone(),
                plugin_data: self.plugin_data.clone(),
                before_rev,
                had_undo_step: true,
            };
            self.push_structure(title);
            self.plugin_txn_before = Some(snap);
            self.plugin_txn_suppress = true;
        }
        self.plugin_txn_depth = self.plugin_txn_depth.saturating_add(1);
    }

    /// Ends the innermost plugin transaction. The outer commit keeps one undo step.
    pub fn commit_plugin_transaction(&mut self) {
        if self.plugin_txn_depth == 0 {
            return;
        }
        self.plugin_txn_depth -= 1;
        if self.plugin_txn_depth == 0 {
            self.plugin_txn_suppress = false;
            self.plugin_txn_before = None;
        }
    }

    /// Restores the document to the state before the outermost plugin transaction.
    pub fn rollback_plugin_transaction(&mut self) {
        let Some(before) = self.plugin_txn_before.take() else {
            self.plugin_txn_depth = 0;
            self.plugin_txn_suppress = false;
            return;
        };
        self.plugin_txn_depth = 0;
        self.plugin_txn_suppress = false;
        self.live = None;
        if before.had_undo_step {
            let _ = self.undo.pop();
        }
        self.layers = before.layers;
        self.active = before.active;
        self.selection = before.selection;
        self.animation = before.animation;
        self.plugin_data = before.plugin_data;
        self.current_rev = before.before_rev;
        self.load_frame_display();
    }

    /// Id of the layer that receives dabs.
    pub fn active_id(&self) -> &str {
        &self.layers[self.active].id
    }

    /// Layers from bottom to top.
    pub fn layers(&self) -> Vec<LayerView> {
        self.layers
            .iter()
            .map(|layer| LayerView {
                id: layer.id.clone(),
                name: layer.name.clone(),
                visible: layer.visible,
                locked: layer.locked,
                opacity: layer.opacity,
                kind: layer.kind,
                parent_id: layer.parent_id.clone(),
                blend: layer.blend,
                mask_enabled: layer.mask.is_some(),
                alpha_lock: layer.alpha_lock,
                clipping: layer.clipping,
                reference: layer.reference,
                tag_color: layer.tag_color,
                exclude_from_export: layer.exclude_from_export,
                animated: layer.animated,
            })
            .collect()
    }

    /// Selects the paint target. Unknown ids leave the selection unchanged.
    pub fn set_active(&mut self, id: &str) -> bool {
        let Some(index) = self.index_of(id) else {
            return false;
        };
        self.active = index;
        true
    }

    /// Appends a transparent layer on top and selects it. Returns the new id.
    pub fn add_layer(&mut self, name: &str) -> String {
        self.push_structure("新建图层");
        let id = self.alloc_id();
        let label = {
            let trimmed = name.trim();
            if trimmed.is_empty() {
                format!("图层 {}", self.layers.len() + 1)
            } else {
                trimmed.to_string()
            }
        };
        self.layers.push(self.blank_layer(id.clone(), &label));
        self.active = self.layers.len() - 1;
        let index = self.active;
        self.store_current_cel(index);
        id
    }

    /// Removes a paint layer, or dissolves a group and keeps its children.
    /// The last paint layer stays.
    pub fn delete_layer(&mut self, id: &str) -> bool {
        let Some(index) = self.index_of(id) else {
            return false;
        };
        let kind = self.layers[index].kind;
        let paint_count = self.layers.iter().filter(|layer| layer.kind == LayerKind::Paint).count();
        if kind == LayerKind::Paint && paint_count <= 1 {
            return false;
        }
        self.push_structure("删除图层");
        let parent = self.layers[index].parent_id.clone();
        if kind == LayerKind::Group {
            let group_id = self.layers[index].id.clone();
            for layer in &mut self.layers {
                if layer.parent_id == group_id {
                    layer.parent_id = parent.clone();
                }
            }
        }
        self.layers.remove(index);
        if self.active >= self.layers.len() {
            self.active = self.layers.len() - 1;
        } else if index < self.active {
            self.active -= 1;
        }
        true
    }

    /// Shows or hides a layer. A no-op value does not enter the undo stack.
    pub fn set_visible(&mut self, id: &str, visible: bool) -> bool {
        self.set_flag(id, "图层显隐", |layer| {
            if layer.visible == visible {
                return false;
            }
            layer.visible = visible;
            true
        })
    }

    /// Locks or unlocks a layer. Locked layers refuse dabs.
    pub fn set_locked(&mut self, id: &str, locked: bool) -> bool {
        self.set_flag(id, "锁定图层", |layer| {
            if layer.locked == locked {
                return false;
            }
            layer.locked = locked;
            true
        })
    }

    /// Live opacity preview during slider drag without pushing an undo step.
    pub fn set_opacity_preview(&mut self, id: &str, opacity: f32) -> bool {
        if !opacity.is_finite() {
            return false;
        }
        let Some(index) = self.index_of(id) else {
            return false;
        };
        if let Some((prev_idx, prev_val)) = self.opacity_preview {
            if prev_idx != index {
                if let Some(prev) = self.layers.get_mut(prev_idx) {
                    prev.opacity = prev_val;
                }
                self.opacity_preview = Some((index, self.layers[index].opacity));
            }
        } else {
            self.opacity_preview = Some((index, self.layers[index].opacity));
        }
        self.layers[index].opacity = opacity.clamp(0.0, 1.0);
        true
    }

    /// Sets layer opacity in 0..1 and records a single undo step (capturing any pre-preview value).
    pub fn set_opacity(&mut self, id: &str, opacity: f32) -> bool {
        if !opacity.is_finite() {
            return false;
        }
        let opacity = opacity.clamp(0.0, 1.0);
        if let Some((prev_idx, prev_val)) = self.opacity_preview.take() {
            if let Some(prev) = self.layers.get_mut(prev_idx) {
                prev.opacity = prev_val;
            }
        }
        self.set_flag(id, "不透明度", |layer| {
            if (layer.opacity - opacity).abs() < f32::EPSILON {
                return false;
            }
            layer.opacity = opacity;
            true
        })
    }

    /// Toggles alpha lock on a paint layer.
    pub fn set_alpha_lock(&mut self, id: &str, enabled: bool) -> bool {
        self.set_flag(id, "锁定透明度", |layer| {
            if layer.kind != LayerKind::Paint || layer.alpha_lock == enabled {
                return false;
            }
            layer.alpha_lock = enabled;
            true
        })
    }

    /// Toggles clipping mask on a paint layer.
    pub fn set_clipping(&mut self, id: &str, enabled: bool) -> bool {
        self.set_flag(id, "剪贴蒙版", |layer| {
            if layer.kind != LayerKind::Paint || layer.clipping == enabled {
                return false;
            }
            layer.clipping = enabled;
            true
        })
    }

    /// Sets or clears the single document-wide reference layer used by fill and magic wand.
    pub fn set_reference(&mut self, id: &str, enabled: bool) -> bool {
        let Some(index) = self.index_of(id) else {
            return false;
        };
        if self.layers[index].kind != LayerKind::Paint {
            return false;
        }
        if self.layers[index].reference == enabled {
            return true;
        }
        self.push_structure("参考图层");
        if enabled {
            for layer in &mut self.layers {
                layer.reference = false;
            }
        }
        self.layers[index].reference = enabled;
        true
    }

    /// Marks or clears a layer as a guide layer (visible on canvas, skipped during all exports).
    pub fn set_exclude_from_export(&mut self, id: &str, enabled: bool) -> bool {
        let Some(index) = self.index_of(id) else {
            return false;
        };
        if self.layers[index].exclude_from_export == enabled {
            return true;
        }
        self.push_structure(if enabled { "设为参考层（不导出）" } else { "恢复参与导出" });
        self.layers[index].exclude_from_export = enabled;
        true
    }

    /// Straight RGBA of the active paint layer, with its mask applied to alpha.
    /// Hidden layers still return their pixels. Groups and missing layers return `None`.
    pub fn active_layer_rgba(&self) -> Option<Vec<u8>> {
        let layer = self.layers.get(self.active)?;
        if layer.kind != LayerKind::Paint {
            return None;
        }
        Some(masked_pixels(layer, self.width, self.height))
    }

    /// Returns straight RGBA of the visible reference layer, if one is active.
    pub fn reference_layer_rgba(&self) -> Option<Vec<u8>> {
        let layer = self
            .layers
            .iter()
            .find(|layer| layer.kind == LayerKind::Paint && layer.reference && layer.visible)?;
        if !self.is_effectively_visible(&layer.id) {
            return None;
        }
        Some(masked_pixels(layer, self.width, self.height))
    }

    /// Sets the organizational color tag (`0` = none, `1..=7` = red..purple).
    pub fn set_tag_color(&mut self, id: &str, tag: u8) -> bool {
        let clamped = tag.min(7);
        self.set_flag(id, "标记颜色", |layer| {
            if layer.tag_color == clamped {
                return false;
            }
            layer.tag_color = clamped;
            true
        })
    }

    /// Duplicates a paint layer (pixels, mask, attributes) directly above it and selects the copy.
    pub fn duplicate_layer(&mut self, id: &str) -> Option<String> {
        let index = self.index_of(id)?;
        if self.layers[index].kind != LayerKind::Paint {
            return None;
        }
        self.push_structure("复制图层");
        let new_id = self.alloc_id();
        let mut copy = self.layers[index].clone();
        copy.id = new_id.clone();
        copy.name = format!("{} 副本", copy.name);
        copy.reference = false;
        let insert_at = index + 1;
        self.layers.insert(insert_at, copy);
        self.active = insert_at;
        Some(new_id)
    }

    /// Fills a paint layer with `rgba`, respecting any active selection and alpha lock.
    pub fn fill_layer(&mut self, id: &str, rgba: [u8; 4]) -> bool {
        let Some(index) = self.index_of(id) else {
            return false;
        };
        if self.layers[index].kind != LayerKind::Paint || self.layers[index].locked {
            return false;
        }
        let rect = self
            .selection_bounds()
            .map(|(x, y, w, h)| PixelRect { x, y, width: w, height: h })
            .unwrap_or_else(|| PixelRect::full(self.width, self.height));
        let (frame, owned_before, prev) = self.begin_cel_edit(index);
        let alpha_lock = self.layers[index].alpha_lock;
        let sel = self.selection.as_deref().map(Vec::as_slice);
        let count = (self.width as usize) * (self.height as usize);
        let pixels = Arc::make_mut(&mut self.layers[index].pixels);
        for i in 0..count {
            let at = i * 4;
            let orig_a = prev[at + 3];
            if alpha_lock && orig_a == 0 {
                continue;
            }
            let cov = sel.map_or(255u8, |mask| mask.get(i).copied().unwrap_or(0));
            if cov == 0 {
                continue;
            }
            let mut target = rgba;
            if alpha_lock {
                target[3] = orig_a;
            }
            if cov == 255 {
                pixels[at..at + 4].copy_from_slice(&target);
            } else {
                let c = u32::from(cov);
                let inv = 255 - c;
                for ch in 0..4 {
                    pixels[at + ch] = ((u32::from(prev[at + ch]) * inv + u32::from(target[ch]) * c) / 255) as u8;
                }
            }
        }
        let Some(patch) = SparseRgbaPatch::capture(
            self.layers[index].pixels.as_slice(),
            prev.as_slice(),
            self.width,
            self.height,
            rect,
        ) else {
            return true;
        };
        let before_rev = self.advance_forward_rev();
        self.push_undo(UndoStep::Tiles {
            index,
            rect,
            rgba: Some(patch),
            mask: None,
            before_rev,
            label: "填充图层".to_string(),
            frame,
            owned_before,
        });
        self.store_current_cel(index);
        true
    }

    /// Flips a paint layer's pixels and optional mask horizontally or vertically.
    pub fn flip_layer(&mut self, id: &str, horizontal: bool) -> bool {
        let Some(index) = self.index_of(id) else {
            return false;
        };
        if self.layers[index].kind != LayerKind::Paint || self.layers[index].locked {
            return false;
        }
        let w = self.width as usize;
        let h = self.height as usize;
        let (frame, owned_before, prev) = self.begin_cel_edit(index);
        let prev_mask = self.layers[index].mask.clone();
        let pixels = Arc::make_mut(&mut self.layers[index].pixels);
        if horizontal {
            for y in 0..h {
                let row = y * w;
                for x in 0..(w / 2) {
                    let a = (row + x) * 4;
                    let b = (row + (w - 1 - x)) * 4;
                    for ch in 0..4 {
                        pixels.swap(a + ch, b + ch);
                    }
                }
            }
            if let Some(mask_arc) = self.layers[index].mask.as_mut() {
                let mask = Arc::make_mut(mask_arc);
                for y in 0..h {
                    let row = y * w;
                    mask[row..row + w].reverse();
                }
            }
        } else {
            let row_bytes = w * 4;
            for y in 0..(h / 2) {
                let top = y * row_bytes;
                let bot = (h - 1 - y) * row_bytes;
                for i in 0..row_bytes {
                    pixels.swap(top + i, bot + i);
                }
            }
            if let Some(mask_arc) = self.layers[index].mask.as_mut() {
                let mask = Arc::make_mut(mask_arc);
                for y in 0..(h / 2) {
                    let top = y * w;
                    let bot = (h - 1 - y) * w;
                    for i in 0..w {
                        mask.swap(top + i, bot + i);
                    }
                }
            }
        }
        let full = PixelRect::full(self.width, self.height);
        let rgba_patch = SparseRgbaPatch::capture(
            self.layers[index].pixels.as_slice(),
            prev.as_slice(),
            self.width,
            self.height,
            full,
        );
        let mask_patch = match (self.layers[index].mask.as_deref(), prev_mask.as_deref()) {
            (Some(now_m), Some(old_m)) => {
                SparseA8Patch::capture(now_m.as_slice(), old_m.as_slice(), self.width, self.height, full)
            }
            _ => None,
        };
        if rgba_patch.is_none() && mask_patch.is_none() {
            return true;
        }
        let before_rev = self.advance_forward_rev();
        self.push_undo(UndoStep::Tiles {
            index,
            rect: full,
            rgba: rgba_patch,
            mask: mask_patch,
            before_rev,
            label: if horizontal { "水平翻转" } else { "垂直翻转" }.to_string(),
            frame,
            owned_before,
        });
        self.store_current_cel(index);
        true
    }

    /// Inverts RGB channels of a paint layer while preserving alpha and respecting selection.
    pub fn invert_layer(&mut self, id: &str) -> bool {
        let Some(index) = self.index_of(id) else {
            return false;
        };
        if self.layers[index].kind != LayerKind::Paint || self.layers[index].locked {
            return false;
        }
        let rect = self
            .selection_bounds()
            .map(|(x, y, w, h)| PixelRect { x, y, width: w, height: h })
            .unwrap_or_else(|| PixelRect::full(self.width, self.height));
        let (frame, owned_before, prev) = self.begin_cel_edit(index);
        let sel = self.selection.as_deref().map(Vec::as_slice);
        let count = (self.width as usize) * (self.height as usize);
        let pixels = Arc::make_mut(&mut self.layers[index].pixels);
        for i in 0..count {
            let at = i * 4;
            if pixels[at + 3] == 0 {
                continue;
            }
            let cov = sel.map_or(255u8, |mask| mask.get(i).copied().unwrap_or(0));
            if cov == 0 {
                continue;
            }
            for ch in 0..3 {
                let inv_val = 255 - pixels[at + ch];
                if cov == 255 {
                    pixels[at + ch] = inv_val;
                } else {
                    let c = u32::from(cov);
                    pixels[at + ch] = ((u32::from(prev[at + ch]) * (255 - c) + u32::from(inv_val) * c) / 255) as u8;
                }
            }
        }
        let Some(patch) = SparseRgbaPatch::capture(
            self.layers[index].pixels.as_slice(),
            prev.as_slice(),
            self.width,
            self.height,
            rect,
        ) else {
            return true;
        };
        let before_rev = self.advance_forward_rev();
        self.push_undo(UndoStep::Tiles {
            index,
            rect,
            rgba: Some(patch),
            mask: None,
            before_rev,
            label: "反相".to_string(),
            frame,
            owned_before,
        });
        self.store_current_cel(index);
        true
    }

    /// Creates a document selection from a paint layer's non-transparent alpha channel.
    pub fn select_layer_alpha(&mut self, id: &str) -> bool {
        let Some(index) = self.index_of(id) else {
            return false;
        };
        if self.layers[index].kind != LayerKind::Paint {
            return false;
        }
        let src = masked_pixels(&self.layers[index], self.width, self.height);
        let count = (self.width as usize) * (self.height as usize);
        let mut mask = vec![0u8; count];
        let mut any = false;
        for i in 0..count {
            let a = src[i * 4 + 3];
            mask[i] = a;
            if a > 0 {
                any = true;
            }
        }
        if !any {
            return false;
        }
        self.replace_selection(mask)
    }

    /// Stamps all visible layers onto a new transparent-background layer at the top of the stack.
    pub fn stamp_visible(&mut self) -> Option<String> {
        let mut stamped = vec![0u8; (self.width as usize) * (self.height as usize) * 4];
        self.blend_children(&mut stamped, "", 0, false);
        self.push_structure("盖印可见图层");
        let id = self.alloc_id();
        let mut layer = self.blank_layer(id.clone(), "可见图层合并");
        layer.pixels = Arc::new(stamped);
        self.layers.push(layer);
        self.active = self.layers.len() - 1;
        Some(id)
    }

    /// Deletes all hidden layers while keeping at least one paint layer.
    pub fn delete_hidden_layers(&mut self) -> bool {
        let to_remove: Vec<usize> = self
            .layers
            .iter()
            .enumerate()
            .filter(|(_, layer)| !layer.visible)
            .map(|(i, _)| i)
            .collect();
        if to_remove.is_empty() {
            return false;
        }
        let remaining_paint = self
            .layers
            .iter()
            .enumerate()
            .filter(|(i, layer)| !to_remove.contains(i) && layer.kind == LayerKind::Paint)
            .count();
        if remaining_paint == 0 {
            return false;
        }
        self.push_structure("删除隐藏图层");
        let active_id = self.layers[self.active].id.clone();
        let hidden_group_ids: Vec<String> = self
            .layers
            .iter()
            .filter(|layer| !layer.visible && layer.kind == LayerKind::Group)
            .map(|layer| layer.id.clone())
            .collect();
        self.layers.retain(|layer| {
            layer.visible && !hidden_group_ids.contains(&layer.parent_id)
        });
        if self.layers.is_empty() {
            let id = self.alloc_id();
            self.layers.push(self.blank_layer(id, "图层 1"));
        }
        self.active = self.index_of(&active_id).unwrap_or(self.layers.len() - 1);
        true
    }

    /// Begins a non-destructive live filter preview on paint layer `id`.
    pub fn begin_filter_preview(&mut self, id: &str) -> bool {
        self.cancel_filter_preview();
        let Some(index) = self.index_of(id) else {
            return false;
        };
        if self.layers[index].kind != LayerKind::Paint || self.layers[index].locked {
            return false;
        }
        let hold = Arc::clone(&self.layers[index].pixels);
        let created_cel = self.ensure_current_cel(index);
        self.filter_preview = Some(FilterPreview {
            index,
            pixels: if created_cel { hold } else { Arc::clone(&self.layers[index].pixels) },
            created_cel,
        });
        true
    }

    /// Applies `op` from the captured preview snapshot into the live layer buffer.
    pub fn update_filter_preview(&mut self, op: FilterOp) -> bool {
        let Some(preview) = self.filter_preview.as_ref() else {
            return false;
        };
        let index = preview.index;
        let preview_pixels = Arc::clone(&preview.pixels);
        let Some(layer) = self.layers.get_mut(index) else {
            return false;
        };
        let alpha_lock = layer.alpha_lock;
        let sel = self.selection.as_deref().map(Vec::as_slice);
        apply_filter(
            preview_pixels.as_slice(),
            Arc::make_mut(&mut layer.pixels).as_mut_slice(),
            self.width,
            self.height,
            op,
            sel,
            alpha_lock,
        );
        true
    }

    /// Commits the current filter preview as a single pixel undo step.
    pub fn commit_filter_preview(&mut self, label: &str) -> bool {
        let Some(preview) = self.filter_preview.take() else {
            return false;
        };
        let Some(layer) = self.layers.get(preview.index) else {
            return false;
        };
        let rect = self
            .selection_bounds()
            .map(|(x, y, w, h)| PixelRect { x, y, width: w, height: h })
            .unwrap_or_else(|| PixelRect::full(self.width, self.height));
        let Some(patch) = SparseRgbaPatch::capture(
            layer.pixels.as_slice(),
            preview.pixels.as_slice(),
            self.width,
            self.height,
            rect,
        ) else {
            return true;
        };
        let before_rev = self.advance_forward_rev();
        self.push_undo(UndoStep::Tiles {
            index: preview.index,
            rect,
            rgba: Some(patch),
            mask: None,
            before_rev,
            label: if label.trim().is_empty() {
                "图层滤镜".to_string()
            } else {
                label.to_string()
            },
            frame: self.animation.as_ref().map(|anim| anim.current).unwrap_or(0),
            owned_before: !preview.created_cel,
        });
        self.store_current_cel(preview.index);
        true
    }

    /// Cancels any active filter preview and restores the original layer pixels.
    pub fn cancel_filter_preview(&mut self) -> bool {
        let Some(preview) = self.filter_preview.take() else {
            return false;
        };
        if let Some(layer) = self.layers.get_mut(preview.index) {
            layer.pixels = preview.pixels;
            if preview.created_cel {
                if let Some(current) = self.animation.as_ref().map(|anim| anim.current) {
                    layer.cels.remove(&current);
                    layer.owns_current = false;
                }
            }
        }
        if preview.created_cel {
            self.load_frame_display();
        }
        true
    }

    /// True when `id` and every ancestor group above it are visible.
    fn is_effectively_visible(&self, id: &str) -> bool {
        let mut cursor = id;
        for _ in 0..64 {
            let Some(layer) = self.layers.iter().find(|l| l.id == cursor) else {
                return false;
            };
            if !layer.visible {
                return false;
            }
            if layer.parent_id.is_empty() {
                return true;
            }
            cursor = &layer.parent_id;
        }
        false
    }

    /// Renames a layer. A blank name is ignored.
    pub fn rename(&mut self, id: &str, name: &str) -> bool {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return false;
        }
        let trimmed = trimmed.to_string();
        self.set_flag(id, "重命名图层", |layer| {
            if layer.name == trimmed {
                return false;
            }
            layer.name = trimmed.clone();
            true
        })
    }

    /// Moves a layer by `delta` steps among its siblings. Positive is toward the top.
    pub fn move_layer(&mut self, id: &str, delta: i32) -> bool {
        if delta == 0 {
            return false;
        }
        let Some(index) = self.index_of(id) else {
            return false;
        };
        let parent = self.layers[index].parent_id.clone();
        let siblings = self.sibling_indexes(&parent);
        let Some(pos) = siblings.iter().position(|slot| *slot == index) else {
            return false;
        };
        let next = pos as i32 + delta;
        if next < 0 || next >= siblings.len() as i32 {
            return false;
        }
        let dest = siblings[next as usize];
        self.push_structure("移动图层");
        self.layers.swap(index, dest);
        if self.active == index {
            self.active = dest;
        } else if self.active == dest {
            self.active = index;
        }
        true
    }

    /// Clears one layer's pixels and keeps the row.
    pub fn clear_layer(&mut self, id: &str) -> bool {
        let Some(index) = self.index_of(id) else {
            return false;
        };
        if self.layers[index].pixels.iter().all(|byte| *byte == 0) {
            return true;
        }
        self.push_structure("清空图层");
        self.ensure_current_cel(index);
        let byte_len = self.layers[index].pixels.len();
        self.layers[index].pixels = Arc::new(vec![0; byte_len]);
        self.store_current_cel(index);
        true
    }

    /// Paints the layer onto the paint sibling directly below it, then removes the row.
    pub fn merge_down(&mut self, id: &str) -> bool {
        if !self.can_merge_down(id) {
            return false;
        }
        self.push_structure("向下合并");
        self.merge_down_pixels(id)
    }

    /// Merges a contiguous run of selected paint siblings into the lowest one.
    /// One undo step. Non-contiguous ids, groups, or mixed parents are refused.
    pub fn merge_selected(&mut self, ids: &[String]) -> bool {
        let Some(ordered) = self.contiguous_paint_selection(ids) else {
            return false;
        };
        let bottom_id = ordered[0].clone();
        self.push_structure("合并选中的图层");
        for id in ordered.iter().skip(1).rev() {
            if !self.merge_down_pixels(id) {
                return false;
            }
        }
        self.set_active(&bottom_id)
    }

    /// True when `id` is a paint layer with a paint sibling directly below it.
    fn can_merge_down(&self, id: &str) -> bool {
        let Some(index) = self.index_of(id) else {
            return false;
        };
        if self.layers[index].kind != LayerKind::Paint {
            return false;
        }
        let parent = self.layers[index].parent_id.clone();
        let siblings = self.sibling_indexes(&parent);
        let Some(pos) = siblings.iter().position(|slot| *slot == index) else {
            return false;
        };
        if pos == 0 {
            return false;
        }
        self.layers[siblings[pos - 1]].kind == LayerKind::Paint
    }

    /// Selected paint ids in bottom-to-top sibling order, or `None` when they
    /// are fewer than two, mixed across parents, include a group, or leave a gap.
    fn contiguous_paint_selection(&self, ids: &[String]) -> Option<Vec<String>> {
        let mut unique: Vec<String> = Vec::new();
        for id in ids {
            if !unique.iter().any(|seen| seen == id) {
                unique.push(id.clone());
            }
        }
        if unique.len() < 2 {
            return None;
        }
        let mut parent: Option<String> = None;
        let mut slots: Vec<usize> = Vec::new();
        for id in &unique {
            let index = self.index_of(id)?;
            if self.layers[index].kind != LayerKind::Paint {
                return None;
            }
            let layer_parent = self.layers[index].parent_id.clone();
            match &parent {
                Some(expected) if expected != &layer_parent => return None,
                None => parent = Some(layer_parent),
                _ => {}
            }
        }
        let siblings = self.sibling_indexes(parent.as_deref().unwrap_or(""));
        for id in &unique {
            let index = self.index_of(id)?;
            let slot = siblings.iter().position(|item| *item == index)?;
            slots.push(slot);
        }
        slots.sort_unstable();
        slots.dedup();
        if slots.len() < 2 {
            return None;
        }
        for pair in slots.windows(2) {
            if pair[1] != pair[0] + 1 {
                return None;
            }
        }
        Some(
            slots
                .iter()
                .map(|slot| self.layers[siblings[*slot]].id.clone())
                .collect(),
        )
    }

    /// Blends `id` into the paint sibling below and drops the upper row.
    /// The caller records undo before the first call in a merge gesture.
    fn merge_down_pixels(&mut self, id: &str) -> bool {
        if !self.can_merge_down(id) {
            return false;
        }
        let index = self.index_of(id).expect("merge target exists");
        let parent = self.layers[index].parent_id.clone();
        let siblings = self.sibling_indexes(&parent);
        let pos = siblings
            .iter()
            .position(|slot| *slot == index)
            .expect("merge target is a sibling");
        let lower = siblings[pos - 1];
        let mut upper = masked_pixels(&self.layers[index], self.width, self.height);
        let opacity = self.layers[index].opacity;
        let blend = self.layers[index].blend;
        let is_clipping = self.layers[index].clipping;
        let width = self.width;
        let height = self.height;
        if is_clipping {
            let lower_masked = masked_pixels(&self.layers[lower], width, height);
            let lower_op = (self.layers[lower].opacity.clamp(0.0, 1.0) * 255.0).round() as u32;
            let count = (width as usize) * (height as usize);
            for i in 0..count {
                let base_a = u32::from(lower_masked[i * 4 + 3]) * lower_op / 255;
                upper[i * 4 + 3] = (u32::from(upper[i * 4 + 3]) * base_a / 255) as u8;
            }
        }
        blend_buffer(
            Arc::make_mut(&mut self.layers[lower].pixels).as_mut_slice(),
            &upper,
            width,
            height,
            opacity,
            blend,
        );
        self.layers.remove(index);
        if self.active == index {
            self.active = lower.min(self.layers.len() - 1);
        } else if self.active > index {
            self.active -= 1;
        }
        true
    }

    /// Remembers the active layer's pixels so `end_stroke` can undo the dab run.
    pub fn begin_stroke(&mut self) -> bool {
        self.cancel_filter_preview();
        if self.live.is_some() {
            return false;
        }
        if self.layers[self.active].locked || self.layers[self.active].kind != LayerKind::Paint {
            return false;
        }
        let (frame, owned_before, hold_pixels) = self.begin_cel_edit(self.active);
        let base_pixels = Arc::clone(&self.layers[self.active].pixels);
        let base_mask = self.layers[self.active].mask.clone();
        // Detach the active layer buffer once at pen-down so `LayerTileSurface` and
        // `StrokeBase` share `base_pixels` (strong_count == 2 when unshared by history)
        // while mid-stroke flushes write exclusively without re-checking CoW per tile.
        self.layers[self.active].pixels = Arc::new(base_pixels.as_ref().clone());
        if let Some(ref mask) = base_mask {
            self.layers[self.active].mask = Some(Arc::new(mask.as_ref().clone()));
        }
        self.live = Some(StrokeBase {
            index: self.active,
            pixels: Some(base_pixels),
            mask: base_mask,
            backup_tiles: HashMap::new(),
            backup_mask_tiles: HashMap::new(),
            sparse: false,
            touched: None,
            frame,
            owned_before,
            hold_pixels: if owned_before { None } else { Some(hold_pixels) },
        });
        true
    }

    /// Starts a brush/eraser stroke in O(1) without cloning the full layer buffer.
    /// Only 64×64 tiles touched by the stroke are backed up lazily before overwrite.
    pub fn begin_stroke_sparse(&mut self) -> bool {
        self.cancel_filter_preview();
        if self.live.is_some() {
            return false;
        }
        if self.layers[self.active].locked || self.layers[self.active].kind != LayerKind::Paint {
            return false;
        }
        let (frame, owned_before, hold_pixels) = self.begin_cel_edit(self.active);
        self.live = Some(StrokeBase {
            index: self.active,
            pixels: None,
            mask: None,
            backup_tiles: HashMap::new(),
            backup_mask_tiles: HashMap::new(),
            sparse: true,
            touched: None,
            frame,
            owned_before,
            hold_pixels: if owned_before { None } else { Some(hold_pixels) },
        });
        true
    }

    /// Backs up every 64×64 RGBA tile intersecting `(x, y, width, height)` once before first write.
    pub fn backup_color_rect(&mut self, x: u32, y: u32, width: u32, height: u32) {
        let Some(live) = self.live.as_mut() else {
            return;
        };
        if !live.sparse {
            return;
        }
        let Some(rect) = (PixelRect { x, y, width, height }).clip(self.width, self.height) else {
            return;
        };
        let index = live.index;
        let doc_w = self.width as usize;
        let doc_h = self.height as usize;
        let pixels = self.layers[index].pixels.as_slice();
        let tx0 = rect.x / UNDO_TILE;
        let ty0 = rect.y / UNDO_TILE;
        let tx1 = (rect.x + rect.width).div_ceil(UNDO_TILE);
        let ty1 = (rect.y + rect.height).div_ceil(UNDO_TILE);
        for ty in ty0..ty1 {
            let y0 = (ty * UNDO_TILE) as usize;
            let th = (doc_h - y0).min(UNDO_TILE as usize);
            for tx in tx0..tx1 {
                if live.backup_tiles.contains_key(&(tx, ty)) {
                    continue;
                }
                let x0 = (tx * UNDO_TILE) as usize;
                let tw = (doc_w - x0).min(UNDO_TILE as usize);
                let row_bytes = tw * 4;
                let mut buf = vec![0u8; row_bytes * th];
                for row in 0..th {
                    let src = ((y0 + row) * doc_w + x0) * 4;
                    let dst = row * row_bytes;
                    if src + row_bytes <= pixels.len() {
                        buf[dst..dst + row_bytes].copy_from_slice(&pixels[src..src + row_bytes]);
                    }
                }
                live.backup_tiles.insert((tx, ty), buf);
            }
        }
    }

    /// Backs up every 64×64 A8 mask tile intersecting `(x, y, width, height)` once before first write.
    pub fn backup_mask_rect(&mut self, x: u32, y: u32, width: u32, height: u32) {
        let Some(live) = self.live.as_mut() else {
            return;
        };
        if !live.sparse {
            return;
        }
        let Some(rect) = (PixelRect { x, y, width, height }).clip(self.width, self.height) else {
            return;
        };
        let index = live.index;
        let Some(mask_arc) = self.layers[index].mask.as_ref() else {
            return;
        };
        let doc_w = self.width as usize;
        let doc_h = self.height as usize;
        let mask = mask_arc.as_slice();
        let tx0 = rect.x / UNDO_TILE;
        let ty0 = rect.y / UNDO_TILE;
        let tx1 = (rect.x + rect.width).div_ceil(UNDO_TILE);
        let ty1 = (rect.y + rect.height).div_ceil(UNDO_TILE);
        for ty in ty0..ty1 {
            let y0 = (ty * UNDO_TILE) as usize;
            let th = (doc_h - y0).min(UNDO_TILE as usize);
            for tx in tx0..tx1 {
                if live.backup_mask_tiles.contains_key(&(tx, ty)) {
                    continue;
                }
                let x0 = (tx * UNDO_TILE) as usize;
                let tw = (doc_w - x0).min(UNDO_TILE as usize);
                let mut buf = vec![0u8; tw * th];
                for row in 0..th {
                    let src = (y0 + row) * doc_w + x0;
                    let dst = row * tw;
                    if src + tw <= mask.len() {
                        buf[dst..dst + tw].copy_from_slice(&mask[src..src + tw]);
                    }
                }
                live.backup_mask_tiles.insert((tx, ty), buf);
            }
        }
    }

    /// Read-only view of the active layer's current RGBA buffer (zero-copy).
    pub fn active_layer_pixels(&self) -> Option<&[u8]> {
        self.layers.get(self.active).map(|layer| layer.pixels.as_slice())
    }

    /// Clones the `Arc` handle (O(1), no pixel copy) to the active layer's RGBA buffer.
    pub fn active_layer_pixels_arc(&self) -> Option<Arc<Vec<u8>>> {
        self.layers.get(self.active).map(|layer| Arc::clone(&layer.pixels))
    }

    /// Read-only view of the active layer's current A8 mask buffer (zero-copy).
    pub fn active_layer_mask(&self) -> Option<&[u8]> {
        self.layers
            .get(self.active)
            .and_then(|layer| layer.mask.as_deref())
            .map(|mask| mask.as_slice())
    }

    /// Clones the `Arc` handle (O(1), no mask copy) to the active layer's A8 mask buffer.
    pub fn active_layer_mask_arc(&self) -> Option<Arc<Vec<u8>>> {
        self.layers
            .get(self.active)
            .and_then(|layer| layer.mask.as_ref())
            .map(Arc::clone)
    }

    /// Records that the open stroke wrote `rect`, growing its undo region.
    ///
    /// Callers pass the rectangle they just painted; the union becomes the
    /// extent saved by `end_stroke`, so a small dab costs a small undo step.
    pub fn note_touched(&mut self, x: u32, y: u32, width: u32, height: u32) {
        let Some(live) = self.live.as_mut() else {
            return;
        };
        let piece = match (PixelRect { x, y, width, height }).clip(self.width, self.height) {
            Some(rect) => rect,
            None => return,
        };
        live.touched = Some(match live.touched {
            Some(existing) => {
                let x0 = existing.x.min(piece.x);
                let y0 = existing.y.min(piece.y);
                let x1 = (existing.x + existing.width).max(piece.x + piece.width);
                let y1 = (existing.y + existing.height).max(piece.y + piece.height);
                PixelRect {
                    x: x0,
                    y: y0,
                    width: x1 - x0,
                    height: y1 - y0,
                }
            }
            None => piece,
        });
    }

    /// Extent the open stroke has written so far, when it recorded any.
    pub fn stroke_touched(&self) -> Option<(u32, u32, u32, u32)> {
        self.live.as_ref().and_then(|live| live.touched).map(|rect| {
            (rect.x, rect.y, rect.width, rect.height)
        })
    }

    /// Writes color into the open layer. Does nothing when no stroke is open.
    /// When a selection exists, pixels outside it stay at the stroke base.
    /// `bounds` limits that restore to one rectangle; `None` scans the layer.
    pub fn paint<F>(&mut self, paint: F) -> bool
    where
        F: FnOnce(&mut [u8], u32, u32),
    {
        self.paint_bounded(None, paint)
    }

    /// Same as `paint`, but selection restore only walks `bounds` (x, y, w, h).
    pub fn paint_bounded<F>(&mut self, bounds: Option<(u32, u32, u32, u32)>, paint: F) -> bool
    where
        F: FnOnce(&mut [u8], u32, u32),
    {
        self.write_color(bounds, true, paint)
    }

    /// Writes color and skips selection restore so the caller can clip a known rectangle.
    pub fn paint_unclipped<F>(&mut self, paint: F) -> bool
    where
        F: FnOnce(&mut [u8], u32, u32),
    {
        self.write_color(None, false, paint)
    }

    /// Restores pre-clipped pixels directly into the open layer without re-running full-layer alpha-lock checks.
    pub fn restore_color_rect_unchecked<F>(&mut self, restore: F) -> bool
    where
        F: FnOnce(&mut [u8], u32),
    {
        let Some(live) = &self.live else {
            return false;
        };
        let index = live.index;
        if self.layers[index].locked || self.layers[index].kind != LayerKind::Paint {
            return false;
        }
        let width = self.width;
        restore(
            Arc::make_mut(&mut self.layers[index].pixels).as_mut_slice(),
            width,
        );
        true
    }

    /// Returns true when the active stroke needs selection clipping or alpha-lock enforcement.
    pub fn needs_open_clip(&self) -> bool {
        self.selection.is_some()
            || self
                .layers
                .get(self.active)
                .is_some_and(|layer| layer.alpha_lock)
    }

    /// Restores the open stroke's color outside the selection (and alpha when alpha-locked), limited to `bounds`.
    pub fn clip_open_color(&mut self, bounds: Option<(u32, u32, u32, u32)>) {
        let Some(live) = self.live.as_ref() else {
            return;
        };
        let index = live.index;
        self.clip_layer_to_selection(index, bounds);
        self.enforce_alpha_lock(index, bounds);
    }

    /// Writes the open layer, optionally restoring selection outside `bounds` and enforcing alpha lock.
    fn write_color<F>(&mut self, bounds: Option<(u32, u32, u32, u32)>, clip: bool, paint: F) -> bool
    where
        F: FnOnce(&mut [u8], u32, u32),
    {
        let Some(live) = &self.live else {
            return false;
        };
        let index = live.index;
        if self.layers[index].locked || self.layers[index].kind != LayerKind::Paint {
            return false;
        }
        let width = self.width;
        let height = self.height;
        paint(
            Arc::make_mut(&mut self.layers[index].pixels).as_mut_slice(),
            width,
            height,
        );
        if clip {
            self.clip_layer_to_selection(index, bounds);
            self.enforce_alpha_lock(index, bounds);
        }
        true
    }

    /// Writes the mask of the open layer. 0 hides the color, 255 reveals it.
    /// When a selection exists, mask bytes outside it stay at the stroke base.
    pub fn paint_mask<F>(&mut self, paint: F) -> bool
    where
        F: FnOnce(&mut [u8], u32, u32),
    {
        self.paint_mask_bounded(None, paint)
    }

    /// Same as `paint_mask`, but selection restore only walks `bounds`.
    pub fn paint_mask_bounded<F>(&mut self, bounds: Option<(u32, u32, u32, u32)>, paint: F) -> bool
    where
        F: FnOnce(&mut [u8], u32, u32),
    {
        self.write_mask(true, bounds, paint)
    }

    /// Writes mask bytes without the selection restore pass, so the caller can
    /// clip a known rectangle itself.
    pub fn paint_mask_unclipped<F>(&mut self, paint: F) -> bool
    where
        F: FnOnce(&mut [u8], u32, u32),
    {
        self.write_mask(false, None, paint)
    }

    /// Restores the open stroke's mask outside the selection, limited to `bounds`.
    pub fn clip_open_mask(&mut self, bounds: Option<(u32, u32, u32, u32)>) {
        let Some(live) = self.live.as_ref() else {
            return;
        };
        let index = live.index;
        self.clip_layer_mask_to_selection(index, bounds);
    }

    /// Writes the open layer's mask buffer.
    fn write_mask<F>(&mut self, clip: bool, bounds: Option<(u32, u32, u32, u32)>, paint: F) -> bool
    where
        F: FnOnce(&mut [u8], u32, u32),
    {
        let Some(live) = &self.live else {
            return false;
        };
        let index = live.index;
        if self.layers[index].mask.is_none() {
            return false;
        }
        let width = self.width;
        let height = self.height;
        let mask = Arc::make_mut(self.layers[index].mask.as_mut().expect("mask checked"));
        paint(mask, width, height);
        if clip {
            self.clip_layer_mask_to_selection(index, bounds);
        }
        true
    }

    /// True when dabs should land in the mask instead of the color buffer.
    pub fn writes_mask(&self) -> bool {
        let Some(live) = &self.live else {
            return false;
        };
        self.mask_editing && self.layers[live.index].mask.is_some()
    }

    /// Copies the stroke's starting pixels back, leaving the stroke open for a new preview.
    /// Uses `clone_from` so shape-drag previews reuse the layer buffer capacity
    /// instead of allocating a fresh full-canvas `Vec` on every pointer move.
    pub fn restore_stroke_base(&mut self) {
        let Some(live) = &self.live else {
            return;
        };
        let index = live.index;
        if live.sparse {
            let doc_w = self.width as usize;
            let doc_h = self.height as usize;
            if !live.backup_tiles.is_empty() {
                let pixels = Arc::make_mut(&mut self.layers[index].pixels);
                for (&(tx, ty), saved) in &live.backup_tiles {
                    let x0 = (tx * UNDO_TILE) as usize;
                    let y0 = (ty * UNDO_TILE) as usize;
                    let tw = (doc_w - x0).min(UNDO_TILE as usize);
                    let th = (doc_h - y0).min(UNDO_TILE as usize);
                    let row_bytes = tw * 4;
                    for row in 0..th {
                        let dst = ((y0 + row) * doc_w + x0) * 4;
                        let src = row * row_bytes;
                        if dst + row_bytes <= pixels.len() && src + row_bytes <= saved.len() {
                            pixels[dst..dst + row_bytes].copy_from_slice(&saved[src..src + row_bytes]);
                        }
                    }
                }
            }
            if !live.backup_mask_tiles.is_empty() {
                if let Some(mask_arc) = self.layers[index].mask.as_mut() {
                    let mask = Arc::make_mut(mask_arc);
                    for (&(tx, ty), saved) in &live.backup_mask_tiles {
                        let x0 = (tx * UNDO_TILE) as usize;
                        let y0 = (ty * UNDO_TILE) as usize;
                        let tw = (doc_w - x0).min(UNDO_TILE as usize);
                        let th = (doc_h - y0).min(UNDO_TILE as usize);
                        for row in 0..th {
                            let dst = (y0 + row) * doc_w + x0;
                            let src = row * tw;
                            if dst + tw <= mask.len() && src + tw <= saved.len() {
                                mask[dst..dst + tw].copy_from_slice(&saved[src..src + tw]);
                            }
                        }
                    }
                }
            }
            return;
        }
        if let Some(ref base_pixels) = live.pixels {
            Arc::make_mut(&mut self.layers[index].pixels).clone_from(base_pixels.as_ref());
        }
        match (&mut self.layers[index].mask, live.mask.as_ref()) {
            (Some(dst), Some(src)) => Arc::make_mut(dst).clone_from(src.as_ref()),
            (dst, src) => *dst = src.map(|src| Arc::new(src.as_ref().clone())),
        }
    }

    /// Borrow of the open stroke's undo snapshot pixels, if a full snapshot is open.
    pub fn stroke_base_pixels(&self) -> Option<&[u8]> {
        self.live
            .as_ref()
            .and_then(|live| live.pixels.as_deref())
            .map(|pixels| pixels.as_slice())
    }

    /// Borrow of the open stroke's undo snapshot mask, when the layer has one.
    pub fn stroke_base_mask(&self) -> Option<&[u8]> {
        self.live
            .as_ref()
            .and_then(|live| live.mask.as_deref())
            .map(|mask| mask.as_slice())
    }

    /// Shared borrow of the stroke base pixels, so tile seeding costs no copy.
    pub fn stroke_base_pixels_shared(&self) -> Option<&Arc<Vec<u8>>> {
        self.live.as_ref().and_then(|live| live.pixels.as_ref())
    }

    /// Shared borrow of the stroke base mask, when the layer has one.
    pub fn stroke_base_mask_shared(&self) -> Option<&Arc<Vec<u8>>> {
        self.live.as_ref().and_then(|live| live.mask.as_ref())
    }

    /// Commits the open stroke when pixels or the mask changed.
    ///
    /// Stores only the 64×64 sparse tiles that actually changed within the touched
    /// rectangle, so hundreds or thousands of strokes stay compact in RAM and disk.
    pub fn end_stroke(&mut self) -> bool {
        let Some(before) = self.live.take() else {
            return false;
        };
        // Inside an outer plugin transaction, per-stroke undo steps are suppressed
        // because the transaction records one CoW layer snapshot at begin; skip
        // building sparse tile patches that `push_undo` would discard immediately.
        if self.plugin_txn_suppress && before.sparse {
            let changed = before.touched.is_some();
            if changed {
                self.store_current_cel(before.index);
            } else if let Some(hold) = before.hold_pixels {
                self.layers[before.index].pixels = hold;
                self.layers[before.index].cels.remove(&before.frame);
                self.layers[before.index].owns_current = false;
                self.load_frame_display();
            }
            return changed;
        }
        let rect = before
            .touched
            .and_then(|rect| rect.clip(self.width, self.height))
            .unwrap_or_else(|| PixelRect::full(self.width, self.height));
        let (rgba_patch, mask_patch) = if before.sparse {
            let rgba = if let Some(ref hold) = before.hold_pixels {
                SparseRgbaPatch::capture(
                    self.layers[before.index].pixels.as_slice(),
                    hold.as_slice(),
                    self.width,
                    self.height,
                    rect,
                )
            } else {
                SparseRgbaPatch::capture_from_backups(
                    self.layers[before.index].pixels.as_slice(),
                    &before.backup_tiles,
                    self.width,
                    self.height,
                )
            };
            let mask = match self.layers[before.index].mask.as_deref() {
                Some(now) => SparseA8Patch::capture_from_backups(
                    now.as_slice(),
                    &before.backup_mask_tiles,
                    self.width,
                    self.height,
                ),
                None => None,
            };
            (rgba, mask)
        } else {
            let base_pixels = before.pixels.as_ref().expect("full stroke has base pixels");
            let undo_base = before.hold_pixels.as_ref().unwrap_or(base_pixels);
            let rgba = SparseRgbaPatch::capture(
                self.layers[before.index].pixels.as_slice(),
                undo_base.as_slice(),
                self.width,
                self.height,
                rect,
            );
            let mask = match (
                self.layers[before.index].mask.as_deref(),
                before.mask.as_deref(),
            ) {
                (Some(now), Some(prev)) => {
                    SparseA8Patch::capture(now.as_slice(), prev.as_slice(), self.width, self.height, rect)
                }
                _ => None,
            };
            (rgba, mask)
        };
        if rgba_patch.is_none() && mask_patch.is_none() {
            // Nothing changed: restore shared CoW pointer so untouched strokes keep sharing.
            if let Some(hold) = before.hold_pixels {
                self.layers[before.index].pixels = hold;
                self.layers[before.index].cels.remove(&before.frame);
                self.layers[before.index].owns_current = false;
                self.load_frame_display();
            } else if !before.sparse {
                if let Some(base_pixels) = before.pixels {
                    self.layers[before.index].pixels = base_pixels;
                }
                self.layers[before.index].mask = before.mask;
            }
            return false;
        }
        let before_rev = self.advance_forward_rev();
        self.push_undo(UndoStep::Tiles {
            index: before.index,
            rect,
            rgba: rgba_patch,
            mask: mask_patch,
            before_rev,
            label: "笔画".to_string(),
            frame: before.frame,
            owned_before: before.owned_before,
        });
        self.store_current_cel(before.index);
        true
    }

    /// Drops the open stroke and restores the pixels from `begin_stroke`.
    pub fn cancel_stroke(&mut self) {
        if self.live.as_ref().is_some_and(|live| live.sparse) {
            self.restore_stroke_base();
            let Some(before) = self.live.take() else {
                return;
            };
            if let Some(hold) = before.hold_pixels {
                self.layers[before.index].pixels = hold;
                self.layers[before.index].cels.remove(&before.frame);
                self.layers[before.index].owns_current = false;
                self.load_frame_display();
            }
            return;
        }
        let Some(before) = self.live.take() else {
            return;
        };
        if let Some(base_pixels) = before.pixels {
            self.layers[before.index].pixels = base_pixels;
        }
        self.layers[before.index].mask = before.mask;
    }

    /// Routes later dabs into the active layer's mask. Ignored when that layer has no mask.
    pub fn set_mask_editing(&mut self, enabled: bool) {
        self.mask_editing = enabled;
    }

    /// Whether dabs currently target a mask.
    pub fn mask_editing(&self) -> bool {
        self.mask_editing
    }

    /// Undoes one stroke or one structure edit.
    pub fn undo(&mut self) -> Option<UndoKind> {
        self.undo_with_dirty().map(|outcome| outcome.kind)
    }

    /// Undoes one step and returns both its kind and the dirty pixel rectangle to re-composite.
    pub fn undo_with_dirty(&mut self) -> Option<UndoOutcome> {
        self.cancel_filter_preview();
        self.opacity_preview = None;
        if self.live.is_some() {
            return None;
        }
        let step = self.undo.pop()?;
        Some(self.apply_inverse(step, true))
    }

    /// Replays the step undone most recently.
    pub fn redo(&mut self) -> Option<UndoKind> {
        self.redo_with_dirty().map(|outcome| outcome.kind)
    }

    /// Replays one undone step and returns both its kind and the dirty pixel rectangle to re-composite.
    pub fn redo_with_dirty(&mut self) -> Option<UndoOutcome> {
        self.cancel_filter_preview();
        self.opacity_preview = None;
        if self.live.is_some() {
            return None;
        }
        let step = self.redo.pop()?;
        Some(self.apply_inverse(step, false))
    }

    /// Flattens paper and visible layers into one straight-RGBA frame (canvas display).
    pub fn composite(&self) -> Composite {
        let mut bytes = Vec::with_capacity((self.width * self.height * 4) as usize);
        for _ in 0..self.width * self.height {
            bytes.extend_from_slice(&self.paper);
        }
        self.blend_children(&mut bytes, "", 0, false);
        Composite {
            width: self.width,
            height: self.height,
            bytes,
        }
    }

    /// Flattens paper and visible exportable layers, omitting `exclude_from_export` guide layers.
    pub fn composite_for_export(&self) -> Composite {
        let mut bytes = Vec::with_capacity((self.width * self.height * 4) as usize);
        for _ in 0..self.width * self.height {
            bytes.extend_from_slice(&self.paper);
        }
        self.blend_children(&mut bytes, "", 0, true);
        Composite {
            width: self.width,
            height: self.height,
            bytes,
        }
    }

    /// Composites only the rectangle at `x`, `y`. Empty when the rectangle misses the document.
    /// The bytes are `width * height * 4` after clipping to the document edge.
    pub fn composite_rect(&self, x: u32, y: u32, width: u32, height: u32) -> Vec<u8> {
        if x >= self.width || y >= self.height || width == 0 || height == 0 {
            return Vec::new();
        }
        let width = width.min(self.width - x);
        let height = height.min(self.height - y);
        let mut bytes = vec![0u8; (width * height * 4) as usize];
        for pixel in bytes.chunks_exact_mut(4) {
            pixel.copy_from_slice(&self.paper);
        }
        self.blend_children_rect(&mut bytes, "", 0, x, y, width, height);
        bytes
    }

    /// Sets the blend used when this layer is composited. Unknown names are rejected.
    pub fn set_blend(&mut self, id: &str, mode: &str) -> bool {
        let Some(mode) = BlendMode::parse(mode) else {
            return false;
        };
        self.set_flag(id, "混合模式", |layer| {
            if layer.blend == mode {
                return false;
            }
            layer.blend = mode;
            true
        })
    }

    /// Attaches or removes a paintable mask. Groups cannot hold one.
    pub fn set_mask_enabled(&mut self, id: &str, enabled: bool) -> bool {
        let Some(index) = self.index_of(id) else {
            return false;
        };
        if self.layers[index].kind != LayerKind::Paint {
            return false;
        }
        let has = self.layers[index].mask.is_some();
        if has == enabled {
            return true;
        }
        self.push_structure("蒙版");
        if enabled {
            let len = (self.width * self.height) as usize;
            self.layers[index].mask = Some(Arc::new(vec![255; len]));
        } else {
            self.layers[index].mask = None;
            if self.mask_editing {
                self.mask_editing = false;
            }
        }
        true
    }

    /// Adds an empty group at the top of the root and selects it.
    pub fn create_group(&mut self, name: &str) -> String {
        self.push_structure("新建组");
        let id = self.alloc_id();
        let label = {
            let trimmed = name.trim();
            if trimmed.is_empty() {
                "组".to_string()
            } else {
                trimmed.to_string()
            }
        };
        self.layers.push(self.group_layer(id.clone(), &label, String::new()));
        self.active = self.layers.len() - 1;
        id
    }

    /// Moves `id` under `parent_id` (`""` is the root) and places it on top of that parent's children.
    pub fn set_parent(&mut self, id: &str, parent_id: &str) -> bool {
        let Some(index) = self.index_of(id) else {
            return false;
        };
        if !parent_id.is_empty() && !self.is_group(parent_id) {
            return false;
        }
        if self.creates_cycle(id, parent_id) {
            return false;
        }
        let count = self.sibling_indexes(parent_id).len();
        let already = self.layers[index].parent_id == parent_id;
        let index_in_parent = if already { count.saturating_sub(1) } else { count };
        self.insert_layer(id, parent_id, index_in_parent)
    }

    /// Puts `id` under `parent_id` at `index` among that parent's children. 0 is the bottom.
    pub fn insert_layer(&mut self, id: &str, parent_id: &str, index: usize) -> bool {
        if self.index_of(id).is_none() {
            return false;
        }
        if !parent_id.is_empty() && !self.is_group(parent_id) {
            return false;
        }
        if self.creates_cycle(id, parent_id) {
            return false;
        }
        self.push_structure("移动图层");
        self.place(id, parent_id, index);
        true
    }

    /// Moves `ids` as one block under `parent_id` at `index` among the siblings that stay behind.
    pub fn move_layers(&mut self, ids: &[String], parent_id: &str, index: usize) -> bool {
        if ids.is_empty() || ids.iter().any(|id| self.index_of(id).is_none()) {
            return false;
        }
        if !parent_id.is_empty() && !self.is_group(parent_id) {
            return false;
        }
        if ids.iter().any(|id| self.creates_cycle(id, parent_id)) {
            return false;
        }
        self.push_structure("移动图层");
        let active_id = self.layers[self.active].id.clone();
        let moving: Vec<Layer> = ids
            .iter()
            .filter_map(|id| self.index_of(id).map(|index| self.layers[index].clone()))
            .collect();
        self.layers.retain(|layer| !ids.iter().any(|id| id == &layer.id));
        let siblings = self.sibling_indexes(parent_id);
        let at = if siblings.is_empty() {
            self.layers.len()
        } else if index >= siblings.len() {
            siblings[siblings.len() - 1] + 1
        } else {
            siblings[index]
        };
        for (offset, mut layer) in moving.into_iter().enumerate() {
            layer.parent_id = parent_id.to_string();
            self.layers.insert(at + offset, layer);
        }
        self.active = self.index_of(&active_id).unwrap_or(0);
        true
    }

    /// Replaces the stack with imported layers and drops undo. Bottom to top.
    /// Each `parent_id` must name a group in the same list, or be empty.
    pub fn load_imported_layers(&mut self, layers: Vec<ImportedLayer>) -> Result<(), &'static str> {
        if self.live.is_some() {
            return Err("stroke open");
        }
        if layers.is_empty() || layers.len() > 512 {
            return Err("bad layers");
        }
        let expected = (self.width * self.height * 4) as usize;
        let mask_len = (self.width * self.height) as usize;
        let mut seen = Vec::with_capacity(layers.len());
        for layer in &layers {
            if layer.id.is_empty() || seen.iter().any(|id| id == &layer.id) {
                return Err("bad layers");
            }
            seen.push(layer.id.clone());
            if layer.kind == LayerKind::Paint && layer.pixels.len() != expected {
                return Err("bad layers");
            }
            if let Some(mask) = &layer.mask {
                if mask.len() != mask_len {
                    return Err("bad layers");
                }
            }
        }
        for layer in &layers {
            if layer.parent_id.is_empty() {
                continue;
            }
            let parent_is_group = layers
                .iter()
                .any(|row| row.id == layer.parent_id && row.kind == LayerKind::Group);
            if !parent_is_group {
                return Err("bad layers");
            }
        }
        if !layers.iter().any(|layer| layer.kind == LayerKind::Paint) {
            return Err("bad layers");
        }
        let mut next_id = 1u32;
        let built: Vec<Layer> = layers
            .into_iter()
            .map(|layer| {
                if let Some(n) = layer.id.strip_prefix('l').and_then(|text| text.parse::<u32>().ok()) {
                    next_id = next_id.max(n.saturating_add(1));
                }
                Layer {
                    id: layer.id,
                    name: if layer.name.trim().is_empty() {
                        "图层".to_string()
                    } else {
                        layer.name
                    },
                    visible: layer.visible,
                    locked: false,
                    opacity: layer.opacity.clamp(0.0, 1.0),
                    kind: layer.kind,
                    parent_id: layer.parent_id,
                    blend: layer.blend,
                    pixels: if layer.kind == LayerKind::Paint {
                        Arc::new(layer.pixels)
                    } else {
                        Arc::new(Vec::new())
                    },
                    mask: if layer.kind == LayerKind::Paint {
                        layer.mask.map(Arc::new)
                    } else {
                        None
                    },
                    alpha_lock: false,
                    clipping: false,
                    reference: false,
                    tag_color: 0,
                    exclude_from_export: false,
                    animated: false,
                    cels: BTreeMap::new(),
                    cel_buffer_ids: BTreeMap::new(),
                    owns_current: false,
                }
            })
            .collect();
        self.active = built.iter().rposition(|layer| layer.kind == LayerKind::Paint).unwrap_or(0);
        self.layers = built;
        self.next_id = next_id;
        self.undo.clear();
        self.redo.clear();
        self.current_rev = 0;
        self.next_rev = 1;
        self.selection = None;
        self.mask_editing = false;
        self.live = None;
        self.filter_preview = None;
        self.opacity_preview = None;
        Ok(())
    }

    /// Replaces the stack with one layer holding `bytes`. Used when a shell opens a flattened image.
    pub fn load_rgba(&mut self, bytes: &[u8]) -> bool {
        self.cancel_filter_preview();
        self.opacity_preview = None;
        if self.live.is_some() {
            return false;
        }
        if bytes.len() != (self.width * self.height * 4) as usize {
            return false;
        }
        self.layers.truncate(1);
        self.layers[0].pixels = Arc::new(bytes.to_vec());
        self.layers[0].visible = true;
        self.layers[0].locked = false;
        self.layers[0].opacity = 1.0;
        self.layers[0].kind = LayerKind::Paint;
        self.layers[0].parent_id.clear();
        self.layers[0].blend = BlendMode::SourceOver;
        self.layers[0].mask = None;
        self.layers[0].alpha_lock = false;
        self.layers[0].clipping = false;
        self.layers[0].reference = false;
        self.layers[0].tag_color = 0;
        self.mask_editing = false;
        self.selection = None;
        self.active = 0;
        self.undo.clear();
        self.redo.clear();
        self.current_rev = 0;
        self.next_rev = 1;
        true
    }

    /// True when a selection mask is active (painting is clipped to it).
    pub fn has_selection(&self) -> bool {
        self.selection.is_some()
    }

    /// Borrow the A8 selection mask when present.
    pub fn selection_mask(&self) -> Option<&[u8]> {
        self.selection.as_deref().map(Vec::as_slice)
    }

    /// Axis-aligned bounds of selected pixels, or `None` when empty / absent.
    pub fn selection_bounds(&self) -> Option<(u32, u32, u32, u32)> {
        let sel = self.selection.as_ref()?;
        let mut min_x = self.width;
        let mut min_y = self.height;
        let mut max_x = 0u32;
        let mut max_y = 0u32;
        let mut any = false;
        for y in 0..self.height {
            for x in 0..self.width {
                if sel[(y * self.width + x) as usize] == 0 {
                    continue;
                }
                any = true;
                min_x = min_x.min(x);
                min_y = min_y.min(y);
                max_x = max_x.max(x);
                max_y = max_y.max(y);
            }
        }
        if !any {
            return None;
        }
        Some((min_x, min_y, max_x - min_x + 1, max_y - min_y + 1))
    }

    /// Closed boundary loops of the current selection in document pixels.
    /// `None` when nothing is selected or the outline is too complex to render.
    pub fn selection_outline(&self) -> Option<Vec<Vec<(f32, f32)>>> {
        mask_outline(self.selection.as_deref()?.as_slice(), self.width, self.height)
    }

    /// Replaces the selection mask (must be `width * height` bytes). Records undo.
    pub fn replace_selection(&mut self, mask: Vec<u8>) -> bool {
        self.apply_selection(mask, SelectionMode::Replace)
    }

    /// Folds a freshly built mask into the current selection according to `mode`.
    /// An empty result clears the selection; an identical result records no undo step.
    pub fn apply_selection(&mut self, mask: Vec<u8>, mode: SelectionMode) -> bool {
        if self.live.is_some() {
            return false;
        }
        if mask.len() != (self.width * self.height) as usize {
            return false;
        }
        let next = combine_masks(self.selection.as_deref().map(Vec::as_slice), &mask, mode);
        let label = if next.is_none() { "取消选区" } else { mode.label() };
        self.set_selection(next, label)
    }

    /// Replaces the selection with one axis-aligned rectangle in document pixels.
    pub fn select_rect(&mut self, x: i32, y: i32, width: i32, height: i32) -> bool {
        if self.live.is_some() || width <= 0 || height <= 0 {
            return false;
        }
        let mut mask = vec![0u8; (self.width * self.height) as usize];
        let x0 = x.max(0) as u32;
        let y0 = y.max(0) as u32;
        let x1 = (x + width).clamp(0, self.width as i32) as u32;
        let y1 = (y + height).clamp(0, self.height as i32) as u32;
        if x0 >= x1 || y0 >= y1 {
            return self.set_selection(None, "矩形选区");
        }
        for row in y0..y1 {
            for col in x0..x1 {
                mask[(row * self.width + col) as usize] = 255;
            }
        }
        self.set_selection(Some(mask), "矩形选区")
    }

    /// Selects the whole canvas. An existing full selection is already this state.
    pub fn select_all(&mut self) -> bool {
        if self.live.is_some() {
            return false;
        }
        let count = (self.width * self.height) as usize;
        self.set_selection(Some(vec![255u8; count]), "全选")
    }

    /// Removes the selection so the whole canvas is editable again.
    pub fn clear_selection(&mut self) -> bool {
        if self.live.is_some() {
            return false;
        }
        self.set_selection(None, "取消选区")
    }

    /// Inverts selected ↔ unselected. Creating a full-canvas selection when none exists.
    pub fn invert_selection(&mut self) -> bool {
        if self.live.is_some() {
            return false;
        }
        let count = (self.width * self.height) as usize;
        let next = match &self.selection {
            Some(sel) => {
                let mut out = vec![0u8; count];
                for (index, value) in sel.iter().enumerate() {
                    out[index] = 255 - *value;
                }
                if out.iter().all(|&value| value == 0) {
                    None
                } else {
                    Some(out)
                }
            }
            None => Some(vec![255u8; count]),
        };
        self.set_selection(next, "反选")
    }

    /// Copies the active paint layer inside the selection into the session clipboard.
    /// Coverage scales alpha. The layer itself is unchanged.
    pub fn copy_selection(&mut self) -> bool {
        if self.live.is_some() {
            return false;
        }
        let index = self.active;
        if self.layers.get(index).map(|layer| layer.kind) != Some(LayerKind::Paint) {
            return false;
        }
        let Some((x, y, width, height)) = self.selection_bounds() else {
            return false;
        };
        let Some(mask) = self.selection.clone() else {
            return false;
        };
        self.ensure_current_cel(index);
        let pixels = self.layers[index].pixels.as_slice();
        let mut rgba = vec![0u8; (width as usize) * (height as usize) * 4];
        for row in 0..height {
            for col in 0..width {
                let doc_i = ((y + row) * self.width + (x + col)) as usize;
                let cov = mask.get(doc_i).copied().unwrap_or(0);
                if cov == 0 {
                    continue;
                }
                let src = doc_i * 4;
                let dst = ((row * width + col) * 4) as usize;
                rgba[dst] = pixels[src];
                rgba[dst + 1] = pixels[src + 1];
                rgba[dst + 2] = pixels[src + 2];
                rgba[dst + 3] = ((u32::from(pixels[src + 3]) * u32::from(cov)) / 255) as u8;
            }
        }
        self.selection_clipboard = Some(SelectionClipboard {
            x,
            y,
            width,
            height,
            doc_width: self.width,
            doc_height: self.height,
            rgba,
        });
        true
    }

    /// Drops the session clipboard. A restored document must not paste pixels from the previous one.
    pub(crate) fn clear_selection_clipboard(&mut self) {
        self.selection_clipboard = None;
    }

    /// True when the session clipboard matches the current canvas size.
    pub fn has_selection_clipboard(&self) -> bool {
        self.selection_clipboard.as_ref().is_some_and(|clip| {
            clip.doc_width == self.width && clip.doc_height == self.height && !clip.rgba.is_empty()
        })
    }

    /// Copies the selection, then clears those pixels on the active layer.
    /// The selection stays. Alpha lock leaves the pixels unchanged after the copy.
    pub fn cut_selection(&mut self) -> bool {
        let index = self.active;
        let Some(layer) = self.layers.get(index) else {
            return false;
        };
        if layer.kind != LayerKind::Paint || layer.locked {
            return false;
        }
        if !self.copy_selection() {
            return false;
        }
        let Some((x, y, width, height)) = self.selection_bounds() else {
            return false;
        };
        let alpha_lock = self.layers[index].alpha_lock;
        if alpha_lock {
            return true;
        }
        let rect = PixelRect { x, y, width, height };
        let (frame, owned_before, prev) = self.begin_cel_edit(index);
        let mask = self.selection.clone();
        let pixels = Arc::make_mut(&mut self.layers[index].pixels);
        for row in 0..height {
            for col in 0..width {
                let doc_i = ((y + row) * self.width + (x + col)) as usize;
                let cov = mask
                    .as_deref()
                    .and_then(|mask| mask.get(doc_i).copied())
                    .unwrap_or(0);
                if cov == 0 {
                    continue;
                }
                let at = doc_i * 4;
                let keep = 255 - u32::from(cov);
                if keep == 0 {
                    pixels[at..at + 4].fill(0);
                } else {
                    pixels[at + 3] = ((u32::from(prev[at + 3]) * keep) / 255) as u8;
                }
            }
        }
        self.record_pixel_edit(index, rect, prev, frame, owned_before, "剪切选区");
        true
    }

    /// Paints the session clipboard back at the coordinates it was copied from.
    /// The paste is not clipped to the current selection.
    pub fn paste_selection(&mut self) -> bool {
        if self.live.is_some() || !self.has_selection_clipboard() {
            return false;
        }
        let index = self.active;
        let Some(layer) = self.layers.get(index) else {
            return false;
        };
        if layer.kind != LayerKind::Paint || layer.locked {
            return false;
        }
        let Some(clip) = self.selection_clipboard.as_ref() else {
            return false;
        };
        let x = clip.x;
        let y = clip.y;
        let width = clip.width;
        let height = clip.height;
        let rgba = clip.rgba.clone();
        let alpha_lock = layer.alpha_lock;
        let rect = PixelRect { x, y, width, height };
        let (frame, owned_before, prev) = self.begin_cel_edit(index);
        let pixels = Arc::make_mut(&mut self.layers[index].pixels);
        for row in 0..height {
            for col in 0..width {
                let src = ((row * width + col) * 4) as usize;
                let src_px = [
                    rgba[src],
                    rgba[src + 1],
                    rgba[src + 2],
                    rgba[src + 3],
                ];
                if src_px[3] == 0 {
                    continue;
                }
                let doc_x = x + col;
                let doc_y = y + row;
                if doc_x >= self.width || doc_y >= self.height {
                    continue;
                }
                let at = ((doc_y * self.width + doc_x) * 4) as usize;
                let dst = [prev[at], prev[at + 1], prev[at + 2], prev[at + 3]];
                if alpha_lock && dst[3] == 0 {
                    continue;
                }
                let mut out = over_straight(dst, src_px);
                if alpha_lock {
                    out[3] = dst[3];
                }
                pixels[at..at + 4].copy_from_slice(&out);
            }
        }
        self.record_pixel_edit(index, rect, prev, frame, owned_before, "粘贴选区");
        true
    }

    /// Records a sparse undo step for a finished pixel edit, or drops a no-op edit.
    fn record_pixel_edit(
        &mut self,
        index: usize,
        rect: PixelRect,
        prev: Arc<Vec<u8>>,
        frame: u32,
        owned_before: bool,
        label: &str,
    ) {
        let Some(patch) = SparseRgbaPatch::capture(
            self.layers[index].pixels.as_slice(),
            prev.as_slice(),
            self.width,
            self.height,
            rect,
        ) else {
            return;
        };
        let before_rev = self.advance_forward_rev();
        self.push_undo(UndoStep::Tiles {
            index,
            rect,
            rgba: Some(patch),
            mask: None,
            before_rev,
            label: label.to_string(),
            frame,
            owned_before,
        });
        self.store_current_cel(index);
    }

    /// Stores a new selection mask and records one undo step when it actually changes.
    fn set_selection(&mut self, next: Option<Vec<u8>>, label: &str) -> bool {
        if self.selection.as_deref() == next.as_ref() {
            return false;
        }
        self.push_selection_undo(label);
        self.selection = next.map(Arc::new);
        true
    }

    /// Reads one pixel of a layer. Out of range returns `None`.
    pub fn layer_pixel(&self, id: &str, x: u32, y: u32) -> Option<[u8; 4]> {
        let layer = self.layers.iter().find(|layer| layer.id == id)?;
        if x >= self.width || y >= self.height {
            return None;
        }
        let index = ((y * self.width + x) * 4) as usize;
        let px = &layer.pixels[index..index + 4];
        Some([px[0], px[1], px[2], px[3]])
    }

    /// Writes one pixel on a layer without touching undo. Used by composite tests.
    pub fn poke(&mut self, id: &str, x: u32, y: u32, rgba: [u8; 4]) -> bool {
        if x >= self.width || y >= self.height {
            return false;
        }
        if !self.layers.iter().any(|layer| layer.id == id) {
            return false;
        }
        let index = ((y * self.width + x) * 4) as usize;
        let layer_index = self.layers.iter().position(|layer| layer.id == id).unwrap_or(0);
        self.ensure_current_cel(layer_index);
        let layer = &mut self.layers[layer_index];
        Arc::make_mut(&mut layer.pixels)[index..index + 4].copy_from_slice(&rgba);
        self.store_current_cel(layer_index);
        true
    }

    fn alloc_id(&mut self) -> String {
        let id = format!("l{}", self.next_id);
        self.next_id += 1;
        id
    }

    fn blank_layer(&self, id: String, name: &str) -> Layer {
        Layer {
            id,
            name: name.to_string(),
            visible: true,
            locked: false,
            opacity: 1.0,
            kind: LayerKind::Paint,
            parent_id: String::new(),
            blend: BlendMode::SourceOver,
            pixels: Arc::new(vec![0; (self.width * self.height * 4) as usize]),
            mask: None,
            alpha_lock: false,
            clipping: false,
            reference: false,
            tag_color: 0,
            exclude_from_export: false,
            animated: self.animation.is_some(),
            cels: BTreeMap::new(),
            cel_buffer_ids: BTreeMap::new(),
            owns_current: self.animation.is_some(),
        }
    }

    fn group_layer(&self, id: String, name: &str, parent_id: String) -> Layer {
        Layer {
            id,
            name: name.to_string(),
            visible: true,
            locked: false,
            opacity: 1.0,
            kind: LayerKind::Group,
            parent_id,
            blend: BlendMode::SourceOver,
            pixels: Arc::new(Vec::new()),
            mask: None,
            alpha_lock: false,
            clipping: false,
            reference: false,
            tag_color: 0,
            exclude_from_export: false,
            animated: false,
            cels: BTreeMap::new(),
            cel_buffer_ids: BTreeMap::new(),
            owns_current: false,
        }
    }

    fn sibling_indexes(&self, parent_id: &str) -> Vec<usize> {
        self.layers
            .iter()
            .enumerate()
            .filter(|(_, layer)| layer.parent_id == parent_id)
            .map(|(index, _)| index)
            .collect()
    }

    fn is_group(&self, id: &str) -> bool {
        self.layers
            .iter()
            .any(|layer| layer.id == id && layer.kind == LayerKind::Group)
    }

    fn creates_cycle(&self, id: &str, parent_id: &str) -> bool {
        let mut cursor = parent_id.to_string();
        for _ in 0..64 {
            if cursor.is_empty() {
                return false;
            }
            if cursor == id {
                return true;
            }
            let Some(layer) = self.layers.iter().find(|layer| layer.id == cursor) else {
                return false;
            };
            cursor = layer.parent_id.clone();
        }
        true
    }

    /// Pulls `id` out and inserts it at `index` among `parent_id`'s remaining children.
    fn place(&mut self, id: &str, parent_id: &str, index: usize) {
        let active_id = self.layers[self.active].id.clone();
        let Some(current) = self.index_of(id) else {
            return;
        };
        let mut layer = self.layers.remove(current);
        layer.parent_id = parent_id.to_string();
        let siblings = self.sibling_indexes(parent_id);
        let at = if siblings.is_empty() {
            self.layers.len()
        } else if index >= siblings.len() {
            siblings[siblings.len() - 1] + 1
        } else {
            siblings[index]
        };
        self.layers.insert(at, layer);
        self.active = self.index_of(&active_id).unwrap_or(0);
    }

    fn blend_children(&self, dst: &mut [u8], parent_id: &str, depth: u8, for_export: bool) {
        if depth > 32 {
            return;
        }
        let width = self.width;
        let height = self.height;
        let count = (width as usize) * (height as usize);
        let siblings: Vec<&Layer> = self
            .layers
            .iter()
            .filter(|layer| layer.parent_id == parent_id)
            .collect();
        let mut clip_base_alpha: Option<Vec<u8>> = None;
        for (pos, layer) in siblings.iter().enumerate() {
            let next_clips = siblings.get(pos + 1).is_some_and(|next| next.clipping);
            if !layer.clipping {
                if !layer.visible || layer.opacity <= 0.0 || (for_export && layer.exclude_from_export) {
                    clip_base_alpha = if next_clips { Some(vec![0; count]) } else { None };
                    continue;
                }
                let src = if layer.kind == LayerKind::Group {
                    let mut child = vec![0; count * 4];
                    self.blend_children(&mut child, &layer.id, depth + 1, for_export);
                    child
                } else {
                    masked_pixels(layer, width, height)
                };
                if next_clips {
                    let op_u8 = (layer.opacity.clamp(0.0, 1.0) * 255.0).round() as u32;
                    let mut base_a = vec![0u8; count];
                    for i in 0..count {
                        base_a[i] = (u32::from(src[i * 4 + 3]) * op_u8 / 255) as u8;
                    }
                    clip_base_alpha = Some(base_a);
                } else {
                    clip_base_alpha = None;
                }
                blend_buffer(dst, &src, width, height, layer.opacity, layer.blend);
            } else {
                if !layer.visible || layer.opacity <= 0.0 || (for_export && layer.exclude_from_export) {
                    continue;
                }
                let mut src = if layer.kind == LayerKind::Group {
                    let mut child = vec![0; count * 4];
                    self.blend_children(&mut child, &layer.id, depth + 1, for_export);
                    child
                } else {
                    masked_pixels(layer, width, height)
                };
                if let Some(base_a) = clip_base_alpha.as_ref() {
                    for i in 0..count {
                        src[i * 4 + 3] = (u32::from(src[i * 4 + 3]) * u32::from(base_a[i]) / 255) as u8;
                    }
                }
                blend_buffer(dst, &src, width, height, layer.opacity, layer.blend);
            }
        }
    }

    /// Blends the visible children of `parent_id` into `dst` for the document rectangle at `ox`, `oy`.
    fn blend_children_rect(&self, dst: &mut [u8], parent_id: &str, depth: u8, ox: u32, oy: u32, width: u32, height: u32) {
        if depth > 32 {
            return;
        }
        let rect_count = (width as usize) * (height as usize);
        let siblings: Vec<&Layer> = self
            .layers
            .iter()
            .filter(|layer| layer.parent_id == parent_id)
            .collect();
        let mut clip_base_alpha: Option<Vec<u8>> = None;
        for (pos, layer) in siblings.iter().enumerate() {
            let next_clips = siblings.get(pos + 1).is_some_and(|next| next.clipping);
            if !layer.clipping {
                if !layer.visible || layer.opacity <= 0.0 {
                    clip_base_alpha = if next_clips { Some(vec![0; rect_count]) } else { None };
                    continue;
                }
                if layer.kind == LayerKind::Group {
                    let mut child = vec![0; rect_count * 4];
                    self.blend_children_rect(&mut child, &layer.id, depth + 1, ox, oy, width, height);
                    if next_clips {
                        let op_u8 = (layer.opacity.clamp(0.0, 1.0) * 255.0).round() as u32;
                        let mut base_a = vec![0u8; rect_count];
                        for i in 0..rect_count {
                            base_a[i] = (u32::from(child[i * 4 + 3]) * op_u8 / 255) as u8;
                        }
                        clip_base_alpha = Some(base_a);
                    } else {
                        clip_base_alpha = None;
                    }
                    blend_buffer(dst, &child, width, height, layer.opacity, layer.blend);
                } else {
                    if next_clips {
                        clip_base_alpha = Some(extract_layer_rect_alpha(
                            layer,
                            self.width,
                            self.height,
                            ox,
                            oy,
                            width,
                            height,
                        ));
                    } else {
                        clip_base_alpha = None;
                    }
                    blend_layer_rect(dst, layer, self.width, self.height, ox, oy, width, height, None);
                }
            } else {
                if !layer.visible || layer.opacity <= 0.0 {
                    continue;
                }
                if layer.kind == LayerKind::Group {
                    let mut child = vec![0; rect_count * 4];
                    self.blend_children_rect(&mut child, &layer.id, depth + 1, ox, oy, width, height);
                    if let Some(base_a) = clip_base_alpha.as_ref() {
                        for i in 0..rect_count {
                            child[i * 4 + 3] = (u32::from(child[i * 4 + 3]) * u32::from(base_a[i]) / 255) as u8;
                        }
                    }
                    blend_buffer(dst, &child, width, height, layer.opacity, layer.blend);
                } else {
                    blend_layer_rect(
                        dst,
                        layer,
                        self.width,
                        self.height,
                        ox,
                        oy,
                        width,
                        height,
                        clip_base_alpha.as_deref(),
                    );
                }
            }
        }
    }

    fn index_of(&self, id: &str) -> Option<usize> {
        self.layers.iter().position(|layer| layer.id == id)
    }

    /// Applies a metadata edit and records the previous stack when it changes something.
    fn set_flag(&mut self, id: &str, label: &str, edit: impl FnOnce(&mut Layer) -> bool) -> bool {
        let Some(index) = self.index_of(id) else {
            return false;
        };
        let mut draft = self.layers[index].clone();
        if !edit(&mut draft) {
            return false;
        }
        self.push_structure(label);
        self.layers[index] = draft;
        true
    }

    /// Clears redo and moves `current_rev` to a newly allocated forward revision,
    /// returning the revision before this edit.
    fn advance_forward_rev(&mut self) -> u64 {
        self.redo.clear();
        let before = self.current_rev;
        let next = self.next_rev.max(before.saturating_add(1));
        self.current_rev = next;
        self.next_rev = next.saturating_add(1);
        before
    }

    /// Records the layer stack under a short undo name (zero pixel copies via CoW `Arc`).
    pub(crate) fn push_structure(&mut self, label: &str) {
        self.flush_cels();
        let before_rev = self.advance_forward_rev();
        let snapshot = self.layers.clone();
        let active = self.active;
        let animation = self.animation.clone();
        let plugin_data = self.plugin_data.clone();
        self.push_undo(UndoStep::Structure {
            layers: snapshot,
            active,
            before_rev,
            label: label.to_string(),
            animation,
            plugin_data,
        });
    }

    /// Name of the edit that the next undo would reverse.
    pub fn peek_undo_label(&self) -> Option<&str> {
        let label = match self.undo.last()? {
            UndoStep::Tiles { label, .. }
            | UndoStep::Pixels { label, .. }
            | UndoStep::Structure { label, .. }
            | UndoStep::Selection { label, .. } => label.as_str(),
        };
        if label.is_empty() { None } else { Some(label) }
    }

    /// Bytes the newest undo step exclusively owns on the heap.
    pub fn undo_step_bytes(&self) -> usize {
        match self.undo.last() {
            Some(UndoStep::Tiles { rgba, mask, .. }) => {
                rgba.as_ref().map_or(0, SparseRgbaPatch::heap_bytes)
                    + mask.as_ref().map_or(0, SparseA8Patch::heap_bytes)
            }
            Some(UndoStep::Pixels { before, before_mask, .. }) => {
                before.len() + before_mask.as_ref().map_or(0, |mask| mask.len())
            }
            Some(UndoStep::Structure { layers, .. }) => layers
                .iter()
                .map(|layer| {
                    let px = if Arc::strong_count(&layer.pixels) == 1 {
                        layer.pixels.len()
                    } else {
                        0
                    };
                    let mk = layer.mask.as_ref().map_or(0, |m| {
                        if Arc::strong_count(m) == 1 { m.len() } else { 0 }
                    });
                    px + mk
                })
                .sum(),
            Some(UndoStep::Selection { before, .. }) => before.as_ref().map_or(0, |mask| {
                if Arc::strong_count(mask) == 1 {
                    mask.len()
                } else {
                    0
                }
            }),
            None => 0,
        }
    }

    /// Region the newest undo step covers, when it is a pixel/tile step.
    pub fn undo_step_rect(&self) -> Option<(u32, u32, u32, u32)> {
        match self.undo.last() {
            Some(UndoStep::Tiles { rect, .. }) | Some(UndoStep::Pixels { rect, .. }) => {
                Some((rect.x, rect.y, rect.width, rect.height))
            }
            _ => None,
        }
    }

    /// Heap bytes held by one undo or redo step, counting a shared buffer once.
    fn step_heap_bytes(step: &UndoStep, seen: &mut std::collections::HashSet<usize>) -> usize {
        match step {
            UndoStep::Tiles { rgba, mask, .. } => {
                rgba.as_ref().map_or(0, SparseRgbaPatch::heap_bytes)
                    + mask.as_ref().map_or(0, SparseA8Patch::heap_bytes)
            }
            UndoStep::Pixels { before, before_mask, .. } => {
                before.len() + before_mask.as_ref().map_or(0, Vec::len)
            }
            UndoStep::Structure { layers, .. } => layers
                .iter()
                .map(|layer| {
                    let px = Arc::as_ptr(&layer.pixels) as usize;
                    let pixel_bytes = if seen.insert(px) { layer.pixels.len() } else { 0 };
                    let mask_bytes = layer.mask.as_ref().map_or(0, |mask| {
                        let key = Arc::as_ptr(mask) as usize;
                        if seen.insert(key) { mask.len() } else { 0 }
                    });
                    pixel_bytes + mask_bytes
                })
                .sum(),
            UndoStep::Selection { before, .. } => before.as_ref().map_or(0, |mask| {
                let key = Arc::as_ptr(mask) as usize;
                if seen.insert(key) { mask.len() } else { 0 }
            }),
        }
    }

    /// Bytes currently retained by the undo and redo stacks.
    fn history_heap_bytes(&self) -> usize {
        let mut seen = std::collections::HashSet::new();
        self.undo
            .iter()
            .chain(self.redo.iter())
            .map(|step| Self::step_heap_bytes(step, &mut seen))
            .sum()
    }

    /// Moves evicted oldest undo steps into `pending_spill` instead of discarding them.
    /// Redo steps remain bounded only by `MAX_UNDO_BYTES` after undo has been spilled.
    fn trim_history(&mut self) {
        while self.undo.len() > MAX_UNDO {
            let evicted = self.undo.remove(0);
            self.pending_spill.push(evicted);
        }
        while self.history_heap_bytes() > MAX_UNDO_BYTES && self.undo.len() > 1 {
            let evicted = self.undo.remove(0);
            self.pending_spill.push(evicted);
        }
        while self.history_heap_bytes() > MAX_UNDO_BYTES && !self.redo.is_empty() {
            self.redo.remove(0);
        }
    }

    /// Number of undo steps waiting to be spilled to cold storage.
    pub fn pending_spill_len(&self) -> usize {
        self.pending_spill.len()
    }

    /// Total undo depth across hot RAM (`undo`), pending spill queue, and cold chunks.
    pub fn total_undo_depth(&self) -> usize {
        let cold: usize = self.spilled_chunks.iter().map(|c| c.step_count as usize).sum();
        self.undo.len() + self.pending_spill.len() + cold
    }

    /// Number of durably spilled cold undo chunks registered on this document.
    pub fn spilled_chunk_count(&self) -> usize {
        self.spilled_chunks.len()
    }

    /// Chunk id to fetch and prepend when hot RAM undo drops to or below the low watermark.
    pub fn needs_spill_load(&self) -> Option<u32> {
        if self.pending_spill.is_empty()
            && self.undo.len() <= SPILL_LOW_WATERMARK
        {
            return self.spilled_chunks.last().map(|c| c.chunk_id);
        }
        None
    }

    /// Encodes up to `max_steps` oldest steps from `pending_spill` as an immutable `HCPU` v1 chunk.
    /// Steps stay in `pending_spill` until [`confirm_spill_chunk`](Self::confirm_spill_chunk) succeeds,
    /// so a disk-full error never loses history.
    pub fn peek_spill_chunk(&self, max_steps: usize) -> Option<(SpillChunkMeta, Vec<u8>)> {
        if self.pending_spill.is_empty() || max_steps == 0 {
            return None;
        }
        let take = self.pending_spill.len().min(max_steps);
        let slice = &self.pending_spill[..take];
        let chunk_id = self.next_spill_id;
        let first_rev = slice.first().map_or(0, UndoStep::before_rev);
        let last_rev = slice.last().map_or(0, UndoStep::before_rev);
        let meta = SpillChunkMeta {
            chunk_id,
            step_count: take as u32,
            first_rev,
            last_rev,
        };
        let bytes = crate::persist::encode_spill_chunk(self.width, self.height, chunk_id, slice);
        Some((meta, bytes))
    }

    /// Commits a durably written cold chunk and drains its steps from `pending_spill`.
    pub fn confirm_spill_chunk(&mut self, meta: SpillChunkMeta) -> bool {
        let count = meta.step_count as usize;
        if count == 0 || count > self.pending_spill.len() || meta.chunk_id != self.next_spill_id {
            return false;
        }
        self.pending_spill.drain(..count);
        self.spilled_chunks.push(meta);
        self.next_spill_id = self.next_spill_id.saturating_add(1);
        true
    }

    /// Restores the newest cold chunk back to the bottom of `self.undo`.
    pub fn restore_spill_chunk(&mut self, chunk_id: u32, bytes: &[u8]) -> Result<(), &'static str> {
        let Some(last_meta) = self.spilled_chunks.last() else {
            return Err("no spilled chunk");
        };
        if last_meta.chunk_id != chunk_id {
            return Err("spill chunk order mismatch");
        }
        let (doc_w, doc_h, decoded_id, mut steps) = crate::persist::decode_spill_chunk(bytes)?;
        if doc_w != self.width || doc_h != self.height || decoded_id != chunk_id {
            return Err("spill chunk header mismatch");
        }
        self.spilled_chunks.pop();
        steps.append(&mut self.undo);
        self.undo = steps;
        Ok(())
    }

    /// Pushes one undo step, compacts tiles that left the hot window, and enforces the caps.
    fn push_undo(&mut self, step: UndoStep) {
        if self.plugin_txn_suppress {
            return;
        }
        self.undo.push(step);
        if self.undo.len() > HOT_UNDO_WINDOW {
            let cold_idx = self.undo.len() - 1 - HOT_UNDO_WINDOW;
            self.undo[cold_idx].compact();
        }
        self.trim_history();
    }

    /// Records the current selection so the next change can be undone.
    fn push_selection_undo(&mut self, label: &str) {
        let before_rev = self.advance_forward_rev();
        let before = self.selection.clone();
        self.push_undo(UndoStep::Selection {
            before,
            before_rev,
            label: label.to_string(),
        });
    }

    /// Reads one pre-stroke RGBA pixel from either sparse tile backups or full snapshot.
    fn stroke_base_rgba_at(&self, live: &StrokeBase, x: u32, y: u32) -> Option<[u8; 4]> {
        if live.sparse {
            let tx = x / UNDO_TILE;
            let ty = y / UNDO_TILE;
            let tile = live.backup_tiles.get(&(tx, ty))?;
            let x0 = tx * UNDO_TILE;
            let y0 = ty * UNDO_TILE;
            let tw = (self.width - x0).min(UNDO_TILE) as usize;
            let lx = (x - x0) as usize;
            let ly = (y - y0) as usize;
            let off = (ly * tw + lx) * 4;
            if off + 4 <= tile.len() {
                return Some([tile[off], tile[off + 1], tile[off + 2], tile[off + 3]]);
            }
            return None;
        }
        let base = live.pixels.as_ref()?;
        let at = ((y * self.width + x) * 4) as usize;
        if at + 4 <= base.len() {
            Some([base[at], base[at + 1], base[at + 2], base[at + 3]])
        } else {
            None
        }
    }

    /// Reads one pre-stroke A8 mask byte from either sparse tile backups or full snapshot.
    fn stroke_base_mask_at(&self, live: &StrokeBase, x: u32, y: u32) -> Option<u8> {
        if live.sparse {
            let tx = x / UNDO_TILE;
            let ty = y / UNDO_TILE;
            let tile = live.backup_mask_tiles.get(&(tx, ty))?;
            let x0 = tx * UNDO_TILE;
            let y0 = ty * UNDO_TILE;
            let tw = (self.width - x0).min(UNDO_TILE) as usize;
            let lx = (x - x0) as usize;
            let ly = (y - y0) as usize;
            return tile.get(ly * tw + lx).copied();
        }
        let base = live.mask.as_ref()?;
        let at = (y * self.width + x) as usize;
        base.get(at).copied()
    }

    /// After a paint callback, restores pixels outside the selection from the stroke base.
    /// `bounds` is an inclusive-start exclusive-end walk; `None` scans every pixel.
    fn clip_layer_to_selection(&mut self, index: usize, bounds: Option<(u32, u32, u32, u32)>) {
        let Some(sel) = self.selection.as_ref() else {
            return;
        };
        let Some(live) = self.live.as_ref() else {
            return;
        };
        if live.index != index {
            return;
        }
        let (x0, y0, x1, y1) = clip_span(bounds, self.width, self.height);
        let width = self.width;
        let sel = Arc::clone(sel);
        let mut pixels = std::mem::replace(&mut self.layers[index].pixels, Arc::new(Vec::new()));
        {
            let dst = Arc::make_mut(&mut pixels);
            for y in y0..y1 {
                for x in x0..x1 {
                    let i = (y * width + x) as usize;
                    if i >= sel.len() {
                        continue;
                    }
                    let coverage = sel[i];
                    if coverage == 255 {
                        continue;
                    }
                    let at = i * 4;
                    if at + 4 > dst.len() {
                        continue;
                    }
                    let Some(base_px) = self.stroke_base_rgba_at(live, x, y) else {
                        continue;
                    };
                    if coverage == 0 {
                        dst[at..at + 4].copy_from_slice(&base_px);
                        continue;
                    }
                    for channel in 0..4 {
                        let from = base_px[channel] as u32;
                        let to = dst[at + channel] as u32;
                        dst[at + channel] =
                            ((from * (255 - coverage as u32) + to * coverage as u32) / 255) as u8;
                    }
                }
            }
        }
        self.layers[index].pixels = pixels;
    }

    /// When the open layer has `alpha_lock`, preserves each pixel's pre-stroke alpha.
    fn enforce_alpha_lock(&mut self, index: usize, bounds: Option<(u32, u32, u32, u32)>) {
        if !self.layers[index].alpha_lock || self.writes_mask() {
            return;
        }
        let Some(live) = self.live.as_ref() else {
            return;
        };
        if live.index != index {
            return;
        }
        let (x0, y0, x1, y1) = clip_span(bounds, self.width, self.height);
        let width = self.width;
        let mut pixels = std::mem::replace(&mut self.layers[index].pixels, Arc::new(Vec::new()));
        {
            let dst = Arc::make_mut(&mut pixels);
            for y in y0..y1 {
                for x in x0..x1 {
                    let at = ((y * width + x) * 4) as usize;
                    if at + 4 > dst.len() {
                        continue;
                    }
                    let Some(base_px) = self.stroke_base_rgba_at(live, x, y) else {
                        continue;
                    };
                    let orig_a = base_px[3];
                    if orig_a == 0 {
                        dst[at..at + 4].fill(0);
                    } else {
                        dst[at + 3] = orig_a;
                    }
                }
            }
        }
        self.layers[index].pixels = pixels;
    }

    /// After a mask paint callback, restores mask bytes outside the selection.
    fn clip_layer_mask_to_selection(&mut self, index: usize, bounds: Option<(u32, u32, u32, u32)>) {
        let Some(sel) = self.selection.as_ref() else {
            return;
        };
        let Some(live) = self.live.as_ref() else {
            return;
        };
        if live.index != index {
            return;
        }
        let sel = Arc::clone(sel);
        let Some(mut mask_arc) = self.layers[index].mask.take() else {
            return;
        };
        let (x0, y0, x1, y1) = clip_span(bounds, self.width, self.height);
        let width = self.width;
        {
            let mask = Arc::make_mut(&mut mask_arc);
            for y in y0..y1 {
                for x in x0..x1 {
                    let i = (y * width + x) as usize;
                    if i >= sel.len() || i >= mask.len() {
                        continue;
                    }
                    let coverage = sel[i];
                    if coverage == 255 {
                        continue;
                    }
                    let Some(base_m) = self.stroke_base_mask_at(live, x, y) else {
                        continue;
                    };
                    if coverage == 0 {
                        mask[i] = base_m;
                        continue;
                    }
                    let from = base_m as u32;
                    let to = mask[i] as u32;
                    mask[i] = ((from * (255 - coverage as u32) + to * coverage as u32) / 255) as u8;
                }
            }
        }
        self.layers[index].mask = Some(mask_arc);
    }

    fn apply_inverse(&mut self, step: UndoStep, into_redo: bool) -> UndoOutcome {
        let kind = match &step {
            UndoStep::Tiles { .. } | UndoStep::Pixels { .. } => UndoKind::Pixels,
            UndoStep::Structure { .. } => UndoKind::Structure,
            UndoStep::Selection { .. } => UndoKind::Structure,
        };
        let full_doc = Some((0, 0, self.width, self.height));
        let prev_current_rev = self.current_rev;
        let target_rev = step.before_rev();
        let dirty: Option<(u32, u32, u32, u32)>;
        let inverse = match step {
            UndoStep::Tiles {
                index,
                rect,
                mut rgba,
                mut mask,
                label,
                frame,
                owned_before,
                ..
            } => {
                let width = self.width;
                let height = self.height;
                self.flush_cels();
                let owned_now = self.layers.get(index).is_some_and(|layer| {
                    !layer.animated || layer.cels.contains_key(&frame) || (layer.owns_current && self.animation.as_ref().is_some_and(|anim| anim.current == frame))
                });
                let cross_frame_or_ownership = self
                    .animation
                    .as_ref()
                    .is_some_and(|anim| anim.current != frame || owned_before != owned_now);
                dirty = if cross_frame_or_ownership {
                    full_doc
                } else if rect.width > 0 && rect.height > 0 {
                    Some((rect.x, rect.y, rect.width, rect.height))
                } else {
                    None
                };
                if self.animation.is_some() {
                    if let Some(layer) = self.layers.get_mut(index) {
                        if layer.animated {
                            if let Some(pixels) = layer.cels.get(&frame) {
                                layer.pixels = Arc::clone(pixels);
                            }
                        }
                    }
                }
                let layer = &mut self.layers[index];
                if let Some(ref mut patch) = rgba {
                    patch.swap_with_layer(
                        Arc::make_mut(&mut layer.pixels).as_mut_slice(),
                        width,
                        height,
                    );
                }
                if let (Some(layer_mask), Some(ref mut mask_patch)) =
                    (layer.mask.as_mut(), mask.as_mut())
                {
                    mask_patch.swap_with_mask(
                        Arc::make_mut(layer_mask).as_mut_slice(),
                        width,
                        height,
                    );
                }
                self.restore_cel_ownership(index, frame, owned_before);
                UndoStep::Tiles {
                    index,
                    rect,
                    rgba,
                    mask,
                    before_rev: prev_current_rev,
                    label,
                    frame,
                    owned_before: owned_now,
                }
            }
            UndoStep::Pixels {
                index,
                rect,
                before,
                before_mask,
                label,
                frame,
                owned_before,
                ..
            } => {
                let width = self.width;
                let owned_now = self
                    .layers
                    .get(index)
                    .is_some_and(|layer| !layer.animated || layer.owns_current);
                let cross_frame_or_ownership = self
                    .animation
                    .as_ref()
                    .is_some_and(|anim| anim.current != frame || owned_before != owned_now);
                dirty = if cross_frame_or_ownership {
                    full_doc
                } else if rect.width > 0 && rect.height > 0 {
                    Some((rect.x, rect.y, rect.width, rect.height))
                } else {
                    None
                };
                let layer = &mut self.layers[index];
                let mut saved_pixels = before;
                swap_rect(
                    Arc::make_mut(&mut layer.pixels).as_mut_slice(),
                    width,
                    rect,
                    &mut saved_pixels,
                );
                let mut saved_mask = before_mask;
                if let (Some(mask_arc), Some(saved)) = (layer.mask.as_mut(), saved_mask.as_mut()) {
                    swap_mask_rect(Arc::make_mut(mask_arc).as_mut_slice(), width, rect, saved);
                }
                self.restore_cel_ownership(index, frame, owned_before);
                UndoStep::Pixels {
                    index,
                    rect,
                    before: saved_pixels,
                    before_mask: saved_mask,
                    before_rev: prev_current_rev,
                    label,
                    frame,
                    owned_before: owned_now,
                }
            }
            UndoStep::Structure { layers, active, label, animation, plugin_data, .. } => {
                self.flush_cels();
                let old_layers = std::mem::replace(&mut self.layers, layers);
                let old_active = std::mem::replace(&mut self.active, active);
                let old_animation = std::mem::replace(&mut self.animation, animation);
                let old_plugin_data = std::mem::replace(&mut self.plugin_data, plugin_data);
                self.load_frame_display();
                dirty = full_doc;
                UndoStep::Structure {
                    layers: old_layers,
                    active: old_active,
                    before_rev: prev_current_rev,
                    label,
                    animation: old_animation,
                    plugin_data: old_plugin_data,
                }
            }
            UndoStep::Selection { before, label, .. } => {
                let current = std::mem::replace(&mut self.selection, before);
                dirty = None;
                UndoStep::Selection {
                    before: current,
                    before_rev: prev_current_rev,
                    label,
                }
            }
        };
        self.current_rev = target_rev;
        if into_redo {
            self.redo.push(inverse);
        } else {
            self.push_undo(inverse);
        }
        UndoOutcome { kind, dirty }
    }
}

fn masked_pixels(layer: &Layer, width: u32, height: u32) -> Vec<u8> {
    let mut pixels = if layer.pixels.len() == (width * height * 4) as usize {
        layer.pixels.as_ref().clone()
    } else {
        vec![0; (width * height * 4) as usize]
    };
    if let Some(mask) = &layer.mask {
        let count = (width * height) as usize;
        for index in 0..count {
            let alpha = pixels[index * 4 + 3] as u32 * mask.get(index).copied().unwrap_or(255) as u32 / 255;
            pixels[index * 4 + 3] = alpha as u8;
        }
    }
    pixels
}

/// Extracts effective per-pixel alpha (including mask and opacity) for a clipping base rectangle.
fn extract_layer_rect_alpha(
    layer: &Layer,
    doc_w: u32,
    doc_h: u32,
    ox: u32,
    oy: u32,
    width: u32,
    height: u32,
) -> Vec<u8> {
    let opacity_u8 = (layer.opacity.clamp(0.0, 1.0) * 255.0).round() as u32;
    let mut out = vec![0u8; (width as usize) * (height as usize)];
    for row in 0..height {
        let sy = oy + row;
        if sy >= doc_h {
            break;
        }
        for col in 0..width {
            let sx = ox + col;
            if sx >= doc_w {
                break;
            }
            let src_at = ((sy * doc_w + sx) * 4) as usize;
            if src_at + 4 > layer.pixels.len() {
                continue;
            }
            let mut a = u32::from(layer.pixels[src_at + 3]);
            if let Some(mask) = &layer.mask {
                let mask_at = (sy * doc_w + sx) as usize;
                let cover = u32::from(mask.get(mask_at).copied().unwrap_or(255));
                a = a * cover / 255;
            }
            out[(row * width + col) as usize] = (a * opacity_u8 / 255) as u8;
        }
    }
    out
}

/// Blends the pixels of `layer` that fall inside the document rectangle onto `dst`.
#[allow(clippy::too_many_arguments)]
fn blend_layer_rect(
    dst: &mut [u8],
    layer: &Layer,
    doc_w: u32,
    doc_h: u32,
    ox: u32,
    oy: u32,
    width: u32,
    height: u32,
    clip_alpha: Option<&[u8]>,
) {
    let opacity_u8 = (layer.opacity.clamp(0.0, 1.0) * 255.0).round() as u32;
    for row in 0..height {
        let sy = oy + row;
        if sy >= doc_h {
            break;
        }
        for col in 0..width {
            let sx = ox + col;
            if sx >= doc_w {
                break;
            }
            let src_at = ((sy * doc_w + sx) * 4) as usize;
            if src_at + 4 > layer.pixels.len() {
                continue;
            }
            let mut pixel = [
                layer.pixels[src_at],
                layer.pixels[src_at + 1],
                layer.pixels[src_at + 2],
                layer.pixels[src_at + 3],
            ];
            if let Some(mask) = &layer.mask {
                let mask_at = (sy * doc_w + sx) as usize;
                let cover = mask.get(mask_at).copied().unwrap_or(255) as u32;
                pixel[3] = (pixel[3] as u32 * cover / 255) as u8;
            }
            let rect_idx = (row * width + col) as usize;
            if let Some(base_a) = clip_alpha {
                let clip_cov = u32::from(base_a.get(rect_idx).copied().unwrap_or(0));
                pixel[3] = (u32::from(pixel[3]) * clip_cov / 255) as u8;
            }
            let dst_at = rect_idx * 4;
            blend_pixel(&mut dst[dst_at..dst_at + 4], pixel, opacity_u8, layer.blend);
        }
    }
}

fn blend_buffer(dst: &mut [u8], src: &[u8], width: u32, height: u32, opacity: f32, mode: BlendMode) {
    let opacity_u8 = (opacity.clamp(0.0, 1.0) * 255.0).round() as u32;
    let count = (width * height) as usize;
    for index in 0..count {
        let at = index * 4;
        let pixel = [src[at], src[at + 1], src[at + 2], src[at + 3]];
        blend_pixel(&mut dst[at..at + 4], pixel, opacity_u8, mode);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn doc() -> Document {
        Document::new(4, 4, [255, 255, 255, 255]).unwrap()
    }

    #[test]
    fn plugin_transaction_is_one_undo_and_rolls_back() {
        let mut document = doc();
        document.begin_plugin_transaction("Hello");
        document.add_layer("Hello");
        assert!(document.set_plugin_data_json(r#"{"org.example.hello":{"n":1}}"#));
        document.commit_plugin_transaction();
        assert_eq!(document.layers().len(), 2);
        assert_eq!(document.undo_depth(), 1);
        document.undo();
        assert_eq!(document.layers().len(), 1);
        assert_eq!(document.plugin_data_json(), "{}");

        document.begin_plugin_transaction("Hello");
        document.add_layer("Temp");
        document.rollback_plugin_transaction();
        assert_eq!(document.layers().len(), 1);
        assert_eq!(document.undo_depth(), 0);
    }

    #[test]
    fn add_layer_undo_restores_the_previous_stack() {
        let mut document = doc();
        let first = document.active_id().to_string();
        let second = document.add_layer("线稿");
        assert_eq!(document.layers().len(), 2);
        assert_eq!(document.undo(), Some(UndoKind::Structure));
        assert_eq!(document.layers().len(), 1);
        assert_eq!(document.active_id(), first);
        assert_eq!(document.redo(), Some(UndoKind::Structure));
        assert_eq!(document.active_id(), second);
    }

    #[test]
    fn composite_rect_matches_the_same_window_of_the_full_frame() {
        let mut document = doc();
        let bottom = document.active_id().to_string();
        document.poke(&bottom, 1, 1, [255, 0, 0, 255]);
        let top = document.add_layer("上");
        document.poke(&top, 2, 1, [0, 0, 255, 255]);
        document.set_opacity(&top, 0.5);
        let full = document.composite();
        assert_eq!(document.composite_rect(0, 0, 4, 4), full.bytes);
        let window = document.composite_rect(1, 1, 2, 1);
        let left = ((1 * 4 + 1) * 4) as usize;
        assert_eq!(window, full.bytes[left..left + 8]);
        assert!(document.composite_rect(4, 0, 1, 1).is_empty());
    }

    /// Deep stroke runs (well past the old 24-step cap) undo all the way back to `rev = 0`.
    #[test]
    fn deep_undo_stack_undoes_all_the_way_to_initial_blank_canvas() {
        let mut document = doc();
        let id = document.active_id().to_string();
        for i in 0..120 {
            assert!(document.begin_stroke());
            document.poke(
                &id,
                (i % 4) as u32,
                ((i / 4) % 4) as u32,
                [u8::try_from((i % 250) + 1).unwrap(), 0, 0, 255],
            );
            assert!(document.end_stroke());
        }
        assert_eq!(document.current_rev(), 120);
        let mut undone = 0;
        while document.undo().is_some() {
            undone += 1;
        }
        assert_eq!(undone, 120);
        assert_eq!(document.current_rev(), 0);
        for y in 0..4 {
            for x in 0..4 {
                assert_eq!(document.layer_pixel(&id, x, y), Some([0, 0, 0, 0]));
            }
        }
    }

    /// Stroke-base borrow stays available while a stroke is open.
    #[test]
    fn stroke_base_pixels_match_layer_at_begin() {
        let mut document = doc();
        let id = document.active_id().to_string();
        document.poke(&id, 0, 0, [1, 2, 3, 255]);
        assert!(document.begin_stroke());
        let base = document.stroke_base_pixels().expect("open stroke");
        assert_eq!(&base[0..4], &[1, 2, 3, 255]);
        document.cancel_stroke();
        assert!(document.stroke_base_pixels().is_none());
    }

    #[test]
    fn source_over_scales_the_upper_alpha() {
        let mut document = doc();
        let bottom = document.active_id().to_string();
        document.poke(&bottom, 1, 1, [255, 0, 0, 255]);
        let top = document.add_layer("上");
        document.poke(&top, 1, 1, [0, 0, 255, 255]);
        document.set_opacity(&top, 0.5);
        let frame = document.composite();
        let pixel = &frame.bytes[((1 * 4 + 1) * 4) as usize..][..4];
        assert_eq!(pixel, &[127, 0, 128, 255]);
    }

    #[test]
    fn hidden_layer_is_absent_from_the_frame() {
        let mut document = doc();
        let id = document.active_id().to_string();
        document.poke(&id, 0, 0, [0, 255, 0, 255]);
        document.set_visible(&id, false);
        let frame = document.composite();
        assert_eq!(&frame.bytes[..4], &[255, 255, 255, 255]);
    }

    #[test]
    fn multiply_turns_red_over_cyan_into_black() {
        let mut document = Document::new(2, 2, [0, 255, 255, 255]).unwrap();
        let id = document.active_id().to_string();
        document.poke(&id, 0, 0, [255, 0, 0, 255]);
        assert!(document.set_blend(&id, "multiply"));
        let frame = document.composite();
        assert_eq!(&frame.bytes[..4], &[0, 0, 0, 255]);
        assert_eq!(&frame.bytes[4..8], &[0, 255, 255, 255]);
    }

    #[test]
    fn selection_modes_combine_and_undo_as_one_step() {
        let mut document = doc();
        let mut first = vec![0u8; 16];
        first[0] = 255;
        assert!(document.apply_selection(first, SelectionMode::Replace));
        assert_eq!(document.selection_mask().unwrap()[0], 255);

        let mut second = vec![0u8; 16];
        second[1] = 255;
        assert!(document.apply_selection(second, SelectionMode::Add));
        assert_eq!(document.selection_mask().unwrap()[0], 255);
        assert_eq!(document.selection_mask().unwrap()[1], 255);
        assert_eq!(document.peek_undo_label(), Some("加选"));

        let mut remove = vec![0u8; 16];
        remove[0] = 255;
        assert!(document.apply_selection(remove, SelectionMode::Subtract));
        assert_eq!(document.selection_mask().unwrap()[0], 0);
        assert_eq!(document.selection_mask().unwrap()[1], 255);

        assert!(document.invert_selection());
        assert_eq!(document.selection_mask().unwrap()[1], 0);
        assert_eq!(document.selection_mask().unwrap()[0], 255);

        assert!(document.undo().is_some());
        assert_eq!(document.selection_mask().unwrap()[1], 255);
        assert!(document.redo().is_some());
        assert_eq!(document.selection_mask().unwrap()[1], 0);
    }

    #[test]
    fn selection_outline_follows_the_mask_and_returns_after_redo() {
        let mut document = doc();
        let mut mask = vec![0u8; 16];
        mask[0] = 255;
        mask[1] = 255;
        mask[4] = 255;
        mask[5] = 255;
        assert!(document.replace_selection(mask));
        let outline = document.selection_outline().expect("outline");
        assert_eq!(outline.len(), 1);
        assert_eq!(outline[0], vec![(0.0, 0.0), (2.0, 0.0), (2.0, 2.0), (0.0, 2.0)]);
        assert!(document.undo().is_some());
        assert!(document.selection_outline().is_none());
        assert!(document.redo().is_some());
        assert!(document.selection_outline().is_some());
        assert!(document.invert_selection());
        let inverted = document.selection_outline().expect("inverted outline");
        assert!(inverted.len() >= 1);
    }

    #[test]
    fn select_all_and_empty_combine_results_are_reversible() {
        let mut document = doc();
        assert!(document.select_all());
        assert_eq!(document.selection_bounds(), Some((0, 0, 4, 4)));
        assert!(!document.select_all(), "a full selection is already selected");

        let none = vec![0u8; 16];
        assert!(!document.apply_selection(none.clone(), SelectionMode::Add));
        assert!(document.apply_selection(none, SelectionMode::Replace));
        assert!(document.selection_mask().is_none());

        assert!(!document.apply_selection(vec![255u8; 16], SelectionMode::Subtract));
        assert!(document.selection_mask().is_none());
        assert!(document.undo().is_some());
        assert_eq!(document.selection_bounds(), Some((0, 0, 4, 4)));
    }

    #[test]
    fn last_layer_cannot_be_deleted() {
        let mut document = doc();
        let id = document.active_id().to_string();
        assert!(!document.delete_layer(&id));
        assert_eq!(document.layers().len(), 1);
    }

    #[test]
    fn alpha_lock_keeps_transparent_pixels_empty_and_preserves_alpha() {
        let mut document = doc();
        let id = document.active_id().to_string();
        document.poke(&id, 1, 1, [200, 10, 10, 128]);
        assert!(document.set_alpha_lock(&id, true));
        assert!(document.begin_stroke());
        document.paint(|pixels, w, _| {
            let empty_at = 0;
            pixels[empty_at..empty_at + 4].copy_from_slice(&[0, 255, 0, 255]);
            let occupied_at = ((w + 1) * 4) as usize;
            pixels[occupied_at..occupied_at + 4].copy_from_slice(&[0, 255, 0, 255]);
        });
        assert!(document.end_stroke());
        assert_eq!(document.layer_pixel(&id, 0, 0), Some([0, 0, 0, 0]));
        assert_eq!(document.layer_pixel(&id, 1, 1), Some([0, 255, 0, 128]));
    }

    #[test]
    fn clipping_mask_clips_to_base_in_full_and_rect_composite_and_merge() {
        let mut document = doc();
        let base_id = document.active_id().to_string();
        document.poke(&base_id, 1, 1, [200, 200, 200, 255]);
        let top_id = document.add_layer("clip");
        assert!(document.set_clipping(&top_id, true));
        assert!(document.fill_layer(&top_id, [10, 20, 240, 255]));

        let full = document.composite();
        let rect = document.composite_rect(0, 0, 4, 4);
        assert_eq!(full.bytes, rect, "full and rect composite must match under clipping mask");
        // (0,0) has empty base -> stays white paper.
        assert_eq!(&full.bytes[0..4], &[255, 255, 255, 255]);
        // (1,1) has opaque base -> shows clipped blue layer.
        let at11 = ((4 + 1) * 4) as usize;
        assert_eq!(&full.bytes[at11..at11 + 4], &[10, 20, 240, 255]);

        // Merging down preserves clipped appearance identically.
        assert!(document.merge_down(&top_id));
        assert_eq!(document.composite().bytes, full.bytes);
    }

    #[test]
    fn merge_selected_folds_a_contiguous_run_into_the_lowest_layer() {
        let mut document = doc();
        let bottom = document.active_id().to_string();
        document.poke(&bottom, 0, 0, [255, 0, 0, 255]);
        let middle = document.add_layer("中");
        document.poke(&middle, 1, 0, [0, 255, 0, 255]);
        let top = document.add_layer("上");
        document.poke(&top, 2, 0, [0, 0, 255, 255]);
        let before = document.composite().bytes;
        let depth = document.undo_depth();

        assert!(document.merge_selected(&[top.clone(), bottom.clone(), middle.clone()]));
        assert_eq!(document.layers().len(), 1);
        assert_eq!(document.active_id(), bottom);
        assert_eq!(document.composite().bytes, before);
        assert_eq!(document.undo_depth(), depth + 1);

        assert!(document.undo().is_some());
        assert_eq!(document.layers().len(), 3);
        assert_eq!(document.composite().bytes, before);
    }

    #[test]
    fn merge_selected_refuses_a_gap_between_layers() {
        let mut document = doc();
        let bottom = document.active_id().to_string();
        let _middle = document.add_layer("中");
        let top = document.add_layer("上");
        let before = document.layers().len();
        assert!(!document.merge_selected(&[bottom, top]));
        assert_eq!(document.layers().len(), before);
    }

    #[test]
    fn duplicate_flip_invert_select_alpha_stamp_and_delete_hidden_work() {
        let mut document = doc();
        let id = document.active_id().to_string();
        document.poke(&id, 0, 0, [10, 20, 30, 255]);
        let dup = document.duplicate_layer(&id).expect("duplicate");
        assert_eq!(document.layer_pixel(&dup, 0, 0), Some([10, 20, 30, 255]));

        assert!(document.flip_layer(&dup, true));
        assert_eq!(document.layer_pixel(&dup, 3, 0), Some([10, 20, 30, 255]));
        assert_eq!(document.layer_pixel(&dup, 0, 0), Some([0, 0, 0, 0]));

        assert!(document.invert_layer(&dup));
        assert_eq!(document.layer_pixel(&dup, 3, 0), Some([245, 235, 225, 255]));

        assert!(document.select_layer_alpha(&dup));
        assert_eq!(document.selection_bounds(), Some((3, 0, 1, 1)));
        assert!(document.clear_selection());

        let stamped = document.stamp_visible().expect("stamp");
        assert_eq!(document.layer_pixel(&stamped, 0, 0), Some([10, 20, 30, 255]));
        assert_eq!(document.layer_pixel(&stamped, 3, 0), Some([245, 235, 225, 255]));

        assert!(document.set_visible(&dup, false));
        assert!(document.delete_hidden_layers());
        assert_eq!(document.layers().len(), 2);
    }

    #[test]
    fn opacity_preview_and_filter_preview_undo_cleanly() {
        let mut document = doc();
        let id = document.active_id().to_string();
        document.poke(&id, 1, 1, [200, 0, 0, 255]);

        // Opacity preview doesn't pollute undo; commit captures pre-preview value (1.0).
        assert!(document.set_opacity_preview(&id, 0.4));
        assert!(document.set_opacity(&id, 0.5));
        assert_eq!(document.layers()[0].opacity, 0.5);
        assert!(document.undo().is_some());
        assert_eq!(document.layers()[0].opacity, 1.0);

        // Filter preview cancel restores verbatim; commit records single pixel undo.
        assert!(document.begin_filter_preview(&id));
        assert!(document.update_filter_preview(FilterOp::Hsl {
            hue: 120.0,
            saturation: 0.0,
            lightness: 0.0,
        }));
        assert!(document.layer_pixel(&id, 1, 1).unwrap()[1] > 180);
        assert!(document.cancel_filter_preview());
        assert_eq!(document.layer_pixel(&id, 1, 1), Some([200, 0, 0, 255]));

        assert!(document.begin_filter_preview(&id));
        assert!(document.update_filter_preview(FilterOp::Hsl {
            hue: 120.0,
            saturation: 0.0,
            lightness: 0.0,
        }));
        assert!(document.commit_filter_preview("HSL 调整"));
        assert!(document.layer_pixel(&id, 1, 1).unwrap()[1] > 180);
        assert!(document.undo().is_some());
        assert_eq!(document.layer_pixel(&id, 1, 1), Some([200, 0, 0, 255]));
    }

    #[test]
    fn new_painting_starts_with_white_fill_and_selects_the_empty_layer() {
        let mut document = Document::new_painting(2, 2, [255, 255, 255]).unwrap();
        let layers = document.layers();
        assert_eq!(layers.len(), 2);
        assert_eq!(layers[0].name, "图层 1");
        assert_eq!(layers[1].name, "图层 2");
        assert_eq!(document.active_id(), layers[1].id);
        assert_eq!(document.paper()[3], 0);
        assert_eq!(&document.composite().bytes[0..4], &[255, 255, 255, 255]);
        assert!(document.undo().is_none());

        let white = layers[0].id.clone();
        assert!(document.set_visible(&white, false));
        assert_eq!(&document.composite().bytes[0..4], &[0, 0, 0, 0]);
        assert_eq!(document.composite_rect(0, 0, 2, 2)[3], 0);
    }

    #[test]
    fn selection_copy_leaves_pixels_and_cut_paste_round_trip() {
        let mut document = doc();
        let id = document.active_id().to_string();
        document.poke(&id, 1, 1, [200, 10, 10, 255]);
        document.poke(&id, 2, 1, [10, 200, 10, 255]);
        let mut mask = vec![0u8; 16];
        mask[1 * 4 + 1] = 255;
        mask[1 * 4 + 2] = 128;
        assert!(document.replace_selection(mask));

        assert!(document.copy_selection());
        assert_eq!(document.layer_pixel(&id, 1, 1), Some([200, 10, 10, 255]));
        assert_eq!(document.layer_pixel(&id, 2, 1), Some([10, 200, 10, 255]));
        assert!(document.has_selection_clipboard());

        assert!(document.cut_selection());
        assert_eq!(document.layer_pixel(&id, 1, 1), Some([0, 0, 0, 0]));
        assert_eq!(document.layer_pixel(&id, 2, 1).unwrap()[3], 127);
        assert!(document.has_selection());

        assert!(document.undo().is_some());
        assert_eq!(document.layer_pixel(&id, 1, 1), Some([200, 10, 10, 255]));
        assert!(document.has_selection_clipboard());

        assert!(document.cut_selection());
        assert!(document.paste_selection());
        assert_eq!(document.layer_pixel(&id, 1, 1), Some([200, 10, 10, 255]));
        let partial = document.layer_pixel(&id, 2, 1).unwrap();
        assert_eq!(partial[1], 200);
        assert!(partial[3] > 180);

        document.width = 8;
        assert!(!document.has_selection_clipboard());
        assert!(!document.paste_selection());
        document.width = 4;
    }
}
