<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
/**
 * Floating brush parameter panel (Phase 1): exposes only the parameters the
 * Rust brush core applies in real time (size, stroke opacity, and the four
 * shared feel knobs), plus a live reactive stroke preview and reset button.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { iconHtml } from "../icons";
import {
  BRUSH_PARAMS_BODY_CLASS,
  BRUSH_PARAMS_FOOT_CLASS,
  BRUSH_PARAMS_GROUP_CLASS,
  BRUSH_PARAMS_GROUP_TITLE_CLASS,
  BRUSH_PARAMS_HEAD_ACTIONS_CLASS,
  BRUSH_PARAMS_HEAD_CLASS,
  BRUSH_PARAMS_ICON_BTN_CLASS,
  BRUSH_PARAMS_LABEL_CLASS,
  BRUSH_PARAMS_NOTE_CLASS,
  BRUSH_PARAMS_PANEL_CLASS,
  BRUSH_PARAMS_PREVIEW_CANVAS_CLASS,
  BRUSH_PARAMS_PREVIEW_CLASS,
  BRUSH_PARAMS_RESET_CLASS,
  BRUSH_PARAMS_ROW_CLASS,
  BRUSH_PARAMS_ROW_HEAD_CLASS,
  BRUSH_PARAMS_SLIDER_CLASS,
  BRUSH_PARAMS_SUB_CLASS,
  BRUSH_PARAMS_TITLE_CLASS,
  BRUSH_PARAMS_TITLE_STRONG_CLASS,
  BRUSH_PARAMS_VAL_CLASS,
} from "./brush-chrome-tw";
import { EXPAND_POPOVER_TRANSITION } from "../ui/expand-motion-tw";
import { shellScale } from "../shell-scale";
import type { BoardBridge } from "../board/board-ui";
import { feelSettings, resetFeelSettings } from "../canvas/feel-settings";
import { findEntry, type ToolEntry } from "./tool-set";
import UiSwitch from "../ui/UiSwitch.vue";

const props = defineProps<{ bridge: BoardBridge }>();

const PANEL_WIDTH_PX = 276;
const PLACE_GAP_PX = 8;
const PLACE_DOCK_GAP_PX = 16;
const PREVIEW_W = 244;
const PREVIEW_H = 56;

const isOpen = ref(false);
const mountedOnce = ref(false);
const panelEl = ref<HTMLElement | null>(null);
const previewCanvas = ref<HTMLCanvasElement | null>(null);
const themeTick = ref(0);

const panelStyle = ref<{
  left: string;
  top: string;
  width: string;
  maxHeight: string;
}>({
  left: "64px",
  top: "52px",
  width: `${PANEL_WIDTH_PX}px`,
  maxHeight: "calc(100svh - 64px)",
});

let placeRaf = 0;
let themeObserver: MutationObserver | null = null;

/** Active brush/tool entry currently selected on the board. */
const activeEntry = computed<ToolEntry | undefined>(() => {
  void props.bridge.ui.presetsVersion;
  return findEntry(props.bridge.ui.activeEntryId);
});

const brushTitle = computed(() => activeEntry.value?.label ?? "当前笔刷");
const sizeValue = computed(() => Math.min(128, Math.max(1, Math.round(props.bridge.ui.brushSize))));
const opacityPct = computed(() =>
  Math.min(100, Math.max(1, Math.round((props.bridge.ui.brushOpacity ?? 1) * 100))),
);

const feel = feelSettings;

/** Returns an element's box when it is visibly laid out. */
function laidOutRect(el: HTMLElement | null | undefined): DOMRect | null {
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return null;
  if (getComputedStyle(el).visibility === "hidden") return null;
  return rect;
}

/**
 * Places the parameter panel beside the open brush library on wide viewports,
 * or docked cleanly beside the left tool rail when the library is closed or on
 * compact viewports.
 */
