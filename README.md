# Hello Creating! Painter

跨端**静图 + 动图**绘画工作台。本仓库是程序和给贡献者看的开发规范。

## 文档

- **[开发方针](docs/开发方针.md)**
- **[代码结构说明](docs/architecture/code-structure.md)**（带目录与更新时间；Agent 先跳小节）
- **[画板 MVP 验收](docs/mvp-board.md)**
- **[跨平台代码复用](docs/architecture/portable-core.md)**
- **[笔刷引擎改进提纲](docs/architecture/brush-engine-improve.md)**
- **[笔刷手感调研](docs/architecture/brush-feel.md)**（用户「手感好」要求与实现原因，改引擎对照）
- **[笔刷运行时检查](docs/architecture/brush-runtime-check.md)**
- **[插件 API 设计（草案）](docs/architecture/plugin-api.md)**
- **[Web UI 设计语言](docs/web-ui-design-language.md)**
- **[UI 路线图](docs/ui-roadmap.md)**
- **[动图 UI 规划](docs/animation-ui.md)**
- **[功能模块思维导图](docs/architecture/hcp软件功能模块.pdf)**

## 本地运行（Web 画板）

```bash
npm install
npm run dev
```

浏览器打开终端提示的本地地址。默认引擎是 `core`（唯一产品路径）。`/?engine=stub` 只用于换引擎调试。

## 网站发布

合并进 `main`（经 PR）会跑 [Deploy hcp](.github/workflows/deploy.yml)：编出静态站，挂到名为 `hcp` 的滚动 Release 上。服务器上的定时任务拉取这个包，更新 https://hcp.potatoblock.top 。工作流里不放服务器密钥。只改文档不会触发发布。

日常开发用 `feature/<主题>` 开 PR 进 `main`。短命 `spike/<主题>` 只做可丢弃的探索，不把长命 `spike` 当集成主干（见 `.cursor/rules/main-via-pr.mdc`）。

## Web 质量检查

```bash
npm run lint:web       # TDZ：声明前使用 let/const
npm run check:cycles   # app-web 循环依赖
npm run build && npm run smoke:boot   # 生产包启动冒烟（无「启动失败」）
```

PR / `main` 上会跑 [Quality](.github/workflows/quality.yml)。在 `mount*` 等长生命周期初始化里，把会被早路径用到的 `let`/`const` 写在函数体靠前位置，避免真机上的 TDZ。Agent 约定见 `.cursor/rules/hcp-web-quality.mdc`。

## 社区

- **QQ 群**：`1124572641`
- **Bilibili**：https://space.bilibili.com/649928479
- **Discord**：https://discord.gg/zV5DrbAV7 （尚未搭好，筹备中）
- **GitHub**：https://github.com/hellocreating/hello-creating-painter

## 贡献

欢迎开 PR。**在提交里加上 `Signed-off-by`（`git commit -s`）表示两件事：同意 [`DCO`](DCO)，并且接受 [`RELICENSE.md`](RELICENSE.md) 中的换证授权。** 只需要这一行。换证授权不转让版权。细则见 [`CONTRIBUTING.md`](CONTRIBUTING.md)。从 `main` 拉 `feature/…`，经 PR 合入。

## 许可证

自有代码采用 [Mozilla Public License 2.0](LICENSE)（`MPL-2.0`），版权人为 baitang_bt。仓库按 [REUSE](https://reuse.software/) 标注：见 [`LICENSES/`](LICENSES/)、[`REUSE.toml`](REUSE.toml)。第三方与素材见 [`ATTRIBUTION.md`](ATTRIBUTION.md)、[`third_party/NOTICES.md`](third_party/NOTICES.md)。
