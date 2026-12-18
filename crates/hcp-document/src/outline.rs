// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Derives display outlines from a document selection mask.
//!
//! The A8 mask is the only selection truth. Rendering walks the boundary
//! between selected and unselected pixels, so lasso, magic wand, inverted, and
//! combined selections all show their real shape instead of a bounding box.

use std::collections::HashMap;

/// Pixels at or above this A8 coverage belong to the visible selection.
const COVERAGE_THRESHOLD: u8 = 128;
/// Guards against pathological masks (for example a checkerboard wand) that
/// would otherwise produce megabytes of outline JSON.
const MAX_OUTLINE_POINTS: usize = 120_000;
const MAX_OUTLINE_LOOPS: usize = 4_096;

type Vertex = (i32, i32);

/// Traces the closed boundary loops of `mask` in document pixel coordinates.
///
/// Returns `None` when nothing is selected or when the mask is too complex to
/// outline safely. Multiple components and holes each produce their own loop.
pub fn mask_outline(mask: &[u8], width: u32, height: u32) -> Option<Vec<Vec<(f32, f32)>>> {
    let count = width.checked_mul(height)? as usize;
    if width == 0 || height == 0 || mask.len() != count {
        return None;
    }
    let bounds = selected_bounds(mask, width, height)?;
    let (min_x, min_y, max_x, max_y) = bounds;
    let mut outgoing: HashMap<Vertex, Vec<Vertex>> = HashMap::new();
    for y in min_y..=max_y {
        for x in min_x..=max_x {
            if !selected(mask, width, height, x, y) {
                continue;
            }
            // Clockwise edges around each selected cell keep the selected side
            // on the right. At diagonal contacts the trace stays separate.
            if !selected(mask, width, height, x, y - 1) {
                add_edge(&mut outgoing, (x, y), (x + 1, y));
            }
            if !selected(mask, width, height, x + 1, y) {
                add_edge(&mut outgoing, (x + 1, y), (x + 1, y + 1));
            }
            if !selected(mask, width, height, x, y + 1) {
                add_edge(&mut outgoing, (x + 1, y + 1), (x, y + 1));
            }
            if !selected(mask, width, height, x - 1, y) {
                add_edge(&mut outgoing, (x, y + 1), (x, y));
            }
        }
    }

    let mut starts: Vec<Vertex> = outgoing.keys().copied().collect();
    starts.sort_unstable();
    let mut loops: Vec<Vec<(f32, f32)>> = Vec::new();
    let mut total_points = 0usize;

    for start in starts {
        while outgoing.get(&start).is_some_and(|next| !next.is_empty()) {
            let mut loop_points: Vec<Vertex> = Vec::new();
            let mut current = start;
            let mut previous: Option<Vertex> = None;
            loop {
                let incoming = previous.map_or((0, 0), |prev| direction(prev, current));
                let next = take_next(&mut outgoing, current, incoming)?;
                loop_points.push(current);
                previous = Some(current);
                current = next;
                if current == start {
                    break;
                }
                if loop_points.len() > MAX_OUTLINE_POINTS {
                    return None;
                }
            }
            let simplified = simplify(&loop_points);
            if simplified.len() < 3 {
                continue;
            }
            total_points += simplified.len();
            if total_points > MAX_OUTLINE_POINTS || loops.len() >= MAX_OUTLINE_LOOPS {
                return None;
            }
            loops.push(
                simplified
                    .into_iter()
                    .map(|(x, y)| (x as f32, y as f32))
                    .collect(),
            );
        }
    }
    if loops.is_empty() { None } else { Some(loops) }
}

/// Bounding box of selected pixels, inclusive. `None` when the mask is empty.
fn selected_bounds(mask: &[u8], width: u32, height: u32) -> Option<(i32, i32, i32, i32)> {
    let mut min_x = width as i32;
    let mut min_y = height as i32;
    let mut max_x = -1i32;
    let mut max_y = -1i32;
    for y in 0..height as i32 {
        for x in 0..width as i32 {
            if mask[(y as u32 * width + x as u32) as usize] >= COVERAGE_THRESHOLD {
                min_x = min_x.min(x);
                min_y = min_y.min(y);
                max_x = max_x.max(x);
                max_y = max_y.max(y);
            }
        }
    }
    if max_x < min_x { None } else { Some((min_x, min_y, max_x, max_y)) }
}

/// True when `(x, y)` is inside the canvas and selected.
fn selected(mask: &[u8], width: u32, height: u32, x: i32, y: i32) -> bool {
    if x < 0 || y < 0 || x >= width as i32 || y >= height as i32 {
        return false;
    }
    mask[(y as u32 * width + x as u32) as usize] >= COVERAGE_THRESHOLD
}

