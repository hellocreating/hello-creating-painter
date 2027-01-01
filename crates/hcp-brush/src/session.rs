// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

//! One open document plus the stroke the shell is currently dragging.
//!
//! `hcp-wasm` and `hcp-ffi` both call these methods. Brush and eraser dabs come
//! from hokusai into the open layer. Fill and shapes stay in this crate.
//!
//! Layering rule: hokusai is touched from `apply_brush_sample` only. Everything
//! above it here — when brush settings are applied, when atomics open, what a
//! dirty rect is, what a shape preview costs — is this crate's job.

use std::collections::HashMap;
use std::sync::Arc;

use hcp_document::{Document, EdgeMode, FilterOp, LayerView, SelectionMode};
use hokusai::{Brush, BrushState, TiledSurface};
use serde_json::{json, Value};

use crate::feel::{FeelConfig, StrokeFeel};
use crate::grain::{builtin_grain, GrainBinding, GrainMap};
use crate::medium::{MediumSample, StrokeMediumState};
use crate::mypaint_stroke::{apply_stroke_style, load_default_brush};
use crate::presets::{
    preset_default_wetness, preset_grain_spec, preset_taper_floor, willow_leaf_style,
};
use crate::willow::{self, LeafPoint};
use crate::selection::{mask_from_lasso, mask_from_rect, mask_from_wand, WAND_TOLERANCE};
use crate::surface::{DirtyRect, LayerTileSurface};
use crate::{
    flood_fill, paint_ellipse, paint_line, paint_linear_gradient, paint_polygon, paint_rect,
    paint_rotated_ellipse,
};

/// Which edge of a pointer gesture this sample is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Phase {
    Begin,
    Move,
    End,
    Cancel,
}

/// Tool carried with a pointer sample.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tool {
    Brush,
    Eraser,
    Fill,
    Line,
    Rect,
    Ellipse,
    Eyedropper,
    SelectRect,
    SelectLasso,
    SelectWand,
    Gradient,
}

impl Tool {
    /// Maps the integer both bindings send. Unknown codes fall back to the brush.
    pub fn from_code(code: u32, erase: bool) -> Self {
        match code {
            2 => Self::Fill,
            3 => Self::Line,
            4 => Self::Rect,
            5 => Self::Ellipse,
            6 => Self::Eyedropper,
            7 => Self::SelectRect,
            8 => Self::SelectLasso,
            9 => Self::SelectWand,
            10 => Self::Gradient,
            _ => {
                if erase {
                    Self::Eraser
                } else {
                    Self::Brush
                }
            }
        }
    }

    /// True for drag-preview tools that need a stroke base to repaint from.
    fn is_shape(self) -> bool {
        matches!(self, Self::Line | Self::Rect | Self::Ellipse | Self::Gradient)
    }
}

/// One normalized pointer sample plus the brush settings for that dab.
#[derive(Clone, Copy, Debug)]
pub struct Sample {
    pub phase: Phase,
    pub x: f32,
    pub y: f32,
    pub pressure: f32,
    pub diameter: f32,
    pub color: [u8; 4],
    /// Secondary color (gradient end). Ignored by tools that need one color.
    pub color2: [u8; 4],
    pub erase: bool,
    pub tool: Tool,
    pub filled: bool,
    /// Seconds since the previous sample. Begin often uses >5 so tracking resets.
    pub dtime: f64,
    /// Pen tilt in libmypaint's -1..1 range.
    pub xtilt: f32,
    pub ytilt: f32,
}

/// Brush settings as the shell last sent them. Re-applying these to the hokusai
/// brush reads 60+ settings, so it happens only when one of them changes.
///
/// `hokusai_erase` is deliberately never the user's eraser flag: hokusai blends
/// toward a transparent brush color, which is a no-op for an opaque eraser. Our
/// eraser and mask strokes instead read dab coverage off the tile alpha, so they
/// paint normally and the flush decides what to do with that coverage.
#[derive(Clone, Copy, Debug, PartialEq)]
struct BrushStyle {
    diameter: f32,
    color: [u8; 4],
    hokusai_erase: bool,
}

impl BrushStyle {
    /// Style of the first sample of a stroke.
    fn of(sample: &Sample) -> Self {
        Self {
            diameter: sample.diameter,
            color: sample.color,
            hokusai_erase: false,
        }
    }
}

/// The stroke currently being dragged.
struct StrokeRuntime {
    brush: Brush,
    /// Parsed built-in presets kept across switches so changing brush skips JSON parsing.
    preset_cache: HashMap<String, Brush>,
    brush_state: BrushState,
    surface: LayerTileSurface,
    /// Style last pushed into `brush`; `None` forces a re-apply.
    style: Option<BrushStyle>,
    /// Opaque base from the loaded `.myb`, before the shell's alpha scales it.
    opaque_base: f32,
    /// Preset dab densities before large-diameter capping.
    dabs_actual_base: f32,
    dabs_basic_base: f32,
    /// Preset anti-aliasing & radius curves before tiny-diameter clamping.
    aa_base: f32,
    radius_inputs_base: Vec<hokusai::InputMapping>,
    /// When set, replaces the preset hardness (soft vs hard eraser).
    hardness_override: Option<f32>,
    /// Union of every rectangle this stroke dirtied (for the undo rect).
    bounds: Option<DirtyRect>,
    /// Per-stroke feel pipeline (position smoothing, pressure smoothing, taper).
    feel: StrokeFeel,
    /// Feel sliders from the shell, before any preset taper floor is applied.
    user_feel: FeelConfig,
    /// Per-stroke dry/wet ink medium tracker.
    medium: StrokeMediumState,
    /// User dry/wet offset in `-1.0..=1.0` (`0.0` = preset default).
    user_wetness_offset: f32,
    /// Preset's base smudge setting so wet boosts stay lossless across strokes.
    smudge_base: f32,
    /// True once at least one dab landed on the open surface during this stroke.
    painted_any: bool,
    /// Active preset id (`classic/pen`, …) so custom grain overrides rebind live.
    active_preset_id: String,
    /// User/package-registered grain maps (`grain_id` or `"preset:<preset_id>"`).
    custom_grains: HashMap<String, Arc<GrainMap>>,
}

impl StrokeRuntime {
    /// Fresh runtime around the default `.myb` brush.
    fn new() -> Self {
        let brush = load_default_brush();
        let opaque_base = brush.get(hokusai::BrushSetting::Opaque).base_value;
        let dabs_actual_base = brush.get(hokusai::BrushSetting::DabsPerActualRadius).base_value;
        let dabs_basic_base = brush.get(hokusai::BrushSetting::DabsPerBasicRadius).base_value;
        let aa_base = brush.get(hokusai::BrushSetting::AntiAliasing).base_value;
        let smudge_base = brush.get(hokusai::BrushSetting::Smudge).base_value;
        let radius_inputs_base = brush.get(hokusai::BrushSetting::Radius).inputs.clone();
        let mut preset_cache = HashMap::new();
        preset_cache.insert("classic/pen".to_string(), brush.clone());
        Self {
            brush,
            preset_cache,
            brush_state: BrushState::default(),
            surface: LayerTileSurface::new(),
            style: None,
            opaque_base,
            dabs_actual_base,
            dabs_basic_base,
            aa_base,
            radius_inputs_base,
            hardness_override: None,
            bounds: None,
            feel: StrokeFeel::default(),
            user_feel: FeelConfig::default(),
            medium: StrokeMediumState::default(),
            user_wetness_offset: 0.0,
            smudge_base,
            painted_any: false,
            active_preset_id: "classic/pen".to_string(),
            custom_grains: HashMap::new(),
        }
    }

    /// Combined wetness in `-1.0..=1.0` from preset default plus user slider offset.
    fn effective_wetness(&self) -> f32 {
        (preset_default_wetness(&self.active_preset_id) + self.user_wetness_offset).clamp(-1.0, 1.0)
    }

    /// Resolves and applies the grain binding for `preset_id` (`"preset:<id>"` custom
    /// override takes priority, then built-in preset grain spec against `custom_grains`
    /// or `builtin_grain`). Dry medium (`wetness < 0`) attaches fallback charcoal paper
    /// tooth automatically when a preset has no built-in grain.
    fn bind_grain_for(&mut self, preset_id: &str) {
        let override_key = format!("preset:{preset_id}");
        if let Some(map) = self.custom_grains.get(&override_key) {
            self.surface.set_grain(Some(GrainBinding {
                map: map.clone(),
                scale: 1.0,
                strength: 0.60,
                dry_cutoff: 0.0,
            }));
            return;
        }
        if let Some((grain_id, scale, strength)) = preset_grain_spec(preset_id) {
            let map = self
                .custom_grains
                .get(grain_id)
                .cloned()
                .or_else(|| builtin_grain(grain_id));
            self.surface.set_grain(map.map(|map| GrainBinding {
                map,
                scale,
                strength,
                dry_cutoff: 0.0,
            }));
        } else if self.effective_wetness() < -0.01 {
            let dryness = -self.effective_wetness();
            let map = builtin_grain("rough-charcoal");
            self.surface.set_grain(map.map(|map| GrainBinding {
                map,
                scale: 0.90,
                strength: (0.45 + 0.45 * dryness).clamp(0.0, 1.0),
                dry_cutoff: 0.0,
            }));
        } else {
            self.surface.set_grain(None);
        }
    }

    /// Looks up a built-in preset in cache, parsing `.myb` JSON only on first use.
    fn load_cached(&mut self, id: &str) -> Option<Brush> {
        if let Some(cached) = self.preset_cache.get(id) {
            return Some(cached.clone());
        }
        let parsed = crate::presets::load_preset(id)?;
        self.preset_cache.insert(id.to_string(), parsed.clone());
        Some(parsed)
    }

    /// Swaps in a freshly loaded preset and forgets dab state from the previous one.
    fn install(&mut self, brush: Brush) {
        self.opaque_base = brush.get(hokusai::BrushSetting::Opaque).base_value;
        self.dabs_actual_base = brush.get(hokusai::BrushSetting::DabsPerActualRadius).base_value;
        self.dabs_basic_base = brush.get(hokusai::BrushSetting::DabsPerBasicRadius).base_value;
        self.aa_base = brush.get(hokusai::BrushSetting::AntiAliasing).base_value;
        self.smudge_base = brush.get(hokusai::BrushSetting::Smudge).base_value;
        self.radius_inputs_base = brush.get(hokusai::BrushSetting::Radius).inputs.clone();
        self.brush = brush;
        self.brush_state = BrushState::default();
        self.feel.reset();
        self.medium.reset();
        self.style = None;
        self.hardness_override = None;
    }

    /// Applies the sample's brush settings when they differ from the last dab.
    fn sync_style(&mut self, sample: &Sample) {
        let style = BrushStyle::of(sample);
        if self.style == Some(style) {
            return;
        }
        apply_stroke_style(
            &mut self.brush,
            style.diameter,
            style.color,
            self.opaque_base,
            self.hardness_override,
            self.dabs_actual_base,
            self.dabs_basic_base,
            self.aa_base,
            &self.radius_inputs_base,
        );
        self.style = Some(style);
    }

    /// Runs hokusai for one filtered pixel-space sample with the atomic batch already open.
    fn dab_px(
        &mut self,
        sample: &Sample,
        x: f32,
        y: f32,
        pressure: f32,
        dtime: f64,
        medium: MediumSample,
    ) {
        self.sync_style(sample);
        self.surface.set_grain_dry_cutoff(medium.dry_cutoff);
        self.surface.set_wet_edge(medium.wet_edge);
        let alpha = sample.color[3] as f32 / 255.0;
        self.brush.get_mut(hokusai::BrushSetting::Opaque).base_value =
            (self.opaque_base * alpha * medium.ink_gain).clamp(0.0, 2.0);
        if medium.smudge_boost > 0.001 {
            self.brush.get_mut(hokusai::BrushSetting::Smudge).base_value =
                (self.smudge_base + medium.smudge_boost).clamp(0.0, 0.95);
        } else {
            self.brush.get_mut(hokusai::BrushSetting::Smudge).base_value = self.smudge_base;
        }
        self.brush.stroke_to(
            &mut self.brush_state,
            &mut self.surface,
            x,
            y,
            pressure.clamp(0.0, 1.0),
            sample.xtilt,
            sample.ytilt,
            dtime,
        );
    }

    /// Notes dirty tiles touched since the last flush into the stroke bounds.
    fn absorb_dirty(&mut self) {
        if let Some(piece) = self.surface.dirty_bounds() {
            self.bounds = Some(match self.bounds {
                Some(existing) => existing.union(piece),
                None => piece,
            });
        }
    }
}

/// Rectangle of the stroke base saved before a shape preview repaints.
struct ShapeBase {
    rect: DirtyRect,
    pixels: Vec<u8>,
}

struct ShapeDrag {
    tool: Tool,
    start_x: f32,
    start_y: f32,
    diameter: f32,
    color: [u8; 4],
    color2: [u8; 4],
    erase: bool,
    filled: bool,
    /// View rotation (radians) captured at shape drag start so rectangles/ellipses align to screen axes.
    view_rotation: f32,
    /// Current geometric shape for live node editing after pen-up.
    geometry: Option<crate::quick_shape::QuickShape>,
    /// Previous preview rectangle plus the pixels it covered, so a move can
    /// undo exactly that rectangle instead of the whole layer.
    previous: Option<ShapeBase>,
    /// Union of every rectangle the drag painted (the undo hint).
    bounds: Option<DirtyRect>,
}

/// In-progress selection gesture (rect corner or lasso polyline).
struct SelectDrag {
    tool: Tool,
    start_x: f32,
    start_y: f32,
    points: Vec<(f32, f32)>,
}

/// A freehand stroke that has locked into a recognized quick shape.
struct QuickLive {
    /// Shape used as the drag base. Perfecting or editing replaces this.
    origin: crate::quick_shape::QuickShape,
    /// Last shape actually painted, used by the edit snapshot.
    current: crate::quick_shape::QuickShape,
    /// Pointer in document pixels when the shape locked.
    anchor: crate::quick_shape::QPoint,
    /// Latest drag pointer, so an angle-snap toggle can redraw without a new move.
    pointer: crate::quick_shape::QPoint,
    /// Style of the stroke being redrawn.
    sample: Sample,
    /// Seconds the freehand stroke took, spread across the redrawn path.
    duration: f64,
    /// True after the shape was perfected or edited, so replay does not reclassify.
    frozen: bool,
    /// Last angle-snap flag, reused when an edit redraws without a new pointer.
    snap_angle: bool,
    /// Last 15° magnet flag from a touch drag.
    magnet_15: bool,
}

/// The document a shell is painting. Only one stroke is open at a time.
pub struct Session {
    document: Document,
    last: Option<(f32, f32)>,
    shape: Option<ShapeDrag>,
    select: Option<SelectDrag>,
    picked: Option<[u8; 4]>,
    stroke: StrokeRuntime,
    /// True while the open document stroke runs through hokusai dabs.
    painting_brush: bool,
    /// Rectangles produced since the host last asked. Cleared by `take_dirty_rects`.
    reports: Vec<DirtyRect>,
    /// Per-channel colour distance shared by the fill bucket and the magic wand.
    tolerance: u8,
    /// When true, fill and magic wand sample the visible composite. Otherwise they sample the current layer.
    sample_all_layers: bool,
    /// How the next selection gesture combines with the current selection.
    selection_mode: SelectionMode,
    /// Raw brush/eraser samples of the open stroke, used when a hold asks for a shape.
    quick_samples: Vec<Sample>,
    /// Locked shape preview, if the current stroke has already recognized.
    quick_live: Option<QuickLive>,
    /// Union of pixels this open stroke has shown, kept after the host consumes dirty rects.
    quick_extent: Option<DirtyRect>,
    /// Smoothed path of an open willow region. Empty when the stroke is not a willow region.
    willow_path: Vec<LeafPoint>,
    /// Latest sample of the open willow stroke, used for color and erase mode.
    willow_sample: Option<Sample>,
    /// True while `stroke_many` is collecting willow samples for one redraw.
    willow_batch: bool,
    /// View rotation in radians (clockwise), so shape tools align with screen axes when canvas is rotated.
    view_rotation: f32,
    /// True when a geometric shape tool (`Line`, `Rect`, `Ellipse`) awaits post-lift node editing before committing.
    shape_edit_mode: bool,
    /// True while a finished shape-tool drag is held open awaiting node edits or commit.
    shape_editing: bool,
    /// True while a plugin tool has an open host stroke.
    plugin_stroke_open: bool,
    /// Diameter used by the open plugin stroke.
    plugin_diameter: f32,
    /// Foreground RGBA used by the open plugin stroke.
    plugin_color: [u8; 4],
    /// Background RGBA kept for gradient-capable samples.
    plugin_color2: [u8; 4],
    /// True when the open plugin stroke erases.
    plugin_erase: bool,
    /// Last plugin sample time in milliseconds.
    plugin_last_ms: f64,
}

impl Session {
    /// Switches the live `.myb`. Eraser ids only change hardness so the same
    /// tip can be hard or soft. Unknown ids leave the current brush in place.
    pub fn set_brush(&mut self, preset_id: &str) -> bool {
        match preset_id {
            "classic/eraser" => {
                self.stroke.hardness_override = Some(1.0);
                self.stroke.surface.set_grain(None);
                self.stroke.style = None;
                true
            }
            "classic/eraser-soft" => {
                self.stroke.hardness_override = Some(0.2);
                self.stroke.surface.set_grain(None);
                self.stroke.style = None;
                true
            }
            other => {
                let Some(brush) = self.stroke.load_cached(other) else {
                    return false;
                };
                self.stroke.install(brush);
                self.stroke.active_preset_id = other.to_string();
                self.stroke.bind_grain_for(other);
                self.apply_feel();
                true
            }
        }
    }

