// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Seven-platform dry/wet ink medium physics model.
//!
//! Models two physical ink regimes along a single continuous axis `wetness` in `-1.0..=1.0`:
//! - **Dry ink (`wetness < 0`)**: progressive ink depletion along stroke travel & speed
//!   combined with a high-contrast paper-valley cutoff (`dry_cutoff`) for authentic
//!   flying-white (飞白) and dry-brush tooth.
//! - **Wet ink (`wetness > 0`)**: slow-stroke pigment pooling, underlying color pick-up
//!   (smudge boost), and outer-edge watercolor/wet-rim pigment deposition (`wet_edge`).
//! - **Neutral (`wetness == 0`)**: exact identity pass-through with zero runtime overhead.

/// Per-sample medium modulation applied to the active brush dab and surface.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct MediumSample {
    /// Paper-valley hard cutoff in `0.0..=0.80` (`0.0` = off; higher = stronger flying-white).
    pub dry_cutoff: f32,
    /// Multiplicative ink-density factor from ink depletion (dry) or pooling (wet).
    pub ink_gain: f32,
    /// Outer-rim wet-edge darkening strength in `0.0..=1.0` (`0.0` = off).
    pub wet_edge: f32,
    /// Additional smudge pick-up in `0.0..=0.55` for wet mixing.
    pub smudge_boost: f32,
}

impl Default for MediumSample {
    fn default() -> Self {
        Self {
            dry_cutoff: 0.0,
            ink_gain: 1.0,
            wet_edge: 0.0,
            smudge_boost: 0.0,
        }
    }
}

/// Stateful per-stroke ink medium tracker owned by `Session`.
#[derive(Clone, Debug)]
pub struct StrokeMediumState {
    wetness: f32,
    active: bool,
    last_x: f32,
    last_y: f32,
    /// Remaining ink load in `0.0..=1.0` (depletes during dry strokes).
    charge: f32,
    /// Cumulative stroke distance in document pixels.
    travel_px: f32,
}

impl Default for StrokeMediumState {
    fn default() -> Self {
        Self {
            wetness: 0.0,
            active: false,
            last_x: 0.0,
            last_y: 0.0,
            charge: 1.0,
            travel_px: 0.0,
        }
    }
}

impl StrokeMediumState {
    /// Resets per-stroke state when a stroke ends or cancels.
    pub fn reset(&mut self) {
        self.active = false;
        self.charge = 1.0;
        self.travel_px = 0.0;
    }

    /// Seeds state on `Phase::Begin` with the effective `wetness` (`-1.0..=1.0`).
    pub fn begin(&mut self, wetness: f32, x_px: f32, y_px: f32, diameter: f32) -> MediumSample {
        let w = if wetness.is_finite() {
            wetness.clamp(-1.0, 1.0)
        } else {
            0.0
        };
        self.wetness = w;
        self.active = true;
        self.last_x = x_px;
        self.last_y = y_px;
        self.charge = 1.0;
        self.travel_px = 0.0;
        self.sample_now(0.0, 0.5, diameter)
    }

    /// Advances ink depletion (dry) or pooling (wet) for one `Phase::Move` step.
    pub fn move_to(
        &mut self,
        x_px: f32,
        y_px: f32,
        pressure: f32,
        diameter: f32,
        dtime: f64,
    ) -> MediumSample {
        if !self.active {
            return self.begin(self.wetness, x_px, y_px, diameter);
        }
        let dx = x_px - self.last_x;
        let dy = y_px - self.last_y;
        let step_dist = dx.hypot(dy);
        self.last_x = x_px;
        self.last_y = y_px;
        self.travel_px += step_dist;
        let dt = (dtime as f32).clamp(0.001, 0.05);
        let speed = step_dist / dt;

        if self.wetness < -0.01 {
            let dryness = -self.wetness;
            // Longer strokes and faster sweeps deplete dry ink faster; heavy pressure
            // squeezes slightly more pigment from the bristle reservoir.
            let ref_len = (diameter.max(4.0) * 18.0).max(90.0);
            let speed_factor = 1.0 + (speed / 420.0).min(2.2);
            let pressure_relief = 1.0 - (pressure.clamp(0.0, 1.0) * 0.35);
            let drain = (step_dist / ref_len) * dryness * speed_factor * pressure_relief;
            self.charge = (self.charge - drain).clamp(0.16, 1.0);
        }
        self.sample_now(speed, pressure, diameter)
    }

    /// Evaluates current dry/wet modulation values without advancing travel.
    fn sample_now(&self, speed_px_s: f32, pressure: f32, diameter: f32) -> MediumSample {
        if self.wetness.abs() <= 0.01 {
            return MediumSample::default();
        }
        if self.wetness < 0.0 {
            let dryness = -self.wetness;
            // Attenuate dry cutoff on tiny diameters (< 5 px) so fine lines stay legible.
            let size_guard = ((diameter - 1.5) / 3.5).clamp(0.2, 1.0);
            let depletion = 1.0 - self.charge;
            let raw_cutoff = dryness * (0.34 + 0.44 * depletion) * size_guard;
            // Firm pressure slightly lowers the cutoff so pressing hard fills more paper tooth.
            let p_relief = pressure.clamp(0.0, 1.0) * 0.14;
            let dry_cutoff = (raw_cutoff - p_relief).clamp(0.0, 0.78);
            let ink_gain = (1.0 - dryness * depletion * 0.58).clamp(0.32, 1.0);
            return MediumSample {
                dry_cutoff,
                ink_gain,
                wet_edge: 0.0,
                smudge_boost: 0.0,
            };
        }
        let wet = self.wetness;
        // Slow strokes pool extra pigment; brisk strokes stay lighter and translucent.
        let slowness = (1.0 - (speed_px_s / 320.0).clamp(0.0, 1.0)).powi(2);
        let ink_gain = 1.0 + wet * slowness * 0.22;
        MediumSample {
            dry_cutoff: 0.0,
            ink_gain,
            wet_edge: (wet * 0.88).clamp(0.0, 1.0),
            smudge_boost: (wet * 0.16).clamp(0.0, 0.25),
        }
    }
}
