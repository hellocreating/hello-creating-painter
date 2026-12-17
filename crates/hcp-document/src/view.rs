// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Zoom, pan and rotation for a still document.
//!
//! The numbers are platform-neutral. A shell measures its window, calls these
//! functions, then applies the result with whatever that platform uses to move
//! a layer (CSS on the web, a view transform elsewhere). Document pixels stay 1:1.

const FULL_TURN: f32 = std::f32::consts::PI * 2.0;

/// Absolute view. `scale` is screen pixels per document pixel. 1 is 100%.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct CanvasView {
    pub scale: f32,
    pub pan_x: f32,
    pub pan_y: f32,
    pub rotation: f32,
}

impl Default for CanvasView {
    fn default() -> Self {
        Self { scale: 1.0, pan_x: 0.0, pan_y: 0.0, rotation: 0.0 }
    }
}

/// Measurements the shell reads from its window. Sizes are in screen pixels.
#[derive(Clone, Copy, Debug)]
pub struct ViewMetrics {
    pub stage_w: f32,
    pub stage_h: f32,
    pub surface_w: f32,
    pub surface_h: f32,
    pub doc_w: f32,
    pub doc_h: f32,
    pub min_scale: f32,
    pub max_scale: f32,
    pub min_visible: f32,
}

/// How the shell should scale a surface that is already laid out at `fit_scale`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ViewFrame {
    pub view: CanvasView,
    /// Screen pixels per document pixel when the surface exactly fills itself.
    pub fit_scale: f32,
    /// `view.scale / fit_scale`. The web multiplies this into a CSS scale().
    pub ratio: f32,
}

impl CanvasView {
    /// Screen pixels per document pixel at which the laid-out surface matches the document.
    pub fn fit_scale(metrics: ViewMetrics) -> f32 {
        let doc_w = metrics.doc_w.max(1.0);
        let doc_h = metrics.doc_h.max(1.0);
        if metrics.surface_w > 0.0 {
            return metrics.surface_w / doc_w;
        }
        if metrics.surface_h > 0.0 {
            return metrics.surface_h / doc_h;
        }
        1.0
    }

    /// Packages the view with the ratio a shell applies on top of its laid-out surface.
    pub fn frame(self, metrics: ViewMetrics) -> ViewFrame {
        let fit_scale = Self::fit_scale(metrics);
        let ratio = if fit_scale > 0.0 { self.scale / fit_scale } else { self.scale };
        ViewFrame { view: self, fit_scale, ratio }
    }

    /// Resets to the scale that fills the surface, with no pan or rotation.
    pub fn fit(metrics: ViewMetrics) -> Self {
        Self {
            scale: Self::fit_scale(metrics),
            pan_x: 0.0,
            pan_y: 0.0,
            rotation: 0.0,
        }
    }

    /// Fits a document-normalized rectangle into the stage. Rotation is kept.
    pub fn fit_rect(self, metrics: ViewMetrics, a: (f32, f32), b: (f32, f32)) -> Self {
        let frac_w = (b.0 - a.0).abs();
        let frac_h = (b.1 - a.1).abs();
        if !frac_w.is_finite() || !frac_h.is_finite() || frac_w < 1.0e-4 || frac_h < 1.0e-4 {
            return self;
        }
        if metrics.stage_w <= 0.0 || metrics.stage_h <= 0.0 {
            return self;
        }
        let cos = self.rotation.cos().abs();
        let sin = self.rotation.sin().abs();
        let doc_w = frac_w * metrics.doc_w.max(1.0);
        let doc_h = frac_h * metrics.doc_h.max(1.0);
        let rot_w = doc_w * cos + doc_h * sin;
        let rot_h = doc_w * sin + doc_h * cos;
        if rot_w <= 0.0 || rot_h <= 0.0 {
            return self;
        }
        let mut next = self;
        next.scale = clamp((metrics.stage_w / rot_w).min(metrics.stage_h / rot_h), metrics.min_scale, metrics.max_scale);
        next = next.anchor((a.0 + b.0) * 0.5, (a.1 + b.1) * 0.5, (0.0, 0.0), metrics);
        next.clamp_pan(metrics)
    }

    /// Keeps an absolute zoom across a resize. A view that was fitted stays fitted.
    pub fn refresh(self, metrics: ViewMetrics, last_fit: f32) -> Self {
        let next_fit = Self::fit_scale(metrics);
        let mut next = self;
        let was_fitted = last_fit > 0.0 && (self.scale - last_fit).abs() < 1.0e-6;
        if was_fitted && next_fit > 0.0 {
            next.scale = next_fit;
            next.pan_x = 0.0;
            next.pan_y = 0.0;
        }
        next.clamp_pan(metrics)
    }

