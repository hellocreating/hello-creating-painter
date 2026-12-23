<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<!--
  Vue port of color-picker-surface.ts: HSV / wheel / RGB / HSL controls.
  Reads the active color and picker mode from a color host, and routes
  live picks and commits through host.actions.color. The board bridge is one
  host; settings can pass another so the two never share paint color.
  Two layouts: `artistic` (square shade field with history strip and channel
  bars, used on dock + phone sheet) and `plain` (stacked, popup palette).
-->
<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from "vue";
import {
  clamp,
  hexToRgb,
  hslToRgb,
  hsvToRgb,
  rgbToHex,
  rgbToHsl,
  rgbToHsv,
  snapPercent,
  snapUnit,
  type Hsv,
} from "./color-math";
import type { ColorPickerHost } from "./color-picker-host";
import type { ColorPickerMode, PopupPickerShape } from "./color-settings";
import { iconHtml } from "../icons";
import { bindNumericKeypad } from "../ui/numeric-keypad";

/** Modes the surface can show, including the popup-only HSV triangle. */
type DisplayMode = ColorPickerMode | "triangle";

const props = withDefaults(
  defineProps<{
    bridge: ColorPickerHost;
    compact?: boolean;
    layout?: "artistic" | "plain";
    /**
     * When set (radial popup), forces square→HSV / circle→wheel / triangle
     * and ignores the dock picker mode so the center never falls back to RGB sliders.
     */
    popupShape?: PopupPickerShape | null;
  }>(),
  { compact: false, layout: "plain", popupShape: null },
);

const mode = computed<DisplayMode>(() => {
  const shape = props.popupShape;
  if (shape === "square") return "hsv";
  if (shape === "circle") return "wheel";
  if (shape === "triangle") return "triangle";
  return props.bridge.ui.pickerMode;
});
const color = computed(() => props.bridge.ui.colorPair.activeColor);
const swatches = computed(() => props.bridge.ui.recentColors);
/** Artistic square layout covers HSV plus the RGB/HSL channel variants. */
const isArtistic = computed(
  () =>
    props.layout === "artistic" &&
    (mode.value === "hsv" || mode.value === "rgb" || mode.value === "hsl"),
);

/** Working HSV kept between edits so hue survives pure black/white picks. */
const hsv = ref<Hsv>({ h: 0, s: 0, v: 0 });
/** Last settled color; the revert button returns here. */
const committed = ref("#111827");

/**
 * External color change (eyedropper, slot switch, recent pick): re-derive.
 * The skip test compares against what our own HSV already represents, so own
 * drag echoes are ignored (keeping fractional h/s) while a re-picked hex that
 * our HSV no longer matches — e.g. after white/zero-sat degraded it — still
 * re-derives.
 */
