// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Hold-to-shape recognition for a finished freehand polyline.
//!
//! The shell only asks for a shape. Classification, perfect forms, 15° magnets,
//! node edits, angle snap, and arc-length sampling stay here so every platform
//! redraws the same outline.

/// One point in document pixels.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct QPoint {
    pub x: f32,
    pub y: f32,
}

impl QPoint {
    /// Builds a pixel point.
    pub fn new(x: f32, y: f32) -> Self {
        Self { x, y }
    }

    /// Euclidean distance to another point.
    pub fn dist(self, other: Self) -> f32 {
        (self.x - other.x).hypot(self.y - other.y)
    }
}

/// A recognized stroke that can be redrawn, dragged, and edited by its nodes.
#[derive(Clone, Debug, PartialEq)]
pub enum QuickShape {
    /// Open segment. Drag pivots around `a`.
    Line { a: QPoint, b: QPoint },
    /// Open circular arc through `a`, `via`, and `b`.
    Arc { a: QPoint, via: QPoint, b: QPoint },
    /// Open chain of straight segments. Drag scales around the centroid.
    Polyline { points: Vec<QPoint> },
    /// Circle or ellipse. `rot` is the major-axis angle in radians.
    Ellipse {
        cx: f32,
        cy: f32,
        rx: f32,
        ry: f32,
        rot: f32,
    },
    /// Three corners. Drag scales and rotates around the centroid.
    Triangle { corners: [QPoint; 3] },
    /// Four corners that are not a rectangle. Drag matches a rectangle.
    Quad { corners: [QPoint; 4] },
    /// Four corners in order. Drag scales and rotates around the center.
    Rect { corners: [QPoint; 4] },
}

/// Classifies `points` as a line, arc, polyline, triangle, rectangle, quad, or ellipse.
///
/// Open strokes prefer a straight line, then a smooth arc when no corner is
/// clear, and only then a polyline. Closed strokes prefer an ellipse when the
/// loop is round and has no hard corner, and only then a triangle, rectangle,
/// or quad. Scribbles return `None`.
/// `snap_angle` only pulls a nearly axis-aligned or 45° result onto that angle.
pub fn recognize(points: &[QPoint], snap_angle: bool) -> Option<QuickShape> {
    let cleaned = dedup(points, 0.6);
    if cleaned.len() < 4 {
        return None;
    }
    let length = path_length(&cleaned);
    if length < 12.0 {
        return None;
    }
    if let Some(loop_pts) = detect_and_trim_closed(&cleaned) {
        return recognize_closed(&loop_pts, snap_angle);
    }
    if let Some(line) = fit_line(&cleaned, snap_angle) {
        return Some(line);
    }
    if !open_has_hard_corner(&cleaned) {
        if let Some(arc) = fit_arc(&cleaned, snap_angle) {
            return Some(arc);
        }
    }
    if let Some(poly) = fit_polyline(&cleaned) {
        return Some(poly);
    }
    fit_arc(&cleaned, snap_angle)
}

/// Detects overshoot past the start point (trimming the tail) or direct closure.
fn detect_and_trim_closed(points: &[QPoint]) -> Option<Vec<QPoint>> {
    if points.len() < 4 {
        return None;
    }
    let length = path_length(points);
    let diag = bbox_diag(points).max(1.0);
    // Trim overshoot tails first so duplicated overlap points do not bias ellipse covariance.
    let start_idx = (points.len() * 7) / 10;
    if start_idx < points.len() - 1 {
        let mut best_idx = start_idx;
        let mut best_dist = f32::MAX;
        for (i, pt) in points.iter().enumerate().skip(start_idx) {
            let d = points[0].dist(*pt);
            if d < best_dist {
                best_dist = d;
                best_idx = i;
            }
        }
        if best_idx < points.len() - 1 && best_dist < (diag * 0.16).max(14.0) && best_idx >= 3 {
            let prefix = &points[..=best_idx];
            if path_length(prefix) >= diag * 1.8 {
                return Some(prefix.to_vec());
            }
        }
    }
    let span = points[0].dist(*points.last()?);
    // Slightly looser closure tolerance matches hand-drawn circles with a small gap.
    if span < (length * 0.28).max(20.0) && span < diag * 0.52 {
        return Some(points.to_vec());
    }
    None
}

/// Classifies a closed loop by competing ellipse radial error against polygon edge error.
fn recognize_closed(points: &[QPoint], snap_angle: bool) -> Option<QuickShape> {
    let diag = bbox_diag(points).max(1.0);
    let ellipse = fit_ellipse(points, snap_angle);
    let ellipse_err = ellipse_radial_error(points);

    let mut best_poly: Option<(f32, QuickShape)> = None;
    let mut consider = |shape: Option<QuickShape>| {
        let Some(candidate) = shape else {
            return;
        };
        let err = polygon_norm_error(&candidate, points, diag);
        if best_poly
            .as_ref()
            .is_none_or(|(best_err, _)| err < *best_err)
        {
            best_poly = Some((err, candidate));
        }
    };
    consider(fit_triangle(points, snap_angle));
    consider(fit_rect(points, snap_angle));
    consider(fit_quad(points, snap_angle));

    if let (Some(e_shape), Some(e_err)) = (ellipse, ellipse_err) {
        let poly_beats = best_poly
            .as_ref()
            .is_some_and(|(p_err, _)| *p_err < e_err * 0.92);
        // Smooth circles/ovals win unless a polygon hugs the samples clearly tighter.
        if !poly_beats && (e_err < 0.085 || best_poly.is_none()) {
            return Some(e_shape);
        }
        if let Some((p_err, p_shape)) = best_poly {
            if e_err < p_err * 0.92 {
                return Some(e_shape);
            }
            return Some(p_shape);
        }
        return Some(e_shape);
    }
    best_poly.map(|(_, shape)| shape)
}

/// Normalized mean edge error for a polygon candidate against the raw stroke points.
fn polygon_norm_error(shape: &QuickShape, points: &[QPoint], diag: f32) -> f32 {
    match shape {
        QuickShape::Triangle { corners } => edge_error_n(points, corners) / diag.max(1.0),
        QuickShape::Rect { corners } | QuickShape::Quad { corners } => {
            edge_error_n(points, corners) / diag.max(1.0)
        }
        _ => f32::MAX,
    }
}

/// True when an open stroke has at least one clear fold after simplification.
fn open_has_hard_corner(points: &[QPoint]) -> bool {
    let length = path_length(points);
    let simple = rdp(points, (length * 0.03).max(3.2));
    simple.windows(3).any(|triple| turn_amount(triple[0], triple[1], triple[2]) >= 0.62)
}

/// Samples `shape` at roughly `spacing` pixels along its outline.
///
/// A closed shape repeats the first point at the end so the stroke meets.
pub fn sample_shape(shape: &QuickShape, spacing: f32) -> Vec<QPoint> {
    let step = spacing.max(0.75);
    match shape {
        QuickShape::Line { a, b } => sample_line(*a, *b, step),
        QuickShape::Arc { a, via, b } => sample_arc(*a, *via, *b, step),
        QuickShape::Polyline { points } => sample_polyline(points, step, false),
        QuickShape::Ellipse {
            cx,
            cy,
            rx,
            ry,
            rot,
        } => sample_ellipse(*cx, *cy, rx.max(1.0), ry.max(1.0), *rot, step),
        QuickShape::Triangle { corners } => sample_polyline(corners, step, true),
        QuickShape::Quad { corners } | QuickShape::Rect { corners } => sample_rect(*corners, step),
    }
}

/// Moves a recognized shape with the current pointer.
///
/// A line keeps its start and follows `pointer`. Every other shape keeps the
/// center captured at hold time, then scales and rotates so `pointer` tracks
/// `anchor`. `magnet_15` snaps the resulting orientation to the nearest 15°.
/// `snap_angle` still only pulls a nearly 0/45/90° result when the magnet is off.
pub fn drag_shape(
    shape: &QuickShape,
    anchor: QPoint,
    pointer: QPoint,
    snap_angle: bool,
    magnet_15: bool,
) -> QuickShape {
    match shape {
        QuickShape::Line { a, .. } => {
            let mut angle = (pointer.y - a.y).atan2(pointer.x - a.x);
            angle = orient_angle(angle, snap_angle, magnet_15);
            let len = a.dist(pointer).max(1.0);
            QuickShape::Line {
                a: *a,
                b: QPoint::new(a.x + angle.cos() * len, a.y + angle.sin() * len),
            }
        }
        QuickShape::Arc { a, via, b } => {
            let center = arc_center(*a, *via, *b).unwrap_or_else(|| midpoint(*a, *b));
            let (scale, delta) = drag_scale_rotate(center, anchor, pointer);
            let delta = orient_delta(center, *a, delta, snap_angle, magnet_15);
            QuickShape::Arc {
                a: transform_point(*a, center, scale, delta),
                via: transform_point(*via, center, scale, delta),
                b: transform_point(*b, center, scale, delta),
            }
        }
        QuickShape::Polyline { points } => {
            let center = centroid(points);
            let (scale, delta) = drag_scale_rotate(center, anchor, pointer);
            let pivot = points.first().copied().unwrap_or(center);
            let delta = orient_delta(center, pivot, delta, snap_angle, magnet_15);
            QuickShape::Polyline {
                points: points
                    .iter()
                    .map(|point| transform_point(*point, center, scale, delta))
                    .collect(),
            }
        }
        QuickShape::Ellipse {
            cx,
            cy,
            rx,
            ry,
            rot,
        } => {
            let center = QPoint::new(*cx, *cy);
            let (scale, delta) = drag_scale_rotate(center, anchor, pointer);
            let mut next_rot = *rot + delta;
            next_rot = orient_angle(next_rot, snap_angle, magnet_15);
            QuickShape::Ellipse {
                cx: *cx,
                cy: *cy,
                rx: (*rx * scale).max(1.0),
                ry: (*ry * scale).max(1.0),
                rot: next_rot,
            }
        }
        QuickShape::Triangle { corners } => {
            let center = centroid(corners);
            let (scale, delta) = drag_scale_rotate(center, anchor, pointer);
            let delta = orient_delta(center, corners[0], delta, snap_angle, magnet_15);
            let mut next = *corners;
            for corner in &mut next {
                *corner = transform_point(*corner, center, scale, delta);
            }
            QuickShape::Triangle { corners: next }
        }
        QuickShape::Quad { corners } => {
            let center = rect_center(*corners);
            let (scale, delta) = drag_scale_rotate(center, anchor, pointer);
            let delta = orient_delta(center, corners[0], delta, snap_angle, magnet_15);
            let mut next = *corners;
            for corner in &mut next {
                *corner = transform_point(*corner, center, scale, delta);
            }
            QuickShape::Quad { corners: next }
        }
        QuickShape::Rect { corners } => {
            let center = rect_center(*corners);
            let (scale, delta) = drag_scale_rotate(center, anchor, pointer);
            let mut next = *corners;
            for corner in &mut next {
                *corner = transform_point(*corner, center, scale, delta);
            }
            if magnet_15 {
                next = magnet_rect(next);
            } else if snap_angle {
                next = snap_rect(next);
            }
            QuickShape::Rect { corners: next }
        }
    }
}

