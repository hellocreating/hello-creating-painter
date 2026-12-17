// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Seven-platform brush feel pipeline: decoupled position stabilization,
//! independent pressure smoothing, and start/end stroke taper.
//!
//! All coordinates are in document pixels so feel parameters behave identically
//! across Web, desktop, iOS, Android, and HarmonyOS regardless of DPI or zoom.
//! Every time constant uses real `dtime` so 60 Hz, 120 Hz, and 240 Hz input
//! streams produce matching curves without high-rate corner drift.

/// User- and preset-configurable stroke feel knobs (all normalized 0..=1).
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct FeelConfig {
    /// Position stabilization strength (`0.0` = raw tracking, `1.0` = strong inking).
    pub pos_smoothing: f32,
    /// Independent pressure smoothing (`0.0` = raw pressure; never blunts Begin/End).
    pub pressure_smoothing: f32,
    /// Start-of-stroke tip taper (`0.0` = off; bypassed on stationary tap dots).
    pub start_taper: f32,
    /// End-of-stroke flick taper (`0.0` = off; stationary stops never add tails).
    pub end_taper: f32,
}

impl FeelConfig {
    /// Clamps every knob into `0.0..=1.0` and rejects NaNs.
    pub fn sanitized(self) -> Self {
        let clamp = |v: f32| if v.is_finite() { v.clamp(0.0, 1.0) } else { 0.0 };
        Self {
            pos_smoothing: clamp(self.pos_smoothing),
            pressure_smoothing: clamp(self.pressure_smoothing),
            start_taper: clamp(self.start_taper),
            end_taper: clamp(self.end_taper),
        }
    }
}

/// One filtered sample in document pixels ready for hokusai `stroke_to`.
#[derive(Clone, Copy, Debug)]
pub struct FilteredPoint {
    pub x: f32,
    pub y: f32,
    pub pressure: f32,
    pub dtime: f64,
}

/// Per-stroke stateful filter owned by `Session`.
#[derive(Clone, Debug)]
pub struct StrokeFeel {
    config: FeelConfig,
    active: bool,
    raw_x: f32,
    raw_y: f32,
    smooth_x: f32,
    smooth_y: f32,
    /// Smoothed pointer velocity in document pixels per second (for corners + end taper).
    vx: f32,
    vy: f32,
    /// Total arc length travelled since `begin`, in document pixels.
    travel: f32,
    /// Smoothed pressure (before start-taper envelope).
    smooth_p: f32,
    /// Initial pressure recorded on `begin` (used for stationary tap-to-dot).
    begin_p: f32,
    begin_x: f32,
    begin_y: f32,
}

impl Default for StrokeFeel {
    fn default() -> Self {
        Self::new(FeelConfig::default())
    }
}

impl StrokeFeel {
    pub fn new(config: FeelConfig) -> Self {
        Self {
            config: config.sanitized(),
            active: false,
            raw_x: 0.0,
            raw_y: 0.0,
            smooth_x: 0.0,
            smooth_y: 0.0,
            vx: 0.0,
            vy: 0.0,
            travel: 0.0,
            smooth_p: 0.5,
            begin_p: 0.5,
            begin_x: 0.0,
            begin_y: 0.0,
        }
    }

    pub fn config(&self) -> FeelConfig {
        self.config
    }

    pub fn set_config(&mut self, config: FeelConfig) {
        self.config = config.sanitized();
    }

    pub fn reset(&mut self) {
        self.active = false;
        self.vx = 0.0;
        self.vy = 0.0;
        self.travel = 0.0;
    }

    /// Initial touch-down point and pressure, used for tap-to-dot fallback.
    pub fn tap_origin(&self) -> (f32, f32, f32) {
        (self.begin_x, self.begin_y, self.begin_p)
    }

    /// Seeds state on `Phase::Begin`. Never lags the initial touch-down coordinate.
    pub fn begin(&mut self, x: f32, y: f32, pressure: f32, dtime: f64) -> FilteredPoint {
        let p = pressure.clamp(0.0, 1.0);
        self.active = true;
        self.raw_x = x;
        self.raw_y = y;
        self.smooth_x = x;
        self.smooth_y = y;
        self.begin_x = x;
        self.begin_y = y;
        self.vx = 0.0;
        self.vy = 0.0;
        self.travel = 0.0;
        self.smooth_p = p;
        self.begin_p = p;
        let out_p = if self.config.start_taper > 0.01 {
            (p * 0.22).max(0.02)
        } else {
            p
        };
        FilteredPoint {
            x,
            y,
            pressure: out_p,
            dtime,
        }
    }

