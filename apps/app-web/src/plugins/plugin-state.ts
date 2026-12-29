// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Enabled plugin commands and rail buttons, shared by the board entries.
 * The gallery plugin page refreshes this after install changes. It does not run commands.
 */

import { ref } from "vue";
import { listPlugins } from "@hcp/gallery";
import { findShortcut, type ShortcutChord } from "../input/shortcut-map";
import { parseAbcbru } from "@hcp/gallery";
import { pluginCall } from "./plugin-bridge";
import { closePluginPanel } from "./plugin-panel";
import { findEntry, registerBrushPresets, removeBrushPresets } from "../tools/tool-set";

export type PluginCommandEntry = {
  pluginId: string;
  pluginName: string;
  id: string;
  title: string;
  group: string;
  shortcut: string | null;
  enabled: boolean;
};

export type PluginRailEntry = {
  pluginId: string;
  id: string;
  title: string;
  icon: string;
  command: string;
  enabled: boolean;
};

/** Commands currently contributed by enabled plugins. */
export const pluginCommands = ref<PluginCommandEntry[]>([]);
/** Left-rail buttons currently contributed by enabled plugins. */
export const pluginRails = ref<PluginRailEntry[]>([]);

export type PluginToolEntry = {
  pluginId: string;
  id: string;
  title: string;
  icon: string;
};

export type PluginFormatEntry = {
  pluginId: string;
  id: string;
  kind: "importer" | "exporter";
  extensions: string[];
};

/** Tools currently contributed by enabled plugins. */
export const pluginTools = ref<PluginToolEntry[]>([]);
/** Formats currently contributed by enabled plugins. */
export const pluginFormats = ref<PluginFormatEntry[]>([]);
/** Enabled plugins granted `input.stroke`, including ones with no commands. */
export const pluginSampleIds = ref<string[]>([]);
/** Plugin tool the canvas is currently sending pointers to. */
export const activePluginTool = ref<{ pluginId: string; toolId: string } | null>(null);
/** Enabled plugin ids, used for event delivery. */
export const pluginActiveIds = ref<string[]>([]);
/** Display names for panel titles. */
export const pluginNames = ref<Record<string, string>>({});

const pluginBrushIds = new Map<string, string[]>();

/** Selects one plugin tool. Built-in tools clear this through `clearPluginTool`. */
export function selectPluginTool(pluginId: string, toolId: string): void {
  activePluginTool.value = { pluginId, toolId };
}

/** Drops the plugin tool so the canvas returns to the built-in brush. */
export function clearPluginTool(): void {
  activePluginTool.value = null;
}

/** Reloads commands and rail buttons from plugins that are enabled. */
export async function refreshPluginEntries(): Promise<void> {
  const plugins = await listPlugins();
  const commands: PluginCommandEntry[] = [];
  const rails: PluginRailEntry[] = [];
  const tools: PluginToolEntry[] = [];
  const formats: PluginFormatEntry[] = [];
  const sampleIds: string[] = [];
  const activeIds: string[] = [];
  const names: Record<string, string> = {};
  const stillEnabled = new Set(plugins.filter((plugin) => plugin.enabled).map((plugin) => plugin.id));
  for (const pluginId of [...pluginBrushIds.keys()]) {
    if (!stillEnabled.has(pluginId)) dropPluginBrushes(pluginId);
  }
  for (const plugin of plugins) {
    if (!plugin.enabled) {
      closePluginPanel(plugin.id);
      continue;
    }
    try {
      const activated = JSON.parse(
        await pluginCall({
          op: "activate",
          bytes: new Uint8Array(plugin.bytes.slice(0)),
          granted: [...plugin.permissions],
        }),
      ) as { ok?: boolean };
      if (!activated.ok) continue;
      activeIds.push(plugin.id);
      names[plugin.id] = plugin.name;
      if (plugin.permissions.includes("input.stroke")) sampleIds.push(plugin.id);
      await installPluginBrushes(plugin.id);
      const listed = JSON.parse(await pluginCall({ op: "commands", pluginId: plugin.id })) as {
        commands?: { id: string; title: string; group?: string; shortcut?: string | null }[];
      };
      for (const command of listed.commands ?? []) {
        const enabledJson = JSON.parse(
          await pluginCall({ op: "enabled", pluginId: plugin.id, commandId: command.id }),
        ) as { enabled?: boolean };
        commands.push({
          pluginId: plugin.id,
          pluginName: plugin.name,
          id: command.id,
          title: command.title,
          group: command.group || "plugin",
          shortcut: command.shortcut ?? null,
          enabled: enabledJson.enabled !== false,
        });
      }
      const railJson = JSON.parse(await pluginCall({ op: "rails", pluginId: plugin.id })) as {
        rails?: { id: string; title: string; icon: string; command: string }[];
      };
      for (const rail of railJson.rails ?? []) {
        const command = commands.find((item) => item.id === rail.command);
        rails.push({
          pluginId: plugin.id,
          id: rail.id,
          title: rail.title,
          icon: rail.icon || "extension",
          command: rail.command,
          enabled: command?.enabled !== false,
        });
      }
      const toolJson = JSON.parse(await pluginCall({ op: "tools", pluginId: plugin.id })) as {
        tools?: { id: string; title: string; icon: string }[];
      };
      for (const tool of toolJson.tools ?? []) {
        tools.push({ pluginId: plugin.id, id: tool.id, title: tool.title, icon: tool.icon || "star" });
      }
      const formatJson = JSON.parse(await pluginCall({ op: "formats", pluginId: plugin.id })) as {
        formats?: { id: string; kind: string; extensions: string[] }[];
      };
      for (const format of formatJson.formats ?? []) {
        formats.push({
          pluginId: plugin.id,
          id: format.id,
          kind: format.kind === "exporter" ? "exporter" : "importer",
          extensions: format.extensions ?? [],
        });
      }
    } catch {
      // A plugin that fails to start stays off the board entries.
    }
  }
  pluginCommands.value = commands;
  pluginRails.value = rails;
  pluginTools.value = tools;
  pluginFormats.value = formats;
  pluginSampleIds.value = sampleIds;
  pluginActiveIds.value = activeIds;
  pluginNames.value = names;
  const active = activePluginTool.value;
  if (active && !tools.some((tool) => tool.pluginId === active.pluginId && tool.id === active.toolId)) {
    activePluginTool.value = null;
  }
}

