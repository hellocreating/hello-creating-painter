<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import { collabSession } from "../session/collab-session";

const emit = defineEmits<{ (e: "save-copy"): void }>();

const state = collabSession.state;
const nowMs = ref(Date.now());
let tickTimer: number | null = null;

/** Returns true when a remote peer has been idle for over 2 seconds (quiet fade-out). */
function isIdle(lastActiveAt: number, drawing: boolean): boolean {
  return !drawing && nowMs.value - lastActiveAt > 2000;
}

onMounted(() => {
  tickTimer = window.setInterval(() => {
    nowMs.value = Date.now();
  }, 500);
});

onBeforeUnmount(() => {
  if (tickTimer !== null) window.clearInterval(tickTimer);
});
</script>

<template>
  <div
    v-if="state.status === 'live' || state.status === 'host_grace'"
    class="pointer-events-none fixed inset-0 z-[55] overflow-hidden"
    aria-hidden="true"
  >
    <!-- Quiet fade-out remote cursors -->
    <template v-for="peer in state.peers" :key="peer.peerId">
      <div
        v-if="peer.peerId !== state.localPeerId && peer.cursorX !== null && peer.cursorY !== null"
        class="absolute -translate-x-1/2 -translate-y-1/2 transition-opacity duration-300"
        :style="{
          left: `${peer.cursorX * 100}%`,
          top: `${peer.cursorY * 100}%`,
          opacity: isIdle(peer.lastActiveAt, peer.drawing) ? 0.3 : 1,
        }"
      >
        <div
          class="flex h-3.5 w-3.5 items-center justify-center rounded-full border-2"
          :style="{ borderColor: peer.color }"
        >
          <span
            class="h-1 w-1 rounded-full"
            :style="{ backgroundColor: peer.color }"
          ></span>
        </div>
        <div
          v-if="!isIdle(peer.lastActiveAt, peer.drawing)"
          class="mt-1 whitespace-nowrap rounded-full border bg-[var(--ui-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--ui-text)] shadow-sm"
          :style="{ borderColor: peer.color }"
        >
          {{ peer.name }}
        </div>
      </div>
    </template>

    <!-- 2s auto-fading quick reaction bubbles -->
    <div
      v-for="bubble in state.bubbles"
      :key="bubble.id"
      class="absolute -translate-x-1/2 -translate-y-1/2 rounded-full border border-[var(--ui-accent)] bg-[var(--ui-surface)] px-3 py-1 text-xs font-medium text-[var(--ui-text)] shadow-md"
      :style="{ left: `${bubble.x * 100}%`, top: `${bubble.y * 100}%` }"
    >
      {{ bubble.senderName }}：{{ bubble.text }}
    </div>

    <!-- 30s Host disconnect grace banner -->
    <div
      v-if="state.status === 'host_grace'"
      class="pointer-events-auto fixed left-1/2 top-14 flex -translate-x-1/2 items-center gap-3 rounded-lg border border-amber-500 bg-[var(--ui-surface)] px-3 py-1.5 text-xs text-[var(--ui-text)] shadow-lg"
      role="status"
    >
      <span class="font-medium text-amber-500">
        房主重连宽限 {{ state.graceRemainingSecs }}s · 超时将自动移交房主
      </span>
      <button
        type="button"
        class="underline hover:opacity-80"
        @click="emit('save-copy')"
      >
        另存副本
      </button>
    </div>

    <!-- Bottom layer-guard toast with one-click transfer request -->
    <div
      v-if="state.layerGuard"
      class="pointer-events-auto fixed bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-3 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] px-3 py-1.5 text-xs text-[var(--ui-text)] shadow-lg"
      role="status"
    >
      <span>
        该层归属 <strong>{{ state.layerGuard.ownerName }}</strong>，无法直接修改
      </span>
      <button
        type="button"
        class="font-medium text-[var(--ui-accent)] hover:underline"
        @click="
          collabSession.requestLayerTransfer(
            state.layerGuard.layerId,
            state.layerGuard.ownerPeerId,
          )
        "
      >
        请求移交
      </button>
    </div>
  </div>
</template>
