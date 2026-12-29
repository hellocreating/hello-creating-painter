<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
/**
 * Floating layer properties panel combining Sketchbook's compact 4-column action
 * grid + opacity slider + drill-down rows with Huashijie Pro's grouped blend
 * modes, 8-color tags, and live-preview Fx/adjustments, plus Procreate's
 * alpha-lock, clipping mask, reference, select-alpha, fill, and invert actions.
 */
import { computed, onBeforeUnmount, reactive, ref, watch } from "vue";
import {
  LAYER_BLEND_MODES,
  type LayerBlendGroup,
  type LayerBlendMode,
  type LayerTagColor,
} from "@hcp/brush-api";
import { iconHtml } from "../icons";
import UiSwitch from "../ui/UiSwitch.vue";
import {
  LAYER_BLEND_GROUP_CLASS,
  LAYER_BLEND_GROUP_TITLE_CLASS,
  LAYER_DETAIL_ACTION_ACTIVE_CLASS,
  LAYER_DETAIL_ACTION_CLASS,
  LAYER_DETAIL_ACTION_DANGER_CLASS,
  LAYER_DETAIL_BACK_CLASS,
  LAYER_DETAIL_DISMISS_CLASS,
  LAYER_DETAIL_DIVIDER_CLASS,
  LAYER_DETAIL_GRID_CLASS,
  LAYER_DETAIL_HEAD_CLASS,
  LAYER_DETAIL_NAME_CLASS,
  LAYER_DETAIL_OPACITY_BLOCK_CLASS,
  LAYER_DETAIL_OPACITY_TOP_CLASS,
  LAYER_DETAIL_PILL_ACTIVE_CLASS,
  LAYER_DETAIL_PILL_CLASS,
  LAYER_DETAIL_ROOT_CLASS,
  LAYER_DETAIL_ROW_CLASS,
  LAYER_DETAIL_ROW_SIDE_CLASS,
  LAYER_DETAIL_ROW_VAL_CLASS,
  LAYER_DETAIL_ROWS_CLASS,
  LAYER_DETAIL_SLIDER_CLASS,
  LAYER_DETAIL_STATIC_ROW_CLASS,
  LAYER_DETAIL_SUBLIST_CLASS,
  LAYER_FX_BODY_CLASS,
  LAYER_FX_BTN_CLASS,
  LAYER_FX_BTN_PRIMARY_CLASS,
  LAYER_FX_CONTROL_CLASS,
  LAYER_FX_FOOTER_CLASS,
  LAYER_FX_MODE_BTN_ACTIVE_CLASS,
  LAYER_FX_MODE_BTN_CLASS,
  LAYER_FX_MODE_ROW_CLASS,
  LAYER_FX_SWATCH_ACTIVE_CLASS,
  LAYER_FX_SWATCH_CLASS,
  LAYER_FX_SWATCH_LABEL_CLASS,
  LAYER_FX_SWATCHES_CLASS,
  LAYER_FX_TAB_ACTIVE_CLASS,
  LAYER_FX_TAB_CLASS,
  LAYER_FX_TABS_CLASS,
  LAYER_SUB_ITEM_CLASS,
  LAYER_SUB_ITEM_SELECTED_CLASS,
} from "./layer-detail-tw";
import {
  animationSnapshot,
  onAnimationChange,
  runAnimation,
} from "../animation/animation-state";
import {
  LAYER_TAG_COLORS,
  type LayerFilterPayload,
  type LayerOps,
  type LayerPanelCapabilities,
  type LayerView,
} from "./layer-types";

type Subview = "main" | "blend" | "tag" | "fx";
type FxTab = "hsl" | "balance" | "blur" | "edge";
type GridActionId =
  | "duplicate"
  | "fill"
  | "clear"
  | "delete"
  | "merge"
  | "mergeSelected"
  | "stampVisible"
  | "flipH"
  | "flipV"
  | "lock"
  | "alphaLock"
  | "clipping"
  | "reference"
  | "excludeFromExport"
  | "up"
  | "down"
  | "visible"
  | "ungroup"
  | "deleteHidden";

const props = defineProps<{
  view: LayerView;
  indexLabel: string;
  canUp: boolean;
  canDown: boolean;
  canMerge: boolean;
  multiCount: number;
  canMergeSelected: boolean;
  selectedIds: string[];
  canDelete: boolean;
  canDeleteHidden: boolean;
  caps: LayerPanelCapabilities;
  maskEditing: boolean;
  ops: LayerOps | null;
  popoverStyle: { left: string; top: string };
}>();

const emit = defineEmits<{
  (e: "close"): void;
  (e: "rename", host: HTMLElement): void;
  (e: "resize"): void;
}>();

const panelEl = ref<HTMLElement | null>(null);
const subview = ref<Subview>("main");
const fxTab = ref<FxTab>("hsl");

/** Live opacity percentage while the slider is dragged. */
const opacityDraft = ref(Math.round(props.view.opacity * 100));
let opacityDragging = false;
let opacityPreviewRaf = 0;

/** Live non-destructive filter preview state. */
let filterActive = false;
let filterPreviewRaf = 0;

