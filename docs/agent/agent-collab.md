# Hello Creating! Painter — Agent 协作

## 当前焦点
- 方针 v0.4：已写入图库/库根保存位置（§6、D10/D11）；Web 画板 MVP + 调色仍可用

## 活跃泳道
| lane | 对话 / owner | owns | 状态 |
|------|---------------|------|------|
| docs | 本场 | docs/** | active |
| board-web | 本场 | apps/app-web/**, packages/brush-*/** | idle |

## 阻塞
- inkmesh vendor 许可未澄清（见 brush-engine-ink/ATTRIBUTION.md）

## Handoff
- 图库 SoT：`docs/开发方针.md` §6；实现仍属 P2 / P2.5，勿在 P1 Web MVP 硬塞
- 调色：`apps/app-web/src/color/`
- 下一场：P2 `.abccan` + 图库最小；或板卡压感

## 决策索引
- `docs/开发方针.md` §12（D1–D11）
- 画板 MVP = P0–P1：`docs/mvp-board.md`
