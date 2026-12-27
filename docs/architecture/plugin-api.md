<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

# HCP 插件 API 设计（草案 v0.1）

> **状态：** 设计草案，尚未实现。目标阶段 **P5（Pyawa 插件宿主）**。
> **上位文档：** [`docs/开发方针.md`](../开发方针.md) §8（插件体系）与 §12（D4 / D12）。本文只细化插件 API，不改变已冻结项。
> **读者：** 核心开发者、壳开发者、插件示例作者、未来的 API 评审人。
> **原则：** 本文用「必须 / 应该 / 可以」区分约束强度；标「建议」或「待定」的内容表示仍需拍板，不应据此写实现。

---

## 目录

- [0. 一页结论](#0-一页结论)
- [1. 目标与非目标](#1-目标与非目标)
- [2. 设计原则](#2-设计原则)
- [3. 总体架构](#3-总体架构)
- [4. 插件包与清单](#4-插件包与清单)
- [5. 生命周期与执行模型](#5-生命周期与执行模型)
- [6. 权限与能力模型](#6-权限与能力模型)
- [7. 扩展点](#7-扩展点)
- [8. 插件侧 Python API](#8-插件侧-python-api)
- [9. 声明式 UI](#9-声明式-ui)
- [10. 跨端：Web / 桌面 / 移动](#10-跨端web--桌面--移动)
- [11. 版本、兼容与废弃](#11-版本兼容与废弃)
- [12. 安全、配额与故障隔离](#12-安全配额与故障隔离)
- [13. 与现有代码的衔接](#13-与现有代码的衔接)
- [14. 契约示例（三个）](#14-契约示例三个)
- [15. P5 实施路线与验收](#15-p5-实施路线与验收)
- [16. 待拍板问题](#16-待拍板问题)
- [附录 A：清单校验规则](#附录-a清单校验规则摘要)
- [附录 B：公开 API 命名约定](#附录-b公开-api-命名约定)
- [参考](#参考)

---

## 0. 一页结论

1. **插件 API 不是笔刷引擎 API。** `hcp-brush-api` / `packages/brush-api` 是宿主与笔刷实现之间的接口；本文定义的是 **Pyawa 插件**与 HCP 核心之间的公开接口。两者不能混为一谈，也不能让插件直接继承 `BrushEngine`。
2. **一个宿主，三端一致。** `hcp-plugin-host` 编进同一 Rust 核心；桌面/移动走原生，Web 走 WASM。插件包、清单、扩展点 ID、权限声明、Python API 全部一致；**不提供 JS 插件运行时**（D12）。
3. **插件只发命令，不直接改像素。** 文档状态由核心拥有；插件的每次写入都是一条可撤销命令，事务边界由宿主提供。v0 不向 Python 暴露原始像素缓冲区。
4. **能力默认关闭。** 清单声明权限，用户在安装时授权；文件、网络、图库、剪贴板、嵌入外部程序都必须在调用时经过宿主能力代理。没有「注册即授权」的旁路。
5. **UI 是声明式的。** 插件返回控件树，壳负责渲染；插件不能注入 HTML/CSS/JS，也不能直接操作 DOM 或原生控件。
6. **扩展点是通用小接口，先少后多。** v0 开放：命令、面板、工具（受限）、导入/导出、笔刷预设。不设「协作 / 批处理」等产品特化扩展点；大功能由社区用小接口组装。替换笔刷引擎不属于脚本插件。
7. **API 有版本、有预算、有故障隔离。** 回调有软/硬时间预算；超时按 Pyawa 的中断语义处理；插件崩溃不得带崩宿主。

### 0.1 本文新增的提案（需拍板）

| # | 提案 | 影响 |
|---|------|------|
| A1 | 插件包格式为 zip，后缀建议 `.hcp-plugin`；开发期可直接加载目录 | 分发、安装 UI、签名 |
| A2 | v0 只提供 `hcp.net.fetch`（HTTP/HTTPS + 域名白名单），**不注册 Pyawa 原始 `net` 域** | 安全边界 |
| A3 | v0 工具插件只能通过宿主笔刷/矢量图元作画，**不能读像素** | 性能与安全 |
| A4 | 面板 UI 使用 HCP 自有的声明式控件树，不使用 HTML | 三端一致、XSS |
| A5 | 插件文档数据统一放在 `.hcpcan` 的 `plugin_data[plugin_id]` 中（manifest 或独立成员），宿主原样保留 | 往返兼容 |
| A6 | 长时间任务统一用 `hcp.tasks.map()` 的宿主驱动模型，插件不拥有线程/事件循环 | 响应性与取消 |
| A7 | 笔刷引擎替换**不属于** Pyawa 插件 API；未来如需，走受信任的原生/WASM 模块通道 | 与方针 §5 的边界 |

---

## 1. 目标与非目标

### 1.1 目标

| ID | 目标 | 可验收的结果 |
|----|------|--------------|
| G1 | 三端同一套插件 | 同一个 `.hcp-plugin` 包在原生测试宿主与 Web/WASM 宿主跑出相同结果 |
| G2 | 默认安全 | 未授权的文件/网络/图库调用失败；插件无法注入 UI 脚本；沙箱越界测试通过 |
| G3 | 文档一致 | 插件修改可撤销/重做；异常时事务回滚；`.hcpcan` 往返不丢插件数据 |
| G4 | 可演进 | 扩展点 ID 与载荷有版本；废弃有窗口；IDL 与 `.pyi` 由同一来源生成 |
| G5 | 可测试 | 提供宿主无关的契约测试与假宿主；权限矩阵、预算、取消均可自动化 |
| G6 | 对 Python 作者自然 | 常规 Python 写法可组合小接口（面板、命令、导出、资源贡献等） |
| G7 | 不拖慢绘画 | 指针路径上的插件回调有硬预算；工具插件默认走宿主笔画，不逐点 Python 画像素 |

### 1.2 非目标（v0 明确不做）

- 不做任意原生代码/动态库加载。插件是 Pyawa 脚本，不是 `cdylib`。
- 不做 JS/TS 插件，也不向页面暴露 `window.hcp`。Web 只是同一 WASM 宿主的壳。
- **P5 不嵌入 Lua**；清单 v0 只实现 Pyawa。预留 `runtime: lua`，加第二语言须共用本文扩展点与权限（大纲阶段 G）。
- 不做任意 HTML/CSS/iframe、DOM 访问、原生窗口句柄。
- 不默认开放文件系统、网络、进程、终端、剪贴板。
- **不特化垂直产品功能**：不为联机、批处理等单开专用扩展点或 `hcp-collab-*` 一类业务 crate。这类能力若社区要做，用文档命令、事件、网络、面板等小接口组装。
- 不做插件商店、付费、自动更新、签名分发（v0 先本地加载）。
- 不让插件替换笔刷引擎、渲染器、文档内核。
- 不承诺 v0 支持动画时间轴的全部操作；只保留接口形状（见 §7.8）。

---

## 2. 设计原则

| # | 原则 | 具体含义 |
|---|------|----------|
| P1 | **宿主拥有真相** | 文档、图层、选区、撤销栈、图库索引、文件字节的权威都在核心；插件持有的是代理/句柄 |
| P2 | **能力优先于布尔开关** | 权限是「作用域 + 操作」的能力，不是 `can_write=True`；每次调用都校验，撤销立即生效 |
| P3 | **跨边界只传裸数据** | 参数/返回值只传数字、字符串、数组、字典、字节与不透明整数句柄；不传 Python 对象指针或 Rust 指针。回调通过注册接口登记，由宿主以内部 ID 引用，不能把 Python 函数当普通参数跨 API 传递 |
| P4 | **一切写入皆命令** | 插件写操作进入命令缓冲；一个入口回调 = 一个隐式事务；显式事务可分组 |
| P5 | **UI 声明式** | 插件描述「有什么控件、绑定什么动作」，壳决定长什么样；三端各自渲染 |
| P6 | **一个宿主，禁止分叉** | 扩展点、权限、API 版本跨端一致；平台差异用 `hcp.app.capabilities` 表达 |
| P7 | **失败要显式** | 未实现返回 `Unsupported`，无权限返回 `PermissionDenied`，取消返回 `Cancelled`；不静默降级 |
| P8 | **有预算、可取消** | 每个回调有软/硬时限；长任务由宿主驱动并支持取消；超时按中断处理 |
| P9 | **只增不改** | 小版本只加可选字段/新扩展点；改语义必须升扩展点主版本 |
| P10 | **公开面可测试** | 所有公开 API 有 IDL 条目、生成桩、契约测试；禁止插件依赖私有符号 |

### 2.1 为什么不直接暴露 Rust 对象

Pyawa 的边界规则要求「跨 ABI 只传裸数据与不透明句柄」，Python 层不应看到宿主指针。因此：

- `Document` / `Layer` / `Frame` 在 Python 里是**代理对象**，内部只有一个 `int` 句柄 + 代际号（generation）。
- 所有操作回到宿主校验：对象是否存在、是否属于当前插件实例、文档是否已关闭、权限是否仍授予。
- 句柄不能持久化到插件存储；下一次运行重新获取。

这同时解决了 use-after-free、跨实例串对象、插件伪造句柄三类问题。

---

## 3. 总体架构

```text
┌──────────────────────────────────────────────┐
│ 插件包 .hcp-plugin                            │
│  plugin.json + main.py + 资源 + i18n          │
└──────────────────────┬───────────────────────┘
                       │  Pyawa 实例（沙箱、每插件一个）
┌──────────────────────▼───────────────────────┐
│ hcp-plugin-host（在 Rust 核心里，Web=WASM）   │
│  · 清单校验 / 生命周期                        │
│  · 能力代理（permission broker）              │
│  · 扩展点注册表（command/panel/tool/format…） │
│  · 事件循环 / 任务调度 / 预算与中断           │
│  · 审计日志 / 故障隔离                        │
└───┬───────────────┬───────────────┬──────────┘
    │ hcp.doc       │ hcp.brush     │ hcp.ui
┌───▼───────────┐ ┌─▼─────────────┐ ┌▼──────────────────┐
│ 文档 / 图层    │ │ 笔刷引擎       │ │ 壳：Web / 桌面 /  │
│ 动画 / 选区    │ │ ink / stub /… │ │ 移动（声明式渲染） │
│ 图库 / 文件    │ │               │ │                   │
└───────────────┘ └───────────────┘ └───────────────────┘
```

### 3.1 职责边界

| 层 | 负责 | 禁止 |
|----|------|------|
| 插件（Pyawa） | 业务逻辑、面板内容、命令、格式适配、笔刷预设数据 | 直接改像素、直接写文件、注入 UI、创建线程/进程 |
| `hcp-plugin-host` | 加载、授权、注册表、调度、预算、隔离、审计 | 依赖某个壳的 UI 框架；把权限判断下放给壳 |
| 核心域（document/brush/gallery/file/animation） | 文档与像素权威、命令执行、撤销、格式读写 | 依赖插件具体实现；把插件私有状态写进核心模型 |
| 壳（Web/桌面/移动） | 渲染声明式 UI、系统对话框、文件选择器、通知 | 自己判断插件权限；自己实现一套插件 API |

### 3.2 两条完全不同的「API」

这是最容易混淆的地方，先钉死：

| 名称 | 消费者 | 机制 | 状态 |
|------|--------|------|------|
| **笔刷引擎契约** | 笔刷实现者（core / stub） | TS `BrushEngine` / Rust `BrushEngine` trait，由宿主工厂创建 | 已有；属于内部/集成边界 |
| **插件 API** | Pyawa 插件作者 | `hcp.*` 宿主函数 + 扩展点注册 + 权限代理 | 本文；P5 实现 |

**硬规则：** 插件不能实现 `BrushEngine`，也不能拿到引擎实例。插件想扩展笔刷，v0 只允许**数据型笔刷预设**（`.abcbru`）；真正的引擎替换走未来的受信任模块通道（A7）。

### 3.3 Pyawa 嵌入要点

HCP 宿主按 Pyawa 的参考宿主约定工作，不另造解释器：

| 事项 | HCP 做法 |
|------|----------|
| 创建/销毁 | 填 `pa_host`（ABI 版本/能力）→ `pa_create`；插件停用/超时后 `pa_destroy`；诊断实例也要销毁 |
| 宿主 API | `hcp.*` 以宿主函数注册（`pa_register` + 内联签名）；参数/返回值只走虚拟栈上的裸数据 |
| 外部能力 | 每个插件实例单独注册 `fs`（按权限根）、`clock`/`random`/`env`（安全值）；**不注册** `proc`/`tty`/`ipc`/原始 `net` |
| 授权 | HCP 自己的权限代理在每次 `hcp.*` 调用前校验；Pyawa 能力域只负责「这个能力对象能做什么」 |
| 内存 | 每实例设置内存上限；超限在脚本侧表现为可捕获的 `MemoryError` |
| 超时 | 宿主看门狗按 §5.3 预算计时；到点 `pa_interrupt`；超时后实例标记为中断，HCP 销毁并重建 |
| 并发 | 同一实例同一时刻只允许一个宿主线程进入；插件之间独立实例，不共享能力表/句柄表 |
| 回调 | 插件注册的 Python 函数由宿主以内部函数句柄保存；宿主调用时只传裸数据，不把 VM 对象塞进参数 |

> 说明：Pyawa 的能力层本身**没有「权限不足」这一错误类别**（宿主拒绝时返回真实机器错误）。因此 HCP 的 `hcp.errors.PermissionDenied` 只是公开 API 层的语义；标准库 `open()` 等仍按 Pyawa 的 `OSError`/`PermissionError` 呈现，二者不要混用。

---

## 4. 插件包与清单

### 4.1 包结构

开发期：一个目录。分发期：同一目录打成 zip，后缀建议 `.hcp-plugin`（A1）。

```text
my-plugin/
├── plugin.json            # 必须，UTF-8，纯数据
├── main.py                # 有代码的插件必须；纯资源插件可省略
├── brushes/               # 可选：.abcbru
│   └── stamp.abcbru
├── i18n/                  # 可选：界面文案
│   ├── zh-CN.json
│   └── en.json
└── assets/                # 可选：预览图等，不能进 UI 当 HTML
    └── cover.png
```

约束：

- 清单里不出现可执行代码、绝对路径、`..`、URL 形式的资源引用。
- 入口文件只能是包内相对路径；宿主解析后必须仍在包根内。
- 资源文件有总大小上限（建议 20 MB，待定）；图标只允许 Material Symbols 名称或包内 PNG/SVG 预览图，**不能**作为 UI 图标注入 HTML。

### 4.2 清单字段

| 字段 | 必填 | 说明 |
|------|------|------|
| `schemaVersion` | 是 | 清单结构版本，v0 = `1` |
| `id` | 是 | 反向域名式唯一 ID，如 `org.example.batch-export`；`[a-z0-9][a-z0-9._-]{2,63}` |
| `name` | 是 | 展示名，可本地化 |
| `version` | 是 | 插件自身 semver |
| `api` | 是 | 宿主 API 版本范围，如 `">=0.1,<0.2"` |
| `entry` | 条件 | 代码入口；纯资源插件省略 |
| `description` | 否 | 一句话说明 |
| `author` / `license` / `homepage` | 否 | 展示与合规 |
| `platforms` | 否 | 缺省为三端；可选 `["web","desktop","mobile"]` 的子集 |
| `permissions` | 否 | 权限 ID 数组，缺省为空 = 最小权限 |
| `activation` | 否 | v0 只支持 `["on_startup"]`；后续可加 `on_document_open` 等 |
| `contributes` | 否 | 静态声明命令/面板/工具/格式/笔刷预设 |
| `i18n` | 否 | 语言 → 文案文件相对路径 |
| `icon` | 否 | 插件卡片图标：Material Symbols 名称，或包内 PNG/SVG 预览图；面板/工具内的图标仍只接受 Material Symbols 名称 |

### 4.3 清单示例

```json
{
  "schemaVersion": 1,
  "id": "org.example.batch-export",
  "name": "Batch Export",
  "version": "0.1.0",
  "api": ">=0.1,<0.2",
  "entry": "main.py",
  "description": "Export gallery documents to a folder.",
  "author": "Example",
  "license": "MIT",
  "platforms": ["web", "desktop", "mobile"],
  "permissions": [
    "gallery.read",
    "document.read",
    "document.export",
    "files.write:exports/**",
    "ui.panel",
    "ui.notify"
  ],
  "activation": ["on_startup"],
  "contributes": {
    "commands": [
      { "id": "org.example.batch-export.run", "title": "Batch export…" }
    ],
    "panels": [
      {
        "id": "org.example.batch-export.panel",
        "title": "Batch Export",
        "location": "right",
        "icon": "download"
      }
    ]
  },
  "i18n": {
    "zh-CN": "i18n/zh-CN.json",
    "en": "i18n/en.json"
  }
}
```

### 4.4 声明与注册必须一致

- `contributes` 是**安装时可见的契约**：安装 UI、权限审查、冲突检测都读它。
- 运行时在 `activate()` 里注册的每一项，必须能在 `contributes` 找到同类型、同 ID 的声明；多注册或 ID 不符 → 激活失败。
- 少注册允许（例如某平台不可用），但要在日志里说明。
- 贡献 ID 建议使用 `<plugin_id>.<local>`；宿主会拒绝与其它插件重复的 ID。
- 权限不能在运行时提升：`hcp.permissions.request()` 若实现，只能申请清单里已有的权限（v0 建议只做安装时授权）。
- **v0 不支持插件间依赖**：一个插件不能 import 另一个插件，也不能声明依赖；共享代码随包携带，或提交进 SDK/示例。这样安装顺序、版本冲突和权限传递都不会成为隐式行为。

---

## 5. 生命周期与执行模型

### 5.1 状态机

```text
installed(disabled) ──enable──► enabled ──activate──► active
       ▲                            │                  │
       │                            │                  ├─ error ──► disabled(error)
       └──────── uninstall ─────────┴── deactivate ◄───┘
```

| 状态 | 含义 |
|------|------|
| `installed` | 包已解压/登记，未启用；不执行任何代码 |
| `enabled` | 用户已授权，等待激活 |
| `active` | Pyawa 实例已创建，`activate(ctx)` 成功，注册表已冻结 |
| `disabled(error)` | 激活失败、超时或连续崩溃；保留数据，等待用户重试 |

v0 激活时机：应用启动后、图库可用时，按 `activation: ["on_startup"]` 依次激活。懒激活（`on_command` / `on_document_open`）在 P5 之后加。

### 5.2 入口约定

```python
# main.py
import hcp

def activate(ctx):
    """插件唯一的注册窗口；注册完成后宿主冻结注册表。"""
    ctx.log.info("activating")
    hcp.commands.register(
        id="org.example.hello.run",
        title="Say hello",
        handler=run_hello,
    )

def deactivate():
    """可选；释放自身资源。宿主仍会强制清理句柄、事件和任务。"""
```

`ctx` 只提供元信息与日志：

| 属性 | 说明 |
|------|------|
| `ctx.plugin_id` | 清单 ID |
| `ctx.version` | 插件版本 |
| `ctx.api_version` | 宿主 API 版本 |
| `ctx.platform` | `"web"` / `"desktop"` / `"mobile"` |
| `ctx.permissions` | 已授予的权限（只读集合） |
| `ctx.log` | 等同 `hcp.log` |

运行时能力统一从 `hcp.*` 取，避免两套门面。

### 5.3 执行模型（硬约束）

1. **一个插件一个 Pyawa 实例**；实例之间全局变量、能力表、句柄表互不可见。
2. **同一实例同一时刻只允许一个宿主线程进入**；所有回调串行执行。插件不能创建线程/进程（`_thread`、`proc`、`ipc` 不注册）。
3. **回调由宿主事件循环调用**，不是插件自己起循环。插件不得阻塞等待 UI 或其它插件。
4. **禁止重入**：命令/面板事件/工具事件/事件订阅回调之间不嵌套执行；宿主排队，回调返回后再派发下一个。
5. **回调预算**（建议初始值，可配置）：

| 回调类型 | 软预算（告警） | 硬预算（中断） | 说明 |
|----------|----------------|----------------|------|
| 指针采样 `on_pointer` | 2 ms | 8 ms | 工具插件应把逐点工作交给宿主笔画，Python 只做决策 |
| 面板事件 `on_event` | 16 ms | 100 ms | 点击、滑杆、下拉 |
| 命令 `handler` | 200 ms | 5 s | 超过 200 ms 应改用 `hcp.tasks` |
| 事件订阅回调 | 16 ms | 100 ms | 文档变更等 |
| 格式导入/导出单个 chunk | 50 ms | 500 ms | 大文件分块 |

6. **超时的处理**：宿主用 Pyawa 的中断语义终止当前调用。按 Pyawa 参考宿主的要求，超时后的实例处于中断状态，**应销毁并重建**；HCP 的策略是：标记插件 `disabled(error)`，保留用户数据，提示可重新启用。
7. **异常隔离**：插件异常在宿主边界被捕获，写日志；面向用户的回调可显示带插件名的 toast。连续 3 次未处理异常（60 秒窗口）→ 自动禁用。
8. **开发期热重载**：仅开发构建可用；先 `deactivate`，销毁实例，再加载新包。插件不得依赖模块级全局在重载后仍存在。

### 5.4 长任务模型

插件**不拥有线程**，也不应该用 `time.sleep` 阻塞事件循环。长任务统一走宿主驱动：

```python
task = hcp.tasks.map(
    items=documents,
    fn=export_one,
    title="Batch export",
    chunk=1,              # 每个事件循环 tick 处理几个 item
)

task.on_progress(lambda done, total: hcp.ui.update(panel_id, build_tree(done, total)))
task.on_done(lambda results: hcp.ui.notify(f"导出完成：{len(results)} 个"))
```

- `tasks.map()` 立即返回 `Task`，不阻塞命令回调。
- 宿主在后续 tick 里逐个调用 `fn(item)`，每个 item 受上表预算约束。
- 取消由宿主 UI 或 `task.cancel()` 触发；正在执行的 `fn` 如果超时会被中断。
- `Task` 只在当前插件实例内有效；插件停用/文档关闭时自动取消。
- `fn` 抛异常 → 任务停止，已完成的 item 保留；`Task` 进入 `failed`，错误给 `on_error`。
- 需要并发 I/O 时，由宿主在能力层做；插件侧仍然是串行回调（Pyawa 实例单线程）。

---

## 6. 权限与能力模型

### 6.1 总原则

- **默认全关**：清单没写的权限，调用直接失败。
- **安装时授权**：安装/启用对话框展示权限分组；高风险项（网络、写入库外、剪贴板读）单独确认。
- **调用时校验**：宿主每次调用都查当前授权，不做「激活时缓存一份权限表」。
- **作用域最小化**：文件权限带 glob/根目录；网络权限带域名；不是「整个磁盘 / 整个互联网」。
- **撤销即时生效**：用户撤销后，后续调用返回 `PermissionDenied`；插件应能优雅降级。

### 6.2 权限注册表（v0 建议）

| 权限 ID | 作用 | 风险 | 映射到 Pyawa |
|---------|------|------|--------------|
| `app.info` | 读版本、平台、语言（默认授予） | 低 | 宿主常量 |
| `document.read` | 读文档元数据、图层列表、选区、缩略图 | 中 | `hcp.doc` 只读 |
| `document.write` | 执行文档写命令（图层属性、笔画、选区） | 高 | `hcp.doc` 写 |
| `document.export` | 导出合成图/帧 | 中 | `Document.export` / `hcp.doc.export_document` |
| `document.pixels.read` | 读像素区域（v1，暂不开放） | 高 | 图像读取 |
| `document.pixels.write` | 写像素区域（v1，暂不开放） | 高 | 图像写入 |
| `gallery.read` | 列文件夹/作品/最近，读缩略图 | 中 | `hcp.gallery` 只读 |
| `gallery.write` | 建夹、移动、删除、恢复 | 高 | `hcp.gallery` 写 |
| `animation.read` | 读帧/时间轴（preview） | 中 | 动画只读 |
| `animation.write` | 改帧/关键帧（preview） | 高 | 动画写 |
| `files.read:<scope>` | 读文件作用域：`package/**`（自身包资源）、`plugin-data/**`（自身数据区）、`exports/**`（导出结果）、`library/**`（图库）、`user-selected`（一次性选择） | 中/高 | Pyawa `fs` 根能力 |
| `files.write:<scope>` | 写文件作用域：`plugin-data/**`（自身缓存）、`exports/**`（导出目录）、`user-selected`（另存为） | 中/高 | Pyawa `fs` 根能力 |
| `network:<hosts>` | HTTP(S) 访问指定域名，如 `api.example.com` | 高 | `hcp.net.fetch` 白名单 |
| `clipboard.read` / `clipboard.write` | 剪贴板 | 中/高 | 宿主实现 |
| `ui.panel` | 注册面板 | 低 | 声明式 UI |
| `ui.notify` | 发通知 | 低 | 壳通知 |
| `ui.dialog` | 打开确认/选择对话框 | 中 | 壳对话框 |
| `ui.external` | 打开外部浏览器/应用 | 高 | 壳 |

补充规则：

1. **插件私有区默认可用**：`package/**` 只读、`plugin-data/**` 可写，二者视为插件自身资源，安装时自动授予（仍受作用域与配额约束，安装界面不单独提示）。`hcp.storage` 是 `plugin-data` 上的键值便利层，配额独立；它们都不对应任意文件路径。
2. **`files.*:user-selected`** 只能由宿主文件选择器/保存对话框产生一次性句柄；插件拿不到绝对路径，也不能把句柄转交别的插件。
3. **网络只走 `hcp.net.fetch`**（A2）：v0 不注册 Pyawa 原始 `net` 域，避免插件用 socket 绕过域名白名单。Web 端仍受 CORS 与同源策略约束。
4. **不注册 `proc` / `tty` / `ipc`**：插件不能起进程、不能用终端、不能创建共享内存或线程。`clock` / `random` 可提供安全值；`env` 只给受控常量。
5. **`open()` 的失败语义**：如果插件直接用 Python 标准库 `open()`，应由 Pyawa 的 `fs` provider 返回真实的 `PermissionError` / `FileNotFoundError`，而不是 HCP 自定义异常。HCP 的 `hcp.errors.PermissionDenied` 只用于 `hcp.*` 公开函数。
6. **权限变更即重审**：插件升级新增权限时，必须重新弹出授权；不能静默继承。

### 6.3 信任等级

| 等级 | 适用 | 权限 | 说明 |
|------|------|------|------|
| `sandboxed` | 默认，所有本地安装插件 | 完全按清单 | 安装界面显示「未验证」 |
| `trusted` | 官方/首批示例，仍走同一 API | 完全按清单 | 只影响提示文案；不绕过权限 |
| `engine` | 原生/WASM 笔刷/渲染模块 | 不走 Pyawa | P5 不开放；单独 ABI 与代码审查 |

### 6.4 威胁模型

| 威胁 | 例子 | 缓解 |
|------|------|------|
| 文档外泄 | 插件读库内所有作品并上传 | `document.read` 不是像素；导出需 `document.export`；网络需域名白名单；作用域文件根 |
| 破坏作品 | 插件批量删图层/清空画布 | 写入走命令 + 事务；可撤销；危险操作由壳确认；插件不能关自动保存 |
| 资源耗尽 | 死循环、开巨量句柄、灌满存储 | 回调预算、每实例内存配额、存储配额、句柄上限、任务可取消 |
| UI 欺骗 | 插件画一个「输入密码」的假界面 | 禁止 HTML/CSS；面板带插件名；系统级确认框由壳渲染 |
| 供应链 | 包被替换、升级塞新权限 | 本地期显示未验证；未来签名 + 哈希；权限 diff 重审 |
| 沙箱逃逸 | 通过 `ctypes` / `proc` / 原始 socket 逃逸 | Pyawa 能力层默认封闭；不注册危险域；禁止原生扩展 |
| 文档损坏 | 插件写坏 `.hcpcan` | 插件只能经命令/导出 API；保存由核心 `hcp-file` 权威执行；事务异常回滚 |

---

## 7. 扩展点

### 7.1 命名与版本

扩展点 ID 形如：

```text
hcp.<area>.<point>@<major>
```

- `major` 只在载荷/语义不兼容时递增；新增可选字段不升。
- 插件清单与运行时注册都必须引用完整 ID（或由宿主把短 ID 规范化）。
- 同一 ID 在三个端必须语义一致；平台差异用 `hcp.app.capabilities` 表达。

### 7.2 v0 扩展点清单

| 扩展点 | 用途 | v0 | 需要权限 |
|--------|------|----|----------|
| `hcp.command@1` | 命令、菜单项、快捷键 | ✅ | 无（命令内部再校验） |
| `hcp.panel@1` | 声明式侧栏/浮层面板 | ✅ | `ui.panel` |
| `hcp.tool@1` | 指针工具（受限） | ✅ | `document.write` |
| `hcp.import@1` | 文件导入适配器 | ✅ | `files.read:user-selected` |
| `hcp.export@1` | 文件导出适配器 | ✅ | `files.write:user-selected` 或作用域 |
| `hcp.brush-preset@1` | 数据型笔刷预设 | ✅ | 无 |
| `hcp.resource-pack@1` | 笔刷/模板资源包 | v1 | `files.read:plugin-data` |
| `hcp.animation.frame-action@1` | 帧操作 | preview | `animation.write` |
| `hcp.animation.export@1` | GIF/序列帧导出 | preview | `document.export` |
| `hcp.gallery.action@1` | 图库动作（通用；非「批处理产品」专用） | v1 | `gallery.read/write` |
| `hcp.engine@1` | 替换笔刷引擎 | **不属于 Pyawa** | 受信任模块（A7） |

### 7.3 命令 `hcp.command@1`

```python
hcp.commands.register(
    id="org.example.export.run",
    title="Batch export…",
    handler=run_export,
    shortcut="Ctrl+Alt+E",          # 可选；冲突时用户绑定优先
    when=lambda: hcp.doc.active() is not None,
)
```

| 项 | 约定 |
|----|------|
| 执行线程 | 宿主事件循环；同步 |
| 事务 | 宿主在调用前打开隐式事务；`handler` 内的写操作合并为一条撤销记录 |
| 返回值 | 忽略；需要反馈用 `hcp.ui.notify` 或面板状态 |
| 快捷键 | 只作默认值；被用户/系统占用时静默让位；保留快捷键列表由壳维护 |
| 可用性 | `when` 必须快（<2 ms）且无副作用；UI 刷新时可能频繁调用 |
| 错误 | 未捕获异常 → 日志 + 可选 toast；事务回滚 |

命令是**唯一**允许插件主动触发的用户动作入口。面板按钮、工具激活、菜单项最终都落到命令或面板事件。

### 7.4 面板 `hcp.panel@1`

```python
hcp.ui.register_panel(
    id="org.example.export.panel",
    title="Batch Export",
    location="right",              # right | left | bottom | modal | floating
    icon="download",               # Material Symbols 名称
    build=build_panel,             # () -> view tree
    on_event=on_panel_event,       # (panel_id, event) -> None
)
```

- `build` 返回控件树（见 §9）；宿主在需要时调用，插件不应缓存跨文档的 UI 节点。
- 状态由插件自己保存（内存或 `hcp.storage`），`build` 只负责渲染当前状态。
- 事件 `event` 形如：

```python
{
  "widget": "scope",       # 控件 id
  "action": "change",      # click | change | submit | ...
  "value": "current",      # 控件当前值（字符串/数字/布尔/列表）
}
```

- 宿主负责把面板放在合法的位置；移动端可能把 `right` 映射为底部抽屉，插件不能假设宽度/高度。
- 面板标题旁显示插件名；危险按钮需 `tone="danger"` 并由壳二次确认。

### 7.5 工具 `hcp.tool@1`（受限）

```python
hcp.tools.register(
    id="org.example.stamp",
    title="Stamp",
    icon="star",
    on_pointer=on_pointer,
    on_activate=on_activate,
    on_deactivate=on_deactivate,
)
```

`on_pointer` 收到归一化事件：

```python
{
  "phase": "down" | "move" | "up" | "cancel",
  "x": 0.42, "y": 0.66,          # 文档归一化坐标 0..1
  "pressure": 0.7,                # 无压感设备为 1.0 或 None
  "tilt_x": 0.0, "tilt_y": 0.0,
  "pointer_type": "pen" | "mouse" | "touch",
  "buttons": 1,
  "timestamp": 123456.7
}
```

v0 工具插件**可以**：

- 用宿主笔画 API 作画：`stroke = hcp.brush.begin(layer, preset); stroke.add(...); stroke.end()`。
- 用宿主矢量图元：`hcp.canvas.line/rect/ellipse/stamp(...)`（写入当前图层，进入事务）。
- 读当前颜色/笔刷参数、当前图层元数据。
- 通过 `hcp.overlay` 画临时预览（不进入文档，up 后清除）。

v0 工具插件**不可以**：

- 读写像素缓冲区（A3）；不能绕过当前图层/锁定/选区。
- 在指针回调里做重计算；逐点工作量应交给宿主笔画。
- 自己维护跨文档的指针状态而不处理 `cancel` / 文档关闭。

每次 `down → up` 是一条命令；`cancel` 必须回滚本笔。工具停用、文档关闭、用户撤销时，宿主会发 `cancel`。

### 7.6 导入/导出 `hcp.import@1` / `hcp.export@1`

```python
hcp.formats.register_importer(
    id="org.example.psd-lite",
    extensions=["psd"],
    mime=["image/vnd.adobe.photoshop"],
    probe=probe_psd,              # (header: bytes) -> int 0..100
    load=load_psd,                # (stream, options) -> Document
)

hcp.formats.register_exporter(
    id="org.example.psd-export",
    format="psd",
    save=save_psd,                # (doc, stream, options) -> None
)
```

约定：

- 宿主持有文件选择器与目标路径；插件只拿**流句柄**，没有任意路径。
- `probe` 只收文件头（建议 ≤4 KB），必须快且纯；冲突时由壳让用户选择。
- `load` 通过 `hcp.doc.create()` + 命令构建文档；不能在核心之外造一个「文档对象」。
- `save` 分块写；`stream.write()` 计入配额，超限抛错；取消时抛 `hcp.errors.Cancelled`。
- 导入/导出可以声明 `preview` 状态；v0 先支持「打开/另存为」对话框中的格式列表。
- 格式适配器不得读取其它文件；需要关联文件（如 PSD 链接资源）时，必须由壳再次弹选择器授权。

### 7.7 笔刷预设 `hcp.brush-preset@1`

纯数据，不执行代码：

```json
{
  "format": "abcbru",
  "version": 1,
  "presets": [
    {
      "id": "org.example.brush.stamp",
      "label": "Stamp",
      "tool": "brush",
      "presetId": "classic/pen",
      "icon": "star"
    }
  ]
}
```

- 清单里用 `contributes.brushPresets` 指向包内 `.abcbru`。
- 宿主校验 schema 与 ID 命名空间；不能覆盖 `core.*` 预设。
- 纯资源插件可以没有 `main.py`，但必须有清单和资源。
- 未来资源包（模板、贴图、纹理）沿用同一模式；需要读资源文件时用 `files.read:plugin-data`。

### 7.8 动画与图库（细粒度，非特化产品）

- **动画**：与静图同一套命令/事务形状——`doc.frames`、`frame.layers` 等。v0 可只保留类型；不另设「动画插件」类型。
- **图库**：经 `hcp.gallery` 查询与写命令；不能直接改索引文件。批量、备份、同步等由社区用图库 API + 文件/网络能力组装。

---

## 8. 插件侧 Python API

### 8.1 模块地图

| 模块 | 用途 | 稳定性 |
|------|------|--------|
| `hcp.app` | 版本、平台、语言、主题、能力查询、当前文档 | stable |
| `hcp.doc` | 文档创建/打开/保存/导出/事务/撤销 | stable |
| `hcp.brush` | 笔刷预设、当前笔刷、宿主笔画 | stable（工具相关部分 preview） |
| `hcp.color` | 前景/背景色（取色属于宿主工具；插件取色需 `document.pixels.read`，v1） | stable |
| `hcp.commands` | 注册/执行命令 | stable |
| `hcp.ui` | 面板、通知、确认、文件选择 | stable |
| `hcp.tools` | 注册工具 | preview |
| `hcp.formats` | 导入/导出适配器 | preview |
| `hcp.events` | 订阅宿主事件 | stable |
| `hcp.tasks` | 宿主驱动的长任务 | stable |
| `hcp.gallery` | 图库只读（v1 写） | preview |
| `hcp.fs` | 作用域文件读写 | stable |
| `hcp.net` | HTTP(S) fetch（白名单） | preview |
| `hcp.storage` | 插件私有键值存储 | stable |
| `hcp.log` | 日志 | stable |
| `hcp.errors` | 异常类型 | stable |
| `hcp.i18n` | 界面文案 | stable |

> `hcp` 由宿主按实例注入，不是 pip 包；`sdk/python/` 只提供 `.pyi` 类型桩、离线文档和本地假宿主，便于编辑器补全与单测。插件不能 import 其它插件，也不能依赖 `hcp` 的内部模块。

主要入口（v0 建议）：

| 模块 | 入口 |
|------|------|
| `hcp.doc` | `active()`、`open(document_id, activate=True)`、`create(width, height, title=None)`、`export_document(document_id, format, target, **opts)`、`close(doc)` |
| `hcp.gallery` | `folders()`、`documents(folder=None)`、`recent(limit=24)`、`thumbnail(document_id, max_size=96)` |
| `hcp.ui` | `register_panel(...)`、`update(panel_id, tree)`、`notify(...)`、`confirm(...)`、`choose_file(...)` |
| `hcp.tasks` | `map(items, fn, title=None, chunk=1)` |

**稳定性标记：**

- `stable`：小版本不破坏；废弃走 §11。
- `preview`：可能改签名；插件需在清单里声明接受 preview（建议 `api` 仍覆盖，但日志提示）。
- `internal`：不公开，插件禁止使用。

### 8.2 对象与句柄

```python
doc = hcp.doc.active()       # Document | None
layer = doc.layers.active()  # Layer | None

doc.id          # int，当前实例内有效，不能持久化
doc.title       # str
doc.width       # int，像素
doc.height      # int
doc.revision    # int，每次提交递增
doc.layers      # LayerCollection
doc.selection   # Selection
doc.transaction("name")  # 上下文管理器
```

| 类型 | 关键属性/方法 |
|------|----------------|
| `Document` | `id/title/width/height/revision/layers/selection/frames`、`save()`、`export(format, target, **opts)`、`close()`、`undo()`、`redo()` |
| `Layer` | `id/name/visible/locked/opacity/blend_mode`、`thumbnail(max_size)`、`clear()` |
| `LayerCollection` | `all()`、`active()`、`create(name)`、`duplicate(layer)`、`delete(layer)`、`move(layer, delta)`、`merge_down(layer)` |
| `Selection` | `rect(x, y, w, h)`、`all()`、`none()`、`invert()`、`bounds()` |
| `Frame` | `index`、`layers`（preview） |
| `GalleryDocument` | `id/title/folder_id/updated_at/width/height`（只读记录，不是打开的文档） |
| `Task` | `cancel()`、`on_progress(fn)`、`on_done(fn)`、`on_error(fn)`、`state` |

句柄失效规则：

- 文档关闭后，所有 `Document`/`Layer` 代理抛 `hcp.errors.DocumentClosed`。
- 图层删除后，`Layer` 代理抛 `hcp.errors.InvalidHandle`。
- 插件不能把句柄写入 `hcp.storage` 或文档；只能存文档 ID/路径等可重新解析的信息。

### 8.3 事务与撤销

宿主在每个入口回调外自动开一个隐式事务：

```python
def run_export():
    # 宿主已开启隐式事务；这里两次写入合并为一条撤销记录
    doc = hcp.doc.active()
    doc.layers.create("Export Notes")
    doc.layers.active().opacity = 0.5
```

需要更细的分组时：

```python
with doc.transaction("Tint layer"):
    layer.opacity = 0.4
    layer.name = "Tinted"
```

规则：

1. 事务内任一异常默认回滚整个事务；`transaction(..., commit_on_error=True)` 可显式要求保留已完成的命令（慎用）。
2. 嵌套事务合并进最外层；撤销标题取最外层名称。
3. 事务不能跨回调/任务 item 存活；离开作用域即提交或回滚。
4. 插件不能修改撤销栈本身；`doc.undo()`/`redo()` 是对文档历史的正常操作，但插件在工具回调里调用会导致当前笔画被取消。
5. 每个事务有上限（建议 1000 条命令/事务，待定）；超出报错而不是静默拆分。

### 8.4 事件

```python
hcp.events.on("document.changed", on_document_changed)

def on_document_changed(event):
    # event: {"document": 12, "revision": 43, "source": "user",
    #         "kinds": ["layer.pixels"], "layer_ids": [5]}
    ...
```

| 事件 | 触发 | 载荷要点 |
|------|------|----------|
| `app.ready` | 宿主与图库就绪 | `platform`、`api_version` |
| `document.opened` / `document.closed` | 文档生命周期 | `document` |
| `document.saved` | 保存成功 | `document`、`path_kind` |
| `document.changed` | 任意提交后 | `revision`、`kinds`、`layer_ids`、`source` |
| `layer.changed` | 图层属性/顺序/增删 | `document`、`layer_ids` |
| `selection.changed` | 选区变化 | `document`、`bounds` |
| `tool.changed` | 当前工具切换 | `tool_id`、`source` |
| `brush.changed` | 当前笔刷/粗细/颜色变化 | `preset_id`、`size` |
| `theme.changed` | 主题/语言变化 | `theme`、`locale` |
| `gallery.changed` | 图库索引变化 | `reason` |

约定：

- 事件在命令提交**之后**派发，按文档保序；不同文档之间不保证全局顺序。
- 同一 tick 内可合并同类事件；插件不能依赖「每次像素修改都收到一条」。
- 回调内可以发起新的写入，但宿主会排队到当前事件处理完之后，避免重入。
- 插件停用/卸载时，宿主自动移除该插件的所有订阅；`hcp.events.off` 可选。
- 事件载荷带 `schema` 版本（建议字段 `v`）；未知字段忽略，未知事件忽略。

### 8.5 错误模型

```python
class HcpError(Exception): ...
class PermissionDenied(HcpError): ...   # 含 permission 字段
class Unsupported(HcpError): ...        # 平台/版本不支持
class Cancelled(HcpError): ...          # 任务/用户取消
class InvalidHandle(HcpError): ...
class DocumentClosed(HcpError): ...
class InvalidArgument(HcpError): ...
class QuotaExceeded(HcpError): ...
```

- 插件不应捕获 `Cancelled` 后继续执行；应向上抛或干净退出。
- `PermissionDenied` 只在 `hcp.*` 调用出现；标准库 `open()` 仍按 Pyawa 的 `OSError` 语义。
- 错误消息会写日志；面向用户的消息由插件自己决定（`hcp.ui.notify`）。

### 8.6 存储

```python
hcp.storage.set("last_folder", "drafts")      # JSON 可序列化值
hcp.storage.get("last_folder", default=None)
hcp.storage.delete("last_folder")
hcp.storage.keys()
```

- 每个插件独立命名空间；Web 落 IndexedDB，原生落应用数据目录。
- 值必须是 JSON 兼容类型；单键建议 ≤64 KB，总配额建议 ≤5 MB（待定）。
- 存储版本由插件自己管理；宿主不迁移。

### 8.7 文件与网络

```python
# 作用域文件：路径相对于授予的根；不能出现绝对路径或 ..
data = hcp.fs.read("exports/notes.txt")
hcp.fs.write("exports/notes.txt", b"hello")
for name in hcp.fs.list("exports"):
    ...

# 一次性用户选择：宿主弹选择器，返回作用域句柄
src = hcp.ui.choose_file(mode="open", filters=["psd"])
with hcp.fs.open_read(src) as stream:
    header = stream.read(4096)

# 网络：只允许清单声明的域名
resp = hcp.net.fetch("https://api.example.com/upload", method="POST", body=data)
```

- `hcp.fs` 不接受 `~`、盘符、`..`；越界返回 `PermissionDenied`。
- `hcp.net.fetch` 只支持 HTTP/HTTPS；方法、超时、最大响应体由宿主限制；返回码/头/体。二进制体用 `bytes`。
- 不允许 `hcp.fs` 与 `hcp.net` 互相「借」句柄；每次调用独立校验。

---

## 9. 声明式 UI

### 9.1 为什么不用 HTML

- 三端壳技术栈不同（Web DOM / 原生控件），HTML 不能跨端一致。
- 允许 HTML/CSS/JS 等于把 XSS、钓鱼界面、样式破坏带进宿主。
- 声明式控件树可以被宿主做主题、无障碍、移动端适配、性能限制。

### 9.2 控件树

```python
def build_panel():
    return {
        "type": "column",
        "children": [
            {"type": "label", "text": "导出范围"},
            {
                "type": "select",
                "id": "scope",
                "value": "all",
                "options": [
                    {"value": "all", "label": "全部作品"},
                    {"value": "current", "label": "当前作品"},
                ],
            },
            {"type": "checkbox", "id": "overwrite", "label": "覆盖同名文件", "value": False},
            {"type": "progress", "id": "progress", "value": 0},
            {
                "type": "row",
                "children": [
                    {"type": "button", "text": "开始", "tone": "accent", "action": "start"},
                    {"type": "button", "text": "取消", "tone": "muted", "action": "cancel"},
                ],
            },
        ],
    }
```

### 9.3 控件集合（v0）

| 类型 | 关键属性 | 事件 |
|------|----------|------|
| `column` / `row` / `grid` | `children`、`gap`、`grow` | — |
| `label` | `text`、`tone`、`wrap` | — |
| `button` | `text`、`tone`（`default`/`accent`/`danger`/`muted`）、`disabled` | `click` |
| `icon_button` | `icon`（Material Symbols 名）、`tooltip` | `click` |
| `checkbox` / `switch` | `label`、`value` | `change` |
| `slider` | `min`、`max`、`step`、`value`、`show_value` | `change` |
| `number` | `min`、`max`、`step`、`value` | `change` |
| `text_input` | `value`、`placeholder`、`multiline` | `change` |
| `select` | `options`、`value` | `change` |
| `color_swatch` | `value`（`#rrggbb`） | `change` |
| `progress` | `value`（0..1） | — |
| `separator` | — | — |
| `list` | `items`、`selected` | `change` |
| `scroll` | `children` | — |

限制：

- 单面板 ≤ 500 个节点、嵌套 ≤ 12 层；超限拒绝并报错。
- 文本长度、选项数量有上限；不接受 HTML 标签，宿主按纯文本渲染。
- 不允许绝对定位、任意样式、内联脚本、iframe、外链图片；图标只接受宿主图标名。
- 自定义图片预览留到 v1（`image_preview`），且只能引用包内资源/宿主缩略图句柄。

### 9.4 更新与事件

```python
def on_panel_event(panel_id, event):
    if event["widget"] == "scope":
        state["scope"] = event["value"]
    elif event["widget"] == "start" and event["action"] == "click":
        state["running"] = True
        task = hcp.tasks.map(...)
        task.on_progress(lambda done, total: hcp.ui.update(panel_id, build_panel()))
```

- `hcp.ui.update(panel_id, tree)` 全量替换；宿主做 diff，不是每次重建 DOM/原生控件。
- 面板事件与命令一样受预算约束；不要在事件里做批量导出，改用 `hcp.tasks`。
- 面板关闭时宿主调用 `on_event` 的 `close` 动作（建议），插件应取消关联任务。

### 9.5 主题、图标、文案

- 颜色/字号/圆角/阴影由壳的 token 决定；插件用语义属性（`tone`、`emphasis`），不写色值。
- 图标使用 Material Symbols 名称；宿主校验名称白名单，未知图标回退。
- 文案：清单/i18n 文件提供 `zh-CN`、`en`；运行时 `hcp.i18n.t("key", **kwargs)`，缺省回退到英文/键名。
- 面板标题自动带插件名前缀，避免与内置面板混淆。

---

## 10. 跨端：Web / 桌面 / 移动

| 维度 | 桌面 / 移动（原生） | Web（WASM） |
|------|----------------------|-------------|
| Pyawa 运行时 | 核心内嵌 | 核心编译为 WASM，跑在 Web Worker（建议） |
| 插件文件 | 应用数据目录 / 用户选择 | IndexedDB / 文件选择器 |
| `hcp.fs` | 操作系统能力根 | IndexedDB + File System Access（能力允许时） |
| `hcp.net` | 宿主 HTTP 客户端 | `fetch`，受 CORS/同源限制 |
| UI | 原生控件 | DOM 渲染器 |
| 对话框 | 系统/原生 | HTML 对话框 |
| 内存 | 每实例配额 | WASM 内存上限 + 宿主配额 |
| 线程 | 单宿主线程/实例 | 单 Worker；禁止阻塞主线程 |
| 后台执行 | 窗口关闭后停止 | 标签页关闭后停止 |
| 自动更新 | 后置 | 不适用（随站点更新） |

硬约束：

1. **同一插件包**，不按端拆 API；插件必须在 `activate` 里检查 `hcp.app.capabilities`，缺能力时用 `Unsupported` 降级。
2. **Web 不得把 Pyawa 跑在主线程**；建议独立 Worker，宿主通过消息传递同步/异步调用。面板更新通过同一 Worker 回传。
3. **Web 文件权限**：IndexedDB 是虚拟根；用户授权目录时按作用域映射；刷新后句柄可能失效，插件必须处理 `PermissionDenied`/重新选择。
4. **Web 网络**：即使清单允许，CORS 仍可能失败；插件应把 `hcp.net.fetch` 的错误原样展示，不要假设桌面能通 Web 一定能通。
5. **Web 内存**：大文档 + 插件同时存在时，宿主应限制插件堆内存并优先保证绘画；配额超限抛 `QuotaExceeded`。
6. **一致性测试**：同一示例插件在原生测试宿主与 Web 宿主上跑同一脚本，输出/文档结果必须一致（允许平台能力差异，但必须显式返回 `Unsupported`）。

---

## 11. 版本、兼容与废弃

### 11.1 版本号

- 宿主 API 版本形如 `0.1`、`0.2`、`1.0`；清单 `api` 用范围表达，如 `">=0.1,<0.2"`。
- 插件自身 `version` 是 semver，与 API 版本独立。
- 扩展点 ID 带主版本：`hcp.panel@1`；载荷新增可选字段不升主版本。
- 文档插件数据带自己的 `version`；宿主不理解，只保留。

### 11.2 兼容策略

| 变更 | 允许 | 处理 |
|------|------|------|
| 新增可选字段/新事件/新扩展点 | 小版本 | 旧插件忽略；新插件检查能力 |
| 新增必填字段/改语义 | 扩展点主版本 | 旧 ID 保留一个窗口；新 ID 并行 |
| 删除 API | 仅大版本 | 至少两个小版本警告；日志指名插件与替代项 |
| 改错误类型 | 大版本 | 小版本只能加子类，不能改变已有语义 |
| 权限新增 | 任意 | 必须重新授权；不能静默继承 |

### 11.3 稳定性与桩生成

- 单一 IDL 源（建议 JSON/YAML）生成：Rust 注册表、Python `.pyi`、文档、契约测试。
- CI 检查：IDL 与生成物一致；公开 API 无未登记函数；扩展点 ID 不重复。
- `.pyi` 随 SDK 发布；插件作者有类型提示，Pyawa 运行时不强制类型检查。
- `preview` API 在日志里提示；插件若只用 stable，升级更安全。

### 11.4 废弃流程

1. 标记 `deprecated`，文档给替代项。
2. 运行时首次调用写一条警告（每插件/每 API 一次，避免刷屏）。
3. 至少保留两个小版本或 6 个月（取较长者；待定）。
4. 大版本移除；移除前在发布说明列出受影响的扩展点。

---

## 12. 安全、配额与故障隔离

### 12.1 宿主侧强制措施

| 措施 | 说明 |
|------|------|
| Pyawa 沙箱 | 无原生代码、无指针逃逸；能力域默认不注册 |
| 能力代理 | 每次调用校验权限与作用域；撤销即时生效 |
| 句柄校验 | 实例内句柄表 + 代际号；关闭/删除后立即失效 |
| 预算 | 回调软/硬时限；超时中断并禁用插件 |
| 内存配额 | 每实例上限；超限在 Python 侧是可捕获的 `MemoryError`（按 Pyawa 语义） |
| 存储配额 | `hcp.storage` 与文档 `plugin_data` 分别限额 |
| 网络配额 | 请求数/字节数/并发数限制 |
| 句柄上限 | 同时打开的文件/流数量限制 |
| 审计 | 记录授权、拒绝、高风险调用（本地，默认不上传） |
| 故障隔离 | 异常/崩溃不穿透宿主；连续失败自动禁用 |

### 12.2 文档完整性

- 插件不能直接写 `.hcpcan` 字节；保存由 `hcp-file` 权威执行。
- 插件的写入进入命令缓冲；提交前由核心校验（图层存在、锁定、选区、文档状态）。
- 事务异常默认回滚；不允许插件关闭自动保存/崩溃恢复。
- 导入器构建文档必须走 `hcp.doc.create`，不能绕过文档模型。
- 插件数据保存在 `plugin_data[plugin_id]`；宿主原样保留未知插件的数据，保证往返。

### 12.3 供应链（后置）

- v0：本地加载，显示「未验证」；不自动更新。
- 后续：包签名、哈希、发布者身份、权限 diff 重审、商店审核。
- 插件升级若新增权限，必须重新授权；不能沿用旧授权。

### 12.4 隐私

- 默认无遥测；日志本地保存，用户可查看/清除。
- 网络只在授权域名内发起；不提供隐式统计上报。
- 文件选择器返回的路径不写入日志（只记作用域类型）。

---

## 13. 与现有代码的衔接

### 13.1 当前仓库的定位

| 现有 | 现在是什么 | 与插件 API 的关系 |
|------|------------|-------------------|
| `packages/brush-api` | TS 笔刷引擎契约 | **不是**插件 API；未来由 Rust `hcp-brush-api` 接替 |
| `packages/brush-engine-stub` | 调试用引擎实现 | 插件不能 import；产品只走 `core` |
| `crates/hcp-brush` + `third_party/hokusai` | **唯一笔刷实现**（`.myb` 预设，纯 Rust，wasm/FFI 共用） | 插件只能提供数据型预设，不能替换实现 |
| `packages/gallery` | Web 图库壳（IndexedDB 字节存储 + wasm 调用） | 插件通过 `hcp.gallery` 访问；索引权威在 `hcp-gallery` |
| `apps/app-web` | Web 壳 + TS 过渡画板 | 未来只做渲染/平台适配；不放插件运行时 |
| `crates/hcp-*` | Rust 骨架 | `hcp-plugin-host` 将依赖这些域 |

### 13.2 目标 crate / 目录

```text
crates/
  hcp-plugin-api/       # IDL、扩展点 ID、权限 ID、生成类型、契约测试
  hcp-plugin-host/      # Pyawa 嵌入、生命周期、能力代理、调度、审计
  hcp-document/         # 文档/图层/命令/撤销
  hcp-brush-api/        # 笔刷契约（非插件）
  hcp-brush/            # 默认（且唯一）笔刷：hokusai + .myb
  hcp-file/             # .hcpcan/.abcbru 权威读写
  hcp-gallery/          # 图库索引
  hcp-animation/        # 动画（P3 后）

sdk/python/             # 插件作者的 hcp 模块桩、类型提示、文档、示例
```

### 13.3 壳接口（建议）

壳不实现插件权限，只实现两个后端 trait：

```text
UiBackend
  render_panel(panel_id, tree)
  close_panel(panel_id)
  notify(...)
  confirm(...)
  choose_file(...)
  open_external(...)

PlatformProvider
  storage_root()
  fs_provider(scope)      # 交给 Pyawa 能力层
  http_provider(hosts)    # 只给 hcp.net.fetch 用
  clock/random/env        # 安全只读
```

- Web 壳用 TS 实现；桌面/移动用各自原生 UI。
- `hcp-plugin-host` 只依赖 trait，不依赖壳框架。
- 壳收到面板树后负责 token、无障碍、移动端布局；不得自行放宽权限。

### 13.4 过渡期规则

- **不在 TS 侧新增公开插件 API**；否则违反 D12 的「同一宿主」。
- 当前 `BRUSH_PRESETS` / `registerBrushPresets()` 继续作为内部预设注册表；未来映射为 `.abcbru` 资源贡献。
- 过渡期可以用「假宿主」测试插件逻辑（Python 侧单测），但正式能力必须在 Rust 宿主里跑通。
- 插件 API 的 IDL 与 Python 桩可以先行落地，作为设计契约与示例；运行时留到 P5。

---

## 14. 契约示例（三个）

用于验证小接口可组合，**不是**官方产品功能交付。下面给出最小形态。

### 14.1 Hello 面板 + 命令

`plugin.json`：

```json
{
  "schemaVersion": 1,
  "id": "org.hcp.examples.hello",
  "name": "Hello HCP",
  "version": "0.1.0",
  "api": ">=0.1,<0.2",
  "entry": "main.py",
  "permissions": ["ui.panel", "ui.notify"],
  "activation": ["on_startup"],
  "contributes": {
    "commands": [
      { "id": "org.hcp.examples.hello.run", "title": "Say hello" }
    ],
    "panels": [
      {
        "id": "org.hcp.examples.hello.panel",
        "title": "Hello",
        "location": "right",
        "icon": "waving_hand"
      }
    ]
  }
}
```

`main.py`：

```python
import hcp

def activate(ctx):
    hcp.commands.register(
        id="org.hcp.examples.hello.run",
        title="Say hello",
        handler=run,
    )
    hcp.ui.register_panel(
        id="org.hcp.examples.hello.panel",
        title="Hello",
        location="right",
        icon="waving_hand",
        build=build,
        on_event=on_event,
    )

def build():
    return {
        "type": "column",
        "children": [
            {"type": "label", "text": "Hello from HCP"},
            {"type": "button", "text": "Ping", "tone": "accent", "action": "ping"},
        ],
    }

def on_event(panel_id, event):
    if event["action"] == "click":
        hcp.ui.notify("pong")

def run():
    hcp.ui.notify("Hello!")
```

### 14.2 批量导出

`plugin.json` 见 §4.3。`main.py` 核心：

```python
import hcp

def activate(ctx):
    hcp.commands.register(
        id="org.example.batch-export.run",
        title="Batch export…",
        handler=start,
    )

def start():
    docs = hcp.gallery.documents()
    if not docs:
        hcp.ui.notify("图库里没有作品", level="warn")
        return

    task = hcp.tasks.map(docs, export_one, title="Batch export")
    task.on_progress(lambda done, total: hcp.ui.notify(f"{done}/{total}"))
    task.on_done(lambda results: hcp.ui.notify(f"导出完成：{len(results)} 个"))

def export_one(item):
    name = safe_name(item.title)
    hcp.doc.export_document(
        item.id,
        format="png",
        target=f"exports/{name}.png",
    )
    return name

def safe_name(title):
    keep = "".join(c for c in title if c.isalnum() or c in "-_ ")
    return (keep.strip() or "untitled")[:60]
```

### 14.3 笔刷预设包（无代码）

`plugin.json`：

```json
{
  "schemaVersion": 1,
  "id": "org.hcp.examples.stamp-brush",
  "name": "Stamp Brush Pack",
  "version": "0.1.0",
  "api": ">=0.1,<0.2",
  "permissions": [],
  "activation": ["on_startup"],
  "contributes": {
    "brushPresets": ["brushes/stamp.abcbru"]
  }
}
```

`brushes/stamp.abcbru`：

```json
{
  "format": "abcbru",
  "version": 1,
  "presets": [
    {
      "id": "org.hcp.examples.stamp-brush.stamp",
      "label": "Stamp",
      "tool": "brush",
      "presetId": "classic/pen",
      "icon": "star"
    }
  ]
}
```

---

## 15. P5 实施路线与验收

### 15.1 里程碑

| 阶段 | 产出 | 完成判据 |
|------|------|----------|
| **P5.0 契约** | 本文定稿；IDL、清单 Schema、权限表、扩展点表 | 评审通过；IDL 能生成 `.pyi` 与 Rust 注册表骨架；示例清单通过校验 |
| **P5.1 宿主骨架** | `hcp-plugin-host` 加载本地包；Pyawa 实例；清单校验；日志/通知 | 原生测试宿主能激活 Hello 插件；无权限调用被拒绝 |
| **P5.2 文档与面板** | `hcp.doc` / 图层 / 笔刷 / 颜色只读+写；事务；撤销；声明式面板 | 面板可改图层属性并撤销；异常回滚；句柄失效测试通过 |
| **P5.3 任务与格式** | `hcp.tasks`、事件、图库只读、导入/导出流 | 批量导出示例可取消/进度；导入器可创建文档；权限矩阵通过 |
| **P5.4 Web 对等** | WASM 宿主 + Worker；IndexedDB/文件选择；同一包跑通 | 原生与 Web 同一示例结果一致；权限拒绝一致；无主线程阻塞 |
| **P5.5 资源与文档** | `.abcbru` 贡献；SDK 文档；三个契约示例 | 示例只验证接口组合；API 文档与桩齐全；CI 契约测试绿 |

### 15.2 验收清单（P5 出口）

- [ ] 同一个 `.hcp-plugin` 包在原生测试宿主与 Web/WASM 宿主都能激活、注册、执行。
- [ ] 未声明权限的文件/网络/图库调用全部失败，且错误类型可区分（`PermissionDenied` / `Unsupported`）。
- [ ] 插件写入可撤销/重做；事务异常回滚；关闭文档后旧句柄抛 `DocumentClosed`。
- [ ] 面板控件树在三端可渲染；无 HTML/CSS/JS 注入路径；主题跟随宿主 token。
- [ ] 工具插件不能读写像素；锁定图层/选区规则由宿主强制执行。
- [ ] 长任务可取消；超预算回调按中断处理；插件崩溃不带走宿主。
- [ ] `.hcpcan` 往返保留 `plugin_data`；插件升级新增权限会重新授权。
- [ ] 三个契约示例（面板 / 命令+导出组合 / 笔刷包）在原生与 Web 均通过。
- [ ] IDL 与 `.pyi` 一致；扩展点/权限 ID 无重复；契约测试在 CI 中运行。

### 15.3 P5 明确不做

- 插件商店、付费、签名/发布者验证、自动更新。
- 任意像素读写、自定义渲染器、原生扩展加载。
- 完整动画时间轴、图库写操作的产品化包装、任何垂直业务（联机房间等）。
- 替换笔刷引擎（保持 A7 边界）。
- 为某一产品功能新开专用扩展点族。

---

## 16. 待拍板问题

| # | 问题 | 选项 | 建议 |
|---|------|------|------|
| Q1 | 插件包格式 | 目录 / zip `.hcp-plugin` / 其它 | zip + 开发期目录（A1） |
| Q2 | 是否允许插件 import Python 标准库 | 全部纯 Python / 白名单 / 禁止 | 允许纯 Python；OS 模块经能力层；禁 `ctypes`/`subprocess`/`socket` |
| Q3 | 工具插件能力 | 仅宿主笔画 / 允许矢量图元 / 允许像素 | v0 宿主笔画 + 矢量；像素 v1（A3） |
| Q4 | 网络边界 | `hcp.net.fetch` 白名单 / 原始 socket | fetch 白名单（A2） |
| Q5 | 面板是否允许内嵌画布预览 | 否 / 只读缩略图 / 实时预览 | v0 否；v1 只读缩略图 |
| Q6 | 文档 `plugin_data` 格式 | JSON / 二进制 / 允许附件 | JSON（≤1 MB/插件/文档），附件走资源文件 |
| Q7 | 插件签名与商店 | P5 后 / 同期 | 后置，但清单预留 `signature` |
| Q8 | 是否需要额外通用钩子（如文档变更订阅粒度） | 现有事件够用 / 再加细事件 | 先用现有小接口组合；不够再加**通用**钩子，不按产品名开洞 |
| Q9 | Pyawa 许可证 | 核对上游 LICENSE 后再分发 | 发布前必须澄清（方针 §8.2） |
| Q10 | 预算具体数值 | 本文建议值 / 按实测调 | 先按 §5.3，P5.2 用真实插件压测后定稿 |
| Q11 | 是否同时支持 Lua | P5 仅 Pyawa / 双运行时同期 | **已决（2026-12-16）：P5 仅 Pyawa**；宿主 API 与语言解耦，**Lua 为后置**（方针 D4 / 大纲阶段 G）。一包一种 runtime |

---

## 附录 A：清单校验规则（摘要）

1. `id` 全局唯一、反向域名格式、长度 3–64。
2. `api` 范围必须与宿主 API 版本有交集；否则拒绝加载并提示升级。
3. `entry` 必须存在、在包内、扩展名 `.py`；纯资源插件可省略，但必须至少有一个 `contributes` 项。
4. `permissions` 必须是 §6.2 注册表中的 ID；未知权限 = 拒绝加载（不静默忽略）。
5. `contributes` 的 ID 必须唯一；类型必须在 §7.2 表内；v0 不支持的扩展点 = 拒绝加载或标记 `preview` 失败。
6. `platforms` 与宿主不匹配 → 安装但禁用，提示原因。
7. 包内资源总大小、单文件大小、节点数、文本长度均有限制；超限拒绝。
8. `schemaVersion` 不认识 → 拒绝加载，提示升级宿主。

## 附录 B：公开 API 命名约定

- 模块：`hcp.<domain>`，全小写；函数/属性 snake_case；类型 PascalCase。
- 事件名：`<domain>.<past_tense>`，如 `document.changed`、`panel.closed`。
- 扩展点：`hcp.<area>.<point>@<major>`。
- 权限：`<area>.<action>[:<scope>]`，如 `files.write:exports/**`。
- 命令/面板/工具 ID：`<plugin_id>.<local_id>`，全局唯一。
- 颜色：`#rrggbb` 或 `#rrggbbaa`；不透明度 0..1；坐标：工具事件归一化 0..1，文档区域用像素。
- 时间：秒（浮点）；内存/大小：字节；尺寸：文档像素。

---

## 附录 C：`app.document.animation.*`（Lua 5.4 通用动画接口）

供插件读写文档动画元数据的通用接口，复用 `document.read` / `document.write` 权限，不包含垂直业务命名：

- `app.document.animation.info()`（`document.read`）：返回 `{ enabled, fps, frame_count, current, audio, markers, tags }`。
- `app.document.animation.list_markers()`（`document.read`）：返回按帧号排序的时间轴标记列表。
- `app.document.animation.frame_for_ms(ms)`（`document.read`）：按当前 `fps` 与 `audio.offset_ms` 将毫秒时间戳换算为钳位后的帧索引。
- `app.document.animation.set_marker(frame, label, color)`（`document.write`）：创建或更新指定帧的时间轴标记。
- `app.document.animation.delete_marker(frame)`（`document.write`）：删除指定帧的时间轴标记。
- `app.document.animation.set_tag(spec)`（`document.write`）：创建或更新命名帧段 Tag（`{ id?, name, start, end_frame, color? }`）。
- `app.document.animation.delete_tag(id)`（`document.write`）：删除指定 `id` 的帧段 Tag。
- `app.document.animation.link_cel(layer_index, source_frame, target_frame)`（`document.write`）：将 `target_frame` 链接至 `source_frame` 的像素缓冲（引用赛璐璐）。

示例插件位于仓库根目录 `plugins/`：`lrc-markers`（LRC 歌词打点）、`bpm-markers`（BPM 节拍打点）、`loop-cel-filler`（循环引用铺帧）。

---

## 参考

- 项目方针：[`docs/开发方针.md`](../开发方针.md) §5（可替换笔刷引擎）、§8（Pyawa 插件）、§12（D4/D12）。
- 当前 MVP：[`docs/mvp-board.md`](../mvp-board.md)。
- 笔刷引擎契约：[`packages/brush-api/src/index.ts`](../../packages/brush-api/src/index.ts)、[`packages/brush-api/README.md`](../../packages/brush-api/README.md)。
- Pyawa：
  - 仓库：<https://github.com/pyawa-lang/pyawa>
  - 能力层：[`docs/SPEC-capabilities.md`](https://github.com/pyawa-lang/pyawa/blob/main/docs/SPEC-capabilities.md)
  - 参考宿主：[`docs/REFERENCE-HOST.md`](https://github.com/pyawa-lang/pyawa/blob/main/docs/REFERENCE-HOST.md)

---

**文档版本：** 0.3（草案）  
**日期：** 2026-12-16  
**下一步：** 按文档仓 `docs/plugins/development-outline.md` 阶段 A→B。不特化垂直功能；Lua 见大纲阶段 G。
