//! Loads the default `.myb` and maps UI diameter / color / eraser onto hokusai.

use hokusai::color::rgb_to_hsv;
use hokusai::{Brush, BrushSetting};

const PEN_MYB: &str = include_str!("../brushes/classic/pen.myb");

/// Parses the embedded classic/pen preset (slow_tracking forced to 0).
pub fn load_default_brush() -> Brush {
    hokusai::myb::from_str(PEN_MYB).expect("embedded classic/pen.myb must parse")
}

/// Applies the shell's diameter, straight RGB, and eraser flag to brush bases.
pub fn apply_stroke_style(brush: &mut Brush, diameter: f32, color: [u8; 4], erase: bool) {
    let radius = (diameter.max(1.0) * 0.5).max(0.5);
    brush.get_mut(BrushSetting::Radius).base_value = radius.log2();
    let hsv = rgb_to_hsv(
        color[0] as f32 / 255.0,
        color[1] as f32 / 255.0,
        color[2] as f32 / 255.0,
    );
    brush.get_mut(BrushSetting::ColorH).base_value = hsv.h;
    brush.get_mut(BrushSetting::ColorS).base_value = hsv.s;
    brush.get_mut(BrushSetting::ColorV).base_value = hsv.v;
    brush.get_mut(BrushSetting::Eraser).base_value = if erase { 1.0 } else { 0.0 };
}
