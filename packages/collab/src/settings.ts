// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Lightweight settings storage for the official 茶绘 (collab) plugin.
 * Kept tiny and dependency-free so `SettingsDialog.vue` can read/toggle the
 * switch without pulling the networking or UI chunks into the initial bundle.
 */

const ENABLED_KEY = "hcp-official-plugin-collab-enabled-v1";
const RELAY_URL_KEY = "hcp-official-plugin-collab-relay-url-v1";
const DISPLAY_NAME_KEY = "hcp-official-plugin-collab-name-v1";

export const DEFAULT_RELAY_URL = "wss://hcp.potatoblock.top/ws/relay";

type ToggleListener = (enabled: boolean) => void;
const listeners = new Set<ToggleListener>();

/** Returns whether the official collab plugin is currently enabled (defaults to false). */
export function isCollabPluginEnabled(): boolean {
  try {
    return window.localStorage.getItem(ENABLED_KEY) === "1";
  } catch {
    return false;
  }
}

/** Persists the official collab plugin toggle and notifies mounted board views. */
export function setCollabPluginEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(ENABLED_KEY, enabled ? "1" : "0");
  } catch {
    // Private browsing still reflects the in-memory toggle until reload.
  }
  for (const listener of listeners) listener(enabled);
}

/** Subscribes to changes of the official collab plugin toggle. */
export function onCollabPluginToggle(listener: ToggleListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Returns the configured pb-WS-Relay endpoint URL. */
export function getCollabRelayUrl(): string {
  try {
    return window.localStorage.getItem(RELAY_URL_KEY)?.trim() || DEFAULT_RELAY_URL;
  } catch {
    return DEFAULT_RELAY_URL;
  }
}

/** Saves a custom pb-WS-Relay endpoint URL (empty restores the default). */
export function setCollabRelayUrl(url: string): void {
  const clean = url.trim();
  try {
    if (!clean) window.localStorage.removeItem(RELAY_URL_KEY);
    else window.localStorage.setItem(RELAY_URL_KEY, clean);
  } catch {
    // Ignore quota/storage errors in private mode.
  }
}

/** Returns the user's display nickname in collab rooms. */
export function getCollabDisplayName(): string {
  try {
    return window.localStorage.getItem(DISPLAY_NAME_KEY)?.trim() || "画师";
  } catch {
    return "画师";
  }
}

/** Persists the user's display nickname in collab rooms. */
export function setCollabDisplayName(name: string): void {
  const clean = name.trim().slice(0, 16);
  try {
    if (!clean) window.localStorage.removeItem(DISPLAY_NAME_KEY);
    else window.localStorage.setItem(DISPLAY_NAME_KEY, clean);
  } catch {
    // Ignore storage errors.
  }
}

/** Parses an invite hash `#collab=<roomId>:<joinToken>` from the current URL if present. */
export function parseCollabInviteHash(hash: string): { roomId: string; joinToken: string } | null {
  const match = hash.match(/collab=([A-Za-z0-9_-]{4,16}):([a-f0-9]{16,64})/i);
  if (!match) return null;
  return { roomId: match[1]!.toUpperCase(), joinToken: match[2]! };
}