/** Installs brush packs declared by one enabled plugin. Already-present ids stay with their owner. */
async function installPluginBrushes(pluginId: string): Promise<void> {
  if (pluginBrushIds.has(pluginId)) return;
  const listed = JSON.parse(await pluginCall({ op: "brushes", pluginId })) as {
    brushes?: { bytes?: number[] }[];
  };
  const added: string[] = [];
  for (const pack of listed.brushes ?? []) {
    const text = new TextDecoder().decode(Uint8Array.from(pack.bytes ?? []));
    const parsed = parseAbcbru(text);
    const fresh = parsed.presets.filter((preset) => !findEntry(preset.id));
    registerBrushPresets(fresh);
    for (const preset of fresh) added.push(preset.id);
  }
  pluginBrushIds.set(pluginId, added);
}

/** Removes only the preset ids this plugin installed. Local plugin files stay until uninstall deletes them. */
function dropPluginBrushes(pluginId: string): void {
  const ids = pluginBrushIds.get(pluginId) ?? [];
  removeBrushPresets(ids);
  pluginBrushIds.delete(pluginId);
  closePluginPanel(pluginId);
}

/** Import extensions from enabled plugins, excluding built-in formats. */
export function pluginImportExtensions(): string[] {
  const reserved = new Set(["hcpcan", "psd", "png", "jpeg", "jpg", "webp"]);
  const found = new Set<string>();
  for (const format of pluginFormats.value) {
    if (format.kind !== "importer") continue;
    for (const extension of format.extensions) {
      if (!reserved.has(extension)) found.add(extension);
    }
  }
  return [...found];
}

/** Exporters the export dialog can offer. */
export function pluginExporters(): PluginFormatEntry[] {
  return pluginFormats.value.filter((format) => format.kind === "exporter");
}

/** Command id stored on a canvas corner, or null when the slot is not a plugin command. */
export function pluginCommandId(slot: string | null): string | null {
  if (!slot || !slot.startsWith("plugin:")) return null;
  return slot.slice("plugin:".length);
}

/** True when an enabled plugin still contributes this command. */
export function pluginCommandAvailable(commandId: string): boolean {
  return pluginCommands.value.some((command) => command.id === commandId);
}

/**
 * Default plugin shortcut, only when no system or user binding already owns the chord.
 * Occupied keys are left alone.
 */
export function pluginShortcutFor(chord: ShortcutChord): PluginCommandEntry | null {
  if (findShortcut(chord)) return null;
  for (const command of pluginCommands.value) {
    if (!command.shortcut || !command.enabled) continue;
    const parsed = parsePluginShortcut(command.shortcut);
    if (parsed && sameChord(parsed, chord)) return command;
  }
  return null;
}

/** Parses a plugin shortcut such as `Ctrl+Alt+H`. Unknown text is ignored. */
function parsePluginShortcut(text: string): ShortcutChord | null {
  const parts = text.split("+").map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  const key = parts[parts.length - 1];
  const mods = new Set(parts.slice(0, -1).map((part) => part.toLowerCase()));
  return {
    kind: "key",
    key: key.length === 1 ? key.toLowerCase() : key,
    mod: mods.has("ctrl") || mods.has("cmd") || mods.has("meta"),
    shift: mods.has("shift"),
    alt: mods.has("alt"),
  };
}

/** True when two key chords name the same key and modifiers. */
function sameChord(a: ShortcutChord, b: ShortcutChord): boolean {
  return a.kind === "key" && b.kind === "key" && a.key === b.key && a.mod === b.mod && a.shift === b.shift && a.alt === b.alt;
}