    /// Sets an absolute scale, keeping `anchor` (offset from the stage centre) over the same document point.
    pub fn set_scale(self, metrics: ViewMetrics, scale: f32, anchor: (f32, f32)) -> Self {
        if !scale.is_finite() {
            return self;
        }
        let target = clamp(scale, metrics.min_scale, metrics.max_scale);
        if target == self.scale {
            return self;
        }
        let (nx, ny) = self.screen_to_document(metrics, anchor.0, anchor.1);
        let mut next = self;
        next.scale = target;
        next.anchor(nx, ny, anchor, metrics).clamp_pan(metrics)
    }

    /// Multiplies the zoom around one stage-centre offset.
    pub fn zoom_by(self, metrics: ViewMetrics, factor: f32, anchor: (f32, f32)) -> Self {
        if !factor.is_finite() || factor <= 0.0 {
            return self;
        }
        self.set_scale(metrics, self.scale * factor, anchor)
    }

    /// Adds a clockwise twist around `anchor` (offset from the stage centre).
    /// The document point under that offset stays there, so a two-finger twist
    /// turns about the midpoint instead of the paper's centre.
    pub fn rotate_by(self, metrics: ViewMetrics, delta: f32, anchor: (f32, f32)) -> Self {
        if !delta.is_finite() || delta == 0.0 {
            return self;
        }
        let (nx, ny) = self.screen_to_document(metrics, anchor.0, anchor.1);
        let mut next = self;
        next.rotation = normalize_angle(self.rotation + delta);
        next.anchor(nx, ny, anchor, metrics).clamp_pan(metrics)
    }

    /// Moves the view by a stage-pixel delta and keeps a margin on screen.
    pub fn pan_by(self, metrics: ViewMetrics, dx: f32, dy: f32) -> Self {
        if !dx.is_finite() || !dy.is_finite() {
            return self;
        }
        let mut next = self;
        next.pan_x += dx;
        next.pan_y += dy;
        next.clamp_pan(metrics)
    }

    /// Sets the clockwise rotation in radians, wrapped into (-π, π].
    pub fn set_rotation(self, radians: f32) -> Self {
        if !radians.is_finite() {
            return self;
        }
        let mut next = self;
        next.rotation = normalize_angle(radians);
        next
    }

    /// Replaces the view from a saved document. Values are clamped like a gesture.
    pub fn restore(self, metrics: ViewMetrics, saved: CanvasView) -> Self {
        if !saved.scale.is_finite() {
            return self;
        }
        let mut next = self;
        next.scale = clamp(saved.scale, metrics.min_scale, metrics.max_scale);
        next.pan_x = if saved.pan_x.is_finite() { saved.pan_x } else { 0.0 };
        next.pan_y = if saved.pan_y.is_finite() { saved.pan_y } else { 0.0 };
        next.rotation = if saved.rotation.is_finite() { normalize_angle(saved.rotation) } else { 0.0 };
        next.clamp_pan(metrics)
    }

    /// Maps a point offset from the stage centre into document-normalized coordinates.
    pub fn screen_to_document(self, metrics: ViewMetrics, from_center_x: f32, from_center_y: f32) -> (f32, f32) {
        let dx = from_center_x - self.pan_x;
        let dy = from_center_y - self.pan_y;
        let cos = (-self.rotation).cos();
        let sin = (-self.rotation).sin();
        let local_x = dx * cos - dy * sin;
        let local_y = dx * sin + dy * cos;
        let doc_w = metrics.doc_w.max(1.0) * self.scale;
        let doc_h = metrics.doc_h.max(1.0) * self.scale;
        (0.5 + local_x / doc_w, 0.5 + local_y / doc_h)
    }

    /// Places the document point `(nx, ny)` under an offset from the stage centre.
    fn anchor(self, nx: f32, ny: f32, anchor: (f32, f32), metrics: ViewMetrics) -> Self {
        let local_x = (nx - 0.5) * metrics.doc_w.max(1.0) * self.scale;
        let local_y = (ny - 0.5) * metrics.doc_h.max(1.0) * self.scale;
        let cos = self.rotation.cos();
        let sin = self.rotation.sin();
        let rotated_x = local_x * cos - local_y * sin;
        let rotated_y = local_x * sin + local_y * cos;
        let mut next = self;
        next.pan_x = anchor.0 - rotated_x;
        next.pan_y = anchor.1 - rotated_y;
        next
    }

    /// Keeps at least `min_visible` pixels of the canvas inside the stage.
    fn clamp_pan(self, metrics: ViewMetrics) -> Self {
        if metrics.stage_w <= 0.0 || metrics.stage_h <= 0.0 {
            return self;
        }
        let display_w = metrics.doc_w.max(1.0) * self.scale;
        let display_h = metrics.doc_h.max(1.0) * self.scale;
        let limit_x = (metrics.stage_w * 0.5 + display_w * 0.5 - metrics.min_visible.min(display_w)).max(0.0);
        let limit_y = (metrics.stage_h * 0.5 + display_h * 0.5 - metrics.min_visible.min(display_h)).max(0.0);
        let mut next = self;
        next.pan_x = clamp(self.pan_x, -limit_x, limit_x);
        next.pan_y = clamp(self.pan_y, -limit_y, limit_y);
        next
    }
}

