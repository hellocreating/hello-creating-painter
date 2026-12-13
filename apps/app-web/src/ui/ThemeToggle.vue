<script setup lang="ts">
/**
 * Manual dark / light switch as a Vue component. Shows the theme it will
 * switch to, not the one already on screen. The choice persists via setTheme.
 */
import { computed, ref } from "vue";
import { setTheme } from "../platform";

const theme = ref<"dark" | "light">(
  document.documentElement.dataset.theme === "light" ? "light" : "dark",
);

const nextLabel = computed(() => (theme.value === "dark" ? "浅色" : "深色"));
const nextIcon = computed(() => (theme.value === "dark" ? "light_mode" : "dark_mode"));

/** Flips the theme and remembers it. */
function toggle(): void {
  const next = theme.value === "dark" ? "light" : "dark";
  setTheme(next);
  theme.value = next;
}
</script>

<template>
  <button
    type="button"
    class="ws-btn"
    :aria-label="`切换到${nextLabel}`"
    :title="`切换到${nextLabel}`"
    @click="toggle"
  >
    <span class="ws-btn-icon material-symbols-outlined" aria-hidden="true">{{ nextIcon }}</span>
    <span>{{ nextLabel }}</span>
  </button>
</template>
