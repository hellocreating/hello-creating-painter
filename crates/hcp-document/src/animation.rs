// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

//! Animation documents: load the current frame into `Layer.pixels` and keep other cels aside.

use std::sync::Arc;

use hcp_animation::{
    clamp_fps, clamp_range, hold_end, hold_source, relocate_cel, shift_for_delete,
    shift_for_insert, shift_markers_for_delete, shift_markers_for_insert, shift_tags_for_delete,
    shift_tags_for_insert, FrameTag, TimelineMarker, DEFAULT_FPS, DEFAULT_ONION,
    MAX_FRAMES, MAX_MARKER_LABEL_CHARS, MAX_TAG_NAME_CHARS,
};

use crate::blend::blend_pixel;
use crate::document::{AnimationState, Document, Layer, LayerKind, ReferenceAudioMeta};

/// Playback and onion defaults for a new or converted animation.
fn default_animation_state() -> AnimationState {
    AnimationState {
        frame_count: 1,
        current: 0,
        fps: DEFAULT_FPS,
        looping: true,
        play_mode: 1,
        play_start: 0,
        play_end: 0,
        onion_before: DEFAULT_ONION,
        onion_after: DEFAULT_ONION,
        onion_prev: [220, 64, 64],
        onion_next: [64, 180, 96],
        onion_opacity: 70,
        onion_blend: false,
        audio: None,
        markers: Vec::new(),
        tags: Vec::new(),
        active_tag_id: None,
    }
}

/// Truncates a string to at most `max_chars` Unicode scalar values.
fn clamp_chars(text: &str, max_chars: usize) -> String {
    text.chars().take(max_chars).collect()
}

