# HCP UI 路线图

> 目标：把 HCP 的界面从「沿用 inkmesh 的可用壳」提升到「有明确设计语言、桌面与移动各自顺手」的产品级 UI。
> 依据：外部优秀工具软件的公开评价 + 本仓现状。研究结论见本文件 §7。
> 状态：2026-12-08 起草，未开工。

---

## 0. 判断标准

UI 是否真的变好，只看四条，不看「像不像某某软件」：

| 标准 | 含义 | 怎么验 |
|---|---|---|
| **画布优先** | 绘制时界面占屏越小越好；面板可收起 | 移动端默认态画布占比 ≥ 90% |
| **上下文而非参数墙** | 右栏显示「当前选中对象的属性」，不是所有参数平铺 | 选中笔刷/图层/形状，右栏内容随之切换 |
| **一套视觉语言** | 描边、圆角、阴影、三态、图标同源 | 全局搜索 `border-radius` / `box-shadow` 无散落特例 |
| **操作有语法** | 手势、快捷键、浮窗位置稳定可预期 | 一张手势表 + 一张快捷键表，且实现全覆盖 |

四条不达标，加功能只会放大 Krita 式「能用的乱」。

---

## 1. 现状基线（开工前事实）

| 项 | 现状 | 位置 |
|---|---|---|
| 设计 token | 只有 inkmesh 那套 `--ws-bg/panel/line/text/muted/accent/viewport/left-w/right-w` | `apps/app-web/src/vendor/ink-ui/collab-workspace.css` |
| 圆角策略 | 几乎全 `border-radius: 0`，少量 `50%`（圆形按钮） | `styles.css`、`collab-workspace.css` |
| 阴影策略 | 混用：`0 4px 12px / .35`、`0 3px 10px / .45`、`0 1px 4px / .55`、`inset 1px 1px 0 rgb(255 255 255 / .1)` | 两处 CSS 各写一套 |
| 图标 | Material Symbols Outlined，字体按 `icon_names` 子集加载 | `apps/app-web/index.html`、`src/icons.ts` |
| 桌面布局 | 左工具轨 + 中画布 + 右 dock（调色 / 粗细 / 图层） | `board-host.ts` |
| 移动布局 | `@media (max-width:900px)`：右栏隐藏，右下调色 puck + 图层抽屉 | `styles.css:600`、`layers/layer-drawer.ts` |
| 移动浮窗 | 调色 sheet + 图层抽屉，`onOpenChange` 互斥 | `color/mobile-palette.ts`、`layers/layer-drawer.ts` |
| 手势 | 未见统一手势层 | — |
| 深浅主题 | 仅深色；底色中性灰 + 单一蓝 accent（符合 `dark-ui-grayscale`） | — |

**结论：当前不缺面板，缺的是 token 收敛、上下文化、移动端热区与手势语法。**

---

## 2. 总体阶段

| 阶段 | 主题 | 产出 | 预估 |
|---|---|---|---|
| **P0** | 一致性收敛 | UI token 表 + 图标 allowlist + 样式清理 | 1–2 天 |
| **P1** | 移动端画布优先 | 拇指热区重排 + 手势表 + 全屏模式 + 浮窗视觉 | 2–3 天 |
| **P2** | 桌面端上下文化 | 右栏上下文属性 + 命令面板 + 径向工具盘 | 3–5 天 |
| **P3** | 动图工作区骨架 | 底部紧凑时间轴 + 洋葱皮开关条 | 随 P3 动图一起 |
| **P4** | 主题与个性化 | 明色主题 / accent 可选 / 面板密度 | 视需要 |

P0 → P1 是「看起来是同一个产品」的门槛；P2 → P3 是「专业感」的门槛。

---

## 3. P0 — 一致性收敛

### P0-1 建立 token 表

新建 `apps/app-web/src/vendor/ink-ui/ui-tokens.css`（或直接扩 `collab-workspace.css` 的 `:root`），只放语义变量：

