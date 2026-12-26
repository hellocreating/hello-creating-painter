// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Timeline rules: frame order, hold lookup, and cel index moves.
//!
//! This crate does not store pixels. `hcp-document` owns cel buffers and asks
//! these helpers which drawing a frame should show.

#![forbid(unsafe_code)]

/// Default playback rate for a new animation document.
pub const DEFAULT_FPS: u32 = 12;
/// Upper frame count bound (12fps = 2.5 min, 24fps = 75s) for lightweight tegaki projects.
pub const MAX_FRAMES: u32 = 1800;
/// Soft warning threshold on unique cel pixel buffers across one document.
pub const UNIQUE_CEL_SOFT_LIMIT: usize = 360;
/// Default onion-skin reach on each side of the current frame.
pub const DEFAULT_ONION: u8 = 1;
/// Soft size warning threshold (20 MB) for an embedded reference audio file.
pub const AUDIO_SOFT_LIMIT_BYTES: usize = 20 * 1024 * 1024;
/// Maximum Unicode scalar values kept on a timeline marker label.
pub const MAX_MARKER_LABEL_CHARS: usize = 64;
/// Maximum Unicode scalar values kept on a frame tag name.
pub const MAX_TAG_NAME_CHARS: usize = 64;

/// One timeline beat or lyric marker attached to a 0-based frame index.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TimelineMarker {
    pub id: String,
    pub frame: u32,
    pub label: String,
    /// Optional semantic color token name mapped by the shell UI.
    pub color: Option<String>,
}

/// One named inclusive frame range (`start_frame <= end_frame < frame_count`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FrameTag {
    pub id: String,
    pub name: String,
    pub start_frame: u32,
    pub end_frame: u32,
    /// Optional semantic color token name mapped by the shell UI.
    pub color: Option<String>,
}

/// Clamps a frame rate into the range the timeline accepts.
pub fn clamp_fps(fps: u32) -> u32 {
    fps.clamp(1, 60)
}

/// Returns the cel frame that should be visible on `frame`.
///
/// `cel_frames` is the sorted list of frames that own a drawing on one layer.
/// A frame with no drawing of its own shows the nearest earlier cel.
pub fn hold_source(cel_frames: &[u32], frame: u32) -> Option<u32> {
    cel_frames.iter().rev().copied().find(|cel| *cel <= frame)
}

/// Last frame still covered by the cel that starts at `cel_frame`.
pub fn hold_end(cel_frames: &[u32], frame_count: u32, cel_frame: u32) -> u32 {
    let next = cel_frames.iter().copied().find(|cel| *cel > cel_frame);
    match next {
        Some(next) => next.saturating_sub(1),
        None => frame_count.saturating_sub(1),
    }
}

/// Moves every cel at or after `at` one frame later, for an inserted frame.
pub fn shift_for_insert(cel_frame: u32, at: u32) -> u32 {
    if cel_frame >= at {
        cel_frame.saturating_add(1)
    } else {
        cel_frame
    }
}

/// Frame a cel moves to after `deleted` is removed. `None` means the cel is gone.
pub fn shift_for_delete(cel_frame: u32, deleted: u32) -> Option<u32> {
    if cel_frame == deleted {
        None
    } else if cel_frame > deleted {
        Some(cel_frame - 1)
    } else {
        Some(cel_frame)
    }
}

/// Moves one cel from `from` to `to` on the same layer. Other cels stay put.
pub fn relocate_cel(cel_frame: u32, from: u32, to: u32) -> u32 {
    if cel_frame == from {
        to
    } else {
        cel_frame
    }
}

/// Next frame while playing. `None` means playback should stop.
pub fn next_play_frame(current: u32, start: u32, end: u32, looping: bool) -> Option<u32> {
    let start = start.min(end);
    let end = end.max(start);
    if current < end {
        Some(current + 1)
    } else if looping {
        Some(start)
    } else {
        None
    }
}

/// Next ping-pong frame and the direction to keep after that step.
/// `forward` is true while the playhead is moving toward `end`.
/// A one-frame span stays on that frame.
pub fn next_pingpong_frame(current: u32, start: u32, end: u32, forward: bool) -> (u32, bool) {
    let start = start.min(end);
    let end = end.max(start);
    if start == end {
        return (start, forward);
    }
    if forward {
        if current < end {
            (current + 1, true)
        } else {
            (end.saturating_sub(1).max(start), false)
        }
    } else if current > start {
        (current - 1, false)
    } else {
        ((start + 1).min(end), true)
    }
}