    /// Registers or replaces a seamless 8-bit PNG grain texture by `grain_id`
    /// (e.g. `"fine-paper"`, `"rough-charcoal"`, or `"preset:classic/pen"`).
    pub fn register_grain_png(&mut self, grain_id: &str, png_bytes: &[u8]) -> Result<(), String> {
        let key = grain_id.trim();
        if key.is_empty() || key.len() > 128 {
            return Err("纹理 ID 无效".to_string());
        }
        let map = Arc::new(GrainMap::from_png_bytes(png_bytes)?);
        self.stroke.custom_grains.insert(key.to_string(), map);
        let active = self.stroke.active_preset_id.clone();
        self.stroke.bind_grain_for(&active);
        Ok(())
    }

    /// Hardness base currently on the brush, after any eraser override.
    pub fn brush_hardness(&self) -> f32 {
        self.stroke.brush.get(hokusai::BrushSetting::Hardness).base_value
    }

    /// Updates stroke feel settings (position smoothing, pressure smoothing, taper).
    ///
    /// Leaf ribbons ignore these taper floors and shape both tips themselves.
    /// Switching brushes restores the sliders the shell last sent.
    pub fn set_feel(&mut self, config: FeelConfig) {
        self.stroke.user_feel = config.sanitized();
        self.apply_feel();
    }

    /// Sets the user's dry/wet ink medium offset (`-1.0` = dry flying-white, `0.0` = preset default, `+1.0` = wet rim).
    pub fn set_ink_wetness(&mut self, wetness: f32) {
        self.stroke.user_wetness_offset = if wetness.is_finite() {
            wetness.clamp(-1.0, 1.0)
        } else {
            0.0
        };
    }

    /// Applies the shell feel. A preset taper floor, if any, still raises the tips.
    fn apply_feel(&mut self) {
        let mut config = self.stroke.user_feel;
        if let Some((start, end)) = preset_taper_floor(&self.stroke.active_preset_id) {
            config.start_taper = config.start_taper.max(start);
            config.end_taper = config.end_taper.max(end);
        }
        self.stroke.feel.set_config(config);
    }

    /// Current stroke feel configuration.
    pub fn feel(&self) -> FeelConfig {
        self.stroke.feel.config()
    }