```css
:root {
  /* 中性灰阶（保持 neutral，不用蓝灰底） */
  --ui-bg: #181818;
  --ui-panel: #232323;
  --ui-panel-2: #2b2b2b;
  --ui-line: #3d3d3d;
  --ui-line-strong: #4a4a4a;
  --ui-text: #e8e8e8;
  --ui-muted: #9a9a9a;

  /* 单一 accent */
  --ui-accent: #3d8eff;
  --ui-accent-weak: rgb(61 142 255 / .16);

  /* 几何 */
  --ui-radius: 0;          /* 保持直角风格；改圆角只动这一处 */
  --ui-radius-pill: 999px;
  --ui-hairline: 1px;

  /* 阴影只留三档 */
  --ui-shadow-1: 0 1px 4px rgb(0 0 0 / .45);   /* 贴面元素 */
  --ui-shadow-2: 0 4px 12px rgb(0 0 0 / .45);  /* 浮层 */
  --ui-shadow-3: 0 10px 28px rgb(0 0 0 / .55); /* 模态 */

  /* 动效 */
  --ui-dur: 120ms;
  --ui-ease: cubic-bezier(.2, 0, 0, 1);
}
```

保留 `--ws-*` 作为别名指向 `--ui-*`，避免一次性大改。

**验收**：CSS 中不再出现裸写的 `rgb(0 0 0 / .45)` 类阴影字面量；`border-radius` 只出现 token 或 `50%`。

### P0-2 三态统一

定义 `hover / active / selected` 的统一表达：

| 态 | 表达方式 |
|---|---|
| hover | 背景提亮一档（`--ui-panel` → `--ui-panel-2`） |
| active（按下） | 内描边 `inset 0 0 0 1px var(--ui-accent)` |
| selected | accent 侧条或 accent 描边 + 图标 `FILL=1` |

**验收**：工具轨、图层次级菜单、图库按钮三处三态一致，不再各写一种。

### P0-3 去掉「渐变 + 投影 + 描边」叠加

现状 `styles.css` 里 puck/按钮同时有 `border`、`inset 1px 1px 0 rgb(255 255 255 / .1)`、外阴影。P0 统一为：**要么描边，要么阴影，不叠加**。

**验收**：截图与 Krita 反例对比，不再有「过去的立体感」；浮层靠阴影，内联元素靠描边。

### P0-4 图标 allowlist

- 唯一图标源：Material Symbols Outlined。
- `index.html` 的 `icon_names` 是唯一清单，新增图标必须同时改这里，否则字体子集缺失会显示空。
- 语义别名集中在 `src/icons.ts`：业务代码写 `iconHtml("delete")`，不在别处硬编码字形名。

**验收**：全仓 `material-symbols-outlined` 只出现在 `icons.ts` 及少数结构模板；`grep` 无未登记图标名。

---

## 4. P1 — 移动端：画布优先

### P1-1 拇指热区重排（最高优先）

依据 Shapr3D 的真实回归案例：把撤销/图层移上顶栏后，平板握持用户拇指够不到，社区反弹后撤销被放回左下。

| 位置 | 放什么 |
|---|---|
| **左下** | 撤销 / 重做（最频繁） |
| **右下** | 调色 puck、图层抽屉入口（现状已在此） |
| 顶部 | 返回图库、保存、更多（低频） |
| 顶部禁止 | 撤销/重做、图层、调色 |

**实现**：移动端新增 `.mobile-corner-left` 容器（`position: fixed; left: calc(12px + env(safe-area-inset-left)); bottom: ...`），与现有 puck 对称。

**验收**：单手竖屏握持，拇指不移动手掌即可触达撤销、图层、调色。

### P1-2 手势语法表

| 手势 | 动作 |
|---|---|
| 两指点按 | 撤销 |
| 三指点按 | 重做 |
| 双指捏合 | 缩放 |
| 双指旋转 | 旋转画布 |
| 双指拖动 | 平移 |
| 快速捏合 | 适配画布（fit） |
| 长按画布 | 吸管取色 |
| 四指点按 | 隐藏 / 显示界面 |
| 笔 = 绘制，手指 = 视图 | 防误触 |

**实现要点**：在画布容器上装一个独立 `gesture` 模块，不与笔刷 `pointerdown` 抢事件；按 `pointerType` 区分笔与手指（同 Nomad / Shapr3D 做法）。指针事件先给手势层判定，未命中再转笔刷。

