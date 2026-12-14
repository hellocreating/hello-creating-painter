//! One open document plus the stroke the shell is currently dragging.
//!
//! `hcp-wasm` and `hcp-ffi` both call these methods. Brush and eraser dabs come
//! from hokusai into the open layer. Fill and shapes stay in this crate.

use hcp_document::{Document, LayerView};
use hokusai::{Brush, BrushState, TiledSurface};
use serde_json::{json, Value};

use crate::mypaint_stroke::{apply_stroke_style, load_default_brush};
use crate::selection::{mask_from_lasso, mask_from_rect, mask_from_wand};
use crate::surface::{DirtyRect, LayerTileSurface};
use crate::{dab, flood_fill, paint_ellipse, paint_line, paint_linear_gradient, paint_rect};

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

struct ShapeDrag {
    tool: Tool,
    start_x: f32,
    start_y: f32,
    diameter: f32,
    color: [u8; 4],
    color2: [u8; 4],
    erase: bool,
    filled: bool,
}

/// In-progress selection gesture (rect corner or lasso polyline).
struct SelectDrag {
    tool: Tool,
    start_x: f32,
    start_y: f32,
    points: Vec<(f32, f32)>,
}

/// The document a shell is painting. Only one stroke is open at a time.
pub struct Session {
    document: Document,
    last: Option<(f32, f32)>,
    shape: Option<ShapeDrag>,
    select: Option<SelectDrag>,
    picked: Option<[u8; 4]>,
    brush: Brush,
    brush_state: BrushState,
    surface: LayerTileSurface,
    stroke_dirty: Option<DirtyRect>,
    painting_brush: bool,
}

