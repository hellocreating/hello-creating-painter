<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

# HCP UI 路线图

> 目标：把 HCP 的界面从「沿用 inkmesh 的可用壳」提升到「有明确设计语言、桌面与移动各自顺手」的产品级 UI。
> 依据：外部优秀工具软件的公开评价 + 本仓现状。研究结论见本文件 §7。
> 状态：2026-12-08 起草；2026-12-13 补充桌面与移动的局部差异（§0.5）；2026-12-15 按代码核对现状（token、浅色主题已落地）。P0 / P1 已落地，P2-1 起待做。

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

## 0.5 同一套界面，局部按端区分

默认是**一套 Web UI**。桌面和移动的设计要求不一样时，只把那一块做成差异，不为此拆成两套壳、两棵布局树。`data-chrome` 仍用来标当前是侧栏（`dock`）还是浮层（`float`）：桌面窗口变窄只等比缩小，不改成移动布局；手机和平板走浮层，手机再用 `data-handset` 收起工具轨。

已经分开、并且应当保持分开的例子：

| 块 | 桌面 | 移动 |
|---|---|---|
| 图层入口 | 右栏列表；不显示角上的图层按钮 | 角按钮打开图层 sheet |
| 粗细 / 不透明度 | 顶栏下方横条，0–2 条，本机 `hcp-so-bars` | 左侧工具栏模式：底部两颗拖钮；顶部工具栏模式（Procreate 式）：左侧浮层两条竖向大滑条，复用 `.brush-preview-card` |
| 工具栏布局 | 固定左工具轨 + 右 dock（后续对标 Krita 做完整自定义） | 「设置 → 布局」支持切换「左侧工具栏 / 顶部工具栏」，顶部模式支持自定义工具按钮 `ltr` / `rtl` 排布 |
| 指针 | 悬停、键盘 | 触控笔与手指；不依赖 hover |
| 绘制时的重活 | 面板可以更及时刷新 | 缩略图、历史、自动保存留在 idle，不挡落笔 |

会话仍然只有一份：引擎、文档、撤销、自动保存、指针采样都在 `board-host`，界面经 `BoardBridge` 读写。视觉 token、图标、对话框也不分叉。

改 UI 时：

1. 两端交互一样就共用一个控件。
2. 只有一端需要的入口，在那一端显示即可（CSS 或条件渲染都可以），不要再复制一套页面。
3. 两端都要、但摆放或手势不同时，共享行为放在 bridge，各自留触发器。
4. 不新建第二套文档或引擎。

---

## 1. 现状基线（开工前事实）

| 项 | 现状 | 位置 |
|---|---|---|
| 设计 token | ✅ `--ui-*` 语义 token（唯一色值来源），`--ws-*` 只是兼容别名 | `apps/app-web/src/vendor/ink-ui/ui-tokens.css` |
| 深浅主题 | ✅ 深色 / 浅色两套 token；`<html data-theme>` 由 `platform.ts` 写入。默认深色，可选 follow system；浅色需手动切 | `ui-tokens.css`、`src/platform.ts` |
| 平台映射 | ✅ `data-platform`（ios / android / harmony / desktop）只覆盖观感 token | `ui-tokens.css`、`src/platform.ts` |
| 圆角策略 | 画布控件直角，图库卡片 6px（按设计语言 §2.4 分档） | `styles.css`、`collab-workspace.css` |
| 阴影策略 | 混用：`0 4px 12px / .35`、`0 3px 10px / .45`、`0 1px 4px / .55`、`inset 1px 1px 0 rgb(255 255 255 / .1)` | 两处 CSS 各写一套 |
| 图标 | Material Symbols Outlined，字体按 `icon_names` 子集加载 | `apps/app-web/index.html`、`src/icons.ts` |
| 桌面布局 | 左工具轨 + 中画布 + 右 dock（调色 / 粗细 / 图层） | `board-host.ts` |
| 移动布局 | 手机、平板及触屏无 hover 设备（`data-chrome="float"`）：右栏隐藏，右上合集下方调色 puck + 图层抽屉；桌面 UA 无论窗口多窄都保持侧边栏 dock（见下「APP 化桌面壳」） | `platform.ts`、`styles.css`、`layers/layer-drawer.ts` |
| 移动浮窗 | 调色 sheet + 图层抽屉，`onOpenChange` 互斥 | `color/mobile-palette.ts`、`layers/layer-drawer.ts` |
| 调色面板 | 叠放前景/背景圆角色块（点后块换到前面，点前块切换前景/后景选中）+ 模式下拉同排 + 取色面 + 最近色条；粗细行左侧有直径预览环 | `color/ColorPairSwatches.vue`、`ui/brush-size-preview.ts`、`board-host.ts` |
| 手势 | `canvas/touch-gestures.ts`（2026-12-09）：两指捏合 / 拖动 / 扭转 + 2/3/4 指点按，捕获相先于笔刷 | `apps/app-web/src/canvas/touch-gestures.ts` |

