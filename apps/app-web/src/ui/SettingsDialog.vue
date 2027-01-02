<!--
SPDX-FileCopyrightText: 2026 baitang_bt
SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>

SPDX-License-Identifier: MPL-2.0
-->

<script setup lang="ts">
/**
 * The 设置 entry in the topbar menu plus the floating settings window it
 * opens. Categories sit in a left nav and each renders its panel on the
 * right; the window teleports to body and closes on Escape, the backdrop,
 * or the × button. Escape/focus-trap/scroll-lock come from the shared
 * `dialog-shell` (same as `ui/dialog.ts`).
 */
import { UI_BTN_CLASS, WS_BTN_ICON_CLASS } from "./ui-tw";
import { MENU_ITEM_ICON_CLASS } from "./button-tw";
import { STUDIO_MORE_ITEM_CLASS } from "../board/dock-shell-tw";
import { PRESSURE_LABEL_CLASS, PRESSURE_ROW_CLASS } from "../canvas/pressure-tw";
import {
  SETTINGS_BACKDROP_CLASS,
  SETTINGS_BODY_CLASS,
  SETTINGS_DIALOG_CLASS,
  SETTINGS_FIELD_CLASS,
  SETTINGS_FIELD_LABEL_CLASS,
  SETTINGS_HEAD_CLASS,
  SETTINGS_MAIN_CLASS,
  SETTINGS_NAV_CLASS,
  SETTINGS_NAV_ITEM_CLASS,
  SETTINGS_SECTION_TEXT_CLASS,
  SETTINGS_SECTION_TITLE_CLASS,
  SETTINGS_TITLE_CLASS,
} from "./settings-tw";
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import PressureSettings from "../canvas/PressureSettings.vue";
import ShortcutSettings from "./ShortcutSettings.vue";
import TouchGestureSettings from "./TouchGestureSettings.vue";
import StorageSettings from "./StorageSettings.vue";
import { iconHtml } from "../icons";
import { EXPAND_MODAL_PANEL_CLASS, EXPAND_SCRIM_TRANSITION } from "./expand-motion-tw";
import ThemeToggle from "./ThemeToggle.vue";
import UiSwitch from "./UiSwitch.vue";
import AccentSettings from "./AccentSettings.vue";
import { rotationSnapSettings } from "../canvas/rotation-snap";
import { loadCanvasSampling, saveCanvasSampling, type CanvasSampling } from "../canvas/display-quality";
import { promptPwaInstall, pwaInstall } from "../pwa-install";
import { attachDialogShell, type DialogShell } from "./dialog-shell";
import type { BoardBridge } from "../board/board-ui";
import type { GalleryLibrary } from "@hcp/gallery";
import { platformHost } from "../platform-host";
import { SITE_INFO } from "../site-info";
import GalleryBackgroundSettings from "../gallery/GalleryBackgroundSettings.vue";
import PluginSettings from "../gallery/PluginSettings.vue";
import {
  POPUP_PICKER_SHAPES,
  popupShapeLabel,
  type PopupPickerShape,
} from "../color/color-settings";
import type { ToolbarPlacement, TopToolbarDirection } from "../chrome/toolbar-layout";

declare const __HCP_BUILD_COMMIT__: string;
const buildCommit = typeof __HCP_BUILD_COMMIT__ === "string" ? __HCP_BUILD_COMMIT__ : "dev";

type SettingsCategory = { id: string; label: string; icon: string };

/** Board-only entries need the bridge; the gallery gets app-wide settings only. */
const props = defineProps<{ bridge?: BoardBridge; library?: GalleryLibrary; menuItem?: boolean; rounded?: boolean }>();

/** True in dock chrome (desktop); false in float chrome (phone/tablet/touch-only). */
const isDesktop = computed(
  () => typeof document !== "undefined" && document.documentElement.dataset.chrome !== "float",
);
/** True inside Android/iOS/desktop native shells rather than the browser web app. */
const isNativeApp = computed(() => platformHost.isNativeShell());