    /// Opens a blank document. `paper` is opaque RGB; alpha is forced to 255.
    pub fn open(width: u32, height: u32, paper: [u8; 3]) -> Result<Self, &'static str> {
        Self::from_document(Document::new(width, height, [paper[0], paper[1], paper[2], 255])?)
    }

    /// Opens a new painting: transparent paper, white fill, empty layer selected.
    pub fn open_painting(width: u32, height: u32, paper: [u8; 3]) -> Result<Self, &'static str> {
        Self::from_document(Document::new_painting(width, height, paper)?)
    }

    /// Opens a new animation: static background, animated paint layer, one frame.
    pub fn open_animation(width: u32, height: u32, paper: [u8; 3]) -> Result<Self, &'static str> {
        Self::from_document(Document::new_animation(width, height, paper)?)
    }

    /// Shared session shell around an already built document.
    fn from_document(document: Document) -> Result<Self, &'static str> {
        Ok(Self {
            document,
            last: None,
            shape: None,
            select: None,
            picked: None,
            stroke: StrokeRuntime::new(),
            painting_brush: false,
            reports: Vec::new(),
            tolerance: WAND_TOLERANCE,
            sample_all_layers: false,
            selection_mode: SelectionMode::Replace,
            quick_samples: Vec::new(),
            quick_live: None,
            quick_extent: None,
            willow_path: Vec::new(),
            willow_sample: None,
            willow_batch: false,
            view_rotation: 0.0,
            shape_edit_mode: false,
            shape_editing: false,
            plugin_stroke_open: false,
            plugin_diameter: 4.0,
            plugin_color: [20, 20, 20, 255],
            plugin_color2: [255, 255, 255, 255],
            plugin_erase: false,
            plugin_last_ms: 0.0,
        })
    }

    /// Sets the fill and magic-wand tolerance. Values outside 1..=255 are clamped.
    pub fn set_tolerance(&mut self, value: u8) {
        self.tolerance = value.clamp(1, 255);
    }

    /// Chooses the fill and magic-wand sample. `true` reads every visible layer; `false` reads the current layer.
    pub fn set_sample_all_layers(&mut self, all_layers: bool) {
        self.sample_all_layers = all_layers;
    }

    /// Chooses how the next selection gesture combines with the current selection.
    pub fn set_selection_mode(&mut self, mode: SelectionMode) {
        self.selection_mode = mode;
    }

    /// Updates the active view rotation (clockwise radians) so geometric shape tools
    /// (`Rect`, `Ellipse`) draw aligned with the screen viewport instead of rotated paper axes.
    pub fn set_view_rotation(&mut self, rotation_rad: f32) {
        self.view_rotation = if rotation_rad.is_finite() {
            rotation_rad
        } else {
            0.0
        };
    }

    /// Enables or disables post-draw node editing for geometric shape tools (`Line`, `Rect`, `Ellipse`).
    pub fn set_shape_edit_mode(&mut self, enabled: bool) {
        self.shape_edit_mode = enabled;
    }

    /// True while a finished shape-tool drag is held open awaiting node edits or commit.
    pub fn is_shape_editing(&self) -> bool {
        self.shape_editing && self.shape.is_some()
    }

    /// Restyle an open post-lift editable geometric shape when the user adjusts brush diameter, color, or fill toggle.
    pub fn update_open_shape_style(
        &mut self,
        diameter: f32,
        color: [u8; 4],
        filled: bool,
    ) -> bool {
        if !self.shape_editing {
            return false;
        }
        let geom = {
            let Some(shape) = self.shape.as_mut() else {
                return false;
            };
            let next_d = diameter.max(1.0);
            if (shape.diameter - next_d).abs() < 1.0e-3
                && shape.color == color
                && shape.filled == filled
            {
                return false;
            }
            shape.diameter = next_d;
            shape.color = color;
            shape.filled = filled;
            let Some(g) = shape.geometry.clone() else {
                return false;
            };
            g
        };
        self.redraw_shape_geometry(geom)
    }

    /// Commits a held geometric shape stroke into undo history.
    pub fn commit_open_shape(&mut self) -> bool {
        if !self.shape_editing || self.shape.is_none() {
            return false;
        }
        self.shape_editing = false;
        self.shape = None;
        self.document.end_stroke()
    }

    /// Pixels fill and magic wand compare. Current-layer sampling ignores visibility and the reference flag.
    fn sample_source(&self) -> Vec<u8> {
        if self.sample_all_layers {
            self.document.composite().bytes
        } else {
            self.document
                .active_layer_rgba()
                .unwrap_or_else(|| self.document.composite().bytes)
        }
    }

    /// Flushes deferred brush tiles, then returns every rectangle dirtied since
    /// the previous call. The list is short: one band per dirty tile row.
    pub fn take_dirty_rects(&mut self) -> Vec<DirtyRect> {
        self.flush_pending_brush();
        self.report_stroke_bounds();
        std::mem::take(&mut self.reports)
    }

    /// Union of everything dirtied since the previous call, when the host only
    /// wants one rectangle. Kept for the C ABI and simple callers.
    pub fn take_dirty_rect(&mut self) -> Option<DirtyRect> {
        let mut union: Option<DirtyRect> = None;
        for rect in self.take_dirty_rects() {
            union = Some(match union {
                Some(existing) => existing.union(rect),
                None => rect,
            });
        }
        union
    }

    /// Feeds several samples in order. Brush dab spacing stays inside hokusai.
    ///
    /// A willow stroke records every sample first and redraws the closed region
    /// once at the end of the batch, so a high-rate pen does not repaint per event.
    pub fn stroke_many(&mut self, samples: &[Sample]) -> bool {
        if samples.is_empty() {
            return false;
        }
        let mut ok = true;
        self.willow_batch = true;
        for sample in samples {
            ok = self.stroke(*sample) && ok;
        }
        self.willow_batch = false;
        if self.willow_sample.is_some() && self.quick_live.is_none() {
            self.redraw_willow();
        }
        ok
    }

    /// Feeds one pointer sample. Shapes preview until end; fill and the eyedropper finish on begin.
    pub fn stroke(&mut self, sample: Sample) -> bool {
        match sample.phase {
            Phase::Begin => self.begin(sample),
            Phase::Move => self.move_to(sample),
            Phase::End => self.finish(sample),
            Phase::Cancel => {
                self.reset_gesture();
                true
            }
        }
    }

    /// Tries to replace the open freehand stroke with a recognized shape.
    ///
    /// Returns false when no brush stroke is open or the samples are not a
    /// supported shape. Failure leaves the freehand pixels untouched.
    /// `perfect` immediately snaps an ellipse, rectangle, or triangle to its
    /// regular form. Holds pass false so the drawn proportions stay until a
    /// second finger or Shift asks for the regular form.
    pub fn quick_shape_hold(&mut self, snap_angle: bool, perfect: bool) -> bool {
        if self.quick_live.is_some() || self.last.is_none() || self.quick_samples.len() < 4 {
            return false;
        }
        // Willow presets already fill the live region from start to tip.
        if willow_leaf_style(&self.stroke.active_preset_id).is_some() {
            return false;
        }
        let tool = self.quick_samples[0].tool;
        if !matches!(tool, Tool::Brush | Tool::Eraser) && !self.quick_samples[0].erase {
            return false;
        }
        let (width, height) = self.size();
        let points: Vec<crate::quick_shape::QPoint> = self
            .quick_samples
            .iter()
            .map(|sample| {
                crate::quick_shape::QPoint::new(
                    sample.x.clamp(0.0, 1.0) * width as f32,
                    sample.y.clamp(0.0, 1.0) * height as f32,
                )
            })
            .collect();
        let Some(mut shape) = crate::quick_shape::recognize(&points, snap_angle) else {
            return false;
        };
        if perfect {
            shape = crate::quick_shape::perfect_shape(&shape);
        }
        let last = *self.quick_samples.last().expect("samples checked");
        let anchor = crate::quick_shape::QPoint::new(
            last.x.clamp(0.0, 1.0) * width as f32,
            last.y.clamp(0.0, 1.0) * height as f32,
        );
        let duration = self
            .quick_samples
            .iter()
            .skip(1)
            .map(|sample| sample.dtime.max(0.0))
            .sum::<f64>()
            .clamp(0.02, 8.0);
        self.quick_live = Some(QuickLive {
            origin: shape.clone(),
            current: shape,
            anchor,
            pointer: anchor,
            sample: last,
            duration,
            frozen: perfect,
            snap_angle,
            magnet_15: false,
        });
        if self.replay_quick_shape(snap_angle) {
            true
        } else {
            self.quick_live = None;
            false
        }
    }

    /// Moves the locked shape with the pointer. `x` and `y` are normalized.
    ///
    /// Returns false when no shape is locked. A successful drag restores the
    /// stroke base and redraws with the current brush. `magnet_15` snaps rotation
    /// to 15° while a second finger is down.
    pub fn quick_shape_drag(&mut self, x: f32, y: f32, snap_angle: bool, magnet_15: bool) -> bool {
        if self.quick_live.is_none() {
            return false;
        }
        let (width, height) = self.size();
        if let Some(live) = self.quick_live.as_mut() {
            live.pointer = crate::quick_shape::QPoint::new(
                x.clamp(0.0, 1.0) * width as f32,
                y.clamp(0.0, 1.0) * height as f32,
            );
            live.snap_angle = snap_angle;
            live.magnet_15 = magnet_15;
            // A redraw at the hold point must keep a just-perfected shape.
            // Only a real drag releases that freeze and follows the pointer.
            if live.pointer.dist(live.anchor) > 0.5 {
                live.frozen = false;
            }
        }
        self.replay_quick_shape(snap_angle)
    }

    /// Snaps the locked shape to a circle, square, or equilateral triangle.
    pub fn quick_shape_perfect(&mut self) -> bool {
        let Some(live) = self.quick_live.as_ref() else {
            return false;
        };
        let next = crate::quick_shape::perfect_shape(&live.current);
        let snap = live.snap_angle;
        if let Some(live) = self.quick_live.as_mut() {
            live.origin = next.clone();
            live.current = next;
            live.anchor = live.pointer;
            live.frozen = true;
            live.magnet_15 = false;
        }
        self.replay_quick_shape(snap)
    }

    /// JSON snapshot of the locked shape, with nodes in normalized 0..1 coordinates.
    pub fn quick_shape_snapshot(&self) -> Option<String> {
        let current = if let Some(live) = self.quick_live.as_ref() {
            &live.current
        } else if self.shape_editing {
            self.shape.as_ref()?.geometry.as_ref()?
        } else {
            return None;
        };
        let (width, height) = self.size();
        let nodes: Vec<serde_json::Value> = crate::quick_shape::shape_nodes(current)
            .into_iter()
            .map(|point| {
                serde_json::json!([
                    point.x / width.max(1) as f32,
                    point.y / height.max(1) as f32
                ])
            })
            .collect();
        Some(
            serde_json::json!({
                "kind": crate::quick_shape::shape_kind(current),
                "nodes": nodes,
            })
            .to_string(),
        )
    }

    /// Applies an edit command to the locked shape and redraws it.
    ///
    /// The command is JSON: move a node, scale around the center, convert kind,
    /// or replace the shape from a snapshot. Coordinates are normalized.
    pub fn quick_shape_apply(&mut self, command: &str) -> bool {
        let is_tool_shape = self.quick_live.is_none() && self.shape_editing && self.shape.is_some();
        let (current, snap) = if let Some(live) = self.quick_live.as_ref() {
            (live.current.clone(), live.snap_angle)
        } else if is_tool_shape {
            let Some(geom) = self.shape.as_ref().and_then(|s| s.geometry.clone()) else {
                return false;
            };
            (geom, false)
        } else {
            return false;
        };
        let Ok(value) = serde_json::from_str::<serde_json::Value>(command) else {
            return false;
        };
        let (width, height) = self.size();
        let next = match value.get("op").and_then(|op| op.as_str()) {
            Some("node") => {
                let index = value.get("index").and_then(|item| item.as_u64()).unwrap_or(0) as usize;
                let x = value.get("x").and_then(|item| item.as_f64()).unwrap_or(0.0) as f32;
                let y = value.get("y").and_then(|item| item.as_f64()).unwrap_or(0.0) as f32;
                crate::quick_shape::move_node(
                    &current,
                    index,
                    crate::quick_shape::QPoint::new(x * width as f32, y * height as f32),
                )
            }
            Some("scale") => {
                let factor = value.get("factor").and_then(|item| item.as_f64()).unwrap_or(1.0) as f32;
                crate::quick_shape::scale_shape(&current, factor)
            }
            Some("rotate") => {
                let delta = value.get("delta").and_then(|item| item.as_f64()).unwrap_or(0.0) as f32;
                if let Some(base_val) = value.get("base") {
                    if let Some(base_shape) = shape_from_normalized(base_val, width, height) {
                        crate::quick_shape::rotate_shape(&base_shape, delta)
                    } else {
                        crate::quick_shape::rotate_shape(&current, delta)
                    }
                } else {
                    crate::quick_shape::rotate_shape(&current, delta)
                }
            }
            Some("translate") => {
                let dx = value.get("dx").and_then(|item| item.as_f64()).unwrap_or(0.0) as f32
                    * width as f32;
                let dy = value.get("dy").and_then(|item| item.as_f64()).unwrap_or(0.0) as f32
                    * height as f32;
                if let Some(base_val) = value.get("base") {
                    if let Some(base_shape) = shape_from_normalized(base_val, width, height) {
                        crate::quick_shape::translate_shape(&base_shape, dx, dy)
                    } else {
                        crate::quick_shape::translate_shape(&current, dx, dy)
                    }
                } else {
                    crate::quick_shape::translate_shape(&current, dx, dy)
                }
            }
            Some("convert") => {
                let kind = value.get("kind").and_then(|item| item.as_str()).unwrap_or("");
                let Some(converted) = crate::quick_shape::convert_shape(&current, kind) else {
                    return false;
                };
                converted
            }
            _ => {
                let Some(parsed) = shape_from_normalized(&value, width, height) else {
                    return false;
                };
                parsed
            }
        };
        if is_tool_shape {
            return self.redraw_shape_geometry(next);
        }
        if let Some(live) = self.quick_live.as_mut() {
            live.origin = next.clone();
            live.current = next;
            live.anchor = live.pointer;
            live.frozen = true;
        }
        self.replay_quick_shape(snap)
    }

    /// Drops a locked shape and the open stroke, restoring the pen-down pixels.
    pub fn quick_shape_cancel(&mut self) -> bool {
        if self.quick_live.is_none() && self.quick_samples.is_empty() && !self.shape_editing {
            return false;
        }
        self.reset_gesture();
        true
    }

    /// Restores the stroke base and paints `shape` with the current brush.
    fn replay_quick_shape(&mut self, snap_angle: bool) -> bool {
        let Some(live) = self.quick_live.as_ref() else {
            return false;
        };
        let sample = live.sample;
        let duration = live.duration;
        let moved = live.pointer.dist(live.anchor) > 0.5;
        let magnet = live.magnet_15;
        let frozen = live.frozen;
        let shape = if frozen {
            live.origin.clone()
        } else if moved {
            crate::quick_shape::drag_shape(
                &live.origin,
                live.anchor,
                live.pointer,
                snap_angle,
                magnet,
            )
        } else {
            // Still at the hold point: honor the current snap by recognizing again.
            let (width, height) = self.size();
            let points: Vec<crate::quick_shape::QPoint> = self
                .quick_samples
                .iter()
                .map(|item| {
                    crate::quick_shape::QPoint::new(
                        item.x.clamp(0.0, 1.0) * width as f32,
                        item.y.clamp(0.0, 1.0) * height as f32,
                    )
                })
                .collect();
            crate::quick_shape::recognize(&points, snap_angle).unwrap_or_else(|| live.origin.clone())
        };
        if let Some(live) = self.quick_live.as_mut() {
            live.current = shape.clone();
            if !frozen && !moved {
                live.origin = shape.clone();
            }
        }
        self.flush_pending_brush();
        // The shell already presented the freehand or previous preview. Restoring
        // the stroke base erases those pixels, so that rectangle must be reported
        // again or the canvas keeps the old ink beside the new shape.
        let stale = self.quick_extent.or(self.stroke.bounds);
        self.stroke.surface.clear();
        self.document.restore_stroke_base();
        if let Some(rect) = stale {
            self.push_report(rect);
        }
        let spacing = self.quick_spacing(sample.diameter);
        let path = crate::quick_shape::sample_shape(&shape, spacing);
        if path.len() < 2 {
            return false;
        }
        if !self.reopen_brush_surface(&sample) {
            return false;
        }
        let sources = self.quick_samples.clone();
        let (width, height) = self.size();
        self.stroke.brush_state.reset();
        self.stroke.feel.reset();
        self.stroke.painted_any = false;
        self.stroke.style = None;
        self.stroke.surface.begin_atomic();
        let steps = path.len() - 1;
        for (index, point) in path.iter().enumerate() {
            let frac = index as f32 / steps as f32;
            let (pressure, xtilt, ytilt) = sample_along(&sources, width, height, frac);
            let mut dab = sample;
            dab.xtilt = xtilt;
            dab.ytilt = ytilt;
            let dt = if index == 0 {
                5.001
            } else {
                (duration / steps as f64).max(0.0001)
            };
            let filtered = if index == 0 {
                self.stroke.feel.begin(point.x, point.y, pressure, dt)
            } else {
                self.stroke
                    .feel
                    .move_to(point.x, point.y, pressure, sample.diameter, dt)
            };
            self.stroke.dab_px(
                &dab,
                filtered.x,
                filtered.y,
                filtered.pressure,
                filtered.dtime,
                MediumSample::default(),
            );
        }
        self.stroke.surface.end_atomic();
        self.stroke
            .brush
            .finish_stroke(&mut self.stroke.brush_state, &mut self.stroke.surface);
        self.flush_surface();
        self.last = Some((sample.x, sample.y));
        true
    }

    /// Reopens the tile surface on the restored stroke base without a new undo step.
    fn reopen_brush_surface(&mut self, sample: &Sample) -> bool {
        let (width, height) = self.size();
        self.stroke.bounds = None;
        self.stroke.style = None;
        let erasing = sample.erase || matches!(sample.tool, Tool::Eraser);
        if self.document.writes_mask() {
            let Some(mask) = self
                .document
                .stroke_base_mask_shared()
                .cloned()
                .or_else(|| self.document.active_layer_mask_arc())
            else {
                return false;
            };
            self.stroke
                .surface
                .begin_mask_stroke(mask, erasing, width, height);
            self.painting_brush = false;
        } else if erasing {
            self.stroke.surface.set_grain(None);
            self.stroke.surface.begin_erase_stroke(width, height);
            self.painting_brush = false;
        } else {
            let active = self.stroke.active_preset_id.clone();
            self.stroke.bind_grain_for(&active);
            let Some(pixels) = self
                .document
                .stroke_base_pixels_shared()
                .cloned()
                .or_else(|| self.document.active_layer_pixels_arc())
            else {
                return false;
            };
            self.stroke
                .surface
                .begin_color_stroke(pixels, width, height);
            self.painting_brush = true;
        }
        true
    }

    /// Dab spacing for a redraw, following the preset density and the current diameter.
    fn quick_spacing(&self, diameter: f32) -> f32 {
        let radius = (diameter * 0.5).max(0.5);
        let dabs = self.stroke.dabs_actual_base.max(1.0);
        (radius / dabs).clamp(0.75, 8.0)
    }

    /// Diagnostic: how many live references share the stroke-base pixel buffer.
    ///
    /// Pen-down should make exactly one copy of the layer, shared between the
    /// document's undo snapshot and the tile surface. Two strong references means
    /// the buffer is shared; a fresh layer copy would not be visible here.
    #[cfg(test)]
    pub fn stroke_base_sharing(&self) -> usize {
        if let Some(base) = self.document.stroke_base_pixels_shared() {
            return std::sync::Arc::strong_count(base);
        }
        if self.last.is_some() && self.painting_brush {
            if let Some(active) = self.document.active_layer_pixels_arc() {
                // Subtract 1 for the temporary `active` handle we just cloned.
                return std::sync::Arc::strong_count(&active).saturating_sub(1);
            }
        }
        0
    }

    /// Test-only: pending dirty tile count on the open surface.
    #[cfg(test)]
    pub fn dirty_count(&self) -> usize {
        self.stroke.surface.dirty_tile_count()
    }

    /// Color sampled by the last eyedropper gesture, if it hit the frame.
    pub fn picked_color(&self) -> Option<[u8; 4]> {
        self.picked
    }

    /// Drops every in-progress gesture and restores the document.
    fn reset_gesture(&mut self) {
        if self.shape_editing && self.shape.is_some() {
            let _ = self.commit_open_shape();
        } else if self.shape.is_some() {
            self.restore_shape_base();
        }
        self.shape_editing = false;
        self.last = None;
        self.shape = None;
        self.select = None;
        self.painting_brush = false;
        self.quick_samples.clear();
        self.quick_live = None;
        self.quick_extent = None;
        self.willow_path.clear();
        self.willow_sample = None;
        self.willow_batch = false;
        self.reports.clear();
        self.stroke.surface.set_wet_edge(0.0);
        self.stroke.surface.clear();
        self.stroke.brush_state.reset();
        self.stroke.feel.reset();
        self.stroke.medium.reset();
        self.stroke.painted_any = false;
        self.stroke.style = None;
        self.stroke.bounds = None;
        self.document.cancel_stroke();
    }

    fn begin(&mut self, sample: Sample) -> bool {
        if self.shape_editing && self.shape.is_some() {
            let _ = self.commit_open_shape();
        }
        self.shape_editing = false;
        self.document.cancel_stroke();
        self.last = None;
        self.shape = None;
        self.select = None;
        self.quick_samples.clear();
        self.quick_live = None;
        self.quick_extent = None;
        self.willow_path.clear();
        self.willow_sample = None;
        match sample.tool {
            Tool::Eyedropper => {
                self.picked = self.sample_color(sample.x, sample.y);
                self.picked.is_some()
            }
            Tool::SelectWand => {
                let source = self.sample_source();
                let mask = mask_from_wand(&self.document, &source, sample.x, sample.y, self.tolerance);
                if mask.iter().all(|&value| value == 0) {
                    return false;
                }
                self.document.apply_selection(mask, self.selection_mode)
            }
            Tool::SelectRect | Tool::SelectLasso => {
                let (px, py) = self.to_px(sample.x, sample.y);
                self.select = Some(SelectDrag {
                    tool: sample.tool,
                    start_x: px,
                    start_y: py,
                    points: vec![(px, py)],
                });
                self.last = Some((sample.x, sample.y));
                true
            }
            Tool::Fill => {
                if !self.document.begin_stroke() {
                    return false;
                }
                let source = self.sample_source();
                flood_fill(
                    &mut self.document,
                    sample.x,
                    sample.y,
                    sample.color,
                    self.tolerance,
                    &source,
                );
                self.document.end_stroke();
                self.push_report(full_rect(&self.document));
                true
            }
            tool if tool.is_shape() => {
                let ok = if matches!(tool, Tool::Gradient) {
                    self.document.begin_stroke()
                } else {
                    self.document.begin_stroke_sparse()
                };
                if !ok {
                    return false;
                }
                self.shape = Some(ShapeDrag {
                    tool,
                    start_x: sample.x,
                    start_y: sample.y,
                    diameter: sample.diameter,
                    color: sample.color,
                    color2: sample.color2,
                    erase: sample.erase,
                    filled: sample.filled,
                    view_rotation: self.view_rotation,
                    geometry: None,
                    previous: None,
                    bounds: None,
                });
                self.draw_shape(sample.x, sample.y);
                true
            }
            _ => self.begin_brush(sample),
        }
    }

    /// True when the active preset paints a closed willow region instead of dabs.
    fn willow_leaf_active(&self, sample: &Sample) -> bool {
        (matches!(sample.tool, Tool::Brush | Tool::Eraser) || sample.erase)
            && willow_leaf_style(&self.stroke.active_preset_id).is_some()
    }

    /// Starts a brush stroke in O(1) via sparse tile CoW, without cloning the full layer.
    fn begin_brush(&mut self, sample: Sample) -> bool {
        if self.willow_leaf_active(&sample) {
            return self.begin_willow(sample);
        }
        if !self.document.begin_stroke_sparse() {
            return false;
        }
        let (width, height) = self.size();
        self.stroke.surface.clear();
        self.stroke.bounds = None;
        self.stroke.style = None;
        self.stroke.brush_state.reset();
        self.stroke.feel.reset();
        self.stroke.painted_any = false;
        let erasing = sample.erase || matches!(sample.tool, Tool::Eraser);
        if self.document.writes_mask() {
            // Mask strokes ride the same dab pipeline as color strokes, so a
            // soft brush yields a soft mask edge instead of a hard disk.
            let Some(mask) = self.document.active_layer_mask_arc() else {
                self.document.cancel_stroke();
                return false;
            };
            // Painting the badge hides paint; the eraser brings it back.
            self.stroke.surface.begin_mask_stroke(mask, erasing, width, height);
            self.painting_brush = false;
        } else if erasing {
            self.stroke.surface.set_grain(None);
            self.stroke.surface.begin_erase_stroke(width, height);
            self.painting_brush = false;
        } else {
            let active = self.stroke.active_preset_id.clone();
            self.stroke.bind_grain_for(&active);
            let Some(pixels) = self.document.active_layer_pixels_arc() else {
                self.document.cancel_stroke();
                return false;
            };
            self.stroke.surface.begin_color_stroke(pixels, width, height);
            self.painting_brush = true;
        }
        let x_px = sample.x.clamp(0.0, 1.0) * width as f32;
        let y_px = sample.y.clamp(0.0, 1.0) * height as f32;
        let raw_p = if sample.pressure > 0.0 {
            sample.pressure.min(1.0)
        } else {
            0.5
        };
        let begin_dt = sample.dtime.max(5.001);
        let pt = self.stroke.feel.begin(x_px, y_px, raw_p, begin_dt);
        let medium = if self.painting_brush {
            let wetness = self.stroke.effective_wetness();
            self.stroke.medium.begin(wetness, pt.x, pt.y, sample.diameter)
        } else {
            self.stroke.medium.reset();
            MediumSample::default()
        };
        self.stroke.surface.begin_atomic();
        self.stroke
            .dab_px(&sample, pt.x, pt.y, pt.pressure, pt.dtime, medium);
        self.stroke.surface.end_atomic();
        self.last = Some((sample.x, sample.y));
        self.quick_samples.push(sample);
        true
    }

    fn move_to(&mut self, sample: Sample) -> bool {
        if self.shape.is_some() {
            self.draw_shape(sample.x, sample.y);
            return true;
        }
        if self.select.is_some() {
            let (px, py) = self.to_px(sample.x, sample.y);
            if let Some(select) = self.select.as_mut() {
                if matches!(select.tool, Tool::SelectLasso) {
                    match select.points.last() {
                        Some(last) if (last.0 - px).hypot(last.1 - py) < 1.0 => {}
                        _ => select.points.push((px, py)),
                    }
                }
            }
            self.last = Some((sample.x, sample.y));
            return true;
        }
        if self.last.is_none() {
            return false;
        }
        // A locked shape owns the stroke. Late freehand moves must not paint over it.
        if self.quick_live.is_some() {
            return true;
        }
        if self.willow_sample.is_some() {
            return self.move_willow(sample);
        }
        if matches!(sample.tool, Tool::Brush | Tool::Eraser) || sample.erase {
            self.quick_samples.push(sample);
        }
        if self.stroke.surface.dirty_tile_count() > 0 || self.painting_brush || self.surface_open() {
            let (width, height) = self.size();
            let x_px = sample.x.clamp(0.0, 1.0) * width as f32;
            let y_px = sample.y.clamp(0.0, 1.0) * height as f32;
            let raw_p = if sample.pressure > 0.0 {
                sample.pressure.min(1.0)
            } else {
                0.5
            };
            let dt = if sample.dtime <= 0.0 {
                0.0001
            } else {
                sample.dtime
            };
            let pt = self
                .stroke
                .feel
                .move_to(x_px, y_px, raw_p, sample.diameter, dt);
            let medium = if self.painting_brush {
                self.stroke
                    .medium
                    .move_to(pt.x, pt.y, pt.pressure, sample.diameter, pt.dtime)
            } else {
                MediumSample::default()
            };
            self.stroke.surface.begin_atomic();
            self.stroke
                .dab_px(&sample, pt.x, pt.y, pt.pressure, pt.dtime, medium);
            self.stroke.surface.end_atomic();
        }
        self.last = Some((sample.x, sample.y));
        true
    }

    /// True while an open surface (mask or eraser) waits for more samples.
    fn surface_open(&self) -> bool {
        self.last.is_some()
            && matches!(
                self.stroke.surface.target(),
                crate::surface::SurfaceTarget::Mask | crate::surface::SurfaceTarget::Erase
            )
    }

    fn finish(&mut self, sample: Sample) -> bool {
        if self.shape_editing && self.shape.is_some() {
            return self.commit_open_shape();
        }
        if self.shape.is_some() {
            let hold_for_edit = self.shape_edit_mode
                && self
                    .shape
                    .as_ref()
                    .is_some_and(|s| matches!(s.tool, Tool::Line | Tool::Rect | Tool::Ellipse));
            self.finish_shape(sample, hold_for_edit);
            if self.shape_editing {
                return true;
            }
            return self.document.end_stroke();
        }
        if let Some(mut select) = self.select.take() {
            let (px, py) = self.to_px(sample.x, sample.y);
            let (width, height) = self.size();
            self.last = None;
            return match select.tool {
                Tool::SelectRect => {
                    let mask = if self.view_rotation.abs() > 1.0e-4 {
                        let quad = screen_aligned_doc_quad(
                            select.start_x,
                            select.start_y,
                            px,
                            py,
                            self.view_rotation,
                        );
                        mask_from_lasso(width, height, &quad)
                    } else {
                        mask_from_rect(width, height, select.start_x, select.start_y, px, py)
                    };
                    self.document.apply_selection(mask, self.selection_mode)
                }
                Tool::SelectLasso => {
                    match select.points.last() {
                        Some(last) if (last.0 - px).hypot(last.1 - py) < 0.5 => {}
                        _ => select.points.push((px, py)),
                    }
                    let outline = select.points;
                    let mask = mask_from_lasso(width, height, &outline);
                    self.document.apply_selection(mask, self.selection_mode)
                }
                _ => false,
            };
        }
        let open = self.last.take().is_some();
        if !open {
            return false;
        }
        if self.quick_live.take().is_some() {
            // The preview is already on the layer. Commit it as one stroke.
            self.flush_pending_brush();
            self.stroke.surface.clear();
            self.stroke.brush_state.reset();
            self.stroke.feel.reset();
            self.stroke.painted_any = false;
            self.stroke.style = None;
            self.painting_brush = false;
            self.quick_samples.clear();
            self.willow_path.clear();
            self.willow_sample = None;
            self.document.end_stroke();
            return true;
        }
        if self.willow_sample.is_some() {
            return self.finish_willow(sample);
        }
        self.quick_samples.clear();
        if self.painting_brush || self.stroke.surface.target() != crate::surface::SurfaceTarget::Color {
            let (width, height) = self.size();
            let x_px = sample.x.clamp(0.0, 1.0) * width as f32;
            let y_px = sample.y.clamp(0.0, 1.0) * height as f32;
            // Preserve genuine stylus lift pressure == 0.0 so pen-up tapers cleanly
            // instead of stamping a mid-pressure blob; only negative values fall back.
            let end_p = if sample.pressure >= 0.0 {
                sample.pressure.min(1.0)
            } else {
                0.5
            };
            let dt = if sample.dtime <= 0.0 {
                0.004
            } else {
                sample.dtime
            };
            let steps = self
                .stroke
                .feel
                .finish_steps(x_px, y_px, end_p, sample.diameter, dt);
            self.stroke.surface.begin_atomic();
            for pt in steps {
                let medium = if self.painting_brush {
                    self.stroke
                        .medium
                        .move_to(pt.x, pt.y, pt.pressure, sample.diameter, pt.dtime)
                } else {
                    MediumSample::default()
                };
                self.stroke
                    .dab_px(&sample, pt.x, pt.y, pt.pressure, pt.dtime, medium);
            }
            self.stroke.surface.end_atomic();
            self.finish_brush_stroke(&sample);
        }
        self.painting_brush = false;
        // The gesture finished even when the last sample changed no pixel (a
        // pen-up exactly on the previous point), so report success and let the
        // document decide whether it adds an undo step.
        self.document.end_stroke();
        true
    }

    /// Opens a willow region and records the first smoothed point.
    fn begin_willow(&mut self, sample: Sample) -> bool {
        if !self.document.begin_stroke() {
            return false;
        }
        let (width, height) = self.size();
        self.stroke.surface.clear();
        self.stroke.bounds = None;
        self.stroke.feel.reset();
        self.stroke.painted_any = false;
        self.painting_brush = false;
        let x_px = sample.x.clamp(0.0, 1.0) * width as f32;
        let y_px = sample.y.clamp(0.0, 1.0) * height as f32;
        let pt = self.stroke.feel.begin(x_px, y_px, 1.0, sample.dtime.max(5.001));
        self.willow_path.clear();
        self.willow_path.push(LeafPoint { x: pt.x, y: pt.y });
        self.willow_sample = Some(sample);
        self.last = Some((sample.x, sample.y));
        self.quick_samples.push(sample);
        if !self.willow_batch {
            self.redraw_willow();
        }
        true
    }

    /// Appends one smoothed point. Pressure and the size slider do not change the region.
    fn move_willow(&mut self, sample: Sample) -> bool {
        let (width, height) = self.size();
        let x_px = sample.x.clamp(0.0, 1.0) * width as f32;
        let y_px = sample.y.clamp(0.0, 1.0) * height as f32;
        let dt = if sample.dtime <= 0.0 { 0.0001 } else { sample.dtime };
        let pt = self
            .stroke
            .feel
            .move_to(x_px, y_px, 1.0, sample.diameter, dt);
        if self
            .willow_path
            .last()
            .is_none_or(|prev| (prev.x - pt.x).hypot(prev.y - pt.y) >= 0.35)
        {
            self.willow_path.push(LeafPoint { x: pt.x, y: pt.y });
        }
        self.willow_sample = Some(sample);
        self.quick_samples.push(sample);
        self.last = Some((sample.x, sample.y));
        if !self.willow_batch {
            self.redraw_willow();
        }
        true
    }

    /// Draws the final closed region, including the pen-up point, then commits one undo step.
    fn finish_willow(&mut self, sample: Sample) -> bool {
        let (width, height) = self.size();
        let x_px = sample.x.clamp(0.0, 1.0) * width as f32;
        let y_px = sample.y.clamp(0.0, 1.0) * height as f32;
        if self
            .willow_path
            .last()
            .is_none_or(|prev| (prev.x - x_px).hypot(prev.y - y_px) >= 0.2)
        {
            self.willow_path.push(LeafPoint { x: x_px, y: y_px });
        }
        self.willow_sample = Some(sample);
        self.redraw_willow();
        self.quick_samples.clear();
        self.willow_path.clear();
        self.willow_sample = None;
        self.stroke.feel.reset();
        self.stroke.painted_any = false;
        self.document.end_stroke();
        true
    }

    /// Restores the previous willow rectangle from the stroke base and paints the current region.
    fn redraw_willow(&mut self) -> bool {
        let Some(sample) = self.willow_sample else {
            return false;
        };
        let Some(style) = willow_leaf_style(&self.stroke.active_preset_id) else {
            return false;
        };
        let erase = sample.erase || matches!(sample.tool, Tool::Eraser);
        let stale = self.quick_extent;
        if let Some(rect) = stale {
            self.restore_stroke_rect(rect);
            self.push_report(rect);
        }
        let path = self.willow_path.clone();
        let grain = self.leaf_grain(style);
        let painted = if self.document.writes_mask() {
            let reveal = false;
            let mut touched = None;
            self.document.paint_mask_unclipped(|mask, w, h| {
                touched = willow::paint_leaf_mask(
                    mask,
                    w,
                    h,
                    &path,
                    style,
                    grain.as_ref(),
                    reveal,
                );
            });
            if let Some(rect) = touched {
                self.document
                    .clip_open_mask(Some((rect.x, rect.y, rect.width, rect.height)));
            }
            touched
        } else {
            let mut touched = None;
            self.document.paint_unclipped(|pixels, w, h| {
                touched = willow::paint_leaf_color(
                    pixels,
                    w,
                    h,
                    &path,
                    sample.color,
                    style,
                    grain.as_ref(),
                    erase,
                );
            });
            if let Some(rect) = touched {
                self.document
                    .clip_open_color(Some((rect.x, rect.y, rect.width, rect.height)));
            }
            touched
        };
        if let Some(rect) = painted {
            self.stroke.painted_any = true;
            self.push_report(rect);
        }
        painted.is_some()
    }

    /// Grain binding for a leaf preset, if that preset uses paper tooth.
    fn leaf_grain(&self, style: willow::LeafStyle) -> Option<GrainBinding> {
        if !style.grain {
            return None;
        }
        let preset_id = self.stroke.active_preset_id.as_str();
        let override_key = format!("preset:{preset_id}");
        if let Some(map) = self.stroke.custom_grains.get(&override_key) {
            return Some(GrainBinding {
                map: map.clone(),
                scale: 1.0,
                strength: 0.60,
                dry_cutoff: 0.0,
            });
        }
        let (grain_id, scale, strength) = preset_grain_spec(preset_id)?;
        let map = self
            .stroke
            .custom_grains
            .get(grain_id)
            .cloned()
            .or_else(|| builtin_grain(grain_id))?;
        Some(GrainBinding {
            map,
            scale,
            strength,
            dry_cutoff: 0.0,
        })
    }

    /// Copies one rectangle of the shared stroke base back onto the open layer or mask.
    ///
    /// The base is borrowed through its `Arc`, so a live willow redraw does not
    /// clone the whole layer just to restore the previous region.
    fn restore_stroke_rect(&mut self, rect: DirtyRect) {
        let Some(clipped) = rect.clamp_to(self.size().0, self.size().1) else {
            return;
        };
        if self.document.writes_mask() {
            let Some(base) = self.document.stroke_base_mask_shared().cloned() else {
                return;
            };
            let width = self.size().0;
            self.document.paint_mask_unclipped(|mask, _, _| {
                copy_mask_rect(mask, &base, width, clipped);
            });
            return;
        }
        let Some(base) = self.document.stroke_base_pixels_shared().cloned() else {
            return;
        };
        let width = self.size().0;
        self.document.paint_unclipped(|pixels, _, _| {
            copy_color_rect(pixels, &base, width, clipped);
        });
    }

    /// Flushes deferred tiles, catches up tracking lag, and stamps a tap dot if
    /// the whole stroke travelled too little to emit any dab.
    fn finish_brush_stroke(&mut self, sample: &Sample) {
        self.flush_pending_brush();
        self.stroke.surface.begin_atomic();
        self.stroke
            .brush
            .finish_stroke(&mut self.stroke.brush_state, &mut self.stroke.surface);
        self.stroke.surface.end_atomic();
        self.flush_surface();
        if !self.stroke.painted_any {
            let (tap_x, tap_y, tap_p) = self.stroke.feel.tap_origin();
            self.stroke.sync_style(sample);
            self.stroke.surface.begin_atomic();
            self.stroke.brush.stamp_dot(
                &mut self.stroke.brush_state,
                &mut self.stroke.surface,
                tap_x,
                tap_y,
                tap_p,
                sample.xtilt,
                sample.ytilt,
            );
            self.stroke.surface.end_atomic();
            self.flush_surface();
        }
        self.stroke.surface.set_wet_edge(0.0);
        self.stroke.surface.clear();
        self.stroke.brush_state.reset();
        self.stroke.feel.reset();
        self.stroke.medium.reset();
        self.stroke.painted_any = false;
        self.stroke.style = None;
    }

    /// Writes any dirty tiles into the open layer (once per present / pen-up).
    fn flush_pending_brush(&mut self) {
        if self.stroke.surface.in_atomic() {
            let _ = self.stroke.surface.end_atomic();
        }
        if self.stroke.surface.dirty_tile_count() > 0 {
            self.flush_surface();
        }
    }

    /// Writes dirty tiles into the open layer (or mask) in-place after lazily
    /// backing up only the touched 64×64 tiles, then reports rectangles.
    fn flush_surface(&mut self) {
        let pending_rects = self.stroke.surface.peek_dirty_rects();
        if pending_rects.is_empty() {
            return;
        }
        // Release the tile surface's Arc handle so `Arc::make_mut` mutates the
        // active layer buffer in-place with zero full-canvas allocation.
        self.stroke.surface.detach_base();
        let rects: Vec<DirtyRect> = match self.stroke.surface.target() {
            crate::surface::SurfaceTarget::Color => {
                for rect in &pending_rects {
                    self.document
                        .backup_color_rect(rect.x, rect.y, rect.width, rect.height);
                }
                let mut painted = Vec::new();
                self.document.paint_unclipped(|pixels, w, _h| {
                    painted = self.stroke.surface.flush_color_into(pixels, w);
                });
                let needs_clip = self.document.needs_open_clip();
                if needs_clip {
                    // Selection restore walks each painted band, never the layer.
                    for rect in &painted {
                        self.document
                            .clip_open_color(Some((rect.x, rect.y, rect.width, rect.height)));
                    }
                }
                if let Some(pixels) = self.document.active_layer_pixels_arc() {
                    self.stroke.surface.reattach_base(pixels);
                }
                painted
            }
            crate::surface::SurfaceTarget::Mask => {
                for rect in &pending_rects {
                    self.document
                        .backup_mask_rect(rect.x, rect.y, rect.width, rect.height);
                }
                let mut painted = Vec::new();
                self.document.paint_mask_unclipped(|mask, w, _h| {
                    painted = self.stroke.surface.flush_mask_into(mask, w);
                });
                if self.document.needs_open_clip() {
                    for rect in &painted {
                        self.document
                            .clip_open_mask(Some((rect.x, rect.y, rect.width, rect.height)));
                    }
                }
                if let Some(mask) = self.document.active_layer_mask_arc() {
                    self.stroke.surface.reattach_base(mask);
                }
                painted
            }
            crate::surface::SurfaceTarget::Erase => {
                for rect in &pending_rects {
                    self.document
                        .backup_color_rect(rect.x, rect.y, rect.width, rect.height);
                }
                let mut painted = Vec::new();
                self.document.paint_unclipped(|pixels, w, _h| {
                    painted = self.stroke.surface.flush_erase_into(pixels, w);
                });
                if self.document.needs_open_clip() {
                    for rect in &painted {
                        self.document
                            .clip_open_color(Some((rect.x, rect.y, rect.width, rect.height)));
                    }
                }
                painted
            }
        };
        if !rects.is_empty() {
            self.stroke.painted_any = true;
        }
        for rect in rects {
            self.push_report(rect);
        }
        self.stroke.absorb_dirty();
    }

    /// Records one changed rectangle: tells the document so its undo step stays
    /// rectangle-sized, then queues it for the next present.
    fn push_report(&mut self, rect: DirtyRect) {
        if rect.is_empty() {
            return;
        }
        self.document
            .note_touched(rect.x, rect.y, rect.width, rect.height);
        if self.last.is_some() {
            self.quick_extent = Some(match self.quick_extent {
                Some(existing) => existing.union(rect),
                None => rect,
            });
        }
        if let Some(last) = self.reports.last_mut() {
            // Same tile row band: extend instead of queueing a second upload.
            if last.y == rect.y && last.height == rect.height {
                let x0 = last.x.min(rect.x);
                let x1 = (last.x + last.width).max(rect.x + rect.width);
                last.x = x0;
                last.width = x1 - x0;
                return;
            }
        }
        self.reports.push(rect);
    }

    /// Reports the stroke union once the host asks for rectangles.
    fn report_stroke_bounds(&mut self) {
        if let Some(bounds) = self.stroke.bounds.take() {
            self.push_report(bounds);
        }
    }

    /// Paints a shape preview. Only the previous preview rectangle is restored,
    /// so a drag costs the bounding box, not the whole layer.
    fn draw_shape(&mut self, x: f32, y: f32) {
        let Some(shape) = self.shape.as_ref() else {
            return;
        };
        let (x1, y1) = self.to_px(shape.start_x, shape.start_y);
        let (x2, y2) = self.to_px(x, y);
        let tool = shape.tool;
        let rot = shape.view_rotation;

        if matches!(tool, Tool::Gradient) {
            let (doc_w, doc_h) = self.size();
            let color = shape.color;
            self.restore_shape_base();
            let bounds = shape_dirty_rect(x1, y1, x2, y2, 2.0, doc_w, doc_h);
            if bounds.is_empty() {
                return;
            }
            let saved = self.save_shape_base(bounds);
            self.document.paint_bounded(
                Some((bounds.x, bounds.y, bounds.width, bounds.height)),
                |pixels, width, height| {
                    paint_line(pixels, width, height, x1, y1, x2, y2, 2.0, color, false)
                },
            );
            if let Some(shape) = self.shape.as_mut() {
                shape.previous = Some(saved);
                shape.bounds = Some(match shape.bounds {
                    Some(existing) => existing.union(bounds),
                    None => bounds,
                });
            }
            self.push_report(bounds);
            return;
        }

        let geom = build_tool_quick_shape(tool, x1, y1, x2, y2, rot);
        let _ = self.redraw_shape_geometry(geom);
    }

    /// Repaints the active geometric shape (`Line`, `Rect`, `Ellipse`, `Quad`, `Triangle`, `Arc`, `Polyline`)
    /// from its `QuickShape` representation using O(bounding-box) sparse tile backup and bounded rasterization.
    fn redraw_shape_geometry(&mut self, geom: crate::quick_shape::QuickShape) -> bool {
        let Some(shape) = self.shape.as_ref() else {
            return false;
        };
        let diameter = shape.diameter;
        let color = shape.color;
        let erase = shape.erase;
        let filled = shape.filled;
        let (doc_w, doc_h) = self.size();

        self.restore_shape_base();

        let bounds = quick_shape_dirty_rect(&geom, diameter, doc_w, doc_h);
        if bounds.is_empty() {
            if let Some(s) = self.shape.as_mut() {
                s.geometry = Some(geom);
            }
            return true;
        }
        self.document
            .backup_color_rect(bounds.x, bounds.y, bounds.width, bounds.height);
        let saved = self.save_shape_base(bounds);
        self.document.paint_bounded(
            Some((bounds.x, bounds.y, bounds.width, bounds.height)),
            |pixels, width, height| {
                paint_quick_shape_geometry(
                    pixels, width, height, &geom, diameter, color, filled, erase,
                );
            },
        );
        if let Some(shape) = self.shape.as_mut() {
            shape.geometry = Some(geom);
            shape.previous = Some(saved);
            shape.bounds = Some(match shape.bounds {
                Some(existing) => existing.union(bounds),
                None => bounds,
            });
        }
        self.push_report(bounds);
        true
    }

    /// Commits the final shape at `sample` (or holds it open for post-lift node editing when `hold_for_edit` is true).
    fn finish_shape(&mut self, sample: Sample, hold_for_edit: bool) {
        let Some(shape) = self.shape.as_ref() else {
            return;
        };
        if !matches!(shape.tool, Tool::Gradient) {
            self.draw_shape(sample.x, sample.y);
            if hold_for_edit
                && self
                    .shape
                    .as_ref()
                    .and_then(|s| s.geometry.as_ref())
                    .is_some_and(shape_has_editable_span)
            {
                self.shape_editing = true;
                return;
            }
            self.shape_editing = false;
            self.shape = None;
            return;
        }
        let (x1, y1) = self.to_px(shape.start_x, shape.start_y);
        let (x2, y2) = self.to_px(sample.x, sample.y);
        let color = shape.color;
        let color2 = shape.color2;
        self.restore_shape_base();
        let bounds = full_rect(&self.document);
        self.document.paint_bounded(
            Some((bounds.x, bounds.y, bounds.width, bounds.height)),
            |pixels, width, height| {
                paint_linear_gradient(pixels, width, height, x1, y1, x2, y2, color, color2)
            },
        );
        self.push_report(bounds);
        self.shape_editing = false;
        self.shape = None;
    }

    /// Copies the pixels a shape preview is about to overwrite (read-only borrow, zero CoW clone).
    fn save_shape_base(&mut self, rect: DirtyRect) -> ShapeBase {
        let doc_w = self.document.width();
        let pixels = self
            .document
            .active_layer_pixels()
            .map(|layer| copy_rect_out(layer, doc_w, rect))
            .unwrap_or_default();
        ShapeBase { rect, pixels }
    }

    /// Puts the saved preview rectangle back before the next preview frame.
    fn restore_shape_base(&mut self) {
        let base = self.shape.as_mut().and_then(|shape| shape.previous.take());
        let Some(base) = base else {
            return;
        };
        self.document.restore_color_rect_unchecked(|layer, width| {
            copy_rect_in(layer, width, base.rect, &base.pixels);
        });
        self.push_report(base.rect);
    }

    /// Samples one document pixel via a 1×1 composite instead of blending the
    /// whole frame (eyedropper / long-press pick on mobile).
    fn sample_color(&self, x: f32, y: f32) -> Option<[u8; 4]> {
        let (width, height) = self.size();
        if width == 0 || height == 0 {
            return None;
        }
        let px = ((x.clamp(0.0, 1.0) * width as f32).floor() as u32).min(width - 1);
        let py = ((y.clamp(0.0, 1.0) * height as f32).floor() as u32).min(height - 1);
        let bytes = self.document.composite_rect(px, py, 1, 1);
        if bytes.len() < 4 {
            return None;
        }
        Some([bytes[0], bytes[1], bytes[2], bytes[3]])
    }

    /// Normalized pointer coordinates → document pixels.
    fn to_px(&self, x: f32, y: f32) -> (f32, f32) {
        (
            x.clamp(0.0, 1.0) * self.document.width() as f32,
            y.clamp(0.0, 1.0) * self.document.height() as f32,
        )
    }

    /// Test-only: region and byte size of the newest undo step.
    #[cfg(test)]
    pub fn undo_step_stats(&self) -> (Option<(u32, u32, u32, u32)>, usize) {
        (self.document.undo_step_rect(), self.document.undo_step_bytes())
    }

    /// Name of the edit the next undo would reverse.
    pub fn undo_label(&self) -> Option<&str> {
        self.document.peek_undo_label()
    }

    /// Authoritative current history revision (`0` at initial open state).
    pub fn current_rev(&self) -> u64 {
        self.document.current_rev()
    }

    /// Next forward revision id to be allocated on the next edit.
    pub fn next_rev(&self) -> u64 {
        self.document.next_rev()
    }

    /// Number of undoable steps currently in the stack.
    pub fn undo_depth(&self) -> u32 {
        self.document.undo_depth() as u32
    }

    /// Number of redoable steps currently in the stack.
    pub fn redo_depth(&self) -> u32 {
        self.document.redo_depth() as u32
    }

    /// Ensures future forward edits allocate revisions strictly at or above `min_next`.
    pub fn bump_next_rev(&mut self, min_next: u64) {
        self.document.bump_next_rev(min_next);
    }

    /// Compact JSON snapshot of history cursor & stack depths shared by wasm and C ABI.
    pub fn history_state_json(&self) -> String {
        json!({
            "rev": self.document.current_rev(),
            "parent": self.document.undo_parent_rev(),
            "nextRev": self.document.next_rev(),
            "undoDepth": self.document.undo_depth(),
            "totalUndoDepth": self.document.total_undo_depth(),
            "redoDepth": self.document.redo_depth(),
            "undoLabel": self.document.peek_undo_label().unwrap_or(""),
            "pendingSpillSteps": self.document.pending_spill_len(),
            "spilledChunks": self.document.spilled_chunk_count(),
            "needsSpillLoad": self.document.needs_spill_load()
        })
        .to_string()
    }

    /// Encodes up to `max_steps` oldest pending-spill steps into `(meta, hcpu_bytes)`.
    pub fn peek_spill_chunk(&self, max_steps: usize) -> Option<(hcp_document::SpillChunkMeta, Vec<u8>)> {
        self.document.peek_spill_chunk(max_steps)
    }

    /// Marks a previously peeked cold undo chunk as durably stored and frees its RAM.
    pub fn confirm_spill_chunk(&mut self, meta: hcp_document::SpillChunkMeta) -> bool {
        self.document.confirm_spill_chunk(meta)
    }

    /// Restores a durably stored cold undo chunk back to the bottom of the hot undo stack.
    pub fn restore_spill_chunk(&mut self, chunk_id: u32, bytes: &[u8]) -> Result<(), &'static str> {
        self.document.restore_spill_chunk(chunk_id, bytes)
    }

    /// Records one undo/redo dirty rectangle into `self.reports` for incremental present.
    fn record_history_dirty(&mut self, dirty: Option<(u32, u32, u32, u32)>) {
        if let Some((x, y, width, height)) = dirty {
            if width > 0 && height > 0 {
                self.reports.push(DirtyRect { x, y, width, height });
            }
        }
    }

    /// Undoes the last stroke or layer edit and accumulates its dirty rectangle for incremental present.
    pub fn undo(&mut self) -> bool {
        let prior = std::mem::take(&mut self.reports);
        self.reset_gesture();
        self.reports = prior;
        let Some(outcome) = self.document.undo_with_dirty() else {
            return false;
        };
        self.record_history_dirty(outcome.dirty);
        true
    }

    /// Redoes the last undone step and accumulates its dirty rectangle for incremental present.
    pub fn redo(&mut self) -> bool {
        let prior = std::mem::take(&mut self.reports);
        self.reset_gesture();
        self.reports = prior;
        let Some(outcome) = self.document.redo_with_dirty() else {
            return false;
        };
        self.record_history_dirty(outcome.dirty);
        true
    }

    /// Returns the source-over frame, paper included. Onion skin is preview only.
    pub fn frame(&self) -> Vec<u8> {
        self.document.preview_bytes()
    }

    /// Current-frame composite without onion skin or `exclude_from_export` guide layers.
    pub fn export_composite(&self) -> Vec<u8> {
        self.document.composite_for_export().bytes
    }

    /// One animation frame without onion skin or `exclude_from_export` guide layers.
    pub fn export_frame_at(&self, frame: u32) -> Vec<u8> {
        if self.document.is_animation() {
            let Some(anim) = self.document.animation_state() else {
                return Vec::new();
            };
            if frame >= anim.frame_count {
                return Vec::new();
            }
            return self.document.composite_frame_for_export(frame, false);
        }
        if frame == 0 {
            self.export_composite()
        } else {
            Vec::new()
        }
    }

    /// One animation frame composited onto a transparent background (guide layers & bottom static bg skipped).
    pub fn export_frame_at_transparent(&self, frame: u32) -> Vec<u8> {
        if self.document.is_animation() {
            let Some(anim) = self.document.animation_state() else {
                return Vec::new();
            };
            if frame >= anim.frame_count {
                return Vec::new();
            }
            return self.document.composite_frame_for_export(frame, true);
        }
        if frame == 0 {
            self.document.composite_frame_for_export(0, true)
        } else {
            Vec::new()
        }
    }
    /// Runs one animation command and returns the timeline JSON.
    pub fn animation(&mut self, command_json: &str) -> String {
        let command = match serde_json::from_str::<Value>(command_json) {
            Ok(command) => command,
            Err(_) => return fail("bad_command"),
        };
        let op = command.get("op").and_then(Value::as_str).unwrap_or("query");
        let ok = match op {
            "query" => true,
            "frame" => self.document.set_frame(command.get("frame").and_then(Value::as_u64).unwrap_or(0) as u32),
            "blank" => self.document.add_blank_frame(),
            "duplicate" => self.document.duplicate_frame(),
            "delete" => self.document.delete_frame(),
            "move" => self.document.move_frame(command.get("delta").and_then(Value::as_i64).unwrap_or(0) as i32),
            "moveCel" => self.document.move_cel(
                command.get("id").and_then(Value::as_str).unwrap_or(""),
                command.get("from").and_then(Value::as_u64).unwrap_or(0) as u32,
                command.get("to").and_then(Value::as_u64).unwrap_or(0) as u32,
            ),
            "hold" => self.document.set_hold(
                command.get("id").and_then(Value::as_str).unwrap_or(""),
                command.get("frame").and_then(Value::as_u64).unwrap_or(0) as u32,
                command.get("frames").and_then(Value::as_u64).unwrap_or(1) as u32,
            ),
            "animated" => self.document.set_layer_animated(
                command.get("id").and_then(Value::as_str).unwrap_or(""),
                command.get("value").and_then(Value::as_bool).unwrap_or(true),
            ),
            "fps" => self.document.set_fps(command.get("value").and_then(Value::as_u64).unwrap_or(12) as u32),
            "loop" => self.document.set_looping(command.get("value").and_then(Value::as_bool).unwrap_or(true)),
            "enable" => self.document.enable_animation(),
            "playMode" => self.document.set_play_mode(command.get("value").and_then(Value::as_u64).unwrap_or(1) as u8),
            "onionLook" => self.document.set_onion_look(
                command.get("opacity").and_then(Value::as_u64).unwrap_or(70) as u8,
                command.get("blend").and_then(Value::as_bool).unwrap_or(false),
            ),
            "onion" => self.document.set_onion(
                command.get("before").and_then(Value::as_u64).unwrap_or(1) as u8,
                command.get("after").and_then(Value::as_u64).unwrap_or(1) as u8,
                rgb_field(command.get("prev"), [220, 64, 64]),
                rgb_field(command.get("next"), [64, 180, 96]),
            ),
            "onionPreview" => {
                self.document
                    .set_onion_preview(command.get("value").and_then(Value::as_bool).unwrap_or(false));
                true
            }
            "audio.set" => {
                let asset_id = command.get("assetId").and_then(Value::as_str).unwrap_or("").to_string();
                let file_name = command.get("fileName").and_then(Value::as_str).unwrap_or("").to_string();
                let mime_type = command.get("mimeType").and_then(Value::as_str).unwrap_or("").to_string();
                let duration_ms = command.get("durationMs").and_then(Value::as_u64).unwrap_or(0);
                let offset_ms = command.get("offsetMs").and_then(Value::as_i64).unwrap_or(0);
                let volume = command.get("volume").and_then(Value::as_f64).unwrap_or(1.0) as f32;
                let muted = command.get("muted").and_then(Value::as_bool).unwrap_or(false);
                self.document.set_reference_audio(hcp_document::ReferenceAudioMeta {
                    asset_id,
                    file_name,
                    mime_type,
                    duration_ms,
                    offset_ms,
                    volume,
                    muted,
                })
            }
            "audio.update" => {
                let offset_ms = command.get("offsetMs").and_then(Value::as_i64);
                let volume = command.get("volume").and_then(Value::as_f64).map(|v| v as f32);
                let muted = command.get("muted").and_then(Value::as_bool);
                self.document.update_reference_audio(offset_ms, volume, muted)
            }
            "audio.clear" => self.document.clear_reference_audio(),
            "marker.set" => {
                let id = command.get("id").and_then(Value::as_str).map(str::to_string);
                let frame = command
                    .get("frame")
                    .and_then(Value::as_u64)
                    .map(|v| v as u32)
                    .unwrap_or_else(|| {
                        self.document.animation_state().map(|a| a.current).unwrap_or(0)
                    });
                let label = command.get("label").and_then(Value::as_str).unwrap_or("").to_string();
                let color = command.get("color").and_then(Value::as_str).map(str::to_string);
                self.document.set_marker(id, frame, label, color).is_some()
            }
            "marker.delete" => {
                let id = command.get("id").and_then(Value::as_str).unwrap_or("");
                self.document.delete_marker(id)
            }
            "tag.set" => {
                let id = command.get("id").and_then(Value::as_str).map(str::to_string);
                let name = command.get("name").and_then(Value::as_str).unwrap_or("").to_string();
                let start = command.get("startFrame").and_then(Value::as_u64).unwrap_or(0) as u32;
                let end = command.get("endFrame").and_then(Value::as_u64).unwrap_or(start as u64) as u32;
                let color = command.get("color").and_then(Value::as_str).map(str::to_string);
                self.document.set_tag(id, name, start, end, color).is_some()
            }
            "tag.delete" => {
                let id = command.get("id").and_then(Value::as_str).unwrap_or("");
                self.document.delete_tag(id)
            }
            "playRange" => {
                let start = command.get("start").and_then(Value::as_u64).unwrap_or(0) as u32;
                let end = command.get("end").and_then(Value::as_u64).unwrap_or(0) as u32;
                let tag_id = command.get("tagId").and_then(Value::as_str).map(str::to_string);
                self.document.set_play_range(start, end, tag_id)
            }
            "linkCel" => self.document.link_cel(
                command.get("id").and_then(Value::as_str).unwrap_or(""),
                command.get("srcFrame").and_then(Value::as_u64).unwrap_or(0) as u32,
                command.get("dstFrame").and_then(Value::as_u64).unwrap_or(0) as u32,
            ),
            "unlinkCel" => self.document.unlink_cel(
                command.get("id").and_then(Value::as_str).unwrap_or(""),
                command.get("frame").and_then(Value::as_u64).unwrap_or(0) as u32,
            ),
            _ => return fail("bad_command"),
        };
        if !ok && op != "query" {
            return fail("rejected");
        }
        self.animation_json()
    }

    /// Timeline snapshot for the shell. Still documents return `{ "animation": false }`.
    pub fn animation_json(&self) -> String {
        let Some(anim) = self.document.animation_state() else {
            return json!({ "ok": true, "animation": false }).to_string();
        };
        let layers: Vec<Value> = self
            .document
            .layers()
            .into_iter()
            .map(|layer| {
                let cels = self.document.cel_frames(&layer.id);
                let painted: Vec<bool> = cels
                    .iter()
                    .map(|frame| self.document.cel_has_paint(&layer.id, *frame))
                    .collect();
                let holds: Vec<u32> = cels
                    .iter()
                    .map(|frame| self.document.cel_hold_end(&layer.id, *frame).unwrap_or(*frame))
                    .collect();
                let linked: Vec<u64> = cels
                    .iter()
                    .map(|frame| self.document.cel_link_group(&layer.id, *frame).unwrap_or(0))
                    .collect();
                json!({
                    "id": layer.id,
                    "name": layer.name,
                    "animated": layer.animated,
                    "cels": cels,
                    "painted": painted,
                    "holds": holds,
                    "linked": linked,
                })
            })
            .collect();
        let audio_json = match &anim.audio {
            Some(audio) => json!({
                "assetId": audio.asset_id,
                "fileName": audio.file_name,
                "mimeType": audio.mime_type,
                "durationMs": audio.duration_ms,
                "offsetMs": audio.offset_ms,
                "volume": audio.volume,
                "muted": audio.muted,
            }),
            None => Value::Null,
        };
        let markers_json: Vec<Value> = anim
            .markers
            .iter()
            .map(|m| {
                json!({
                    "id": m.id,
                    "frame": m.frame,
                    "label": m.label,
                    "color": m.color,
                })
            })
            .collect();
        let tags_json: Vec<Value> = anim
            .tags
            .iter()
            .map(|t| {
                json!({
                    "id": t.id,
                    "name": t.name,
                    "startFrame": t.start_frame,
                    "endFrame": t.end_frame,
                    "color": t.color,
                })
            })
            .collect();
        json!({
            "ok": true,
            "animation": true,
            "frameCount": anim.frame_count,
            "current": anim.current,
            "fps": anim.fps,
            "looping": anim.looping,
            "playMode": anim.play_mode,
            "onionOpacity": anim.onion_opacity,
            "onionBlend": anim.onion_blend,
            "playStart": anim.play_start,
            "playEnd": anim.play_end,
            "onionBefore": anim.onion_before,
            "onionAfter": anim.onion_after,
            "onionPrev": anim.onion_prev,
            "onionNext": anim.onion_next,
            "onionOn": self.document.onion_preview(),
            "active": self.document.active_id(),
            "audio": audio_json,
            "markers": markers_json,
            "tags": tags_json,
            "activeTagId": anim.active_tag_id,
            "uniqueCelCount": self.document.unique_cel_buffer_count(),
            "uniqueCelSoftLimit": 360,
            "layers": layers,
        })
        .to_string()
    }

    /// Downsampled thumbnail of one layer on one frame. Other layers are not included.
    pub fn cel_thumb_at(&self, id: &str, frame: u32, max_size: u32) -> Option<(u32, u32, Vec<u8>)> {
        let rgba = self.document.layer_frame_rgba(id, frame)?;
        thumb_rgba(&rgba, self.size(), max_size)
    }

    /// Downsampled composite of one frame, without onion skin. Empty when out of range.
    pub fn frame_thumb_at(&self, frame: u32, max_size: u32) -> Option<(u32, u32, Vec<u8>)> {
        let bytes = if self.document.is_animation() {
            self.document.composite_frame(frame)
        } else {
            self.document.composite().bytes
        };
        thumb_rgba(&bytes, self.size(), max_size)
    }

    /// Returns one preview rectangle. Onion skin stays in this rectangle while the preview is on.
    pub fn frame_rect(&self, x: u32, y: u32, width: u32, height: u32) -> Vec<u8> {
        self.document.preview_rect(x, y, width, height)
    }

    /// Runs one layer command. The JSON shape is shared by wasm and the C ABI.
    pub fn layer(&mut self, command_json: &str) -> String {
        let command = match serde_json::from_str::<Value>(command_json) {
            Ok(command) => command,
            Err(_) => return fail("bad_command"),
        };
        let op = command.get("op").and_then(Value::as_str).unwrap_or("");
        if op != "list" && self.shape_editing && self.shape.is_some() {
            let _ = self.commit_open_shape();
        }
        let id = command.get("id").and_then(Value::as_str).unwrap_or("");
        let ok = match op {
            "list" => true,
            "add" => {
                let name = command.get("name").and_then(Value::as_str).unwrap_or("");
                self.document.add_layer(name);
                true
            }
            "delete" => self.document.delete_layer(id),
            "visible" => self.document.set_visible(id, command.get("value").and_then(Value::as_bool).unwrap_or(true)),
            "lock" => self.document.set_locked(id, command.get("value").and_then(Value::as_bool).unwrap_or(false)),
            "opacity" => self.document.set_opacity(id, command.get("value").and_then(Value::as_f64).unwrap_or(1.0) as f32),
            "opacityPreview" => self
                .document
                .set_opacity_preview(id, command.get("value").and_then(Value::as_f64).unwrap_or(1.0) as f32),
            "alphaLock" => self
                .document
                .set_alpha_lock(id, command.get("value").and_then(Value::as_bool).unwrap_or(false)),
            "clipping" => self
                .document
                .set_clipping(id, command.get("value").and_then(Value::as_bool).unwrap_or(false)),
            "reference" => self
                .document
                .set_reference(id, command.get("value").and_then(Value::as_bool).unwrap_or(false)),
            "excludeFromExport" => self
                .document
                .set_exclude_from_export(id, command.get("value").and_then(Value::as_bool).unwrap_or(false)),
            "tagColor" => self
                .document
                .set_tag_color(id, command.get("value").and_then(Value::as_u64).unwrap_or(0) as u8),
            "duplicate" => self.document.duplicate_layer(id).is_some(),
            "fill" => {
                let rgba = parse_rgba_field(command.get("rgba"));
                self.document.fill_layer(id, rgba)
            }
            "flipH" => self.document.flip_layer(id, true),
            "flipV" => self.document.flip_layer(id, false),
            "invert" => self.document.invert_layer(id),
            "selectAlpha" => self.document.select_layer_alpha(id),
            "stampVisible" => self.document.stamp_visible().is_some(),
            "deleteHidden" => self.document.delete_hidden_layers(),
            "filterBegin" => self.document.begin_filter_preview(id),
            "filterPreview" => match parse_filter_op(&command) {
                Some(filter_op) => self.document.update_filter_preview(filter_op),
                None => return fail("bad_command"),
            },
            "filterCommit" => {
                let label = command.get("label").and_then(Value::as_str).unwrap_or("图层滤镜");
                self.document.commit_filter_preview(label)
            }
            "filterCancel" => self.document.cancel_filter_preview(),
            "filterApply" => {
                let Some(filter_op) = parse_filter_op(&command) else {
                    return fail("bad_command");
                };
                let label = command.get("label").and_then(Value::as_str).unwrap_or("图层滤镜");
                self.document.begin_filter_preview(id)
                    && self.document.update_filter_preview(filter_op)
                    && self.document.commit_filter_preview(label)
            }
            "rename" => self.document.rename(id, command.get("name").and_then(Value::as_str).unwrap_or("")),
            "move" => self.document.move_layer(id, command.get("delta").and_then(Value::as_i64).unwrap_or(0) as i32),
            "active" => self.document.set_active(id),
            "clear" => self.document.clear_layer(id),
            "mergeDown" => self.document.merge_down(id),
            "mergeSelected" => {
                let ids = command
                    .get("ids")
                    .and_then(Value::as_array)
                    .map(|ids| {
                        ids.iter()
                            .filter_map(|id| id.as_str().map(str::to_string))
                            .collect::<Vec<_>>()
                    })
                    .unwrap_or_default();
                self.document.merge_selected(&ids)
            }
            "blend" => self.document.set_blend(id, command.get("blend").and_then(Value::as_str).unwrap_or("")),
            "mask" => self.document.set_mask_enabled(id, command.get("value").and_then(Value::as_bool).unwrap_or(false)),
            "maskEditing" => {
                self.document.set_mask_editing(command.get("value").and_then(Value::as_bool).unwrap_or(false));
                true
            }
            "group" => {
                let name = command.get("name").and_then(Value::as_str).unwrap_or("");
                self.document.create_group(name);
                true
            }
            "parent" => self.document.set_parent(id, command.get("parentId").and_then(Value::as_str).unwrap_or("")),
            "insert" => self.document.insert_layer(
                id,
                command.get("parentId").and_then(Value::as_str).unwrap_or(""),
                command.get("index").and_then(Value::as_u64).unwrap_or(0) as usize,
            ),
            "moveLayers" => {
                let ids = command
                    .get("ids")
                    .and_then(Value::as_array)
                    .map(|ids| ids.iter().filter_map(|id| id.as_str().map(str::to_string)).collect::<Vec<_>>())
                    .unwrap_or_default();
                self.document.move_layers(
                    &ids,
                    command.get("parentId").and_then(Value::as_str).unwrap_or(""),
                    command.get("index").and_then(Value::as_u64).unwrap_or(0) as usize,
                )
            }
            _ => return fail("bad_command"),
        };
        if !ok {
            return fail("rejected");
        }
        json!({
            "ok": true,
            "active": self.document.active_id(),
            "layers": layer_json(self.document.layers())
        })
        .to_string()
    }

    /// Runs one plugin document request: transaction, plugin data, or a size snapshot.
    pub fn plugin_doc(&mut self, command_json: &str) -> String {
        let command = match serde_json::from_str::<Value>(command_json) {
            Ok(command) => command,
            Err(_) => return fail("bad_command"),
        };
        let op = command.get("op").and_then(Value::as_str).unwrap_or("");
        match op {
            "begin" => {
                let title = command.get("title").and_then(Value::as_str).unwrap_or("插件");
                self.document.begin_plugin_transaction(title);
                json!({ "ok": true }).to_string()
            }
            "commit" => {
                self.document.commit_plugin_transaction();
                json!({ "ok": true }).to_string()
            }
            "rollback" => {
                self.document.rollback_plugin_transaction();
                json!({ "ok": true }).to_string()
            }
            "dataGet" => json!({ "ok": true, "data": self.document.plugin_data_json() }).to_string(),
            "dataSet" => {
                let raw = command.get("data").and_then(Value::as_str).unwrap_or("");
                if self.document.set_plugin_data_json(raw) {
                    json!({ "ok": true }).to_string()
                } else {
                    fail("bad_plugin_data")
                }
            }
            "snapshot" => {
                let bounds = self.selection_bounds();
                json!({
                    "ok": true,
                    "width": self.document.width(),
                    "height": self.document.height(),
                    "active": self.document.active_id(),
                    "revision": self.document.current_rev(),
                    "modified": self.document.current_rev() > 0,
                    "layerRows": layer_json(self.document.layers()),
                    "selection": bounds.map(|(x, y, width, height)| json!({
                        "x": x, "y": y, "width": width, "height": height
                    })),
                })
                .to_string()
            }
            "layerRename" => {
                let id = command.get("id").and_then(Value::as_str).unwrap_or("").to_string();
                let name = command.get("name").and_then(Value::as_str).unwrap_or("").to_string();
                let ok = self.document.rename(&id, &name);
                self.plugin_layer_flag(ok)
            }
            "layerVisible" => {
                let id = command.get("id").and_then(Value::as_str).unwrap_or("").to_string();
                let value = command.get("value").and_then(Value::as_bool).unwrap_or(true);
                let ok = self.document.set_visible(&id, value);
                self.plugin_layer_flag(ok)
            }
            "layerLock" => {
                let id = command.get("id").and_then(Value::as_str).unwrap_or("").to_string();
                let value = command.get("value").and_then(Value::as_bool).unwrap_or(false);
                let ok = self.document.set_locked(&id, value);
                self.plugin_layer_flag(ok)
            }
            "layerOpacity" => {
                let id = command.get("id").and_then(Value::as_str).unwrap_or("").to_string();
                let value = command.get("value").and_then(Value::as_f64).unwrap_or(1.0) as f32;
                let ok = self.document.set_opacity(&id, value);
                self.plugin_layer_flag(ok)
            }
            "layerBlend" => {
                let id = command.get("id").and_then(Value::as_str).unwrap_or("").to_string();
                let value = command.get("value").and_then(Value::as_str).unwrap_or("normal").to_string();
                let ok = self.document.set_blend(&id, &value);
                self.plugin_layer_flag(ok)
            }
            "selectionRect" => {
                let x = command.get("x").and_then(Value::as_i64).unwrap_or(0) as i32;
                let y = command.get("y").and_then(Value::as_i64).unwrap_or(0) as i32;
                let width = command.get("width").and_then(Value::as_i64).unwrap_or(0) as i32;
                let height = command.get("height").and_then(Value::as_i64).unwrap_or(0) as i32;
                let ok = self.document.select_rect(x, y, width, height);
                self.plugin_layer_flag(ok)
            }
            "strokeBegin" => self.plugin_stroke_begin(&command),
            "strokeAdd" => self.plugin_stroke_add(&command),
            "strokeEnd" => self.plugin_stroke_end(),
            "strokeCancel" => self.plugin_stroke_cancel(),
            "strokeLines" => self.plugin_stroke_lines(&command),
            "styleSet" => self.plugin_style_set(&command),
            "color" => json!({
                "ok": true,
                "foreground": self.plugin_color,
                "background": self.plugin_color2,
            })
            .to_string(),
            "brush" => json!({
                "ok": true,
                "name": self.stroke.active_preset_id,
                "size": self.plugin_diameter,
                "opacity": f32::from(self.plugin_color[3]) / 255.0,
                "tool": if self.plugin_erase { "eraser" } else { "brush" },
            })
            .to_string(),
            _ => fail("bad_command"),
        }
    }

    /// Turns a document edit result into the plugin JSON reply.
    fn plugin_layer_flag(&self, ok: bool) -> String {
        if ok {
            json!({ "ok": true }).to_string()
        } else {
            fail("rejected")
        }
    }

    /// Opens one plugin stroke and starts a single undo transaction.
    fn plugin_stroke_begin(&mut self, command: &Value) -> String {
        if self.plugin_stroke_open {
            let _ = self.plugin_stroke_cancel();
        }
        self.plugin_style_set(command);
        self.document.begin_plugin_transaction("插件笔画");
        self.plugin_stroke_open = true;
        self.plugin_last_ms = 0.0;
        json!({ "ok": true }).to_string()
    }

    /// Adds one plugin sample. Coordinates are document pixels.
    fn plugin_stroke_add(&mut self, command: &Value) -> String {
        if !self.plugin_stroke_open {
            return fail("no_stroke");
        }
        let sample = command.get("sample").cloned().unwrap_or(json!({}));
        let phase = if self.plugin_last_ms == 0.0 { Phase::Begin } else { Phase::Move };
        let built = self.plugin_sample(phase, &sample);
        let ok = self.stroke(built);
        if ok {
            json!({ "ok": true }).to_string()
        } else {
            fail("stroke_failed")
        }
    }

    /// Finishes the plugin stroke and keeps it as one undo step.
    fn plugin_stroke_end(&mut self) -> String {
        if self.plugin_stroke_open {
            let sample = Sample {
                phase: Phase::End,
                x: self.last.map(|point| point.0).unwrap_or(0.0),
                y: self.last.map(|point| point.1).unwrap_or(0.0),
                pressure: 0.0,
                diameter: self.plugin_diameter,
                color: self.plugin_color,
                color2: self.plugin_color2,
                erase: self.plugin_erase,
                tool: if self.plugin_erase { Tool::Eraser } else { Tool::Brush },
                filled: false,
                dtime: 0.016,
                xtilt: 0.0,
                ytilt: 0.0,
            };
            let _ = self.stroke(sample);
            self.document.commit_plugin_transaction();
            self.plugin_stroke_open = false;
        }
        json!({ "ok": true }).to_string()
    }

    /// Rolls the open plugin stroke back.
    fn plugin_stroke_cancel(&mut self) -> String {
        if self.plugin_stroke_open {
            let sample = Sample {
                phase: Phase::Cancel,
                x: 0.0,
                y: 0.0,
                pressure: 0.0,
                diameter: self.plugin_diameter,
                color: self.plugin_color,
                color2: self.plugin_color2,
                erase: self.plugin_erase,
                tool: Tool::Brush,
                filled: false,
                dtime: 0.0,
                xtilt: 0.0,
                ytilt: 0.0,
            };
            let _ = self.stroke(sample);
            self.document.rollback_plugin_transaction();
            self.plugin_stroke_open = false;
        }
        json!({ "ok": true }).to_string()
    }

    /// Executes an entire batch of plugin polylines (`"lines": [[sample, ...], ...]`) inside one shared
    /// plugin transaction so multi-petal / procedural brushes run in a single call with O(1) undo cost.
    fn plugin_stroke_lines(&mut self, command: &Value) -> String {
        if self.plugin_stroke_open {
            let _ = self.plugin_stroke_end();
        }
        self.plugin_style_set(command);
        let Some(lines) = command.get("lines").and_then(Value::as_array) else {
            return fail("bad_lines");
        };
        if lines.is_empty() {
            return json!({ "ok": true }).to_string();
        }
        self.document.begin_plugin_transaction("插件笔画");
        for line in lines {
            let Some(points) = line.as_array() else {
                continue;
            };
            if points.is_empty() {
                continue;
            }
            self.plugin_last_ms = 0.0;
            let mut drew = false;
            for (idx, pt) in points.iter().enumerate() {
                let phase = if idx == 0 { Phase::Begin } else { Phase::Move };
                let built = self.plugin_sample(phase, pt);
                if self.stroke(built) {
                    drew = true;
                }
            }
            if drew || self.last.is_some() {
                let end_sample = Sample {
                    phase: Phase::End,
                    x: self.last.map(|point| point.0).unwrap_or(0.0),
                    y: self.last.map(|point| point.1).unwrap_or(0.0),
                    pressure: 0.0,
                    diameter: self.plugin_diameter,
                    color: self.plugin_color,
                    color2: self.plugin_color2,
                    erase: self.plugin_erase,
                    tool: if self.plugin_erase { Tool::Eraser } else { Tool::Brush },
                    filled: false,
                    dtime: 0.016,
                    xtilt: 0.0,
                    ytilt: 0.0,
                };
                let _ = self.stroke(end_sample);
            }
        }
        self.document.commit_plugin_transaction();
        json!({ "ok": true }).to_string()
    }

    /// Remembers the brush the plugin stroke should use.
    fn plugin_style_set(&mut self, command: &Value) -> String {
        if let Some(size) = command.get("size").and_then(Value::as_f64) {
            self.plugin_diameter = size as f32;
        }
        if command.get("color").is_some() {
            self.plugin_color = parse_rgba_field(command.get("color"));
        }
        if command.get("color2").is_some() {
            self.plugin_color2 = parse_rgba_field(command.get("color2"));
        }
        if let Some(erase) = command.get("erase").and_then(Value::as_bool) {
            self.plugin_erase = erase;
        }
        json!({ "ok": true }).to_string()
    }

    /// Builds one engine sample from a plugin pointer sample in document pixels.
    fn plugin_sample(&mut self, phase: Phase, sample: &Value) -> Sample {
        let width = self.document.width().max(1) as f32;
        let height = self.document.height().max(1) as f32;
        let x = sample.get("x").and_then(Value::as_f64).unwrap_or(0.0) as f32 / width;
        let y = sample.get("y").and_then(Value::as_f64).unwrap_or(0.0) as f32 / height;
        let pressure = sample
            .get("pressure")
            .and_then(Value::as_f64)
            .map(|value| value as f32)
            .unwrap_or(0.5);
        let time = sample.get("time").and_then(Value::as_f64).unwrap_or(self.plugin_last_ms + 16.0);
        let dtime = if self.plugin_last_ms <= 0.0 {
            5.001
        } else {
            ((time - self.plugin_last_ms) / 1000.0).max(0.0001)
        };
        self.plugin_last_ms = time;
        Sample {
            phase,
            x,
            y,
            pressure,
            diameter: self.plugin_diameter,
            color: self.plugin_color,
            color2: self.plugin_color2,
            erase: self.plugin_erase || sample.get("eraser").and_then(Value::as_bool).unwrap_or(false),
            tool: if self.plugin_erase { Tool::Eraser } else { Tool::Brush },
            filled: false,
            dtime,
            xtilt: sample.get("tilt_x").and_then(Value::as_f64).unwrap_or(0.0) as f32,
            ytilt: sample.get("tilt_y").and_then(Value::as_f64).unwrap_or(0.0) as f32,
        }
    }

    /// Replaces the picture with a flattened RGBA buffer and drops the undo log.
    pub fn load_rgba(&mut self, bytes: &[u8]) -> bool {
        self.shape_editing = false;
        self.last = None;
        self.shape = None;
        self.select = None;
        self.document.cancel_stroke();
        self.document.load_rgba(bytes)
    }

    /// True when a document selection is active.
    pub fn has_selection(&self) -> bool {
        self.document.has_selection()
    }

    /// Selection bounds as `(x, y, width, height)` in document pixels.
    pub fn selection_bounds(&self) -> Option<(u32, u32, u32, u32)> {
        self.document.selection_bounds()
    }

    /// Selects the screen rectangle whose corners are already in document pixels.
    /// A later view rotation keeps this quad on the same pixels.
    pub fn select_view_rect(&mut self, quad: [(f32, f32); 4]) -> bool {
        if self.shape_editing && self.shape.is_some() {
            let _ = self.commit_open_shape();
        }
        let (width, height) = self.size();
        let mask = mask_from_lasso(width, height, &quad);
        self.select = None;
        self.document.apply_selection(mask, self.selection_mode)
    }

    /// Selects the whole canvas. Keeps the active selection mode out of the decision.
    pub fn select_all(&mut self) -> bool {
        if self.shape_editing && self.shape.is_some() {
            let _ = self.commit_open_shape();
        }
        self.select = None;
        self.document.select_all()
    }

    /// Closed boundary loops of the current selection, for marching ants.
    pub fn selection_outline(&self) -> Option<Vec<Vec<(f32, f32)>>> {
        self.document.selection_outline()
    }

    /// JSON `{ "loops": [[x, y, ...], ...] }` of the current selection boundary.
    /// Both bindings return this exact shape so the shells share one parser.
    pub fn selection_outline_json(&self) -> String {
        let Some(loops) = self.selection_outline() else {
            return "{\"loops\":[]}".to_string();
        };
        let encoded: Vec<String> = loops
            .into_iter()
            .map(|points| {
                let nums: Vec<String> = points
                    .into_iter()
                    .flat_map(|(x, y)| [x.to_string(), y.to_string()])
                    .collect();
                format!("[{}]", nums.join(","))
            })
            .collect();
        format!("{{\"loops\":[{}]}}", encoded.join(","))
    }

    /// Copies the A8 selection mask, or empty when none.
    pub fn selection_mask(&self) -> Vec<u8> {
        self.document.selection_mask().map(|mask| mask.to_vec()).unwrap_or_default()
    }

    /// Inverts the document selection.
    pub fn invert_selection(&mut self) -> bool {
        if self.shape_editing && self.shape.is_some() {
            let _ = self.commit_open_shape();
        }
        self.select = None;
        self.document.invert_selection()
    }

    /// Clears the document selection.
    pub fn clear_selection(&mut self) -> bool {
        if self.shape_editing && self.shape.is_some() {
            let _ = self.commit_open_shape();
        }
        self.select = None;
        self.document.clear_selection()
    }

    /// Copies the active layer's selected pixels into the session clipboard.
    pub fn copy_selection(&mut self) -> bool {
        if self.shape_editing && self.shape.is_some() {
            let _ = self.commit_open_shape();
        }
        self.select = None;
        self.document.copy_selection()
    }

    /// Copies the selection, then clears those pixels. The selection stays.
    pub fn cut_selection(&mut self) -> bool {
        if self.shape_editing && self.shape.is_some() {
            let _ = self.commit_open_shape();
        }
        self.select = None;
        self.document.cut_selection()
    }

    /// Pastes the session clipboard onto the active layer at the copied position.
    pub fn paste_selection(&mut self) -> bool {
        if self.shape_editing && self.shape.is_some() {
            let _ = self.commit_open_shape();
        }
        self.select = None;
        self.document.paste_selection()
    }

    /// True when a copied selection can be pasted onto the current canvas.
    pub fn has_selection_clipboard(&self) -> bool {
        self.document.has_selection_clipboard()
    }

    /// Serializes layers and capped undo/redo for document snapshots.
    pub fn export_state(&self) -> Vec<u8> {
        self.document.export_state()
    }

    /// Serializes the picture without undo, for autosave drafts.
    pub fn export_draft(&self) -> Vec<u8> {
        self.document.export_draft()
    }

    /// Restores a prior [`export_state`](Self::export_state) blob into this session.
    pub fn import_state(&mut self, bytes: &[u8]) -> bool {
        self.shape_editing = false;
        self.last = None;
        self.shape = None;
        self.select = None;
        self.document.cancel_stroke();
        self.document.import_state(bytes).is_ok()
    }

    /// Opaque paper RGBA under the stack.
    pub fn paper(&self) -> [u8; 4] {
        self.document.paper()
    }

    /// Straight RGBA of one paint layer, if it exists.
    pub fn layer_rgba(&self, id: &str) -> Option<Vec<u8>> {
        self.document.layer_rgba(id)
    }

    /// Downsampled straight RGBA thumbnail for one paint layer, fitting within `max_size`.
    /// Returns `(thumb_width, thumb_height, rgba_bytes)` so hosts avoid transferring full-layer buffers.
    pub fn layer_thumb_rgba(&self, id: &str, max_size: u32) -> Option<(u32, u32, Vec<u8>)> {
        let rgba = self.document.layer_rgba(id)?;
        let (w, h) = self.size();
        if w == 0 || h == 0 || max_size == 0 || rgba.len() != (w as usize) * (h as usize) * 4 {
            return None;
        }
        let scale = (max_size as f32 / w.max(h) as f32).min(1.0);
        let tw = ((w as f32 * scale).round() as u32).max(1);
        let th = ((h as f32 * scale).round() as u32).max(1);
        let mut out = vec![0u8; (tw as usize) * (th as usize) * 4];
        for y in 0..th {
            let sy = ((y as u64 * h as u64) / th as u64).min((h - 1) as u64) as usize;
            let row_src = sy * w as usize;
            let row_dst = (y as usize) * (tw as usize);
            for x in 0..tw {
                let sx = ((x as u64 * w as u64) / tw as u64).min((w - 1) as u64) as usize;
                let src = (row_src + sx) * 4;
                let dst = (row_dst + x as usize) * 4;
                out[dst..dst + 4].copy_from_slice(&rgba[src..src + 4]);
            }
        }
        Some((tw, th, out))
    }

    /// Downsampled composited RGBA thumbnail of the whole document, fitting within `max_size`.
    /// Uses box-filter area averaging so thin strokes stay visible in gallery cards, and keeps
    /// Rust as the sole pixel authority across all 7 platform shells.
    pub fn frame_thumb_rgba(&self, max_size: u32) -> Option<(u32, u32, Vec<u8>)> {
        let (w, h) = self.size();
        if w == 0 || h == 0 || max_size == 0 {
            return None;
        }
        let rgba = self.document.composite().bytes;
        if rgba.len() != (w as usize) * (h as usize) * 4 {
            return None;
        }
        let scale = (max_size as f32 / w.max(h) as f32).min(1.0);
        let tw = ((w as f32 * scale).round() as u32).max(1);
        let th = ((h as f32 * scale).round() as u32).max(1);
        if tw == w && th == h {
            return Some((tw, th, rgba));
        }
        let mut out = vec![0u8; (tw as usize) * (th as usize) * 4];
        let w_us = w as usize;
        let h_us = h as usize;
        let tw_us = tw as usize;
        let th_us = th as usize;
        for ty in 0..th_us {
            let y0 = (ty * h_us) / th_us;
            let y1 = (((ty + 1) * h_us) / th_us).max(y0 + 1).min(h_us);
            for tx in 0..tw_us {
                let x0 = (tx * w_us) / tw_us;
                let x1 = (((tx + 1) * w_us) / tw_us).max(x0 + 1).min(w_us);
                let mut r_sum = 0u64;
                let mut g_sum = 0u64;
                let mut b_sum = 0u64;
                let mut a_sum = 0u64;
                let mut count = 0u64;
                for sy in y0..y1 {
                    let row = sy * w_us;
                    for sx in x0..x1 {
                        let off = (row + sx) * 4;
                        r_sum += u64::from(rgba[off]);
                        g_sum += u64::from(rgba[off + 1]);
                        b_sum += u64::from(rgba[off + 2]);
                        a_sum += u64::from(rgba[off + 3]);
                        count += 1;
                    }
                }
                let dst = (ty * tw_us + tx) * 4;
                let half = count / 2;
                out[dst] = ((r_sum + half) / count) as u8;
                out[dst + 1] = ((g_sum + half) / count) as u8;
                out[dst + 2] = ((b_sum + half) / count) as u8;
                out[dst + 3] = ((a_sum + half) / count) as u8;
            }
        }
        Some((tw, th, out))
    }

    /// Active layer id.
    pub fn active_id(&self) -> &str {
        self.document.active_id()
    }

    /// Document size in pixels. Brush coordinates for libmypaint use this space.
    pub fn size(&self) -> (u32, u32) {
        (self.document.width(), self.document.height())
    }

    /// Reads the active layer after a stroke has been committed.
    pub fn snapshot_active_layer(&mut self) -> Option<Vec<u8>> {
        if !self.document.begin_stroke() {
            return None;
        }
        let mut copied = None;
        self.document.paint(|pixels, _, _| copied = Some(pixels.to_vec()));
        self.document.cancel_stroke();
        copied
    }

    /// Gives the host the open layer's straight RGBA so a dab can write it in place.
    pub fn paint_open<F>(&mut self, paint: F) -> bool
    where
        F: FnOnce(&mut [u8], u32, u32),
    {
        self.document.paint(paint)
    }

    /// Copies a straight-RGBA rectangle into the open layer. `rgba` is row-major.
    pub fn blit_rgba(&mut self, x: u32, y: u32, width: u32, height: u32, rgba: &[u8]) -> bool {
        if width == 0 || height == 0 || rgba.len() < (width as usize) * (height as usize) * 4 {
            return false;
        }
        self.document.paint(|pixels, doc_w, doc_h| {
            copy_rect(pixels, doc_w, doc_h, x, y, width, height, rgba);
        })
    }

    /// Copies the open layer out so a brush module can keep painting the same pixels.
    pub fn copy_open_layer(&mut self) -> Option<Vec<u8>> {
        let mut copied = None;
        let ok = self.document.paint(|pixels, _, _| copied = Some(pixels.to_vec()));
        if ok { copied } else { None }
    }
}

