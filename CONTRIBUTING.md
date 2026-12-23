<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

# 贡献指南

> **在提交里加上 `Signed-off-by`，表示两件事：同意 DCO，并且接受换证授权。**
>
> 人们熟悉的这一行原本只表示同意 Developer Certificate of Origin。在本仓库里，加上 `Signed-off-by` 同时表示同意 [`DCO`](DCO)，并且接受 [`RELICENSE.md`](RELICENSE.md) 中的换证授权（relicense grant）。只需要这一行，不需要第二个 trailer。换证授权不转让版权。

感谢参与 Hello Creating! Painter（HCP）。

## 许可证

- 自有代码：**MPL-2.0**（版权人 baitang_bt）。见 [`LICENSE`](LICENSE)、[`LICENSES/`](LICENSES/)、[`REUSE.toml`](REUSE.toml)。
- 第三方与素材：见 [`ATTRIBUTION.md`](ATTRIBUTION.md)、[`third_party/NOTICES.md`](third_party/NOTICES.md)。

## Developer Certificate of Origin（DCO）

本仓库采用 [Developer Certificate of Origin 1.1](DCO)。DCO 继续有效。另外还有一份单独的 [换证授权](RELICENSE.md)（relicense grant）：它只授予换证权利，不转让版权，也不是完整的 CLA。

每条提交的说明里必须有一行：

```text
Signed-off-by: Your Name <you@example.com>
```

推荐用法：

```bash
git commit -s
```

`-s` 会按 `user.name` / `user.email` 自动加上 Sign-off。这一行 `Signed-off-by` 同时表示你同意 [`DCO`](DCO) 中的声明，以及 [`RELICENSE.md`](RELICENSE.md) 中的换证授权。不需要第二行 trailer。

**不必**为合入前已存在的历史提交补签或强制 rebase。只要求规则落地之后**新的**贡献提交带上 Sign-off。PR 上的 [DCO](.github/workflows/dco.yml) 检查会核对本次 PR 内的提交。

若漏签，可对未推送的最新提交：

```bash
git commit --amend -s --no-edit
```

多条未推送提交可用交互式 rebase，对每条加 `-s`（不要改已推到共享分支且他人已基于其上的历史）。

## 分支与 PR

1. 从最新 `main` 拉出 `feature/<主题>`（或 `fix/…`）。
2. 推远程功能分支，开 **Pull Request 进 `main`**。
3. 不要直接推 `main`；不要把长命探索分支当集成主干（见 `.cursor/rules/main-via-pr.mdc`）。

短命 `spike/<主题>` 只做可丢弃的探索，有价值的做法在正式功能分支上再落地。

## 开发说明

公开开发规范见 [`docs/开发方针.md`](docs/开发方针.md) 与仓库 [`README.md`](README.md)。改 Web 壳时请跑通 `npm run lint:web`；涉及启动路径时再跑 `npm run check:cycles` 与（有 dist 时）`npm run smoke:boot`。
