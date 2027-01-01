<!--
SPDX-FileCopyrightText: 2026 baitang_bt
SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
/**
 * Gallery settings plugin page: pick a package, confirm the manifest,
 * then install, search, enable, or uninstall. A same-id newer package asks
 * before replacing the installed copy. Does not run painting commands.
 */
import { UI_BTN_CLASS } from "../ui/ui-tw";
import UiSwitch from "../ui/UiSwitch.vue";
import {
  SETTINGS_SECTION_TEXT_CLASS,
  SETTINGS_SECTION_TITLE_CLASS,
} from "../ui/settings-tw";
import { computed, onMounted, ref } from "vue";
import { deletePlugin, listPlugins, savePlugin, type StoredPlugin } from "@hcp/gallery";
import { platformHost } from "../platform-host";
import { confirmAction } from "../ui/confirm";
import { openDialog } from "../ui/dialog";
import { notify } from "../ui/feedback";
import { pluginCall } from "../plugins/plugin-bridge";
import { refreshPluginEntries } from "../plugins/plugin-state";
import { closeAllPluginAudio } from "../plugins/plugin-audio";
import { clearPluginLocalData } from "../plugins/plugin-files";

type InspectOk = {
  ok: true;
  manifest: {
    id: string;
    name: string;
    version: string;
    author?: string;
    description?: string;
    permissions: string[];
    contributes?: {
      commands?: { id: string; title: string }[];
      panels?: { id: string; title: string }[];
      brushes?: { id: string; title: string }[];
    };
  };
  permissionLabels: string[];
};

const plugins = ref<StoredPlugin[]>([]);
const query = ref("");
const confirm = ref<InspectOk | null>(null);
const pendingBytes = ref<Uint8Array | null>(null);
const confirmError = ref("");
const replacing = ref(false);
const fileInput = ref<HTMLInputElement | null>(null);
/** Native Android SAF disables unknown custom extensions like `.hcp-plugin` when `application/zip` is the sole resolved MIME. */
const pluginFileAccept = platformHost.isNativeShell() ? "*/*" : ".hcp-plugin,.zip,application/zip";

const visible = computed(() => {
  const needle = query.value.trim().toLowerCase();
  if (!needle) return plugins.value;
  return plugins.value.filter(
    (plugin) => plugin.name.toLowerCase().includes(needle) || plugin.author.toLowerCase().includes(needle),
  );
});

/** Reloads the installed list and enables plugins that were left on. */
async function reload(): Promise<void> {
  plugins.value = await listPlugins();
  for (const plugin of plugins.value) {
    if (!plugin.enabled) continue;
    await enableStored(plugin, false);
  }
}

onMounted(() => {
  void reload();
});

/** Opens the file picker. */
function pickFile(): void {
  fileInput.value?.click();
}

/** Reads the chosen package and shows the confirm page without running code. */
async function onFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  const bytes = new Uint8Array(await file.arrayBuffer());
  pendingBytes.value = bytes;
  confirm.value = null;
  confirmError.value = "";
  replacing.value = false;
  try {
    const json = await pluginCall({ op: "inspect", bytes });
    const parsed = JSON.parse(json) as InspectOk | { ok: false; error: string };
    if (!parsed.ok) {
      pendingBytes.value = null;
      confirmError.value = parsed.error;
      return;
    }
    const clash = commandClash(parsed.manifest.id, parsed.manifest.contributes?.commands ?? []);
    if (clash) {
      pendingBytes.value = null;
      confirmError.value = clash;
      return;
    }
    const installed = plugins.value.find((plugin) => plugin.id === parsed.manifest.id);
    if (installed) {
      const order = compareVersions(parsed.manifest.version, installed.version);
      if (order <= 0) {
        pendingBytes.value = null;
        confirmError.value = `已安装 ${installed.name} ${installed.version}。选中的包是 ${parsed.manifest.version}，版本没有更高，没有替换。`;
        return;
      }
      const replace = await confirmAction({
        title: `替换已安装的「${installed.name}」？`,
        message: `已安装 ${installed.version}。选中的包是 ${parsed.manifest.version}。要替换已安装的插件吗？`,
        confirmLabel: "替换",
      });
      if (!replace) {
        pendingBytes.value = null;
        notify("已保留原来的插件");
        return;
      }
      replacing.value = true;
    }
    confirm.value = parsed;
  } catch (error) {
    pendingBytes.value = null;
    confirmError.value = error instanceof Error ? error.message : String(error);
  }
}

/** Compares two x.y.z versions. Positive when `left` is newer. */
function compareVersions(left: string, right: string): number {
  const a = left.split(".").map((part) => Number(part));
  const b = right.split(".").map((part) => Number(part));
  for (let index = 0; index < 3; index += 1) {
    const delta = (a[index] ?? 0) - (b[index] ?? 0);
    if (delta !== 0) return delta;
  }
  return 0;
}

/** Lists commands, panels, and brush packs for the confirm page. */
function contributeSummary(contributes: InspectOk["manifest"]["contributes"]): string {
  const titles = [
    ...(contributes?.commands ?? []).map((item) => item.title || item.id),
    ...(contributes?.panels ?? []).map((item) => item.title || item.id),
    ...(contributes?.brushes ?? []).map((item) => item.title || item.id),
  ];
  return titles.join("、") || "没有可显示的功能";
}