**验收**：上述 9 条全部可用；手指在画布上滑动不会留下笔迹。

### P1-3 全屏模式

- 入口：顶部一个按钮 + 四指点按。
- 行为：左栏、右栏、puck、抽屉全部淡出；保留一个极小的「显示界面」提示角标。
- 用 `--ui-dur` 过渡，不弹模态。

**验收**：进入后画布占比 ≥ 95%，无残留面板。

### P1-4 浮窗视觉

现状 puck / sheet 边框与阴影偏重。P1 改为：

- 半透明面板 + `backdrop-filter: blur()`（可配强度），降低遮挡。
- 浮窗最大高度 ≤ 屏高 55%，内部滚动。
- 点画布即收起（已有互斥逻辑，补视觉收尾）。

**验收**：打开调色/图层时不遮挡正在画的中部区域；小屏（≤ 400px 宽）仍能操作。

---

## 5. P2 — 桌面端：上下文与检索

### P2-1 右栏上下文属性

依据 Figma：右栏是「选中对象的属性」。

| 选中 | 右栏显示 |
|---|---|
| 笔刷工具 | 笔刷参数（粗细、不透明度、流量、笔尖/混合） |
| 图层 | 图层属性（不透明度、混合、锁定、缩略图） |
| 形状工具 | 形状参数（填充/描边/圆角） |
| 无选中 | 最近使用 + 常用动作 |

**实现**：抽一个 `dock-right-context.ts`，订阅「当前工具 + 当前图层」两个信号，渲染对应 section；现有调色/粗细/图层三块变成各 section 的一种。

**验收**：切换工具/图层时右栏内容随之变化，不出现无关参数。

### P2-2 命令面板

依据 Blender 4 的「空格搜索任意菜单」：

- `Cmd/Ctrl + K` 打开；模糊搜索工具、图层动作、导出、图库跳转。
- 命令注册表统一放 `src/commands/registry.ts`，每个命令带 `id / label / keywords / run`。
- 键盘上下选择、Enter 执行、Esc 关闭。

**验收**：常用 20 条命令可仅用键盘完成；搜索命中率可接受。

### P2-3 径向工具盘

依据 Concepts 的拇指径向轮：

- 复用现有 `color/popup-palette.ts` 的环形渲染。
- 长按工具轨或笔身按钮呼出；松开邻居项即选中（防误选）。
- 高亮项显示**实时笔迹预览**。

**验收**：不看屏幕也能靠方向选中相邻工具；预览与落笔效果一致。

### P2-4 面板槽位与折叠

依据 Resolve（固定槽位干净、教程可复现）与 Affinity（工作区可定制但别失控）：

- 固定三槽：左工具轨 / 中画布 / 右 dock。
- 每个槽位可折叠（不是自由拖拽）。
- 「工作室（studio）」预设：静图 / 动图 / 图库，各自记住折叠状态。

**验收**：一键在静图 / 动图布局间切换，布局稳定不重叠。

---

## 6. P3 — 动图工作区骨架

| 项 | 决定 | 依据 |
|---|---|---|
| 时间轴位置 | 贴底，单行紧凑，可折叠 | Aseprite 正例；Krita 动画面板反例（占半屏） |
| 洋葱皮 | 开关条 + 前后帧数选择，不占面板 | 同上 |
| 播放控制 | 贴时间轴左侧，`play/pause/skip` Material 图标 | 统一图标 |
| 帧缩略图 | 横向滚动，当前帧带 accent 描边 | 三态统一 |
| 与静图关系 | 同一壳切「模式」，不新开产品 | Affinity studio / Resolve 分页 |

**验收**：动图模式下画布仍占主区；洋葱皮开关一眼可见。

---

## 7. 参考清单与「学什么 / 不学什么」

