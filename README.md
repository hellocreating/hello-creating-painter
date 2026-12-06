# Hello Creating! Painter

跨端**静图 + 动图**绘画工作台。当前里程碑：**Web 静图画板 MVP**（方针 P0–P1）。

## 文档

- **[开发方针](docs/开发方针.md)**
- **[画板 MVP 验收](docs/mvp-board.md)**
- **[功能模块思维导图](docs/architecture/hcp软件功能模块.pdf)**

## 本地运行（Web 画板）

```bash
npm install
npm run dev
```

浏览器打开终端提示的本地地址。引擎切换：

- 默认 ink：`/`
- stub：`/?engine=stub`

## 仓库结构（MVP）

```text
apps/app-web/                 # Vite 静图壳
packages/brush-api/           # TS 笔刷接口
packages/brush-engine-ink/    # inkmesh 默认实现
packages/brush-engine-stub/   # 可切换 stub
crates/                       # Rust 核心骨架（Wasm 后置）
```

下一步：P2 `.abccan` / `.abcbru` 持久化。