**结论（2026-12-15 更新）：token 收敛与深浅主题已落地；剩余的是上下文化（P2）、移动端热区与动效。**

---

## 2. 总体阶段

| 阶段 | 主题 | 产出 | 预估 |
|---|---|---|---|
| **P0** | 一致性收敛 | UI token 表 + 图标 allowlist + 样式清理 | 1–2 天 |
| **P1** | 移动端画布优先 | 拇指热区重排 + 手势表 + 全屏模式 + 浮窗视觉 | ✅ 2026-12-09 |
| **P2** | 桌面端上下文化 | 右栏上下文属性 + 命令面板 + 径向工具盘 | 3–5 天 |
| **P3** | 动图工作区骨架 | 桌面底部时间轴；移动端底部动画条。详见 [动图 UI 规划](./animation-ui.md) | 随 P3 动图一起 |
| **P4** | 主题与个性化 | 明色主题（✅ 已完成）/ accent 可选 / 面板密度 | accent 与密度视需要 |

P0 → P1 是「看起来是同一个产品」的门槛；P2 → P3 是「专业感」的门槛。

---

## 3. P0 — 一致性收敛 ✅（2026-12-08 完成）

> 已落地：`apps/app-web/src/vendor/ink-ui/ui-tokens.css`（暗色全量 + 浅色结构 + `--ws-*` 别名 + z/字号/图标档）、`src/platform.ts`（`data-theme`/`data-platform`/`color-scheme`）、`src/ui/{feedback,confirm,inline-edit}.ts`（替代 alert/confirm/prompt）。自检：全仓 CSS 除 token 文件外无 hex/rgb 字面量，无 9/10px 字号，无 `inset 1px 1px 0`。遗留：图库两处 `window.prompt`（P1 债务）已于 2026-12-10 清偿：`ui/dialog.ts` 统一模态壳，`ui/text-dialog.ts`（新建文件夹）与 `ui/folder-dialog.ts`（移动到…）取代原生对话框。同日补图库文件夹封面（`ui/cover-dialog.ts`，长按/右键胶囊 → 选本夹作品），封面用文档缩略图而非色块（§6.4）。
> 续（2026-12-13，UI 可复用性首批）：`.ui-btn` 统一按钮体系落地，`.ui-dialog-btn` 降为布局别名，`.settings-close` / `.pressure-curve-reset` 删除并改用 `is-icon` / `is-sm is-quiet`；`ui/dialog-shell.ts` 抽出共享模态行为，`SettingsDialog.vue` 与 `ui/dialog.ts` 的 Escape / 焦点陷阱 / 滚动锁 / 焦点恢复同源，`.settings-backdrop` 对齐 `--ui-scrim` / `--ui-z-modal` token。粗细 / 不透明度的 canonical 值仍走 `board-ui.ts` bridge → engine。桌面入口是顶栏下横条，移动入口是按住拖的两颗按钮；调色 sheet 里的粗细条和笔刷参数面板仍写同一组值。外复用候选（不抽包，仅标记）：`color/*` 与 `BrushStrokePreview.vue` 解耦较好。

