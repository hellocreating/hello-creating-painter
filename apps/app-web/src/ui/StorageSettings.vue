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
  <section class="flex flex-col gap-2.5">
    <div class="flex flex-col items-start gap-2.5 rounded-lg bg-[var(--ui-surface-2,rgba(255,255,255,0.06))] px-3 py-2.5">
      <div class="min-w-0">
        <div class="whitespace-nowrap text-[13px] font-semibold">已下载字体存储</div>
        <div class="whitespace-nowrap text-xs opacity-72">
          共 {{ downloadedFonts.length }} 个 · 占用 {{ formatFontBytes(downloadedBytes) }}
        </div>
      </div>
      <button
        type="button"
        class="shrink-0 cursor-pointer rounded-md border border-[rgba(255,90,90,0.45)] bg-[rgba(255,70,70,0.14)] px-2.5 py-1.5 text-xs text-[#ff8a8a] disabled:cursor-not-allowed disabled:opacity-40"
        :disabled="loading || downloadedFonts.length === 0"
        @click="clearAllDownloaded"
      >
        删除全部已下载字体
      </button>
    </div>

    <p v-if="message" class="m-0 text-xs opacity-80">{{ message }}</p>

    <div v-if="downloadedFonts.length > 0" class="flex flex-col gap-1.5">
      <div
        v-for="font in downloadedFonts"
        :key="font.id"
        class="flex items-center justify-between rounded-md bg-[var(--ui-surface-2,rgba(255,255,255,0.04))] px-2.5 py-1.5 text-xs"
      >
        <div>
          <span class="mr-2">{{ font.label }}</span>
          <span class="opacity-65">{{ formatFontBytes(font.sizeBytes) }}</span>
        </div>
        <button type="button" class="cursor-pointer border-0 bg-transparent text-xs text-[#ff8a8a]" @click="removeOne(font)">
          删除
        </button>
      </div>
    </div>

    <div v-if="importedFonts.length > 0" class="flex flex-col gap-1.5">
      <div class="text-xs opacity-72">用户导入字体（{{ importedFonts.length }} 个，批量清理时保留）</div>
      <div
        v-for="font in importedFonts"
        :key="font.id"
        class="flex items-center justify-between rounded-md bg-[var(--ui-surface-2,rgba(255,255,255,0.04))] px-2.5 py-1.5 text-xs"
      >
        <div>
          <span class="mr-2">{{ font.label }}</span>
          <span class="opacity-65">{{ formatFontBytes(font.sizeBytes) }}</span>
        </div>
        <button type="button" class="cursor-pointer border-0 bg-transparent text-xs text-[#ff8a8a]" @click="removeOne(font)">
          删除
        </button>
      </div>
    </div>
  </section>
</template>