/// Snaps a locked shape to its regular form when one exists.
///
/// An ellipse becomes a circle, a rectangle becomes a square, and a triangle
/// becomes equilateral. Lines, arcs, polylines, and skewed quads stay as drawn.
pub fn perfect_shape(shape: &QuickShape) -> QuickShape {
    match shape {
        QuickShape::Ellipse { cx, cy, rx, ry, rot } => {
            let radius = ((*rx + *ry) * 0.5).max(1.0);
            QuickShape::Ellipse {
                cx: *cx,
                cy: *cy,
                rx: radius,
                ry: radius,
                rot: *rot,
            }
        }
        QuickShape::Rect { corners } => QuickShape::Rect {
            corners: square_corners(*corners),
        },
        QuickShape::Triangle { corners } => QuickShape::Triangle {
            corners: equilateral_corners(*corners),
        },
        other => other.clone(),
    }
}

/// Editable handles for `shape`, in document pixels.
///
/// A line has two ends, an arc adds a bend, polygons list every vertex, and an
/// ellipse uses the four axis tips.
pub fn shape_nodes(shape: &QuickShape) -> Vec<QPoint> {
    match shape {
        QuickShape::Line { a, b } => vec![*a, *b],
        QuickShape::Arc { a, via, b } => vec![*a, *via, *b],
        QuickShape::Polyline { points } => points.clone(),
        QuickShape::Ellipse {
            cx,
            cy,
            rx,
            ry,
            rot,
        } => {
            let cos = rot.cos();
            let sin = rot.sin();
            vec![
                QPoint::new(cx + rx * cos, cy + rx * sin),
                QPoint::new(cx - ry * sin, cy + ry * cos),
                QPoint::new(cx - rx * cos, cy - rx * sin),
                QPoint::new(cx + ry * sin, cy - ry * cos),
            ]
        }
        QuickShape::Triangle { corners } => corners.to_vec(),
        QuickShape::Quad { corners } | QuickShape::Rect { corners } => corners.to_vec(),
    }
}

/// Moves one handle and rebuilds the shape. Unknown indexes leave the shape unchanged.
pub fn move_node(shape: &QuickShape, index: usize, point: QPoint) -> QuickShape {
    match shape {
        QuickShape::Line { a, b } => match index {
            0 => QuickShape::Line { a: point, b: *b },
            1 => QuickShape::Line { a: *a, b: point },
            _ => shape.clone(),
        },
        QuickShape::Arc { a, via, b } => match index {
            0 => QuickShape::Arc {
                a: point,
                via: *via,
                b: *b,
            },
            1 => QuickShape::Arc {
                a: *a,
                via: point,
                b: *b,
            },
            2 => QuickShape::Arc {
                a: *a,
                via: *via,
                b: point,
            },
            _ => shape.clone(),
        },
        QuickShape::Polyline { points } => {
            let mut next = points.clone();
            if let Some(slot) = next.get_mut(index) {
                *slot = point;
            }
            QuickShape::Polyline { points: next }
        }
        QuickShape::Ellipse { cx, cy, rot, .. } => {
            let center = QPoint::new(*cx, *cy);
            let radius = center.dist(point).max(1.0);
            let mut next = shape.clone();
            if let QuickShape::Ellipse { rx, ry, .. } = &mut next {
                if index % 2 == 0 {
                    *rx = radius;
                } else {
                    *ry = radius;
                }
            }
            let _ = rot;
            next
        }
        QuickShape::Triangle { corners } => {
            let mut next = *corners;
            if index < 3 {
                next[index] = point;
            }
            QuickShape::Triangle { corners: next }
        }
        QuickShape::Quad { corners } => {
            let mut next = *corners;
            if index < 4 {
                next[index] = point;
            }
            QuickShape::Quad { corners: next }
        }
        QuickShape::Rect { corners } => {
            if index < 4 {
                // Keep the opposite corner `(index + 2) % 4` fixed and preserve the
                // original edge orientation from `corners`, avoiding angle drift on drag.
                return QuickShape::Rect {
                    corners: rect_from_dragged_corner(*corners, index, point),
                };
            }
            shape.clone()
        }
    }
}

/// Uniformly scales `shape` around its center by `factor`.
pub fn scale_shape(shape: &QuickShape, factor: f32) -> QuickShape {
    let scale = factor.clamp(0.15, 8.0);
    let center = shape_center(shape);
    map_points(shape, |point| {
        QPoint::new(
            center.x + (point.x - center.x) * scale,
            center.y + (point.y - center.y) * scale,
        )
    })
}

/// Rotates `shape` around its center by `delta_rad` radians.
pub fn rotate_shape(shape: &QuickShape, delta_rad: f32) -> QuickShape {
    if !delta_rad.is_finite() || delta_rad.abs() < 1e-6 {
        return shape.clone();
    }
    let center = shape_center(shape);
    match shape {
        QuickShape::Ellipse {
            cx,
            cy,
            rx,
            ry,
            rot,
        } => QuickShape::Ellipse {
            cx: *cx,
            cy: *cy,
            rx: *rx,
            ry: *ry,
            rot: *rot + delta_rad,
        },
        _ => map_points(shape, |point| transform_point(point, center, 1.0, delta_rad)),
    }
}

/// Translates `shape` by `(dx, dy)` in document pixels.
pub fn translate_shape(shape: &QuickShape, dx: f32, dy: f32) -> QuickShape {
    if !dx.is_finite() || !dy.is_finite() || (dx.abs() < 1e-6 && dy.abs() < 1e-6) {
        return shape.clone();
    }
    map_points(shape, |point| QPoint::new(point.x + dx, point.y + dy))
}

/// Rebuilds `shape` as `kind` when that conversion is allowed.
///
/// `kind` is one of `line`, `arc`, `polyline`, `ellipse`, `circle`, `triangle`,
/// `quad`, `rect`, or `square`.
pub fn convert_shape(shape: &QuickShape, kind: &str) -> Option<QuickShape> {
    match kind {
        "line" => {
            let nodes = shape_nodes(shape);
            let a = *nodes.first()?;
            let b = *nodes.last()?;
            Some(QuickShape::Line { a, b })
        }
        "arc" => {
            let nodes = shape_nodes(shape);
            let a = *nodes.first()?;
            let b = *nodes.last()?;
            let mid = midpoint(a, b);
            let via = match shape {
                QuickShape::Arc { via, .. } => *via,
                _ => {
                    let dx = b.x - a.x;
                    let dy = b.y - a.y;
                    let len = dx.hypot(dy).max(1.0);
                    QPoint::new(mid.x - dy / len * len * 0.25, mid.y + dx / len * len * 0.25)
                }
            };
            Some(QuickShape::Arc { a, via, b })
        }
        "polyline" => {
            let mut points = shape_nodes(shape);
            if points.len() >= 2 && points.first() == points.last() {
                points.pop();
            }
            if points.len() < 2 {
                return None;
            }
            Some(QuickShape::Polyline { points })
        }
        "ellipse" | "circle" => {
            let (cx, cy, rx, ry, rot) = ellipse_from_shape(shape)?;
            let shape = QuickShape::Ellipse { cx, cy, rx, ry, rot };
            if kind == "circle" {
                Some(perfect_shape(&shape))
            } else {
                Some(shape)
            }
        }
        "triangle" => {
            let nodes = closed_vertices(shape)?;
            if nodes.len() < 3 {
                return None;
            }
            Some(QuickShape::Triangle {
                corners: [nodes[0], nodes[1], nodes[2]],
            })
        }
        "quad" | "rect" | "square" => {
            let corners = quad_from_shape(shape)?;
            let shape = if kind == "quad" {
                QuickShape::Quad { corners }
            } else {
                QuickShape::Rect {
                    corners: if kind == "square" {
                        square_corners(corners)
                    } else {
                        order_corners(corners)
                    },
                }
            };
            Some(shape)
        }
        _ => None,
    }
}

/// Stable kind name used by the edit bar and the JSON snapshot.
pub fn shape_kind(shape: &QuickShape) -> &'static str {
    match shape {
        QuickShape::Line { .. } => "line",
        QuickShape::Arc { .. } => "arc",
        QuickShape::Polyline { .. } => "polyline",
        QuickShape::Ellipse { rx, ry, .. } if (rx - ry).abs() <= 0.6 => "circle",
        QuickShape::Ellipse { .. } => "ellipse",
        QuickShape::Triangle { .. } => "triangle",
        QuickShape::Quad { .. } => "quad",
        QuickShape::Rect { corners } if is_square(*corners) => "square",
        QuickShape::Rect { .. } => "rect",
    }
}

