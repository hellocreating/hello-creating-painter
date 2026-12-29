<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
import { computed, ref } from "vue";
import { collabSession } from "../session/collab-session";

const props = defineProps<{
  placement: "desktop-strip" | "left-rail" | "top-bar";
  rtl?: boolean;
}>();

const emit = defineEmits<{
  (e: "close"): void;
  (e: "save-copy"): void;
}>();

const state = collabSession.state;
const copied = ref(false);

const QUICK_BUBBLES = ["👍", "换层", "等等", "保存"];

const isHost = computed(
  () => state.localPeerId !== 0 && state.localPeerId === state.hostPeerId,
);

const anchorClass = computed(() => {
  if (props.placement === "left-rail") return "left-14 bottom-3";
  if (props.placement === "top-bar") return props.rtl ? "left-3 top-14" : "right-3 top-14";
  return "right-3 top-11";
});

/** Copies the invite URL containing `#collab=<roomId>:<joinToken>` to clipboard. */
async function copyInvite(): Promise<void> {
  const url = collabSession.inviteUrl();
  if (!url) return;
  try {
    await navigator.clipboard.writeText(url);
    copied.value = true;
    window.setTimeout(() => {
      copied.value = false;
    }, 1600);
  } catch {
    // Fallback ignored when clipboard API is blocked.
  }
}

/** Leaves the room and closes the popover. */
function leave(): void {
  collabSession.leaveRoom();
  emit("close");
}
</script>

<template>
  <div
    class="fixed z-[65] w-64 rounded-xl border border-[var(--ui-border)] bg-[var(--ui-surface)] p-3 text-xs text-[var(--ui-text)] shadow-xl"
    :class="anchorClass"
    role="dialog"
    aria-label="茶绘房间面板"
  >
    <div class="flex items-center justify-between gap-2 pb-2">
      <span class="font-semibold">茶绘房间 #{{ state.roomId }}</span>
      <span class="rounded bg-[var(--ui-bg)] px-1.5 py-0.5 font-mono text-[11px]">
        {{ state.transportKind }}{{ state.rttMs != null ? ` ${state.rttMs}ms` : "" }}
      </span>
    </div>

    <div class="flex gap-1.5 pb-2.5">
      <button
        type="button"
        class="flex-1 rounded-lg bg-[var(--ui-accent)] px-2.5 py-1.5 font-medium text-white transition hover:opacity-90"
        @click="copyInvite"
      >
        {{ copied ? "已复制邀请链接" : "复制邀请链接" }}
      </button>
      <button
        type="button"
        class="rounded-lg border border-[var(--ui-border)] px-2 py-1.5 opacity-80 hover:opacity-100"
        @click="emit('close')"
      >
        收起
      </button>
    </div>

    <!-- Preset quick-reaction bubbles (no chat window) -->
    <div class="border-t border-[var(--ui-border)] py-2">
      <div class="mb-1.5 text-[11px] opacity-70">快捷画布气泡（2秒自消）</div>
      <div class="grid grid-cols-4 gap-1">
        <button
          v-for="item in QUICK_BUBBLES"
          :key="item"
          type="button"
          class="rounded-md border border-[var(--ui-border)] bg-[var(--ui-bg)] py-1 transition hover:border-[var(--ui-accent)]"
          @click="collabSession.sendQuickBubble(item)"
        >
          {{ item }}
        </button>
      </div>
    </div>

    <!-- Members list -->
    <div class="border-t border-[var(--ui-border)] py-2">
      <div class="mb-1.5 flex items-center justify-between text-[11px] opacity-70">
        <span>在线成员</span>
        <span>{{ state.peers.length }} / {{ state.maxPeers }}</span>
      </div>
      <div class="space-y-1.5">
        <div
          v-for="peer in state.peers"
          :key="peer.peerId"
          class="flex items-center justify-between gap-2"
        >
          <span class="flex min-w-0 items-center gap-1.5">
            <span
              class="h-2.5 w-2.5 shrink-0 rounded-full"
              :style="{ backgroundColor: peer.color }"
            ></span>
            <span class="truncate">
              {{ peer.name }}
              <template v-if="peer.peerId === state.localPeerId">（我）</template>
              <template v-if="peer.isHost">· 房主</template>
            </span>
          </span>
          <span
            v-if="isHost && peer.peerId !== state.localPeerId"
            class="flex shrink-0 items-center gap-1.5 text-[11px]"
          >
            <button
              type="button"
              class="opacity-70 hover:underline hover:opacity-100"
              @click="collabSession.transferHost(peer.peerId)"
            >
              移交
            </button>
            <button
              type="button"
              class="text-rose-500 opacity-80 hover:underline hover:opacity-100"
              @click="collabSession.kickPeer(peer.peerId)"
            >
              移出
            </button>
          </span>
        </div>
      </div>
    </div>

    <div class="flex items-center justify-between border-t border-[var(--ui-border)] pt-2">
      <button
        type="button"
        class="opacity-80 hover:underline hover:opacity-100"
        @click="emit('save-copy')"
      >
        另存本地副本
      </button>
      <button
        type="button"
        class="font-medium text-rose-500 hover:underline"
        @click="leave"
      >
        退出房间
      </button>
    </div>
  </div>
</template>