### P0-1 建立 token 表 ✅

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

### P0-2 三态统一 ✅

定义 `hover / active / selected` 的统一表达：

| 态 | 表达方式 |
|---|---|
| hover | 背景提亮一档（`--ui-panel` → `--ui-panel-2`） |
| active（按下） | 内描边 `inset 0 0 0 1px var(--ui-accent)` |
| selected | accent 侧条或 accent 描边 + 图标 `FILL=1` |

**验收**：工具轨、图层次级菜单、图库按钮三处三态一致，不再各写一种。

### P0-3 去掉「渐变 + 投影 + 描边」叠加 ✅

现状 `styles.css` 里 puck/按钮同时有 `border`、`inset 1px 1px 0 rgb(255 255 255 / .1)`、外阴影。P0 统一为：**要么描边，要么阴影，不叠加**。

**验收**：截图与 Krita 反例对比，不再有「过去的立体感」；浮层靠阴影，内联元素靠描边。

### P0-4 图标 allowlist ✅

- 唯一图标源：Material Symbols Outlined。
- `index.html` 的 `icon_names` 是唯一清单，新增图标必须同时改这里，否则字体子集缺失会显示空。
- 语义别名集中在 `src/icons.ts`：业务代码写 `iconHtml("delete")`，不在别处硬编码字形名。

**验收**：全仓 `material-symbols-outlined` 只出现在 `icons.ts` 及少数结构模板；`grep` 无未登记图标名。

---

## 4. P1 — 移动端：画布优先 ✅（2026-12-09）

> 已落地：`#mobileCornerLeft`（左下撤销 / 重做，让开工具轨）、顶栏同断点隐藏那两颗、`canvas/touch-gestures.ts`（两指撤销 / 三指重做 / 四指隐 UI，捏合拖动扭转沿用，松手保留缩放）、`data-ui-hidden` 收起界面与「显示界面」角标、两张移动 sheet 的玻璃底（`--ui-panel-glass` / `--ui-glass-blur`）、画布长按临时吸管。

### P1-1 拇指热区重排（最高优先）

依据 Shapr3D 的真实回归案例：把撤销/图层移上顶栏后，平板握持用户拇指够不到，社区反弹后撤销被放回左下。

| 位置 | 放什么 |
|---|---|
| **左下** | 撤销 / 重做（最频繁） |
| **右上合集下** | 调色 puck（圆角）；图层入口在合集内 |
| 顶部合集 | 撤销、重做、图层、三条杠；向下小窗里是保存、导出、延时摄影、设置、全屏、返回图库 |

**实现**：移动端新增 `.mobile-corner-left` 容器（`position: fixed; left: calc(12px + env(safe-area-inset-left)); bottom: ...`），与现有 puck 对称。

**验收**：单手竖屏握持，拇指不移动手掌即可触达撤销、图层、调色。

> 实现（2026-12-09）：`#mobileCornerLeft` 固定在 `left: calc(var(--ui-rail-w) + 12px + safe-area)`、`bottom: 12px + safe-area`，两颗 46px 按钮；≤900px 用 `#undoBtn/#redoBtn { display:none }` 只留一处入口；三处（顶栏 / 左下 / 快捷键 / 手势）统一走 `performUndo/performRedo`。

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

> 实现（2026-12-09）：手势层独立为 `apps/app-web/src/canvas/touch-gestures.ts`（捕获相监听 stage，第二指落下即取消笔画）。已通：两指撤销、三指重做、四指隐 UI、捏合缩放、双指拖动、扭转旋转（>3° 才转，实测 30° 扭转到 27°）。仍缺：长按吸管、快速捏合 fit。