const fxHsl = reactive({ hue: 0, saturation: 0, lightness: 0 });
const fxBalance = reactive({ red: 0, green: 0, blue: 0 });
const fxBlur = reactive({ radius: 4 });
const fxEdge = reactive<{
  mode: "watercolor" | "stroke";
  width: number;
  strength: number;
  hardness: number;
  color: [number, number, number, number];
}>({
  mode: "watercolor",
  width: 3,
  strength: 55,
  hardness: 45,
  color: [20, 20, 20, 255],
});

const EDGE_SWATCHES: ReadonlyArray<{ label: string; rgba: [number, number, number, number]; cssVar: string }> = [
  { label: "墨黑", rgba: [20, 20, 20, 255], cssVar: "var(--ui-ink)" },
  { label: "纯白", rgba: [255, 255, 255, 255], cssVar: "var(--ui-paper)" },
  { label: "红", rgba: [217, 83, 79, 255], cssVar: "var(--ui-tag-red)" },
  { label: "蓝", rgba: [74, 104, 168, 255], cssVar: "var(--ui-tag-blue)" },
  { label: "绿", rgba: [88, 139, 82, 255], cssVar: "var(--ui-tag-green)" },
];

const BLEND_GROUPS: ReadonlyArray<{ id: LayerBlendGroup; label: string }> = [
  { id: "normal", label: "常规" },
  { id: "darken", label: "变暗" },
  { id: "lighten", label: "变亮" },
  { id: "contrast", label: "对比" },
  { id: "compare", label: "比较" },
  { id: "color", label: "色彩" },
];

const groupedBlends = computed(() =>
  BLEND_GROUPS.map((group) => ({
    ...group,
    modes: LAYER_BLEND_MODES.filter((mode) => mode.group === group.id),
  })),
);

const currentBlendLabel = computed(
  () => LAYER_BLEND_MODES.find((m) => m.id === props.view.blend)?.label ?? "正常",
);

const currentTagMeta = computed(
  () => LAYER_TAG_COLORS.find((t) => t.id === props.view.tagColor) ?? LAYER_TAG_COLORS[0]!,
);

const isGroup = computed(() => props.view.kind === "group");
const animSnap = ref(animationSnapshot());
const stopAnimListen = onAnimationChange(() => {
  animSnap.value = animationSnapshot();
});
onBeforeUnmount(() => {
  stopAnimListen();
});

const animLayerRow = computed(() => {
  const s = animSnap.value;
  if (!s?.animation || isGroup.value) return null;
  return s.layers.find((layer) => layer.id === props.view.id) ?? null;
});

/** Toggles whether this layer is static across all frames or animated per cel. */
function toggleStaticLayer(isStatic: boolean): void {
  const row = animLayerRow.value;
  if (!row) return;
  void runAnimation({ op: "animated", id: row.id, value: !isStatic });
}
const canRunFx = computed(
  () => !isGroup.value && !props.view.locked && Boolean(props.ops?.filterBegin),
);

/** Primary 4-column action grid modeled on Sketchbook's scannable layout. */
const gridActions = computed(() => {
  const v = props.view;
  if (v.kind === "group") {
    return [
      { id: "up" as GridActionId, icon: "arrow_upward", label: "上移", disabled: !props.canUp, active: false },
      { id: "down" as GridActionId, icon: "arrow_downward", label: "下移", disabled: !props.canDown, active: false },
      { id: "lock" as GridActionId, icon: v.locked ? "lock" : "lock_open", label: v.locked ? "已锁定" : "锁定", disabled: false, active: v.locked },
      { id: "visible" as GridActionId, icon: v.visible ? "visibility" : "visibility_off", label: v.visible ? "隐藏" : "显示", disabled: false, active: !v.visible },
      { id: "ungroup" as GridActionId, icon: "folder_off", label: "解散组", disabled: !props.caps.groups, active: false },
      { id: "deleteHidden" as GridActionId, icon: "delete_hidden", label: "删隐藏", disabled: !props.canDeleteHidden || !props.ops?.deleteHidden, active: false },
    ];
  }
  return [
    { id: "duplicate" as GridActionId, icon: "content_copy", label: "复制图层", disabled: !props.ops?.duplicate, active: false },
    { id: "fill" as GridActionId, icon: "fill_layer", label: "填充图层", disabled: v.locked || !props.ops?.fill, active: false },
    { id: "clear" as GridActionId, icon: "layers_clear", label: "清除", disabled: v.locked, active: false },
    { id: "delete" as GridActionId, icon: "delete", label: "删除", disabled: !props.canDelete, active: false },
    { id: "merge" as GridActionId, icon: "merge_type", label: "向下合并", disabled: !props.canMerge, active: false },
    ...(props.multiCount > 1
      ? [{ id: "mergeSelected" as GridActionId, icon: "merge_type", label: "合并选中的图层", disabled: !props.canMergeSelected, active: false }]
      : []),
    { id: "stampVisible" as GridActionId, icon: "stamp_visible", label: "盖印可见", disabled: !props.ops?.stampVisible, active: false },
    { id: "flipH" as GridActionId, icon: "flip_horizontal", label: "水平翻转", disabled: v.locked || !props.ops?.flip, active: false },
    { id: "flipV" as GridActionId, icon: "flip_vertical", label: "垂直翻转", disabled: v.locked || !props.ops?.flip, active: false },
    { id: "lock" as GridActionId, icon: v.locked ? "lock" : "lock_open", label: v.locked ? "已锁定" : "锁定图层", disabled: false, active: v.locked },
    { id: "alphaLock" as GridActionId, icon: "alpha_lock", label: "锁定透明", disabled: !props.ops?.toggleAlphaLock, active: v.alphaLock },
    { id: "clipping" as GridActionId, icon: "clipping_mask", label: "剪贴蒙版", disabled: !props.ops?.toggleClipping, active: v.clipping },
    { id: "reference" as GridActionId, icon: "reference_layer", label: "参考图层", disabled: !props.ops?.toggleReference, active: v.reference },
    {
      id: "excludeFromExport" as GridActionId,
      icon: "visibility_off",
      label: v.excludeFromExport ? "不参与导出" : "参考层(不导出)",
      disabled: !props.ops?.toggleExcludeFromExport,
      active: v.excludeFromExport,
    },
  ];
});

