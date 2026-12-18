// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Document selection modes and mask combination.
//!
//! A selection is an A8 coverage map (255 = fully selected). Tools build a new
//! mask, then this module folds it into the existing selection according to the
//! active mode. The mask remains the single source of truth for everything that
//! clips painting or derives the on-screen outline.

/// How a freshly built selection mask combines with the current selection.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SelectionMode {
    Replace,
    Add,
    Subtract,
    Intersect,
}

impl SelectionMode {
    /// Maps the integer sent by the wasm and C bindings. Unknown codes replace.
    pub fn from_code(code: u32) -> Self {
        match code {
            1 => Self::Add,
            2 => Self::Subtract,
            3 => Self::Intersect,
            _ => Self::Replace,
        }
    }

    /// Integer code shared with the wasm and C bindings.
    pub fn code(self) -> u32 {
        match self {
            Self::Replace => 0,
            Self::Add => 1,
            Self::Subtract => 2,
            Self::Intersect => 3,
        }
    }

    /// Undo label for a selection gesture using this mode.
    pub fn label(self) -> &'static str {
        match self {
            Self::Replace => "选区",
            Self::Add => "加选",
            Self::Subtract => "减选",
            Self::Intersect => "交集",
        }
    }
}

/// Combines a new A8 mask with the current selection.
///
/// Returns `None` when nothing remains selected. The caller owns length checks.
pub fn combine_masks(current: Option<&[u8]>, next: &[u8], mode: SelectionMode) -> Option<Vec<u8>> {
    let out = match mode {
        SelectionMode::Replace => next.to_vec(),
        SelectionMode::Add => match current {
            Some(old) => old
                .iter()
                .zip(next)
                .map(|(&a, &b)| a.max(b))
                .collect(),
            None => next.to_vec(),
        },
        SelectionMode::Subtract => match current {
            Some(old) => old
                .iter()
                .zip(next)
                .map(|(&a, &b)| scale(a, 255 - b))
                .collect(),
            None => return None,
        },
        SelectionMode::Intersect => match current {
            Some(old) => old
                .iter()
                .zip(next)
                .map(|(&a, &b)| scale(a, b))
                .collect(),
            None => return None,
        },
    };
    if out.iter().all(|&value| value == 0) {
        return None;
    }
    // A fully selected replacement is an active selection, not "no selection":
    // callers may then invert it. Keep the buffer so invert and undo see it.
    if out.is_empty() {
        return None;
    }
    Some(out)
}

/// Scales A8 coverage `a` by coverage `b` with rounding to the nearest value.
fn scale(a: u8, b: u8) -> u8 {
    ((u32::from(a) * u32::from(b) + 127) / 255) as u8
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mode_codes_round_trip() {
        for mode in [
            SelectionMode::Replace,
            SelectionMode::Add,
            SelectionMode::Subtract,
            SelectionMode::Intersect,
        ] {
            assert_eq!(SelectionMode::from_code(mode.code()), mode);
        }
    }

    #[test]
    fn add_is_a_pixel_wise_maximum() {
        let old = [0, 10, 200, 255];
        let new = [0, 50, 100, 255];
        let out = combine_masks(Some(&old), &new, SelectionMode::Add).unwrap();
        assert_eq!(out, vec![0, 50, 200, 255]);
    }

    #[test]
    fn subtract_and_intersect_preserve_partial_coverage() {
        let old = [255u8, 128, 255, 60];
        let new = [255u8, 128, 0, 255];
        let sub = combine_masks(Some(&old), &new, SelectionMode::Subtract).unwrap();
        assert_eq!(sub[0], 0);
        assert_eq!(sub[1], 64);
        assert_eq!(sub[2], 255);
        assert_eq!(sub[3], 0);
        let intersect = combine_masks(Some(&old), &new, SelectionMode::Intersect).unwrap();
        assert_eq!(intersect[0], 255);
        assert_eq!(intersect[1], 64);
        assert_eq!(intersect[2], 0);
        assert_eq!(intersect[3], 60);
    }

    #[test]
    fn subtract_or_intersect_without_a_selection_is_empty() {
        let new = [255u8, 0];
        assert!(combine_masks(None, &new, SelectionMode::Subtract).is_none());
        assert!(combine_masks(None, &new, SelectionMode::Intersect).is_none());
        assert_eq!(combine_masks(None, &new, SelectionMode::Add).unwrap(), new.to_vec());
    }
}