/** Rejects a command id already owned by another installed plugin. */
function commandClash(pluginId: string, commands: { id: string }[]): string {
  const owned = new Set(
    plugins.value.filter((plugin) => plugin.id !== pluginId).flatMap((plugin) => plugin.commands.map((item) => item.id)),
  );
  const hit = commands.find((command) => owned.has(command.id));
  return hit ? `命令 ${hit.id} 已被其它插件使用` : "";
}

/**
 * Stores the package. `enable` also activates it in the worker.
 * A failed replace puts the previous copy back so the old version stays usable.
 */
async function install(enable: boolean): Promise<void> {
  const inspected = confirm.value;
  const bytes = pendingBytes.value;
  if (!inspected || !bytes) return;
  const previous = plugins.value.find((plugin) => plugin.id === inspected.manifest.id);
  const record: StoredPlugin = {
    id: inspected.manifest.id,
    name: inspected.manifest.name,
    version: inspected.manifest.version,
    author: inspected.manifest.author ?? "",
    description: inspected.manifest.description ?? "",
    enabled: false,
    error: "",
    installedAt: Date.now(),
    permissions: [...(inspected.manifest.permissions ?? [])],
    commands: (inspected.manifest.contributes?.commands ?? []).map((item) => ({ id: item.id, title: item.title })),
    bytes: bytes.slice().buffer,
  };
  try {
    await savePlugin(record);
  } catch (error) {
    if (previous) await savePlugin(previous);
    confirmError.value = error instanceof Error ? error.message : String(error);
    confirm.value = null;
    pendingBytes.value = null;
    replacing.value = false;
    return;
  }
  confirm.value = null;
  pendingBytes.value = null;
  const wasReplace = replacing.value;
  replacing.value = false;
  if (enable) {
    await enableStored(record, true);
    if (wasReplace && previous && !record.enabled) {
      await restorePrevious(previous);
      notify(`更新失败，仍使用 ${previous.version}`);
    }
  } else {
    plugins.value = await listPlugins();
    notify(wasReplace ? "已替换，尚未启用" : "已安装，尚未启用");
  }
}

/** Puts the previous plugin record back and re-enables it when it was on. */
async function restorePrevious(previous: StoredPlugin): Promise<void> {
  await pluginCall({ op: "deactivate", pluginId: previous.id });
  await savePlugin(previous);
  if (previous.enabled) await enableStored(previous, false);
  else plugins.value = await listPlugins();
  await refreshPluginEntries();
}

/** Closes the confirm page and drops the pending package. */
function cancelConfirm(): void {
  confirm.value = null;
  pendingBytes.value = null;
  confirmError.value = "";
  replacing.value = false;
}

/** Turns one plugin on or off. */
async function toggle(plugin: StoredPlugin, enabled: boolean): Promise<void> {
  if (enabled) await enableStored(plugin, true);
  else {
    await pluginCall({ op: "deactivate", pluginId: plugin.id });
    closeAllPluginAudio();
    plugin.enabled = false;
    plugin.error = "";
    await savePlugin(plugin);
    plugins.value = await listPlugins();
    await refreshPluginEntries();
  }
}

/** Activates stored bytes and records success or the error summary. */
async function enableStored(plugin: StoredPlugin, announce: boolean): Promise<void> {
  try {
    const json = await pluginCall({
      op: "activate",
      bytes: new Uint8Array(plugin.bytes.slice(0)),
      granted: [...plugin.permissions],
    });
    const parsed = JSON.parse(json) as { ok: boolean; error?: string };
    plugin.enabled = parsed.ok;
    plugin.error = parsed.ok ? "" : parsed.error ?? "启用失败";
  } catch (error) {
    plugin.enabled = false;
    plugin.error = error instanceof Error ? error.message : String(error);
  }
  await savePlugin(plugin);
  plugins.value = await listPlugins();
  await refreshPluginEntries();
  if (announce && plugin.enabled) {
    const json = await pluginCall({ op: "commands", pluginId: plugin.id });
    const parsed = JSON.parse(json) as { commands?: { title: string; group?: string }[] };
    const groups = [...new Set((parsed.commands ?? []).map((command) => command.group || "plugin"))];
    const rails = JSON.parse(await pluginCall({ op: "rails", pluginId: plugin.id })) as { rails?: unknown[] };
    const railNote = (rails.rails?.length ?? 0) > 0 ? "，左侧栏有新按钮" : "";
    const tools = JSON.parse(await pluginCall({ op: "tools", pluginId: plugin.id })) as { tools?: unknown[] };
    const formats = JSON.parse(await pluginCall({ op: "formats", pluginId: plugin.id })) as {
      formats?: { extensions?: string[] }[];
    };
    const toolNote = (tools.tools?.length ?? 0) > 0 ? "。执行它的命令后可在画布上使用工具" : "";
    const extensions = [...new Set((formats.formats ?? []).flatMap((item) => item.extensions ?? []))];
    const formatNote = extensions.length > 0 ? `。打开和导出可使用 ${extensions.map((item) => `.${item}`).join("、")}` : "";
    notify(`已启用。命令在「更多」菜单的 ${groups.join("、") || "plugin"} 组${railNote}${toolNote}${formatNote}`);
  } else if (announce) notify(plugin.error);
}