### P1-3 全屏模式

- 入口：三条杠菜单「全屏」。
- 行为：进入浏览器全屏，收起标签页和浏览器工具栏。顶栏、左右栏、工具和浮窗保持可见，让页面用起来更接近独立应用。
- 退出：再点「退出全屏」、Esc，或系统自己的退出。
- 四指点按是另一条路径：只收起绘画界面，不请求浏览器全屏；收起后留「显示界面」角标。

**验收**：全屏后浏览器壳消失，绘画控件仍在。四指收起界面后画布占比 ≥ 95%，无残留面板。

> 实现：`enterBoardFullscreen()` 调用 Fullscreen API，并请求 `navigationUI: "hide"`。按钮文案跟随 `document.fullscreenElement`。四指点按单独走 `setUiHidden()`；`.hcp-shell[data-ui-hidden]` 淡出绘画 chrome，左下留「显示界面」角标。早期实现曾让「全屏」和四指点按共用收起界面，那条路径已拆开。

### P1-4 浮窗视觉

现状 puck / sheet 边框与阴影偏重。P1 改为：

- 半透明面板 + `backdrop-filter: blur()`（可配强度），降低遮挡。
- 浮窗最大高度 ≤ 屏高 55%，内部滚动。
- 点画布即收起（已有互斥逻辑，补视觉收尾）。

**验收**：打开调色/图层时不遮挡正在画的中部区域；小屏（≤ 400px 宽）仍能操作。

> 实现（2026-12-09）：新增 `--ui-panel-glass` 与 `--ui-glass-blur: 12px`（明暗两套都定义在 `ui-tokens.css`），调色卡与图层抽屉改玻璃底 + `backdrop-filter: blur(12px) saturate(140%)`；55vh 上限沿用（390×844 实测 464px）。

---

## 5. P2 — 桌面端：上下文与检索

### P2-0 画布视图区 ✅（2026-12-09 完成）

实现：`apps/app-web/src/canvas/viewport.ts`（绝对 scale + pan + rotation、指针逆映射、平移钳制）+ `apps/app-web/src/ui/brush-cursor.ts`（画布内笔刷直径环）。

- 滚轮 / 触控板以指针为锚缩放；Shift 或横向 delta 平移。
- 空格按住或中键拖拽平移；工具轨末组「视图」含抓手 / 缩放（左键拖框适配该区域，拖得过小则点击放大；Alt / 右键缩小）。
- 键盘：`0` 适配、`1` 100%、`+/-` 以舞台中心缩放。
- 触控双指：捏合缩放 + 拖动平移 + 扭转旋转（累计超 3° 才启用，避免平移抖动把画布转歪）；第二指落下会取消第一指进行中的笔画。
- 缩放徽标显示百分比（旋转时追加角度），双击徽标回到适配；笔刷环双色描边、橡皮虚线，触摸 / 填充类 / 视图工具 / 平移中隐藏。
- 视图（绝对 scale、pan、rotation）随作品与草稿保存，打开时 `viewport.restore`；手势结束才记脏，窗口缩放不改已保存的绝对 scale。两指捏合、平移、扭转在松手后都保留；回到适配用缩放徽标双击或键盘 `0`。与两指点按互斥。
- 可绘工具在画布上长按约 **1.5s** 临时吸管（放大镜 / 十字准心 / 新旧色环），松手吸色并回到原工具；移动超过约 8px 才起笔，短点仍落点。工具轨选中吸管时无需长按。

- 缩放工具拖框：松手后 `viewport.fitRect` 把矩形适配进舞台，保留旋转。

**边界**：放大只是 CSS 上采样，不提高背存储分辨率（已确认接受）；保存 / 导出仍为完整文档尺寸。
### P2-0.5 不丢稿：工程保存 + 自动保存 ✅（2026-12-09 完成，2026-12-15 改口径）