/// Computes the 4 document-pixel corners of a rectangle aligned with the screen axes
/// when the canvas is rotated clockwise by `view_rotation` radians.
fn screen_aligned_doc_quad(
    x1: f32,
    y1: f32,
    x2: f32,
    y2: f32,
    view_rotation: f32,
) -> [(f32, f32); 4] {
    let cos_r = view_rotation.cos();
    let sin_r = view_rotation.sin();
    // Screen-horizontal unit vector in document space: R(-rot) * (1, 0) = (cos_r, -sin_r)
    let ux = cos_r;
    let uy = -sin_r;
    // Screen-vertical unit vector in document space: R(-rot) * (0, 1) = (sin_r, cos_r)
    let vx = sin_r;
    let vy = cos_r;
    let dx = x2 - x1;
    let dy = y2 - y1;
    let du = dx * ux + dy * uy;
    let dv = dx * vx + dy * vy;
    [
        (x1, y1),
        (x1 + du * ux, y1 + du * uy),
        (x2, y2),
        (x1 + dv * vx, y1 + dv * vy),
    ]
}

/// Builds the geometric `QuickShape` corresponding to a shape-tool drag from `(x1, y1)` to `(x2, y2)`.
fn build_tool_quick_shape(
    tool: Tool,
    x1: f32,
    y1: f32,
    x2: f32,
    y2: f32,
    view_rotation: f32,
) -> crate::quick_shape::QuickShape {
    use crate::quick_shape::{QPoint, QuickShape};
    match tool {
        Tool::Line => QuickShape::Line {
            a: QPoint::new(x1, y1),
            b: QPoint::new(x2, y2),
        },
        Tool::Rect => {
            let quad = screen_aligned_doc_quad(x1, y1, x2, y2, view_rotation);
            QuickShape::Rect {
                corners: [
                    QPoint::new(quad[0].0, quad[0].1),
                    QPoint::new(quad[1].0, quad[1].1),
                    QPoint::new(quad[2].0, quad[2].1),
                    QPoint::new(quad[3].0, quad[3].1),
                ],
            }
        }
        Tool::Ellipse => {
            let cx = (x1 + x2) * 0.5;
            let cy = (y1 + y2) * 0.5;
            let cos_r = view_rotation.cos();
            let sin_r = view_rotation.sin();
            let dx = x2 - x1;
            let dy = y2 - y1;
            let du = (dx * cos_r - dy * sin_r).abs();
            let dv = (dx * sin_r + dy * cos_r).abs();
            QuickShape::Ellipse {
                cx,
                cy,
                rx: (du * 0.5).max(0.5),
                ry: (dv * 0.5).max(0.5),
                rot: -view_rotation,
            }
        }
        _ => QuickShape::Line {
            a: QPoint::new(x1, y1),
            b: QPoint::new(x2, y2),
        },
    }
}