/// Inclusive playback span, clamped to the document.
pub fn clamp_range(start: u32, end: u32, frame_count: u32) -> (u32, u32) {
    if frame_count == 0 {
        return (0, 0);
    }
    let last = frame_count - 1;
    let start = start.min(last);
    let end = end.min(last).max(start);
    (start, end)
}

/// Maps an audio playback timestamp (`audio_ms`) to the clamped timeline frame index.
///
/// `offset_ms` is the animation timestamp (in ms) aligned to audio 0ms; a negative
/// offset skips the audio intro (e.g. `-2000` aligns audio 2000ms to frame 0).
pub fn frame_for_audio_ms(audio_ms: i64, offset_ms: i64, fps: u32, frame_count: u32) -> u32 {
    if frame_count == 0 {
        return 0;
    }
    let fps = i64::from(clamp_fps(fps));
    let anim_ms = audio_ms.saturating_add(offset_ms);
    if anim_ms <= 0 {
        return 0;
    }
    let frame = anim_ms.saturating_mul(fps) / 1000;
    let max_frame = i64::from(frame_count - 1);
    frame.min(max_frame) as u32
}

/// Maps a timeline `frame` index to the corresponding audio timestamp in milliseconds.
///
/// Uses ceiling division so `frame_for_audio_ms(audio_ms_for_frame(f, off, fps), off, fps, n) == f`
/// holds for every `fps` in `1..=60`.
pub fn audio_ms_for_frame(frame: u32, offset_ms: i64, fps: u32) -> i64 {
    let fps = i64::from(clamp_fps(fps));
    let anim_ms = i64::from(frame)
        .saturating_mul(1000)
        .saturating_add(fps - 1)
        / fps;
    anim_ms.saturating_sub(offset_ms)
}

/// Shifts markers at or after `at` one frame later when a frame is inserted.
pub fn shift_markers_for_insert(markers: &mut [TimelineMarker], at: u32) {
    for marker in markers {
        marker.frame = shift_for_insert(marker.frame, at);
    }
}

/// Drops markers on `deleted` and shifts later markers one frame earlier.
pub fn shift_markers_for_delete(markers: &mut Vec<TimelineMarker>, deleted: u32) {
    markers.retain_mut(|marker| match shift_for_delete(marker.frame, deleted) {
        Some(next) => {
            marker.frame = next;
            true
        }
        None => false,
    });
}

/// Shifts tags when a frame is inserted at `at`.
/// Tags starting at or after `at` move right; tags spanning `at` expand by one frame.
pub fn shift_tags_for_insert(tags: &mut [FrameTag], at: u32) {
    for tag in tags {
        if tag.start_frame >= at {
            tag.start_frame = tag.start_frame.saturating_add(1);
            tag.end_frame = tag.end_frame.saturating_add(1);
        } else if tag.end_frame >= at {
            tag.end_frame = tag.end_frame.saturating_add(1);
        }
    }
}