function cancelActiveFilter(): void {
  if (filterPreviewRaf) {
    cancelAnimationFrame(filterPreviewRaf);
    filterPreviewRaf = 0;
  }
  if (!filterActive) return;
  filterActive = false;
  props.ops?.filterCancel?.();
}

function resetFxValues(): void {
  fxHsl.hue = 0;
  fxHsl.saturation = 0;
  fxHsl.lightness = 0;
  fxBalance.red = 0;
  fxBalance.green = 0;
  fxBalance.blue = 0;
  fxBlur.radius = 4;
  fxEdge.mode = "watercolor";
  fxEdge.width = 3;
  fxEdge.strength = 55;
  fxEdge.hardness = 45;
  fxEdge.color = [20, 20, 20, 255];
}

function currentFilterPayload(): LayerFilterPayload {
  if (fxTab.value === "hsl") {
    return {
      filter: "hsl",
      hue: fxHsl.hue,
      saturation: fxHsl.saturation,
      lightness: fxHsl.lightness,
    };
  }
  if (fxTab.value === "balance") {
    return {
      filter: "colorBalance",
      red: fxBalance.red,
      green: fxBalance.green,
      blue: fxBalance.blue,
    };
  }
  if (fxTab.value === "blur") {
    return { filter: "blur", radius: Math.round(fxBlur.radius) };
  }
  return {
    filter: "edge",
    mode: fxEdge.mode,
    width: Math.round(fxEdge.width),
    strength: fxEdge.strength / 100,
    hardness: fxEdge.hardness / 100,
    color: [...fxEdge.color],
  };
}

function scheduleFilterPreview(): void {
  if (!filterActive) return;
  if (filterPreviewRaf) return;
  filterPreviewRaf = requestAnimationFrame(() => {
    filterPreviewRaf = 0;
    if (!filterActive) return;
    props.ops?.filterPreview?.(currentFilterPayload());
  });
}

async function openFxSubview(): Promise<void> {
  if (!canRunFx.value || !props.ops?.filterBegin) return;
  resetFxValues();
  fxTab.value = "hsl";
  const ok = await props.ops.filterBegin(props.view.id);
  if (!ok) return;
  filterActive = true;
  subview.value = "fx";
  emit("resize");
}

function selectFxTab(tab: FxTab): void {
  if (fxTab.value === tab) return;
  fxTab.value = tab;
  scheduleFilterPreview();
  emit("resize");
}

function onFxReset(): void {
  resetFxValues();
  if (fxTab.value === "blur") fxBlur.radius = 0;
  if (fxTab.value === "edge") fxEdge.strength = 0;
  scheduleFilterPreview();
}

function onFxCancel(): void {
  cancelActiveFilter();
  subview.value = "main";
  emit("resize");
}

function onFxCommit(): void {
  if (!filterActive) return;
  if (filterPreviewRaf) {
    cancelAnimationFrame(filterPreviewRaf);
    filterPreviewRaf = 0;
    props.ops?.filterPreview?.(currentFilterPayload());
  }
  const labels: Record<FxTab, string> = {
    hsl: "HSL 调整",
    balance: "色彩平衡",
    blur: "高斯模糊",
    edge: fxEdge.mode === "stroke" ? "描边效果" : "水彩边缘",
  };
  filterActive = false;
  props.ops?.filterCommit?.(labels[fxTab.value]);
  subview.value = "main";
  emit("resize");
}

function setSubview(next: Subview): void {
  if (subview.value === "fx" && next !== "fx") cancelActiveFilter();
  subview.value = next;
  emit("resize");
}