impl Session {
    /// Opens a blank document. `paper` is opaque RGB; alpha is forced to 255.
    pub fn open(width: u32, height: u32, paper: [u8; 3]) -> Result<Self, &'static str> {
        Ok(Self {
            document: Document::new(width, height, [paper[0], paper[1], paper[2], 255])?,
            last: None,
            shape: None,
            select: None,
            picked: None,
            brush: load_default_brush(),
            brush_state: BrushState::default(),
            surface: LayerTileSurface::new(),
            stroke_dirty: None,
            painting_brush: false,
        })
    }

    /// Flushes deferred brush tiles into the layer, then returns and clears the dirty rect.
    pub fn take_dirty_rect(&mut self) -> Option<DirtyRect> {
        self.flush_pending_brush();
        self.stroke_dirty.take()
    }

    /// Feeds several samples in order. Brush dab spacing and tile flush are batched inside.
    pub fn stroke_many(&mut self, samples: &[Sample]) -> bool {
        if samples.is_empty() {
            return false;
        }
        let mut ok = true;
        for sample in samples {
            ok = self.stroke(*sample) && ok;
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
                self.last = None;
                self.shape = None;
                self.select = None;
                self.painting_brush = false;
                self.stroke_dirty = None;
                self.surface.clear();
                self.brush_state.reset();
                self.document.cancel_stroke();
                true
            }
        }
    }

    /// Color sampled by the last eyedropper gesture, if it hit the frame.
    pub fn picked_color(&self) -> Option<[u8; 4]> {
        self.picked
    }

    fn begin(&mut self, sample: Sample) -> bool {
        self.document.cancel_stroke();
        self.last = None;
        self.shape = None;
        self.select = None;
        match sample.tool {
            Tool::Eyedropper => {
                self.picked = self.sample_color(sample.x, sample.y);
                self.picked.is_some()
            }
            Tool::SelectWand => {
                let mask = mask_from_wand(&self.document, sample.x, sample.y);
                if mask.iter().all(|&value| value == 0) {
                    return false;
                }
                self.document.replace_selection(mask)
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
                flood_fill(&mut self.document, sample.x, sample.y, sample.color);
                self.document.end_stroke();
                true
            }
            Tool::Line | Tool::Rect | Tool::Ellipse | Tool::Gradient => {
                if !self.document.begin_stroke() {
                    return false;
                }
                self.shape = Some(ShapeDrag {
                    tool: sample.tool,
                    start_x: sample.x,
                    start_y: sample.y,
                    diameter: sample.diameter,
                    color: sample.color,
                    color2: sample.color2,
                    erase: sample.erase,
                    filled: sample.filled,
                });
                self.draw_shape(sample.x, sample.y);
                true
            }
            Tool::Brush | Tool::Eraser => {
                // One undo step covers the whole stroke; dabs write via hokusai.
                if !self.document.begin_stroke() {
                    return false;
                }
                if self.document.writes_mask() {
                    self.painting_brush = false;
                    self.last = Some((sample.x, sample.y));
                    return dab(
                        &mut self.document,
                        sample.x,
                        sample.y,
                        sample.pressure,
                        sample.diameter,
                        sample.color,
                        sample.erase || matches!(sample.tool, Tool::Eraser),
                    );
                }
                self.painting_brush = true;
                self.stroke_dirty = None;
                self.brush_state.reset();
                self.seed_surface_from_layer();
                self.apply_brush_sample(sample, true);
                self.last = Some((sample.x, sample.y));
                true
            }
        }
    }

    fn move_to(&mut self, sample: Sample) -> bool {
        if self.shape.is_some() {
            self.document.restore_stroke_base();
            self.draw_shape(sample.x, sample.y);
            return true;
        }
        if self.select.is_some() {
            let (px, py) = self.to_px(sample.x, sample.y);
            if let Some(select) = self.select.as_mut() {
                if matches!(select.tool, Tool::SelectLasso) {
                    if let Some(last) = select.points.last() {
                        if (last.0 - px).hypot(last.1 - py) >= 1.0 {
                            select.points.push((px, py));
                        }
                    } else {
                        select.points.push((px, py));
                    }
                }
            }
            self.last = Some((sample.x, sample.y));
            return true;
        }
        if self.last.is_none() {
            return false;
        }
        if self.painting_brush {
            self.apply_brush_sample(sample, false);
        } else if self.document.writes_mask() {
            dab(
                &mut self.document,
                sample.x,
                sample.y,
                sample.pressure,
                sample.diameter,
                sample.color,
                sample.erase || matches!(sample.tool, Tool::Eraser),
            );
        }
        self.last = Some((sample.x, sample.y));
        true
    }

    fn finish(&mut self, sample: Sample) -> bool {
        if self.shape.is_some() {
            self.document.restore_stroke_base();
            self.draw_shape(sample.x, sample.y);
            self.shape = None;
            return self.document.end_stroke();
        }
        if let Some(mut select) = self.select.take() {
            let (px, py) = self.to_px(sample.x, sample.y);
            let (width, height) = self.size();
            let mask = match select.tool {
                Tool::SelectRect => mask_from_rect(width, height, select.start_x, select.start_y, px, py),
                Tool::SelectLasso => {
                    if let Some(last) = select.points.last() {
                        if (last.0 - px).hypot(last.1 - py) >= 0.5 {
                            select.points.push((px, py));
                        }
                    }
                    mask_from_lasso(width, height, &select.points)
                }
                _ => return false,
            };
            self.last = None;
            return self.document.replace_selection(mask);
        }
        let open = self.last.take().is_some();
        if !open {
            return false;
        }
        if self.painting_brush {
            self.apply_brush_sample(sample, false);
            self.finish_brush_stroke();
        } else if self.document.writes_mask() {
            dab(
                &mut self.document,
                sample.x,
                sample.y,
                sample.pressure,
                sample.diameter,
                sample.color,
                sample.erase || matches!(sample.tool, Tool::Eraser),
            );
        }
        self.painting_brush = false;
        self.document.end_stroke()
    }

    /// Seeds the tile surface from the stroke-base snapshot already taken by
    /// `begin_stroke`. Avoids a second full-layer `to_vec` via `paint` before
    /// `surface.begin_stroke` copies into its own base buffer (2 copies total).
    fn seed_surface_from_layer(&mut self) {
        let width = self.document.width();
        let height = self.document.height();
        let Some(pixels) = self.document.stroke_base_pixels() else {
            return;
        };
        self.surface.begin_stroke(pixels, width, height);
    }

    /// Runs one hokusai `stroke_to`. Dab spacing along the segment is inside
    /// hokusai; tile→layer conversion waits for `take_dirty_rect` / finish.
    fn apply_brush_sample(&mut self, sample: Sample, is_begin: bool) {
        let erase = sample.erase || matches!(sample.tool, Tool::Eraser);
        apply_stroke_style(&mut self.brush, sample.diameter, sample.color, erase);
        let (width, height) = (self.document.width(), self.document.height());
        let x = sample.x.clamp(0.0, 1.0) * width as f32;
        let y = sample.y.clamp(0.0, 1.0) * height as f32;
        let pressure = if sample.pressure > 0.0 {
            sample.pressure.min(1.0)
        } else {
            0.5
        };
        let dtime = if is_begin {
            sample.dtime.max(5.001)
        } else if sample.dtime <= 0.0 {
            0.0001
        } else {
            sample.dtime
        };
        self.surface.begin_atomic();
        self.brush.stroke_to(
            &mut self.brush_state,
            &mut self.surface,
            x,
            y,
            pressure,
            sample.xtilt,
            sample.ytilt,
            dtime,
        );
        let _ = self.surface.end_atomic();
        if let Some(piece) = self.surface.dirty_aabb() {
            self.stroke_dirty = Some(match self.stroke_dirty {
                Some(existing) => existing.union(piece),
                None => piece,
            });
        }
    }

    /// Flushes deferred tiles, then finishes slow_tracking lag on pen-up.
    fn finish_brush_stroke(&mut self) {
        self.flush_pending_brush();
        self.surface.begin_atomic();
        self.brush
            .finish_stroke(&mut self.brush_state, &mut self.surface);
        let _ = self.surface.end_atomic();
        self.flush_surface();
        self.surface.clear();
        self.brush_state.reset();
    }

    /// Writes any dirty tiles into the open layer (once per present / pen-up).
    fn flush_pending_brush(&mut self) {
        if self.surface.in_atomic() {
            let _ = self.surface.end_atomic();
        }
        if self.surface.dirty_tile_count() > 0 {
            self.flush_surface();
        }
    }

    /// Writes dirty tiles into the open layer and unions the dirty rectangle.
    fn flush_surface(&mut self) {
        let mut rect = None;
        self.document.paint_unclipped(|pixels, width, height| {
            rect = self.surface.flush_dirty_into(pixels, width, height);
        });
        if let Some(piece) = rect {
            self.document
                .clip_open_color(Some((piece.x, piece.y, piece.width, piece.height)));
        }
        if let Some(piece) = rect {
            self.stroke_dirty = Some(match self.stroke_dirty {
                Some(existing) => existing.union(piece),
                None => piece,
            });
        }
    }

    fn draw_shape(&mut self, x: f32, y: f32) {
        let Some(shape) = self.shape.as_ref() else {
            return;
        };
        let shape = ShapeDrag {
            tool: shape.tool,
            start_x: shape.start_x,
            start_y: shape.start_y,
            diameter: shape.diameter,
            color: shape.color,
            color2: shape.color2,
            erase: shape.erase,
            filled: shape.filled,
        };
        let (x1, y1) = self.to_px(shape.start_x, shape.start_y);
        let (x2, y2) = self.to_px(x, y);
        let (bounds, paint_bounds) = if matches!(shape.tool, Tool::Gradient) {
            let full = DirtyRect {
                x: 0,
                y: 0,
                width: self.document.width(),
                height: self.document.height(),
            };
            (full, None)
        } else {
            let piece = Self::shape_dirty_rect(
                x1,
                y1,
                x2,
                y2,
                shape.diameter,
                self.document.width(),
                self.document.height(),
            );
            (piece, Some((piece.x, piece.y, piece.width, piece.height)))
        };
        self.stroke_dirty = Some(bounds);
        self.document.paint_bounded(paint_bounds, |pixels, width, height| match shape.tool {
            Tool::Line => paint_line(pixels, width, height, x1, y1, x2, y2, shape.diameter, shape.color, shape.erase),
            Tool::Rect => paint_rect(
                pixels,
                width,
                height,
                x1,
                y1,
                x2,
                y2,
                shape.diameter,
                shape.color,
                shape.filled,
                shape.erase,
            ),
            Tool::Ellipse => paint_ellipse(
                pixels,
                width,
                height,
                x1,
                y1,
                x2,
                y2,
                shape.diameter,
                shape.color,
                shape.filled,
                shape.erase,
            ),
            Tool::Gradient => {
                paint_linear_gradient(pixels, width, height, x1, y1, x2, y2, shape.color, shape.color2)
            }
            _ => {}
        });
    }

    /// Samples one document pixel via a 1×1 composite instead of blending the
    /// whole frame (eyedropper / long-press pick on mobile).
    fn sample_color(&self, x: f32, y: f32) -> Option<[u8; 4]> {
        let width = self.document.width();
        let height = self.document.height();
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

fn to_px(&self, x: f32, y: f32) -> (f32, f32) {
        (
            x.clamp(0.0, 1.0) * self.document.width() as f32,
            y.clamp(0.0, 1.0) * self.document.height() as f32,
        )
    }

    /// Name of the edit the next undo would reverse.
    pub fn undo_label(&self) -> Option<&str> {
        self.document.peek_undo_label()
    }

    /// Undoes the last stroke or layer edit.
    pub fn undo(&mut self) -> bool {
        self.document.undo().is_some()
    }

    /// Redoes the last undone step.
    pub fn redo(&mut self) -> bool {
        self.document.redo().is_some()
    }

    /// Returns the source-over frame, paper included.
    pub fn frame(&self) -> Vec<u8> {
        self.document.composite().bytes
    }

    /// Returns one source-over rectangle. Empty when the rectangle misses the document.
    pub fn frame_rect(&self, x: u32, y: u32, width: u32, height: u32) -> Vec<u8> {
        self.document.composite_rect(x, y, width, height)
    }

    /// Runs one layer command. The JSON shape is shared by wasm and the C ABI.
    pub fn layer(&mut self, command_json: &str) -> String {
        let command = match serde_json::from_str::<Value>(command_json) {
            Ok(command) => command,
            Err(_) => return fail("bad_command"),
        };
        let op = command.get("op").and_then(Value::as_str).unwrap_or("");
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
            "rename" => self.document.rename(id, command.get("name").and_then(Value::as_str).unwrap_or("")),
            "move" => self.document.move_layer(id, command.get("delta").and_then(Value::as_i64).unwrap_or(0) as i32),
            "active" => self.document.set_active(id),
            "clear" => self.document.clear_layer(id),
            "mergeDown" => self.document.merge_down(id),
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

    /// Replaces the picture with a flattened RGBA buffer and drops the undo log.
    pub fn load_rgba(&mut self, bytes: &[u8]) -> bool {
        self.last = None;
        self.shape = None;
        self.select = None;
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

    /// Copies the A8 selection mask, or empty when none.
    pub fn selection_mask(&self) -> Vec<u8> {
        self.document.selection_mask().map(|mask| mask.to_vec()).unwrap_or_default()
    }

    /// Inverts the document selection.
    pub fn invert_selection(&mut self) -> bool {
        self.select = None;
        self.document.invert_selection()
    }

    /// Clears the document selection.
    pub fn clear_selection(&mut self) -> bool {
        self.select = None;
        self.document.clear_selection()
    }

    /// Serializes layers and capped undo/redo for document snapshots.
    pub fn export_state(&self) -> Vec<u8> {
        self.document.export_state()
    }

    /// Restores a prior [`export_state`](Self::export_state) blob into this session.
    pub fn import_state(&mut self, bytes: &[u8]) -> bool {
        self.last = None;
        self.shape = None;
        self.select = None;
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
        let copied = self.copy_open_layer();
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
                    "maskEnabled": layer.mask_enabled
                })
            })
            .collect(),
    )
}

fn fail(error: &str) -> String {
    json!({ "ok": false, "error": error }).to_string()
}
