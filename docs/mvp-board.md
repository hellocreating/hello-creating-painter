# Web 静图画板 MVP — 跑法与验收

对应方针阶段：**P0 → P1**。本阶段不做 `.abccan`、动图、桌面壳、Pyawa。

## 启动

```bash
cd /Users/max/Documents/Agent/projects/org/hellocreate/hello_create_painter
npm install
npm run dev
```

打开 `http://127.0.0.1:5173/`。

- 默认引擎 **ink**（inkmesh DrawingBoard 适配）
- Stub 引擎：`http://127.0.0.1:5173/?engine=stub`（或顶栏下拉切换）

Rust 骨架检查（可选）：`npm run check:rust` / `cargo check --workspace`。

## 验收清单

1. 空白画布可用鼠标绘制；有压感笔时 Pointer Events 压感透传。
2. 工具轨：画笔 / 光晕 / 喷笔 / 橡皮 / 油漆桶 / 线性渐变 / 吸管 / 直线 / 矩形 / 圆形；填充开关、粗细可用。
3. 调色：HSV/色轮/RGB/HSL、前景/背景交换、最近色；画布右键弹出轮盘调色板。
4. 新建图层、显隐、选中当前层。
5. 撤销 / 重做（按钮或 ⌘/Ctrl+Z、⇧⌘Z / Ctrl+Y）。
6. ink ↔ stub 可切换；两包互不 import。
7. 无联网、无房间 UI。

## UI

静图壳沿用 inkmesh 工作区视觉：Material Symbols 图标、左侧 tool-rail、右侧 dock（调色/粗细 + 图层）。样式来自 `apps/app-web/src/vendor/ink-ui/`；取色逻辑 TypeScript 移植见 `apps/app-web/src/color/`（ATTRIBUTION）。

## 目录

| 路径 | 职责 |
|------|------|
| `apps/app-web` | Vite 静图壳 + BoardHost（inkmesh chrome） |
| `apps/app-web/src/color` | 调色盘 / 取色器 / 右键轮盘（inkmesh 移植） |
| `apps/app-web/src/vendor/ink-ui` | inkmesh workspace CSS |
| `packages/brush-api` | TS 笔刷接口 |
| `packages/brush-engine-ink` | ink 默认实现 + vendor |
| `packages/brush-engine-stub` | stub 实现 |
| `crates/*` | Rust 核心骨架（Wasm 后置） |

## 许可注意

`packages/brush-engine-ink/vendor` 来自 [baitang-bt/inkmesh](https://github.com/baitang-bt/inkmesh)；复制时上游无 LICENSE，商用分发前须澄清。见 `packages/brush-engine-ink/ATTRIBUTION.md`。

## 下一步

P2：`.abccan` / `.abcbru` 持久化。