/// Whole-pixel box that contains the document inside the stage.
/// `None` when the stage has not been laid out, so the shell keeps its current size.
pub fn contain_layout(stage_w: f32, stage_h: f32, doc_w: f32, doc_h: f32) -> Option<(i32, i32)> {
    if !(stage_w.is_finite() && stage_h.is_finite() && stage_w > 0.0 && stage_h > 0.0) {
        return None;
    }
    let doc_w = if doc_w.is_finite() { doc_w.max(1.0) } else { 1.0 };
    let doc_h = if doc_h.is_finite() { doc_h.max(1.0) } else { 1.0 };
    let scale = (stage_w / doc_w).min(stage_h / doc_h);
    let width = (doc_w * scale).round().max(1.0) as i32;
    let height = (doc_h * scale).round().max(1.0) as i32;
    Some((width, height))
}

fn clamp(value: f32, min: f32, max: f32) -> f32 {
    value.min(max).max(min)
}

fn normalize_angle(radians: f32) -> f32 {
    let mut angle = radians % FULL_TURN;
    if angle > std::f32::consts::PI {
        angle -= FULL_TURN;
    }
    if angle <= -std::f32::consts::PI {
        angle += FULL_TURN;
    }
    angle
}

#[cfg(test)]
mod tests {
    use super::*;

    fn metrics() -> ViewMetrics {
        ViewMetrics {
            stage_w: 200.0,
            stage_h: 200.0,
            surface_w: 100.0,
            surface_h: 100.0,
            doc_w: 100.0,
            doc_h: 100.0,
            min_scale: 0.02,
            max_scale: 8.0,
            min_visible: 80.0,
        }
    }

    #[test]
    fn stage_center_maps_to_the_document_center() {
        let view = CanvasView::default();
        let (x, y) = view.screen_to_document(metrics(), 0.0, 0.0);
        assert!((x - 0.5).abs() < 1.0e-5);
        assert!((y - 0.5).abs() < 1.0e-5);
    }

    #[test]
    fn zoom_keeps_the_anchor_on_the_same_document_point() {
        let view = CanvasView::default();
        let anchor = (50.0, 0.0);
        let before = view.screen_to_document(metrics(), anchor.0, anchor.1);
        let next = view.set_scale(metrics(), 2.0, anchor);
        let after = next.screen_to_document(metrics(), anchor.0, anchor.1);
        assert!((before.0 - 1.0).abs() < 1.0e-5);
        assert!((after.0 - before.0).abs() < 1.0e-4);
        assert!((after.1 - before.1).abs() < 1.0e-4);
        assert!((next.pan_x - -50.0).abs() < 1.0e-3);
    }

    #[test]
    fn rotate_keeps_the_anchor_on_the_same_document_point() {
        let metrics = metrics();
        let view = CanvasView::default().set_scale(metrics, 3.0, (40.0, -20.0));
        let anchor = (40.0, -20.0);
        let before = view.screen_to_document(metrics, anchor.0, anchor.1);
        let next = view.rotate_by(metrics, std::f32::consts::FRAC_PI_2, anchor);
        let after = next.screen_to_document(metrics, anchor.0, anchor.1);
        assert!((next.rotation - std::f32::consts::FRAC_PI_2).abs() < 1.0e-4);
        assert!((after.0 - before.0).abs() < 1.0e-4);
        assert!((after.1 - before.1).abs() < 1.0e-4);
    }

    #[test]
    fn pan_stops_at_the_visible_margin() {
        let tight = ViewMetrics { stage_w: 100.0, stage_h: 100.0, ..metrics() };
        let view = CanvasView::default().pan_by(tight, 1000.0, -1000.0);
        assert!((view.pan_x - 20.0).abs() < 1.0e-3);
        assert!((view.pan_y - -20.0).abs() < 1.0e-3);
    }

    #[test]
    fn fit_rect_uses_the_stage_and_the_document_fraction() {
        let view = CanvasView::default().fit_rect(metrics(), (0.25, 0.25), (0.75, 0.75));
        assert!((view.scale - 4.0).abs() < 1.0e-4);
    }

    #[test]
    fn contain_layout_rounds_the_fitted_box() {
        assert_eq!(contain_layout(800.0, 600.0, 400.0, 400.0), Some((600, 600)));
        assert_eq!(contain_layout(0.0, 600.0, 400.0, 400.0), None);
    }
}