function place(): void {
  const vv = window.visualViewport;
  const viewLeft = vv?.offsetLeft ?? 0;
  const viewTop = vv?.offsetTop ?? 0;
  const viewWidth = vv?.width ?? window.innerWidth;
  const viewHeight = vv?.height ?? window.innerHeight;
  const viewRight = viewLeft + viewWidth;
  const viewBottom = viewTop + viewHeight;
  const float = document.documentElement.dataset.chrome === "float";

  const dockRect = laidOutRect(document.getElementById("dockLeft"));
  const libRect = laidOutRect(document.querySelector<HTMLElement>(".brush-library"));

  if (!float) {
    const scale = shellScale();
    const visibleH = viewHeight / scale;
    const dockLeft = (dockRect ? dockRect.right : viewLeft + 56) + PLACE_DOCK_GAP_PX;
    const besideLibLeft = libRect ? libRect.right + PLACE_GAP_PX : dockLeft;
    const fitsBesideLib =
      libRect !== null && besideLibLeft + PANEL_WIDTH_PX + PLACE_GAP_PX <= viewRight;
    const left = fitsBesideLib ? besideLibLeft : dockLeft;
    const width = Math.min(PANEL_WIDTH_PX, Math.max(200, viewRight - left - PLACE_GAP_PX));
    const top = libRect ? libRect.top : viewTop + 52;
    const maxHeight = Math.max(180, Math.floor(visibleH - (top - viewTop) - PLACE_GAP_PX));
    panelStyle.value = {
      left: `${Math.round(left)}px`,
      top: `${Math.round(top)}px`,
      width: `${Math.round(width)}px`,
      maxHeight: `${maxHeight}px`,
    };
    return;
  }

  // Float / mobile: align inside the safe canvas band so sliders never clip.
  const topToolbar = document.documentElement.dataset.toolbar === "top";
  const slidersRect = topToolbar ? laidOutRect(document.getElementById("soRailSliders")) : null;
  const left = topToolbar
    ? (slidersRect ? slidersRect.right : viewLeft + 44) + PLACE_GAP_PX
    : (dockRect ? dockRect.right : viewLeft + 52) + PLACE_GAP_PX;
  const right = viewRight - PLACE_GAP_PX;
  const puckRect = laidOutRect(
    document.querySelector<HTMLElement>("#mobilePalettePuck, .mobile-palette-puck"),
  );
  const clusterRect = puckRect
    ? null
    : laidOutRect(document.querySelector<HTMLElement>(".studio-cluster"));
  let top = viewTop + PLACE_GAP_PX;
  if (puckRect) top = puckRect.bottom + PLACE_GAP_PX;
  else if (clusterRect) top = clusterRect.bottom + PLACE_GAP_PX;

  let bottom = viewBottom - PLACE_GAP_PX;
  let shortcutTop = Infinity;
  for (const el of document.querySelectorAll<HTMLElement>(
    ".canvas-corner.is-bottom-left, .canvas-corner.is-bottom-right, #mobileCornerLeft",
  )) {
    const rect = laidOutRect(el);
    if (!rect) continue;
    shortcutTop = Math.min(shortcutTop, rect.top);
  }
  if (Number.isFinite(shortcutTop)) bottom = Math.min(bottom, shortcutTop - PLACE_GAP_PX);

  const width = Math.min(PANEL_WIDTH_PX, Math.max(180, right - left));
  let finalLeft = left;
  if (topToolbar) {
    if (dockRect) top = dockRect.bottom + PLACE_GAP_PX;
    // Place beside the open library when it fits, otherwise center under the brush button.
    if (libRect && libRect.right + PLACE_GAP_PX + width <= right) {
      finalLeft = libRect.right + PLACE_GAP_PX;
    } else if (libRect && libRect.left - PLACE_GAP_PX - width >= left) {
      finalLeft = libRect.left - PLACE_GAP_PX - width;
    } else {
      const anchorRect = laidOutRect(
        document.querySelector<HTMLElement>(
          '[data-chrome-id="brush"] .chrome-btn, #toolRailMount .tool-rail-group[data-group="brush"], #toolRailMount .tool-rail-group-main',
        ),
      );
      if (anchorRect) {
        const centered = anchorRect.left + anchorRect.width / 2 - width / 2;
        finalLeft = Math.min(Math.max(left, centered), Math.max(left, right - width));
      }
    }
  }
  const maxHeight = Math.max(180, Math.floor(bottom - top));
  panelStyle.value = {
    left: `${Math.round(finalLeft)}px`,
    top: `${Math.round(top)}px`,
    width: `${Math.round(width)}px`,
    maxHeight: `${maxHeight}px`,
  };
}

