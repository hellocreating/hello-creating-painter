<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
import { ref, watch } from "vue";
import { collabSession } from "../session/collab-session";
import {
  getCollabDisplayName,
  parseCollabInviteHash,
  setCollabDisplayName,
} from "../settings";

const props = defineProps<{
  initialRoomId?: string;
  initialJoinToken?: string;
}>();

const emit = defineEmits<{ (e: "close"): void }>();

const tab = ref<"join" | "create">(props.initialRoomId ? "join" : "create");
const nickname = ref(getCollabDisplayName());
const inviteInput = ref(
  props.initialRoomId && props.initialJoinToken
    ? `${props.initialRoomId}:${props.initialJoinToken}`
    : "",
);
const passcode = ref("");
const maxPeers = ref(8);
const localError = ref("");

const state = collabSession.state;

watch(
  () => state.status,
  (status) => {
    if (status === "live") emit("close");
  },
);

/** Creates a private Tea-Drawing room as host. */
async function onCreate(): Promise<void> {
  localError.value = "";
  setCollabDisplayName(nickname.value);
  await collabSession.createRoom(maxPeers.value, passcode.value.trim() || undefined);
}

/** Parses an invite link or `ROOM:TOKEN` string and joins the private room. */
async function onJoin(): Promise<void> {
  localError.value = "";
  setCollabDisplayName(nickname.value);
  const raw = inviteInput.value.trim();
  const parsed =
    parseCollabInviteHash(raw) ??
    (() => {
      const parts = raw.split(":");
      if (parts.length === 2 && parts[0] && parts[1]) {
        return { roomId: parts[0].trim(), joinToken: parts[1].trim() };
      }
      return null;
    })();
  if (!parsed) {
    localError.value = "请粘贴房主分享的邀请链接或「房间号:令牌」";
    return;
  }
  await collabSession.joinRoom(
    parsed.roomId,
    parsed.joinToken,
    passcode.value.trim() || undefined,
  );
}
</script>

<template>
  <div
    class="fixed inset-0 z-[75] flex items-center justify-center bg-black/45 p-4"
    role="dialog"
    aria-modal="true"
    aria-label="茶绘联机"
    @click.self="emit('close')"
  >
    <div class="w-full max-w-sm rounded-2xl border border-[var(--ui-border)] bg-[var(--ui-surface)] p-4 text-xs text-[var(--ui-text)] shadow-2xl">
      <div class="mb-3 flex items-center justify-between">
        <h3 class="text-sm font-semibold">联机合作绘画（茶绘）</h3>
        <button
          type="button"
          class="rounded px-1.5 py-0.5 opacity-70 hover:opacity-100"
          @click="emit('close')"
        >
          ✕
        </button>
      </div>

      <div class="mb-3 flex gap-1.5">
        <button
          type="button"
          class="flex-1 rounded-lg py-1.5 font-medium transition"
          :class="
            tab === 'create'
              ? 'bg-[var(--ui-accent)] text-white'
              : 'border border-[var(--ui-border)] bg-[var(--ui-bg)]'
          "
          @click="tab = 'create'"
        >
          创建私密房
        </button>
        <button
          type="button"
          class="flex-1 rounded-lg py-1.5 font-medium transition"
          :class="
            tab === 'join'
              ? 'bg-[var(--ui-accent)] text-white'
              : 'border border-[var(--ui-border)] bg-[var(--ui-bg)]'
          "
          @click="tab = 'join'"
        >
          凭链接加入
        </button>
      </div>

      <div class="space-y-2.5">
        <label class="block space-y-1">
          <span class="opacity-75">你的昵称</span>
          <input
            v-model="nickname"
            type="text"
            maxlength="16"
            class="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2.5 py-1.5"
            placeholder="输入画师昵称"
          />
        </label>

        <template v-if="tab === 'create'">
          <label class="block space-y-1">
            <span class="opacity-75">人数上限（2–16，默认 8）</span>
            <input
              v-model.number="maxPeers"
              type="number"
              min="2"
              max="16"
              class="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2.5 py-1.5"
            />
          </label>
          <label class="block space-y-1">
            <span class="opacity-75">可选房间口令（留空则仅凭邀请链接加入）</span>
            <input
              v-model="passcode"
              type="password"
              class="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2.5 py-1.5"
              placeholder="可选"
            />
          </label>
          <button
            type="button"
            class="w-full rounded-lg bg-[var(--ui-accent)] py-2 font-medium text-white disabled:opacity-50"
            :disabled="state.status === 'connecting'"
            @click="onCreate"
          >
            {{ state.status === "connecting" ? "正在建房…" : "创建并生成邀请链接" }}
          </button>
        </template>

        <template v-else>
          <label class="block space-y-1">
            <span class="opacity-75">房主邀请链接或房间号:令牌</span>
            <input
              v-model="inviteInput"
              type="text"
              class="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2.5 py-1.5 font-mono"
              placeholder="https://.../#collab=ROOM:TOKEN"
            />
          </label>
          <label class="block space-y-1">
            <span class="opacity-75">房间口令（如房主设置了口令）</span>
            <input
              v-model="passcode"
              type="password"
              class="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2.5 py-1.5"
              placeholder="可选"
            />
          </label>
          <button
            type="button"
            class="w-full rounded-lg bg-[var(--ui-accent)] py-2 font-medium text-white disabled:opacity-50"
            :disabled="state.status === 'connecting'"
            @click="onJoin"
          >
            {{ state.status === "connecting" ? "正在加入…" : "加入茶绘房间" }}
          </button>
        </template>

        <p v-if="localError || state.errorText" class="text-rose-500">
          {{ localError || state.errorText }}
        </p>
        <p class="text-[11px] opacity-65">
          仅支持私密邀请链接加入，不提供公开野房列表；每人自动获得专属图层并独立撤销。
        </p>
      </div>
    </div>
  </div>
</template>