/** Registered categories; new settings areas append here. */
const CATEGORIES = computed<SettingsCategory[]>(() => {
  const list: SettingsCategory[] = [];
  if (props.bridge) {
    list.push({ id: "brush", label: "画笔", icon: "brush" });
    list.push({ id: "layout", label: "布局", icon: "tune" });
    list.push({ id: "canvas", label: "画布", icon: "screen_rotation" });
    if (isDesktop.value) list.push({ id: "shortcuts", label: "快捷键", icon: "keyboard" });
    else list.push({ id: "gestures", label: "手势", icon: "touch_app" });
  }
  list.push({ id: "appearance", label: "外观", icon: "contrast" });
  list.push({ id: "storage", label: "存储管理", icon: "folder" });
  if (!props.bridge) {
    if (isNativeApp.value) list.push({ id: "about", label: "关于", icon: "info" });
    else list.push({ id: "app", label: "应用", icon: "download" });
  }
  if (!props.bridge) list.push({ id: "plugins", label: "插件", icon: "apps" });
  return list;
});

const open = ref(false);
const privacyOpen = ref(false);
const active = ref("");
const dialogEl = ref<HTMLElement | null>(null);

/** URL for the bundled privacy policy page, matched to the active app theme. */
function privacySrc(): string {
  const theme =
    typeof document !== "undefined" && document.documentElement.dataset.theme === "light"
      ? "light"
      : "dark";
  return `${SITE_INFO.privacyUrl}?theme=${theme}`;
}

/** Canvas display sampling choices shown in 外观. */
const CANVAS_SAMPLING_OPTIONS: { value: CanvasSampling; label: string }[] = [
  { value: "auto", label: "自动（推荐）" },
  { value: "smooth", label: "平滑" },
  { value: "sharp", label: "锐利" },
];
const canvasSampling = ref<CanvasSampling>(loadCanvasSampling());

/** Saves the canvas sampling choice; open boards repaint on the broadcast event. */
function onCanvasSamplingChange(event: Event): void {
  const value = (event.target as HTMLSelectElement).value as CanvasSampling;
  canvasSampling.value = value;
  saveCanvasSampling(value);
}
let shell: DialogShell | null = null;

/** Keeps the active tab valid for the current surface (board vs gallery). */
watch(
  CATEGORIES,
  (list) => {
    if (!list.some((cat) => cat.id === active.value)) active.value = list[0]?.id ?? "";
  },
  { immediate: true },
);

/** Opens the settings window. The host folds the hamburger menu on the same click. */
function show(): void {
  open.value = true;
}

/** Closes the settings window. A picker opened above it keeps the settings up until that picker closes. */
function hide(): void {
  if (document.querySelector(".ui-dialog-backdrop")) return;
  open.value = false;
}

/** Closes settings so the gallery page can be used to pick a background work. */
function closeForGalleryPick(): void {
  open.value = false;
}

/** Enters layout-edit mode from the 布局 page. */
function startLayoutEdit(): void {
  hide();
  props.bridge?.actions.chrome?.setLayoutEdit(true);
}

/** Switches mobile/tablet toolbar placement between left rail and top bar. */
function setToolbarPlacement(placement: ToolbarPlacement): void {
  props.bridge?.actions.chrome?.setToolbarPlacement(placement);
}

/** Switches tool order direction inside the top toolbar (`ltr` / `rtl`). */
function setTopToolbarDirection(dir: TopToolbarDirection): void {
  props.bridge?.actions.chrome?.setTopToolbarDirection(dir);
}

/** Opens the browser install dialog from the gallery 应用 page. */
function onInstallPwa(): void {
  void promptPwaInstall();
}

/** Desktop setting: which widget sits in the radial palette center. */
function onPopupShapeChange(event: Event): void {
  const shape = (event.target as HTMLSelectElement).value as PopupPickerShape;
  props.bridge?.actions.color?.setPopupShape(shape);
}

