<!-- SPDX-FileCopyrightText: 2026 baitang_bt -->
<!-- SPDX-License-Identifier: MPL-2.0 -->

<script setup lang="ts">
import { onMounted, reactive, ref } from "vue";
import { FONT_CATALOG, formatFontBytes, type FontCatalogEntry } from "../fonts/font-catalog";
import {
  downloadCatalogFont,
  ensureFontLoaded,
  importLocalFont,
  listStoredFonts,
  type StoredFontMeta,
} from "../fonts/font-store";
import { rasterizeTextLayer } from "./text-rasterizer";
import { createDefaultTextMeta, type TextLayerMeta } from "./text-state";

const props = defineProps<{
  docWidth: number;
  docHeight: number;
  initialColor?: string;
  initialMeta?: TextLayerMeta | null;
}>();

const emit = defineEmits<{
  (e: "cancel"): void;
  (e: "commit", payload: { meta: TextLayerMeta; image: ImageData; rasterize: boolean }): void;
}>();

const meta = reactive<TextLayerMeta>(
  props.initialMeta
    ? { ...props.initialMeta }
    : createDefaultTextMeta(props.docWidth, props.docHeight, props.initialColor ?? "#000000"),
);

const storedFonts = ref<StoredFontMeta[]>([]);
const downloadingId = ref<string | null>(null);
const downloadPct = ref(0);
const statusText = ref("");
const fileInput = ref<HTMLInputElement | null>(null);

/** Refreshes locally downloaded and user-imported fonts. */
async function refreshFonts(): Promise<void> {
  storedFonts.value = await listStoredFonts();
}

function isDownloaded(id: string): boolean {
  return storedFonts.value.some((item) => item.id === id);
}

/** Selects a font that is already stored locally (or system default). */
async function selectFont(id: string, family: string): Promise<void> {
  meta.fontId = id;
  meta.fontFamily = family;
  await ensureFontLoaded(id);
}

/** Downloads an open-source catalog font on demand, then selects it. */
async function downloadFont(entry: FontCatalogEntry): Promise<void> {
  downloadingId.value = entry.id;
  downloadPct.value = 0;
  statusText.value = `正在下载 ${entry.label}…`;
  try {
    await downloadCatalogFont(entry, (loaded, total) => {
      downloadPct.value = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 0;
    });
    await refreshFonts();
    await selectFont(entry.id, entry.family);
    statusText.value = `已下载并启用：${entry.label}`;
  } catch (err) {
    statusText.value = err instanceof Error ? err.message : "字体下载失败";
  } finally {
    downloadingId.value = null;
  }
}

/** Imports a user-chosen `.ttf` / `.otf` / `.woff2` font file. */
async function onImportFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  try {
    const saved = await importLocalFont(file);
    await refreshFonts();
    await selectFont(saved.id, saved.family);
    statusText.value = `已导入字体：${saved.label}`;
  } catch (err) {
    statusText.value = err instanceof Error ? err.message : "导入字体失败";
  }
}

/** Renders the current text box and commits it as an editable text layer or raster layer. */
async function finish(rasterize: boolean): Promise<void> {
  const snapshot: TextLayerMeta = { ...meta };
  const image = await rasterizeTextLayer(snapshot, props.docWidth, props.docHeight);
  emit("commit", { meta: snapshot, image, rasterize });
}

onMounted(() => {
  void refreshFonts();
});
</script>

<template>
  <div class="pointer-events-none fixed inset-x-3 bottom-4 z-[60] flex justify-center" role="dialog" aria-label="文字工具">
    <div class="pointer-events-auto flex w-[min(680px,100%)] flex-col gap-2 rounded-xl border border-white/14 bg-[rgba(24,26,32,0.96)] p-3 text-xs text-[#f0f2f5]">
      <textarea
        v-model="meta.text"
        class="box-border w-full rounded-lg border border-white/18 bg-white/6 p-2 text-sm text-inherit"
        rows="2"
        placeholder="输入文字（支持中 / 英 / 日）"
      />
      <div class="flex flex-wrap items-center gap-2">
        <label>字号 <input v-model.number="meta.fontSize" type="number" min="8" max="512" /></label>
        <label>色 <input v-model="meta.color" type="color" /></label>
        <label>描边 <input v-model.number="meta.strokeWidth" type="number" min="0" max="32" /></label>
        <label><input v-model="meta.shadowEnabled" type="checkbox" /> 阴影</label>
        <label><input v-model="meta.italic" type="checkbox" /> 斜体</label>
        <label><input v-model="meta.underline" type="checkbox" /> 下划线</label>
        <select v-model="meta.align">
          <option value="left">左对齐</option>
          <option value="center">居中</option>
          <option value="right">右对齐</option>
        </select>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <button
          type="button"
          class="cursor-pointer rounded-md border border-white/16 bg-white/6 px-2.5 py-[5px] text-inherit"
          @click="selectFont('system', 'system-ui, sans-serif')"
        >
          系统默认
        </button>
        <button
          v-for="item in FONT_CATALOG"
          :key="item.id"
          type="button"
          class="cursor-pointer rounded-md border px-2.5 py-[5px] text-inherit"
          :class="meta.fontId === item.id ? 'border-[#2f7df6] bg-[#2f7df6]' : 'border-white/16 bg-white/6'"
          @click="isDownloaded(item.id) ? selectFont(item.id, item.family) : downloadFont(item)"
        >
          {{ item.label }}
          <span v-if="!isDownloaded(item.id)" class="ml-1 text-[11px] opacity-72">
            {{ downloadingId === item.id ? `${downloadPct}%` : `下载 ${formatFontBytes(item.sizeBytes)}` }}
          </span>
        </button>
        <button
          type="button"
          class="cursor-pointer rounded-md border border-white/16 bg-white/6 px-2.5 py-[5px] text-inherit"
          @click="fileInput?.click()"
        >
          导入字体
        </button>
        <input
          ref="fileInput"
          type="file"
          accept=".ttf,.otf,.woff2"
          hidden
          @change="onImportFile"
        />
      </div>

      <p v-if="statusText" class="m-0 opacity-75">{{ statusText }}</p>

      <div class="flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          class="cursor-pointer rounded-md border border-white/16 bg-white/6 px-2.5 py-[5px] text-inherit"
          @click="emit('cancel')"
        >
          取消
        </button>
        <button
          type="button"
          class="cursor-pointer rounded-md border border-white/16 bg-white/6 px-2.5 py-[5px] text-inherit"
          @click="finish(true)"
        >
          栅格化
        </button>
        <button
          type="button"
          class="cursor-pointer rounded-md border border-[#2f7df6] bg-[#2f7df6] px-2.5 py-[5px] text-inherit"
          @click="finish(false)"
        >
          完成
        </button>
      </div>
    </div>
  </div>
</template>
