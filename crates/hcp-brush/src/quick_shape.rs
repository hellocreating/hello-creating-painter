// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Hold-to-shape recognition for a finished freehand polyline.
//!
//! The shell only asks for a shape. Classification, angle snap, and arc-length
//! sampling stay here so every platform redraws the same line, ellipse, or box.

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

/// A recognized stroke that can be redrawn and then dragged.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum QuickShape {
    /// Open segment. Drag pivots around `a`.
    Line { a: QPoint, b: QPoint },
    /// Circle or ellipse. `rot` is the major-axis angle in radians.
    Ellipse {
        cx: f32,
        cy: f32,
        rx: f32,
        ry: f32,
        rot: f32,
    },
    /// Four corners in order. Drag scales and rotates around the center.
    Rect { corners: [QPoint; 4] },
}

/// Classifies `points` as a line, ellipse, or rectangle.
///
/// Returns `None` when the stroke is too short or does not resemble one of the
/// four shapes. `snap_angle` only pulls a nearly axis-aligned or 45° result
/// onto that angle; a clearly tilted gesture keeps the recognized angle.
pub fn recognize(points: &[QPoint], snap_angle: bool) -> Option<QuickShape> {
    let cleaned = dedup(points, 0.6);
    if cleaned.len() < 4 {
        return None;
    }
    let length = path_length(&cleaned);
    let span = cleaned[0].dist(*cleaned.last()?);
    if length < 12.0 {
        return None;
    }
    let closed = span < (length * 0.22).max(14.0) && span < bbox_diag(&cleaned) * 0.45;
    if !closed {
        return fit_line(&cleaned, snap_angle);
    }
    if let Some(rect) = fit_rect(&cleaned, snap_angle) {
        return Some(rect);
    }
    fit_ellipse(&cleaned, snap_angle)
}

/// Samples `shape` at roughly `spacing` pixels along its outline.
///
/// A closed shape repeats the first point at the end so the stroke meets.
pub fn sample_shape(shape: &QuickShape, spacing: f32) -> Vec<QPoint> {
    let step = spacing.max(0.75);
    match *shape {
        QuickShape::Line { a, b } => sample_line(a, b, step),
        QuickShape::Ellipse {
            cx,
            cy,
            rx,
            ry,
            rot,
        } => sample_ellipse(cx, cy, rx.max(1.0), ry.max(1.0), rot, step),
        QuickShape::Rect { corners } => sample_rect(corners, step),
    }
}