/**
 * Removes one plugin after the uninstall dialog.
 * Keep leaves that plugin's preferences and plugin-data; delete clears them.
 */
async function uninstall(plugin: StoredPlugin): Promise<void> {
  const choice = await openDialog({
    title: `卸载「${plugin.name}」？`,
    message: "插件会从列表里去掉。本机文件是这个插件存在这台设备上的数据和设置。可以保留这些文件，或把插件和这些文件一起删除。",
    role: "alertdialog",
    className: "ui-dialog-uninstall w-[min(440px,100%)]!",
    buttons: [
      { label: "取消", value: "cancel" },
      { label: "保留本机文件", value: "keep" },
      { label: "连同本机文件删除", value: "delete", danger: true },
    ],
  }).result;
  if (choice !== "keep" && choice !== "delete") return;
  await pluginCall({ op: "deactivate", pluginId: plugin.id });
  closeAllPluginAudio();
  await deletePlugin(plugin.id);
  if (choice === "delete") clearPluginLocalData(plugin.id);
  plugins.value = await listPlugins();
  await refreshPluginEntries();
}
</script>

<template>
  <section class="settings-section plugin-settings">
    <input
      ref="fileInput"
      class="plugin-file [display:none]"
      type="file"
      :accept="pluginFileAccept"
      @change="onFile"
    />
    <div v-if="confirm || confirmError">
      <h3 :class="SETTINGS_SECTION_TITLE_CLASS">{{ confirm ? (replacing ? "更新" : "安装插件") : "无法安装" }}</h3>
      <p v-if="confirmError" :class="SETTINGS_SECTION_TEXT_CLASS">{{ confirmError }}</p>
      <template v-if="confirm">
        <p :class="SETTINGS_SECTION_TEXT_CLASS">
          {{ confirm.manifest.name }} {{ confirm.manifest.version }}
          <span v-if="confirm.manifest.author"> · {{ confirm.manifest.author }}</span>
        </p>
        <p :class="SETTINGS_SECTION_TEXT_CLASS">{{ confirm.manifest.description || "没有说明" }}</p>
        <p :class="SETTINGS_SECTION_TEXT_CLASS">
          将增加：
          {{ contributeSummary(confirm.manifest.contributes) }}
        </p>
        <ul class="my-2 mb-3 pl-[18px]">
          <li v-for="label in confirm.permissionLabels" :key="label">{{ label }}</li>
          <li>可以使用自己的插件数据</li>
        </ul>
        <div class="plugin-actions flex items-center gap-2">
          <button type="button" :class="[UI_BTN_CLASS, 'is-primary']" @click="install(true)">{{ replacing ? "更新并启用" : "安装并启用" }}</button>
          <button type="button" :class="UI_BTN_CLASS" @click="install(false)">{{ replacing ? "更新" : "安装" }}</button>
          <button type="button" :class="UI_BTN_CLASS" @click="cancelConfirm">取消</button>
        </div>
      </template>
      <button v-else type="button" :class="UI_BTN_CLASS" @click="cancelConfirm">取消</button>
    </div>
    <template v-else>
      <div class="mb-3 flex items-center justify-between gap-2">
        <input
          v-model="query"
          class="h-8 min-w-0 flex-1 rounded-[9px] border border-[var(--ui-line)] bg-[var(--ui-panel)] px-2.5 text-inherit"
          type="search"
          placeholder="搜索名称或作者"
          aria-label="搜索插件"
        />
        <button type="button" :class="[UI_BTN_CLASS, 'is-primary']" @click="pickFile">安装插件</button>
      </div>
      <p v-if="plugins.length === 0" :class="SETTINGS_SECTION_TEXT_CLASS">还没有插件</p>
      <ul v-else class="m-0 list-none p-0">
        <li v-for="plugin in visible" :key="plugin.id" class="flex items-center justify-between border-b border-[var(--ui-line)] py-2">
          <div>
            <strong>{{ plugin.name }}</strong>
            <span class="block text-xs text-[var(--ui-muted)]">{{ plugin.version }} · {{ plugin.author || "未验证" }}</span>
            <span class="block text-xs text-[var(--ui-muted)]">{{ plugin.error ? "出错" : plugin.enabled ? "已启用" : "已关闭" }}</span>
            <span v-if="plugin.error" class="block text-xs text-[var(--ui-muted)]">{{ plugin.error }}</span>
          </div>
          <div class="plugin-actions flex items-center gap-2">
            <UiSwitch
              :model-value="plugin.enabled"
              :label="`启用 ${plugin.name}`"
              @update:model-value="(value: boolean) => toggle(plugin, value)"
            />
            <button type="button" :class="[UI_BTN_CLASS, 'is-danger-soft is-sm']" @click="uninstall(plugin)">卸载</button>
          </div>
        </li>
      </ul>
    </template>
  </section>
</template>
