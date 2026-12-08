# Agent 笔记 — hello_create_painter

> 这是 **Agent 的笔记本**，不是项目说明书。
> 只写**从代码里看不出来**的：为什么这么做、试过什么不行、坑在哪、下一步谁接。
> 由旧 `agent-collab.md` 升级于 2026-12-08 22:41 +0800。
> 最后更新：2026-12-08 22:41 +0800

## 上手（每次接手必读，≤40 行）

- **现在**：方针 v0.6：网页端正式站点 **https://hcp.potatoblock.top**（D13）
- **下一步**：D12：Web/桌面/移动同一 Rust 核心（Web=WASM）+ 同一 Pyawa 宿主
- **卡住**：inkmesh vendor 许可未澄清（见 brush-engine-ink/ATTRIBUTION.md）
- **别碰**：调试弹窗开关（2026-12-08）：顶部浮动的状态提示 `#statusText` 默认不显示。`util/debug.ts` 的 `isStatusDebugEnabled()` 以 `import.meta.env.DEV` 硬闸——**release 构建里编译成 `return !1`，弹窗不可能出现**；dev 下还需 `?debug=1`（记进 localStorage `hcp-status-debug`，`?debug=0` 清除）。**规矩：提交/推送前不要留 `?debug=1` 的调试态，也不要把调试弹窗改成常显**；**笔刷研究（2026-12-07）**：MyPaint **应用** GPL-2+ 勿抄；**libmypaint** ISC 可学/可嵌。与当前 ink（perfect-freehand 路径笔）范式不同（dab/压感映射）。日后第三引擎优先 [reearth/hokusai](https://github.com/reearth/hokusai)（Rust+WASM、`.myb`、MIT/Apache-2.0），**现在不集成**（避挡 P2）。
- **先看**：—

## 活跃泳道

动手前扫表；路径被别的 `active` 泳道占着就先在表里协调，别静默覆盖。

| lane | 对话 / owner | owns | 状态 |
|------|---------------|------|------|
| docs | 本场 | docs/** | idle |
| gallery | 本场 | packages/gallery/**, apps/app-web/src/gallery-host.ts, crates/hcp-gallery, crates/hcp-file | active |
| board-web | 本场 | apps/app-web/**, packages/brush-*/** | active |
| research-brush | MyPaint笔刷引擎评估 | docs/agent/**（只记研究结论） | active |
| research-competitor | 竞品研究（本场） | `docs/agent/Competitor analysis/**` | active |

## 笔记

新的写最上面。一条 ≤6 行，只写这次**学到 / 决定 / 踩到**的。

### 2026-12-08 · migrate · 旧 Handoff

- **学到**：
  - 存档：`git show pre-gallery` / `git switch --detach pre-gallery`
  - 图库 SoT 方针：`docs/开发方针.md` §6；实现：`packages/gallery`、`gallery-host.ts`
  - 手测：`npm run dev` → 图库 → 新建/保存/回收站/最近
  - 图层面板（2026-12-07）：`brush-api` 扩 `deleteLayer/renameLayer/setLayerOpacity/setLayerLocked/moveLayer/mergeLayerDown/clearLayer`；ink 与 stub 均已实现；面板支持锁定、双击重命名、不透明度、上下移、向下合并（半透明层 alpha 折入笔画）、清空、删除
  - 画笔二级菜单（2026-12-07）：`apps/app-web/src/tools/`（`tool-set.ts` 分组+预设注册表、`tool-rail.ts` flyout、`tool-store.ts` localStorage `hcp-tool-variants-v1`）；`brush-api` 加 `BrushDynamics`/`BrushPreset`，ink 把 dynamics 写进 segment，stub 只吃 opacity；新增笔刷 = 往 `BRUSH_PRESETS` 或 `registerBrushPresets()` 加一条
  - 移动端图层抽屉（2026-12-07）：`layers/layer-panel.ts` 把图层面板抽成可多实例挂载的视图（桌面右栏 `#layerPanelPane` + 移动 `#mobileLayerPanelMount`，共享引擎快照）；`layers/layer-drawer.ts` 管单击临时展开 / 双击锁定（按钮右下锁标，`is-pinned`），选中图层时 `notifySelection()` 仅在未锁定时收起；两个移动浮窗（调色/图层）通过 `onOpenChange` 互斥；超 900px 自动重置状态
  - 图层二级菜单（2026-12-08，Sketchbook 式）：列表行只留概览缩略图 + 眼睛 + 锁定角标 + 名称/不透明度；再次点当前层概览弹出浮动次级菜单（重命名 / 上移 / 下移 / 向下合并 / 清空 / 删除 / 锁定 / 显隐 / 不透明度滑杆），Esc、点外部、再点概览、抽屉或调色浮窗打开时收起。缩略图走 `BrushEngine.layerThumbnail?(id,maxSize)`：ink 复用 `DrawingBoard.getLayerCacheCanvas()` 下采样，stub 把该层笔画按 doc→缩略图变换重绘（填充以纯色平涂近似）。手机端（<480px）菜单居中，桌面贴在面板左侧 10px；菜单节点挂在 `body`，故 `layer-drawer` 收起 / 面板隐藏时会主动 `closeDetail()`
  - 移动端调色浮窗（2026-12-07）：`color/mobile-palette.ts` 只管开合（点外部/Esc 收起）；板面在 `board-host.ts` 渲染 `#mobilePalette`（puck + sheet），含前景/背景、粗细（与右栏 `#brushSize` 双向同步）、取色模式、取色盘、最近色；`ColorPicker` 加 `compact` 选项，桌面右栏与浮窗共用 `ColorPairState`（`pickers[]` 同步颜色/模式）；样式仅 `@media (max-width:900px)` 生效，desktop 右栏不变
  - 下一场：完整 `.abccan`；或桌面壳 / 动图 P3
  - **UI 路线图（2026-12-08）**：`docs/ui-roadmap.md`——P0 token/三态/图标收敛 → P1 移动端拇指热区+手势+全屏 → P2 右栏上下文化/命令面板/径向盘 → P3 动图时间轴。未开工，按编号逐项做并回填本节。
  - **设计语言规范（2026-12-08，v1.2）**：`docs/web-ui-design-language.md`（原 `ui-design-language.md`，因只适配 Web 改名）——一套语义 token + Canvas/Gallery 两种表达密度；长按只作加速通道、秒数不作验收（改步数/层级/命中区）；Krita 式问题=样式不统一。改样式前先查它。§2.6 动效按 Apple WWDC18/23 补：连续性=位置+速度、可打断、可重定向、高频不加动效。v1.2 补：§2.1 浅色模式整套 token（accent 加深到 `#0a6ae0`、`--ui-line-control` 保 3:1）、§1.2 平台原生优先 + §2.8 Apple/Material/HM 映射表。硬结论：**SF Symbols 许可禁止用于网页**，图标只能三端统一 Material Symbols。
  - **apple-design-skill（2026-12-08）**：dickwu/apple-design-skill（MIT，6.9k★）只作**评审清单**参考，不整仓安装。取其 motion / feedback / undo-and-redo / going-full-screen / drag-and-drop 条目；其 Apple 平台惯例（tab bar、sheet、Liquid Glass）不适用于跨端绘画按密度设计的 HCP。
  - **竞品分析（2026-12-08）**：统一放 `docs/agent/Competitor analysis/`，格式规范见该目录 `README.md`（开头须有项目名/仓库/官网，长文须带目录）。已建 `00-overview.md`（全景+90 天表+监控触发）、`lumina-drift.md`（详析：Lumina 9★、约 128 下载，能力警钟非威胁；真对手 ProCraft 1435★ / ToonCraft 82★）。

### 2026-12-08 · migrate · 迁移：项目背景（旧「当前焦点」余项）

- **学到**：
  - Web 图库 P2.5（OPFS TS 过渡）仍可用；回退 tag `pre-gallery`

### 2026-12-08 · migrate · 迁移：遗留问题（旧「阻塞 / 未决」余项）

- **坑**：
  - `.abccan` v0 仅合成图，未恢复笔画/图层

## 踩坑清单

跨笔记沉淀。同一个坑踩第二次，就该进这张表。

| 坑 | 为什么 | 正确做法 |
|----|--------|----------|

## 别再试

- （暂无记录）

## 已定结论

仍生效、反复验证过的才写（≤8 行）。更长历史 → `docs/agent/decisions.md`。

| ID | 日期 | 结论 | 相关文件 |
|----|------|------|----------|
| D12 | 2026-12-07 | Web/桌面/移动同一 Rust 核心（Web=WASM）+ 同一 Pyawa 宿主 | `docs/开发方针.md` §3.1/§8.0 |
| D10/D11 | 2026-12-07 | 图库以 Library Root 为主；移动沙箱 / 桌面可换根 | `docs/开发方针.md` §6 |
| C1 | 2026-12-08 | 竞品判断：Lumina 非当前威胁；主对手 ProCraft/ToonCraft/Krita；不打功能清单战 | `docs/agent/Competitor analysis/00-overview.md` |
| C2 | 2026-12-08 | 竞品分析统一落 `docs/agent/Competitor analysis/`；每份须含项目名/仓库/官网表头，长文须带目录 | `docs/agent/Competitor analysis/README.md` |

## 专题

| 文档 | 用途 |
|------|------|

## 决策索引

- `docs/开发方针.md` §12（D1–D13）
- 画板+图库验收：`docs/mvp-board.md`
- 竞品判断与 90 天优先项：`docs/agent/Competitor analysis/00-overview.md` §3/§4
