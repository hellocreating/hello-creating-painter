<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

# HCP 笔刷引擎改进提纲

> **目标：** 在**脱离 inkmesh** 的前提下，把默认引擎做成可跨端的新架构（`engine=core` / `crates/hcp-brush` + hokusai），并优化手感与预设产品化。  
> **硬要求：** 笔刷与像素权威必须走新架构；inkmesh（`brush-engine-ink` / vendor / DrawingBoard / perfect-freehand）只可作历史对照或临时调试，不得再当产品默认或跨端真相。  
> **MyPaint / Krita：** 只作**参照**（算法模型、预设结构、可学交互），不是竞品对标文。  
> **上位：** [`portable-core.md`](./portable-core.md)（七端同一 Rust、图层 RGBA 为像素权威；Inkmesh 退出权威）。  
> **手感对照：** [`brush-feel.md`](./brush-feel.md)（用户「手感好」五轴、社区证据、改动手感优先序）。  
> **快照：** 2026-12-14（以当时 `hcp-brush` 代码为准）。

## 目录

- [0. 硬要求：脱离 inkmesh，改用新架构](#0-硬要求脱离-inkmesh改用新架构)
- [1. 现在缺什么](#1-现在缺什么)
- [2. 参照什么（各学一块）](#2-参照什么各学一块)
- [3. 对照表（只服务选型）](#3-对照表只服务选型)
- [4. 改进 backlog](#4-改进-backlog)
- [5. 硬约束](#5-硬约束)
- [6. 相关代码](#6-相关代码)

## 0. 硬要求：脱离 inkmesh，改用新架构

> **状态（2026-12-14）：已达成。** `packages/brush-engine-ink` 与 `vendor/` 已删除，`?engine=ink` 与 `engineSelect` 的 ink 选项已移除，`BrushDynamics` 已从 API 删除；预设改为 `presetId` 指向 `.myb`。下面保留原始要求作为历史依据。

本提纲下的一切笔刷改进，都必须满足：

| 要求 | 含义 |
|---|---|
| **默认唯一路径 = 新架构** | 产品默认与七端共用：`hcp-wasm` / `hcp-ffi` → `hcp-brush::Session` → hokusai dab → `hcp-document` 图层 RGBA。禁止默认再走 inkmesh。 |
| **inkmesh 退出权威** | 不把 `packages/brush-engine-ink/vendor` 当图层/像素/笔画格式的权威；不把 ink 的 stroke JSON 当跨端可重放格式；不为 ink 补功能。 |
| **不翻译 vendor** | 禁止把 DrawingBoard / perfect-freehand 译进 Rust「假装新引擎」。新笔画规则只写在 `hcp-brush` + hokusai / `.myb`。 |
| **壳只贴缓冲** | Web / 原生壳只送指针、贴核心返回的 RGBA；禁止在壳里用 Canvas 合成充当「真笔画」。 |
| **预设跟新架构** | UI 与 `.abcbru` 必须表达 core/hokusai 预设（`.myb` 或等价），不得继续以 ink 的 `BrushDynamics`（thinning/smoothing…）冒充换笔。 |
| **退场可验收** | 无 `?engine=ink` 时，画板不加载 ink vendor；最终从默认构建与文档中移除 ink 入口（可留仓库归档，但产品路径为零）。 |

**新架构（笔刷相关）一句话：**

```text
壳 → hcp-wasm / hcp-ffi → hcp-brush（hokusai + .myb）→ hcp-document（RGBA / 撤销）
```

与 [`portable-core.md`](./portable-core.md)「Inkmesh 可以退出」一致：本文件把它升格为**笔刷改进的前置硬要求**，不是可选项。

## 1. 现在缺什么

已做对的：

- 默认笔画走 **hokusai** `.myb` dab → 瓦片 → flush 进 `hcp-document` 图层 RGBA。
- 一笔一个撤销；填充 / 形状与 dab 分路径；Web / FFI 同一 `Session`。
- 压力、`dtime`、倾斜已进 `Sample`；橡皮可看见底色（surface seed）。

卡住手感与可信度的缺口（inkmesh 已删除，剩下的是「core 自己能做多少」的问题）：

**已经做到的**（2026-12-15 核对代码）：UI 预设改成 `presetId` 指向 `.myb`，不再有 UI 侧 shaping 假参数；`crates/hcp-brush/brushes/classic/` 已有 5 个 `.myb`（pen / brush / charcoal / calligraphy / marker_fat），另有 `speed`、`tilt` 两支由代码在 pen 基础上加单条输入曲线；轨道标签会写「吃压力 / 吃速度 / 吃倾斜」（`presets.rs` 的 `preset_eats()`）。

| 缺口 | 现象 | 为何要先修 |
|---|---|---|
| **预设与笔尖资产未闭环** | 5 支预设全是纯程序化 dab，没有笔尖位图 / 纹理；`.abcbru` v1 也只存少量字段 | 用户导出的「笔刷」装不下笔尖，换到另一台机器手感就变 |
| **速度笔没进回归** | `five_presets_leave_different_ink` 覆盖 pen/pencil/marker/calligraphy/tilt，**不含 speed** | 速度曲线是最容易静默失效的一支，缺测试等于没做 |
| **倾斜只到椭圆** | `tilt` 预设改的是 `EllipticalDabRatio` / `EllipticalDabAngle`，没有 UI 说明，也没验证压力与倾斜同时变化 | 数位板优势只发挥了很小一部分 |
| **无涂抹工具家族** | surface 能 seed 已有像素供 eraser/smudge 看见，但没有「从画布取样再画」的工具/预设 | 油彩感上不去 |
| **蒙版仍硬圆** | `writes_mask` 走 `stamp_disk`，和笔画的 dab 管线不同 | 同一支笔在蒙版上换了个手感 |
| **回归只有 ink mass** | 现有断言比的是总墨量，没有像素级金标，也没有与 libmypaint 的对照 | 改曲线时「看起来没变」但实际已漂 |

## 2. 参照什么（各学一块）

### 2.1 从 MyPaint / libmypaint 学（手感主参照）

仓库：[mypaint/libmypaint](https://github.com/mypaint/libmypaint)（ISC，v1.6.1）；笔刷包 [mypaint-brushes](https://github.com/mypaint/mypaint-brushes)（CC0）。

| 学 | 落到 HCP |
|---|---|
| **预设 = 输入曲线表**（setting 的 base + 对 pressure/speed/tilt… 的折线） | `.abcbru` 以 `.myb`（或等价 JSON）为真相；换预设 = 换 `hokusai::Brush`，不是改 thinning 假字段 |
| **速度、跟踪、堆色** 是程序化手感的核心 | ✅ 已有 5 支内置 `.myb` + speed/tilt 曲线预设；下一步补笔尖位图与纹理 |
| **引擎与宿主解耦**：库只 `stroke_to` / dab，像素在宿主 | 保持现状：hokusai → `surface.rs` → `hcp-document` |
| 可选：本机 libmypaint 做 **像素回归金标**（开发依赖） | 不把 C 库编进 `wasm32-unknown-unknown`；对照即可 |

实现上继续用 **hokusai**（MIT/Apache、纯 Rust、可读 `.myb`），不要翻译 MyPaint 应用（GPL），也不要 Emscripten 双栈。

### 2.2 从 Krita 学（产品广度参照，不抄 18 引擎）

手册：[Brush Engines](https://docs.krita.org/en/reference_manual/brushes/brush_engines.html)。整体 GPL，**只学结构与意图**。

| 学 | 落到 HCP | 明确不学 |
|---|---|---|
| **传感器可绑定到参数**（压力/速度/倾斜 → 大小/透明/…） | UI 先只读显示「本笔受哪些输入影响」；再做桌面曲线编辑 | 移动端参数墙 |
| **Pixel：笔尖 + 间距** | 第二阶段位图/生成笔尖；spacing 与 `.myb` dab 密度语义对齐 | 一次做满 18 个 paintop |
| **Color Smudge：从画布取样** | 独立工具或预设族（油彩），走现有 surface / smudge 能力 | 把涂抹塞进每一支笔 |
| **预设编辑器分层**（常用旋钮 / 全部） | 移动 4～6 旋钮；桌面可展开 | Krita 式完整编辑器上手机 |

### 2.3 不拿来当实现来源的

Procreate / CSP / PS：只记用户期望的响应与预览，闭源实现不跟。  
**inkmesh / perfect-freehand / DrawingBoard：** 已判定退出；只可对照历史行为，**禁止**作为新功能实现来源或默认引擎。见 §0。

## 3. 对照表（只服务选型）

| 维度 | MyPaint 模型 | Krita 模型 | HCP 今天 | 改进方向 |
|---|---|---|---|---|
| 引擎数 | 1 套 dab | 多 paintop | 1 套 dab + 几何工具 | 保持 1 主路；支路只加涂抹/笔尖 |
| 预设 | `.myb` | `.kpp` + 嵌 MyPaint | UI dynamics 与 `.myb` 脱节 | **统一真相到 `.myb`** |
| 输入 | 全通道曲线 | 传感器矩阵 | 通道在，产品薄 | 用预设露出速度/倾斜 |
| 笔尖 | 程序化椭圆 | 位图 + 纹理 | 无 tip 图 | 主路先曲线；tip 二期 |
| 跨端 | C，WASM 别扭 | Qt 桌面 | Rust 七端 | 维持 hokusai |

## 4. 改进 backlog

按依赖排序；做完一项应能被用户感知或被测试钉死。**§0 未满足前，不算笔刷改进完成。**

0. **脱离 inkmesh → 新架构收口（P0，已完成 2026-12-14）**  
   - ✅ `packages/brush-engine-ink`、`vendor/`、`?engine=ink`、`BrushDynamics` 已删除。  
   - 后续只允许：新功能、新预设、新回归落在 `hcp-brush` / hokusai / `hcp-document`。  
   - **禁止**为「兼容 ink 笔画重放」阻塞新架构。  
   - 剩余动作：文档与 README 里残留的 ink 表述陆续清掉（不影响功能）。

1. **统一预设真相（✅ 2026-12-15）**  
   - 已内置 5 个 `.myb` + 2 条曲线预设（speed / tilt）；工具栏切换即换 `Brush`。  
   - `BrushDynamics` 已从 API 删除，没有 ink 假参数残留。  
   - **剩余**：`.abcbru` 目前只导出 id/label/presetId，v1 装不下笔尖与曲线 → 见第 6 项。

2. **招牌手感笔（🟡 部分完成）**  
   - ✅ 已有「速度笔 · 吃速度」「倾斜笔 · 吃倾斜」，标签写明输入。  
   - **剩余**：速度笔没有回归测试；倾斜只调了椭圆比率/角度，未验证与压力叠加。

3. **回归夹具（⛔ 未做，优先级应提到 P0）**  
   - 现有 `ink_of()` 只比总墨量；需要固定指针序列 + 像素断言（多预设）。  
   - 补 `classic/speed` 到 `five_presets_leave_different_ink`（或新增独立用例）。  
   - 可选：开发机对照 libmypaint；CI 说明不强制装 C 库。  
   - **不**用 ink Canvas 输出当金标。

4. **涂抹工具族（P1）**  
   - 学 Color Smudge **意图**；实现仍在 hokusai/smudge 或显式采样写图层。  
   - 单独入口，不污染默认钢笔。

5. **蒙版与笔画同路径（P1）**  
   - 蒙版编辑尽量走同一 dab 管线（coverage），去掉「笔画软、蒙版硬圆」的割裂。

6. **`.abcbru` v2 + 笔尖位图（P1 提前，已成瓶颈）**  
   - 学 Pixel tip；v2 zip 装 `tip.png` / `grain.png` / `.myb`，见文档仓格式规范 §4.2。  
   - 不做这步，前面所有「预设」都无法导出给别人用。

7. **笔刷编辑器（P2）**  
   - 桌面只读曲线 → 可编辑；移动永不做完整桌面编辑器。

8. **ink 包归档（✅ 2026-12-14）**  
   - `packages/brush-engine-ink` 与 `vendor/` 已删除，无需再归档。

## 5. 硬约束

1. **脱离 inkmesh，只走新架构**（§0）：默认与跨端真相不得再是 ink / vendor / DrawingBoard。  
2. 像素权威始终在 `hcp-document` 图层 RGBA；禁止 Canvas / vendor / wgpu 当权威。  
3. 领域 crate 保持纯 Rust；不把 libmypaint C 链进 `hcp-wasm`。  
4. 不复制 Krita / MyPaint **应用**源码（GPL）；不翻译 inkmesh vendor。  
5. 不堆多引擎注册表；一条 dab 主路做透再加支路。  
6. 改手感必须带像素或录屏验收，不能只改 UI 文案；金标不得依赖 ink。

## 6. 相关代码

| 路径 | 角色 |
|---|---|
| `crates/hcp-brush/src/session.rs` | **新架构**指针 → hokusai / 形状 |
| `crates/hcp-brush/src/mypaint_stroke.rs` | 加载 `.myb`、直径/颜色/橡皮 |
| `crates/hcp-brush/src/surface.rs` | 瓦片 → 图层 |
| `crates/hcp-brush/brushes/` | 内嵌预设（今天几乎只有 `classic/pen.myb`） |
| `apps/app-web/src/engine-registry.ts` | 引擎 id（`core` / `stub`）；ink 已移除 |
| `apps/app-web/src/tools/tool-set.ts` | UI `BRUSH_PRESETS`（`presetId` 指向 `.myb`，需继续与 core 对齐） |
| `third_party/hokusai` | dab 实现（新架构笔画核心） |
| `docs/architecture/portable-core.md` | 跨端切片与「Inkmesh 可以退出」 |
