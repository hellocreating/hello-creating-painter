<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
/**
 * Scrollable filter picker opened from layer properties.
 * Choosing a row does not change pixels; the host starts the preview session.
 */
import { iconHtml } from "../icons";
import { FILTER_CATALOG, type FilterId } from "./filter-catalog";

defineProps<{
  open: boolean;
}>();

const emit = defineEmits<{
  (e: "close"): void;
  (e: "pick", id: FilterId): void;
}>();

/** Closes the list without selecting a filter. */
function onClose(): void {
  emit("close");
}

/** Forwards the chosen filter id to the host. */
function onPick(id: FilterId): void {
  emit("pick", id);
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="filter-list"
      role="dialog"
      aria-label="滤镜"
      data-filter-list
      @pointerdown.stop
    >
      <div class="filter-list-head">
        <span class="filter-list-title">滤镜</span>
        <button type="button" class="filter-list-close" aria-label="关闭滤镜列表" @click="onClose">
          <span v-html="iconHtml('close', 'filter-list-close-icon')"></span>
        </button>
      </div>
      <div class="filter-list-body" role="listbox" aria-label="滤镜列表">
        <button
          v-for="item in FILTER_CATALOG"
          :key="item.id"
          type="button"
          class="filter-list-item"
          role="option"
          :data-filter-id="item.id"
          @click="onPick(item.id)"
        >
          <span>{{ item.label }}</span>
          <span v-html="iconHtml('chevron_right', 'filter-list-arrow')"></span>
        </button>
      </div>
    </div>
  </Teleport>
</template>