impl Document {
    /// New animation painting: static white background, empty animated layer, one frame.
    pub fn new_animation(width: u32, height: u32, paper: [u8; 3]) -> Result<Self, &'static str> {
        let mut doc = Self::new_painting(width, height, paper)?;
        doc.animation = Some(default_animation_state());
        if let Some(bg) = doc.layers.first_mut() {
            bg.animated = false;
            bg.owns_current = false;
        }
        if let Some(paint) = doc.layers.get_mut(1) {
            paint.animated = true;
            paint.owns_current = true;
            paint.cels.insert(0, Arc::clone(&paint.pixels));
        }
        Ok(doc)
    }

    /// True when this document has a timeline.
    pub fn is_animation(&self) -> bool {
        self.animation.is_some()
    }

    /// Animation header, if this is an animation document.
    pub fn animation_state(&self) -> Option<&AnimationState> {
        self.animation.as_ref()
    }

    /// Turns a still painting into a one-frame animation without changing pixels.
    /// The bottom layer stays static so onion skin can show through. Other paint
    /// layers become animated cels on frame 0. A single-layer painting stays drawable.
    pub fn enable_animation(&mut self) -> bool {
        if self.animation.is_some() || self.layers.is_empty() {
            return false;
        }
        self.push_structure("转为动画");
        self.animation = Some(default_animation_state());
        let last = self.layers.len() - 1;
        for (index, layer) in self.layers.iter_mut().enumerate() {
            let keep_static = layer.kind != LayerKind::Paint || (index == 0 && last > 0);
            if keep_static {
                layer.animated = false;
                layer.owns_current = false;
                layer.cels.clear();
            } else {
                layer.animated = true;
                layer.owns_current = true;
                layer.cels.insert(0, Arc::clone(&layer.pixels));
            }
        }
        true
    }

    /// Frames that own a cel on `id`, in order. Empty on static layers.
    pub fn cel_frames(&self, id: &str) -> Vec<u32> {
        let Some(layer) = self.layers.iter().find(|layer| layer.id == id) else {
            return Vec::new();
        };
        if !layer.animated {
            return Vec::new();
        }
        let mut frames: Vec<u32> = layer.cels.keys().copied().collect();
        if layer.owns_current {
            if let Some(anim) = &self.animation {
                if !frames.contains(&anim.current) {
                    frames.push(anim.current);
                    frames.sort_unstable();
                }
            }
        }
        frames
    }

    /// True when the cel on `frame` has any non-zero pixel.
    pub fn cel_has_paint(&self, id: &str, frame: u32) -> bool {
        let Some(pixels) = self.cel_pixels(id, frame) else {
            return false;
        };
        pixels.chunks_exact(4).any(|px| px[3] != 0 || px[0] != 0 || px[1] != 0 || px[2] != 0)
    }

    /// Last frame covered by the cel at `frame`, if that frame owns a cel.
    pub fn cel_hold_end(&self, id: &str, frame: u32) -> Option<u32> {
        let anim = self.animation.as_ref()?;
        let frames = self.cel_frames(id);
        if !frames.contains(&frame) {
            return None;
        }
        Some(hold_end(&frames, anim.frame_count, frame))
    }

    /// Shows `frame` by writing the current cel back and loading the next display.
    pub fn set_frame(&mut self, frame: u32) -> bool {
        let Some(anim) = self.animation.as_ref() else {
            return false;
        };
        if frame >= anim.frame_count || self.live.is_some() {
            return false;
        }
        self.flush_cels();
        if let Some(anim) = self.animation.as_mut() {
            anim.current = frame;
        }
        self.load_frame_display();
        true
    }

    /// Inserts a blank frame after the current one and selects it.
    pub fn add_blank_frame(&mut self) -> bool {
        self.insert_frame(false)
    }

    /// Copies the current frame's displayed drawings onto a new frame after it.
    pub fn duplicate_frame(&mut self) -> bool {
        self.insert_frame(true)
    }

    /// Moves the current frame one slot earlier (`delta < 0`) or later (`delta > 0`).
    /// The selection follows the frame. The first frame cannot move earlier, and the last cannot move later.
    pub fn move_frame(&mut self, delta: i32) -> bool {
        let Some(anim) = self.animation.as_ref() else {
            return false;
        };
        if self.live.is_some() || delta == 0 {
            return false;
        }
        let from = anim.current;
        let to = if delta < 0 {
            if from == 0 {
                return false;
            }
            from - 1
        } else if from + 1 >= anim.frame_count {
            return false;
        } else {
            from + 1
        };
        let count = anim.frame_count;
        self.flush_cels();
        self.push_structure(if delta < 0 { "帧前移" } else { "帧后移" });
        for layer in &mut self.layers {
            if layer.animated {
                reorder_layer_column(layer, count, from, to);
            }
        }
        if let Some(anim) = self.animation.as_mut() {
            anim.current = to;
        }
        self.load_frame_display();
        true
    }

    /// Removes the current frame. The last remaining frame cannot be deleted.
    pub fn delete_frame(&mut self) -> bool {
        let Some(anim) = self.animation.as_ref() else {
            return false;
        };
        if anim.frame_count <= 1 || self.live.is_some() {
            return false;
        }
        let deleted = anim.current;
        self.flush_cels();
        self.push_structure("删除帧");
        for layer in &mut self.layers {
            if !layer.animated {
                continue;
            }
            let old = std::mem::take(&mut layer.cels);
            for (frame, pixels) in old {
                if let Some(next) = shift_for_delete(frame, deleted) {
                    layer.cels.insert(next, pixels);
                }
            }
            let old_ids = std::mem::take(&mut layer.cel_buffer_ids);
            for (frame, buf_id) in old_ids {
                if let Some(next) = shift_for_delete(frame, deleted) {
                    layer.cel_buffer_ids.insert(next, buf_id);
                }
            }
        }
        if let Some(anim) = self.animation.as_mut() {
            anim.frame_count -= 1;
            anim.current = deleted.min(anim.frame_count - 1);
            shift_markers_for_delete(&mut anim.markers, deleted);
            shift_tags_for_delete(&mut anim.tags, deleted);
            if let Some(active_id) = anim.active_tag_id.clone() {
                if let Some(tag) = anim.tags.iter().find(|t| t.id == active_id) {
                    anim.play_start = tag.start_frame;
                    anim.play_end = tag.end_frame;
                } else {
                    anim.active_tag_id = None;
                    anim.play_start = 0;
                    anim.play_end = anim.frame_count - 1;
                }
            } else {
                let (start, end) = clamp_range(anim.play_start, anim.play_end, anim.frame_count);
                anim.play_start = start;
                anim.play_end = end;
            }
        }
        self.load_frame_display();
        true
    }

    /// Moves one layer's cel from `from` to `to`. A cel already on `to` swaps places.
    pub fn move_cel(&mut self, id: &str, from: u32, to: u32) -> bool {
        let Some(anim) = self.animation.as_ref() else {
            return false;
        };
        if from == to || from >= anim.frame_count || to >= anim.frame_count || self.live.is_some() {
            return false;
        }
        let Some(index) = self.layers.iter().position(|layer| layer.id == id) else {
            return false;
        };
        if !self.layers[index].animated {
            return false;
        }
        self.flush_cels();
        if !self.layers[index].cels.contains_key(&from) {
            return false;
        }
        self.push_structure("移动赛璐璐");
        let layer = &mut self.layers[index];
        let moved = layer.cels.remove(&from);
        let occupant = layer.cels.remove(&to);
        let moved_id = layer.cel_buffer_ids.remove(&from);
        let occupant_id = layer.cel_buffer_ids.remove(&to);
        if let Some(pixels) = moved {
            let dest = relocate_cel(from, from, to);
            layer.cels.insert(dest, pixels);
            if let Some(buf_id) = moved_id {
                layer.cel_buffer_ids.insert(dest, buf_id);
            }
        }
        if let Some(pixels) = occupant {
            layer.cels.insert(from, pixels);
            if let Some(buf_id) = occupant_id {
                layer.cel_buffer_ids.insert(from, buf_id);
            }
        }
        self.load_frame_display();
        true
    }

    /// Sets how many frames the cel at `frame` stays visible, moving the next cel on that layer.
    pub fn set_hold(&mut self, id: &str, frame: u32, frames: u32) -> bool {
        let Some(anim) = self.animation.clone() else {
            return false;
        };
        if frames == 0 || self.live.is_some() {
            return false;
        }
        let cels = self.cel_frames(id);
        if !cels.contains(&frame) {
            return false;
        }
        let next = cels.iter().copied().find(|cel| *cel > frame);
        let target_next = frame.saturating_add(frames);
        self.flush_cels();
        self.push_structure("停留");
        if let Some(next_frame) = next {
            if target_next != next_frame && target_next < MAX_FRAMES {
                if target_next >= anim.frame_count {
                    self.extend_frames(target_next + 1);
                }
                let index = self.layers.iter().position(|layer| layer.id == id).unwrap_or(0);
                if let Some(pixels) = self.layers[index].cels.remove(&next_frame) {
                    self.layers[index].cels.insert(target_next, pixels);
                }
            }
        } else if target_next > anim.frame_count {
            self.extend_frames(target_next.min(MAX_FRAMES));
        }
        self.load_frame_display();
        true
    }

    /// Marks a paint layer static or animated. Animated layers start with the current drawing.
    pub fn set_layer_animated(&mut self, id: &str, animated: bool) -> bool {
        if self.animation.is_none() || self.live.is_some() {
            return false;
        }
        let Some(index) = self.layers.iter().position(|layer| layer.id == id) else {
            return false;
        };
        if self.layers[index].kind != LayerKind::Paint || self.layers[index].animated == animated {
            return false;
        }
        self.flush_cels();
        self.push_structure(if animated { "动画层" } else { "静态层" });
        let current = self.animation.as_ref().map(|anim| anim.current).unwrap_or(0);
        let layer = &mut self.layers[index];
        layer.animated = animated;
        if animated {
            layer.owns_current = true;
            layer.cels.insert(current, Arc::clone(&layer.pixels));
        } else {
            layer.cels.clear();
            layer.cel_buffer_ids.clear();
            layer.owns_current = false;
        }
        true
    }

    /// Sets the document frame rate.
    pub fn set_fps(&mut self, fps: u32) -> bool {
        if self.animation.is_none() {
            return false;
        }
        let fps = clamp_fps(fps);
        if self.animation.as_ref().is_some_and(|anim| anim.fps == fps) {
            return true;
        }
        self.push_structure("帧率");
        if let Some(anim) = self.animation.as_mut() {
            anim.fps = fps;
        }
        true
    }

    /// Turns looped playback on or off. Off means play once.
    pub fn set_looping(&mut self, looping: bool) -> bool {
        self.set_play_mode(if looping { 1 } else { 0 })
    }

    /// Sets playback to once (0), loop (1), or ping-pong (2).
    pub fn set_play_mode(&mut self, mode: u8) -> bool {
        if self.animation.is_none() || mode > 2 {
            return false;
        }
        if self.animation.as_ref().is_some_and(|anim| anim.play_mode == mode) {
            return true;
        }
        self.push_structure("播放方式");
        if let Some(anim) = self.animation.as_mut() {
            anim.play_mode = mode;
            anim.looping = mode != 0;
        }
        true
    }

    /// Saves onion-skin opacity and whether the current frame is blended with the ghosts.
    pub fn set_onion_look(&mut self, opacity: u8, blend: bool) -> bool {
        if self.animation.is_none() {
            return false;
        }
        let opacity = opacity.min(100);
        if self
            .animation
            .as_ref()
            .is_some_and(|anim| anim.onion_opacity == opacity && anim.onion_blend == blend)
        {
            return true;
        }
        self.push_structure("洋葱皮外观");
        if let Some(anim) = self.animation.as_mut() {
            anim.onion_opacity = opacity;
            anim.onion_blend = blend;
        }
        true
    }

    /// Saves onion-skin reach and colors with the document.
    pub fn set_onion(&mut self, before: u8, after: u8, prev: [u8; 3], next: [u8; 3]) -> bool {
        if self.animation.is_none() {
            return false;
        }
        self.push_structure("洋葱皮");
        if let Some(anim) = self.animation.as_mut() {
            anim.onion_before = before.min(8);
            anim.onion_after = after.min(8);
            anim.onion_prev = prev;
            anim.onion_next = next;
        }
        true
    }

    /// Attaches or replaces the animation's reference audio metadata as an undoable edit.
    pub fn set_reference_audio(&mut self, mut meta: ReferenceAudioMeta) -> bool {
        if self.animation.is_none() || self.live.is_some() || meta.asset_id.is_empty() {
            return false;
        }
        meta.volume = if meta.volume.is_finite() {
            meta.volume.clamp(0.0, 1.0)
        } else {
            1.0
        };
        if self
            .animation
            .as_ref()
            .and_then(|anim| anim.audio.as_ref())
            .is_some_and(|existing| *existing == meta)
        {
            return true;
        }
        self.push_structure("设置参考音频");
        if let Some(anim) = self.animation.as_mut() {
            anim.audio = Some(meta);
        }
        true
    }

    /// Updates offset, volume, or mute state on the attached reference audio track.
    pub fn update_reference_audio(
        &mut self,
        offset_ms: Option<i64>,
        volume: Option<f32>,
        muted: Option<bool>,
    ) -> bool {
        if self.live.is_some() {
            return false;
        }
        let Some(existing) = self.animation.as_ref().and_then(|anim| anim.audio.as_ref()) else {
            return false;
        };
        let next_offset = offset_ms.unwrap_or(existing.offset_ms);
        let next_volume = match volume {
            Some(v) if v.is_finite() => v.clamp(0.0, 1.0),
            _ => existing.volume,
        };
        let next_muted = muted.unwrap_or(existing.muted);
        if existing.offset_ms == next_offset
            && (existing.volume - next_volume).abs() < f32::EPSILON
            && existing.muted == next_muted
        {
            return true;
        }
        self.push_structure("调整参考音频");
        if let Some(audio) = self.animation.as_mut().and_then(|anim| anim.audio.as_mut()) {
            audio.offset_ms = next_offset;
            audio.volume = next_volume;
            audio.muted = next_muted;
        }
        true
    }

    /// Detaches the reference audio track from the animation as an undoable edit.
    pub fn clear_reference_audio(&mut self) -> bool {
        if self.live.is_some() {
            return false;
        }
        if self
            .animation
            .as_ref()
            .and_then(|anim| anim.audio.as_ref())
            .is_none()
        {
            return false;
        }
        self.push_structure("移除参考音频");
        if let Some(anim) = self.animation.as_mut() {
            anim.audio = None;
        }
        true
    }

    /// Adds a new timeline marker or updates an existing marker by `id` (or on the same `frame` when `id` is `None`).
    pub fn set_marker(
        &mut self,
        id: Option<String>,
        frame: u32,
        label: String,
        color: Option<String>,
    ) -> Option<String> {
        let frame_count = self.animation.as_ref()?.frame_count;
        if self.live.is_some() || frame_count == 0 {
            return None;
        }
        let frame = frame.min(frame_count - 1);
        let label = clamp_chars(&label, MAX_MARKER_LABEL_CHARS);
        let color = color.filter(|c| !c.is_empty());
        self.push_structure("标记");
        let anim = self.animation.as_mut()?;
        if let Some(target_id) = id.filter(|s| !s.is_empty()) {
            if let Some(existing) = anim.markers.iter_mut().find(|m| m.id == target_id) {
                existing.frame = frame;
                existing.label = label;
                existing.color = color;
                anim.markers.sort_by_key(|m| m.frame);
                return Some(target_id);
            }
            anim.markers.push(TimelineMarker {
                id: target_id.clone(),
                frame,
                label,
                color,
            });
            anim.markers.sort_by_key(|m| m.frame);
            return Some(target_id);
        }
        if let Some(existing) = anim.markers.iter_mut().find(|m| m.frame == frame) {
            existing.label = label;
            if color.is_some() {
                existing.color = color;
            }
            return Some(existing.id.clone());
        }
        let next_num = self.next_id;
        self.next_id = self.next_id.saturating_add(1);
        let new_id = format!("m{next_num}");
        anim.markers.push(TimelineMarker {
            id: new_id.clone(),
            frame,
            label,
            color,
        });
        anim.markers.sort_by_key(|m| m.frame);
        Some(new_id)
    }

    /// Removes one timeline marker by `id`.
    pub fn delete_marker(&mut self, id: &str) -> bool {
        if self.live.is_some() || id.is_empty() {
            return false;
        }
        let exists = self
            .animation
            .as_ref()
            .is_some_and(|anim| anim.markers.iter().any(|m| m.id == id));
        if !exists {
            return false;
        }
        self.push_structure("删除标记");
        if let Some(anim) = self.animation.as_mut() {
            anim.markers.retain(|m| m.id != id);
        }
        true
    }

    /// Creates or updates a named frame tag covering `start_frame..=end_frame`.
    pub fn set_tag(
        &mut self,
        id: Option<String>,
        name: String,
        start_frame: u32,
        end_frame: u32,
        color: Option<String>,
    ) -> Option<String> {
        let frame_count = self.animation.as_ref()?.frame_count;
        if self.live.is_some() || frame_count == 0 {
            return None;
        }
        let (start, end) = clamp_range(start_frame, end_frame, frame_count);
        let name = clamp_chars(name.trim(), MAX_TAG_NAME_CHARS);
        let name = if name.is_empty() { "段落".to_string() } else { name };
        let color = color.filter(|c| !c.is_empty());
        self.push_structure("分段标签");
        let anim = self.animation.as_mut()?;
        let result_id = if let Some(target_id) = id.filter(|s| !s.is_empty()) {
            if let Some(existing) = anim.tags.iter_mut().find(|t| t.id == target_id) {
                existing.name = name;
                existing.start_frame = start;
                existing.end_frame = end;
                existing.color = color;
            } else {
                anim.tags.push(FrameTag {
                    id: target_id.clone(),
                    name,
                    start_frame: start,
                    end_frame: end,
                    color,
                });
            }
            target_id
        } else {
            let next_num = self.next_id;
            self.next_id = self.next_id.saturating_add(1);
            let new_id = format!("t{next_num}");
            anim.tags.push(FrameTag {
                id: new_id.clone(),
                name,
                start_frame: start,
                end_frame: end,
                color,
            });
            new_id
        };
        anim.tags.sort_by_key(|t| (t.start_frame, t.end_frame));
        if anim.active_tag_id.as_deref() == Some(result_id.as_str()) {
            anim.play_start = start;
            anim.play_end = end;
        }
        Some(result_id)
    }

    /// Removes one frame tag by `id` and resets playback range if it was active.
    pub fn delete_tag(&mut self, id: &str) -> bool {
        if self.live.is_some() || id.is_empty() {
            return false;
        }
        let exists = self
            .animation
            .as_ref()
            .is_some_and(|anim| anim.tags.iter().any(|t| t.id == id));
        if !exists {
            return false;
        }
        self.push_structure("删除分段标签");
        if let Some(anim) = self.animation.as_mut() {
            anim.tags.retain(|t| t.id != id);
            if anim.active_tag_id.as_deref() == Some(id) {
                anim.active_tag_id = None;
                anim.play_start = 0;
                anim.play_end = anim.frame_count.saturating_sub(1);
            }
        }
        true
    }

    /// Sets the active playback span (either tied to a `tag_id` or a custom/full range).
    pub fn set_play_range(&mut self, start: u32, end: u32, tag_id: Option<String>) -> bool {
        let Some(anim) = self.animation.as_mut() else {
            return false;
        };
        if let Some(tid) = tag_id.filter(|s| !s.is_empty()) {
            let Some(tag) = anim.tags.iter().find(|t| t.id == tid) else {
                return false;
            };
            anim.play_start = tag.start_frame;
            anim.play_end = tag.end_frame;
            anim.active_tag_id = Some(tid);
        } else {
            let (s, e) = clamp_range(start, end, anim.frame_count);
            anim.play_start = s;
            anim.play_end = e;
            anim.active_tag_id = None;
        }
        true
    }

    /// Onion preview is view state. It does not change saved pixels.
    pub fn set_onion_preview(&mut self, on: bool) {
        self.onion_on = on && self.animation.is_some();
    }

    /// Whether the onion preview is showing.
    pub fn onion_preview(&self) -> bool {
        self.onion_on
    }

    /// Composite used for the canvas. Onion skin is included only while the preview is on.
    pub fn preview_bytes(&self) -> Vec<u8> {
        if self.onion_on {
            self.composite_onion()
        } else {
            self.composite().bytes
        }
    }

    /// One preview rectangle. Stroke presents use this so onion skin stays visible while drawing.
    pub fn preview_rect(&self, x: u32, y: u32, width: u32, height: u32) -> Vec<u8> {
        if !self.onion_on {
            return self.composite_rect(x, y, width, height);
        }
        self.composite_onion_rect(x, y, width, height)
    }

    /// RGBA of one layer on one frame. Other layers and the paper are left out.
    /// A hold shows that layer's earlier drawing. An empty cel is fully transparent.
    pub fn layer_frame_rgba(&self, id: &str, frame: u32) -> Option<Vec<u8>> {
        let layer = self.layers.iter().find(|layer| layer.id == id)?;
        if layer.kind != LayerKind::Paint {
            return None;
        }
        let current = self.animation.as_ref().map(|anim| anim.current);
        let pixels = display_pixels(layer, frame, current);
        let len = (self.width * self.height * 4) as usize;
        if pixels.len() == len {
            return Some(pixels.to_vec());
        }
        Some(vec![0u8; len])
    }

    /// Links `dst_frame` on layer `id` to share the exact pixel buffer of `src_frame`.
    /// Future edits on either frame synchronously update all frames in the link group.
    pub fn link_cel(&mut self, id: &str, src_frame: u32, dst_frame: u32) -> bool {
        let Some(frame_count) = self.animation.as_ref().map(|a| a.frame_count) else {
            return false;
        };
        if src_frame == dst_frame || src_frame >= frame_count || dst_frame >= frame_count || self.live.is_some() {
            return false;
        }
        let Some(index) = self.layers.iter().position(|layer| layer.id == id) else {
            return false;
        };
        if !self.layers[index].animated || self.layers[index].kind != LayerKind::Paint {
            return false;
        }
        self.flush_cels();
        let src_pixels = if let Some(existing) = self.layers[index].cels.get(&src_frame) {
            Arc::clone(existing)
        } else {
            let frames: Vec<u32> = self.layers[index].cels.keys().copied().collect();
            if let Some(held) = hold_source(&frames, src_frame).and_then(|f| self.layers[index].cels.get(&f)) {
                Arc::clone(held)
            } else {
                Arc::new(vec![0u8; (self.width * self.height * 4) as usize])
            }
        };
        self.push_structure("引用赛璐璐");
        let buf_id = match self.layers[index].cel_buffer_ids.get(&src_frame).copied() {
            Some(existing) if existing != 0 => existing,
            _ => {
                let id_num = u64::from(self.next_id);
                self.next_id = self.next_id.saturating_add(1);
                id_num
            }
        };
        let layer = &mut self.layers[index];
        layer.cels.insert(src_frame, Arc::clone(&src_pixels));
        layer.cel_buffer_ids.insert(src_frame, buf_id);
        layer.cels.insert(dst_frame, src_pixels);
        layer.cel_buffer_ids.insert(dst_frame, buf_id);
        self.load_frame_display();
        true
    }

    /// Deep-copies `frame`'s cel buffer on layer `id` so it is no longer linked to sibling frames.
    pub fn unlink_cel(&mut self, id: &str, frame: u32) -> bool {
        let Some(frame_count) = self.animation.as_ref().map(|a| a.frame_count) else {
            return false;
        };
        if frame >= frame_count || self.live.is_some() {
            return false;
        }
        let Some(index) = self.layers.iter().position(|layer| layer.id == id) else {
            return false;
        };
        if !self.layers[index].animated {
            return false;
        }
        self.flush_cels();
        let Some(group_id) = self.cel_link_group(id, frame) else {
            return false;
        };
        let Some(pixels) = self.layers[index].cels.get(&frame).cloned() else {
            return false;
        };
        self.push_structure("解除引用赛璐璐");
        let fresh = Arc::new(pixels.as_ref().clone());
        let layer = &mut self.layers[index];
        layer.cels.insert(frame, fresh);
        layer.cel_buffer_ids.remove(&frame);
        // If only one frame remains in `group_id`, clean up its orphan group marker.
        let remaining: Vec<u32> = layer
            .cel_buffer_ids
            .iter()
            .filter_map(|(&f, &gid)| if gid == group_id { Some(f) } else { None })
            .collect();
        if remaining.len() == 1 {
            layer.cel_buffer_ids.remove(&remaining[0]);
        }
        self.load_frame_display();
        true
    }

    /// Returns the shared cel link group id if `frame` on layer `id` is linked with at least one other frame.
    pub fn cel_link_group(&self, id: &str, frame: u32) -> Option<u64> {
        let layer = self.layers.iter().find(|layer| layer.id == id)?;
        let gid = *layer.cel_buffer_ids.get(&frame)?;
        if gid == 0 {
            return None;
        }
        let count = layer.cel_buffer_ids.values().filter(|&&v| v == gid).count();
        if count >= 2 { Some(gid) } else { None }
    }

    /// Counts distinct pixel buffer allocations across all animated layers (for memory soft-limit hints).
    pub fn unique_cel_buffer_count(&self) -> usize {
        let mut ptrs = std::collections::HashSet::new();
        for layer in &self.layers {
            if !layer.animated {
                continue;
            }
            for buf in layer.cels.values() {
                ptrs.insert(Arc::as_ptr(buf) as usize);
            }
        }
        ptrs.len()
    }

    /// Flattens one frame without changing the current frame. Used for thumbnails and canvas preview.
    pub fn composite_frame(&self, frame: u32) -> Vec<u8> {
        let mut bytes = Vec::with_capacity((self.width * self.height * 4) as usize);
        for _ in 0..self.width * self.height {
            bytes.extend_from_slice(&self.paper);
        }
        self.blend_frame(&mut bytes, frame, false);
        bytes
    }

    /// Flattens one frame for export, skipping any `exclude_from_export` guide layers.
    pub fn composite_frame_for_export(&self, frame: u32, transparent: bool) -> Vec<u8> {
        if transparent {
            return self.composite_frame_transparent(frame);
        }
        let mut bytes = Vec::with_capacity((self.width * self.height * 4) as usize);
        for _ in 0..self.width * self.height {
            bytes.extend_from_slice(&self.paper);
        }
        self.blend_frame(&mut bytes, frame, true);
        bytes
    }

    /// Flattens one frame onto a fully transparent canvas, skipping guide layers and the bottom static background layer.
    pub fn composite_frame_transparent(&self, frame: u32) -> Vec<u8> {
        let mut bytes = vec![0u8; (self.width * self.height * 4) as usize];
        let current = self.animation.as_ref().map(|anim| anim.current);
        let skip_bottom_bg = self.layers.len() > 1
            && self
                .layers
                .first()
                .is_some_and(|layer| layer.kind == LayerKind::Paint && !layer.animated);
        for (index, layer) in self.layers.iter().enumerate() {
            if skip_bottom_bg && index == 0 {
                continue;
            }
            if layer.kind != LayerKind::Paint || !layer.visible || layer.opacity <= 0.0 || layer.exclude_from_export {
                continue;
            }
            let pixels = display_pixels(layer, frame, current);
            let opacity = (layer.opacity.clamp(0.0, 1.0) * 255.0).round() as u32;
            for (dst, src) in bytes.chunks_exact_mut(4).zip(pixels.chunks_exact(4)) {
                let sample = [src[0], src[1], src[2], src[3]];
                blend_pixel(dst, sample, opacity, layer.blend);
            }
        }
        bytes
    }

    /// Writes the live current-frame buffers back into owned cels before a snapshot.
    pub(crate) fn flush_cels(&mut self) {
        let Some(current) = self.animation.as_ref().map(|anim| anim.current) else {
            return;
        };
        for layer in &mut self.layers {
            if layer.animated && layer.owns_current {
                layer.cels.insert(current, Arc::clone(&layer.pixels));
            }
        }
    }

    /// Loads each animated layer's display for the current frame.
    pub(crate) fn load_frame_display(&mut self) {
        let Some(current) = self.animation.as_ref().map(|anim| anim.current) else {
            return;
        };
        let blank = vec![0u8; (self.width * self.height * 4) as usize];
        for layer in &mut self.layers {
            if !layer.animated || layer.kind != LayerKind::Paint {
                continue;
            }
            if let Some(pixels) = layer.cels.get(&current) {
                layer.pixels = Arc::clone(pixels);
                layer.owns_current = true;
                continue;
            }
            layer.owns_current = false;
            let frames: Vec<u32> = layer.cels.keys().copied().collect();
            if let Some(source) = hold_source(&frames, current) {
                if let Some(pixels) = layer.cels.get(&source) {
                    layer.pixels = Arc::new(pixels.as_ref().clone());
                    continue;
                }
            }
            layer.pixels = Arc::new(blank.clone());
        }
    }

    /// Creates a blank cel when painting a hold frame. Returns whether a cel was created.
    pub(crate) fn ensure_current_cel(&mut self, index: usize) -> bool {
        let Some(current) = self.animation.as_ref().map(|anim| anim.current) else {
            return false;
        };
        let Some(layer) = self.layers.get_mut(index) else {
            return false;
        };
        if !layer.animated || layer.owns_current {
            return false;
        }
        let blank = Arc::new(vec![0u8; layer.pixels.len()]);
        layer.pixels = Arc::clone(&blank);
        layer.cels.insert(current, blank);
        layer.owns_current = true;
        true
    }

    /// Starts a pixel edit: remembers hold pixels and opens a blank cel when needed.
    pub(crate) fn begin_cel_edit(&mut self, index: usize) -> (u32, bool, Arc<Vec<u8>>) {
        let frame = self.animation.as_ref().map(|anim| anim.current).unwrap_or(0);
        let owned_before = self
            .layers
            .get(index)
            .map(|layer| !layer.animated || layer.owns_current)
            .unwrap_or(true);
        let before = self
            .layers
            .get(index)
            .map(|layer| Arc::clone(&layer.pixels))
            .unwrap_or_else(|| Arc::new(Vec::new()));
        self.ensure_current_cel(index);
        (frame, owned_before, before)
    }

    /// Copies the painted buffer into the current cel (and any linked sibling cels) after an edit.
    pub(crate) fn store_current_cel(&mut self, index: usize) {
        let Some(current) = self.animation.as_ref().map(|anim| anim.current) else {
            return;
        };
        let Some(layer) = self.layers.get_mut(index) else {
            return;
        };
        if layer.animated && layer.owns_current {
            let shared = Arc::clone(&layer.pixels);
            layer.cels.insert(current, Arc::clone(&shared));
            if let Some(&gid) = layer.cel_buffer_ids.get(&current) {
                if gid != 0 {
                    let linked_frames: Vec<u32> = layer
                        .cel_buffer_ids
                        .iter()
                        .filter_map(|(&f, &id)| if id == gid && f != current { Some(f) } else { None })
                        .collect();
                    for other in linked_frames {
                        layer.cels.insert(other, Arc::clone(&shared));
                    }
                }
            }
        }
    }

    /// Restores cel ownership after a pixel undo or redo (propagating linked sibling buffers).
    pub(crate) fn restore_cel_ownership(&mut self, index: usize, frame: u32, owned: bool) {
        if self.animation.is_none() {
            return;
        }
        let current = self.animation.as_ref().map(|anim| anim.current).unwrap_or(0);
        let Some(layer) = self.layers.get_mut(index) else {
            return;
        };
        if !layer.animated {
            return;
        }
        if owned {
            let shared = Arc::clone(&layer.pixels);
            if frame == current {
                layer.owns_current = true;
            }
            layer.cels.insert(frame, Arc::clone(&shared));
            if let Some(&gid) = layer.cel_buffer_ids.get(&frame) {
                if gid != 0 {
                    let linked_frames: Vec<u32> = layer
                        .cel_buffer_ids
                        .iter()
                        .filter_map(|(&f, &id)| if id == gid && f != frame { Some(f) } else { None })
                        .collect();
                    for other in linked_frames {
                        layer.cels.insert(other, Arc::clone(&shared));
                    }
                }
            }
        } else {
            layer.cels.remove(&frame);
            layer.cel_buffer_ids.remove(&frame);
            if frame == current {
                layer.owns_current = false;
            }
        }
        if frame == current && !owned {
            self.load_frame_display();
        } else if frame != current {
            self.load_frame_display();
        }
    }

    fn insert_frame(&mut self, copy: bool) -> bool {
        let Some(anim) = self.animation.as_ref() else {
            return false;
        };
        if anim.frame_count >= MAX_FRAMES || self.live.is_some() {
            return false;
        }
        let at = anim.current + 1;
        self.flush_cels();
        self.push_structure(if copy { "复制帧" } else { "空白帧" });
        let current = self.animation.as_ref().map(|anim| anim.current).unwrap_or(0);
        for layer in &mut self.layers {
            if !layer.animated {
                continue;
            }
            let old = std::mem::take(&mut layer.cels);
            let mut shown = None;
            for (frame, pixels) in old {
                if frame == current {
                    shown = Some(Arc::clone(&pixels));
                }
                layer.cels.insert(shift_for_insert(frame, at), pixels);
            }
            let old_ids = std::mem::take(&mut layer.cel_buffer_ids);
            for (frame, buf_id) in old_ids {
                layer.cel_buffer_ids.insert(shift_for_insert(frame, at), buf_id);
            }
            if copy {
                let frames: Vec<u32> = layer.cels.keys().copied().collect();
                let source = shown.or_else(|| {
                    hold_source(&frames, current).and_then(|frame| layer.cels.get(&frame).cloned())
                });
                if let Some(pixels) = source {
                    layer.cels.insert(at, Arc::new(pixels.as_ref().clone()));
                } else {
                    let fallback = (self.width as usize)
                        .saturating_mul(self.height as usize)
                        .saturating_mul(4);
                    let len = if layer.pixels.is_empty() { fallback } else { layer.pixels.len() };
                    layer.cels.insert(at, Arc::new(vec![0u8; len]));
                }
            }
        }
        if let Some(anim) = self.animation.as_mut() {
            anim.frame_count += 1;
            anim.current = at;
            shift_markers_for_insert(&mut anim.markers, at);
            shift_tags_for_insert(&mut anim.tags, at);
            if let Some(active_id) = anim.active_tag_id.as_deref() {
                if let Some(tag) = anim.tags.iter().find(|t| t.id == active_id) {
                    anim.play_start = tag.start_frame;
                    anim.play_end = tag.end_frame;
                }
            } else {
                anim.play_end = anim.frame_count - 1;
            }
        }
        self.load_frame_display();
        true
    }

    fn extend_frames(&mut self, count: u32) {
        if let Some(anim) = self.animation.as_mut() {
            let count = count.min(MAX_FRAMES).max(anim.frame_count);
            anim.frame_count = count;
            anim.play_end = anim.play_end.max(count - 1).min(count - 1);
        }
    }

    fn cel_pixels(&self, id: &str, frame: u32) -> Option<&[u8]> {
        let layer = self.layers.iter().find(|layer| layer.id == id)?;
        if !layer.animated {
            return Some(layer.pixels.as_slice());
        }
        if let Some(anim) = &self.animation {
            if frame == anim.current && layer.owns_current {
                return Some(layer.pixels.as_slice());
            }
        }
        layer.cels.get(&frame).map(|pixels| pixels.as_slice())
    }

    /// Current frame plus tinted neighbor drawings. Static paper is not tinted.
    fn composite_onion(&self) -> Vec<u8> {
        let Some(anim) = self.animation.as_ref() else {
            return self.composite().bytes;
        };
        let mut base = self.composite_frame(anim.current);
        let before = anim.onion_before as u32;
        let after = anim.onion_after as u32;
        let strength = ((anim.onion_opacity.min(100) as u16 * 255) / 100) as u8;
        if anim.onion_blend {
            soften_current(&mut base);
        }
        for step in 1..=before {
            if anim.current < step {
                break;
            }
            let ghost = self.composite_animated_frame(anim.current - step);
            tint_over(&mut base, &ghost, anim.onion_prev, strength);
        }
        for step in 1..=after {
            let frame = anim.current + step;
            if frame >= anim.frame_count {
                break;
            }
            let ghost = self.composite_animated_frame(frame);
            tint_over(&mut base, &ghost, anim.onion_next, strength);
        }
        base
    }

    /// Onion preview for one rectangle. Empty when the rectangle misses the document.
    fn composite_onion_rect(&self, x: u32, y: u32, width: u32, height: u32) -> Vec<u8> {
        let Some(anim) = self.animation.as_ref() else {
            return self.composite_rect(x, y, width, height);
        };
        if x >= self.width || y >= self.height || width == 0 || height == 0 {
            return Vec::new();
        }
        let width = width.min(self.width - x);
        let height = height.min(self.height - y);
        let mut base = vec![0u8; (width * height * 4) as usize];
        for pixel in base.chunks_exact_mut(4) {
            pixel.copy_from_slice(&self.paper);
        }
        self.blend_frame_rect(&mut base, anim.current, x, y, width, height);
        let strength = ((anim.onion_opacity.min(100) as u16 * 255) / 100) as u8;
        if anim.onion_blend {
            soften_current(&mut base);
        }
        for step in 1..=anim.onion_before as u32 {
            if anim.current < step {
                break;
            }
            let ghost = self.composite_animated_rect(anim.current - step, x, y, width, height);
            tint_over(&mut base, &ghost, anim.onion_prev, strength);
        }
        for step in 1..=anim.onion_after as u32 {
            let frame = anim.current + step;
            if frame >= anim.frame_count {
                break;
            }
            let ghost = self.composite_animated_rect(frame, x, y, width, height);
            tint_over(&mut base, &ghost, anim.onion_next, strength);
        }
        base
    }

    /// Neighbor drawing only: animated layers on `frame`, without paper or static layers.
    fn composite_animated_frame(&self, frame: u32) -> Vec<u8> {
        let mut bytes = vec![0u8; (self.width * self.height * 4) as usize];
        let current = self.animation.as_ref().map(|anim| anim.current);
        for layer in &self.layers {
            if layer.kind != LayerKind::Paint || !layer.visible || !layer.animated || layer.opacity <= 0.0 {
                continue;
            }
            let pixels = display_pixels(layer, frame, current);
            let opacity = (layer.opacity.clamp(0.0, 1.0) * 255.0).round() as u32;
            for (dst, src) in bytes.chunks_exact_mut(4).zip(pixels.chunks_exact(4)) {
                let sample = [src[0], src[1], src[2], src[3]];
                blend_pixel(dst, sample, opacity, layer.blend);
            }
        }
        bytes
    }

    fn blend_frame(&self, dest: &mut [u8], frame: u32, for_export: bool) {
        let current = self.animation.as_ref().map(|anim| anim.current);
        for layer in &self.layers {
            if layer.kind != LayerKind::Paint || !layer.visible || layer.opacity <= 0.0 || (for_export && layer.exclude_from_export) {
                continue;
            }
            let pixels = display_pixels(layer, frame, current);
            let opacity = (layer.opacity.clamp(0.0, 1.0) * 255.0).round() as u32;
            for (dst, src) in dest.chunks_exact_mut(4).zip(pixels.chunks_exact(4)) {
                let sample = [src[0], src[1], src[2], src[3]];
                blend_pixel(dst, sample, opacity, layer.blend);
            }
        }
    }

    /// Blends one frame into a rectangle that already holds the paper color.
    fn blend_frame_rect(
        &self,
        dest: &mut [u8],
        frame: u32,
        x: u32,
        y: u32,
        width: u32,
        height: u32,
    ) {
        let current = self.animation.as_ref().map(|anim| anim.current);
        for layer in &self.layers {
            if layer.kind != LayerKind::Paint || !layer.visible || layer.opacity <= 0.0 {
                continue;
            }
            let pixels = display_pixels(layer, frame, current);
            if pixels.len() < (self.width * self.height * 4) as usize {
                continue;
            }
            let opacity = (layer.opacity.clamp(0.0, 1.0) * 255.0).round() as u32;
            blend_layer_rect(dest, pixels, self.width, x, y, width, height, opacity, layer.blend);
        }
    }

    /// Animated neighbor pixels inside one rectangle, without paper or static layers.
    fn composite_animated_rect(&self, frame: u32, x: u32, y: u32, width: u32, height: u32) -> Vec<u8> {
        let mut bytes = vec![0u8; (width * height * 4) as usize];
        let current = self.animation.as_ref().map(|anim| anim.current);
        for layer in &self.layers {
            if layer.kind != LayerKind::Paint || !layer.visible || !layer.animated || layer.opacity <= 0.0 {
                continue;
            }
            let pixels = display_pixels(layer, frame, current);
            if pixels.len() < (self.width * self.height * 4) as usize {
                continue;
            }
            let opacity = (layer.opacity.clamp(0.0, 1.0) * 255.0).round() as u32;
            blend_layer_rect(&mut bytes, pixels, self.width, x, y, width, height, opacity, layer.blend);
        }
        bytes
    }
}

