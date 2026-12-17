# 笔刷「手感好」调研（用户要求 → 实现原因 → HCP 对照）

> **用途：** 给其它对话改 `hcp-brush` / 预设 / 输入管线时当对照，不是产品文案。  
> **范围：** 公开评测、官方手册、论坛/Reddit、中文应用商店与社区吐槽；不限于 GitHub。  
> **上位：** [`brush-engine-improve.md`](./brush-engine-improve.md)（改什么）、[`portable-core.md`](./portable-core.md)（七端同一 Rust）。  
> **快照：** 2026-12-17。X/Twitter 本轮检索不可用，结论以 Web 社区与官方文档为主。

## 目录

- [0. 一句话](#0-一句话)
- [1. 用户嘴里的「手感好」拆成什么](#1-用户嘴里的手感好拆成什么)
- [2. 各轴：用户要什么、实现为什么](#2-各轴用户要什么实现为什么)
- [3. 社区证据摘要](#3-社区证据摘要)
- [4. 实现选型对照（为什么某做法「感觉对」）](#4-实现选型对照为什么某做法感觉对)
- [5. HCP 对照与改动手感时的优先序](#5-hcp-对照与改动手感时的优先序)
- [6. 验收口径（别的对话可直接抄）](#6-验收口径别的对话可直接抄)
- [7. 参考链接](#7-参考链接)

## 0. 一句话

用户说「手感好」，几乎从不指某一种算法品牌，而是：**笔尖下方即时跟手、压力可预测、起收笔自然尖灭、复杂笔刷也不拖、稳定与即时之间可按笔刷调**。  
手感差的主因通常是这几层叠在一起：输入采样丢点 / 平滑过重、压力映射假（尤其用速度冒充压感）、spacing/动力学算不过来、预测笔画写进有状态引擎导致「跟手但笔画错」。

## 1. 用户嘴里的「手感好」拆成什么

可观测、可调、可验收的五轴（调参时一次只动一轴）：

| 轴 | 用户口语 | 失败时的感觉 |
|---|---|---|
| **A. 跟笔延迟** | 「跟手」「贴笔尖」「不拖」 | 线在光标后面追、拐弯甩尾、快画断触感 |
| **B. 压力可信** | 「吃压感」「轻重对」 | 轻按仍粗、重按不变、或只有快慢才变粗细 |
| **C. 起收尖灭** | 「收笔漂亮」「有尖」 | 起笔方头、抬笔突然断、taper 生硬 |
| **D. 稳定 vs 即时** | 「顺滑但不钝」 | 平滑开太高像拖绳子；关了又抖得没法勾线 |
| **E. 重笔刷仍可用** | 「大笔/纹理也不卡」 | 大尺寸、窄间距、混色一开就卡成幻灯片 |

次要但常被骂进「手感」的外围：闪退丢稿、笔刷库太少、系统笔延迟（设备侧）——工程上要和引擎手感拆开排查。

## 2. 各轴：用户要什么、实现为什么

### 2.1 A. 跟笔延迟（latency / tracking）

**用户要：** 预览尽量贴在笔尖下；短曲线、急转向时延迟最明显。

**为什么：**

1. **采样完整度：** 高频笔（如 Apple Pencil ~240 Hz）若只吃每个 UI 事件的最后一个点，曲线会折成折线。正确做法是吃 **coalesced** 全采样再批量进引擎（Ariandel / UIKit 实践）。
2. **平滑本身就是延迟：** 移动平均 / StreamLine / Stabilizer 用历史点「拉」当前点，线会稳，但会拖在笔后。herar.at 建议：先把 smoothing 置 0 确认跟笔，再慢慢加到刚能接受抖。
3. **算力延迟 ≠ 平滑延迟：** spacing 过密、大 tip 位图、每 dab 混色/倾斜动力学，会让引擎追不上手——这是渲染 backlog，不是「故意」的稳定。
4. **预测笔画的坑：** Pointer Events / UIKit 的 predicted 点适合画**可丢弃预览**；**禁止**喂进有状态 dab 引擎（libmypaint / hokusai 会推进 spacing 欠账、smudge 桶、随机态）。Ariandel 明确选择「付真实延迟、不用 predicted」；CSP 4.2+ 用「stroke preview」做预测展示，且在稳定/大笔刷时关掉——说明业界也把预测当**视觉补丁**，不是引擎真相。

**手感好的产品形态：**

- 输入：高采样 + coalesced 批量；时间戳尽量用驱动时间（Krita 有 tablet driver stamps for brush speed）。
- 渲染：笔画算在 Worker / 非 UI 线程；UI 只贴缓冲。
- 可选：预测只画 overlay，真实采样到达后整段替换，且**不**推进正式 brush state。

### 2.2 B. 压力可信（pressure → size / opacity / flow）

**用户要：** 轻→细/淡、重→粗/浓，和真实笔触预期一致；中文安卓社区对「没有真压感、用速度装压感」极敏感。

**为什么：**

- 压力是独立传感器通道；用速度模拟会让慢画粗、快画细（或反过来），和「按下去」的肌肉记忆冲突。画世界 vs Painter 测评里，原生压感被当成分水岭。
- 压力曲线要铺满手的可用行程：太陡则抖手被放大成粗细噪声；太平则「不吃压」。应用级曲线 + 笔刷级 dynamics 两层都要可调（herar.at）。
- Procreate StreamLine 的 **Pressure** 滑条：抬高后压力**更慢**作用到笔画——这是「压力平滑」，不是关掉压感。用户要的是可控渐变，不是瞬时跳变。
- Krita 用户反馈：位置稳定和压力稳定绑在同一滑条时，收笔 taper 会「太 abrupt」——位置与压力 smoothing 宜分开（Lazy Nezumi 被当作理想参照）。

**手感好的产品形态：**

- 永远吃真 `pressure`（设备没有则明确降级，不要静默用速度冒充默认体验）。
- 笔刷预设用曲线表（MyPaint `.myb` 风格）：size/opacity/flow 各自对 pressure 的折线。
- 可选：独立的 pressure smoothing，与位置稳定解耦。

### 2.3 C. 起收尖灭（taper）

**用户要：** 落笔、抬笔有自然尖；尤其电容笔抬笔太快时压力采样来不及变细。

**为什么：**

- 真实笔抬离瞬间压力常直接掉到 0，数字笔若只按最后几个样本，收笔会「方切」。
- Procreate **Pressure Taper** 用算法在起/收人为拉长 tip（size / opacity / 是否再跟压力），就是补传感器与手速的缺口。
- 程序化引擎也可用 radius 随压力 + stroke 相位（开始/结束）调制；但若压力通道被平滑过狠，尖灭会显得钝或突然。

**手感好的产品形态：**

- 默认勾线笔：压力→半径增益明显（满压对齐 UI 标称直径，轻压明显变细——HCP 已有回归方向）。
- 可选笔刷级 start/end taper（不必全局硬开）。
- 压力平滑与 taper 联调：平滑过高会吃掉尖。

### 2.4 D. 稳定 vs 即时（stabilization tradeoff）

**用户要：** 勾线稳、上色跟手；同一产品里最好能按笔刷/全局切换算法强度。

**为什么不同算法「感觉」不同：**

| 手法 | 直觉 | 代价 |
|---|---|---|
| **移动平均 / Stabilization**（Procreate Stabilization、PS Smoothing） | 线被拉向近期轨迹中心，抖被抹平 | 拖尾；拐角变钝；收笔常要「追上」 |
| **StreamLine 类** | 抑抖但保留意图拐弯（书法/勾线友好） | 仍有跟踪滞后；压力也可被一并拉长 |
| **Motion Filtering**（Procreate） | 删极值抖动而非平均，线更直 | 容易过直；靠 Expression 把「性格」加回 |
| **质量/惯性模型**（Krita Dynamic Brush：Mass/Drag；Google ink-stroke-modeler） | 像有质量的笔尖被拽着走，平滑且可预测 | 默认参数不对会「绳子感」；模型滞后需预测补偿（ink-stroke-modeler） |
| **CSP Stabilization + stroke preview** | 稳线； lag 大时用预览骗眼睛 | 预览手感 ≠ 最终；大稳定/大笔刷时预览关闭 |

社区反复出现的结论：**默认稳定器很难「一个滑条讨好所有人」**；CSP 低数值就够用、Krita 同等感觉要更大 Distance 且易拖——算法与标定单位不同，不能照抄数字。

**手感好的产品形态：**

- 稳定默认偏低或按笔刷关；勾线预设可自带温和 StreamLine，上色预设接近 0。
- 位置稳定与压力稳定分开。
- 调参文档写清：先跟笔，再加稳。

### 2.5 E. 重笔刷仍可用（spacing / tip / dynamics cost）

**用户要：** 纹理笔、大尺寸、混色不把整支笔废掉。

**为什么（CSP / Krita / Adobe 社区高度一致）：**

- dab/stamp 模型：间距越窄 → 单位路径 stamp 次数越多 → CPU/GPU 越吃。CSP Gap、Krita Spacing、PS Spacing 被点名为卡顿第一旋钮。
- 大 tip 位图（1000²+）、Continuous Spraying、Running Color / 自动模糊强度、倾斜驱动尺寸等，会叠加成「红灯绿灯」式追赶。
- 引擎若绑在 CPU 单线程（CSP 用户吐槽），再强 GPU 也救不了大刷。

**手感好的产品形态：**

- 预设默认 spacing 留余量；压力/速度驱动 spacing 时**抬高最小值**，避免 0% 落到极窄 gap。
- 重效果笔刷单独家族，不强迫默认笔走最重路径。
- 大画布工作流：先低分辨率铺大色再升采样（社区实用建议，非引擎替代）。

## 3. 社区证据摘要

| 来源 | 信号 |
|---|---|
| **Procreate Handbook** | StreamLine / Stabilization / Motion Filtering + Expression；Pressure Taper 补 Apple Pencil 抬笔；稳定可全局或按笔刷 |
| **herar.at 校准文** | 「自然手感」不可当唯一目标；可观测：轻触窄痕、预览跟笔；smoothing 最后调；spacing/复杂度与平滑延迟要拆开 |
| **r/ClipStudio** | 压力本身不 lag；窄 Gap、倾斜尺寸、多动力学、大刷才 lag；CSP 偏 CPU |
| **CSP Tips / 官方 FAQ** | Gap、Continuous Spraying、Running Color、大 tip；4.2+ stroke preview 减「感觉上的」lag |
| **krita-artists** | Spacing/复杂 tip 是 lag 主因；默认 Stabilizer 常被嫌 jarring；Dynamic Brush（低 Mass/高 Drag）被夸更跟手；要位置/压力分滑条；MyPaint 笔刷在 Krita 里可极卡 |
| **Adobe 社区** | PS 高 Smoothing 拖尾明显；有人因此改 CSP「更实时」——引擎与默认平滑差一档就是「手感代差」 |
| **中文：画世界 / 平板社区** | 「卡一卡」、系统笔延迟、笔刷少；测评强调**原生压感 vs 速度模拟**；抖动修正开太高也会钝 |
| **Ariandel（libmypaint 宿主笔记）** | coalesced 要；predicted **不要**进有状态引擎 |
| **Kaelan Procreate-for-Web 研究** | stamp 过密 overdraw；预测宜低透明度预览再替换；连续积分等是另一条性能路线 |
| **google/ink-stroke-modeler** | 平滑必然滞后 → 用预测补视觉；设计偏向好看曲线而非绝对忠实输入（手写场景） |

## 4. 实现选型对照（为什么某做法「感觉对」）

```text
笔 / OS 驱动
  → 采样（Hz、pressure、tilt、timestamp）
  → 可选：位置/压力平滑（稳定轴 D）
  → 可选：预测 overlay（只显示，不进权威状态）
  → 笔刷动力学（pressure/speed/tilt → size/opacity/flow/spacing）
  → dab/stamp 或连续积分渲染
  → 图层像素（权威）
```

| 做法 | 改善的轴 | 风险 |
|---|---|---|
| 吃 coalesced / 高采样率 | A | 单帧工作量↑，需批量进引擎 |
| Worker 离 UI 线程画 | A、E | 输入队列与回贴时序要稳 |
| 真压力曲线 + `.myb` 动力学 | B、C | 曲线调错会「假钝」或「过敏」 |
| 低默认稳定 / 分笔刷稳定 | D | 勾线用户会要更高——用预设解决 |
| 抬高最小 spacing、轻量 tip | E | 过稀变点线——按笔刷标定 |
| 预测只 overlay | A（观感） | 喂进状态引擎 = 笔画漂移（严重） |
| 速度当压感 | （伪装 B） | 社区明确差评，勿作默认 |

## 5. HCP 对照与改动手感时的优先序

对照当前架构（`hcp-brush` + hokusai `.myb` + Session；Web Worker 会话）：

| 轴 | HCP 现状（调研时） | 改动手感时优先做 |
|---|---|---|
| A 跟笔 | 笔画进 core Session；宜保持离 UI 线程 | 确认壳层 coalesced/pointer 全采样进 `Sample`；测量端到端延迟；**预测勿进 hokusai 状态** |
| B 压力 | `Sample.pressure` + `.myb` 曲线；有宽度随压力回归 | **禁止**默认 `bVTy=0`/速度冒充；补 UI 压力曲线；速度预设保持显式「吃速度」 |
| C 尖灭 | 满压对齐标称直径方向已有 | 评估笔刷级 start/end taper；压力平滑若加，与 taper 联测 |
| D 稳定 | 无产品级 StreamLine/Stabilizer 暴露 | 先做**可选、默认偏低**的位置平滑；压力平滑另参数；勾线预设可略高 |
| E 重笔 | 程序化 dab，无大 tip；`.abcbru` 笔尖资产未闭环 | 引入 tip 时强制默认 spacing 安全下限；重笔刷分家族 |

与 [`brush-engine-improve.md`](./brush-engine-improve.md) 对齐：预设/笔尖资产、速度笔回归、倾斜说明、涂抹家族——都直接服务 B/C/E，不要只调 UI 文案。

**推荐改动顺序（其它对话可照抄）：**

1. 输入路径：采样完整、时间戳、压力真值、Worker 不堵。  
2. 默认笔：压力→尺寸/透明度可预期 + 安全 spacing。  
3. 可选稳定（位置/压力分离，默认低）。  
4. 再谈 tip 纹理、混色、涂抹等重效果。  
5. 最后才考虑预测 overlay（且永不进 brush state）。

## 6. 验收口径（别的对话可直接抄）

改手感必须能回答「哪一轴变好了」，建议固定小实验（同笔、同画布）：

1. **跟笔：** 平滑=最低；慢线 / 快线 / 急折；线是否贴笔尖（录屏 0.25× 看拖尾）。  
2. **压力：** 同一路径轻→重渐变；宽度/透明度是否单调可预期；对比「速度模拟」对照组应明显不同。  
3. **尖灭：** 短勾线抬笔；收笔是否自然变细而非方切。  
4. **稳定代价：** 只加位置稳定到「勾线可接受」；再测急折是否不可接受地拖。  
5. **重笔：** 大尺寸 + 原 spacing；再略增 spacing；卡顿应主要随 stamp 密度降，而不是「玄学」。

金标：像素或录屏；不依赖 inkmesh；不把「文案更顺口」当通过。

## 7. 参考链接

- Procreate Brush Studio Settings：https://help.procreate.com/procreate/handbook/brushes/brush-studio-settings  
- herar.at — brush engine dynamics calibration：https://herar.at/articles/digital-painting-software-brush-engine/  
- CSP stroke / Gap 手册、Tips「Fixing Brush Lag」、FAQ stroke preview / 性能  
- krita-artists：brush lag / Dynamic Brush / stabilizer threads  
- Ariandel — Coalesced Yes, Predicted No：https://www.creativeworksofknowledge.com/en/cwk-quests/ariandel-quest/from-pencil-to-paint/coalesced-yes-predicted-no/  
- Kaelan — Building Procreate for the Web：https://kaelan.fyi/research/procreate-web-architecture/  
- google/ink-stroke-modeler：https://github.com/google/ink-stroke-modeler  
- 中文测评示例：夜雨聆风「Painter vs 画世界Pro」（原生压感 vs 速度模拟）

---

**维护：** 手感结论变了就改本文；具体 backlog 仍写在 [`brush-engine-improve.md`](./brush-engine-improve.md)。