/// True when a finished geometric shape is large enough to offer post-lift handle editing.
fn shape_has_editable_span(shape: &crate::quick_shape::QuickShape) -> bool {
    use crate::quick_shape::QuickShape;
    match shape {
        QuickShape::Line { a, b } => a.dist(*b) >= 4.0,
        QuickShape::Ellipse { rx, ry, .. } => *rx >= 2.0 && *ry >= 2.0,
        QuickShape::Rect { corners } | QuickShape::Quad { corners } => {
            corners[0].dist(corners[2]) >= 4.0
        }
        QuickShape::Triangle { corners } => {
            corners[0].dist(corners[1]) >= 4.0 || corners[1].dist(corners[2]) >= 4.0
        }
        QuickShape::Arc { a, b, .. } => a.dist(*b) >= 4.0,
        QuickShape::Polyline { points } => points.len() >= 2,
    }
}

/// Document bounding box covered by `geom` with stroke width `diameter`.
fn quick_shape_dirty_rect(
    geom: &crate::quick_shape::QuickShape,
    diameter: f32,
    width: u32,
    height: u32,
) -> DirtyRect {
    use crate::quick_shape::QuickShape;
    let pad = (diameter.max(1.0) * 0.5).ceil() + 2.0;
    let (mut min_x, mut min_y, mut max_x, mut max_y) = match geom {
        QuickShape::Ellipse {
            cx,
            cy,
            rx,
            ry,
            rot,
        } => {
            let c = rot.cos();
            let s = rot.sin();
            let ex = (rx * c).hypot(ry * s);
            let ey = (rx * s).hypot(ry * c);
            (cx - ex, cy - ey, cx + ex, cy + ey)
        }
        QuickShape::Arc { .. } => {
            let pts = crate::quick_shape::sample_shape(geom, 4.0);
            let mut x0 = f32::MAX;
            let mut y0 = f32::MAX;
            let mut x1 = f32::MIN;
            let mut y1 = f32::MIN;
            for p in pts {
                x0 = x0.min(p.x);
                y0 = y0.min(p.y);
                x1 = x1.max(p.x);
                y1 = y1.max(p.y);
            }
            (x0, y0, x1, y1)
        }
        _ => {
            let nodes = crate::quick_shape::shape_nodes(geom);
            let mut x0 = f32::MAX;
            let mut y0 = f32::MAX;
            let mut x1 = f32::MIN;
            let mut y1 = f32::MIN;
            for p in nodes {
                x0 = x0.min(p.x);
                y0 = y0.min(p.y);
                x1 = x1.max(p.x);
                y1 = y1.max(p.y);
            }
            (x0, y0, x1, y1)
        }
    };
    if min_x > max_x || min_y > max_y {
        return DirtyRect {
            x: 0,
            y: 0,
            width: 0,
            height: 0,
        };
    }
    min_x = (min_x - pad).floor().max(0.0);
    min_y = (min_y - pad).floor().max(0.0);
    max_x = (max_x + pad).ceil().max(0.0);
    max_y = (max_y + pad).ceil().max(0.0);
    let x0 = (min_x as u32).min(width);
    let y0 = (min_y as u32).min(height);
    let x1 = (max_x as u32).saturating_add(1).min(width);
    let y1 = (max_y as u32).saturating_add(1).min(height);
    DirtyRect {
        x: x0.min(x1),
        y: y0.min(y1),
        width: x1.saturating_sub(x0),
        height: y1.saturating_sub(y0),
    }
}

