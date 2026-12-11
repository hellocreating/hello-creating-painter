# Hello Creating! Painter

跨端**静图 + 动图**绘画工作台。本仓库是程序和给贡献者看的开发规范。

## 文档

- **[开发方针](docs/开发方针.md)**
- **[画板 MVP 验收](docs/mvp-board.md)**
- **[跨平台代码复用](docs/architecture/portable-core.md)**
- **[插件 API 设计（草案）](docs/architecture/plugin-api.md)**
- **[Web UI 设计语言](docs/web-ui-design-language.md)**
- **[UI 路线图](docs/ui-roadmap.md)**
- **[功能模块思维导图](docs/architecture/hcp软件功能模块.pdf)**

## 本地运行（Web 画板）

```bash
npm install
npm run dev
```

浏览器打开终端提示的本地地址。默认引擎是 `core`。`/?engine=ink` 或 `/?engine=stub` 可切换。
