<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
/**
 * Gallery appearance controls: import a background from the library or a file,
 * clear it, and set brightness from 0 (plain gallery) to 100 (full image).
 */
import { onMounted, ref } from "vue";
import type { GalleryDocument, GalleryLibrary } from "@hcp/gallery";
import { pickCover, type CoverItem } from "../ui/cover-dialog";
import { openDialog } from "../ui/dialog";
import { notify } from "../ui/feedback";
import {
  clampBrightness,
  clearGalleryBackground,
  loadGalleryBackground,
  prepareBackgroundBlob,
  saveGalleryBackground,
  showGalleryBackground,
} from "./gallery-background";

const props = defineProps<{ library: GalleryLibrary }>();

const hasImage = ref(false);
const brightness = ref(100);
const fileInput = ref<HTMLInputElement | null>(null);
let currentBlob: Blob | null = null;

/** Reloads the saved background into the controls. */
async function syncFromStore(): Promise<void> {
  const saved = await loadGalleryBackground();
  currentBlob = saved?.blob ?? null;
  hasImage.value = !!saved;
  brightness.value = saved?.brightness ?? 100;
}

/** Saves a new image at the current brightness and paints it immediately. */
async function commitImage(blob: Blob): Promise<void> {
  const prepared = await prepareBackgroundBlob(blob);
  const nextBrightness = hasImage.value ? brightness.value : 100;
  await saveGalleryBackground({ blob: prepared, brightness: nextBrightness });
  currentBlob = prepared;
  hasImage.value = true;
  brightness.value = nextBrightness;
  showGalleryBackground(prepared, nextBrightness);
}

/** Collects live gallery works that have a thumbnail, across every folder. */
async function libraryItems(): Promise<{ items: CoverItem[]; urls: string[]; docs: GalleryDocument[] }> {
  const docs: GalleryDocument[] = [];
  for (const folder of props.library.listFolders()) {
    docs.push(...props.library.listDocuments(folder.id));
  }
  const items: CoverItem[] = [];
  const urls: string[] = [];
  for (const doc of docs) {
    const url = await props.library.thumbObjectUrl(doc);
    if (url) urls.push(url);
    items.push({ id: doc.id, title: doc.title, url });
  }
  return { items, urls, docs };
}

/** Asks whether the background comes from the gallery or from a file. */
async function chooseSource(): Promise<"library" | "file" | null> {
  const choice = await openDialog({
    title: "导入图库背景",
    message: "从图库选一张作品，或从相册、文件里选一张图片。",
    buttons: [
      { label: "取消", value: "cancel" },
      { label: "从图库选择", value: "library" },
      { label: "从相册或文件选择", value: "file", primary: true },
    ],
  }).result;
  if (choice === "library" || choice === "file") return choice;
  return null;
}

/** Opens the gallery thumbnail grid and stores the chosen preview as the background. */
async function importFromLibrary(): Promise<void> {
  const { items, urls, docs } = await libraryItems();
  try {
    if (!items.length) {
      notify("图库里还没有作品，先新建或导入一张再设背景", "info");
      return;
    }
    const choice = await pickCover({
      title: "图库背景",
      message: "选一张作品作为图库背景。",
      items,
      confirmLabel: "设为背景",
    });
    if (!choice || choice.kind !== "pick") return;
    const doc = docs.find((entry) => entry.id === choice.id);
    if (!doc) return;
    const url = await props.library.thumbObjectUrl(doc);
    if (!url) {
      notify("这张作品没有预览，换一张再试", "warn");
      return;
    }
    try {
      const blob = await fetch(url).then((response) => response.blob());
      await commitImage(blob);
    } finally {
      URL.revokeObjectURL(url);
    }
  } finally {
    for (const url of urls) URL.revokeObjectURL(url);
  }
}

/** Starts the import flow: source choice, then gallery grid or the system picker. */
async function onImportClick(): Promise<void> {
  try {
    const source = await chooseSource();
    if (source === "library") {
      await importFromLibrary();
      return;
    }
    if (source === "file") fileInput.value?.click();
  } catch (err) {
    notify(`导入失败：${err instanceof Error ? err.message : String(err)}`, "error");
  }
}

/** Reads the system file picker and stores the chosen picture. */
async function onFileChange(): Promise<void> {
  const file = fileInput.value?.files?.[0];
  if (fileInput.value) fileInput.value.value = "";
  if (!file) return;
  if (!file.type.startsWith("image/")) {
    notify("请选择一张图片", "warn");
    return;
  }
  try {
    await commitImage(file);
  } catch (err) {
    notify(`导入失败：${err instanceof Error ? err.message : String(err)}`, "error");
  }
}

/** Updates brightness on screen and writes it beside the stored image. */
async function onBrightnessInput(event: Event): Promise<void> {
  const next = clampBrightness(Number((event.target as HTMLInputElement).value));
  brightness.value = next;
  if (!currentBlob) return;
  showGalleryBackground(currentBlob, next);
  await saveGalleryBackground({ blob: currentBlob, brightness: next });
}

/** Removes the background image and returns the gallery to its plain background. */
async function onClear(): Promise<void> {
  await clearGalleryBackground();
  currentBlob = null;
  hasImage.value = false;
  brightness.value = 100;
  showGalleryBackground(null, 100);
}

onMounted(() => {
  void syncFromStore().catch((err) => {
    notify(`无法读取图库背景：${err instanceof Error ? err.message : String(err)}`, "error");
  });
});
</script>

<template>
  <h3 class="settings-section-title">图库背景</h3>
  <p class="settings-section-text">
    导入一张作品或图片作为图库背景。亮度 100 是原图，0 与没有背景图时相同。
  </p>
  <div class="gallery-bg-actions">
    <button type="button" class="ui-btn is-primary" @click="onImportClick">导入</button>
    <button v-if="hasImage" type="button" class="ui-btn" @click="onClear">清除</button>
  </div>
  <label class="settings-field gallery-bg-brightness">
    <span class="settings-field-label">背景亮度</span>
    <input
      type="range"
      min="0"
      max="100"
      step="1"
      :value="brightness"
      :disabled="!hasImage"
      aria-label="背景亮度"
      @input="onBrightnessInput"
    />
    <span class="gallery-bg-brightness-value">{{ brightness }}</span>
  </label>
  <input
    ref="fileInput"
    type="file"
    accept="image/*"
    hidden
    @change="onFileChange"
  />
</template>