function onGridAction(id: GridActionId): void {
  const layerId = props.view.id;
  if (!props.ops) return;
  switch (id) {
    case "duplicate":
      props.ops.duplicate?.(layerId);
      break;
    case "fill":
      props.ops.fill?.(layerId);
      break;
    case "clear":
      props.ops.action("clear");
      break;
    case "delete":
      emit("close");
      props.ops.action("delete");
      break;
    case "merge":
      props.ops.action("merge");
      break;
    case "mergeSelected":
      props.ops.mergeSelected?.(props.selectedIds);
      break;
    case "stampVisible":
      props.ops.stampVisible?.();
      break;
    case "flipH":
      props.ops.flip?.(layerId, "horizontal");
      break;
    case "flipV":
      props.ops.flip?.(layerId, "vertical");
      break;
    case "lock":
      props.ops.toggleLock(layerId);
      break;
    case "alphaLock":
      props.ops.toggleAlphaLock?.(layerId);
      break;
    case "clipping":
      props.ops.toggleClipping?.(layerId);
      break;
    case "reference":
      props.ops.toggleReference?.(layerId);
      break;
    case "excludeFromExport":
      props.ops.toggleExcludeFromExport?.(layerId);
      break;
    case "up":
      props.ops.action("up");
      break;
    case "down":
      props.ops.action("down");
      break;
    case "visible":
      props.ops.toggleVisible(layerId);
      break;
    case "ungroup":
      props.ops.unparent(layerId);
      break;
    case "deleteHidden":
      props.ops.deleteHidden?.();
      break;
  }
}

/** Marks the opacity drag so an external layer update cannot snap the thumb back. */
function onOpacityPointerDown(event: PointerEvent): void {
  opacityDragging = true;
  const slider = event.currentTarget;
  if (slider instanceof HTMLElement && event.pointerId != null) {
    try {
      slider.setPointerCapture(event.pointerId);
    } catch {
      // Capture can fail if the pointer already ended; the range still tracks the finger.
    }
  }
}

function onOpacityInput(): void {
  if (opacityPreviewRaf) return;
  opacityPreviewRaf = requestAnimationFrame(() => {
    opacityPreviewRaf = 0;
    props.ops?.opacityPreview?.(props.view.id, opacityDraft.value);
  });
}

/** Writes the dragged opacity. Also used when a touch drag is cancelled mid-gesture. */
function onOpacityCommit(): void {
  opacityDragging = false;
  if (opacityPreviewRaf) {
    cancelAnimationFrame(opacityPreviewRaf);
    opacityPreviewRaf = 0;
  }
  props.ops?.opacityCommit(props.view.id, opacityDraft.value);
}

function onPickBlend(mode: LayerBlendMode): void {
  props.ops?.blend(props.view.id, mode);
}

function onPickTag(tag: LayerTagColor): void {
  props.ops?.setTagColor?.(props.view.id, tag);
}

function handleClose(): void {
  cancelActiveFilter();
  emit("close");
}

function isSameRgba(a: [number, number, number, number], b: [number, number, number, number]): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
}

watch(
  () => props.view.id,
  () => {
    cancelActiveFilter();
    subview.value = "main";
    opacityDraft.value = Math.round(props.view.opacity * 100);
    emit("resize");
  },
);

watch(
  () => props.view.opacity,
  (next) => {
    if (!opacityDragging) opacityDraft.value = Math.round(next * 100);
  },
);

onBeforeUnmount(() => {
  if (opacityPreviewRaf) cancelAnimationFrame(opacityPreviewRaf);
  cancelActiveFilter();
});

defineExpose({ panelEl, cancelActiveFilter });
</script>

