---
# SPDX-FileCopyrightText: 2026 2026 baitang_bt
#
# SPDX-License-Identifier: MPL-2.0

name: hcp-web-quality
description: Hello Creating Painter web quality gates: TDZ/let ordering, ESLint, madge cycles, Playwright boot smoke.
---

# HCP Web 质量（Agent）

适用仓库：`hello-creating-painter`，主要路径 `apps/app-web/src`。

## 何时跑

| 改动 | 最低 |
|------|------|
| 任意 app-web TS/Vue | `npm run lint:web` |
| import 图 / 启动链 | `npm run check:cycles`（自 `board-host.ts` 起，跳过 `.vue`） |
| `mount*`、boot、`board-host` | `npm run build && npm run smoke:boot`（本地有 Rust/wasm 时） |

CI：[`.github/workflows/quality.yml`](../../.github/workflows/quality.yml)。

## TDZ 约定

在会被**早执行路径**调用的函数（如 `applyEntry`）里，凡 helper 闭包读写的 `let`/`const`，声明必须放在**该函数顶部、首次调用之前**。典型反例：`scheduleToolbarSync()` 在 `let toolbarSyncRaf` 之前被 `applyEntry` 间接调用。

## ESLint

根目录 `eslint.config.js`，规则仅 `@typescript-eslint/no-use-before-define`（let/const）。不要全局关掉该规则；单行豁免须注释原因。

## 冒烟

`scripts/smoke-boot.mjs`：静态服务 `apps/app-web/dist`，打开 `/`，无 `.boot-error`、控制台无 TDZ /「启动失败」。

## 收工

改 app-web 后执行 `lint:web`；合并前依赖 Quality workflow 绿。