/// Rasterizes a geometric `QuickShape` (filled or outlined) into `pixels`.
#[allow(clippy::too_many_arguments)]
fn paint_quick_shape_geometry(
    pixels: &mut [u8],
    width: u32,
    height: u32,
    geom: &crate::quick_shape::QuickShape,
    diameter: f32,
    color: [u8; 4],
    filled: bool,
    erase: bool,
) {
    use crate::quick_shape::QuickShape;
    match geom {
        QuickShape::Line { a, b } => {
            paint_line(pixels, width, height, a.x, a.y, b.x, b.y, diameter, color, erase);
        }
        QuickShape::Arc { .. } => {
            let pts = crate::quick_shape::sample_shape(geom, (diameter * 0.35).clamp(1.0, 6.0));
            for pair in pts.windows(2) {
                paint_line(
                    pixels, width, height, pair[0].x, pair[0].y, pair[1].x, pair[1].y, diameter,
                    color, erase,
                );
            }
        }
        QuickShape::Polyline { points } => {
            for pair in points.windows(2) {
                paint_line(
                    pixels, width, height, pair[0].x, pair[0].y, pair[1].x, pair[1].y, diameter,
                    color, erase,
                );
            }
        }
        QuickShape::Rect { corners } | QuickShape::Quad { corners } => {
            let axis_aligned = (corners[0].y - corners[1].y).abs() < 1.0e-3
                && (corners[1].x - corners[2].x).abs() < 1.0e-3
                && (corners[2].y - corners[3].y).abs() < 1.0e-3
                && (corners[3].x - corners[0].x).abs() < 1.0e-3;
            if axis_aligned {
                paint_rect(
                    pixels, width, height, corners[0].x, corners[0].y, corners[2].x, corners[2].y,
                    diameter, color, filled, erase,
                );
            } else {
                let pts = [
                    (corners[0].x, corners[0].y),
                    (corners[1].x, corners[1].y),
                    (corners[2].x, corners[2].y),
                    (corners[3].x, corners[3].y),
                ];
                paint_polygon(pixels, width, height, &pts, diameter, color, filled, erase);
            }
        }
        QuickShape::Triangle { corners } => {
            let pts = [
                (corners[0].x, corners[0].y),
                (corners[1].x, corners[1].y),
                (corners[2].x, corners[2].y),
            ];
            paint_polygon(pixels, width, height, &pts, diameter, color, filled, erase);
        }
        QuickShape::Ellipse {
            cx,
            cy,
            rx,
            ry,
            rot,
        } => {
            if rot.abs() < 1.0e-4 {
                paint_ellipse(
                    pixels,
                    width,
                    height,
                    cx - rx,
                    cy - ry,
                    cx + rx,
                    cy + ry,
                    diameter,
                    color,
                    filled,
                    erase,
                );
            } else {
                paint_rotated_ellipse(
                    pixels, width, height, *cx, *cy, *rx, *ry, *rot, diameter, color, filled, erase,
                );
            }
        }
    }
}