/// Shifts tags when `deleted` is removed.
/// Deleting the only remaining frame of a tag removes that tag.
pub fn shift_tags_for_delete(tags: &mut Vec<FrameTag>, deleted: u32) {
    tags.retain_mut(|tag| {
        if deleted < tag.start_frame {
            tag.start_frame -= 1;
            tag.end_frame -= 1;
            true
        } else if deleted <= tag.end_frame {
            if tag.start_frame == tag.end_frame {
                false
            } else {
                tag.end_frame -= 1;
                true
            }
        } else {
            true
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hold_shows_the_previous_cel_until_the_next_one() {
        let cels = [0, 3];
        assert_eq!(hold_source(&cels, 0), Some(0));
        assert_eq!(hold_source(&cels, 2), Some(0));
        assert_eq!(hold_source(&cels, 3), Some(3));
        assert_eq!(hold_end(&cels, 6, 0), 2);
        assert_eq!(hold_end(&cels, 6, 3), 5);
    }

    #[test]
    fn insert_and_delete_shift_later_cels() {
        assert_eq!(shift_for_insert(2, 2), 3);
        assert_eq!(shift_for_insert(1, 2), 1);
        assert_eq!(shift_for_delete(2, 2), None);
        assert_eq!(shift_for_delete(3, 1), Some(2));
    }

    #[test]
    fn playback_loops_or_stops_at_the_range_end() {
        assert_eq!(next_play_frame(1, 0, 2, true), Some(2));
        assert_eq!(next_play_frame(2, 0, 2, true), Some(0));
        assert_eq!(next_play_frame(2, 0, 2, false), None);
    }

    #[test]
    fn pingpong_turns_around_at_both_ends() {
        assert_eq!(next_pingpong_frame(0, 0, 2, true), (1, true));
        assert_eq!(next_pingpong_frame(2, 0, 2, true), (1, false));
        assert_eq!(next_pingpong_frame(0, 0, 2, false), (1, true));
    }

    #[test]
    fn audio_clock_maps_frames_with_positive_and_negative_offsets() {
        // Zero offset at 12 fps: 1000ms -> frame 12.
        assert_eq!(frame_for_audio_ms(0, 0, 12, 60), 0);
        assert_eq!(frame_for_audio_ms(1000, 0, 12, 60), 12);
        // Negative offset (-2000ms) skips 2s of audio intro: audio 2000ms -> frame 0.
        assert_eq!(frame_for_audio_ms(1500, -2000, 24, 120), 0);
        assert_eq!(frame_for_audio_ms(2000, -2000, 24, 120), 0);
        assert_eq!(frame_for_audio_ms(3000, -2000, 24, 120), 24);
        assert_eq!(audio_ms_for_frame(0, -2000, 24), 2000);
        // Positive offset (+1000ms) delays audio start by 1s: audio 0ms -> frame 24.
        assert_eq!(frame_for_audio_ms(0, 1000, 24, 120), 24);
        assert_eq!(audio_ms_for_frame(24, 1000, 24), 0);
        // Clamping to last frame and empty document.
        assert_eq!(frame_for_audio_ms(999_999, 0, 24, 10), 9);
        assert_eq!(frame_for_audio_ms(1000, 0, 24, 0), 0);
        // Round-trip stability across standard frame rates.
        for fps in [12, 24, 30, 60] {
            for offset in [-2500, 0, 1500] {
                for frame in [0, 1, 5, 11, 24, 59, 120] {
                    let ms = audio_ms_for_frame(frame, offset, fps);
                    assert_eq!(frame_for_audio_ms(ms, offset, fps, 240), frame);
                }
            }
        }
    }

    #[test]
    fn markers_and_tags_shift_on_insert_and_delete() {
        let mut markers = vec![
            TimelineMarker { id: "m1".into(), frame: 1, label: "A".into(), color: None },
            TimelineMarker { id: "m2".into(), frame: 3, label: "B".into(), color: Some("red".into()) },
        ];
        shift_markers_for_insert(&mut markers, 2);
        assert_eq!(markers[0].frame, 1);
        assert_eq!(markers[1].frame, 4);
        shift_markers_for_delete(&mut markers, 1);
        assert_eq!(markers.len(), 1);
        assert_eq!(markers[0].id, "m2");
        assert_eq!(markers[0].frame, 3);

        let mut tags = vec![
            FrameTag { id: "t1".into(), name: "Intro".into(), start_frame: 0, end_frame: 2, color: None },
            FrameTag { id: "t2".into(), name: "Chorus".into(), start_frame: 4, end_frame: 4, color: Some("blue".into()) },
        ];
        shift_tags_for_insert(&mut tags, 2);
        assert_eq!((tags[0].start_frame, tags[0].end_frame), (0, 3));
        assert_eq!((tags[1].start_frame, tags[1].end_frame), (5, 5));
        // Deleting the only frame of t2 removes t2.
        shift_tags_for_delete(&mut tags, 5);
        assert_eq!(tags.len(), 1);
        assert_eq!(tags[0].id, "t1");
        // Deleting inside t1 shrinks end_frame.
        shift_tags_for_delete(&mut tags, 1);
        assert_eq!((tags[0].start_frame, tags[0].end_frame), (0, 2));
    }
}