watch(
  color,
  (hex) => {
    if (!/^#[0-9a-f]{6}$/.test(hex)) return;
    committed.value = hex;
    if (hex === hsvToRgb(hsv.value.h, hsv.value.s, hsv.value.v)) return;
    const rgb = hexToRgb(hex);
    hsv.value = rgbToHsv(rgb.r, rgb.g, rgb.b);
  },
  { immediate: true },
);

/** Emits a live pick through the bridge; the pair state feeds it back. */
function emitPick(hex: string): void {
  props.bridge.actions.color?.pick(hex);
}

/** Settles the current color: remembers it for revert and pushes recents. */
function noteCommit(): void {
  committed.value = color.value;
  props.bridge.actions.color?.commit(committed.value);
}

function setHsv(h: number, s: number, v: number): void {
  hsv.value = { h, s, v };
  emitPick(hsvToRgb(h, s, v));
}

function setHex(hex: string): void {
  const rgb = hexToRgb(hex);
  hsv.value = rgbToHsv(rgb.r, rgb.g, rgb.b);
  emitPick(hex);
}

/**
 * Shared pointer-capture drag for the hue bar, the SV square, and the wheel.
 * Touch/pen waits for a short movement gate so a vertical swipe can scroll a
 * parent sheet (mobile palette) instead of always stealing the gesture.
 * Commits once when the pointer releases after a real colour drag or tap.
 */
function useDrag(
  pick: (e: PointerEvent, el: HTMLElement) => void,
  opts: { axis?: "x" | "xy" } = {},
) {
  const axis = opts.axis ?? "xy";
  const GATE = 8;
  let dirty = false;
  let phase: "idle" | "pending" | "dragging" | "scrolling" = "idle";
  let startX = 0;
  let startY = 0;
  let startScroll = 0;
  let host: HTMLElement | null = null;
  let sheet: HTMLElement | null = null;

  /** Starts a colour drag and locks the pointer to the control. */
  function engage(e: PointerEvent): void {
    if (!host) return;
    phase = "dragging";
    e.preventDefault();
    e.stopPropagation();
    host.setPointerCapture(e.pointerId);
    pick(e, host);
    dirty = true;
  }

  const down = (e: PointerEvent) => {
    host = e.currentTarget as HTMLElement;
    startX = e.clientX;
    startY = e.clientY;
    dirty = false;
    sheet = host.closest(".mobile-palette-sheet");
    startScroll = sheet?.scrollTop ?? 0;
    // Desktop mouse keeps the old immediate grab; touch/pen may be a sheet scroll.
    if (e.pointerType === "mouse") {
      engage(e);
      return;
    }
    phase = "pending";
  };

  const move = (e: PointerEvent) => {
    if (!host || phase === "idle") return;
    if (phase === "pending") {
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (Math.hypot(dx, dy) < GATE) return;
      const vertical = Math.abs(dy) > Math.abs(dx);
      const canScroll = !!sheet && sheet.scrollHeight > sheet.clientHeight + 1;
      // 1D hue: vertical swipe scrolls. 2D SV: strong vertical swipe scrolls too.
      const preferScroll =
        canScroll &&
        ((axis === "x" && vertical) ||
          (axis === "xy" && vertical && Math.abs(dy) > Math.abs(dx) * 1.6));
      if (preferScroll) {
        phase = "scrolling";
        host.setPointerCapture(e.pointerId);
        sheet!.scrollTop = startScroll + (startY - e.clientY);
        return;
      }
      engage(e);
      return;
    }
    if (phase === "scrolling" && sheet) {
      sheet.scrollTop = startScroll + (startY - e.clientY);
      return;
    }
    if (phase === "dragging" && host.hasPointerCapture(e.pointerId)) {
      pick(e, host);
    }
  };

  const up = (e: PointerEvent) => {
    if (host?.hasPointerCapture(e.pointerId)) host.releasePointerCapture(e.pointerId);
    // Touch tap (no meaningful move) still picks; a scroll that never armed must not.
    if (phase === "pending" && host) {
      const moved = Math.hypot(e.clientX - startX, e.clientY - startY);
      if (moved < GATE) {
        pick(e, host);
        dirty = true;
      }
    }
    if (dirty) noteCommit();
    dirty = false;
    phase = "idle";
    host = null;
    sheet = null;
  };

  return { down, move, up };
}

const svDrag = useDrag((e, el) => {
  const rect = el.getBoundingClientRect();
  const s = snapPercent((e.clientX - rect.left) / rect.width);
  const v = snapPercent(1 - (e.clientY - rect.top) / rect.height);
  setHsv(hsv.value.h, s, v);
}, { axis: "xy" });

const hueDrag = useDrag((e, el) => {
  const rect = el.getBoundingClientRect();
  const t = snapUnit((e.clientX - rect.left) / rect.width);
  setHsv(t * 360, hsv.value.s, hsv.value.v);
}, { axis: "x" });

const hueBarStyle = computed(() => ({
  background: `linear-gradient(to right, ${[0, 60, 120, 180, 240, 300, 360]
    .map((hue) => hsvToRgb(hue, 100, 100))
    .join(", ")})`,
}));

const svAreaStyle = computed(() => ({
  background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, ${hsvToRgb(
    Math.round(hsv.value.h),
    100,
    100,
  )})`,
}));

const hueCursorStyle = computed(() => ({
  left: `${(clamp(hsv.value.h, 0, 360) / 360) * 100}%`,
}));

const svCursorStyle = computed(() => ({
  left: `${clamp(hsv.value.s, 0, 100)}%`,
  top: `${(1 - clamp(hsv.value.v, 0, 100) / 100) * 100}%`,
}));

// ---- Channel bars (HSV / RGB / HSL) ----

/** Channel bar values, re-derived from the live color after every change. */
const channelVals = ref<[number, number, number]>([0, 0, 0]);

const channelDefs = computed(() => {
  if (mode.value === "rgb") {
    return [
      { key: "r", label: "红", plain: "R", max: 255 },
      { key: "g", label: "绿", plain: "G", max: 255 },
      { key: "b", label: "蓝", plain: "B", max: 255 },
    ];
  }
  if (mode.value === "hsl") {
    return [
      { key: "h", label: "色相", plain: "H", max: 360 },
      { key: "s", label: "饱和度", plain: "S", max: 100 },
      { key: "l", label: "亮度", plain: "L", max: 100 },
    ];
  }
  return [
    { key: "h", label: "色相", plain: "H", max: 360 },
    { key: "s", label: "饱和度", plain: "S", max: 100 },
    { key: "v", label: "明度", plain: "V", max: 100 },
  ];
});

/** Re-reads the three bars from the live color, per mode semantics. */
function syncChannels(): void {
  if (mode.value === "rgb") {
    const { r, g, b } = hexToRgb(color.value);
    channelVals.value = [r, g, b];
    return;
  }
  if (mode.value === "hsl") {
    const { r, g, b } = hexToRgb(color.value);
    const hsl = rgbToHsl(r, g, b);
    channelVals.value = [Math.round(hsl.h), Math.round(hsl.s), Math.round(hsl.l)];
    return;
  }
  channelVals.value = [Math.round(hsv.value.h), Math.round(hsv.value.s), Math.round(hsv.value.v)];
}
watch([color, mode], () => syncChannels(), { immediate: true });

function ramp(stops: string[]): string {
  return `linear-gradient(to right, ${stops.join(", ")})`;
}

/** Track gradients: each channel runs empty → full while the others stay. */
const channelRamps = computed<string[]>(() => {
  if (mode.value === "rgb") {
    const { r, g, b } = hexToRgb(color.value);
    return [
      ramp([rgbToHex(0, g, b), rgbToHex(255, g, b)]),
      ramp([rgbToHex(r, 0, b), rgbToHex(r, 255, b)]),
      ramp([rgbToHex(r, g, 0), rgbToHex(r, g, 255)]),
    ];
  }
  if (mode.value === "hsl") {
    const { r, g, b } = hexToRgb(color.value);
    const hsl = rgbToHsl(r, g, b);
    return [
      ramp([0, 60, 120, 180, 240, 300, 360].map((hue) => hslToRgb(hue, hsl.s, hsl.l))),
      ramp([0, 25, 50, 75, 100].map((sat) => hslToRgb(hsl.h, sat, hsl.l))),
      ramp([0, 25, 50, 75, 100].map((light) => hslToRgb(hsl.h, hsl.s, light))),
    ];
  }
  const pure = hsvToRgb(hsv.value.h, 100, 100);
  return [
    ramp([0, 60, 120, 180, 240, 300, 360].map((hue) => hsvToRgb(hue, 100, 100))),
    ramp(["#ffffff", pure]),
    ramp(["#000000", hsvToRgb(hsv.value.h, hsv.value.s, 100)]),
  ];
});

/**
 * Thumb fill for each channel bar: the colour that channel would paint at
 * the current value (Huashijie-style coloured circular handles).
 */
const channelThumbColors = computed(() => {
  const [a, b, c] = channelVals.value;
  if (mode.value === "rgb") {
    const rgb = hexToRgb(color.value);
    return [rgbToHex(a, rgb.g, rgb.b), rgbToHex(rgb.r, b, rgb.b), rgbToHex(rgb.r, rgb.g, c)];
  }
  if (mode.value === "hsl") {
    return [
      hslToRgb(a, Math.max(b, 35), 50),
      hslToRgb(a, b, c),
      hslToRgb(a, b, c),
    ];
  }
  return [hsvToRgb(a, 100, 100), hsvToRgb(a, b, 100), hsvToRgb(a, b, c)];
});

/** Applies the three bars into the live color, per mode semantics. */
function applyChannels(): void {
  const [a, b, c] = channelVals.value;
  if (mode.value === "rgb") {
    setHex(rgbToHex(a, b, c));
    return;
  }
  if (mode.value === "hsl") {
    setHex(hslToRgb(a, b, c));
    return;
  }
  setHsv(a, b, c);
}

function onChannelRange(i: number, e: Event): void {
  const next = channelVals.value.slice() as [number, number, number];
  next[i] = Number((e.target as HTMLInputElement).value);
  channelVals.value = next;
  applyChannels();
}

/** Number fields in the plain layout apply and commit in one step. */
function onChannelNumber(i: number, e: Event): void {
  const value = Number((e.target as HTMLInputElement).value);
  if (Number.isNaN(value)) return;
  const next = channelVals.value.slice() as [number, number, number];
  next[i] = value;
  channelVals.value = next;
  applyChannels();
  noteCommit();
}

/**
 * Keeps the channel value in sync while the built-in keypad edits the field.
 * Empty text stays on screen until the field commits, so clear is not an undo.
 */
function onChannelNumberInput(i: number, e: Event): void {
  const raw = (e.target as HTMLInputElement).value;
  if (raw === "" || raw === "-" || raw === "." || raw === "-.") return;
  const value = Number(raw);
  if (Number.isNaN(value)) return;
  const next = channelVals.value.slice() as [number, number, number];
  next[i] = value;
  channelVals.value = next;
  applyChannels();
}

const channelNumberInputs = ref<HTMLInputElement[]>([]);

/** Stores one plain-layout channel field and binds the float keypad to it. */
function bindChannelInput(index: number, el: unknown): void {
  if (!(el instanceof HTMLInputElement)) return;
  channelNumberInputs.value[index] = el;
  bindNumericKeypad(el);
}

/** Binds the plain-layout channel fields to the float keypad after they mount. */
function bindChannelKeypads(): void {
  for (const input of channelNumberInputs.value) bindNumericKeypad(input);
}

onMounted(() => {
  void nextTick(bindChannelKeypads);
});

// ---- Wheel mode ----

const wheelCanvas = ref<HTMLCanvasElement>();
const wheelSize = props.compact ? 120 : 160;

/** Paints the hue/sat wheel at the current value brightness. */
function paintWheel(): void {
  const canvas = wheelCanvas.value;
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.width;
  const cx = w / 2;
  const cy = w / 2;
  const r = w / 2 - 2;
  const image = ctx.createImageData(w, w);
  for (let y = 0; y < w; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const i = (y * w + x) * 4;
      if (dist > r) {
        image.data[i + 3] = 0;
        continue;
      }
      const hue = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
      const sat = (dist / r) * 100;
      const rgb = hexToRgb(hsvToRgb(hue, sat, hsv.value.v));
      image.data[i] = rgb.r;
      image.data[i + 1] = rgb.g;
      image.data[i + 2] = rgb.b;
      image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
}

onMounted(() => {
  if (mode.value === "wheel") nextTick(paintWheel);
  if (mode.value === "triangle") nextTick(paintTriangle);
});
/** The wheel / triangle canvas mounts on mode switch; paint once in the DOM. */
watch(mode, (m) => {
  if (m === "wheel") nextTick(paintWheel);
  if (m === "triangle") nextTick(paintTriangle);
});
/** Only brightness changes force a wheel repaint; hue/sat just move the cursor. */
watch(
  () => hsv.value.v,
  () => {
    if (mode.value === "wheel") paintWheel();
  },
);
/** Triangle fill depends on hue; S/V only move the inner cursor. */
watch(
  () => hsv.value.h,
  () => {
    if (mode.value === "triangle") paintTriangle();
  },
);

const wheelCursorStyle = computed(() => {
  const w = wheelSize;
  const cx = w / 2;
  const r = w / 2 - 2;
  const rad = (clamp(hsv.value.h, 0, 360) * Math.PI) / 180;
  const dist = (clamp(hsv.value.s, 0, 100) / 100) * r;
  return {
    left: `${((cx + Math.cos(rad) * dist) / w) * 100}%`,
    top: `${((cx + Math.sin(rad) * dist) / w) * 100}%`,
  };
});

const wheelDrag = useDrag((e) => {
  const canvas = wheelCanvas.value;
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  const x = e.clientX - rect.left - canvas.width / 2;
  const y = e.clientY - rect.top - canvas.height / 2;
  const dist = Math.min(Math.sqrt(x * x + y * y), canvas.width / 2 - 2);
  const hue = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  const sat = (dist / (canvas.width / 2 - 2)) * 100;
  setHsv(hue, sat, hsv.value.v);
});

// ---- Krita-style HSV triangle (hue ring + SV triangle) ----

const triangleCanvas = ref<HTMLCanvasElement>();

/** Geometry shared by paint and hit-testing for the triangle picker. */
function triangleGeom(w: number) {
  const cx = w / 2;
  const cy = w / 2;
  const outer = w / 2 - 1;
  const inner = outer * 0.62;
  const R = inner * 0.92;
  const top = { x: cx, y: cy - R };
  const white = { x: cx + (R * Math.sqrt(3)) / 2, y: cy + R / 2 };
  const black = { x: cx - (R * Math.sqrt(3)) / 2, y: cy + R / 2 };
  return { cx, cy, outer, inner, top, white, black };
}

/** Barycentric weights for point P in triangle ABC; null when outside. */
function barycentric(
  p: { x: number; y: number },
  a: { x: number; y: number },
  b: { x: number; y: number },
  c: { x: number; y: number },
): { u: number; v: number; w: number } | null {
  const den = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
  if (Math.abs(den) < 1e-8) return null;
  const u = ((b.y - c.y) * (p.x - c.x) + (c.x - b.x) * (p.y - c.y)) / den;
  const v = ((c.y - a.y) * (p.x - c.x) + (a.x - c.x) * (p.y - c.y)) / den;
  const w = 1 - u - v;
  if (u < -0.02 || v < -0.02 || w < -0.02) return null;
  const sum = Math.max(u, 0) + Math.max(v, 0) + Math.max(w, 0);
  if (sum <= 0) return null;
  return { u: Math.max(u, 0) / sum, v: Math.max(v, 0) / sum, w: Math.max(w, 0) / sum };
}

/** Paints the hue ring and the SV triangle for the current hue. */
function paintTriangle(): void {
  const canvas = triangleCanvas.value;
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.width;
  const { cx, cy, outer, inner, top, white, black } = triangleGeom(w);
  ctx.clearRect(0, 0, w, w);
  const image = ctx.createImageData(w, w);
  const data = image.data;
  const hueNow = Math.round(hsv.value.h);
  for (let y = 0; y < w; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const i = (y * w + x) * 4;
      if (dist >= inner && dist <= outer) {
        const hue = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
        const rgb = hexToRgb(hsvToRgb(hue, 100, 100));
        data[i] = rgb.r;
        data[i + 1] = rgb.g;
        data[i + 2] = rgb.b;
        data[i + 3] = 255;
        continue;
      }
      const bc = barycentric({ x: x + 0.5, y: y + 0.5 }, top, white, black);
      if (!bc) {
        data[i + 3] = 0;
        continue;
      }
      // top=pure, white=s0 v1, black=v0 → v = 1-black, s = pure/(pure+white)
      const value = clamp((1 - bc.w) * 100, 0, 100);
      const sat = value <= 0.5 ? 0 : clamp((bc.u / (bc.u + bc.v)) * 100, 0, 100);
      const rgb = hexToRgb(hsvToRgb(hueNow, sat, value));
      data[i] = rgb.r;
      data[i + 1] = rgb.g;
      data[i + 2] = rgb.b;
      data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
}

/** Hue marker on the outer ring. */
const triangleHueCursorStyle = computed(() => {
  const w = wheelSize;
  const { cx, cy, outer, inner } = triangleGeom(w);
  const midR = (outer + inner) / 2;
  const rad = (clamp(hsv.value.h, 0, 360) * Math.PI) / 180;
  return {
    left: `${((cx + Math.cos(rad) * midR) / w) * 100}%`,
    top: `${((cy + Math.sin(rad) * midR) / w) * 100}%`,
  };
});

/** SV marker inside the triangle (barycentric of pure / white / black). */
const triangleSvCursorStyle = computed(() => {
  const w = wheelSize;
  const { top, white, black } = triangleGeom(w);
  const s = clamp(hsv.value.s, 0, 100) / 100;
  const v = clamp(hsv.value.v, 0, 100) / 100;
  // Inverse of paint mapping: pure=u, white=v_bary, black=w
  const u = s * v;
  const vb = (1 - s) * v;
  const wb = 1 - v;
  const x = u * top.x + vb * white.x + wb * black.x;
  const y = u * top.y + vb * white.y + wb * black.y;
  return {
    left: `${(x / w) * 100}%`,
    top: `${(y / w) * 100}%`,
  };
});

const triangleDrag = useDrag((e) => {
  const canvas = triangleCanvas.value;
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  const scaleX = canvas.width / rect.width;
  const scaleY = canvas.height / rect.height;
  const x = (e.clientX - rect.left) * scaleX;
  const y = (e.clientY - rect.top) * scaleY;
  const { cx, cy, outer, inner, top, white, black } = triangleGeom(canvas.width);
  const dx = x - cx;
  const dy = y - cy;
  const dist = Math.sqrt(dx * dx + dy * dy);
  if (dist >= inner * 0.96) {
    const hue = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
    setHsv(hue, hsv.value.s, hsv.value.v);
    return;
  }
  const bc = barycentric({ x, y }, top, white, black);
  if (!bc) return;
  const value = clamp((1 - bc.w) * 100, 0, 100);
  const sat = value <= 0.5 ? 0 : clamp((bc.u / (bc.u + bc.v)) * 100, 0, 100);
  setHsv(hsv.value.h, sat, value);
});

// ---- History strip + revert ----

function pickSwatch(hex: string): void {
  props.bridge.actions.color?.pickRecent(hex);
}

function clearSwatches(): void {
  props.bridge.actions.color?.clearRecent();
}

/** Puts the selector back on the last settled color. */
function revert(): void {
  if (committed.value === color.value) return;
  const hex = committed.value;
  const rgb = hexToRgb(hex);
  hsv.value = rgbToHsv(rgb.r, rgb.g, rgb.b);
  emitPick(hex);
  noteCommit();
}
</script>

<template>
  <div data-mode-body :class="{ 'is-compact': compact }">
    <!-- Artistic: hue bar + SV square + history strip + channel bars. -->
    <div v-if="isArtistic" class="krita-picker">
      <div class="krita-picker-field">
        <div
          class="color-hue-bar"
          :style="hueBarStyle"
          @pointerdown="hueDrag.down"
          @pointermove="hueDrag.move"
          @pointerup="hueDrag.up"
          @pointercancel="hueDrag.up"
        >
          <span class="color-hue-cursor" :style="hueCursorStyle" aria-hidden="true"></span>
        </div>
        <div
          class="color-sv-area"
          :style="svAreaStyle"
          @pointerdown="svDrag.down"
          @pointermove="svDrag.move"
          @pointerup="svDrag.up"
          @pointercancel="svDrag.up"
        >
          <span class="color-sv-cursor" :style="svCursorStyle" aria-hidden="true"></span>
        </div>
      </div>
      <div class="krita-picker-history">
        <button
          type="button"
          class="krita-history-clear"
          aria-label="清空最近颜色"
          @click="clearSwatches"
        >
          <span v-html="iconHtml('block')"></span>
        </button>
        <div class="krita-history-list">
          <button
            v-for="hex in swatches"
            :key="hex"
            type="button"
            class="krita-history-swatch"
            :style="{ background: hex }"
            :title="hex"
            :aria-label="hex"
            @click="pickSwatch(hex)"
          ></button>
        </div>
      </div>
      <div class="krita-picker-channels">
        <button type="button" class="krita-revert" aria-label="还原颜色" @click="revert">
          <span v-html="iconHtml('refresh')"></span>
        </button>
        <div class="krita-channel-stack">
          <input
            v-for="(ch, i) in channelDefs"
            :key="ch.key"
            class="krita-channel"
            type="range"
            min="0"
            :max="ch.max"
            step="1"
            :aria-label="ch.label"
            :value="channelVals[i]"
            :style="{ background: channelRamps[i], '--channel-thumb': channelThumbColors[i] }"
            @input="onChannelRange(i, $event)"
            @change="noteCommit"
          />
        </div>
      </div>
    </div>

    <!-- Plain HSV: stacked SV square over hue bar (popup palette). -->
    <template v-else-if="mode === 'hsv'">
      <div
        class="color-sv-area"
        :style="svAreaStyle"
        @pointerdown="svDrag.down"
        @pointermove="svDrag.move"
        @pointerup="svDrag.up"
        @pointercancel="svDrag.up"
      >
        <span class="color-sv-cursor" :style="svCursorStyle" aria-hidden="true"></span>
      </div>
      <div
        class="color-hue-bar"
        :style="hueBarStyle"
        @pointerdown="hueDrag.down"
        @pointermove="hueDrag.move"
        @pointerup="hueDrag.up"
        @pointercancel="hueDrag.up"
      >
        <span class="color-hue-cursor" :style="hueCursorStyle" aria-hidden="true"></span>
      </div>
    </template>

    <!-- Wheel mode: canvas hue/sat wheel painted at current brightness. -->
    <div v-else-if="mode === 'wheel'" class="color-wheel-wrap">
      <div class="color-wheel-stage">
        <canvas
          ref="wheelCanvas"
          class="color-wheel-canvas"
          :width="wheelSize"
          :height="wheelSize"
          @pointerdown="wheelDrag.down"
          @pointermove="wheelDrag.move"
          @pointerup="wheelDrag.up"
          @pointercancel="wheelDrag.up"
        ></canvas>
        <span class="color-wheel-cursor" :style="wheelCursorStyle" aria-hidden="true"></span>
      </div>
    </div>

    <!-- Popup triangle: hue ring + SV triangle (Krita-style). -->
    <div v-else-if="mode === 'triangle'" class="color-triangle-wrap">
      <div class="color-triangle-stage">
        <canvas
          ref="triangleCanvas"
          class="color-triangle-canvas"
          :width="wheelSize"
          :height="wheelSize"
          @pointerdown="triangleDrag.down"
          @pointermove="triangleDrag.move"
          @pointerup="triangleDrag.up"
          @pointercancel="triangleDrag.up"
        ></canvas>
        <span class="color-wheel-cursor" :style="triangleHueCursorStyle" aria-hidden="true"></span>
        <span class="color-sv-cursor" :style="triangleSvCursorStyle" aria-hidden="true"></span>
      </div>
    </div>

    <!-- Plain RGB / HSL: slider rows with number fields. -->
    <div v-else class="color-sliders">
      <div v-for="(ch, i) in channelDefs" :key="ch.key" class="color-slider-row">
        <label>{{ ch.plain }}</label>
        <input
          type="range"
          min="0"
          :max="ch.max"
          :value="channelVals[i]"
          @input="onChannelRange(i, $event)"
          @change="noteCommit"
        />
        <input
          :ref="(el) => bindChannelInput(i, el)"
          type="number"
          min="0"
          :max="ch.max"
          step="1"
          :value="channelVals[i]"
          @input="onChannelNumberInput(i, $event)"
          @change="onChannelNumber(i, $event)"
        />
      </div>
    </div>
  </div>
</template>
