<!-- SPDX-FileCopyrightText: 2026 baitang_bt -->
<!-- SPDX-License-Identifier: MPL-2.0 -->

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { formatFontBytes } from "../fonts/font-catalog";
import {
  deleteAllDownloadedFonts,
  deleteStoredFont,
  listStoredFonts,
  type StoredFontMeta,
} from "../fonts/font-store";

const fonts = ref<StoredFontMeta[]>([]);
const loading = ref(false);
const message = ref("");

const downloadedFonts = computed(() => fonts.value.filter((f) => f.origin === "downloaded"));
const importedFonts = computed(() => fonts.value.filter((f) => f.origin === "imported"));
const downloadedBytes = computed(() =>
  downloadedFonts.value.reduce((sum, f) => sum + f.sizeBytes, 0),
);

/** Refreshes the locally stored font list from IndexedDB. */
async function refresh(): Promise<void> {
  loading.value = true;
  try {
    fonts.value = await listStoredFonts();
  } catch (err) {
    message.value = err instanceof Error ? err.message : "读取字体存储失败";
  } finally {
    loading.value = false;
  }
}

/** Deletes a single font entry and refreshes usage stats. */
async function removeOne(font: StoredFontMeta): Promise<void> {
  await deleteStoredFont(font.id);
  message.value = `已删除字体：${font.label}`;
  await refresh();
}

/** Deletes all server-downloaded fonts while preserving user-imported local fonts. */
async function clearAllDownloaded(): Promise<void> {
  if (downloadedFonts.value.length === 0) return;
  if (!window.confirm("确定删除所有已从服务器下载的字体吗？用户自己导入的字体会保留。")) return;
  const count = await deleteAllDownloadedFonts();
  message.value = `已删除 ${count} 个已下载字体`;
  await refresh();
}

onMounted(() => {
  void refresh();
});
</script>

<template>
  <section class="storage-settings">
    <div class="storage-summary">
      <div>
        <div class="storage-title">已下载字体存储</div>
        <div class="storage-meta">
          共 {{ downloadedFonts.length }} 个 · 占用 {{ formatFontBytes(downloadedBytes) }}
        </div>
      </div>
      <button
        type="button"
        class="storage-danger-btn"
        :disabled="loading || downloadedFonts.length === 0"
        @click="clearAllDownloaded"
      >
        删除全部已下载字体
      </button>
    </div>

    <p v-if="message" class="storage-note">{{ message }}</p>

    <div v-if="downloadedFonts.length > 0" class="storage-list">
      <div v-for="font in downloadedFonts" :key="font.id" class="storage-row">
        <div>
          <span class="storage-font-name">{{ font.label }}</span>
          <span class="storage-font-size">{{ formatFontBytes(font.sizeBytes) }}</span>
        </div>
        <button type="button" class="storage-row-del" @click="removeOne(font)">删除</button>
      </div>
    </div>

    <div v-if="importedFonts.length > 0" class="storage-imported">
      <div class="storage-meta">用户导入字体（{{ importedFonts.length }} 个，批量清理时保留）</div>
      <div v-for="font in importedFonts" :key="font.id" class="storage-row">
        <div>
          <span class="storage-font-name">{{ font.label }}</span>
          <span class="storage-font-size">{{ formatFontBytes(font.sizeBytes) }}</span>
        </div>
        <button type="button" class="storage-row-del" @click="removeOne(font)">删除</button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.storage-settings {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.storage-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--ui-surface-2, rgba(255, 255, 255, 0.06));
}
.storage-title {
  font-size: 13px;
  font-weight: 600;
}
.storage-meta {
  font-size: 12px;
  opacity: 0.72;
}
.storage-danger-btn {
  padding: 6px 10px;
  border: 1px solid rgba(255, 90, 90, 0.45);
  border-radius: 6px;
  background: rgba(255, 70, 70, 0.14);
  color: #ff8a8a;
  font-size: 12px;
  cursor: pointer;
}
.storage-danger-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.storage-list,
.storage-imported {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.storage-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 10px;
  border-radius: 6px;
  background: var(--ui-surface-2, rgba(255, 255, 255, 0.04));
  font-size: 12px;
}
.storage-font-name {
  margin-right: 8px;
}
.storage-font-size {
  opacity: 0.65;
}
.storage-row-del {
  background: transparent;
  border: 0;
  color: #ff8a8a;
  font-size: 12px;
  cursor: pointer;
}
.storage-note {
  margin: 0;
  font-size: 12px;
  opacity: 0.8;
}
</style>