| 软件 | 学 | 不学 |
|---|---|---|
| [Figma](https://uk.pcmag.com/graphic-design/157408/figma) | 右栏上下文属性、工具栏极简、设计系统 | 离线弱、协作 UI 与本产品无关 |
| [Blender 4](https://developer.blender.org/docs/release_notes/4.0/user_interface/) | Inter 字体、扁平底、层级线、可折叠段、空格搜索 | 高密度默认界面、菜单层级越改越深 |
| [Affinity v3](https://www.creativebloq.com/design/design-software/affinity-by-canva-review-free-is-the-magic-number) | studio 切模式、统一 app 内多工作区 | 面板停靠的历史包袱 |
| [DaVinci Resolve](https://www.red-dot.org/project/davinci-resolve-14-16641-16638) | 按工作流分页、固定槽位、每页只出本任务工具 | 完全不可调布局 |
| [Aseprite](https://www.slant.co/versus/5470/11484/~aseprite_vs_krita) | 底部紧凑时间轴、工具极简、快捷键全覆盖 | 像素风窗口框架（不适合常规绘画） |
| [Procreate](https://help.procreate.com/procreate/handbook/interface-gestures/interface) | 画布优先、手势语法、侧栏换手、全屏模式 | 深层功能藏太深 |
| [Nomad Sculpt](https://nomadsculpt.com/manual/interface) | 面板外观可调、半透明 + 模糊、指/笔分工 | 选项过多，默认值需替用户调好 |
| [Concepts](https://screensdesign.com/showcase/concepts) | 径向轮、实时笔刷预览 | 无限画布对新手的方向感成本 |
| [Shapr3D](https://www.engineering.com/shapr3d-the-worlds-easiest-cad-program-gets-a-boost-at-apples-big-event/) | adaptive UI（选中即出可用动作） | **顶栏化控制**（拇指够不到，已回滚） |
| [Krita 用户反馈](https://krita-artists.org/t/my-feedback-on-kritas-ui/87426) | 能力组织方式 | 样式不统一、渐变+阴影+描边叠加、图标不对齐 |

---

## 8. 度量与回归

不追求「好看」的主观争论，用可测项：

| 指标 | 目标 | 采集方式 |
|---|---|---|
| 移动端默认画布占比 | ≥ 90% | 截图量像素 |
| 移动端核心动作触达 | 撤销/图层/调色均在拇指区 | 手工走查 + 截图标注 |
| 图标缺失 | 0（`icon_names` 与实际使用一致） | 启动后扫描 `material-symbols-outlined` 文本是否有空字形 |
| 样式特例数 | `border-radius`/`box-shadow` 字面量 ≤ 20 处 | `rg` 计数 |
| 桌面键盘可达 | 20 条命令可纯键盘完成 | 命令面板走查 |
| 手势误触 | 手指滑动不产生笔画 | 自动/手工测试 |

**回归清单**：

- [ ] 桌面右栏三块（调色/粗细/图层）行为不变
- [ ] 移动抽屉单击临时展开、双击锁定仍工作
- [ ] 图层次级菜单位置（桌面贴面板左 10px / 手机居中）不变
- [ ] 图库新建/保存/回收站/最近不受样式改动影响

---

## 9. 不做清单

- 不做第二套图标库（不混 MDI / Lucide）。
- 不做自由拖拽面板（Resolve 的刚性 + 折叠已够）。
- 不做「深蓝暗色主题」；底保持中性灰 + 单一 accent。
- 明色主题的 **token 已在规范 §2.1 定稿**，但实现排到 P4；P0 只做变量收敛，不出浅色皮，避免两套样式同时返工。
- 不为了「像 Procreate」砍掉桌面端的参数密度——两端口径分开定。
- 不在 P0/P1 阶段改笔刷引擎或文档内核。

---

## 10. 落地顺序（建议排期）

1. **P0-1 / P0-2**：token + 三态（先不追求视觉大变，只收敛）。
2. **P0-3 / P0-4**：去叠加阴影 + 图标清单核对。
3. **P1-1**：移动端左下角撤销/重做容器（最小改动、收益最大）。
4. **P1-2**：手势模块（独立文件，先做撤销/重做/缩放三条）。
5. **P1-3 / P1-4**：全屏模式 + 浮窗视觉。
6. **P2-1**：右栏上下文属性（结构改动最大，放 P2 开头）。
7. **P2-2 / P2-3 / P2-4**：命令面板、径向盘、槽位折叠。
8. **P3**：动图时间轴随动图功能一起做。

每完成一个编号项，在 `docs/agent/agent-collab.md` 加一条笔记（做了 / 学到 / 坑，≤6 行），不要扩写成长期文档。