/// Compact JSON snapshot: kind plus node coordinates in document pixels.
#[cfg(test)]
pub fn shape_to_json(shape: &QuickShape) -> String {
    let nodes: Vec<serde_json::Value> = shape_nodes(shape)
        .into_iter()
        .map(|point| serde_json::json!([point.x, point.y]))
        .collect();
    serde_json::json!({ "kind": shape_kind(shape), "nodes": nodes }).to_string()
}

/// Rebuilds a shape from `shape_to_json`. Returns `None` when the payload is incomplete.
pub fn shape_from_json(text: &str) -> Option<QuickShape> {
    let value: serde_json::Value = serde_json::from_str(text).ok()?;
    let kind = value.get("kind")?.as_str()?;
    let nodes = value.get("nodes")?.as_array()?;
    let points: Vec<QPoint> = nodes
        .iter()
        .filter_map(|node| {
            let pair = node.as_array()?;
            Some(QPoint::new(
                pair.first()?.as_f64()? as f32,
                pair.get(1)?.as_f64()? as f32,
            ))
        })
        .collect();
    match kind {
        "line" if points.len() >= 2 => Some(QuickShape::Line {
            a: points[0],
            b: points[1],
        }),
        "arc" if points.len() >= 3 => Some(QuickShape::Arc {
            a: points[0],
            via: points[1],
            b: points[2],
        }),
        "polyline" if points.len() >= 2 => Some(QuickShape::Polyline { points }),
        "ellipse" | "circle" if points.len() >= 4 => ellipse_from_nodes(&points),
        "triangle" if points.len() >= 3 => Some(QuickShape::Triangle {
            corners: [points[0], points[1], points[2]],
        }),
        "quad" if points.len() >= 4 => Some(QuickShape::Quad {
            corners: [points[0], points[1], points[2], points[3]],
        }),
        "rect" | "square" if points.len() >= 4 => Some(QuickShape::Rect {
            corners: [points[0], points[1], points[2], points[3]],
        }),
        _ => None,
    }
}

/// Center used for edit-time uniform scale.
pub fn shape_center(shape: &QuickShape) -> QPoint {
    match shape {
        QuickShape::Line { a, b } => midpoint(*a, *b),
        QuickShape::Arc { a, via, b } => arc_center(*a, *via, *b).unwrap_or_else(|| midpoint(*a, *b)),
        QuickShape::Polyline { points } => centroid(points),
        QuickShape::Ellipse { cx, cy, .. } => QPoint::new(*cx, *cy),
        QuickShape::Triangle { corners } => centroid(corners),
        QuickShape::Quad { corners } | QuickShape::Rect { corners } => rect_center(*corners),
    }
}

/// Drops consecutive points closer than `min_dist`.
fn dedup(points: &[QPoint], min_dist: f32) -> Vec<QPoint> {
    let mut out = Vec::with_capacity(points.len());
    for point in points {
        if out
            .last()
            .is_none_or(|prev: &QPoint| prev.dist(*point) >= min_dist)
        {
            out.push(*point);
        }
    }
    out
}

/// Polyline length.
fn path_length(points: &[QPoint]) -> f32 {
    points.windows(2).map(|pair| pair[0].dist(pair[1])).sum()
}

/// Diagonal of the axis-aligned bounds.
fn bbox_diag(points: &[QPoint]) -> f32 {
    let mut min_x = f32::MAX;
    let mut min_y = f32::MAX;
    let mut max_x = f32::MIN;
    let mut max_y = f32::MIN;
    for point in points {
        min_x = min_x.min(point.x);
        min_y = min_y.min(point.y);
        max_x = max_x.max(point.x);
        max_y = max_y.max(point.y);
    }
    (max_x - min_x).hypot(max_y - min_y)
}

/// Fits an open stroke to a straight segment when every point stays near the chord.
fn fit_line(points: &[QPoint], snap_angle: bool) -> Option<QuickShape> {
    let a = points[0];
    let b = *points.last()?;
    let chord = a.dist(b);
    if chord < 12.0 {
        return None;
    }
    let length = path_length(points);
    if length > chord * 1.7 {
        return None;
    }
    let mut worst: f32 = 0.0;
    for point in points {
        worst = worst.max(point_line_dist(*point, a, b));
    }
    if worst > (chord * 0.075).max(4.0) {
        return None;
    }
    let mut angle = (b.y - a.y).atan2(b.x - a.x);
    if snap_angle {
        angle = snap_radians(angle);
    }
    Some(QuickShape::Line {
        a,
        b: QPoint::new(a.x + angle.cos() * chord, a.y + angle.sin() * chord),
    })
}

/// Fits an open stroke to a few straight segments with sharp corners.
fn fit_polyline(points: &[QPoint]) -> Option<QuickShape> {
    let length = path_length(points);
    let simple = rdp(points, (length * 0.03).max(3.2));
    if simple.len() < 3 || simple.len() > 6 {
        return None;
    }
    let simple_len = path_length(&simple);
    if length > simple_len * 1.16 {
        return None;
    }
    for window in simple.windows(2) {
        if window[0].dist(window[1]) < 10.0 {
            return None;
        }
    }
    let mut sharp = 0;
    for triple in simple.windows(3) {
        // A sampled arc can simplify to several mild bends. A polyline needs a real corner.
        if turn_amount(triple[0], triple[1], triple[2]) >= 0.62 {
            sharp += 1;
        } else {
            return None;
        }
    }
    if sharp == 0 {
        return None;
    }
    let mut err = 0.0;
    for point in points {
        let mut best = f32::MAX;
        for window in simple.windows(2) {
            best = best.min(point_segment_dist(*point, window[0], window[1]));
        }
        err += best;
    }
    err /= points.len().max(1) as f32;
    if err > (length * 0.035).max(3.5) {
        return None;
    }
    Some(QuickShape::Polyline { points: simple })
}

/// Fits a smooth open bend to the circle through the ends and the farthest sample.
fn fit_arc(points: &[QPoint], snap_angle: bool) -> Option<QuickShape> {
    let a = points[0];
    let b = *points.last()?;
    let chord = a.dist(b);
    if chord < 12.0 {
        return None;
    }
    let length = path_length(points);
    if length < chord * 1.06 || length > chord * 2.4 {
        return None;
    }
    let mut via = points[points.len() / 2];
    let mut best = 0.0;
    for point in points {
        let dist = point_line_dist(*point, a, b);
        if dist > best {
            best = dist;
            via = *point;
        }
    }
    if best < (chord * 0.08).max(4.0) {
        return None;
    }
    let (center, radius) = circumcircle(a, via, b)?;
    if radius < 8.0 || radius > chord * 8.0 {
        return None;
    }
    let mut err = 0.0;
    for point in points {
        err += (point.dist(center) - radius).abs();
    }
    err /= points.len().max(1) as f32;
    if err > (radius * 0.12).max(3.5) {
        return None;
    }
    let mut arc = QuickShape::Arc { a, via, b };
    if snap_angle {
        arc = snap_arc(arc);
    }
    Some(arc)
}

/// Fits a closed stroke to a triangle when three corners dominate the outline.
fn fit_triangle(points: &[QPoint], snap_angle: bool) -> Option<QuickShape> {
    let diag = bbox_diag(points).max(1.0);
    let mut loop_pts = points.to_vec();
    if loop_pts.len() >= 2 && loop_pts[0].dist(*loop_pts.last()?) < diag * 0.12 {
        loop_pts.pop();
    }
    let simple = rdp_closed(&loop_pts, (diag * 0.05).max(2.8));
    if simple.len() < 3 || simple.len() > 6 {
        return None;
    }
    let corners = strongest_n(&simple, 3)?;
    if corners.iter().any(|corner| {
        corners
            .iter()
            .filter(|other| other.dist(*corner) < 8.0)
            .count()
            > 1
    }) {
        return None;
    }
    let mut fitted = order_triangle(corners);
    if edge_error_n(points, &fitted) > diag * 0.07 {
        return None;
    }
    // A rounded loop sits far inside its corner triangle.
    if edge_error_n(points, &fitted) > 0.0 && polygon_fill_ratio(points, &fitted) < 0.42 {
        return None;
    }
    if snap_angle {
        fitted = snap_polygon3(fitted);
    }
    Some(QuickShape::Triangle { corners: fitted })
}

/// Fits a closed stroke to a rectangle when the simplified outline has four corners.
fn fit_rect(points: &[QPoint], snap_angle: bool) -> Option<QuickShape> {
    let fitted = fit_quad_corners(points)?;
    if !rect_like(&fitted) {
        return None;
    }
    let diag = bbox_diag(points).max(1.0);
    if edge_error(points, &fitted) > diag * 0.085 {
        return None;
    }
    // Enforce exact 90-degree corners aligned to the average opposite-edge direction.
    let mut fitted = orthogonalize_rect(fitted);
    if snap_angle {
        fitted = snap_rect(fitted);
    }
    Some(QuickShape::Rect { corners: fitted })
}

/// Projects four rectangle-like corners onto their average primary axis so all corners are 90°.
fn orthogonalize_rect(corners: [QPoint; 4]) -> [QPoint; 4] {
    let ordered = order_corners(corners);
    let e0x = ordered[1].x - ordered[0].x;
    let e0y = ordered[1].y - ordered[0].y;
    let e2x = ordered[2].x - ordered[3].x;
    let e2y = ordered[2].y - ordered[3].y;
    let mut ax = e0x + e2x;
    let mut ay = e0y + e2y;
    let len = ax.hypot(ay);
    if len < 1e-4 {
        return ordered;
    }
    ax /= len;
    ay /= len;
    let px = -ay;
    let py = ax;
    let center = rect_center(ordered);
    let mut half_w: f32 = 0.0;
    let mut half_h: f32 = 0.0;
    for corner in &ordered {
        let dx = corner.x - center.x;
        let dy = corner.y - center.y;
        half_w += (dx * ax + dy * ay).abs();
        half_h += (dx * px + dy * py).abs();
    }
    half_w = (half_w * 0.25).max(4.0);
    half_h = (half_h * 0.25).max(4.0);
    order_corners([
        QPoint::new(
            center.x - ax * half_w - px * half_h,
            center.y - ay * half_w - py * half_h,
        ),
        QPoint::new(
            center.x + ax * half_w - px * half_h,
            center.y + ay * half_w - py * half_h,
        ),
        QPoint::new(
            center.x + ax * half_w + px * half_h,
            center.y + ay * half_w + py * half_h,
        ),
        QPoint::new(
            center.x - ax * half_w + px * half_h,
            center.y - ay * half_w + py * half_h,
        ),
    ])
}