/// Copies one layer rectangle into `dest`, blending with the pixels already there.
fn blend_layer_rect(
    dest: &mut [u8],
    pixels: &[u8],
    doc_width: u32,
    x: u32,
    y: u32,
    width: u32,
    height: u32,
    opacity: u32,
    blend: crate::blend::BlendMode,
) {
    for row in 0..height {
        for col in 0..width {
            let src = (((y + row) * doc_width + (x + col)) * 4) as usize;
            let dst = ((row * width + col) * 4) as usize;
            let sample = [pixels[src], pixels[src + 1], pixels[src + 2], pixels[src + 3]];
            blend_pixel(&mut dest[dst..dst + 4], sample, opacity, blend);
        }
    }
}

/// Pixels a layer shows on `frame`, using hold when that frame has no cel.
fn display_pixels<'a>(layer: &'a Layer, frame: u32, current: Option<u32>) -> &'a [u8] {
    if !layer.animated {
        return layer.pixels.as_slice();
    }
    if current == Some(frame) {
        return layer.pixels.as_slice();
    }
    if let Some(pixels) = layer.cels.get(&frame) {
        return pixels.as_slice();
    }
    let frames: Vec<u32> = layer.cels.keys().copied().collect();
    if let Some(source) = hold_source(&frames, frame) {
        if let Some(pixels) = layer.cels.get(&source) {
            return pixels.as_slice();
        }
    }
    &[]
}

