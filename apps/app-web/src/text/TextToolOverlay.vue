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
  <div class="text-tool-overlay" role="dialog" aria-label="文字工具">
    <div class="text-tool-bar">
      <textarea
        v-model="meta.text"
        class="text-tool-input"
        rows="2"
        placeholder="输入文字（支持中 / 英 / 日）"
      />
      <div class="text-tool-row">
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

      <div class="text-tool-fonts">
        <button type="button" @click="selectFont('system', 'system-ui, sans-serif')">系统默认</button>
        <button
          v-for="item in FONT_CATALOG"
          :key="item.id"
          type="button"
          :class="{ active: meta.fontId === item.id }"
          @click="isDownloaded(item.id) ? selectFont(item.id, item.family) : downloadFont(item)"
        >
          {{ item.label }}
          <span v-if="!isDownloaded(item.id)" class="font-dl">
            {{ downloadingId === item.id ? `${downloadPct}%` : `下载 ${formatFontBytes(item.sizeBytes)}` }}
          </span>
        </button>
        <button type="button" @click="fileInput?.click()">导入字体</button>
        <input
          ref="fileInput"
          type="file"
          accept=".ttf,.otf,.woff2"
          hidden
          @change="onImportFile"
        />
      </div>

      <p v-if="statusText" class="text-tool-status">{{ statusText }}</p>

      <div class="text-tool-actions">
        <button type="button" @click="emit('cancel')">取消</button>
        <button type="button" @click="finish(true)">栅格化</button>
        <button type="button" class="primary" @click="finish(false)">完成</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.text-tool-overlay {
  position: fixed;
  inset: auto 12px 16px 12px;
  z-index: 60;
  display: flex;
  justify-content: center;
  pointer-events: none;
}
.text-tool-bar {
  pointer-events: auto;
  width: min(680px, 100%);
  padding: 12px;
  border-radius: 12px;
  background: rgba(24, 26, 32, 0.96);
  border: 1px solid rgba(255, 255, 255, 0.14);
  display: flex;
  flex-direction: column;
  gap: 8px;
  color: #f0f2f5;
  font-size: 12px;
}
.text-tool-input {
  width: 100%;
  box-sizing: border-box;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  background: rgba(255, 255, 255, 0.06);
  color: inherit;
  padding: 8px;
  font-size: 14px;
}
.text-tool-row,
.text-tool-fonts,
.text-tool-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.text-tool-actions {
  justify-content: flex-end;
}
.text-tool-fonts button,
.text-tool-actions button {
  padding: 5px 10px;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(255, 255, 255, 0.06);
  color: inherit;
  cursor: pointer;
}
.text-tool-fonts button.active,
.text-tool-actions button.primary {
  background: #2f7df6;
  border-color: #2f7df6;
}
.font-dl {
  margin-left: 4px;
  opacity: 0.72;
  font-size: 11px;
}
.text-tool-status {
  margin: 0;
  opacity: 0.75;
}
</style>