/// Fits a closed four-corner stroke that is not rectangle-like.
fn fit_quad(points: &[QPoint], snap_angle: bool) -> Option<QuickShape> {
    let mut fitted = fit_quad_corners(points)?;
    if rect_like(&fitted) {
        return None;
    }
    let diag = bbox_diag(points).max(1.0);
    let edges = edge_error(points, &fitted);
    if edges > diag * 0.07 {
        return None;
    }
    // Prefer the ellipse only when the loop hugs a smooth oval better than these edges.
    if let Some(radial) = ellipse_radial_error(points) {
        if radial * diag < edges {
            return None;
        }
    }
    if snap_angle {
        fitted = snap_rect(fitted);
    }
    Some(QuickShape::Quad { corners: fitted })
}

/// Shared four-corner extraction for rectangles and general quads.
fn fit_quad_corners(points: &[QPoint]) -> Option<[QPoint; 4]> {
    let diag = bbox_diag(points).max(1.0);
    let mut loop_pts = points.to_vec();
    if loop_pts.len() >= 2 && loop_pts[0].dist(*loop_pts.last()?) < diag * 0.12 {
        loop_pts.pop();
    }
    let simple = rdp_closed(&loop_pts, (diag * 0.045).max(2.5));
    if simple.len() < 4 || simple.len() > 8 {
        return None;
    }
    let corners = strongest_corners(&simple)?;
    let ordered = order_corners(corners);
    // An ellipse can simplify to four extrema. Those turns are too soft for a quad.
    for i in 0..4 {
        let prev = ordered[(i + 3) % 4];
        let cur = ordered[i];
        let next = ordered[(i + 1) % 4];
        if turn_amount(prev, cur, next) < 0.62 {
            return None;
        }
    }
    for i in 0..4 {
        if ordered[i].dist(ordered[(i + 1) % 4]) < 8.0 {
            return None;
        }
    }
    Some(ordered)
}

/// Distance from `point` to the infinite line through `a` and `b`.
fn point_line_dist(point: QPoint, a: QPoint, b: QPoint) -> f32 {
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    let len = dx.hypot(dy).max(1e-4);
    ((point.x - a.x) * dy - (point.y - a.y) * dx).abs() / len
}

/// Keeps the four sharpest turns of a simplified closed outline.
fn strongest_corners(points: &[QPoint]) -> Option<[QPoint; 4]> {
    if points.len() == 4 {
        return Some([points[0], points[1], points[2], points[3]]);
    }
    let picked = strongest_n(points, 4)?;
    Some([picked[0], picked[1], picked[2], picked[3]])
}

/// Keeps the `count` sharpest turns, rejecting a weak corner.
fn strongest_n(points: &[QPoint], count: usize) -> Option<Vec<QPoint>> {
    if points.len() < count {
        return None;
    }
    let mut scored: Vec<(f32, QPoint)> = points
        .iter()
        .enumerate()
        .map(|(i, point)| {
            let prev = points[(i + points.len() - 1) % points.len()];
            let next = points[(i + 1) % points.len()];
            (turn_amount(prev, *point, next), *point)
        })
        .collect();
    scored.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    if scored.len() < count || scored[count - 1].0 < 0.42 {
        return None;
    }
    Some(scored.into_iter().take(count).map(|item| item.1).collect())
}

/// Absolute turning sine at `b`, from 0 (straight) to 1 (right angle or sharper).
fn turn_amount(a: QPoint, b: QPoint, c: QPoint) -> f32 {
    let v1x = b.x - a.x;
    let v1y = b.y - a.y;
    let v2x = c.x - b.x;
    let v2y = c.y - b.y;
    let n1 = v1x.hypot(v1y).max(1e-4);
    let n2 = v2x.hypot(v2y).max(1e-4);
    ((v1x * v2y - v1y * v2x) / (n1 * n2)).abs()
}

/// True when opposite sides are similar and corners are near square.
fn rect_like(corners: &[QPoint; 4]) -> bool {
    let ordered = order_corners(*corners);
    let mut sides = [0.0; 4];
    for i in 0..4 {
        sides[i] = ordered[i].dist(ordered[(i + 1) % 4]);
    }
    if sides.iter().any(|side| *side < 8.0) {
        return false;
    }
    let long = sides.iter().copied().fold(0.0, f32::max);
    let short = sides.iter().copied().fold(f32::MAX, f32::min);
    if long > short * 8.0 {
        return false;
    }
    for i in 0..4 {
        let prev = ordered[(i + 3) % 4];
        let cur = ordered[i];
        let next = ordered[(i + 1) % 4];
        let dot = corner_cosine(prev, cur, next).abs();
        if dot > 0.42 {
            return false;
        }
    }
    let a = sides[0].max(sides[2]) / sides[0].min(sides[2]).max(1.0);
    let b = sides[1].max(sides[3]) / sides[1].min(sides[3]).max(1.0);
    a < 1.45 && b < 1.45
}

/// Cosine of the interior turn. A square corner is near 0.
fn corner_cosine(a: QPoint, b: QPoint, c: QPoint) -> f32 {
    let v1x = a.x - b.x;
    let v1y = a.y - b.y;
    let v2x = c.x - b.x;
    let v2y = c.y - b.y;
    let n = v1x.hypot(v1y) * v2x.hypot(v2y);
    if n < 1e-4 {
        return 1.0;
    }
    (v1x * v2x + v1y * v2y) / n
}

/// Orders four corners counter-clockwise around their centroid.
fn order_corners(corners: [QPoint; 4]) -> [QPoint; 4] {
    let center = rect_center(corners);
    let mut ordered = corners;
    ordered.sort_by(|p, q| {
        let ap = (p.y - center.y).atan2(p.x - center.x);
        let aq = (q.y - center.y).atan2(q.x - center.x);
        ap.partial_cmp(&aq).unwrap_or(std::cmp::Ordering::Equal)
    });
    ordered
}

/// Orders three corners counter-clockwise around their centroid.
fn order_triangle(corners: Vec<QPoint>) -> [QPoint; 3] {
    let mut ordered = [corners[0], corners[1], corners[2]];
    let center = centroid(&ordered);
    ordered.sort_by(|p, q| {
        let ap = (p.y - center.y).atan2(p.x - center.x);
        let aq = (q.y - center.y).atan2(q.x - center.x);
        ap.partial_cmp(&aq).unwrap_or(std::cmp::Ordering::Equal)
    });
    ordered
}

/// Centroid of four corners.
fn rect_center(corners: [QPoint; 4]) -> QPoint {
    centroid(&corners)
}

/// Average of the given points.
fn centroid(points: &[QPoint]) -> QPoint {
    let n = points.len().max(1) as f32;
    QPoint::new(
        points.iter().map(|p| p.x).sum::<f32>() / n,
        points.iter().map(|p| p.y).sum::<f32>() / n,
    )
}

/// Midpoint of a segment.
fn midpoint(a: QPoint, b: QPoint) -> QPoint {
    QPoint::new((a.x + b.x) * 0.5, (a.y + b.y) * 0.5)
}

/// Mean distance from samples to the nearest rectangle edge.
fn edge_error(points: &[QPoint], corners: &[QPoint; 4]) -> f32 {
    edge_error_n(points, corners)
}

/// Mean distance from samples to the nearest edge of a closed polygon.
fn edge_error_n(points: &[QPoint], corners: &[QPoint]) -> f32 {
    let mut sum = 0.0;
    let n = corners.len().max(1);
    for point in points {
        let mut best = f32::MAX;
        for i in 0..n {
            best = best.min(point_segment_dist(*point, corners[i], corners[(i + 1) % n]));
        }
        sum += best;
    }
    sum / points.len().max(1) as f32
}

/// Distance from a point to a finite segment.
fn point_segment_dist(point: QPoint, a: QPoint, b: QPoint) -> f32 {
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    let len2 = dx * dx + dy * dy;
    if len2 < 1e-4 {
        return point.dist(a);
    }
    let t = (((point.x - a.x) * dx + (point.y - a.y) * dy) / len2).clamp(0.0, 1.0);
    point.dist(QPoint::new(a.x + dx * t, a.y + dy * t))
}

/// Mean absolute radial miss of the covariance ellipse, or `None` if it cannot be fit.
fn ellipse_radial_error(points: &[QPoint]) -> Option<f32> {
    let shape = fit_ellipse(points, false)?;
    let QuickShape::Ellipse {
        cx,
        cy,
        rx,
        ry,
        rot,
    } = shape
    else {
        return None;
    };
    let cos = rot.cos();
    let sin = rot.sin();
    let mut err = 0.0;
    for point in points {
        let dx = point.x - cx;
        let dy = point.y - cy;
        let u = dx * cos + dy * sin;
        let v = -dx * sin + dy * cos;
        err += ((u / rx.max(1.0)).hypot(v / ry.max(1.0)) - 1.0).abs();
    }
    Some(err / points.len().max(1) as f32)
}