/// Paints a tinted ghost of `ghost` over `base` at `strength` / 255.
/// Lowers current-frame coverage so a blended onion preview can show neighbors through it.
fn soften_current(base: &mut [u8]) {
    for pixel in base.chunks_exact_mut(4) {
        pixel[3] = ((pixel[3] as u16 * 160) / 255) as u8;
    }
}

/// One frame column on a layer: the drawing shown there, and whether that frame owns a cel.
struct FrameSlot {
    pixels: Arc<Vec<u8>>,
    owned: bool,
}

/// Swaps two frame columns on one layer, then rebuilds cels so holds still show the moved drawings.
fn reorder_layer_column(layer: &mut Layer, frame_count: u32, from: u32, to: u32) {
    let blank = Arc::new(vec![0u8; layer.pixels.len()]);
    let keys: Vec<u32> = layer.cels.keys().copied().collect();
    let mut slots = Vec::with_capacity(frame_count as usize);
    for frame in 0..frame_count {
        if let Some(pixels) = layer.cels.get(&frame) {
            slots.push(FrameSlot {
                pixels: Arc::clone(pixels),
                owned: true,
            });
        } else if let Some(pixels) = hold_source(&keys, frame).and_then(|source| layer.cels.get(&source)) {
            slots.push(FrameSlot {
                pixels: Arc::clone(pixels),
                owned: false,
            });
        } else {
            slots.push(FrameSlot {
                pixels: Arc::clone(&blank),
                owned: false,
            });
        }
    }
    slots.swap(from as usize, to as usize);
    layer.cels.clear();
    let mut previous: Option<Arc<Vec<u8>>> = None;
    for (index, slot) in slots.iter().enumerate() {
        let differs = previous
            .as_ref()
            .map(|pixels| pixels.as_slice() != slot.pixels.as_slice())
            .unwrap_or(true);
        if index == 0 || slot.owned || differs {
            layer.cels.insert(index as u32, Arc::clone(&slot.pixels));
        }
        previous = Some(Arc::clone(&slot.pixels));
    }
}

