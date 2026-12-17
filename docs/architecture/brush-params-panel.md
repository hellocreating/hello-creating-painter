<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

# 笔刷库参数面板（第一版）

> **给实现用。** 入口在笔刷库顶栏，只暴露引擎已经能实时改画布的参数。  
> **不要**做画世界 / Sketchbook 里引擎还没有的滑条，也不要做成灰色占位。  
> **快照：** 2026-12-17。上位：[`brush-engine-improve.md`](./brush-engine-improve.md)（UI 不得用 shaping 假参数冒充换笔）。

## 入口

文件：`apps/app-web/src/tools/BrushLibrary.vue`。

顶栏现在是标题 + 关闭叉号。在叉号**左侧**加一枚参数按钮：

- 图标用已有 `tune`（`icons.ts` 的 `SVG_TUNE`）。
- `aria-label`：`笔刷参数`。
- **导出模式**（多选导出）下不显示。
- 编辑对象是当前选中笔刷：`bridge.ui.activeEntryId`。标题写该笔的名称。
- 点一次打开，再点或点面板外关闭。关掉笔刷库后参数面板可以留着。

视觉与现有浮层一致（工具 flyout / 笔刷库）：

- 底：`color-mix(in srgb, var(--ui-panel) 95%, transparent)` + `blur(var(--ui-glass-blur))`。
- 贴工具栏的一边直角；朝画布的**右上、右下**圆角（`border-radius: 0 var(--ui-radius-card) var(--ui-radius-card) 0`）。左下保持直角。

## 第一版控件（6 个，拖动下一笔生效）

| 控件 | 写入 | 存储 |
|---|---|---|
| 粗细 | `bridge.ui.brushSize` / `engine.setParams({ size })` | 已有全局笔刷参数 |
| 笔画不透明度 | `BrushParams.opacity` / `setOpacity` | 已有全局笔刷参数 |
| 位置平滑 | `feelSettings.posSmoothing` → `engine.setFeel` | `hcp-brush-feel-v1` |
| 压力平滑 | `feelSettings.pressureSmoothing` | 同上 |
| 起笔 | `feelSettings.startTaper` | 同上 |
| 收笔 | `feelSettings.endTaper` | 同上 |

手感状态在 `apps/app-web/src/canvas/feel-settings.ts`。设置里的压感页已经在改同一份 reactive 状态。参数面板**复用它**，不要再写一套 localStorage 或第二份滑条状态。百分比 0–100，进 wasm 前归一化到 0–1（现有 `watchEngineFeel` 已做）。

**手感是全局的，不是每支笔一份。** 换笔不会把平滑/收笔切回「这支笔自己的值」。第一版在面板上用一行字写明这一点。粗细和不透明度同样是当前绘画参数，不是写进 `.myb` 的预设字段。

## 明确不做

对照画世界 Pro、Sketchbook 的参数页，下面这些引擎还不能改。不要做控件，也不要做禁用占位：

- 笔尖位图、形状开关、圆度、硬度（除橡皮已有的硬/软预设切换）
- 抗锯齿档、纹理、流量、间距、丝带
- 大小 / 不透明度 / 流量随机
- 把压力曲线绑到单支笔（曲线编辑留在设置里的压感页）

以后要做，先在 `hcp-brush` 里让该参数进笔画，再加 UI。

## 验收

- 笔刷库顶栏、叉号左侧有 `tune` 按钮；导出模式没有。
- 面板只有上表 6 个滑条；拖粗细或不透明度，下一笔立刻变。
- 改手感后，设置 → 压感页上的数字一起变；反过来也一样。
- 面板是 95% 玻璃，只圆右上和右下。