/// Fits a closed stroke to an ellipse via the sample covariance.
fn fit_ellipse(points: &[QPoint], snap_angle: bool) -> Option<QuickShape> {
    let n = points.len() as f32;
    let cx = points.iter().map(|p| p.x).sum::<f32>() / n;
    let cy = points.iter().map(|p| p.y).sum::<f32>() / n;
    let mut xx = 0.0;
    let mut yy = 0.0;
    let mut xy = 0.0;
    for point in points {
        let dx = point.x - cx;
        let dy = point.y - cy;
        xx += dx * dx;
        yy += dy * dy;
        xy += dx * dy;
    }
    xx /= n;
    yy /= n;
    xy /= n;
    let mut rot = 0.5 * (2.0 * xy).atan2(xx - yy);
    let cos = rot.cos();
    let sin = rot.sin();
    let mut max_u: f32 = 0.0;
    let mut max_v: f32 = 0.0;
    let mut local = Vec::with_capacity(points.len());
    for point in points {
        let dx = point.x - cx;
        let dy = point.y - cy;
        let u = dx * cos + dy * sin;
        let v = -dx * sin + dy * cos;
        max_u = max_u.max(u.abs());
        max_v = max_v.max(v.abs());
        local.push((u, v));
    }
    if max_u < 6.0 || max_v < 6.0 {
        return None;
    }
    let mut err = 0.0;
    for (u, v) in &local {
        let radial = (u / max_u).hypot(v / max_v);
        err += (radial - 1.0).abs();
    }
    err /= n;
    if err > 0.18 {
        return None;
    }
    let (mut rx, mut ry, axis) = if max_u >= max_v {
        (max_u, max_v, rot)
    } else {
        (max_v, max_u, rot + std::f32::consts::FRAC_PI_2)
    };
    // Snap near-circular ellipses directly to a true circle (画世界Pro behavior).
    if (rx - ry).abs() / rx.max(ry).max(1.0) < 0.12 {
        let radius = (rx + ry) * 0.5;
        rx = radius;
        ry = radius;
    }
    rot = axis;
    if snap_angle {
        rot = snap_radians(rot);
    }
    Some(QuickShape::Ellipse {
        cx,
        cy,
        rx,
        ry,
        rot,
    })
}

/// Simplifies a closed outline by splitting at the point farthest from the start.
fn rdp_closed(points: &[QPoint], epsilon: f32) -> Vec<QPoint> {
    if points.len() < 4 {
        return points.to_vec();
    }
    let mut far = 1;
    let mut best = 0.0;
    for (i, point) in points.iter().enumerate().skip(1) {
        let dist = points[0].dist(*point);
        if dist > best {
            best = dist;
            far = i;
        }
    }
    let mut left = rdp(&points[..=far], epsilon);
    let mut right_src = points[far..].to_vec();
    right_src.push(points[0]);
    let right = rdp(&right_src, epsilon);
    left.pop();
    left.extend(right.into_iter().take_while(|point| point.dist(points[0]) > 0.01));
    left
}

/// Ramer–Douglas–Peucker simplification.
fn rdp(points: &[QPoint], epsilon: f32) -> Vec<QPoint> {
    if points.len() < 3 {
        return points.to_vec();
    }
    let mut keep = vec![false; points.len()];
    keep[0] = true;
    keep[points.len() - 1] = true;
    rdp_mark(points, 0, points.len() - 1, epsilon, &mut keep);
    points
        .iter()
        .enumerate()
        .filter_map(|(i, point)| keep[i].then_some(*point))
        .collect()
}

/// Marks the farthest point of each span that still exceeds `epsilon`.
fn rdp_mark(points: &[QPoint], start: usize, end: usize, epsilon: f32, keep: &mut [bool]) {
    if end <= start + 1 {
        return;
    }
    let mut worst = 0.0;
    let mut index = start;
    for i in (start + 1)..end {
        let dist = point_line_dist(points[i], points[start], points[end]);
        if dist > worst {
            worst = dist;
            index = i;
        }
    }
    if worst > epsilon {
        keep[index] = true;
        rdp_mark(points, start, index, epsilon, keep);
        rdp_mark(points, index, end, epsilon, keep);
    }
}

/// Snaps an angle to the nearest 0/45/90° only when it is already close.
fn snap_radians(angle: f32) -> f32 {
    snap_to_step(angle, 45.0, 8.0)
}

/// Snaps an angle to the nearest 15°.
fn magnet_radians(angle: f32) -> f32 {
    let deg = angle.to_degrees();
    let nearest = (deg / 15.0).round() * 15.0;
    nearest.to_radians()
}

/// Applies the 15° magnet, otherwise the optional 45° snap.
fn orient_angle(angle: f32, snap_angle: bool, magnet_15: bool) -> f32 {
    if magnet_15 {
        magnet_radians(angle)
    } else if snap_angle {
        snap_radians(angle)
    } else {
        angle
    }
}

/// Adjusts a drag rotation so the tracked corner lands on the snapped heading.
fn orient_delta(
    center: QPoint,
    tracked: QPoint,
    delta: f32,
    snap_angle: bool,
    magnet_15: bool,
) -> f32 {
    if !magnet_15 && !snap_angle {
        return delta;
    }
    let heading = (tracked.y - center.y).atan2(tracked.x - center.x) + delta;
    orient_angle(heading, snap_angle, magnet_15) - (heading - delta)
}

/// Shared snap helper. `window_deg` of 180 always snaps.
fn snap_to_step(angle: f32, step: f32, window_deg: f32) -> f32 {
    let deg = angle.to_degrees();
    let nearest = (deg / step).round() * step;
    let mut delta = (deg - nearest).abs();
    if delta > 180.0 {
        delta = 360.0 - delta;
    }
    if delta <= window_deg {
        nearest.to_radians()
    } else {
        angle
    }
}

/// Rotates a rectangle so its first edge snaps when that edge is already close.
fn snap_rect(corners: [QPoint; 4]) -> [QPoint; 4] {
    rotate_rect_edge(corners, false)
}

/// Rotates a rectangle so its first edge lands on the nearest 15°.
fn magnet_rect(corners: [QPoint; 4]) -> [QPoint; 4] {
    rotate_rect_edge(corners, true)
}

/// Rotates `corners` around the center so the first edge follows snap or magnet.
fn rotate_rect_edge(corners: [QPoint; 4], magnet: bool) -> [QPoint; 4] {
    let ordered = order_corners(corners);
    let edge = (ordered[1].y - ordered[0].y).atan2(ordered[1].x - ordered[0].x);
    let snapped = if magnet {
        magnet_radians(edge)
    } else {
        snap_radians(edge)
    };
    let delta = snapped - edge;
    if delta.abs() < 1e-4 {
        return ordered;
    }
    let center = rect_center(ordered);
    let mut next = ordered;
    for corner in &mut next {
        *corner = transform_point(*corner, center, 1.0, delta);
    }
    next
}

/// Snaps a triangle so its first edge follows the 45° rule.
fn snap_polygon3(corners: [QPoint; 3]) -> [QPoint; 3] {
    let edge = (corners[1].y - corners[0].y).atan2(corners[1].x - corners[0].x);
    let snapped = snap_radians(edge);
    let delta = snapped - edge;
    if delta.abs() < 1e-4 {
        return corners;
    }
    let center = centroid(&corners);
    [
        transform_point(corners[0], center, 1.0, delta),
        transform_point(corners[1], center, 1.0, delta),
        transform_point(corners[2], center, 1.0, delta),
    ]
}

/// Snaps an arc by rotating it so the chord follows the 45° rule.
fn snap_arc(shape: QuickShape) -> QuickShape {
    let QuickShape::Arc { a, via, b } = shape else {
        return shape;
    };
    let edge = (b.y - a.y).atan2(b.x - a.x);
    let snapped = snap_radians(edge);
    let delta = snapped - edge;
    if delta.abs() < 1e-4 {
        return QuickShape::Arc { a, via, b };
    }
    let center = midpoint(a, b);
    QuickShape::Arc {
        a: transform_point(a, center, 1.0, delta),
        via: transform_point(via, center, 1.0, delta),
        b: transform_point(b, center, 1.0, delta),
    }
}

/// Scale and rotation from the hold anchor to the current pointer, around `center`.
fn drag_scale_rotate(center: QPoint, anchor: QPoint, pointer: QPoint) -> (f32, f32) {
    let base = center.dist(anchor).max(4.0);
    let now = center.dist(pointer).max(1.0);
    let a0 = (anchor.y - center.y).atan2(anchor.x - center.x);
    let a1 = (pointer.y - center.y).atan2(pointer.x - center.x);
    ((now / base).clamp(0.15, 8.0), a1 - a0)
}

/// Scales and rotates `point` around `center`.
fn transform_point(point: QPoint, center: QPoint, scale: f32, delta: f32) -> QPoint {
    let dx = point.x - center.x;
    let dy = point.y - center.y;
    let cos = delta.cos();
    let sin = delta.sin();
    QPoint::new(
        center.x + (dx * cos - dy * sin) * scale,
        center.y + (dx * sin + dy * cos) * scale,
    )
}

/// Even samples along a segment, including both ends.
fn sample_line(a: QPoint, b: QPoint, spacing: f32) -> Vec<QPoint> {
    let len = a.dist(b);
    let steps = ((len / spacing).ceil() as usize).max(1);
    (0..=steps)
        .map(|i| {
            let t = i as f32 / steps as f32;
            QPoint::new(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)
        })
        .collect()
}

/// Even samples along an open or closed polyline.
fn sample_polyline(points: &[QPoint], spacing: f32, closed: bool) -> Vec<QPoint> {
    if points.len() < 2 {
        return points.to_vec();
    }
    let mut out = Vec::new();
    let last = if closed { points.len() } else { points.len() - 1 };
    for i in 0..last {
        let a = points[i];
        let b = points[(i + 1) % points.len()];
        let part = sample_line(a, b, spacing);
        let skip = if out.is_empty() { 0 } else { 1 };
        out.extend(part.into_iter().skip(skip));
    }
    out
}

