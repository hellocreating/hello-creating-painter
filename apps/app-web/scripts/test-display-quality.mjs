// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

// Assertions for canvas display quality policy. Run: node apps/app-web/scripts/test-display-quality.mjs
import assert from "node:assert/strict";
import {
  clampDprToBudget,
  computeRenderDpr,
  pickSmoothing,
  wantsScreenPresenter,
} from "../src/canvas/display-quality.ts";

// DPR tier: capped at 3, low-end capped at 2, never below 1.
assert.equal(computeRenderDpr({ devicePixelRatio: 1 }), 1);
assert.equal(computeRenderDpr({ devicePixelRatio: 2, hardwareConcurrency: 8, deviceMemory: 8 }), 2);
assert.equal(computeRenderDpr({ devicePixelRatio: 3, hardwareConcurrency: 8, deviceMemory: 8 }), 3);
assert.equal(computeRenderDpr({ devicePixelRatio: 4, hardwareConcurrency: 8 }), 3);
assert.equal(computeRenderDpr({ devicePixelRatio: 3, hardwareConcurrency: 4 }), 2);
assert.equal(computeRenderDpr({ devicePixelRatio: 3, deviceMemory: 4 }), 2);
assert.equal(computeRenderDpr({ devicePixelRatio: 0.5 }), 1);

// Pixel budget: iPad 1180×820 @2 stays 2; a huge 3x stage is lowered.
assert.equal(clampDprToBudget(2, 1180, 820), 2);
assert.ok(clampDprToBudget(3, 2560, 1440) < 3);
assert.ok(2560 * 1440 * clampDprToBudget(3, 2560, 1440) ** 2 <= 8_300_001);

// Sampling.
assert.deepEqual(pickSmoothing("auto", 1.25, 2), { enabled: true, quality: "high" });
assert.deepEqual(pickSmoothing("auto", 2, 2), { enabled: false, quality: "low" });
assert.deepEqual(pickSmoothing("smooth", 8, 2), { enabled: true, quality: "high" });
assert.deepEqual(pickSmoothing("sharp", 1.25, 2), { enabled: false, quality: "low" });
assert.deepEqual(pickSmoothing("sharp", 0.3, 2), { enabled: true, quality: "high" });

// Presenter hysteresis: iPad fit (≈0.5 × 2 = 1) stays CSS; 125% enters; exits at ≤1.
assert.equal(wantsScreenPresenter(0.5, 2, false), false);
assert.equal(wantsScreenPresenter(1.25, 2, false), true);
assert.equal(wantsScreenPresenter(0.51, 2, true), true);
assert.equal(wantsScreenPresenter(0.5, 2, true), false);

console.log("display-quality: all assertions passed");