/** Opens the dialog shell after the panel mounts, and releases it on close. */
watch(open, async (isOpen) => {
  if (isOpen) {
    await nextTick();
    if (open.value && dialogEl.value) {
      shell = attachDialogShell({
        dialog: dialogEl.value,
        onDismiss: hide,
        /** Slot picker is above this window; Escape should close the picker first. */
        onKeyDown: (event) => {
          if (event.key !== "Escape") return false;
          if (privacyOpen.value) {
            privacyOpen.value = false;
            return true;
          }
          return Boolean(document.querySelector(".popup-slot-picker"));
        },
      });
    }
    return;
  }
  privacyOpen.value = false;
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
    :class="menuItem ? ['studio-more-item', STUDIO_MORE_ITEM_CLASS] : ['ws-btn', UI_BTN_CLASS, { '!rounded-[10px]': rounded }]"
    data-tooltip="压感等应用设置"
    aria-label="设置"
    @click="show"
  >
    <span :class="menuItem ? MENU_ITEM_ICON_CLASS : WS_BTN_ICON_CLASS" v-html="iconHtml('settings_applications')"></span><span>设置</span>
  </button>
  <Teleport to="body">
    <Transition v-bind="EXPAND_SCRIM_TRANSITION">
    <div v-if="open" :class="SETTINGS_BACKDROP_CLASS" @click="hide">
      <div
        ref="dialogEl"
        :class="[SETTINGS_DIALOG_CLASS, EXPAND_MODAL_PANEL_CLASS]"
        role="dialog"
        aria-modal="true"
        aria-label="设置"
        @click.stop
      >
        <header :class="SETTINGS_HEAD_CLASS">
          <span :class="SETTINGS_TITLE_CLASS">设置</span>
          <button type="button" :class="[UI_BTN_CLASS, 'is-icon']" aria-label="关闭设置" @click="hide">
            <span v-html="iconHtml('close')"></span>
          </button>
        </header>
        <div :class="SETTINGS_MAIN_CLASS">
          <nav :class="SETTINGS_NAV_CLASS" aria-label="设置分类">
            <button
              v-for="cat in CATEGORIES"
              :key="cat.id"
              type="button"
              :class="[SETTINGS_NAV_ITEM_CLASS, { 'is-active': active === cat.id }]"
              @click="active = cat.id"
            >
              <span v-html="iconHtml(cat.icon)"></span><span>{{ cat.label }}</span>
            </button>
          </nav>
          <div :class="SETTINGS_BODY_CLASS">
            <PressureSettings v-if="active === 'brush'" />
            <section v-else-if="active === 'layout'" class="settings-section">
              <template v-if="bridge && !isDesktop">
                <h3 :class="SETTINGS_SECTION_TITLE_CLASS">工具栏位置</h3>
                <p :class="SETTINGS_SECTION_TEXT_CLASS">
                  选择经典的左侧工具栏，或参考 Procreate 的顶部工具栏（左侧仅保留两条粗细/不透明度大滑条，撤销与重做移至左上角）。
                </p>
                <div class="mb-[var(--ui-space-4)] inline-flex flex-wrap gap-[var(--ui-space-2)]" role="radiogroup" aria-label="工具栏位置">
                  <button
                    type="button"
                    role="radio"
                    :class="[UI_BTN_CLASS, { 'is-primary': bridge.ui.toolbarPlacement === 'left' }]"
                    :aria-checked="bridge.ui.toolbarPlacement === 'left'"
                    @click="setToolbarPlacement('left')"
                  >左侧工具栏</button>
                  <button
                    type="button"
                    role="radio"
                    :class="[UI_BTN_CLASS, { 'is-primary': bridge.ui.toolbarPlacement === 'top' }]"
                    :aria-checked="bridge.ui.toolbarPlacement === 'top'"
                    @click="setToolbarPlacement('top')"
                  >顶部工具栏</button>
                </div>
              </template>
              <h3 :class="SETTINGS_SECTION_TITLE_CLASS">自定义布局</h3>
              <p :class="SETTINGS_SECTION_TEXT_CLASS">
                <template v-if="bridge && !isDesktop && bridge.ui.toolbarPlacement === 'top'">
                  调整顶部工具栏和收纳菜单里按钮的顺序，或把不常用的按钮收进收纳。笔刷和橡皮可自由排序，但不能收进收纳。
                </template>
                <template v-else>
                  调整左侧边栏和收纳菜单里按钮的顺序，或把不常用的按钮收进收纳。笔刷和橡皮可自由排序，但不能收进收纳。进入调整后，画布左上、左下、右下三个角可以填入撤销、重做或切换橡皮/笔。没填的角在绘画时不显示。
                </template>
              </p>
              <button type="button" :class="[UI_BTN_CLASS, 'is-primary']" @click="startLayoutEdit">调整布局</button>
            </section>
            <ShortcutSettings v-else-if="active === 'shortcuts'" :bridge="bridge" />
            <PluginSettings v-else-if="active === 'plugins'" />
            <TouchGestureSettings v-else-if="active === 'gestures'" />
            <section v-else-if="active === 'canvas'" class="settings-section">
              <h3 :class="SETTINGS_SECTION_TITLE_CLASS">角度吸附</h3>
              <p :class="SETTINGS_SECTION_TEXT_CLASS">
                双指旋转接近 0°、90°、180°、270° 时吸住。转得很慢（大约三秒才过一度）时不吸，方便把角度停在任意位置。
              </p>
              <div :class="PRESSURE_ROW_CLASS">
                <span :class="PRESSURE_LABEL_CLASS">吸附到直角</span>
                <UiSwitch
                  :model-value="rotationSnapSettings.enabled"
                  label="角度吸附开关"
                  @update:model-value="(value) => (rotationSnapSettings.enabled = value)"
                />
              </div>
            </section>
            <section v-else-if="active === 'storage'" class="settings-section">
              <h3 :class="SETTINGS_SECTION_TITLE_CLASS">存储管理</h3>
              <p :class="SETTINGS_SECTION_TEXT_CLASS">
                管理从服务器按需下载到本地的字体缓存。删除全部已下载字体不会影响你自行导入的本地字体。
              </p>
              <StorageSettings />
            </section>
            <section v-else-if="active === 'app'" class="settings-section">
              <h3 :class="SETTINGS_SECTION_TITLE_CLASS">安装到设备</h3>
              <p v-if="pwaInstall.installed" :class="SETTINGS_SECTION_TEXT_CLASS">已在应用中打开。画作仍保存在这台设备上。</p>
              <template v-else-if="pwaInstall.canPrompt">
                <p :class="SETTINGS_SECTION_TEXT_CLASS">安装后从图标打开，没有浏览器地址栏。画作仍保存在这台设备上。</p>
                <button type="button" :class="[UI_BTN_CLASS, 'is-primary']" @click="onInstallPwa">安装到设备</button>
              </template>
              <p v-else :class="SETTINGS_SECTION_TEXT_CLASS">
                这个浏览器不能直接弹出安装。在 Safari 里点分享，再选「添加到主屏幕」。
              </p>
              <h3 :class="SETTINGS_SECTION_TITLE_CLASS">隐私条款</h3>
              <p :class="SETTINGS_SECTION_TEXT_CLASS">
                <button type="button" :class="UI_BTN_CLASS" @click="privacyOpen = true">查看隐私条款</button>
              </p>
              <h3 :class="SETTINGS_SECTION_TITLE_CLASS">构建版本</h3>
              <p :class="SETTINGS_SECTION_TEXT_CLASS">
                当前提交：<code>{{ buildCommit }}</code>
              </p>
            </section>
            <section v-else-if="active === 'about'" class="settings-section">
              <h3 :class="SETTINGS_SECTION_TITLE_CLASS">APP 备案号</h3>
              <p :class="SETTINGS_SECTION_TEXT_CLASS">
                <a
                  class="text-inherit underline hover:text-[var(--ui-text)]"
                  :href="SITE_INFO.icpUrl"
                  target="_blank"
                  rel="noopener noreferrer"
                >{{ SITE_INFO.appIcpNumber || "暂无" }}</a>
              </p>
              <h3 :class="SETTINGS_SECTION_TITLE_CLASS">隐私条款</h3>
              <p :class="SETTINGS_SECTION_TEXT_CLASS">
                <button type="button" :class="UI_BTN_CLASS" @click="privacyOpen = true">查看隐私条款</button>
              </p>
              <h3 :class="SETTINGS_SECTION_TITLE_CLASS">构建版本</h3>
              <p :class="SETTINGS_SECTION_TEXT_CLASS">
                当前提交：<code>{{ buildCommit }}</code>
              </p>
            </section>
            <section v-else-if="active === 'appearance'" class="settings-section">
              <h3 :class="SETTINGS_SECTION_TITLE_CLASS">主题</h3>
              <p :class="SETTINGS_SECTION_TEXT_CLASS">
                选择深色、浅色或跟随系统。默认深色；选择会记住，图库与画板共用。
              </p>
              <ThemeToggle />
              <AccentSettings :bridge="bridge" />
              <h3 :class="SETTINGS_SECTION_TITLE_CLASS">画布显示采样</h3>
              <p :class="SETTINGS_SECTION_TEXT_CLASS">
                放大查看时画布像素如何显示。自动：200% 以下平滑，200% 及以上锐利（可见像素）。只影响显示，不影响作品和导出。
              </p>
              <label :class="SETTINGS_FIELD_CLASS">
                <span :class="SETTINGS_FIELD_LABEL_CLASS">采样方式</span>
                <select
                  class="color-mode-select min-w-[8em]"
                  aria-label="画布显示采样"
                  :value="canvasSampling"
                  @change="onCanvasSamplingChange"
                >
                  <option v-for="opt in CANVAS_SAMPLING_OPTIONS" :key="opt.value" :value="opt.value">
                    {{ opt.label }}
                  </option>
                </select>
              </label>
              <GalleryBackgroundSettings
                v-if="library"
                :library="library"
                @pick-from-gallery="closeForGalleryPick"
                @adjust-background="closeForGalleryPick"
              />
              <template v-if="bridge && isDesktop">
                <h3 :class="SETTINGS_SECTION_TITLE_CLASS">右键调色盘</h3>
                <p :class="SETTINGS_SECTION_TEXT_CLASS">
                  中央取色面形状（方形 / 圆形 / 三角形），与右侧栏取色模式分开保存。
                </p>
                <label :class="SETTINGS_FIELD_CLASS">
                  <span :class="SETTINGS_FIELD_LABEL_CLASS">中央样式</span>
                  <select
                    class="color-mode-select min-w-[8em]"
                    aria-label="右键调色盘中央样式"
                    :value="bridge.ui.popupPickerShape"
                    @change="onPopupShapeChange"
                  >
                    <option v-for="shape in POPUP_PICKER_SHAPES" :key="shape" :value="shape">
                      {{ popupShapeLabel(shape) }}
                    </option>
                  </select>
                </label>
              </template>
            </section>
          </div>
        </div>
      </div>
    </div>
    </Transition>
    <Transition v-bind="EXPAND_SCRIM_TRANSITION">
      <div
        v-if="open && privacyOpen"
        class="fixed inset-0 z-[calc(var(--ui-z-modal)+3)] flex flex-col bg-[var(--ui-bg)] text-[var(--ui-text)]"
        role="dialog"
        aria-modal="true"
        aria-label="隐私条款"
      >
        <header :class="SETTINGS_HEAD_CLASS">
          <span :class="SETTINGS_TITLE_CLASS">隐私条款</span>
          <button type="button" :class="[UI_BTN_CLASS, 'is-icon']" aria-label="关闭隐私条款" @click="privacyOpen = false">
            <span v-html="iconHtml('close')"></span>
          </button>
        </header>
        <iframe :src="privacySrc()" title="隐私条款" class="min-h-0 w-full flex-1 border-0 bg-transparent"></iframe>
      </div>
    </Transition>
  </Teleport>
</template>
