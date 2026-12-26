<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
/**
 * Floating layer properties panel combining Sketchbook's compact 4-column action
 * grid + opacity slider + drill-down rows with grouped blend modes and
 * 8-color tags, plus alpha-lock, clipping mask, reference, select-alpha,
 * fill, invert, and a filter entry that opens the board filter list.
 */
import { computed, onBeforeUnmount, ref, watch } from "vue";
import {
  LAYER_BLEND_MODES,
  type LayerBlendGroup,
  type LayerBlendMode,
  type LayerTagColor,
} from "@hcp/brush-api";
import { iconHtml } from "../icons";
import UiSwitch from "../ui/UiSwitch.vue";
import {
  animationSnapshot,
  onAnimationChange,
  runAnimation,
} from "../animation/animation-state";
import {
  LAYER_TAG_COLORS,
  type LayerOps,
  type LayerPanelCapabilities,
  type LayerView,
} from "./layer-types";

type Subview = "main" | "blend" | "tag";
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
  (e: "openFilters"): void;
}>();

const panelEl = ref<HTMLElement | null>(null);
const subview = ref<Subview>("main");

/** Live opacity percentage while the slider is dragged. */
const opacityDraft = ref(Math.round(props.view.opacity * 100));
let opacityDragging = false;
let opacityPreviewRaf = 0;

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
/** Paint layers that are unlocked and backed by a preview session can open the filter list. */
const canOpenFilters = computed(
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

/** Opens the board filter list for this paint layer. Pixels change only after a filter is chosen. */
function openFilters(): void {
  if (!canOpenFilters.value) return;
  emit("openFilters");
}

/** Switches the properties panel between the main list and a drill-down page. */
function setSubview(next: Subview): void {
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
  emit("close");
}

watch(
  () => props.view.id,
  () => {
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
});

defineExpose({ panelEl });
</script>

<template>
  <div
    ref="panelEl"
    class="layer-detail"
    role="dialog"
    aria-label="图层设置"
    :style="{ ...popoverStyle, position: 'fixed' }"
    @pointerdown.stop
  >
    <!-- ── Main Properties View ── -->
    <template v-if="subview === 'main'">
      <div class="layer-detail-head">
        <span
          class="layer-detail-name"
          data-detail-rename
          role="button"
          tabindex="0"
          title="点击重命名图层"
          @click="emit('rename', $event.currentTarget as HTMLElement)"
          @keydown.enter.prevent="emit('rename', $event.currentTarget as HTMLElement)"
          @keydown.space.prevent="emit('rename', $event.currentTarget as HTMLElement)"
        >
          <span class="layer-detail-name-text">{{ view.name }}</span>
          <span class="layer-detail-edit-hint" v-html="iconHtml('edit', 'layer-detail-edit-icon')"></span>
        </span>
        <span class="layer-detail-index">{{ indexLabel }}</span>
        <button type="button" class="layer-detail-dismiss" aria-label="关闭图层设置" @click="handleClose">
          <span v-html="iconHtml('close', 'layer-detail-close-icon')"></span>
        </button>
      </div>

      <div class="layer-detail-grid">
        <button
          v-for="item in gridActions"
          :key="item.id"
          type="button"
          class="layer-detail-action"
          :class="{ 'is-active': item.active, 'is-danger': item.id === 'delete' }"
          :data-layer-prop-action="item.id"
          :disabled="item.disabled"
          @click="onGridAction(item.id)"
        >
          <span v-html="iconHtml(item.icon, 'layer-detail-icon')"></span>
          <span>{{ item.label }}</span>
        </button>
      </div>

      <!-- Compact secondary utilities (Procreate/Huashijie extras) -->
      <div v-if="!isGroup" class="layer-detail-pills">
        <button
          type="button"
          class="layer-detail-pill"
          data-layer-prop-action="selectAlpha"
          :disabled="!ops?.selectAlpha"
          @click="ops?.selectAlpha?.(view.id)"
        >
          <span v-html="iconHtml('select_alpha', 'layer-detail-pill-icon')"></span><span>选区</span>
        </button>
        <button
          type="button"
          class="layer-detail-pill"
          data-layer-prop-action="invert"
          :disabled="view.locked || !ops?.invert"
          @click="ops?.invert?.(view.id)"
        >
          <span v-html="iconHtml('invert_colors', 'layer-detail-pill-icon')"></span><span>反相</span>
        </button>
        <button
          v-if="caps.masks"
          type="button"
          class="layer-detail-pill"
          :class="{ 'is-active': view.maskEnabled }"
          :aria-pressed="view.maskEnabled"
          data-layer-prop-action="mask"
          @click="ops?.toggleMask(view.id)"
        >
          <span v-html="iconHtml('contrast', 'layer-detail-pill-icon')"></span>
          <span>{{ view.maskEnabled ? "蒙版开" : "蒙版" }}</span>
        </button>
        <button
          v-if="caps.masks && view.maskEnabled"
          type="button"
          class="layer-detail-pill"
          :class="{ 'is-active': maskEditing }"
          :aria-pressed="maskEditing"
          data-layer-prop-action="maskEdit"
          @click="ops?.toggleMaskEditing(view.id)"
        >
          <span v-html="iconHtml('brush', 'layer-detail-pill-icon')"></span>
          <span>{{ maskEditing ? "退蒙版" : "画蒙版" }}</span>
        </button>
        <button
          v-if="caps.groups"
          type="button"
          class="layer-detail-pill"
          data-layer-prop-action="groupToggle"
          @click="view.parentId ? ops?.unparent(view.id) : ops?.wrapInGroup(view.id)"
        >
          <span v-html="iconHtml(view.parentId ? 'folder_off' : 'create_new_folder', 'layer-detail-pill-icon')"></span>
          <span>{{ view.parentId ? "移出组" : "编组" }}</span>
        </button>
        <button
          type="button"
          class="layer-detail-pill"
          :disabled="!canUp"
          aria-label="上移图层"
          @click="ops?.action('up')"
        >
          <span v-html="iconHtml('arrow_upward', 'layer-detail-pill-icon')"></span><span>上移</span>
        </button>
        <button
          type="button"
          class="layer-detail-pill"
          :disabled="!canDown"
          aria-label="下移图层"
          @click="ops?.action('down')"
        >
          <span v-html="iconHtml('arrow_downward', 'layer-detail-pill-icon')"></span><span>下移</span>
        </button>
        <button
          v-if="canDeleteHidden && ops?.deleteHidden"
          type="button"
          class="layer-detail-pill"
          data-layer-prop-action="deleteHidden"
          @click="ops?.deleteHidden?.()"
        >
          <span v-html="iconHtml('delete_hidden', 'layer-detail-pill-icon')"></span><span>删隐藏</span>
        </button>
      </div>

      <div class="layer-detail-divider" aria-hidden="true"></div>

      <label v-if="animLayerRow" class="layer-detail-row layer-detail-static-row">
        <span>静态层（背景/前景）</span>
        <UiSwitch
          :model-value="!animLayerRow.animated"
          label="静态层开关"
          @update:model-value="toggleStaticLayer"
        />
      </label>

      <!-- Full-width live opacity slider -->
      <label v-if="!isGroup" class="layer-detail-opacity-block">
        <span class="layer-detail-opacity-top">
          <span class="layer-detail-opacity-label">不透明度</span>
          <span class="layer-detail-opacity-value">{{ Math.round(opacityDraft) }}%</span>
        </span>
        <input
          v-model.number="opacityDraft"
          class="layer-detail-slider"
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
      <div class="layer-detail-rows">
        <button
          v-if="!isGroup && caps.blend"
          type="button"
          class="layer-detail-row"
          data-layer-subview-btn="blend"
          @click="setSubview('blend')"
        >
          <span class="layer-detail-row-left">
            <span v-html="iconHtml('contrast', 'layer-detail-row-icon')"></span>
            <span>混合模式</span>
          </span>
          <span class="layer-detail-row-right">
            <span class="layer-detail-row-val">{{ currentBlendLabel }}</span>
            <span v-html="iconHtml('chevron_right', 'layer-detail-row-arrow')"></span>
          </span>
        </button>

        <button
          v-if="ops?.setTagColor"
          type="button"
          class="layer-detail-row"
          data-layer-subview-btn="tag"
          @click="setSubview('tag')"
        >
          <span class="layer-detail-row-left">
            <span v-html="iconHtml('tag', 'layer-detail-row-icon')"></span>
            <span>标记颜色</span>
          </span>
          <span class="layer-detail-row-right">
            <span
              class="layer-tag-dot"
              :class="{ 'is-empty': !currentTagMeta.cssVar }"
              :style="currentTagMeta.cssVar ? { background: currentTagMeta.cssVar } : undefined"
            ></span>
            <span class="layer-detail-row-val">{{ currentTagMeta.label }}</span>
            <span v-html="iconHtml('chevron_right', 'layer-detail-row-arrow')"></span>
          </span>
        </button>

        <button
          v-if="!isGroup && ops?.filterBegin"
          type="button"
          class="layer-detail-row"
          data-layer-subview-btn="filters"
          :disabled="!canOpenFilters"
          @click="openFilters"
        >
          <span class="layer-detail-row-left">
            <span v-html="iconHtml('sparkles', 'layer-detail-row-icon')"></span>
            <span>滤镜</span>
          </span>
          <span class="layer-detail-row-right">
            <span v-html="iconHtml('chevron_right', 'layer-detail-row-arrow')"></span>
          </span>
        </button>
      </div>
    </template>

    <!-- ── Grouped Blend Modes Subview ── -->
    <template v-else-if="subview === 'blend'">
      <div class="layer-detail-subhead">
        <button type="button" class="layer-detail-back" aria-label="返回图层设置" @click="setSubview('main')">
          <span v-html="iconHtml('chevron_left', 'layer-detail-close-icon')"></span>
          <span>混合模式</span>
        </button>
        <button type="button" class="layer-detail-dismiss" aria-label="关闭图层设置" @click="handleClose">
          <span v-html="iconHtml('close', 'layer-detail-close-icon')"></span>
        </button>
      </div>
      <div class="layer-detail-sublist" role="listbox" aria-label="混合模式列表">
        <div v-for="group in groupedBlends" :key="group.id" class="layer-blend-group">
          <div class="layer-blend-group-title">{{ group.label }}</div>
          <button
            v-for="mode in group.modes"
            :key="mode.id"
            type="button"
            class="layer-sub-item"
            :class="{ 'is-selected': view.blend === mode.id }"
            :data-blend-mode="mode.id"
            role="option"
            :aria-selected="view.blend === mode.id"
            @click="onPickBlend(mode.id)"
          >
            <span>{{ mode.label }}</span>
            <span
              v-if="view.blend === mode.id"
              class="layer-sub-check"
              v-html="iconHtml('check', 'layer-sub-check-icon')"
            ></span>
          </button>
        </div>
      </div>
    </template>

    <!-- ── Color Tag Subview ── -->
    <template v-else-if="subview === 'tag'">
      <div class="layer-detail-subhead">
        <button type="button" class="layer-detail-back" aria-label="返回图层设置" @click="setSubview('main')">
          <span v-html="iconHtml('chevron_left', 'layer-detail-close-icon')"></span>
          <span>图层标记颜色</span>
        </button>
        <button type="button" class="layer-detail-dismiss" aria-label="关闭图层设置" @click="handleClose">
          <span v-html="iconHtml('close', 'layer-detail-close-icon')"></span>
        </button>
      </div>
      <div class="layer-detail-sublist" role="listbox" aria-label="图层标记颜色">
        <button
          v-for="tag in LAYER_TAG_COLORS"
          :key="tag.id"
          type="button"
          class="layer-sub-item"
          :class="{ 'is-selected': view.tagColor === tag.id }"
          :data-tag-color="tag.id"
          role="option"
          :aria-selected="view.tagColor === tag.id"
          @click="onPickTag(tag.id)"
        >
          <span class="layer-tag-choice">
            <span
              class="layer-tag-swatch"
              :class="{ 'is-empty': !tag.cssVar }"
              :style="tag.cssVar ? { background: tag.cssVar } : undefined"
            ></span>
            <span>{{ tag.label }}</span>
          </span>
          <span
            v-if="view.tagColor === tag.id"
            class="layer-sub-check"
            v-html="iconHtml('check', 'layer-sub-check-icon')"
          ></span>
        </button>
      </div>
    </template>
  </div>
</template>