/** Paints a live S-curve stroke preview reflecting size, opacity, taper, and smoothing. */
function drawPreview(): void {
  const canvas = previewCanvas.value;
  if (!canvas || !isOpen.value) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const targetW = Math.round(PREVIEW_W * dpr);
  const targetH = Math.round(PREVIEW_H * dpr);
  if (canvas.width !== targetW) canvas.width = targetW;
  if (canvas.height !== targetH) canvas.height = targetH;

  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, PREVIEW_W, PREVIEW_H);

  const ink = getComputedStyle(document.body).color || "#e8e8e8";
  const preset = activeEntry.value?.presetId ?? "classic/pen";
  const baseRadius = 2.2 + (Math.sqrt(sizeValue.value) / Math.sqrt(128)) * 12.8;
  const alpha = (opacityPct.value / 100) * (preset === "classic/pencil" ? 0.82 : 1);
  const startTaper = feel.startTaper / 100;
  const endTaper = feel.endTaper / 100;
  const jitterAmp = (1 - feel.posSmoothing / 100) * 1.1;

  ctx.strokeStyle = ink;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.globalAlpha = Math.max(0.05, Math.min(1, alpha));

  const steps = 54;
  const padX = 20;
  let prevX = padX;
  let prevY = PREVIEW_H / 2;

  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps;
    const x = padX + t * (PREVIEW_W - padX * 2);
    const wave = Math.sin(t * Math.PI * 2) * 13;
    const micro = Math.sin(t * Math.PI * 11) * jitterAmp;
    const y = PREVIEW_H / 2 + wave + micro;

    // Combine base pressure swell with start/end taper sliders so edits read immediately.
    const swell = 0.45 + 0.55 * Math.sin(t * Math.PI);
    const startEnv = t < 0.35 ? 1 - startTaper * (1 - t / 0.35) : 1;
    const endEnv = t > 0.65 ? 1 - endTaper * ((t - 0.65) / 0.35) : 1;
    const widthFactor = Math.max(0.08, swell * startEnv * endEnv);

    ctx.lineWidth = Math.max(1, baseRadius * widthFactor);
    ctx.beginPath();
    ctx.moveTo(prevX, prevY);
    ctx.lineTo(x, y);
    ctx.stroke();
    prevX = x;
    prevY = y;
  }
}

/** Coalesces placement updates on viewport resize or library open/close. */
function reposition(): void {
  if (!isOpen.value) return;
  if (placeRaf) return;
  placeRaf = requestAnimationFrame(() => {
    placeRaf = 0;
    if (isOpen.value) place();
  });
}

/** Opens the panel; closes the library first on compact float chrome to prevent overlap. */
function open(): void {
  if (isOpen.value) return;
  if (document.documentElement.dataset.chrome === "float") {
    props.bridge.apis.library?.close();
  }
  place();
  mountedOnce.value = true;
  isOpen.value = true;
  props.bridge.ui.brushParamsOpen = true;
  void nextTick(() => drawPreview());
}

/** Closes the parameter panel. */
function close(): void {
  if (!isOpen.value) return;
  isOpen.value = false;
  props.bridge.ui.brushParamsOpen = false;
}

/** Toggles open/closed state. */
function toggle(): void {
  if (isOpen.value) close();
  else open();
}

/** Reopens the brush library from the params header. */
function openLibrary(): void {
  props.bridge.apis.library?.open();
  if (document.documentElement.dataset.chrome === "float") {
    close();
  }
}

/** Handles brush size slider input. */
function onSizeInput(event: Event): void {
  const next = Number((event.target as HTMLInputElement).value);
  props.bridge.actions.applySize?.(next);
}

/** Handles brush opacity slider input (1–100%). */
function onOpacityInput(event: Event): void {
  const pct = Number((event.target as HTMLInputElement).value);
  if (!Number.isFinite(pct)) return;
  props.bridge.actions.applyOpacity?.(pct / 100);
}

/** Closes the panel when clicking outside it, the library, and its toggle button. */
function onDocPointer(event: PointerEvent): void {
  if (!isOpen.value) return;
  const target = event.target;
  if (!(target instanceof Element)) return;
  if (panelEl.value?.contains(target)) return;
  if (target.closest("[data-brush-params-toggle]")) return;
  if (target.closest(".brush-library")) return;
  close();
}

/** Escape closes the parameter panel. */
function onDocKey(event: KeyboardEvent): void {
  if (event.key !== "Escape" || !isOpen.value) return;
  event.preventDefault();
  event.stopPropagation();
  close();
}

watch(
  () => [
    isOpen.value,
    themeTick.value,
    props.bridge.ui.activeEntryId,
    props.bridge.ui.brushSize,
    props.bridge.ui.brushOpacity,
    feel.posSmoothing,
    feel.pressureSmoothing,
    feel.startTaper,
    feel.endTaper,
  ],
  () => {
    if (isOpen.value) void nextTick(() => drawPreview());
  },
);

