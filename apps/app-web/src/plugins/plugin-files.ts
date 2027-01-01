// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Plugin file handles stay in the host. Plugins see a relative name and bytes,
 * never a browser path. Package reads are answered inside the plugin worker.
 */

import { platformHost } from "../platform-host";

const QUOTA = 1024 * 1024;
const READ_LIMIT = 8 * 1024 * 1024;

type Handle = { plugin: string; name: string; bytes: Uint8Array };

const handles = new Map<string, Handle>();
let nextHandle = 1;

/** Opens the browser file picker and returns a one-shot handle. */
export function choosePluginFile(plugin: string, extensions: string[]): Promise<{ handle: string; name: string } | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    if (extensions.length && !platformHost.isNativeShell()) {
      input.accept = extensions.map((item) => (item.startsWith(".") ? item : `.${item}`)).join(",");
    }
    let settled = false;
    const finish = (value: { handle: string; name: string } | null) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(value);
    };
    input.addEventListener("cancel", () => finish(null));
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      if (!file) {
        finish(null);
        return;
      }
      void file.arrayBuffer().then((buffer) => {
        const bytes = new Uint8Array(buffer);
        if (bytes.length > READ_LIMIT) {
          finish(null);
          return;
        }
        const handle = `file-${nextHandle++}`;
        handles.set(handle, { plugin, name: file.name, bytes });
        finish({ handle, name: file.name });
      });
    });
    input.style.display = "none";
    document.body.append(input);
    input.click();
  });
}

/** Reads one authorized file. Returns null when the handle or path is not allowed. */
export function readPluginFile(plugin: string, scope: string, path: string, handle: string): { bytes: number[]; text: string } | null {
  const bytes = bytesFor(plugin, scope, path, handle);
  if (!bytes || bytes.length > READ_LIMIT) return null;
  return { bytes: Array.from(bytes), text: new TextDecoder().decode(bytes) };
}

/** Writes plugin-data or the just-picked file. Package writes fail. */
export function writePluginFile(
  plugin: string,
  scope: string,
  path: string,
  handle: string,
  bytes: Uint8Array,
): string | null {
  if (scope === "package") return "插件包只读";
  if (!safePath(path) && scope !== "user-selected") return "路径不合法";
  if (scope === "user-selected") {
    const current = handles.get(handle);
    if (!current || current.plugin !== plugin) return "Cancelled";
    current.bytes = bytes;
    return null;
  }
  if (storageSize(plugin) - fileSize(plugin, path) + bytes.length > QUOTA) return "超过存储配额";
  localStorage.setItem(fileKey(plugin, path), encode(bytes));
  return null;
}

/** True when preferences plus plugin files stay within 1 MiB. */
export function pluginStorageFits(plugin: string, extra: number): boolean {
  return storageSize(plugin) + extra <= QUOTA;
}

/**
 * Drops this plugin's preferences and plugin-data files.
 * The installed package itself is removed separately by the plugin store.
 */
export function clearPluginLocalData(plugin: string): void {
  clearPluginFiles(plugin);
  localStorage.removeItem(`hcp-plugin-pref:${plugin}`);
}

/** Drops handles and data files for one plugin. */
export function clearPluginFiles(plugin: string): void {
  for (const [id, item] of handles) {
    if (item.plugin === plugin) handles.delete(id);
  }
  const prefix = `hcp-plugin-file:${plugin}:`;
  const drop: string[] = [];
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index);
    if (key?.startsWith(prefix)) drop.push(key);
  }
  for (const key of drop) localStorage.removeItem(key);
}

function bytesFor(plugin: string, scope: string, path: string, handle: string): Uint8Array | null {
  if (scope === "user-selected") {
    const current = handles.get(handle);
    if (!current || current.plugin !== plugin) return null;
    return current.bytes;
  }
  if (!safePath(path)) return null;
  const raw = localStorage.getItem(fileKey(plugin, path));
  if (!raw) return new Uint8Array();
  return decode(raw);
}

function storageSize(plugin: string): number {
  let total = (localStorage.getItem(`hcp-plugin-pref:${plugin}`) ?? "").length;
  const prefix = `hcp-plugin-file:${plugin}:`;
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index);
    if (key?.startsWith(prefix)) total += (localStorage.getItem(key) ?? "").length;
  }
  return total;
}

function fileSize(plugin: string, path: string): number {
  return (localStorage.getItem(fileKey(plugin, path)) ?? "").length;
}

function fileKey(plugin: string, path: string): string {
  return `hcp-plugin-file:${plugin}:${path}`;
}

function safePath(path: string): boolean {
  if (!path || path.startsWith("/") || path.includes("\\") || path.includes(":")) return false;
  return path.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

function encode(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
}

function decode(text: string): Uint8Array {
  const raw = atob(text);
  const bytes = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index);
  return bytes;
}