<template>
  <div
    ref="panelEl"
    :class="LAYER_DETAIL_ROOT_CLASS"
    role="dialog"
    aria-label="图层设置"
    :style="{ ...popoverStyle, position: 'fixed' }"
    @pointerdown.stop
  >
    <!-- ── Main Properties View ── -->
    <template v-if="subview === 'main'">
      <div :class="LAYER_DETAIL_HEAD_CLASS">
        <span
          :class="LAYER_DETAIL_NAME_CLASS"
          data-detail-rename
          role="button"
          tabindex="0"
          title="点击重命名图层"
          @click="emit('rename', $event.currentTarget as HTMLElement)"
          @keydown.enter.prevent="emit('rename', $event.currentTarget as HTMLElement)"
          @keydown.space.prevent="emit('rename', $event.currentTarget as HTMLElement)"
        >
          <span class="overflow-hidden text-ellipsis whitespace-nowrap">{{ view.name }}</span>
          <span class="shrink-0 text-[var(--ui-muted)] opacity-70" v-html="iconHtml('edit', 'h-[13px] w-[13px]')"></span>
        </span>
        <span class="shrink-0 text-[length:var(--ui-font-xs)] text-[var(--ui-muted)]">{{ indexLabel }}</span>
        <button type="button" :class="LAYER_DETAIL_DISMISS_CLASS" aria-label="关闭图层设置" @click="handleClose">
          <span v-html="iconHtml('close', 'h-[15px] w-[15px]')"></span>
        </button>
      </div>

      <div :class="LAYER_DETAIL_GRID_CLASS">
        <button
          v-for="item in gridActions"
          :key="item.id"
          type="button"
          :class="[
            LAYER_DETAIL_ACTION_CLASS,
            item.active ? LAYER_DETAIL_ACTION_ACTIVE_CLASS : '',
            item.id === 'delete' ? LAYER_DETAIL_ACTION_DANGER_CLASS : '',
          ]"
          :data-layer-prop-action="item.id"
          :disabled="item.disabled"
          @click="onGridAction(item.id)"
        >
          <span v-html="iconHtml(item.icon, 'h-[18px] w-[18px]')"></span>
          <span>{{ item.label }}</span>
        </button>
      </div>

      <!-- Compact secondary utilities (Procreate/Huashijie extras) -->
      <div v-if="!isGroup" class="layer-detail-pills mb-2 mt-0 flex flex-wrap gap-1">
        <button
          type="button"
          :class="LAYER_DETAIL_PILL_CLASS"
          data-layer-prop-action="selectAlpha"
          :disabled="!ops?.selectAlpha"
          @click="ops?.selectAlpha?.(view.id)"
        >
          <span v-html="iconHtml('select_alpha', 'h-[13px] w-[13px]')"></span><span>选区</span>
        </button>
        <button
          type="button"
          :class="LAYER_DETAIL_PILL_CLASS"
          data-layer-prop-action="invert"
          :disabled="view.locked || !ops?.invert"
          @click="ops?.invert?.(view.id)"
        >
          <span v-html="iconHtml('invert_colors', 'h-[13px] w-[13px]')"></span><span>反相</span>
        </button>
        <button
          v-if="caps.masks"
          type="button"
          :class="[LAYER_DETAIL_PILL_CLASS, view.maskEnabled ? LAYER_DETAIL_PILL_ACTIVE_CLASS : '']"
          :aria-pressed="view.maskEnabled"
          data-layer-prop-action="mask"
          @click="ops?.toggleMask(view.id)"
        >
          <span v-html="iconHtml('contrast', 'h-[13px] w-[13px]')"></span>
          <span>{{ view.maskEnabled ? "蒙版开" : "蒙版" }}</span>
        </button>
        <button
          v-if="caps.masks && view.maskEnabled"
          type="button"
          :class="[LAYER_DETAIL_PILL_CLASS, maskEditing ? LAYER_DETAIL_PILL_ACTIVE_CLASS : '']"
          :aria-pressed="maskEditing"
          data-layer-prop-action="maskEdit"
          @click="ops?.toggleMaskEditing(view.id)"
        >
          <span v-html="iconHtml('brush', 'h-[13px] w-[13px]')"></span>
          <span>{{ maskEditing ? "退蒙版" : "画蒙版" }}</span>
        </button>
        <button
          v-if="caps.groups"
          type="button"
          :class="LAYER_DETAIL_PILL_CLASS"
          data-layer-prop-action="groupToggle"
          @click="view.parentId ? ops?.unparent(view.id) : ops?.wrapInGroup(view.id)"
        >
          <span v-html="iconHtml(view.parentId ? 'folder_off' : 'create_new_folder', 'h-[13px] w-[13px]')"></span>
          <span>{{ view.parentId ? "移出组" : "编组" }}</span>
        </button>
        <button
          type="button"
          :class="LAYER_DETAIL_PILL_CLASS"
          :disabled="!canUp"
          aria-label="上移图层"
          @click="ops?.action('up')"
        >
          <span v-html="iconHtml('arrow_upward', 'h-[13px] w-[13px]')"></span><span>上移</span>
        </button>
        <button
          type="button"
          :class="LAYER_DETAIL_PILL_CLASS"
          :disabled="!canDown"
          aria-label="下移图层"
          @click="ops?.action('down')"
        >
          <span v-html="iconHtml('arrow_downward', 'h-[13px] w-[13px]')"></span><span>下移</span>
        </button>
        <button
          v-if="canDeleteHidden && ops?.deleteHidden"
          type="button"
          :class="LAYER_DETAIL_PILL_CLASS"
          data-layer-prop-action="deleteHidden"
          @click="ops?.deleteHidden?.()"
        >
          <span v-html="iconHtml('delete_hidden', 'h-[13px] w-[13px]')"></span><span>删隐藏</span>
        </button>
      </div>

      <div :class="LAYER_DETAIL_DIVIDER_CLASS" aria-hidden="true"></div>

      <label v-if="animLayerRow" :class="LAYER_DETAIL_STATIC_ROW_CLASS">
        <span>静态层（背景/前景）</span>
        <UiSwitch
          :model-value="!animLayerRow.animated"
          label="静态层开关"
          @update:model-value="toggleStaticLayer"
        />
      </label>

      <!-- Full-width live opacity slider -->
      <label v-if="!isGroup" :class="LAYER_DETAIL_OPACITY_BLOCK_CLASS">
        <span :class="LAYER_DETAIL_OPACITY_TOP_CLASS">
          <span class="layer-detail-opacity-label">不透明度</span>
          <span class="tabular-nums text-[var(--ui-text)]">{{ Math.round(opacityDraft) }}%</span>
        </span>
        <input
          v-model.number="opacityDraft"
          :class="LAYER_DETAIL_SLIDER_CLASS"
          type="range"
          min="0"
          max="100"
          step="1"
          aria-label="图层不透明度"
          @pointerdown="onOpacityPointerDown"
          @input="onOpacityInput"
          @change="onOpacityCommit"
          @pointercancel="onOpacityCommit"
        />
      </label>

      <!-- Drill-down rows (Sketchbook layout + Huashijie Pro subpanels) -->
      <div :class="LAYER_DETAIL_ROWS_CLASS">
        <button
          v-if="!isGroup && caps.blend"
          type="button"
          :class="LAYER_DETAIL_ROW_CLASS"
          data-layer-subview-btn="blend"
          @click="setSubview('blend')"
        >
          <span :class="LAYER_DETAIL_ROW_SIDE_CLASS">
            <span v-html="iconHtml('contrast', 'h-[15px] w-[15px] text-[var(--ui-muted)]')"></span>
            <span>混合模式</span>
          </span>
          <span :class="LAYER_DETAIL_ROW_SIDE_CLASS">
            <span :class="LAYER_DETAIL_ROW_VAL_CLASS">{{ currentBlendLabel }}</span>
            <span v-html="iconHtml('chevron_right', 'h-[15px] w-[15px] text-[var(--ui-muted)]')"></span>
          </span>
        </button>

        <button
          v-if="ops?.setTagColor"
          type="button"
          :class="LAYER_DETAIL_ROW_CLASS"
          data-layer-subview-btn="tag"
          @click="setSubview('tag')"
        >
          <span :class="LAYER_DETAIL_ROW_SIDE_CLASS">
            <span v-html="iconHtml('tag', 'h-[15px] w-[15px] text-[var(--ui-muted)]')"></span>
            <span>标记颜色</span>
          </span>
          <span :class="LAYER_DETAIL_ROW_SIDE_CLASS">
            <span
              class="layer-tag-dot h-2.5 w-2.5 rounded-full border border-[var(--ui-line-control)]"
              :class="{ 'is-empty': !currentTagMeta.cssVar }"
              :style="currentTagMeta.cssVar ? { background: currentTagMeta.cssVar } : undefined"
            ></span>
            <span :class="LAYER_DETAIL_ROW_VAL_CLASS">{{ currentTagMeta.label }}</span>
            <span v-html="iconHtml('chevron_right', 'h-[15px] w-[15px] text-[var(--ui-muted)]')"></span>
          </span>
        </button>

        <button
          v-if="!isGroup && ops?.filterBegin"
          type="button"
          :class="LAYER_DETAIL_ROW_CLASS"
          data-layer-subview-btn="fx"
          :disabled="!canRunFx"
          @click="openFxSubview"
        >
          <span :class="LAYER_DETAIL_ROW_SIDE_CLASS">
            <span v-html="iconHtml('sparkles', 'h-[15px] w-[15px] text-[var(--ui-muted)]')"></span>
            <span>调整与效果 (Fx)</span>
          </span>
          <span :class="LAYER_DETAIL_ROW_SIDE_CLASS">
            <span :class="LAYER_DETAIL_ROW_VAL_CLASS">HSL / 模糊 / 描边</span>
            <span v-html="iconHtml('chevron_right', 'h-[15px] w-[15px] text-[var(--ui-muted)]')"></span>
          </span>
        </button>
      </div>
    </template>

    <!-- ── Grouped Blend Modes Subview ── -->
    <template v-else-if="subview === 'blend'">
      <div :class="LAYER_DETAIL_HEAD_CLASS">
        <button type="button" :class="LAYER_DETAIL_BACK_CLASS" aria-label="返回图层设置" @click="setSubview('main')">
          <span v-html="iconHtml('chevron_left', 'h-[15px] w-[15px]')"></span>
          <span>混合模式</span>
        </button>
        <button type="button" :class="LAYER_DETAIL_DISMISS_CLASS" aria-label="关闭图层设置" @click="handleClose">
          <span v-html="iconHtml('close', 'h-[15px] w-[15px]')"></span>
        </button>
      </div>
      <div :class="LAYER_DETAIL_SUBLIST_CLASS" role="listbox" aria-label="混合模式列表">
        <div v-for="group in groupedBlends" :key="group.id" :class="LAYER_BLEND_GROUP_CLASS">
          <div :class="LAYER_BLEND_GROUP_TITLE_CLASS">{{ group.label }}</div>
          <button
            v-for="mode in group.modes"
            :key="mode.id"
            type="button"
            :class="[LAYER_SUB_ITEM_CLASS, view.blend === mode.id ? LAYER_SUB_ITEM_SELECTED_CLASS : '']"
            :data-blend-mode="mode.id"
            role="option"
            :aria-selected="view.blend === mode.id"
            @click="onPickBlend(mode.id)"
          >
            <span>{{ mode.label }}</span>
            <span
              v-if="view.blend === mode.id"
              class="layer-sub-check"
              v-html="iconHtml('check', 'h-[15px] w-[15px]')"
            ></span>
          </button>
        </div>
      </div>
    </template>

    <!-- ── Color Tag Subview ── -->
    <template v-else-if="subview === 'tag'">
      <div :class="LAYER_DETAIL_HEAD_CLASS">
        <button type="button" :class="LAYER_DETAIL_BACK_CLASS" aria-label="返回图层设置" @click="setSubview('main')">
          <span v-html="iconHtml('chevron_left', 'h-[15px] w-[15px]')"></span>
          <span>图层标记颜色</span>
        </button>
        <button type="button" :class="LAYER_DETAIL_DISMISS_CLASS" aria-label="关闭图层设置" @click="handleClose">
          <span v-html="iconHtml('close', 'h-[15px] w-[15px]')"></span>
        </button>
      </div>
      <div :class="LAYER_DETAIL_SUBLIST_CLASS" role="listbox" aria-label="图层标记颜色">
        <button
          v-for="tag in LAYER_TAG_COLORS"
          :key="tag.id"
          type="button"
          :class="[LAYER_SUB_ITEM_CLASS, view.tagColor === tag.id ? LAYER_SUB_ITEM_SELECTED_CLASS : '']"
          :data-tag-color="tag.id"
          role="option"
          :aria-selected="view.tagColor === tag.id"
          @click="onPickTag(tag.id)"
        >
          <span class="layer-tag-choice inline-flex items-center gap-2">
            <span
              class="layer-tag-swatch h-4 w-4 border border-[var(--ui-line-control)]"
              :class="{ 'is-empty': !tag.cssVar }"
              :style="tag.cssVar ? { background: tag.cssVar } : undefined"
            ></span>
            <span>{{ tag.label }}</span>
          </span>
          <span
            v-if="view.tagColor === tag.id"
            class="layer-sub-check"
            v-html="iconHtml('check', 'h-[15px] w-[15px]')"
          ></span>
        </button>
      </div>
    </template>

    <!-- ── Live-Preview Adjustments & Fx Subview ── -->
    <template v-else-if="subview === 'fx'">
      <div :class="LAYER_DETAIL_HEAD_CLASS">
        <button type="button" :class="LAYER_DETAIL_BACK_CLASS" aria-label="取消并返回" @click="onFxCancel">
          <span v-html="iconHtml('chevron_left', 'h-[15px] w-[15px]')"></span>
          <span>调整与效果</span>
        </button>
        <button type="button" :class="LAYER_DETAIL_DISMISS_CLASS" aria-label="取消并关闭" @click="handleClose">
          <span v-html="iconHtml('close', 'h-[15px] w-[15px]')"></span>
        </button>
      </div>

      <div :class="LAYER_FX_TABS_CLASS" role="tablist">
        <button
          type="button"
          :class="[LAYER_FX_TAB_CLASS, fxTab === 'hsl' ? LAYER_FX_TAB_ACTIVE_CLASS : '']"
          role="tab"
          :aria-selected="fxTab === 'hsl'"
          data-fx-tab="hsl"
          @click="selectFxTab('hsl')"
        >HSL</button>
        <button
          type="button"
          :class="[LAYER_FX_TAB_CLASS, fxTab === 'balance' ? LAYER_FX_TAB_ACTIVE_CLASS : '']"
          role="tab"
          :aria-selected="fxTab === 'balance'"
          data-fx-tab="balance"
          @click="selectFxTab('balance')"
        >色彩平衡</button>
        <button
          type="button"
          :class="[LAYER_FX_TAB_CLASS, fxTab === 'blur' ? LAYER_FX_TAB_ACTIVE_CLASS : '']"
          role="tab"
          :aria-selected="fxTab === 'blur'"
          data-fx-tab="blur"
          @click="selectFxTab('blur')"
        >模糊</button>
        <button
          type="button"
          :class="[LAYER_FX_TAB_CLASS, fxTab === 'edge' ? LAYER_FX_TAB_ACTIVE_CLASS : '']"
          role="tab"
          :aria-selected="fxTab === 'edge'"
          data-fx-tab="edge"
          @click="selectFxTab('edge')"
        >边缘 Fx</button>
      </div>

      <div :class="LAYER_FX_BODY_CLASS">
        <template v-if="fxTab === 'hsl'">
          <label :class="LAYER_FX_CONTROL_CLASS">
            <span :class="LAYER_DETAIL_OPACITY_TOP_CLASS"><span>色相</span><span>{{ fxHsl.hue }}°</span></span>
            <input v-model.number="fxHsl.hue" :class="LAYER_DETAIL_SLIDER_CLASS" type="range" min="-180" max="180" step="1" @input="scheduleFilterPreview" />
          </label>
          <label :class="LAYER_FX_CONTROL_CLASS">
            <span :class="LAYER_DETAIL_OPACITY_TOP_CLASS"><span>饱和度</span><span>{{ fxHsl.saturation }}%</span></span>
            <input v-model.number="fxHsl.saturation" :class="LAYER_DETAIL_SLIDER_CLASS" type="range" min="-100" max="100" step="1" @input="scheduleFilterPreview" />
          </label>
          <label :class="LAYER_FX_CONTROL_CLASS">
            <span :class="LAYER_DETAIL_OPACITY_TOP_CLASS"><span>明度</span><span>{{ fxHsl.lightness }}%</span></span>
            <input v-model.number="fxHsl.lightness" :class="LAYER_DETAIL_SLIDER_CLASS" type="range" min="-100" max="100" step="1" @input="scheduleFilterPreview" />
          </label>
        </template>

        <template v-else-if="fxTab === 'balance'">
          <label :class="LAYER_FX_CONTROL_CLASS">
            <span :class="LAYER_DETAIL_OPACITY_TOP_CLASS"><span>青 / 红</span><span>{{ fxBalance.red }}</span></span>
            <input v-model.number="fxBalance.red" :class="LAYER_DETAIL_SLIDER_CLASS" type="range" min="-100" max="100" step="1" @input="scheduleFilterPreview" />
          </label>
          <label :class="LAYER_FX_CONTROL_CLASS">
            <span :class="LAYER_DETAIL_OPACITY_TOP_CLASS"><span>品红 / 绿</span><span>{{ fxBalance.green }}</span></span>
            <input v-model.number="fxBalance.green" :class="LAYER_DETAIL_SLIDER_CLASS" type="range" min="-100" max="100" step="1" @input="scheduleFilterPreview" />
          </label>
          <label :class="LAYER_FX_CONTROL_CLASS">
            <span :class="LAYER_DETAIL_OPACITY_TOP_CLASS"><span>黄 / 蓝</span><span>{{ fxBalance.blue }}</span></span>
            <input v-model.number="fxBalance.blue" :class="LAYER_DETAIL_SLIDER_CLASS" type="range" min="-100" max="100" step="1" @input="scheduleFilterPreview" />
          </label>
        </template>

        <template v-else-if="fxTab === 'blur'">
          <label :class="LAYER_FX_CONTROL_CLASS">
            <span :class="LAYER_DETAIL_OPACITY_TOP_CLASS"><span>模糊半径</span><span>{{ fxBlur.radius }} px</span></span>
            <input v-model.number="fxBlur.radius" :class="LAYER_DETAIL_SLIDER_CLASS" type="range" min="0" max="40" step="1" @input="scheduleFilterPreview" />
          </label>
        </template>

        <template v-else>
          <div :class="LAYER_FX_MODE_ROW_CLASS">
            <button
              type="button"
              :class="[LAYER_FX_MODE_BTN_CLASS, fxEdge.mode === 'watercolor' ? LAYER_FX_MODE_BTN_ACTIVE_CLASS : '']"
              @click="fxEdge.mode = 'watercolor'; scheduleFilterPreview()"
            >水彩边缘</button>
            <button
              type="button"
              :class="[LAYER_FX_MODE_BTN_CLASS, fxEdge.mode === 'stroke' ? LAYER_FX_MODE_BTN_ACTIVE_CLASS : '']"
              @click="fxEdge.mode = 'stroke'; scheduleFilterPreview()"
            >描边</button>
          </div>
          <label :class="LAYER_FX_CONTROL_CLASS">
            <span :class="LAYER_DETAIL_OPACITY_TOP_CLASS"><span>宽度</span><span>{{ fxEdge.width }} px</span></span>
            <input v-model.number="fxEdge.width" :class="LAYER_DETAIL_SLIDER_CLASS" type="range" min="1" max="20" step="1" @input="scheduleFilterPreview" />
          </label>
          <label :class="LAYER_FX_CONTROL_CLASS">
            <span :class="LAYER_DETAIL_OPACITY_TOP_CLASS"><span>强度</span><span>{{ fxEdge.strength }}%</span></span>
            <input v-model.number="fxEdge.strength" :class="LAYER_DETAIL_SLIDER_CLASS" type="range" min="0" max="100" step="1" @input="scheduleFilterPreview" />
          </label>
          <label :class="LAYER_FX_CONTROL_CLASS">
            <span :class="LAYER_DETAIL_OPACITY_TOP_CLASS"><span>硬度</span><span>{{ fxEdge.hardness }}%</span></span>
            <input v-model.number="fxEdge.hardness" :class="LAYER_DETAIL_SLIDER_CLASS" type="range" min="0" max="100" step="1" @input="scheduleFilterPreview" />
          </label>
          <div v-if="fxEdge.mode === 'stroke'" :class="LAYER_FX_SWATCHES_CLASS">
            <span :class="LAYER_FX_SWATCH_LABEL_CLASS">描边色</span>
            <button
              v-for="swatch in EDGE_SWATCHES"
              :key="swatch.label"
              type="button"
              :class="[LAYER_FX_SWATCH_CLASS, isSameRgba(fxEdge.color, swatch.rgba) ? LAYER_FX_SWATCH_ACTIVE_CLASS : '']"
              :style="{ background: swatch.cssVar }"
              :title="swatch.label"
              :aria-label="swatch.label"
              @click="fxEdge.color = [...swatch.rgba]; scheduleFilterPreview()"
            ></button>
          </div>
        </template>
      </div>

      <div :class="LAYER_FX_FOOTER_CLASS">
        <button type="button" :class="LAYER_FX_BTN_CLASS" @click="onFxReset">重置</button>
        <button type="button" :class="LAYER_FX_BTN_CLASS" data-fx-cancel @click="onFxCancel">取消</button>
        <button type="button" :class="[LAYER_FX_BTN_CLASS, LAYER_FX_BTN_PRIMARY_CLASS]" data-fx-apply @click="onFxCommit">应用</button>
      </div>
    </template>
  </div>
</template>