onMounted(() => {
  document.addEventListener("pointerdown", onDocPointer, true);
  document.addEventListener("keydown", onDocKey, true);
  window.addEventListener("resize", reposition);
  window.visualViewport?.addEventListener("resize", reposition);
  window.visualViewport?.addEventListener("scroll", reposition);
  if (typeof MutationObserver !== "undefined") {
    themeObserver = new MutationObserver(() => {
      themeTick.value += 1;
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
  }
  props.bridge.apis.brushParams = {
    open,
    close,
    toggle,
    isOpen: () => isOpen.value,
    reposition,
  };
});

onBeforeUnmount(() => {
  if (placeRaf) cancelAnimationFrame(placeRaf);
  placeRaf = 0;
  themeObserver?.disconnect();
  themeObserver = null;
  document.removeEventListener("pointerdown", onDocPointer, true);
  document.removeEventListener("keydown", onDocKey, true);
  window.removeEventListener("resize", reposition);
  window.visualViewport?.removeEventListener("resize", reposition);
  window.visualViewport?.removeEventListener("scroll", reposition);
  props.bridge.ui.brushParamsOpen = false;
  if (props.bridge.apis.brushParams) props.bridge.apis.brushParams = undefined;
});
</script>

<template>
  <Teleport to="body">
    <Transition v-bind="EXPAND_POPOVER_TRANSITION">
      <div
        v-if="mountedOnce"
        v-show="isOpen"
        ref="panelEl"
        :class="BRUSH_PARAMS_PANEL_CLASS"
        role="dialog"
        aria-label="笔刷参数"
        :style="panelStyle"
      >
        <div :class="BRUSH_PARAMS_HEAD_CLASS">
          <div :class="BRUSH_PARAMS_TITLE_CLASS">
            <strong :class="BRUSH_PARAMS_TITLE_STRONG_CLASS">{{ brushTitle }}</strong>
            <span :class="BRUSH_PARAMS_SUB_CLASS">笔刷参数</span>
          </div>
          <div :class="BRUSH_PARAMS_HEAD_ACTIONS_CLASS">
            <button
              type="button"
              :class="BRUSH_PARAMS_ICON_BTN_CLASS"
              aria-label="打开笔刷库"
              title="笔刷库"
              @click="openLibrary"
            >
              <span v-html="iconHtml('brush')"></span>
            </button>
            <button
              type="button"
              :class="BRUSH_PARAMS_ICON_BTN_CLASS"
              aria-label="关闭笔刷参数"
              title="关闭"
              @click="close"
            >
              <span v-html="iconHtml('close')"></span>
            </button>
          </div>
        </div>

        <div :class="BRUSH_PARAMS_PREVIEW_CLASS" aria-hidden="true">
          <canvas ref="previewCanvas" :class="BRUSH_PARAMS_PREVIEW_CANVAS_CLASS"></canvas>
        </div>

        <div :class="BRUSH_PARAMS_BODY_CLASS">
          <section :class="BRUSH_PARAMS_GROUP_CLASS" aria-label="基础参数">
            <div :class="BRUSH_PARAMS_GROUP_TITLE_CLASS">基础</div>

            <label :class="BRUSH_PARAMS_ROW_CLASS">
              <span :class="BRUSH_PARAMS_ROW_HEAD_CLASS">
                <span :class="BRUSH_PARAMS_LABEL_CLASS">粗细</span>
                <span :class="BRUSH_PARAMS_VAL_CLASS">{{ sizeValue }} px</span>
              </span>
              <input
                type="range"
                :class="BRUSH_PARAMS_SLIDER_CLASS"
                min="1"
                max="128"
                step="1"
                :value="sizeValue"
                aria-label="粗细"
                @input="onSizeInput"
              />
            </label>

            <label :class="BRUSH_PARAMS_ROW_CLASS">
              <span :class="BRUSH_PARAMS_ROW_HEAD_CLASS">
                <span :class="BRUSH_PARAMS_LABEL_CLASS">笔画不透明度</span>
                <span :class="BRUSH_PARAMS_VAL_CLASS">{{ opacityPct }}%</span>
              </span>
              <input
                type="range"
                :class="BRUSH_PARAMS_SLIDER_CLASS"
                min="1"
                max="100"
                step="1"
                :value="opacityPct"
                aria-label="笔画不透明度"
                @input="onOpacityInput"
              />
            </label>

            <label class="brush-params-row">
              <span class="brush-params-row-head">
                <span class="brush-params-label">干湿墨度</span>
                <span class="brush-params-val">
                  {{
                    feel.inkWetness < 0
                      ? `干 ${Math.abs(feel.inkWetness)}%`
                      : feel.inkWetness > 0
                        ? `湿 ${feel.inkWetness}%`
                        : "默认"
                  }}
                </span>
              </span>
              <input
                v-model.number="feel.inkWetness"
                type="range"
                class="brush-params-slider"
                min="-100"
                max="100"
                step="1"
                aria-label="干湿墨度"
              />
            </label>
          </section>

          <section :class="BRUSH_PARAMS_GROUP_CLASS" aria-label="手感与笔锋">
            <div :class="BRUSH_PARAMS_GROUP_TITLE_CLASS">手感与笔锋</div>

            <label :class="BRUSH_PARAMS_ROW_CLASS">
              <span :class="BRUSH_PARAMS_ROW_HEAD_CLASS">
                <span :class="BRUSH_PARAMS_LABEL_CLASS">位置平滑</span>
                <span :class="BRUSH_PARAMS_VAL_CLASS">{{ feel.posSmoothing }}%</span>
              </span>
              <input
                v-model.number="feel.posSmoothing"
                type="range"
                :class="BRUSH_PARAMS_SLIDER_CLASS"
                min="0"
                max="100"
                step="1"
                aria-label="位置平滑"
              />
            </label>

            <label :class="BRUSH_PARAMS_ROW_CLASS">
              <span :class="BRUSH_PARAMS_ROW_HEAD_CLASS">
                <span :class="BRUSH_PARAMS_LABEL_CLASS">压力平滑</span>
                <span :class="BRUSH_PARAMS_VAL_CLASS">{{ feel.pressureSmoothing }}%</span>
              </span>
              <input
                v-model.number="feel.pressureSmoothing"
                type="range"
                :class="BRUSH_PARAMS_SLIDER_CLASS"
                min="0"
                max="100"
                step="1"
                aria-label="压力平滑"
              />
            </label>

            <label :class="BRUSH_PARAMS_ROW_CLASS">
              <span :class="BRUSH_PARAMS_ROW_HEAD_CLASS">
                <span :class="BRUSH_PARAMS_LABEL_CLASS">起笔</span>
                <span :class="BRUSH_PARAMS_VAL_CLASS">{{ feel.startTaper }}%</span>
              </span>
              <input
                v-model.number="feel.startTaper"
                type="range"
                :class="BRUSH_PARAMS_SLIDER_CLASS"
                min="0"
                max="100"
                step="1"
                aria-label="起笔"
              />
            </label>

            <label :class="BRUSH_PARAMS_ROW_CLASS">
              <span :class="BRUSH_PARAMS_ROW_HEAD_CLASS">
                <span :class="BRUSH_PARAMS_LABEL_CLASS">收笔</span>
                <span :class="BRUSH_PARAMS_VAL_CLASS">{{ feel.endTaper }}%</span>
              </span>
              <input
                v-model.number="feel.endTaper"
                type="range"
                :class="BRUSH_PARAMS_SLIDER_CLASS"
                min="0"
                max="100"
                step="1"
                aria-label="收笔"
              />
            </label>

            <label :class="[BRUSH_PARAMS_ROW_CLASS, 'brush-params-check']">
              <span :class="BRUSH_PARAMS_LABEL_CLASS">停笔成型</span>
              <UiSwitch v-model="feel.quickShape" label="停笔成型" />
            </label>

            <label :class="BRUSH_PARAMS_ROW_CLASS">
              <span :class="BRUSH_PARAMS_ROW_HEAD_CLASS">
                <span :class="BRUSH_PARAMS_LABEL_CLASS">停笔毫秒</span>
                <span :class="BRUSH_PARAMS_VAL_CLASS">{{ feel.quickShapeHoldMs }}</span>
              </span>
              <input
                v-model.number="feel.quickShapeHoldMs"
                type="range"
                :class="BRUSH_PARAMS_SLIDER_CLASS"
                min="100"
                max="5000"
                step="50"
                aria-label="停笔毫秒"
              />
            </label>

            <label :class="[BRUSH_PARAMS_ROW_CLASS, 'brush-params-check']">
              <span :class="BRUSH_PARAMS_LABEL_CLASS">角度吸附</span>
              <UiSwitch v-model="feel.angleSnap" label="角度吸附" />
            </label>
          </section>
        </div>

        <div :class="BRUSH_PARAMS_FOOT_CLASS">
          <p :class="BRUSH_PARAMS_NOTE_CLASS">
            粗细与不透明度为当前绘画参数；手感为全局设置（与「设置 → 压感」实时联动），换笔不会覆盖手感。
          </p>
          <button
            type="button"
            :class="BRUSH_PARAMS_RESET_CLASS"
            data-brush-params-reset
            @click="resetFeelSettings"
          >
            重置手感
          </button>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