    /// Advances position stabilization, independent pressure smoothing, and start taper.
    pub fn move_to(
        &mut self,
        x: f32,
        y: f32,
        pressure: f32,
        diameter: f32,
        dtime: f64,
    ) -> FilteredPoint {
        let p = pressure.clamp(0.0, 1.0);
        if !self.active {
            return self.begin(x, y, p, dtime);
        }
        let dt = (dtime as f32).clamp(0.0005, 0.05);

        // 1. Time-normalized position stabilization with corner preservation.
        let (nx, ny) = if self.config.pos_smoothing <= 0.001 {
            (x, y)
        } else {
            let s = self.config.pos_smoothing;
            let tau = 0.004 + 0.075 * s * s;
            let mut alpha = 1.0 - (-dt / tau).exp();
            // Boost tracking when the user makes a sharp intentional turn (> ~56°)
            // so corners stay crisp instead of rounding off into a rope.
            let in_dx = x - self.raw_x;
            let in_dy = y - self.raw_y;
            let in_len = in_dx.hypot(in_dy);
            let cur_speed = self.vx.hypot(self.vy);
            if in_len > 0.25 && cur_speed > 15.0 {
                let cos_turn = (in_dx * self.vx + in_dy * self.vy) / (in_len * cur_speed);
                if cos_turn < 0.55 {
                    alpha = (alpha + 0.55 * (0.55 - cos_turn)).min(1.0);
                }
            }
            (
                self.smooth_x + (x - self.smooth_x) * alpha,
                self.smooth_y + (y - self.smooth_y) * alpha,
            )
        };

        let step_dx = nx - self.smooth_x;
        let step_dy = ny - self.smooth_y;
        let step_dist = step_dx.hypot(step_dy);
        self.travel += step_dist;

        // Smoothed exit velocity (τ = 25 ms) for corner detection and end taper.
        let v_alpha = 1.0 - (-dt / 0.025).exp();
        let inst_vx = step_dx / dt;
        let inst_vy = step_dy / dt;
        self.vx += (inst_vx - self.vx) * v_alpha;
        self.vy += (inst_vy - self.vy) * v_alpha;

        self.smooth_x = nx;
        self.smooth_y = ny;
        self.raw_x = x;
        self.raw_y = y;

        // 2. Independent pressure smoothing (decoupled from position).
        // When pressure drops sharply (pen lift), relax τ by 3× so end taper stays crisp.
        if self.config.pressure_smoothing <= 0.001 {
            self.smooth_p = p;
        } else {
            let sp = self.config.pressure_smoothing;
            let base_tau = 0.004 + 0.055 * sp * sp;
            let tau_p = if p < self.smooth_p - 0.08 {
                base_tau * 0.33
            } else {
                base_tau
            };
            let alpha_p = 1.0 - (-dt / tau_p).exp();
            self.smooth_p += (p - self.smooth_p) * alpha_p;
        }

        // 3. Optional start-of-stroke taper envelope over the initial arc length.
        let out_p = if self.config.start_taper > 0.01 {
            let l_start = (diameter.max(2.0) * self.config.start_taper * 2.5).max(1.0);
            let u = (self.travel / l_start).clamp(0.0, 1.0);
            let smoothstep = u * u * (3.0 - 2.0 * u);
            let env = 0.22 + 0.78 * smoothstep;
            (self.smooth_p * env).clamp(0.0, 1.0)
        } else {
            self.smooth_p
        };

        FilteredPoint {
            x: nx,
            y: ny,
            pressure: out_p,
            dtime,
        }
    }

    /// Generates catch-up steps to the true pen-up coordinate plus optional end taper.
    pub fn finish_steps(
        &mut self,
        end_x: f32,
        end_y: f32,
        end_pressure: f32,
        diameter: f32,
        dtime: f64,
    ) -> Vec<FilteredPoint> {
        let mut steps = Vec::new();
        let end_p = end_pressure.clamp(0.0, 1.0);
        if !self.active {
            return steps;
        }

        let start_x = self.smooth_x;
        let start_y = self.smooth_y;
        let start_p = self.smooth_p;
        let lag = (end_x - start_x).hypot(end_y - start_y);
        let base_dt = dtime.clamp(0.001, 0.032);

        // 1. Catch up remaining stabilizer lag cleanly to the real pen-up point.
        if self.config.pos_smoothing > 0.001 && lag > 0.5 {
            let count = ((lag / (diameter.max(4.0) * 0.35)).ceil() as usize).clamp(2, 5);
            let sub_dt = (base_dt / count as f64).max(0.002);
            for i in 1..=count {
                let t = i as f32 / count as f32;
                let px = start_x + (end_x - start_x) * t;
                let py = start_y + (end_y - start_y) * t;
                let pp = start_p + (end_p - start_p) * t;
                steps.push(FilteredPoint {
                    x: px,
                    y: py,
                    pressure: pp,
                    dtime: sub_dt,
                });
            }
            self.smooth_x = end_x;
            self.smooth_y = end_y;
            self.travel += lag;
        } else {
            steps.push(FilteredPoint {
                x: end_x,
                y: end_y,
                pressure: end_p,
                dtime: base_dt,
            });
            self.smooth_x = end_x;
            self.smooth_y = end_y;
            self.travel += lag;
        }

        // 2. Optional velocity-driven end taper tail (only on genuine flicks, never stationary dots).
        if self.config.end_taper > 0.01 {
            let speed = self.vx.hypot(self.vy);
            let min_travel = diameter.max(4.0) * 0.5;
            if self.travel > min_travel && speed > 60.0 {
                let ux = self.vx / speed;
                let uy = self.vy / speed;
                let max_tail = diameter.max(2.0) * self.config.end_taper * 3.0;
                let tail_len = (speed * 0.022 * self.config.end_taper).min(max_tail);
                if tail_len >= 1.5 {
                    let tail_start_p = end_p.max(start_p * 0.72).clamp(0.05, 1.0);
                    let tail_steps = 5usize;
                    let tail_dt = ((tail_len / speed) as f64 / tail_steps as f64).clamp(0.001, 0.008);
                    for i in 1..=tail_steps {
                        let t = i as f32 / tail_steps as f32;
                        let dist = tail_len * t;
                        let fade = (1.0 - t).powf(1.6);
                        let p = (tail_start_p * fade).max(0.015);
                        steps.push(FilteredPoint {
                            x: end_x + ux * dist,
                            y: end_y + uy * dist,
                            pressure: p,
                            dtime: tail_dt,
                        });
                    }
                }
            }
        }

        self.active = false;
        steps
    }
}