fn tint_over(base: &mut [u8], ghost: &[u8], tint: [u8; 3], strength: u8) {
    for (dst, src) in base.chunks_exact_mut(4).zip(ghost.chunks_exact(4)) {
        if src[3] == 0 {
            continue;
        }
        let alpha = ((src[3] as u16 * strength as u16) / 255) as u8;
        let sample = [tint[0], tint[1], tint[2], alpha];
        blend_pixel(dst, sample, 255, crate::blend::BlendMode::SourceOver);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn painting_a_hold_frame_does_not_change_the_earlier_cel() {
        let mut doc = Document::new_animation(4, 4, [255, 255, 255]).unwrap();
        let id = doc.active_id().to_string();
        assert!(doc.begin_stroke());
        doc.poke(&id, 0, 0, [10, 0, 0, 255]);
        assert!(doc.end_stroke());
        assert!(doc.add_blank_frame());
        assert_eq!(doc.animation_state().unwrap().current, 1);
        let held = doc.layer_pixel(&id, 0, 0).unwrap();
        assert_eq!(held, [10, 0, 0, 255]);
        assert!(doc.begin_stroke());
        doc.poke(&id, 1, 0, [0, 20, 0, 255]);
        assert!(doc.end_stroke());
        assert_eq!(doc.layer_pixel(&id, 0, 0).unwrap(), [0, 0, 0, 0]);
        assert!(doc.set_frame(0));
        assert_eq!(doc.layer_pixel(&id, 0, 0).unwrap(), [10, 0, 0, 255]);
        assert!(doc.undo().is_some());
        assert!(doc.set_frame(1));
        assert_eq!(doc.layer_pixel(&id, 0, 0).unwrap(), [10, 0, 0, 255]);
    }

    #[test]
    fn animation_round_trip_keeps_frame_count_and_cel() {
        let mut doc = Document::new_animation(4, 4, [255, 255, 255]).unwrap();
        let id = doc.active_id().to_string();
        doc.poke(&id, 2, 2, [1, 2, 3, 255]);
        doc.store_current_cel(1);
        assert!(doc.add_blank_frame());
        let blob = doc.export_state();
        assert_eq!(blob[4], 13);
        let mut other = Document::new(4, 4, [0, 0, 0, 255]).unwrap();
        other.import_state(&blob).unwrap();
        assert!(other.is_animation());
        assert_eq!(other.animation_state().unwrap().frame_count, 2);
        assert!(other.set_frame(0));
        let paint = other.layers().iter().find(|layer| layer.animated).unwrap().id.clone();
        assert_eq!(other.layer_pixel(&paint, 2, 2).unwrap(), [1, 2, 3, 255]);
    }

    /// Onion skin tints the earlier drawing and does not recolor empty paper.
    #[test]
    fn onion_preview_tints_the_previous_drawing_and_leaves_paper() {
        let mut doc = Document::new_animation(8, 8, [255, 255, 255]).unwrap();
        let id = doc.active_id().to_string();
        assert!(doc.begin_stroke());
        doc.poke(&id, 1, 1, [20, 0, 0, 255]);
        assert!(doc.end_stroke());
        assert!(doc.add_blank_frame());
        assert!(doc.begin_stroke());
        doc.poke(&id, 6, 6, [0, 0, 20, 255]);
        assert!(doc.end_stroke());
        let plain = doc.composite_frame(1);
        doc.set_onion_preview(true);
        let onion = doc.preview_bytes();
        let paper = ((0 * 8 + 0) * 4) as usize;
        let previous = ((1 * 8 + 1) * 4) as usize;
        let current = ((6 * 8 + 6) * 4) as usize;
        assert_eq!(&onion[paper..paper + 3], &plain[paper..paper + 3]);
        assert_ne!(&onion[previous..previous + 3], &plain[previous..previous + 3]);
        assert_eq!(&onion[current..current + 4], &plain[current..current + 4]);
    }

    /// A cel preview keeps one layer's pixel and drops the other layer and the paper.
    #[test]
    fn layer_frame_rgba_keeps_one_layer() {
        let mut doc = Document::new_animation(4, 4, [255, 255, 255]).unwrap();
        let lower = doc.active_id().to_string();
        doc.poke(&lower, 0, 0, [10, 0, 0, 255]);
        let upper = doc.add_layer("上");
        doc.poke(&upper, 1, 0, [0, 0, 20, 255]);
        let only_upper = doc.layer_frame_rgba(&upper, 0).unwrap();
        let only_lower = doc.layer_frame_rgba(&lower, 0).unwrap();
        let merged = doc.composite_frame(0);
        assert_eq!(&only_upper[0..4], &[0, 0, 0, 0]);
        assert_eq!(&only_upper[4..8], &[0, 0, 20, 255]);
        assert_eq!(&only_lower[0..4], &[10, 0, 0, 255]);
        assert_eq!(&only_lower[4..8], &[0, 0, 0, 0]);
        assert_ne!(&merged[0..4], &only_upper[0..4]);
        assert_eq!(&merged[4..8], &[0, 0, 20, 255]);
    }

    /// A stroke present reads one rectangle. That rectangle must keep the onion preview.
    #[test]
    fn onion_preview_rect_keeps_the_ghost_during_a_stroke() {
        let mut doc = Document::new_animation(8, 8, [255, 255, 255]).unwrap();
        let id = doc.active_id().to_string();
        assert!(doc.begin_stroke());
        doc.poke(&id, 1, 1, [20, 0, 0, 255]);
        assert!(doc.end_stroke());
        assert!(doc.add_blank_frame());
        doc.set_onion_preview(true);
        assert!(doc.begin_stroke());
        doc.poke(&id, 6, 6, [0, 0, 20, 255]);
        let full = doc.preview_bytes();
        let rect = doc.preview_rect(1, 1, 2, 2);
        let origin = ((1 * 8 + 1) * 4) as usize;
        assert_eq!(&rect[0..4], &full[origin..origin + 4]);
        let plain = doc.composite_rect(1, 1, 1, 1);
        assert_ne!(&rect[0..3], &plain[0..3]);
        assert!(doc.end_stroke());
    }

    #[test]
    fn still_snapshot_has_no_animation_block() {
        let doc = Document::new_painting(4, 4, [255, 255, 255]).unwrap();
        let blob = doc.export_state();
        let mut other = Document::new(4, 4, [0, 0, 0, 255]).unwrap();
        other.import_state(&blob).unwrap();
        assert!(!other.is_animation());
    }

    /// Converting a still painting keeps the picture and stores one frame.
    #[test]
    fn enabling_animation_keeps_pixels_and_one_frame() {
        let mut doc = Document::new_painting(4, 4, [255, 255, 255]).unwrap();
        let id = doc.active_id().to_string();
        doc.poke(&id, 1, 1, [9, 8, 7, 255]);
        let before = doc.composite_frame(0);
        assert!(doc.enable_animation());
        assert!(!doc.enable_animation());
        assert_eq!(doc.animation_state().unwrap().frame_count, 1);
        assert_eq!(doc.composite_frame(0), before);
        assert_eq!(doc.layer_pixel(&id, 1, 1).unwrap(), [9, 8, 7, 255]);
        assert!(doc.undo().is_some());
        assert!(!doc.is_animation());
        assert_eq!(doc.layer_pixel(&id, 1, 1).unwrap(), [9, 8, 7, 255]);
    }

    /// A v7 animation blob still opens after the v8 header grew.
    #[test]
    fn v7_animation_blob_still_imports() {
        let blob = V7_ANIMATION_BLOB;
        assert_eq!(blob[4], 7);
        let mut other = Document::new(4, 4, [0, 0, 0, 255]).unwrap();
        other.import_state(&blob).unwrap();
        let anim = other.animation_state().unwrap();
        assert_eq!(anim.frame_count, 2);
        assert_eq!(anim.play_mode, 1);
        assert_eq!(anim.onion_opacity, 70);
        assert!(!anim.onion_blend);
    }

    /// Moving a frame swaps that column with its neighbor and keeps the selection on the moved drawing.
    #[test]
    fn moving_a_frame_reorders_the_drawings_and_follows_the_selection() {
        let mut doc = Document::new_animation(4, 4, [255, 255, 255]).unwrap();
        let id = doc.active_id().to_string();
        paint_mark(&mut doc, &id, [10, 0, 0, 255]);
        assert!(doc.add_blank_frame());
        paint_mark(&mut doc, &id, [0, 20, 0, 255]);
        assert!(doc.add_blank_frame());
        paint_mark(&mut doc, &id, [0, 0, 30, 255]);
        assert!(doc.set_frame(1));
        assert!(doc.move_frame(-1));
        assert_eq!(doc.animation_state().unwrap().current, 0);
        assert_eq!(frame_mark(&mut doc, &id, 0), [0, 20, 0, 255]);
        assert_eq!(frame_mark(&mut doc, &id, 1), [10, 0, 0, 255]);
        assert_eq!(frame_mark(&mut doc, &id, 2), [0, 0, 30, 255]);
        assert!(doc.set_frame(0));
        assert!(doc.move_frame(1));
        assert_eq!(doc.animation_state().unwrap().current, 1);
        assert_eq!(frame_mark(&mut doc, &id, 0), [10, 0, 0, 255]);
        assert_eq!(frame_mark(&mut doc, &id, 1), [0, 20, 0, 255]);
        assert!(doc.set_frame(0));
        assert!(!doc.move_frame(-1));
        assert!(doc.set_frame(2));
        assert!(!doc.move_frame(1));
        assert!(doc.set_frame(1));
        assert!(doc.move_frame(-1));
        assert!(doc.undo().is_some());
        assert!(doc.set_frame(1));
        assert_eq!(doc.layer_pixel(&id, 0, 0).unwrap(), [0, 20, 0, 255]);
    }

    /// A held frame keeps its drawing after a neighbor moves past it.
    #[test]
    fn moving_past_a_hold_keeps_the_held_drawing() {
        let mut doc = Document::new_animation(4, 4, [255, 255, 255]).unwrap();
        let id = doc.active_id().to_string();
        paint_mark(&mut doc, &id, [10, 0, 0, 255]);
        assert!(doc.add_blank_frame());
        assert!(doc.add_blank_frame());
        paint_mark(&mut doc, &id, [0, 0, 30, 255]);
        assert!(doc.move_frame(-1));
        assert_eq!(frame_mark(&mut doc, &id, 0), [10, 0, 0, 255]);
        assert_eq!(frame_mark(&mut doc, &id, 1), [0, 0, 30, 255]);
        assert_eq!(frame_mark(&mut doc, &id, 2), [10, 0, 0, 255]);
    }

    /// Paints one pixel on the current frame.
    fn paint_mark(doc: &mut Document, id: &str, rgba: [u8; 4]) {
        assert!(doc.begin_stroke());
        doc.poke(id, 0, 0, rgba);
        assert!(doc.end_stroke());
    }

    /// Reads the mark pixel after selecting `frame`.
    fn frame_mark(doc: &mut Document, id: &str, frame: u32) -> [u8; 4] {
        assert!(doc.set_frame(frame));
        doc.layer_pixel(id, 0, 0).unwrap()
    }

    /// Lower onion opacity changes the tinted neighbor and leaves the current drawing.
    #[test]
    fn onion_opacity_changes_the_previous_drawing() {
        let mut doc = Document::new_animation(8, 8, [255, 255, 255]).unwrap();
        let id = doc.active_id().to_string();
        assert!(doc.begin_stroke());
        doc.poke(&id, 1, 1, [20, 0, 0, 255]);
        assert!(doc.end_stroke());
        assert!(doc.add_blank_frame());
        assert!(doc.begin_stroke());
        doc.poke(&id, 6, 6, [0, 0, 20, 255]);
        assert!(doc.end_stroke());
        doc.set_onion_preview(true);
        let strong = doc.preview_bytes();
        assert!(doc.set_onion_look(20, false));
        let weak = doc.preview_bytes();
        let previous = ((1 * 8 + 1) * 4) as usize;
        let current = ((6 * 8 + 6) * 4) as usize;
        assert_ne!(&strong[previous..previous + 3], &weak[previous..previous + 3]);
        assert_eq!(&strong[current..current + 4], &weak[current..current + 4]);
    }

    #[test]
    fn reference_audio_undo_redo_and_hcpd_round_trip() {
        let mut doc = Document::new_animation(8, 8, [255, 255, 255]).unwrap();
        assert!(doc.animation_state().unwrap().audio.is_none());

        let meta = ReferenceAudioMeta {
            asset_id: "track-01".to_string(),
            file_name: "bgm.mp3".to_string(),
            mime_type: "audio/mpeg".to_string(),
            duration_ms: 45_200,
            offset_ms: -1_500,
            volume: 0.8,
            muted: false,
        };
        assert!(doc.set_reference_audio(meta.clone()));
        assert_eq!(doc.animation_state().unwrap().audio.as_ref(), Some(&meta));

        assert!(doc.update_reference_audio(Some(250), Some(0.5), Some(true)));
        let updated = doc.animation_state().unwrap().audio.as_ref().unwrap();
        assert_eq!(updated.offset_ms, 250);
        assert!((updated.volume - 0.5).abs() < 1e-6);
        assert!(updated.muted);

        // Persist and reload HCPD v10 (including undo stack).
        let blob = doc.export_state();
        let mut loaded = Document::new(8, 8, [0, 0, 0, 255]).unwrap();
        loaded.import_state(&blob).unwrap();
        let loaded_audio = loaded.animation_state().unwrap().audio.as_ref().unwrap();
        assert_eq!(loaded_audio.asset_id, "track-01");
        assert_eq!(loaded_audio.offset_ms, 250);
        assert!(loaded_audio.muted);

        // Undo update -> restores initial meta; undo set -> removes audio.
        assert!(loaded.undo().is_some());
        assert_eq!(loaded.animation_state().unwrap().audio.as_ref(), Some(&meta));
        assert!(loaded.undo().is_some());
        assert!(loaded.animation_state().unwrap().audio.is_none());
        assert!(loaded.redo().is_some());
        assert_eq!(loaded.animation_state().unwrap().audio.as_ref(), Some(&meta));

        // Clear audio and verify undo restores it.
        assert!(loaded.clear_reference_audio());
        assert!(loaded.animation_state().unwrap().audio.is_none());
        assert!(loaded.undo().is_some());
        assert_eq!(loaded.animation_state().unwrap().audio.as_ref(), Some(&meta));

        // Legacy v7 animation blob still loads cleanly with audio = None.
        let mut v7 = Document::new(4, 4, [0, 0, 0, 255]).unwrap();
        v7.import_state(V7_ANIMATION_BLOB).unwrap();
        assert!(v7.animation_state().unwrap().audio.is_none());
        assert!(v7.animation_state().unwrap().markers.is_empty());
        assert!(v7.animation_state().unwrap().tags.is_empty());
    }

    #[test]
    fn markers_tags_shift_undo_persist_and_transparent_export() {
        let mut doc = Document::new_animation(4, 4, [255, 255, 255]).unwrap();
        let paint_id = doc.active_id().to_string();
        doc.poke(&paint_id, 1, 1, [200, 10, 20, 255]);
        doc.store_current_cel(1);
        assert!(doc.add_blank_frame());
        assert!(doc.add_blank_frame());
        // 3 frames: 0, 1, 2
        let m1 = doc.set_marker(None, 2, "副歌".into(), Some("accent".into())).unwrap();
        let t1 = doc.set_tag(None, "主歌".into(), 1, 2, Some("blue".into())).unwrap();
        assert!(doc.set_play_range(0, 0, Some(t1.clone())));
        assert_eq!(doc.animation_state().unwrap().play_start, 1);
        assert_eq!(doc.animation_state().unwrap().play_end, 2);

        // Insert frame after frame 0 -> inserts at 1; marker@2 -> 3, tag 1..=2 -> 2..=3.
        assert!(doc.set_frame(0));
        assert!(doc.add_blank_frame());
        assert_eq!(doc.animation_state().unwrap().markers[0].frame, 3);
        assert_eq!(doc.animation_state().unwrap().tags[0].start_frame, 2);
        assert_eq!(doc.animation_state().unwrap().tags[0].end_frame, 3);

        // Persist and reload HCPD v11.
        let blob = doc.export_state();
        let mut loaded = Document::new(4, 4, [0, 0, 0, 255]).unwrap();
        loaded.import_state(&blob).unwrap();
        let anim = loaded.animation_state().unwrap();
        assert_eq!(anim.markers.len(), 1);
        assert_eq!(anim.markers[0].id, m1);
        assert_eq!(anim.markers[0].label, "副歌");
        assert_eq!(anim.tags.len(), 1);
        assert_eq!(anim.tags[0].id, t1);
        assert_eq!(anim.active_tag_id.as_deref(), Some(t1.as_str()));

        // Undo frame insert restores marker@2 and tag 1..=2.
        assert!(loaded.undo().is_some());
        assert_eq!(loaded.animation_state().unwrap().markers[0].frame, 2);
        assert_eq!(loaded.animation_state().unwrap().tags[0].start_frame, 1);

        // Transparent composite keeps painted pixel and leaves unpainted pixels alpha = 0.
        let rgba = loaded.composite_frame_transparent(0);
        let painted = ((1 * 4 + 1) * 4) as usize;
        assert_eq!(&rgba[painted..painted + 4], &[200, 10, 20, 255]);
        assert_eq!(&rgba[0..4], &[0, 0, 0, 0]);
    }

    #[test]
    fn linked_cels_sync_edits_dedup_on_disk_and_guide_layer_skips_export() {
        let mut doc = Document::new_animation(8, 8, [255, 255, 255]).unwrap();
        let paint_id = doc.active_id().to_string();
        doc.poke(&paint_id, 1, 1, [220, 40, 40, 255]);
        doc.store_current_cel(1);
        for _ in 0..7 {
            assert!(doc.add_blank_frame());
        }
        // Link frames 2, 4, 6 to frame 0.
        assert!(doc.link_cel(&paint_id, 0, 2));
        assert!(doc.link_cel(&paint_id, 0, 4));
        assert!(doc.link_cel(&paint_id, 0, 6));
        assert!(doc.cel_link_group(&paint_id, 0).is_some());
        assert_eq!(doc.cel_link_group(&paint_id, 0), doc.cel_link_group(&paint_id, 4));

        // Editing frame 0 updates linked frame 4 immediately.
        assert!(doc.set_frame(0));
        doc.poke(&paint_id, 2, 2, [10, 200, 30, 255]);
        doc.store_current_cel(1);
        assert!(doc.set_frame(4));
        assert_eq!(doc.layer_pixel(&paint_id, 2, 2).unwrap(), [10, 200, 30, 255]);

        // Unlinking frame 4 isolates future edits.
        assert!(doc.unlink_cel(&paint_id, 4));
        assert!(doc.cel_link_group(&paint_id, 4).is_none());
        doc.poke(&paint_id, 3, 3, [0, 0, 250, 255]);
        doc.store_current_cel(1);
        assert!(doc.set_frame(0));
        assert_eq!(doc.layer_pixel(&paint_id, 3, 3).unwrap(), [0, 0, 0, 0]);

        // Add a guide layer excluded from export.
        let guide_id = doc.add_layer("参考线稿");
        doc.poke(&guide_id, 5, 5, [5, 6, 7, 255]);
        doc.store_current_cel(2);
        assert!(doc.set_exclude_from_export(&guide_id, true));

        // Canvas display includes guide layer; export skips it.
        let px_idx = ((5 * 8 + 5) * 4) as usize;
        let display = doc.composite_frame(0);
        assert_eq!(&display[px_idx..px_idx + 4], &[5, 6, 7, 255]);
        let exported = doc.composite_frame_for_export(0, false);
        assert_eq!(&exported[px_idx..px_idx + 4], &[255, 255, 255, 255]);

        // Persist and reload HCPD v12: linked group & exclude_from_export survive.
        let blob = doc.export_state();
        let mut loaded = Document::new(8, 8, [0, 0, 0, 255]).unwrap();
        loaded.import_state(&blob).unwrap();
        assert_eq!(loaded.cel_link_group(&paint_id, 0), loaded.cel_link_group(&paint_id, 2));
        assert!(loaded.layers().iter().find(|l| l.id == guide_id).unwrap().exclude_from_export);
    }

    /// HCPD v7 animation snapshot: 4×4, two frames, written before the v8 header fields.
    const V7_ANIMATION_BLOB: &[u8] = &[
        0x48, 0x43, 0x50, 0x44, 0x07, 0x04, 0x00, 0x00, 0x00, 0x04, 0x00, 0x00, 0x00, 0xff, 0xff, 0xff,
        0x00, 0x01, 0x00, 0x00, 0x00, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x02, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00, 0x02, 0x00,
        0x6c, 0x31, 0x08, 0x00, 0xe5, 0x9b, 0xbe, 0xe5, 0xb1, 0x82, 0x20, 0x31, 0x00, 0x00, 0x01, 0x00,
        0x00, 0x80, 0x3f, 0x00, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
        0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
        0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
        0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
        0xff, 0xff, 0xff, 0xff, 0xff, 0x00, 0x02, 0x00, 0x6c, 0x32, 0x08, 0x00, 0xe5, 0x9b, 0xbe, 0xe5,
        0xb1, 0x82, 0x20, 0x32, 0x00, 0x00, 0x01, 0x00, 0x00, 0x80, 0x3f, 0x00, 0x00, 0x00, 0x00, 0x01,
        0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x09, 0x00, 0xe7, 0xa9,
        0xba, 0xe7, 0x99, 0xbd, 0xe5, 0xb8, 0xa7, 0x01, 0x00, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00, 0x02,
        0x00, 0x6c, 0x31, 0x08, 0x00, 0xe5, 0x9b, 0xbe, 0xe5, 0xb1, 0x82, 0x20, 0x31, 0x00, 0x00, 0x01,
        0x00, 0x00, 0x80, 0x3f, 0x00, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x02, 0x00, 0x6c, 0x32, 0x08,
        0x00, 0xe5, 0x9b, 0xbe, 0xe5, 0xb1, 0x82, 0x20, 0x32, 0x00, 0x00, 0x01, 0x00, 0x00, 0x80, 0x3f,
        0x00, 0x00, 0x00, 0x01, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x0c, 0x00, 0x00, 0x00,
        0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x01, 0xdc, 0x40, 0x40, 0x40, 0xb4,
        0x60, 0x02, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x01, 0x01, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x40, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x02, 0x00,
        0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x0c, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x01,
        0x00, 0x00, 0x00, 0x01, 0x01, 0xdc, 0x40, 0x40, 0x40, 0xb4, 0x60, 0x02, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x40,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00,
    ];
}