实现：`packages/gallery/src/library.ts`（存盘入口）、`crates/hcp-file/src/hcpcan.rs`（`.hcpcan` zip：`manifest.json` + `ops.jsonl` + `document.hcpd`）、`packages/gallery/src/abcbru.ts`（笔刷包）、`apps/app-web/src/canvas/autosave.ts`（草稿）、`brush-api` 的 `DocumentSnapshot` + 引擎 `exportSnapshot/importSnapshot`。

> 口径变更：默认工程从 `.abccan`（manifest + `document.json[.gz]` + 逐层 PNG）改为 **`.hcpcan`**；`.abccan` 只读并迁移后删除。旧的 `abccan-v1.ts` 已不在仓库。

- 保存 = 图层元数据 + 引擎私有 `strokes` 一并落盘；重开逐层、逐笔恢复，撤销仍按笔画生效。
- 自动保存 1.5 s 防抖、单飞写入、`visibilitychange(hidden)` / `pagehide` 立即冲刷；草稿写 `drafts/{docId}/`，不进作品包。
- 重开时草稿比包新 → 「发现未保存的修改」确认；手动保存成功即清草稿。
- 旧 v0 包打开提示「只恢复了合成图」，再次保存自动升级 v1。
- 右栏「导入笔刷 / 导出笔刷」走 `.abcbru`；导入的预设存 `localStorage: hcp-custom-presets-v1`，刷新后自动注册。

**未做**：撤销历史持久化、版本快照/回滚、云端同步。

### P2-0.7 图层的鼠标直接操作 ✅（2026-12-09 完成）

实现：`layers/layer-panel.ts` 内的指针拖拽层 + `insertLayer(id, parentId, index)`（`brush-api` 可选方法，ink 实现绝对定位，stub 不实现则拖拽自动关闭）。

- 拖拽 = 一次绝对定位：`parentId` + 组内序号（自下往上），避免「先 reparent 再多次 nudge」在中途越界或翻序；落点由可见行 + 三分带推出（组行中段＝组内顶部）。
- Shift+点击多选；拖动时只移动「选中集合里祖先未被选中」的层，`moveLayers` 只 `recordStructure()` 一次。stub 无该方法则不启用。
- 只有 `pointerType === "mouse" | "pen"` 起拖，触屏保持抽屉滚动；5px 死区、捕获指针、边拖边滚动、Esc 取消、取消后的合成 click 用时间戳屏蔽。
- 右键菜单不复制一套 DOM：复用「再次点概览」的浮动次级菜单，只把锚点从面板左侧换成光标坐标（越界翻转），所以命令增删只有一处。
- 顺带修掉「向下合并」的可行性判断：原本按全局索引算，组在下方时按钮仍可点、点了没反应；现在按同父兄弟判断并置灰。
- 桌面快捷键：设置页可改，每操作两组，含轮盘（默认右键）；默认仍是工具单键、笔刷步进、图层组合键。快捷键页用轮盘本身改槽位的数量、顺序和内容，最多 10 格。左键一格，在旁边弹出选择。笔刷收在「画笔」的下一级，用效果预览图展示。轮盘格子里的笔刷画 S 形笔触，两头轻、中间重。内容包括现有工具组按钮和具体笔刷。同一工具组或同一支笔刷只能占一格。

**未做**：拖到画布外导出。

**结构撤销（2026-12-09 追加）**：图层结构操作与笔画共用一条时间轴（`ink-engine.ts` 的 `HistoryEntry`）。结构变更前先 `recordStructure()` 拍一份 `StructuralSnapshot`（图层深拷贝 + strokes 浅拷贝 + 并行的 active 标记），撤销即整份恢复——删掉的层连同笔画、混合、不透明度一起回来，不需要反向操作。覆盖：新建层 / 新建组 / 删除 / 改名 / 拖拽与上下移 / 入组出组 / 不透明度 / 混合 / 锁定 / 显隐 / 蒙版开关 / 清空 / 向下合并。两个配套细节：