/// Adds one directed boundary edge to the outgoing-edge table.
fn add_edge(outgoing: &mut HashMap<Vertex, Vec<Vertex>>, from: Vertex, to: Vertex) {
    outgoing.entry(from).or_default().push(to);
}

/// Direction index for a unit edge: 0 right, 1 down, 2 left, 3 up.
fn direction(from: Vertex, to: Vertex) -> (i32, i32) {
    (to.0 - from.0, to.1 - from.1)
}

/// Removes and returns the outgoing edge that hugs the selected region.
///
/// At ambiguous vertices (two diagonally touching cells) preferring the right
/// turn keeps each component on its own loop instead of crossing.
fn take_next(
    outgoing: &mut HashMap<Vertex, Vec<Vertex>>,
    current: Vertex,
    incoming: (i32, i32),
) -> Option<Vertex> {
    let candidates = outgoing.get_mut(&current)?;
    if candidates.is_empty() {
        return None;
    }
    let mut best_index = 0usize;
    let mut best_rank = u8::MAX;
    for (index, &candidate) in candidates.iter().enumerate() {
        let turn = turn_rank(incoming, direction(current, candidate));
        if turn < best_rank {
            best_rank = turn;
            best_index = index;
        }
    }
    Some(candidates.swap_remove(best_index))
}

/// Ranks a turn: right (0), straight (1), left (2), back (3).
fn turn_rank(incoming: (i32, i32), outgoing: (i32, i32)) -> u8 {
    // Screen coordinates have y pointing down, so a clockwise (right) turn
    // has a positive cross product in this order.
    let turn = (incoming.0 * outgoing.1 - incoming.1 * outgoing.0).signum();
    let dot = incoming.0 * outgoing.0 + incoming.1 * outgoing.1;
    match (turn, dot) {
        (1, _) => 0,
        (0, 1) => 1,
        (-1, _) => 2,
        _ => 3,
    }
}

/// Drops vertices that lie on a straight horizontal or vertical run.
fn simplify(points: &[Vertex]) -> Vec<Vertex> {
    if points.len() < 3 {
        return points.to_vec();
    }
    let mut out = Vec::with_capacity(points.len());
    let len = points.len();
    for index in 0..len {
        let prev = points[(index + len - 1) % len];
        let current = points[index];
        let next = points[(index + 1) % len];
        let straight_x = prev.0 == current.0 && current.0 == next.0;
        let straight_y = prev.1 == current.1 && current.1 == next.1;
        if !straight_x && !straight_y {
            out.push(current);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mask_of(width: u32, height: u32, pixels: &[(u32, u32)]) -> Vec<u8> {
        let mut mask = vec![0u8; (width * height) as usize];
        for &(x, y) in pixels {
            mask[(y * width + x) as usize] = 255;
        }
        mask
    }

    #[test]
    fn one_selected_pixel_outlines_its_four_corners() {
        let mask = mask_of(3, 3, &[(1, 1)]);
        let loops = mask_outline(&mask, 3, 3).unwrap();
        assert_eq!(loops.len(), 1);
        assert_eq!(loops[0].len(), 4);
        assert_eq!(loops[0], vec![(1.0, 1.0), (2.0, 1.0), (2.0, 2.0), (1.0, 2.0)]);
    }

    #[test]
    fn long_edges_drop_collinear_intermediate_points() {
        let pixels: Vec<(u32, u32)> = (1..7).map(|x| (x, 1)).collect();
        let mask = mask_of(8, 4, &pixels);
        let loops = mask_outline(&mask, 8, 4).unwrap();
        assert_eq!(loops.len(), 1);
        assert_eq!(loops[0], vec![(1.0, 1.0), (7.0, 1.0), (7.0, 2.0), (1.0, 2.0)]);
    }

    #[test]
    fn a_hole_is_its_own_loop() {
        let mut pixels = Vec::new();
        for y in 0..3 {
            for x in 0..3 {
                if (x, y) != (1, 1) {
                    pixels.push((x + 1, y + 1));
                }
            }
        }
        let mask = mask_of(5, 5, &pixels);
        let loops = mask_outline(&mask, 5, 5).unwrap();
        assert_eq!(loops.len(), 2);
    }

    #[test]
    fn diagonal_contacts_stay_separate() {
        let mask = mask_of(4, 4, &[(1, 1), (2, 2)]);
        let loops = mask_outline(&mask, 4, 4).unwrap();
        assert_eq!(loops.len(), 2);
    }

    #[test]
    fn empty_or_partial_masks_do_not_outline() {
        assert!(mask_outline(&vec![0u8; 9], 3, 3).is_none());
        // Below the display threshold, so nothing selected is visible.
        assert!(mask_outline(&vec![127u8; 9], 3, 3).is_none());
        assert!(mask_outline(&vec![255u8; 9], 3, 3).is_some());
    }
}