/// Moves a recognized shape with the current pointer.
///
/// A line keeps its start and follows `pointer`. An ellipse or rectangle keeps
/// the center captured at hold time, then scales and rotates so `pointer`
/// tracks `anchor` (the pointer position when the shape locked).
pub fn drag_shape(
    shape: &QuickShape,
    anchor: QPoint,
    pointer: QPoint,
    snap_angle: bool,
) -> QuickShape {
    match *shape {
        QuickShape::Line { a, .. } => {
            let mut angle = (pointer.y - a.y).atan2(pointer.x - a.x);
            if snap_angle {
                angle = snap_radians(angle);
            }
            let len = a.dist(pointer).max(1.0);
            QuickShape::Line {
                a,
                b: QPoint::new(a.x + angle.cos() * len, a.y + angle.sin() * len),
            }
        }
        QuickShape::Ellipse {
            cx,
            cy,
            rx,
            ry,
            rot,
        } => {
            let center = QPoint::new(cx, cy);
            let (scale, delta) = drag_scale_rotate(center, anchor, pointer);
            let mut next_rot = rot + delta;
            if snap_angle {
                next_rot = snap_radians(next_rot);
            }
            QuickShape::Ellipse {
                cx,
                cy,
                rx: (rx * scale).max(1.0),
                ry: (ry * scale).max(1.0),
                rot: next_rot,
            }
        }
        QuickShape::Rect { corners } => {
            let center = rect_center(corners);
            let (scale, delta) = drag_scale_rotate(center, anchor, pointer);
            let mut next = corners;
            for corner in &mut next {
                let dx = corner.x - center.x;
                let dy = corner.y - center.y;
                let cos = delta.cos();
                let sin = delta.sin();
                corner.x = center.x + (dx * cos - dy * sin) * scale;
                corner.y = center.y + (dx * sin + dy * cos) * scale;
            }
            if snap_angle {
                next = snap_rect(next);
            }
            QuickShape::Rect { corners: next }
        }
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
    if worst > (chord * 0.12).max(4.5) {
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

/// Distance from `point` to the infinite line through `a` and `b`.
fn point_line_dist(point: QPoint, a: QPoint, b: QPoint) -> f32 {
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    let len = dx.hypot(dy).max(1e-4);
    ((point.x - a.x) * dy - (point.y - a.y) * dx).abs() / len
}

/// Fits a closed stroke to a rectangle when the simplified outline has four corners.
fn fit_rect(points: &[QPoint], snap_angle: bool) -> Option<QuickShape> {
    let diag = bbox_diag(points).max(1.0);
    let mut loop_pts = points.to_vec();
    if loop_pts.len() >= 2 && loop_pts[0].dist(*loop_pts.last()?) < diag * 0.12 {
        loop_pts.pop();
    }
    let simple = rdp_closed(&loop_pts, (diag * 0.045).max(2.5));
    let corners = simple;
    if corners.len() < 4 || corners.len() > 8 {
        return None;
    }
    let corners = strongest_corners(&corners)?;
    if !rect_like(&corners) {
        return None;
    }
    let mut fitted = order_corners(corners);
    // Reject a rounded loop: ellipse points sit well inside a tight rectangle,
    // but a real box keeps most samples near the four edges.
    if edge_error(points, &fitted) > diag * 0.06 {
        return None;
    }
    if snap_angle {
        fitted = snap_rect(fitted);
    }
    Some(QuickShape::Rect { corners: fitted })
}

/// Keeps the four sharpest turns of a simplified closed outline.
fn strongest_corners(points: &[QPoint]) -> Option<[QPoint; 4]> {
    if points.len() == 4 {
        return Some([points[0], points[1], points[2], points[3]]);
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
    if scored.len() < 4 || scored[3].0 < 0.45 {
        return None;
    }
    Some([scored[0].1, scored[1].1, scored[2].1, scored[3].1])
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

/// Centroid of four corners.
fn rect_center(corners: [QPoint; 4]) -> QPoint {
    QPoint::new(
        corners.iter().map(|p| p.x).sum::<f32>() / 4.0,
        corners.iter().map(|p| p.y).sum::<f32>() / 4.0,
    )
}

/// Mean distance from samples to the nearest rectangle edge, relative check later.
fn edge_error(points: &[QPoint], corners: &[QPoint; 4]) -> f32 {
    let mut sum = 0.0;
    for point in points {
        let mut best = f32::MAX;
        for i in 0..4 {
            best = best.min(point_segment_dist(*point, corners[i], corners[(i + 1) % 4]));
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
    // Keep the longer axis as rx so rotation describes the major axis.
    let (rx, ry, axis) = if max_u >= max_v {
        (max_u, max_v, rot)
    } else {
        (max_v, max_u, rot + std::f32::consts::FRAC_PI_2)
    };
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
    let deg = angle.to_degrees();
    let step = 45.0;
    let nearest = (deg / step).round() * step;
    let mut delta = (deg - nearest).abs();
    if delta > 180.0 {
        delta = 360.0 - delta;
    }
    if delta <= 8.0 {
        nearest.to_radians()
    } else {
        angle
    }
}

/// Rotates a rectangle so its first edge snaps when that edge is already close.
fn snap_rect(corners: [QPoint; 4]) -> [QPoint; 4] {
    let ordered = order_corners(corners);
    let edge = (ordered[1].y - ordered[0].y).atan2(ordered[1].x - ordered[0].x);
    let snapped = snap_radians(edge);
    let delta = snapped - edge;
    if delta.abs() < 1e-4 {
        return ordered;
    }
    let center = rect_center(ordered);
    let cos = delta.cos();
    let sin = delta.sin();
    let mut next = ordered;
    for corner in &mut next {
        let dx = corner.x - center.x;
        let dy = corner.y - center.y;
        corner.x = center.x + dx * cos - dy * sin;
        corner.y = center.y + dx * sin + dy * cos;
    }
    next
}

/// Scale and rotation from the hold anchor to the current pointer, around `center`.
fn drag_scale_rotate(center: QPoint, anchor: QPoint, pointer: QPoint) -> (f32, f32) {
    let base = center.dist(anchor).max(4.0);
    let now = center.dist(pointer).max(1.0);
    let a0 = (anchor.y - center.y).atan2(anchor.x - center.x);
    let a1 = (pointer.y - center.y).atan2(pointer.x - center.x);
    ((now / base).clamp(0.15, 8.0), a1 - a0)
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
    let mut out = Vec::new();
    for i in 0..4 {
        let a = corners[i];
        let b = corners[(i + 1) % 4];
        let part = sample_line(a, b, spacing);
        let skip = if out.is_empty() { 0 } else { 1 };
        out.extend(part.into_iter().skip(skip));
    }
    out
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
}