/// Document rectangle covered by a shape stroke, including half the stroke width.
fn shape_dirty_rect(x1: f32, y1: f32, x2: f32, y2: f32, diameter: f32, width: u32, height: u32) -> DirtyRect {
    let pad = (diameter.max(1.0) * 0.5).ceil() + 1.0;
    let min_x = (x1.min(x2) - pad).floor().max(0.0) as u32;
    let min_y = (y1.min(y2) - pad).floor().max(0.0) as u32;
    let max_x = ((x1.max(x2) + pad).ceil() as u32).saturating_add(1).min(width);
    let max_y = ((y1.max(y2) + pad).ceil() as u32).saturating_add(1).min(height);
    DirtyRect {
        x: min_x.min(max_x),
        y: min_y.min(max_y),
        width: max_x.saturating_sub(min_x),
        height: max_y.saturating_sub(min_y),
    }
}

/// Whole-document rectangle.
fn full_rect(document: &Document) -> DirtyRect {
    DirtyRect {
        x: 0,
        y: 0,
        width: document.width(),
        height: document.height(),
    }
}

/// Copies one rectangle of straight RGBA out of a layer buffer.
fn copy_rect_out(pixels: &[u8], doc_w: u32, rect: DirtyRect) -> Vec<u8> {
    let mut out = Vec::with_capacity((rect.width as usize) * (rect.height as usize) * 4);
    for row in 0..rect.height {
        let y = rect.y + row;
        let start = ((y * doc_w + rect.x) * 4) as usize;
        let end = start + (rect.width as usize) * 4;
        if end > pixels.len() {
            break;
        }
        out.extend_from_slice(&pixels[start..end]);
    }
    out
}

/// Copies one straight-RGBA rectangle from the stroke base into the live layer.
fn copy_color_rect(pixels: &mut [u8], base: &[u8], doc_w: u32, rect: DirtyRect) {
    let row_bytes = (rect.width as usize) * 4;
    for row in 0..rect.height {
        let y = rect.y + row;
        let start = ((y * doc_w + rect.x) * 4) as usize;
        let end = start + row_bytes;
        if end > pixels.len() || end > base.len() {
            break;
        }
        pixels[start..end].copy_from_slice(&base[start..end]);
    }
}

/// Writes one rectangle of straight RGBA back into a layer buffer.
fn copy_rect_in(pixels: &mut [u8], doc_w: u32, rect: DirtyRect, rgba: &[u8]) {
    let row_bytes = (rect.width as usize) * 4;
    for row in 0..rect.height {
        let y = rect.y + row;
        let src = (row as usize) * row_bytes;
        let dst = ((y * doc_w + rect.x) * 4) as usize;
        if src + row_bytes > rgba.len() || dst + row_bytes > pixels.len() {
            break;
        }
        pixels[dst..dst + row_bytes].copy_from_slice(&rgba[src..src + row_bytes]);
    }
}

/// Copies one clipped rectangle of straight RGBA into a layer buffer.
fn copy_rect(pixels: &mut [u8], doc_w: u32, doc_h: u32, x: u32, y: u32, width: u32, height: u32, rgba: &[u8]) {
    for row in 0..height {
        let dy = y + row;
        if dy >= doc_h {
            break;
        }
        for col in 0..width {
            let dx = x + col;
            if dx >= doc_w {
                break;
            }
            let src = ((row * width + col) * 4) as usize;
            let dst = ((dy * doc_w + dx) * 4) as usize;
            pixels[dst..dst + 4].copy_from_slice(&rgba[src..src + 4]);
        }
    }
}

/// Adapter entry used by both bindings. Parses one layer command for `session`.
pub fn layer_command(session: &mut Session, command_json: &str) -> String {
    session.layer(command_json)
}