/// Even samples around an ellipse, closed at the start point.
fn sample_ellipse(cx: f32, cy: f32, rx: f32, ry: f32, rot: f32, spacing: f32) -> Vec<QPoint> {
    let peri = std::f32::consts::PI * (3.0 * (rx + ry) - ((3.0 * rx + ry) * (rx + 3.0 * ry)).sqrt());
    let steps = ((peri / spacing).ceil() as usize).max(16);
    let cos = rot.cos();
    let sin = rot.sin();
    let mut out = Vec::with_capacity(steps + 1);
    for i in 0..=steps {
        let t = i as f32 / steps as f32 * std::f32::consts::TAU;
        let u = rx * t.cos();
        let v = ry * t.sin();
        out.push(QPoint::new(cx + u * cos - v * sin, cy + u * sin + v * cos));
    }
    out
}

/// Even samples around a rectangle, closed at the first corner.
fn sample_rect(corners: [QPoint; 4], spacing: f32) -> Vec<QPoint> {
    sample_polyline(&corners, spacing, true)
}

/// Samples the circular arc from `a` to `b` that passes through `via`.
fn sample_arc(a: QPoint, via: QPoint, b: QPoint, spacing: f32) -> Vec<QPoint> {
    let Some((center, radius)) = circumcircle(a, via, b) else {
        return sample_line(a, b, spacing);
    };
    let start = (a.y - center.y).atan2(a.x - center.x);
    let mid = (via.y - center.y).atan2(via.x - center.x);
    let end = (b.y - center.y).atan2(b.x - center.x);
    let sweep = arc_sweep(start, mid, end);
    let arc_len = (radius * sweep.abs()).max(spacing);
    let steps = ((arc_len / spacing).ceil() as usize).max(4);
    (0..=steps)
        .map(|i| {
            let t = start + sweep * (i as f32 / steps as f32);
            QPoint::new(center.x + radius * t.cos(), center.y + radius * t.sin())
        })
        .collect()
}

/// Signed sweep from `start` to `end` that passes `mid`.
fn arc_sweep(start: f32, mid: f32, end: f32) -> f32 {
    let ccw = wrap_tau(end - start);
    let mid_ccw = wrap_tau(mid - start);
    if mid_ccw <= ccw + 1e-3 {
        ccw
    } else {
        ccw - std::f32::consts::TAU
    }
}

/// Wraps an angle into `[0, TAU)`.
fn wrap_tau(angle: f32) -> f32 {
    let mut value = angle % std::f32::consts::TAU;
    if value < 0.0 {
        value += std::f32::consts::TAU;
    }
    value
}

