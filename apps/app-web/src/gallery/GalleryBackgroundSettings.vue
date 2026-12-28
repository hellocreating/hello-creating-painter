<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
/**
 * Gallery appearance controls: import a background from the library or a file,
 * clear it, set brightness, scale it, and start moving it on the gallery page.
 */
import { onMounted, ref } from "vue";
import {
  SETTINGS_FIELD_CLASS,
  SETTINGS_FIELD_LABEL_CLASS,
  SETTINGS_SECTION_TEXT_CLASS,
  SETTINGS_SECTION_TITLE_CLASS,
} from "../ui/settings-tw";
import { UI_BTN_CLASS } from "../ui/ui-tw";
import type { GalleryLibrary } from "@hcp/gallery";
import { openDialog } from "../ui/dialog";
import { notify } from "../ui/feedback";
import {
  clampBackgroundScale,
  clampBrightness,
  clearGalleryBackground,
  getGalleryBackgroundPlacement,
  loadGalleryBackground,
  prepareBackgroundBlob,
  saveGalleryBackground,
  saveGalleryBackgroundPlacement,
  showGalleryBackground,
} from "./gallery-background";
import { beginBackgroundAdjust } from "./gallery-background-adjust";
import { beginBackgroundPick } from "./gallery-background-pick";

const props = defineProps<{ library: GalleryLibrary }>();
const emit = defineEmits<{ (e: "pick-from-gallery"): void; (e: "adjust-background"): void }>();

const hasImage = ref(false);
const brightness = ref(100);
const scalePercent = ref(100);
const fileInput = ref<HTMLInputElement | null>(null);
let currentBlob: Blob | null = null;

/** Reloads the saved background into the controls. */
async function syncFromStore(): Promise<void> {
  const saved = await loadGalleryBackground();
  currentBlob = saved?.blob ?? null;
  hasImage.value = !!saved;
  brightness.value = saved?.brightness ?? 100;
  scalePercent.value = Math.round((saved?.scale ?? 1) * 100);
}

/** Saves a new image fitted to the page and paints it immediately. */
async function commitImage(blob: Blob): Promise<void> {
  const prepared = await prepareBackgroundBlob(blob);
  const nextBrightness = hasImage.value ? brightness.value : 100;
  const placement = { scale: 1, offsetX: 0, offsetY: 0 };
  await saveGalleryBackground({ blob: prepared, brightness: nextBrightness, ...placement });
  currentBlob = prepared;
  hasImage.value = true;
  brightness.value = nextBrightness;
  scalePercent.value = 100;
  showGalleryBackground(prepared, nextBrightness, placement);
}

/** True when at least one live gallery work can be chosen as the background. */
function hasLiveDocuments(): boolean {
  return props.library.listFolders().some((folder) => props.library.listDocuments(folder.id).length > 0);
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

/** Closes settings and lets the user click a work on the gallery page. */
function importFromLibrary(): void {
  if (!hasLiveDocuments()) {
    notify("图库里还没有作品，先新建或导入一张再设背景", "info");
    return;
  }
  beginBackgroundPick();
  emit("pick-from-gallery");
}

/** Starts the import flow: source choice, then the gallery page or the system picker. */
async function onImportClick(): Promise<void> {
  try {
    const source = await chooseSource();
    if (source === "library") {
      importFromLibrary();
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
  const placement = getGalleryBackgroundPlacement();
  showGalleryBackground(currentBlob, next, placement);
  await saveGalleryBackground({ blob: currentBlob, brightness: next, ...placement });
}

/** Scales the background. 100 fits it inside the page and can leave margins. */
async function onScaleInput(event: Event): Promise<void> {
  const next = clampBackgroundScale(Number((event.target as HTMLInputElement).value) / 100);
  scalePercent.value = Math.round(next * 100);
  if (!currentBlob) return;
  const placement = { ...getGalleryBackgroundPlacement(), scale: next };
  await saveGalleryBackgroundPlacement(placement);
}

/** Closes settings and lets the user drag the background on the gallery page. */
function onAdjustClick(): void {
  if (!hasImage.value) return;
  beginBackgroundAdjust();
  emit("adjust-background");
}

/** Removes the background image and returns the gallery to its plain background. */
async function onClear(): Promise<void> {
  await clearGalleryBackground();
  currentBlob = null;
  hasImage.value = false;
  brightness.value = 100;
  scalePercent.value = 100;
  showGalleryBackground(null, 100);
}

onMounted(() => {
  void syncFromStore().catch((err) => {
    notify(`无法读取图库背景：${err instanceof Error ? err.message : String(err)}`, "error");
  });
});
</script>

<template>
  <h3 :class="SETTINGS_SECTION_TITLE_CLASS">图库背景</h3>
  <p :class="SETTINGS_SECTION_TEXT_CLASS">
    导入一张作品或图片作为图库背景。背景按比例完整放入页面，可以留白，也可以缩放和移动。亮度 100 是原图，0 与没有背景图时相同。
  </p>
  <div class="mb-3 flex gap-2">
    <button type="button" :class="[UI_BTN_CLASS, 'is-primary !rounded-lg']" @click="onImportClick">导入</button>
    <button v-if="hasImage" type="button" :class="[UI_BTN_CLASS, '!rounded-lg']" @click="onClear">清除</button>
    <button v-if="hasImage" type="button" :class="[UI_BTN_CLASS, '!rounded-lg']" @click="onAdjustClick">移动背景</button>
  </div>
  <label :class="[SETTINGS_FIELD_CLASS, 'gallery-bg-brightness']">
    <span :class="SETTINGS_FIELD_LABEL_CLASS">背景亮度</span>
    <input
      class="min-w-0 flex-1"
      type="range"
      min="0"
      max="100"
      step="1"
      :value="brightness"
      :disabled="!hasImage"
      aria-label="背景亮度"
      @input="onBrightnessInput"
    />
    <span class="gallery-bg-brightness-value w-[2.2em] text-right tabular-nums">{{ brightness }}</span>
  </label>
  <label :class="[SETTINGS_FIELD_CLASS, 'gallery-bg-brightness']">
    <span :class="SETTINGS_FIELD_LABEL_CLASS">背景缩放</span>
    <input
      class="min-w-0 flex-1"
      type="range"
      min="25"
      max="400"
      step="1"
      :value="scalePercent"
      :disabled="!hasImage"
      aria-label="背景缩放"
      @input="onScaleInput"
    />
    <span class="gallery-bg-brightness-value w-[2.2em] text-right tabular-nums">{{ scalePercent }}</span>
  </label>
  <input
    ref="fileInput"
    type="file"
    accept="image/*"
    hidden
    @change="onFileChange"
  />
</template>