fn layer_json(layers: Vec<LayerView>) -> Value {
    Value::Array(
        layers
            .into_iter()
            .map(|layer| {
                json!({
                    "id": layer.id,
                    "name": layer.name,
                    "visible": layer.visible,
                    "locked": layer.locked,
                    "opacity": layer.opacity,
                    "kind": match layer.kind {
                        hcp_document::LayerKind::Group => "group",
                        hcp_document::LayerKind::Paint => "paint",
                    },
                    "parentId": layer.parent_id,
                    "blend": layer.blend.as_str(),
                    "maskEnabled": layer.mask_enabled,
                    "alphaLock": layer.alpha_lock,
                    "clipping": layer.clipping,
                    "reference": layer.reference,
                    "tagColor": layer.tag_color,
                    "excludeFromExport": layer.exclude_from_export,
                    "animated": layer.animated
                })
            })
            .collect(),
    )
}

fn parse_rgba_field(value: Option<&Value>) -> [u8; 4] {
    let Some(arr) = value.and_then(Value::as_array) else {
        return [0, 0, 0, 255];
    };
    [
        arr.first().and_then(Value::as_u64).unwrap_or(0).min(255) as u8,
        arr.get(1).and_then(Value::as_u64).unwrap_or(0).min(255) as u8,
        arr.get(2).and_then(Value::as_u64).unwrap_or(0).min(255) as u8,
        arr.get(3).and_then(Value::as_u64).unwrap_or(255).min(255) as u8,
    ]
}

fn parse_filter_op(command: &Value) -> Option<FilterOp> {
    let kind = command.get("filter").and_then(Value::as_str)?;
    match kind {
        "hsl" => Some(FilterOp::Hsl {
            hue: command.get("hue").and_then(Value::as_f64).unwrap_or(0.0) as f32,
            saturation: command.get("saturation").and_then(Value::as_f64).unwrap_or(0.0) as f32,
            lightness: command.get("lightness").and_then(Value::as_f64).unwrap_or(0.0) as f32,
        }),
        "colorBalance" => Some(FilterOp::ColorBalance {
            red: command.get("red").and_then(Value::as_f64).unwrap_or(0.0) as f32,
            green: command.get("green").and_then(Value::as_f64).unwrap_or(0.0) as f32,
            blue: command.get("blue").and_then(Value::as_f64).unwrap_or(0.0) as f32,
        }),
        "blur" => Some(FilterOp::GaussianBlur {
            radius: command.get("radius").and_then(Value::as_u64).unwrap_or(0) as u32,
        }),
        "edge" => {
            let mode = match command.get("mode").and_then(Value::as_str).unwrap_or("watercolor") {
                "stroke" => EdgeMode::Stroke,
                _ => EdgeMode::Watercolor,
            };
            Some(FilterOp::EdgeEffect {
                mode,
                width: command.get("width").and_then(Value::as_u64).unwrap_or(3) as u32,
                strength: command.get("strength").and_then(Value::as_f64).unwrap_or(0.5) as f32,
                hardness: command.get("hardness").and_then(Value::as_f64).unwrap_or(0.4) as f32,
                color: parse_rgba_field(command.get("color")),
            })
        }
        _ => None,
    }
}

/// Copies one mask rectangle from the stroke base back onto the open mask.
fn copy_mask_rect(mask: &mut [u8], base: &[u8], doc_w: u32, rect: DirtyRect) {
    let width = doc_w as usize;
    for row in 0..rect.height as usize {
        let y = rect.y as usize + row;
        let start = y * width + rect.x as usize;
        let end = start + rect.width as usize;
        if end <= mask.len() && end <= base.len() {
            mask[start..end].copy_from_slice(&base[start..end]);
        }
    }
}

/// Pressure and tilt of the freehand stroke at arc-length fraction `frac`.
///
/// Mouse samples with pressure at or below zero replay as the default 0.5.
fn sample_along(samples: &[Sample], width: u32, height: u32, frac: f32) -> (f32, f32, f32) {
    if samples.is_empty() {
        return (0.5, 0.0, 0.0);
    }
    let mut lengths = Vec::with_capacity(samples.len());
    let mut total = 0.0;
    lengths.push(0.0);
    for pair in samples.windows(2) {
        let ax = pair[0].x.clamp(0.0, 1.0) * width as f32;
        let ay = pair[0].y.clamp(0.0, 1.0) * height as f32;
        let bx = pair[1].x.clamp(0.0, 1.0) * width as f32;
        let by = pair[1].y.clamp(0.0, 1.0) * height as f32;
        total += (bx - ax).hypot(by - ay);
        lengths.push(total);
    }
    let target = total * frac.clamp(0.0, 1.0);
    let mut index = 0;
    while index + 1 < lengths.len() && lengths[index + 1] < target {
        index += 1;
    }
    let sample = samples[index.min(samples.len() - 1)];
    let pressure = if sample.pressure > 0.0 {
        sample.pressure.min(1.0)
    } else {
        0.5
    };
    (pressure, sample.xtilt, sample.ytilt)
}

fn fail(error: &str) -> String {
    json!({ "ok": false, "error": error }).to_string()
}

/// Reads an RGB triple from JSON, or `fallback` when the field is missing.
fn rgb_field(value: Option<&Value>, fallback: [u8; 3]) -> [u8; 3] {
    let Some(arr) = value.and_then(Value::as_array) else {
        return fallback;
    };
    [
        arr.first().and_then(Value::as_u64).unwrap_or(fallback[0] as u64).min(255) as u8,
        arr.get(1).and_then(Value::as_u64).unwrap_or(fallback[1] as u64).min(255) as u8,
        arr.get(2).and_then(Value::as_u64).unwrap_or(fallback[2] as u64).min(255) as u8,
    ]
}

/// Nearest-neighbor thumbnail of a straight RGBA frame.
fn thumb_rgba(rgba: &[u8], size: (u32, u32), max_size: u32) -> Option<(u32, u32, Vec<u8>)> {
    let (w, h) = size;
    if w == 0 || h == 0 || max_size == 0 || rgba.len() != (w as usize) * (h as usize) * 4 {
        return None;
    }
    let scale = (max_size as f32 / w.max(h) as f32).min(1.0);
    let tw = ((w as f32 * scale).round() as u32).max(1);
    let th = ((h as f32 * scale).round() as u32).max(1);
    let mut out = vec![0u8; (tw as usize) * (th as usize) * 4];
    for ty in 0..th {
        let sy = (ty as u64 * h as u64 / th as u64) as u32;
        for tx in 0..tw {
            let sx = (tx as u64 * w as u64 / tw as u64) as u32;
            let src = ((sy * w + sx) * 4) as usize;
            let dst = ((ty * tw + tx) * 4) as usize;
            out[dst..dst + 4].copy_from_slice(&rgba[src..src + 4]);
        }
    }
    Some((tw, th, out))
}

/// Rebuilds a quick shape from a snapshot whose nodes are normalized 0..1.
fn shape_from_normalized(
    value: &serde_json::Value,
    width: u32,
    height: u32,
) -> Option<crate::quick_shape::QuickShape> {
    let kind = value.get("kind")?.as_str()?;
    let nodes = value.get("nodes")?.as_array()?;
    let pixels: Vec<serde_json::Value> = nodes
        .iter()
        .filter_map(|node| {
            let pair = node.as_array()?;
            let x = pair.first()?.as_f64()? as f32 * width as f32;
            let y = pair.get(1)?.as_f64()? as f32 * height as f32;
            Some(serde_json::json!([x, y]))
        })
        .collect();
    let text = serde_json::json!({ "kind": kind, "nodes": pixels }).to_string();
    crate::quick_shape::shape_from_json(&text)
}

#[cfg(test)]
mod quick_shape_session_tests {
    use super::*;

    /// One brush sample in normalized coordinates.
    fn dab(phase: Phase, x: f32, y: f32) -> Sample {
        Sample {
            phase,
            x,
            y,
            pressure: 0.8,
            diameter: 6.0,
            color: [20, 20, 20, 255],
            color2: [255, 255, 255, 255],
            erase: false,
            tool: Tool::Brush,
            filled: false,
            dtime: if matches!(phase, Phase::Begin) { 6.0 } else { 0.016 },
            xtilt: 0.0,
            ytilt: 0.0,
        }
    }

    /// Draws a slightly wavy horizontal stroke and leaves the pen down.
    fn draw_wavy_line(session: &mut Session) {
        assert!(session.stroke(dab(Phase::Begin, 0.15, 0.50)));
        for i in 1..18 {
            let t = i as f32 / 18.0;
            let y = 0.50 + if i % 2 == 0 { 0.008 } else { -0.007 };
            assert!(session.stroke(dab(Phase::Move, 0.15 + 0.7 * t, y)));
        }
    }

    #[test]
    fn shaped_stroke_undoes_in_one_step() {
        let mut session = Session::open(128, 128, [255, 255, 255]).unwrap();
        let before = session.frame();
        draw_wavy_line(&mut session);
        assert!(session.quick_shape_hold(true, false));
        assert!(session.stroke(dab(Phase::End, 0.85, 0.50)));
        assert_ne!(session.frame(), before);
        assert_eq!(session.undo_depth(), 1);
        assert!(session.undo());
        assert_eq!(session.frame(), before);
    }

    #[test]
    fn willow_hold_keeps_the_filled_region() {
        let mut session = Session::open(256, 128, [255, 255, 255]).unwrap();
        assert!(session.set_brush("classic/willow"));
        let id = session.active_id().to_string();
        let mut begin = dab(Phase::Begin, 0.20, 0.30);
        begin.diameter = 22.0;
        assert!(session.stroke(begin));
        for i in 1..12 {
            let y = 0.30 + 0.40 * (i as f32 / 12.0);
            let mut mv = dab(Phase::Move, 0.20, y);
            mv.diameter = 22.0;
            assert!(session.stroke(mv));
        }
        let mut across = dab(Phase::Move, 0.62, 0.70);
        across.diameter = 22.0;
        assert!(session.stroke(across));
        session.flush_pending_brush();
        let before = session.layer_rgba(&id).unwrap();
        assert!(!session.quick_shape_hold(true, false));
        assert_eq!(session.layer_rgba(&id).unwrap(), before);
        let mut end = dab(Phase::End, 0.62, 0.30);
        end.diameter = 22.0;
        assert!(session.stroke(end));
        assert_eq!(session.undo_depth(), 1);
        assert!(session.undo());
        let cleared = session.layer_rgba(&id).unwrap();
        assert!(cleared.chunks_exact(4).all(|px| px[3] == 0));
    }

    #[test]
    fn willow_eraser_clears_the_filled_region() {
        let mut session = Session::open(256, 128, [255, 255, 255]).unwrap();
        assert!(session.set_brush("classic/willow"));
        let id = session.active_id().to_string();
        let mut begin = dab(Phase::Begin, 0.20, 0.30);
        begin.diameter = 22.0;
        assert!(session.stroke(begin));
        let mut down = dab(Phase::Move, 0.20, 0.70);
        down.diameter = 22.0;
        assert!(session.stroke(down));
        let mut across = dab(Phase::Move, 0.62, 0.70);
        across.diameter = 22.0;
        assert!(session.stroke(across));
        let mut end = dab(Phase::End, 0.62, 0.30);
        end.diameter = 22.0;
        assert!(session.stroke(end));
        let filled = session.layer_rgba(&id).unwrap()[((64 * 256 + 100) * 4 + 3) as usize];
        assert!(filled > 96, "setup fill missing: {filled}");

        let mut erase_begin = dab(Phase::Begin, 0.28, 0.40);
        erase_begin.tool = Tool::Eraser;
        erase_begin.erase = true;
        erase_begin.diameter = 22.0;
        assert!(session.stroke(erase_begin));
        let mut erase_move = dab(Phase::Move, 0.28, 0.62);
        erase_move.tool = Tool::Eraser;
        erase_move.erase = true;
        assert!(session.stroke(erase_move));
        let mut erase_across = dab(Phase::Move, 0.50, 0.62);
        erase_across.tool = Tool::Eraser;
        erase_across.erase = true;
        assert!(session.stroke(erase_across));
        let mut erase_end = dab(Phase::End, 0.50, 0.40);
        erase_end.tool = Tool::Eraser;
        erase_end.erase = true;
        assert!(session.stroke(erase_end));
        let erased = session.layer_rgba(&id).unwrap()[((64 * 256 + 100) * 4 + 3) as usize];
        assert!(erased < 40, "willow eraser should clear the region, got {erased}");
    }

    #[test]
    fn rejected_hold_keeps_the_freehand_pixels() {
        let mut session = Session::open(128, 128, [255, 255, 255]).unwrap();
        assert!(session.stroke(dab(Phase::Begin, 0.2, 0.2)));
        for i in 1..30 {
            let t = i as f32;
            let x = 0.2 + t * 0.015;
            let y = 0.35 + (t * 0.7).sin() * 0.18;
            assert!(session.stroke(dab(Phase::Move, x, y)));
        }
        session.flush_pending_brush();
        let freehand = session.frame();
        assert!(!session.quick_shape_hold(true, false));
        assert_eq!(session.frame(), freehand);
    }

    #[test]
    fn edited_shape_still_undoes_in_one_step() {
        let mut session = Session::open(128, 128, [255, 255, 255]).unwrap();
        let before = session.frame();
        draw_wavy_line(&mut session);
        assert!(session.quick_shape_hold(true, false));
        let snap = session.quick_shape_snapshot().expect("snapshot");
        assert!(snap.contains("\"kind\":\"line\""));
        assert!(session.quick_shape_apply(
            "{\"op\":\"node\",\"index\":1,\"x\":0.80,\"y\":0.62}"
        ));
        assert!(session.stroke(dab(Phase::End, 0.80, 0.62)));
        assert_ne!(session.frame(), before);
        assert_eq!(session.undo_depth(), 1);
        assert!(session.undo());
        assert_eq!(session.frame(), before);
    }

    #[test]
    fn post_lift_tool_shape_rotates_and_translates_cleanly() {
        let mut session = Session::open(200, 120, [255, 255, 255]).unwrap();
        session.set_shape_edit_mode(true);
        let before = session.frame();
        let rect_sample = |phase: Phase, x: f32, y: f32| Sample {
            phase,
            x,
            y,
            pressure: 1.0,
            diameter: 4.0,
            color: [220, 40, 40, 255],
            color2: [255, 255, 255, 255],
            erase: false,
            tool: Tool::Rect,
            filled: true,
            dtime: 0.016,
            xtilt: 0.0,
            ytilt: 0.0,
        };
        assert!(session.stroke(rect_sample(Phase::Begin, 0.25, 0.25)));
        assert!(session.stroke(rect_sample(Phase::Move, 0.75, 0.75)));
        assert!(session.stroke(rect_sample(Phase::End, 0.75, 0.75)));
        let base_snap = session.quick_shape_snapshot().expect("rect snapshot");
        assert!(session.quick_shape_apply(&format!(
            r#"{{"op":"rotate","delta":0.7853982,"base":{base_snap}}}"#
        )));
        let rot_snap: serde_json::Value =
            serde_json::from_str(&session.quick_shape_snapshot().expect("rotated snap")).unwrap();
        let n0 = rot_snap["nodes"][0].as_array().unwrap();
        let n1 = rot_snap["nodes"][1].as_array().unwrap();
        let heading = ((n1[1].as_f64().unwrap() - n0[1].as_f64().unwrap()) * 120.0)
            .atan2((n1[0].as_f64().unwrap() - n0[0].as_f64().unwrap()) * 200.0);
        assert!((heading - std::f64::consts::FRAC_PI_4).abs() < 1e-2, "{heading}");

        assert!(session.quick_shape_apply(&format!(
            r#"{{"op":"translate","dx":0.1,"dy":-0.05,"base":{rot_snap}}}"#
        )));
        assert!(session.commit_open_shape());
        assert!(session.quick_shape_snapshot().is_none());
        assert_ne!(session.frame(), before);
        assert_eq!(session.undo_depth(), 1);
        assert!(session.undo());
        assert_eq!(session.frame(), before);
    }

    #[test]
    fn undo_and_redo_report_local_dirty_rects_and_accumulate_bursts() {
        let mut session = Session::open(512, 512, [255, 255, 255]).unwrap();
        // Stroke 1 in top-left quadrant.
        assert!(session.stroke(dab(Phase::Begin, 0.1, 0.1)));
        assert!(session.stroke(dab(Phase::End, 0.12, 0.12)));
        let _ = session.take_dirty_rects();

        // Stroke 2 in bottom-right quadrant.
        assert!(session.stroke(dab(Phase::Begin, 0.85, 0.85)));
        assert!(session.stroke(dab(Phase::End, 0.88, 0.88)));
        let _ = session.take_dirty_rects();

        // Single undo should report only a local dirty rect, not full 512x512.
        assert!(session.undo());
        let rect = session.take_dirty_rect().expect("undo should report dirty rect");
        assert!(rect.width < 512 && rect.height < 512, "expected local dirty rect, got {rect:?}");
        assert!(rect.x > 256 && rect.y > 256, "expected bottom-right rect, got {rect:?}");

        // Single redo should also report a local dirty rect.
        assert!(session.redo());
        let redo_rect = session.take_dirty_rect().expect("redo should report dirty rect");
        assert!(redo_rect.width < 512 && redo_rect.height < 512);

        // Two consecutive undos accumulate both rects in `take_dirty_rects()`.
        assert!(session.undo());
        assert!(session.undo());
        let rects = session.take_dirty_rects();
        assert_eq!(rects.len(), 2, "expected 2 accumulated dirty rects, got {rects:?}");

        // Structure edit undo reports full document rect.
        let _ = session.layer("{\"op\":\"add\",\"name\":\"L2\"}");
        let _ = session.take_dirty_rects();
        assert!(session.undo());
        let full = session.take_dirty_rect().expect("structure undo should report full doc");
        assert_eq!((full.x, full.y, full.width, full.height), (0, 0, 512, 512));

        // Selection-only undo reports no pixel dirty rect.
        assert!(session.select_all());
        let _ = session.take_dirty_rects();
        assert!(session.undo());
        assert!(session.take_dirty_rects().is_empty(), "selection undo should not dirty pixels");
    }
}