/// Circle through three points. `None` when they are nearly collinear.
fn circumcircle(a: QPoint, b: QPoint, c: QPoint) -> Option<(QPoint, f32)> {
    let d = 2.0 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
    if d.abs() < 1e-3 {
        return None;
    }
    let a2 = a.x * a.x + a.y * a.y;
    let b2 = b.x * b.x + b.y * b.y;
    let c2 = c.x * c.x + c.y * c.y;
    let ux = (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d;
    let uy = (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d;
    let center = QPoint::new(ux, uy);
    Some((center, center.dist(a).max(1.0)))
}

/// Center of the arc, if the three points define a circle.
fn arc_center(a: QPoint, via: QPoint, b: QPoint) -> Option<QPoint> {
    circumcircle(a, via, b).map(|item| item.0)
}

/// Makes a rectangle into a square that keeps the center and the first-edge heading.
fn square_corners(corners: [QPoint; 4]) -> [QPoint; 4] {
    let ordered = order_corners(corners);
    let center = rect_center(ordered);
    let width = ordered[0].dist(ordered[1]);
    let height = ordered[1].dist(ordered[2]);
    let side = ((width + height) * 0.5).max(2.0);
    let angle = (ordered[1].y - ordered[0].y).atan2(ordered[1].x - ordered[0].x);
    let hx = angle.cos() * side * 0.5;
    let hy = angle.sin() * side * 0.5;
    let vx = -angle.sin() * side * 0.5;
    let vy = angle.cos() * side * 0.5;
    [
        QPoint::new(center.x - hx - vx, center.y - hy - vy),
        QPoint::new(center.x + hx - vx, center.y + hy - vy),
        QPoint::new(center.x + hx + vx, center.y + hy + vy),
        QPoint::new(center.x - hx + vx, center.y - hy + vy),
    ]
}

/// True when a rectangle's sides are nearly equal.
fn is_square(corners: [QPoint; 4]) -> bool {
    let ordered = order_corners(corners);
    let width = ordered[0].dist(ordered[1]);
    let height = ordered[1].dist(ordered[2]);
    (width - height).abs() <= width.max(height) * 0.06
}

/// Rebuilds an equilateral triangle with the same centroid and first-edge heading.
fn equilateral_corners(corners: [QPoint; 3]) -> [QPoint; 3] {
    let ordered = order_triangle(corners.to_vec());
    let center = centroid(&ordered);
    let side = (ordered[0].dist(ordered[1]) + ordered[1].dist(ordered[2]) + ordered[2].dist(ordered[0]))
        / 3.0;
    let angle = (ordered[1].y - ordered[0].y).atan2(ordered[1].x - ordered[0].x);
    let radius = side / 3.0_f32.sqrt();
    let mut next = [QPoint::new(0.0, 0.0); 3];
    for (i, slot) in next.iter_mut().enumerate() {
        let t = angle + std::f32::consts::FRAC_PI_2 + i as f32 * std::f32::consts::TAU / 3.0;
        *slot = QPoint::new(center.x + radius * t.cos(), center.y + radius * t.sin());
    }
    next
}

/// Keeps a rectangle rectangular after one corner moves, opposite corner fixed.
fn rect_from_dragged_corner(
    prev_corners: [QPoint; 4],
    index: usize,
    dragged: QPoint,
) -> [QPoint; 4] {
    if index >= 4 {
        return order_corners(prev_corners);
    }
    let opposite = prev_corners[(index + 2) % 4];
    let adj_a = prev_corners[(index + 1) % 4];
    let adj_b = prev_corners[(index + 3) % 4];
    let edge_vec = if opposite.dist(adj_a) >= opposite.dist(adj_b) {
        QPoint::new(adj_a.x - opposite.x, adj_a.y - opposite.y)
    } else {
        QPoint::new(adj_b.x - opposite.x, adj_b.y - opposite.y)
    };
    let angle = if edge_vec.x.hypot(edge_vec.y) > 1.0e-3 {
        edge_vec.y.atan2(edge_vec.x)
    } else {
        0.0
    };
    let cos = angle.cos();
    let sin = angle.sin();
    let dx = dragged.x - opposite.x;
    let dy = dragged.y - opposite.y;
    let local_x = dx * cos + dy * sin;
    let local_y = -dx * sin + dy * cos;
    let a = opposite;
    let b = QPoint::new(opposite.x + local_x * cos, opposite.y + local_x * sin);
    let c = dragged;
    let d = QPoint::new(opposite.x - local_y * sin, opposite.y + local_y * cos);
    order_corners([a, b, c, d])
}

/// Applies `map` to every defining point of `shape`.
fn map_points(shape: &QuickShape, map: impl Fn(QPoint) -> QPoint) -> QuickShape {
    match shape {
        QuickShape::Line { a, b } => QuickShape::Line {
            a: map(*a),
            b: map(*b),
        },
        QuickShape::Arc { a, via, b } => QuickShape::Arc {
            a: map(*a),
            via: map(*via),
            b: map(*b),
        },
        QuickShape::Polyline { points } => QuickShape::Polyline {
            points: points.iter().copied().map(map).collect(),
        },
        QuickShape::Ellipse {
            cx,
            cy,
            rx,
            ry,
            rot,
        } => {
            let center = map(QPoint::new(*cx, *cy));
            let axis = map(QPoint::new(cx + rx * rot.cos(), cy + rx * rot.sin()));
            let scale = center.dist(axis) / rx.max(1.0);
            QuickShape::Ellipse {
                cx: center.x,
                cy: center.y,
                rx: (*rx * scale).max(1.0),
                ry: (*ry * scale).max(1.0),
                rot: *rot,
            }
        }
        QuickShape::Triangle { corners } => QuickShape::Triangle {
            corners: [map(corners[0]), map(corners[1]), map(corners[2])],
        },
        QuickShape::Quad { corners } => QuickShape::Quad {
            corners: [map(corners[0]), map(corners[1]), map(corners[2]), map(corners[3])],
        },
        QuickShape::Rect { corners } => QuickShape::Rect {
            corners: [map(corners[0]), map(corners[1]), map(corners[2]), map(corners[3])],
        },
    }
}

/// Ellipse parameters that bound `shape`.
fn ellipse_from_shape(shape: &QuickShape) -> Option<(f32, f32, f32, f32, f32)> {
    if let QuickShape::Ellipse { cx, cy, rx, ry, rot } = shape {
        return Some((*cx, *cy, *rx, *ry, *rot));
    }
    let nodes = shape_nodes(shape);
    if nodes.len() < 2 {
        return None;
    }
    let center = shape_center(shape);
    let mut rx: f32 = 1.0;
    let mut ry: f32 = 1.0;
    for point in &nodes {
        rx = rx.max((point.x - center.x).abs());
        ry = ry.max((point.y - center.y).abs());
    }
    Some((center.x, center.y, rx.max(4.0), ry.max(4.0), 0.0))
}

/// Rebuilds an ellipse from its four axis nodes.
fn ellipse_from_nodes(points: &[QPoint]) -> Option<QuickShape> {
    let cx = points.iter().map(|p| p.x).sum::<f32>() / points.len() as f32;
    let cy = points.iter().map(|p| p.y).sum::<f32>() / points.len() as f32;
    let rx = QPoint::new(cx, cy).dist(points[0]).max(1.0);
    let ry = QPoint::new(cx, cy).dist(points[1]).max(1.0);
    let rot = (points[0].y - cy).atan2(points[0].x - cx);
    Some(QuickShape::Ellipse { cx, cy, rx, ry, rot })
}

/// Vertices of a closed shape, without a repeated start point.
fn closed_vertices(shape: &QuickShape) -> Option<Vec<QPoint>> {
    let mut nodes = shape_nodes(shape);
    if nodes.len() >= 2 && nodes.first() == nodes.last() {
        nodes.pop();
    }
    if nodes.len() < 3 {
        None
    } else {
        Some(nodes)
    }
}

/// Four corners taken from a shape, or a bounding quad when it has fewer vertices.
fn quad_from_shape(shape: &QuickShape) -> Option<[QPoint; 4]> {
    match shape {
        QuickShape::Quad { corners } | QuickShape::Rect { corners } => Some(*corners),
        QuickShape::Triangle { corners } => {
            let mid = midpoint(corners[0], corners[1]);
            Some(order_corners([corners[0], mid, corners[1], corners[2]]))
        }
        _ => {
            let center = shape_center(shape);
            let nodes = shape_nodes(shape);
            let mut rx: f32 = 8.0;
            let mut ry: f32 = 8.0;
            for point in nodes {
                rx = rx.max((point.x - center.x).abs());
                ry = ry.max((point.y - center.y).abs());
            }
            Some([
                QPoint::new(center.x - rx, center.y - ry),
                QPoint::new(center.x + rx, center.y - ry),
                QPoint::new(center.x + rx, center.y + ry),
                QPoint::new(center.x - rx, center.y + ry),
            ])
        }
    }
}

/// Rough filled-area ratio of samples versus the corner polygon, used to reject circles.
fn polygon_fill_ratio(points: &[QPoint], corners: &[QPoint]) -> f32 {
    let mut inside = 0;
    for point in points {
        if point_in_polygon(*point, corners) {
            inside += 1;
        }
    }
    inside as f32 / points.len().max(1) as f32
}

/// Even-odd point-in-polygon test.
fn point_in_polygon(point: QPoint, corners: &[QPoint]) -> bool {
    let mut inside = false;
    let mut j = corners.len() - 1;
    for i in 0..corners.len() {
        let a = corners[i];
        let b = corners[j];
        let crosses = (a.y > point.y) != (b.y > point.y)
            && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y).max(1e-4) + a.x;
        if crosses {
            inside = !inside;
        }
        j = i;
    }
    inside
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Straight samples with a small wobble still read as a line.
    fn line_points(angle_deg: f32) -> Vec<QPoint> {
        let angle = angle_deg.to_radians();
        (0..24)
            .map(|i| {
                let t = i as f32 * 6.0;
                let wobble = if i % 2 == 0 { 0.8 } else { -0.7 };
                QPoint::new(
                    20.0 + angle.cos() * t - angle.sin() * wobble,
                    30.0 + angle.sin() * t + angle.cos() * wobble,
                )
            })
            .collect()
    }

    /// Closed loop on an axis-aligned ellipse, slightly uneven.
    fn ellipse_points(rx: f32, ry: f32, rot_deg: f32) -> Vec<QPoint> {
        let rot = rot_deg.to_radians();
        (0..48)
            .map(|i| {
                let t = i as f32 / 48.0 * std::f32::consts::TAU;
                let u = rx * t.cos();
                let v = ry * t.sin() + if i % 3 == 0 { 0.6 } else { -0.4 };
                QPoint::new(
                    80.0 + u * rot.cos() - v * rot.sin(),
                    80.0 + u * rot.sin() + v * rot.cos(),
                )
            })
            .collect()
    }

    /// Closed rectangle, optionally rotated, with a one-pixel wobble.
    fn rect_points(rot_deg: f32) -> Vec<QPoint> {
        let corners = [
            QPoint::new(-40.0, -22.0),
            QPoint::new(40.0, -22.0),
            QPoint::new(40.0, 22.0),
            QPoint::new(-40.0, 22.0),
        ];
        let rot = rot_deg.to_radians();
        let mut out = Vec::new();
        for i in 0..4 {
            let a = corners[i];
            let b = corners[(i + 1) % 4];
            for step in 0..10 {
                let t = step as f32 / 10.0;
                let x = a.x + (b.x - a.x) * t + if step % 2 == 0 { 0.6 } else { -0.5 };
                let y = a.y + (b.y - a.y) * t;
                out.push(QPoint::new(
                    90.0 + x * rot.cos() - y * rot.sin(),
                    90.0 + x * rot.sin() + y * rot.cos(),
                ));
            }
        }
        out.push(out[0]);
        out
    }

    /// Open circular arc from 200° to 340°.
    fn arc_points() -> Vec<QPoint> {
        (0..28)
            .map(|i| {
                let t = (200.0 + i as f32 * 5.0).to_radians();
                QPoint::new(80.0 + 36.0 * t.cos(), 80.0 + 36.0 * t.sin())
            })
            .collect()
    }

    /// Open circular bend from 210° to 330°, shallow enough to have no fold.
    fn shallow_bend_points() -> Vec<QPoint> {
        (0..25)
            .map(|i| {
                let t = (210.0 + i as f32 * 5.0).to_radians();
                QPoint::new(70.0 + 42.0 * t.cos(), 78.0 + 42.0 * t.sin())
            })
            .collect()
    }

    /// Closed oval with a hand-drawn wobble, still without hard corners.
    fn wobbly_loop_points() -> Vec<QPoint> {
        (0..56)
            .map(|i| {
                let t = i as f32 / 56.0 * std::f32::consts::TAU;
                let wobble = if i % 2 == 0 { 1.4 } else { -1.1 };
                QPoint::new(
                    80.0 + t.cos() * 36.0 + wobble,
                    80.0 + t.sin() * 22.0 - wobble * 0.4,
                )
            })
            .collect()
    }

    /// Open L made of two long segments.
    fn polyline_points() -> Vec<QPoint> {
        let mut out = Vec::new();
        for i in 0..16 {
            out.push(QPoint::new(20.0 + i as f32 * 5.0, 24.0));
        }
        for i in 1..16 {
            out.push(QPoint::new(95.0, 24.0 + i as f32 * 5.0));
        }
        out
    }

    /// Closed triangle with a light wobble.
    fn triangle_points() -> Vec<QPoint> {
        let corners = [
            QPoint::new(40.0, 110.0),
            QPoint::new(120.0, 110.0),
            QPoint::new(80.0, 30.0),
        ];
        let mut out = Vec::new();
        for i in 0..3 {
            let a = corners[i];
            let b = corners[(i + 1) % 3];
            for step in 0..12 {
                let t = step as f32 / 12.0;
                out.push(QPoint::new(
                    a.x + (b.x - a.x) * t,
                    a.y + (b.y - a.y) * t + if step % 2 == 0 { 0.4 } else { -0.3 },
                ));
            }
        }
        out.push(out[0]);
        out
    }

    /// Closed skewed quad that is clearly not a rectangle.
    fn quad_points() -> Vec<QPoint> {
        let corners = [
            QPoint::new(30.0, 40.0),
            QPoint::new(130.0, 28.0),
            QPoint::new(118.0, 110.0),
            QPoint::new(22.0, 96.0),
        ];
        let mut out = Vec::new();
        for i in 0..4 {
            let a = corners[i];
            let b = corners[(i + 1) % 4];
            for step in 0..10 {
                let t = step as f32 / 10.0;
                out.push(QPoint::new(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t));
            }
        }
        out.push(out[0]);
        out
    }

    /// A back-and-forth scribble must stay unrecognized.
    fn scribble() -> Vec<QPoint> {
        (0..40)
            .map(|i| {
                let t = i as f32;
                QPoint::new(20.0 + t * 2.0, 40.0 + (t * 1.7).sin() * 18.0 + (t * 0.4).cos() * 9.0)
            })
            .collect()
    }

    #[test]
    fn horizontal_wobble_is_a_line() {
        let shape = recognize(&line_points(2.0), false).expect("line");
        assert!(matches!(shape, QuickShape::Line { .. }));
    }

    #[test]
    fn diagonal_line_keeps_its_tilt_without_snap() {
        let shape = recognize(&line_points(20.0), false).expect("line");
        let QuickShape::Line { a, b } = shape else {
            panic!("expected line");
        };
        let deg = (b.y - a.y).atan2(b.x - a.x).to_degrees();
        assert!((deg - 20.0).abs() < 4.0, "{deg}");
    }

    #[test]
    fn near_horizontal_line_snaps_only_when_enabled() {
        let free = recognize(&line_points(6.0), false).expect("line");
        let snapped = recognize(&line_points(6.0), true).expect("line");
        let angle = |shape: QuickShape| match shape {
            QuickShape::Line { a, b } => (b.y - a.y).atan2(b.x - a.x).to_degrees(),
            _ => panic!("expected line"),
        };
        let free_deg = angle(free);
        let snap_deg = angle(snapped);
        assert!(free_deg.abs() > 3.0, "free {free_deg}");
        assert!(snap_deg.abs() < 1.0, "snap {snap_deg}");
        assert!((free_deg - snap_deg).abs() > 2.0);
    }

    #[test]
    fn round_loop_is_an_ellipse() {
        let shape = recognize(&ellipse_points(28.0, 27.0, 0.0), false).expect("circle");
        let QuickShape::Ellipse { rx, ry, .. } = shape else {
            panic!("expected ellipse, got {shape:?}");
        };
        assert!((rx - ry).abs() / rx < 0.2, "{rx} {ry}");
    }

    #[test]
    fn flat_loop_is_an_ellipse() {
        let shape = recognize(&ellipse_points(40.0, 16.0, 15.0), false).expect("ellipse");
        let QuickShape::Ellipse { rx, ry, .. } = shape else {
            panic!("expected ellipse, got {shape:?}");
        };
        assert!(rx > ry * 1.4, "{rx} {ry}");
    }

    #[test]
    fn axis_aligned_box_is_a_rect() {
        let shape = recognize(&rect_points(0.0), false).expect("rect");
        assert!(matches!(shape, QuickShape::Rect { .. }), "{shape:?}");
    }

    #[test]
    fn rotated_box_is_a_rect() {
        let shape = recognize(&rect_points(28.0), false).expect("rect");
        assert!(matches!(shape, QuickShape::Rect { .. }), "{shape:?}");
    }

    #[test]
    fn scribble_is_rejected() {
        assert!(recognize(&scribble(), true).is_none());
    }

    #[test]
    fn overclosed_circle_is_recognized_as_circle() {
        let mut pts = Vec::new();
        // Sweep 410 degrees so the stroke overshoots past its start point.
        for i in 0..=48 {
            let t = (i as f32 / 48.0) * std::f32::consts::TAU * (410.0 / 360.0);
            pts.push(QPoint::new(100.0 + t.cos() * 40.0, 100.0 + t.sin() * 38.0));
        }
        let shape = recognize(&pts, false).expect("overclosed circle");
        let QuickShape::Ellipse { rx, ry, .. } = shape else {
            panic!("expected circle/ellipse, got {shape:?}");
        };
        assert!((rx - ry).abs() < 0.5, "expected snapped circle, got rx={rx} ry={ry}");
    }

    #[test]
    fn underclosed_circle_is_recognized_as_circle() {
        let mut pts = Vec::new();
        // Leave a ~25% opening gap between end and start.
        for i in 0..=36 {
            let t = (i as f32 / 36.0) * std::f32::consts::TAU * 0.78;
            pts.push(QPoint::new(100.0 + t.cos() * 42.0, 100.0 + t.sin() * 40.0));
        }
        let shape = recognize(&pts, false).expect("underclosed circle");
        let QuickShape::Ellipse { rx, ry, .. } = shape else {
            panic!("expected circle/ellipse, got {shape:?}");
        };
        assert!((rx - ry).abs() < 0.5, "expected snapped circle, got rx={rx} ry={ry}");
    }

    #[test]
    fn hand_drawn_rect_is_orthogonalized_to_90_deg() {
        let mut pts = Vec::new();
        let corners = [
            QPoint::new(40.0, 40.0),
            QPoint::new(142.0, 44.0),
            QPoint::new(136.0, 108.0),
            QPoint::new(38.0, 102.0),
        ];
        for i in 0..4 {
            let a = corners[i];
            let b = corners[(i + 1) % 4];
            for s in 0..10 {
                let t = s as f32 / 10.0;
                pts.push(QPoint::new(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t));
            }
        }
        pts.push(corners[0]);
        let shape = recognize(&pts, false).expect("rect");
        let QuickShape::Rect { corners } = shape else {
            panic!("expected rect, got {shape:?}");
        };
        for i in 0..4 {
            let prev = corners[(i + 3) % 4];
            let cur = corners[i];
            let next = corners[(i + 1) % 4];
            assert!(corner_cosine(prev, cur, next).abs() < 0.02, "{corners:?}");
        }
    }

    #[test]
    fn wobbly_hand_circle_is_not_misclassified_as_triangle_or_quad() {
        let mut pts = Vec::new();
        for i in 0..=44 {
            let t = (i as f32 / 44.0) * std::f32::consts::TAU;
            let wobble = 1.0 + (t * 3.0).sin() * 0.07 + (t * 5.0).cos() * 0.04;
            pts.push(QPoint::new(
                120.0 + t.cos() * 50.0 * wobble,
                120.0 + t.sin() * 48.0 * wobble,
            ));
        }
        let shape = recognize(&pts, false).expect("wobbly circle");
        assert!(matches!(shape, QuickShape::Ellipse { .. }), "{shape:?}");
    }

    #[test]
    fn open_bend_is_an_arc() {
        let shape = recognize(&arc_points(), false).expect("arc");
        assert!(matches!(shape, QuickShape::Arc { .. }), "{shape:?}");
    }

    #[test]
    fn shallow_open_bend_prefers_an_arc() {
        let shape = recognize(&shallow_bend_points(), false).expect("arc");
        assert!(matches!(shape, QuickShape::Arc { .. }), "{shape:?}");
    }

    #[test]
    fn wobbly_closed_loop_prefers_an_ellipse() {
        let shape = recognize(&wobbly_loop_points(), false).expect("ellipse");
        assert!(matches!(shape, QuickShape::Ellipse { .. }), "{shape:?}");
    }

    #[test]
    fn sharp_corner_is_a_polyline() {
        let shape = recognize(&polyline_points(), false).expect("polyline");
        assert!(matches!(shape, QuickShape::Polyline { .. }), "{shape:?}");
    }

    #[test]
    fn closed_triangle_is_recognized() {
        let shape = recognize(&triangle_points(), false).expect("triangle");
        assert!(matches!(shape, QuickShape::Triangle { .. }), "{shape:?}");
    }

    #[test]
    fn skewed_quad_is_not_forced_into_a_rect() {
        let shape = recognize(&quad_points(), false).expect("quad");
        assert!(matches!(shape, QuickShape::Quad { .. }), "{shape:?}");
    }

    #[test]
    fn perfect_ellipse_and_rect_equalize_their_sides() {
        let ellipse = perfect_shape(&QuickShape::Ellipse {
            cx: 40.0,
            cy: 40.0,
            rx: 30.0,
            ry: 12.0,
            rot: 0.2,
        });
        let QuickShape::Ellipse { rx, ry, .. } = ellipse else {
            panic!("ellipse");
        };
        assert!((rx - ry).abs() < 0.01, "{rx} {ry}");
        let square = perfect_shape(&recognize(&rect_points(0.0), false).expect("rect"));
        let QuickShape::Rect { corners } = square else {
            panic!("rect");
        };
        let width = corners[0].dist(corners[1]);
        let height = corners[1].dist(corners[2]);
        assert!((width - height).abs() < 1.0, "{width} {height}");
        let tri = perfect_shape(&recognize(&triangle_points(), false).expect("triangle"));
        let QuickShape::Triangle { corners } = tri else {
            panic!("triangle");
        };
        let a = corners[0].dist(corners[1]);
        let b = corners[1].dist(corners[2]);
        let c = corners[2].dist(corners[0]);
        assert!((a - b).abs() < 1.2 && (b - c).abs() < 1.2, "{a} {b} {c}");
        let json = shape_to_json(&tri);
        assert_eq!(shape_from_json(&json).as_ref(), Some(&tri));
    }

    #[test]
    fn dragging_a_rect_corner_keeps_a_rectangle() {
        let rect = recognize(&rect_points(0.0), false).expect("rect");
        let moved = move_node(&rect, 0, QPoint::new(20.0, 20.0));
        let QuickShape::Rect { corners } = moved else {
            panic!("expected rect, got {moved:?}");
        };
        for i in 0..4 {
            let prev = corners[(i + 3) % 4];
            let cur = corners[i];
            let next = corners[(i + 1) % 4];
            assert!(corner_cosine(prev, cur, next).abs() < 0.2, "{corners:?}");
        }
    }

    #[test]
    fn magnet_drag_lands_on_fifteen_degrees() {
        let line = QuickShape::Line {
            a: QPoint::new(0.0, 0.0),
            b: QPoint::new(40.0, 0.0),
        };
        let dragged = drag_shape(
            &line,
            QPoint::new(40.0, 0.0),
            QPoint::new(40.0, 12.0),
            false,
            true,
        );
        let QuickShape::Line { a, b } = dragged else {
            panic!("line");
        };
        let deg = (b.y - a.y).atan2(b.x - a.x).to_degrees();
        let nearest = (deg / 15.0).round() * 15.0;
        assert!((deg - nearest).abs() < 0.2, "{deg}");
    }

    #[test]
    fn rotate_and_translate_preserve_shape_geometry() {
        let rect = QuickShape::Rect {
            corners: [
                QPoint::new(20.0, 30.0),
                QPoint::new(80.0, 30.0),
                QPoint::new(80.0, 70.0),
                QPoint::new(20.0, 70.0),
            ],
        };
        let rotated = rotate_shape(&rect, std::f32::consts::FRAC_PI_4);
        let QuickShape::Rect { corners } = rotated else {
            panic!("expected rect");
        };
        assert!((corners[0].dist(corners[1]) - 60.0).abs() < 1e-3);
        assert!((corners[1].dist(corners[2]) - 40.0).abs() < 1e-3);
        let heading = (corners[1].y - corners[0].y).atan2(corners[1].x - corners[0].x);
        assert!((heading - std::f32::consts::FRAC_PI_4).abs() < 1e-3);

        let moved = translate_shape(&rotated, 12.5, -8.0);
        let center = shape_center(&moved);
        assert!((center.x - 62.5).abs() < 1e-3);
        assert!((center.y - 42.0).abs() < 1e-3);

        let ellipse = QuickShape::Ellipse {
            cx: 50.0,
            cy: 60.0,
            rx: 30.0,
            ry: 15.0,
            rot: 0.2,
        };
        let rot_ellipse = rotate_shape(&ellipse, 0.5);
        let QuickShape::Ellipse { rot, rx, ry, .. } = rot_ellipse else {
            panic!("expected ellipse");
        };
        assert!((rot - 0.7).abs() < 1e-4);
        assert!((rx - 30.0).abs() < 1e-4 && (ry - 15.0).abs() < 1e-4);
        let rebuilt = shape_from_json(&shape_to_json(&rot_ellipse)).expect("rebuilt");
        let QuickShape::Ellipse { rot: rebuilt_rot, .. } = rebuilt else {
            panic!("expected rebuilt ellipse");
        };
        assert!((rebuilt_rot - 0.7).abs() < 1e-3);
    }
}
