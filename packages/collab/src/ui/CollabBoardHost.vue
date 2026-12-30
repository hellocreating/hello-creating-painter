<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import { collabSession } from "../session/collab-session";
import { parseCollabInviteHash } from "../settings";
import CollabJoinDialog from "./CollabJoinDialog.vue";
import CollabOverlay from "./CollabOverlay.vue";
import CollabPill from "./CollabPill.vue";
import CollabPopover from "./CollabPopover.vue";

const emit = defineEmits<{ (e: "save-copy"): void }>();

const placement = ref<"desktop-strip" | "left-rail" | "top-bar">("desktop-strip");
const rtl = ref(false);
const popoverOpen = ref(false);
const joinDialogOpen = ref(false);
const inviteRoomId = ref("");
const inviteJoinToken = ref("");
let observer: MutationObserver | null = null;

/** Reads `<html data-chrome data-toolbar data-toolbar-dir>` to pick the matching anchor slot. */
function syncLayoutMode(): void {
  const ds = document.documentElement.dataset;
  if (ds.chrome === "float") {
    placement.value = ds.toolbar === "top" ? "top-bar" : "left-rail";
    rtl.value = ds.toolbarDir === "rtl";
  } else {
    placement.value = "desktop-strip";
    rtl.value = false;
  }
}

/** Opens the room popover when live, or the create/join dialog when idle. */
function onPillToggle(): void {
  if (collabSession.state.status === "idle") {
    joinDialogOpen.value = true;
  } else {
    popoverOpen.value = !popoverOpen.value;
  }
}

onMounted(() => {
  syncLayoutMode();
  observer = new MutationObserver(syncLayoutMode);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-chrome", "data-toolbar", "data-toolbar-dir"],
  });

  const invite = parseCollabInviteHash(window.location.hash);
  if (invite && collabSession.state.status === "idle") {
    inviteRoomId.value = invite.roomId;
    inviteJoinToken.value = invite.joinToken;
    joinDialogOpen.value = true;
  }
});

onBeforeUnmount(() => {
  observer?.disconnect();
  observer = null;
});
</script>

<template>
  <!-- Floating slot anchored to match current layout (left-rail / top-bar / desktop-strip) -->
  <div
    class="fixed z-[60]"
    :class="
      placement === 'left-rail'
        ? 'bottom-3 left-2'
        : placement === 'top-bar'
          ? rtl
            ? 'left-3 top-2'
            : 'right-24 top-2'
          : 'right-3 top-1.5'
    "
  >
    <CollabPill :placement="placement" @toggle="onPillToggle" />
  </div>

  <CollabPopover
    v-if="popoverOpen && collabSession.state.status !== 'idle'"
    :placement="placement"
    :rtl="rtl"
    @close="popoverOpen = false"
    @save-copy="emit('save-copy')"
  />

  <CollabOverlay @save-copy="emit('save-copy')" />

  <CollabJoinDialog
    v-if="joinDialogOpen"
    :initial-room-id="inviteRoomId"
    :initial-join-token="inviteJoinToken"
    @close="joinDialogOpen = false"
  />
</template>