- 合并改为「复制」而非「就地改」上层笔画（新的 `layer_id` + 折过 alpha 的 `segments`），否则恢复快照时旧笔画已被改写。
- 拖回原位不产生撤销步（面板侧 `isCurrentSlot` 判断），避免空撤销。

### P2-1 右栏上下文属性

依据 Figma：右栏是「选中对象的属性」。

| 选中 | 右栏显示 |
|---|---|
| 笔刷工具 | 笔刷参数（粗细、不透明度、流量、笔尖/混合） |
| 图层 | 图层属性（不透明度、混合、锁定、缩略图） |
| 形状工具 | 形状参数（填充/描边/圆角） |
| 无选中 | 最近使用 + 常用动作 |

**实现**：抽一个 `dock-right-context.ts`，订阅「当前工具 + 当前图层」两个信号，渲染对应 section；现有调色/粗细/图层三块变成各 section 的一种。

**已落地（2026-12-09，先做在图层菜单里）**：不透明度之外，图层次级菜单已有混合模式下拉、蒙版开关 / 画蒙版、新建组与组命令；`dock-right-context.ts` 尚未抽出，属性仍从图层菜单进入。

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
- **APP 化桌面壳（✅ 2026-12-13）**：桌面 UA 窗口变窄不再 dock→float 跳变，也不再触发宽度媒体重排；低于设计基准宽 900px 时整个壳按 `--shell-scale` 等比缩小（`shell-scale.ts`），顶栏禁止换行。规范见 `web-ui-design-language.md` §0.5。
- 每个槽位可折叠（不是自由拖拽）。静图左右栏已可收起，记在 `hcp-studio-still`。动图工作室预设未做。
- 「工作室（studio）」预设：静图 / 动图 / 图库，各自记住折叠状态。图库与动图预设未做。

**验收**：一键在静图 / 动图布局间切换，布局稳定不重叠。

---

## 6. P3 — 动图工作区骨架

桌面和移动用两套动画界面，共用同一份帧数据。执行说明见 [动图 UI 规划](./animation-ui.md)。

| 项 | 决定 | 依据 |
|---|---|---|
| 桌面 | 底部时间轴：图层成行、帧成列，可折叠 | Aseprite、Krita 的动画时间轴；不学 Krita 占半屏 |
| 移动 | 底部时间轴：左上播放，右上设置和添加帧 | 拇指选帧；不把桌面格子搬到手机上 |
| 洋葱皮 | 移动端放进设置页；桌面仍在时间轴工具行 | 不另开停靠面板 |
| 与静图关系 | 新建只建静图。画板内转为动画 | Affinity studio / Resolve 分页 |

**验收**：动图模式下画布仍占主区；洋葱皮开关一眼可见。桌面能改格子，移动能在底栏选帧。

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
- [ ] 图层行可拖拽（含进/出组），触屏抽屉仍可上下滚动
- [ ] 右键图层在光标处开菜单，「向下合并」在组下方时置灰
- [ ] `B/E/G/I/L/R/O/V/Z`、`[`/`]`、`⇧⌘N`/`⇧⌘E`/`⇧⌘⌫` 生效且输入框内不抢键
- [ ] 移动抽屉单击临时展开、双击锁定仍工作
- [ ] 图层次级菜单位置（桌面贴面板左 10px / 手机居中）不变
- [ ] 图库新建/保存/回收站/最近不受样式改动影响

---

## 9. 不做清单

- 不做第二套图标库（不混 MDI / Lucide）。
- 不做自由拖拽面板（Resolve 的刚性 + 折叠已够）。
- 不做「深蓝暗色主题」；底保持中性灰 + 单一 accent。
- 明色主题已落地（token 见规范 §2.1）：顶栏可手动切换（`hcp-theme`），默认深色，也可选 follow system。accent 可选与面板密度仍未做。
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
