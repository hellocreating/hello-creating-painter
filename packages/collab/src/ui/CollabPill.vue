<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
import { computed } from "vue";
import { collabSession } from "../session/collab-session";

const props = defineProps<{
  /** Layout placement hint: desktop toolstrip, float left rail, or top toolbar. */
  placement: "desktop-strip" | "left-rail" | "top-bar";
}>();

const emit = defineEmits<{ (e: "toggle"): void }>();

const state = collabSession.state;

const statusColor = computed(() => {
  if (state.status === "live") return "bg-emerald-500";
  if (state.status === "host_grace" || state.status === "connecting") return "bg-amber-500";
  return "bg-neutral-400";
});

const label = computed(() => {
  if (state.status === "idle") return props.placement === "top-bar" ? "茶绘" : "茶绘联机";
  if (state.status === "connecting") return "连接中…";
  if (state.status === "host_grace") return `重连 ${state.graceRemainingSecs}s`;
  const count = state.peers.length;
  const rtt = state.rttMs != null ? ` ${state.rttMs}ms` : "";
  if (props.placement === "top-bar") return `${count}${rtt ? ` ·${rtt}` : ""}`;
  return `${count}人 · ${state.transportKind}${rtt}`;
});
</script>

<template>
  <button
    v-if="props.placement === 'left-rail'"
    type="button"
    class="relative flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] text-xs text-[var(--ui-text)] shadow-sm transition hover:border-[var(--ui-accent)]"
    :title="label"
    aria-label="茶绘联机"
    @click="emit('toggle')"
  >
    <span aria-hidden="true">👥</span>
    <span
      class="absolute -top-1 -right-1 min-w-4 rounded-full px-1 text-center font-mono text-[10px] leading-4 text-white"
      :class="statusColor"
    >
      {{ state.status === "idle" ? "+" : state.peers.length }}
    </span>
  </button>

  <button
    v-else
    type="button"
    class="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--ui-border)] bg-[var(--ui-surface)] px-2.5 py-1 text-xs text-[var(--ui-text)] transition hover:border-[var(--ui-accent)]"
    :aria-label="label"
    @click="emit('toggle')"
  >
    <span class="h-2 w-2 shrink-0 rounded-full" :class="statusColor"></span>
    <span class="whitespace-nowrap font-medium">{{ label }}</span>
    <span v-if="props.placement === 'desktop-strip'" class="opacity-60" aria-hidden="true">▾</span>
  </button>
</template>
