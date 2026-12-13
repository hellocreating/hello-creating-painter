<script setup lang="ts">
/**
 * The 设置 entry in the topbar menu plus the floating settings window it
 * opens. Categories sit in a left nav and each renders its panel on the
 * right; the window teleports to body and closes on Escape, the backdrop,
 * or the × button. Escape/focus-trap/scroll-lock come from the shared
 * `dialog-shell` (same as `ui/dialog.ts`).
 */
import { nextTick, onBeforeUnmount, ref, watch } from "vue";
import PressureSettings from "../canvas/PressureSettings.vue";
import { attachDialogShell, type DialogShell } from "./dialog-shell";
import type { BoardBridge } from "../board/board-ui";

type SettingsCategory = { id: string; label: string; icon: string };

const props = defineProps<{ bridge: BoardBridge }>();

/** Registered categories; new settings areas append here. */
const CATEGORIES: SettingsCategory[] = [
  { id: "brush", label: "画笔", icon: "brush" },
  { id: "layout", label: "布局", icon: "tune" },
];

const open = ref(false);
const active = ref(CATEGORIES[0].id);
const dialogEl = ref<HTMLElement | null>(null);
let shell: DialogShell | null = null;

/** Opens the settings window. The host folds the topbar menu on the same click. */
function show(): void {
  open.value = true;
}

/** Closes the settings window. */
function hide(): void {
  open.value = false;
}

/**
 * Enters layout-edit mode from the 布局 page. The board takes over with its
 * own banner and 完成 button, so the settings window closes first.
 */
function startLayoutEdit(): void {
  hide();
  props.bridge.actions.chrome?.setLayoutEdit(true);
}

watch(open, async (isOpen) => {
  if (isOpen) {
    await nextTick();
    if (open.value && dialogEl.value) {
      shell = attachDialogShell({ dialog: dialogEl.value, onDismiss: hide });
    }
    return;
  }
  shell?.release();
  shell = null;
});

onBeforeUnmount(() => {
  shell?.release();
  shell = null;
});
</script>

<template>
  <button
    type="button"
    id="settingsBtn"
    class="ws-btn"
    data-tooltip="压感等应用设置"
    aria-label="设置"
    @click="show"
  >
    <span class="ws-btn-icon material-symbols-outlined" aria-hidden="true">settings_applications</span><span>设置</span>
  </button>
  <Teleport to="body">
    <div v-if="open" class="settings-backdrop" @click="hide">
      <div ref="dialogEl" class="settings-dialog" role="dialog" aria-modal="true" aria-label="设置" @click.stop>
        <header class="settings-head">
          <span class="settings-title">设置</span>
          <button type="button" class="ui-btn is-icon" aria-label="关闭设置" @click="hide">
            <span class="material-symbols-outlined" aria-hidden="true">close</span>
          </button>
        </header>
        <div class="settings-main">
          <nav class="settings-nav" aria-label="设置分类">
            <button
              v-for="cat in CATEGORIES"
              :key="cat.id"
              type="button"
              class="settings-nav-item"
              :class="{ 'is-active': active === cat.id }"
              @click="active = cat.id"
            >
              <span class="material-symbols-outlined" aria-hidden="true">{{ cat.icon }}</span><span>{{ cat.label }}</span>
            </button>
          </nav>
          <div class="settings-body">
            <PressureSettings v-if="active === 'brush'" />
            <section v-else-if="active === 'layout'" class="settings-section">
              <h3 class="settings-section-title">自定义布局</h3>
              <p class="settings-section-text">
                调整左侧边栏按钮的顺序，或把不常用的按钮收进收纳。笔刷和橡皮始终保持在原位。
              </p>
              <button type="button" class="ui-btn is-primary" @click="startLayoutEdit">调整布局</button>
            </section>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
