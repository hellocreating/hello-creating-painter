<!--
SPDX-FileCopyrightText: 2026 baitang_bt
SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>

SPDX-License-Identifier: MPL-2.0
-->

# HCP 代码结构说明

> **更新时间：** 2026-12-29 19:45 +0800  
> **依据：** 仓库当前树与 `Cargo.toml` / `package.json`（非规划愿望）。结构有实质变动时**必须先改本文件顶部时间**，再改正文。  
> **Agent 用法：** 先看本页目录，只读需要的小节；不要整份灌进上下文。落后于顶部时间的副本视为无效。

---

## 目录

- [0. 一页地图](#0-一页地图)
- [1. 仓库顶层](#1-仓库顶层)
- [2. 分层与数据流](#2-分层与数据流)
- [3. Rust crates](#3-rust-crates)
- [4. npm workspaces](#4-npm-workspaces)
- [5. Web 壳 `apps/app-web`](#5-web-壳-appsapp-web)
- [6. `third_party`](#6-third_party)
- [7. 文档与 CI / 部署](#7-文档与-ci--部署)
- [8. 尚未落地](#8-尚未落地)
- [9. 常用命令](#9-常用命令)

---

## 0. 一页地图

```text
hello_create_painter/
├── crates/          # Rust 业务 SoT + 两个薄入口（ffi / wasm）
├── apps/app-web/    # 唯一已实现的壳（Vue + Canvas）
├── packages/        # TS 辅助包（图库字节、笔刷类型、stub）
├── third_party/     # hokusai / libmypaint 等上游
├── docs/            # 公开开发规范（本文在 architecture/）
├── scripts/         # 冒烟等
├── deploy/          # 服务器拉包（非前端源码）
└── .github/         # quality / deploy workflows
```

| 问题 | 去哪 |
|------|------|
| 图层 / 撤销 / 合成 | `crates/hcp-document` |
| 笔刷落笔 / `.myb` | `crates/hcp-brush`（经 hokusai） |
| `.hcpcan` / `.psd` / `.abcbru` | `crates/hcp-file` |
| 图库夹 / 回收站索引 | `crates/hcp-gallery`（规则）+ `packages/gallery`（IndexedDB 等） |
| Web 调 Rust | `crates/hcp-wasm` → `packages/gallery/src/wasm/`（生成物） |
| 原生壳以后怎么链 | `crates/hcp-ffi` |
| 画板 UI / 指针 / Worker | `apps/app-web/src/{board,canvas,engine}` |
| 跨端复用规则 | [`portable-core.md`](portable-core.md) |
| 插件接口与宿主 | [`plugin-api.md`](plugin-api.md)；`crates/hcp-plugin-host` |

---

## 1. 仓库顶层

| 路径 | 角色 |
|------|------|
| `Cargo.toml` | Rust workspace：`crates/*` |
| `package.json` | npm workspaces：`apps/*`、`packages/*`；`build:wasm` / `lint:web` / `smoke:boot` |
| `apps/` | 目前只有 `app-web` |
| `crates/` | 领域库 + `hcp-ffi` + `hcp-wasm` |
| `packages/` | `@hcp/gallery`、`@hcp/brush-api`、`@hcp/brush-engine-stub` |
| `third_party/` | 笔刷上游（hokusai 路径进 `hcp-brush`） |
| `docs/` | 公开方针与架构文 |
| `scripts/smoke-boot.mjs` | 生产 dist 启动冒烟 |
| `deploy/` | 站点拉 Release 包的服务端脚本 |
| `.github/workflows/` | `quality.yml`、`deploy.yml` |

**不在本仓：** 桌面 / iOS / Android / 鸿蒙壳；私有规划正文（在 `hello-creating-painter-docx`）。

---

## 2. 分层与数据流

```text
[用户指针 / 菜单]
        │
        ▼
 apps/app-web（壳：Vue、Canvas、IndexedDB、对话框）
        │  wasm-bindgen / Worker
        ▼
 hcp-wasm  ──转发──►  hcp-document / hcp-brush / hcp-file / hcp-gallery
        │
        │（六端原生壳未来）
        ▼
 hcp-ffi   ──转发──►  同上领域 crate（无 wasm-bindgen）
```

- **像素权威：** Rust `hcp-document` 的 RGBA；壳 `putImageData` / 贴帧，不在 Canvas 上另起一套图层真相。
- **默认引擎：** Web `engine-registry` → `core`（`engine/core-engine.ts` + `paint-worker.ts`）。`?engine=stub` 仅调试。
- **默认工程格式：** `.hcpcan`（`hcp-file`）；`.psd` 互通；旧 `.abccan` 只读迁移。

细则见 [`portable-core.md`](portable-core.md)、[`开发方针.md`](../开发方针.md)。

---

## 3. Rust crates

Workspace 成员（`Cargo.toml`）：

| Crate | 职责 | 主要源 |
|-------|------|--------|
| `hcp-animation` | 帧序、停留查找、插帧删帧时的赛璐璐下标 | `lib.rs` |
| `hcp-document` | 图层、RGBA8、撤销、视图框、选区，以及可选动画赛璐璐 | `document.rs` `animation.rs` `blend.rs` `view.rs` `persist.rs` `selection.rs` `outline.rs` |
| `hcp-brush` | 会话；hokusai `.myb` dab；形状/填充/选区 | `session.rs` `presets.rs` `shape.rs` `fill.rs` … |
| `hcp-brush-api` | 可替换笔刷引擎的 Rust trait 面 | `lib.rs` |
| `hcp-file` | 内存编解码：`.hcpcan` / `.psd` / `.abcbru`；`.abccan` 只读 | `hcpcan.rs` `psd.rs` `abcbru.rs` `abccan.rs` |
| `hcp-gallery` | 图库**索引**状态机（夹、回收站、最近、封面） | `apply.rs` `query.rs` `model.rs` |
| `hcp-wasm` | **仅** `wasm32`：bindgen 转发；其它 target 空库 | `lib.rs` |
| `hcp-ffi` | C ABI（`cdylib`+`staticlib`）；调用方缓冲区 | `lib.rs` `core.rs` |
| `hcp-collab-api` | 协作**接口占位**，无联网实现（现状仍在 workspace） | `lib.rs` |
| `hcp-plugin-host` | 插件包校验、命令、面板、文件、任务、事件、笔刷包、工具、格式、图库只读、网络、音频和采样。网页经 `hcp-wasm` 调用 | `manifest.rs` `host.rs` `shell.rs` |

依赖方向（简化）：

```text
hcp-brush ──► hcp-document
hcp-brush ──► third_party/hokusai
hcp-file  ──► hcp-document
hcp-wasm / hcp-ffi ──► document, brush, file, gallery
hcp-wasm ──► hcp-plugin-host
```

领域 crate **不**依赖 DOM、wasm-bindgen、JNI、NAPI、`std::fs` 业务路径。

---

## 4. npm workspaces

| 包 | 名 | 职责 |
|----|-----|------|
| `apps/app-web` | `@hcp/app-web` | Web 产品壳 |
| `packages/gallery` | `@hcp/gallery` | 图库 TS：IndexedDB 存储、迁移、调用 wasm 产物 |
| `packages/collab` | `@hcp/collab` | 官方可选茶绘联机插件包（默认关闭、动态懒加载；对接独立仓 `potatoblock-dev/pb-WS-Relay` `wire-protocol v1`） |
| `packages/brush-api` | `@hcp/brush-api` | TS 笔刷类型 / 契约说明（非运行时权威） |
| `packages/brush-engine-stub` | `@hcp/brush-engine-stub` | 调试用空引擎 |

WASM 构建输出：`packages/gallery/src/wasm/`（`build:wasm` 生成，通常不进 git）。

`packages/gallery` 里仍有 `opfs*.ts` / `migrate-opfs.ts`：**迁移与遗留**，日常库根是 IndexedDB（见 `idb-store.ts` / `store.ts`）。

---

## 5. Web 壳 `apps/app-web`

入口：`src/main.ts` → `App.vue`（图库优先，再进画板）。

| 目录 / 文件 | 职责 |
|-------------|------|
| `board-host.ts` | 画板宿主编排（长生命周期；注意 TDZ） |
| `board/` | `BoardView`、工具轨、导出对话框 |
| `canvas/` | 指针会话、视口、压感、选区、手势、自动保存 |
| `engine/` | `core-engine`、`paint-bridge`、`paint-worker`（笔刷 Session 在 Worker） |
| `animation/` | 桌面 `Timeline.vue`、移动 `AnimationBar.vue`、共用 `animation-state.ts` |
| `engine-registry.ts` | 默认 `core`；stub 可选 |
| `gallery/` | 图库页、缩略图、打开请求 |
| `layers/` | 图层条 UI |
| `tools/` | 笔刷库 UI、工具状态 |
| `color/` | 取色 / 色对 / 移动端色板 |
| `chrome/` | 边缘滑条等壳层控件 |
| `timelapse/` | 延时摄影导出（帧与编码） |
| `ui/` | 通用对话框、设置、主题 |
| `brush/` | mypaint/wasm 辅助类型与模块加载 |
| `util/` | debug、下载等 |
| `vendor/ink-ui/` | 历史 UI 样式参考残留 |
| `styles.css` | 全局样式 |
| `platform.ts` / `pwa-install.ts` | 平台标记、PWA |

改 Web 启动路径前跑：`npm run lint:web`；涉及启动再 `check:cycles` / `smoke:boot`（见质量规则）。

---

## 6. `third_party`

| 路径 | 用途 |
|------|------|
| `hokusai` / `hokusai-core` / `hokusai-brush` / `hokusai-tile-mem` | 纯 Rust `.myb` 笔刷栈；`hcp-brush` path 依赖 |
| `libmypaint` / `mypaint-brushes` / `json-c` | 参考或构建链相关上游 |
| `hcp-mypaint` | 本仓对 mypaint 的构建脚本 / 输出（`npm run build:mypaint`） |
| `NOTICES.md` | 第三方声明 |

产品默认笔刷路径是 **hokusai + `.myb`**，不是把 libmypaint 当日常引擎。

---

## 7. 文档与 CI / 部署

### 7.1 公开 `docs/`

| 文件 | 何时打开 |
|------|----------|
| [`开发方针.md`](../开发方针.md) | 产品冻结项、阶段、插件原则 |
| [`mvp-board.md`](../mvp-board.md) | Web 画板验收 |
| [`portable-core.md`](portable-core.md) | 七端复用与切片 |
| [`plugin-api.md`](plugin-api.md) | 插件 API。v0 已接，像素、帧、色板、剪贴板和图库写入未接。后续接口按该文第 12 节加小版本 |
| [`writing-plugins.md`](../plugins/writing-plugins.md) | 给社区看的插件介绍和编写步骤 |
| [`brush-engine-improve.md`](brush-engine-improve.md) / [`brush-feel.md`](brush-feel.md) 等 | 笔刷改进 / 手感调研 / 检查 |
| [`web-ui-design-language.md`](../web-ui-design-language.md) / [`ui-roadmap.md`](../ui-roadmap.md) | UI |
| **本文** | 目录与落点速查 |

格式 / 图库细则的规划正文在私有仓 `hello-creating-painter-docx`（与代码冲突时以规划仓更新为准，再回写公开文）。

### 7.2 CI / 部署

| 路径 | 作用 |
|------|------|
| `.github/workflows/quality.yml` | PR / main 质量检查 |
| `.github/workflows/deploy.yml` | 合并 `main` 后编静态站 → Release `hcp` |
| `.github/workflows/build-apps.yml` | 合并 `main`（或手动触发）自动编译 iOS / Android / Windows / macOS / Linux 五端可运行安装包 → 滚动 Pre-release `hcp-nightly`（可选 Secrets：`ANDROID_KEYSTORE_BASE64` / `ANDROID_KEYSTORE_PASSWORD` / `ANDROID_KEY_ALIAS` / `ANDROID_KEY_PASSWORD`；`APPLE_CERTIFICATE_BASE64` / `APPLE_CERTIFICATE_PASSWORD` / `APPLE_PROVISIONING_PROFILE_BASE64` / `APPLE_DEVELOPMENT_TEAM`） |
| `deploy/pull_release.py` 等 | 服务器拉包更新 https://hcp.potatoblock.top |

---

## 8. 尚未落地

对照树，**当前仓库没有：**

- `apps/app-mobile`：当前为早期 Tauri v2 验证壳（已暴露 WebView 画布延迟与键前缀路径冲突）；目标态按方针 v0.19 改为「原生画布禁 Web + Rust `hcp-platform-api` 依赖倒置单点适配」（非画布 UI 可选复用 Web 或原生）
- 插件像素、帧、色板、剪贴板、图库写入
- 动图导出 GIF / 视频（第一期只做时间轴、播放、洋葱皮和保存）
- 云账号 / 联机业务实现（`hcp-collab-api` 仅为占位）

不要在本文把规划目录写成已存在路径。

---

## 9. 常用命令

```bash
npm install
npm run dev              # build:wasm + app-web dev
npm run build            # wasm + 生产静态
npm run check:rust       # cargo check --workspace
npm run test:brush       # hcp-brush / document / file 测试
npm run lint:web
npm run check:cycles
npm run build && npm run smoke:boot
```

七端 `cargo check` 目标列表见 [`portable-core.md`](portable-core.md) §5。
