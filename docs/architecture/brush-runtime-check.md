# 笔刷运行时检查

阶段 1 合入前没有留下 `main` 的像素基线，所以这里不能用「和旧截图逐像素相同」来证明没丢功能。下表只记录当前分支上能自动跑的结果，以及还要人手点的项。

自动检查：`npm run test:brush`（CI job `rust-brush`）。

> 2026-12-15 更新：Web 侧笔刷 Session 已移入 Dedicated Worker（`engine/paint-worker.ts` + `engine/paint-bridge.ts`），主线程只发采样与贴帧；下表「本期明确不做」相应改写。
>
> 2026-12-22 更新：Worker 画笔路径不再为送样和贴图各等一帧。空闲时立刻 `strokeBatch`，像素回到主线程后立刻按脏矩形 `putImageData`；同一时刻最多一批在途。主线程回退仍按帧合批。

## 已自动覆盖

| 项 | 结果 | 依据 |
|---|---|---|
| 五支预设笔迹不同 | PASS | `five_presets_leave_different_ink`（pen / pencil / marker / calligraphy / tilt）。**不含 `classic/speed`**，速度曲线目前无自动覆盖 |
| 压力改变宽度 | PASS | `pressure_changes_stroke_width` |
| 不透明度改变墨量 | PASS | `opacity_changes_ink_mass` |
| 软/硬橡皮改硬度 | PASS | `soft_eraser_lowers_hardness` |
| 橡皮能擦掉笔画 | PASS | `eraser_stroke_clears_painted_pixels` |
| 矩形 undo 往返 | PASS | `rectangle_undo_round_trips_one_region` |
| 草稿不含 undo | PASS | `draft_export_omits_undo` |
| v1/v2 整层 undo 仍能读 | PASS | `legacy` 导入测试（persist） |
| 蒙版笔画有脏区 | PASS | `mask_stroke_reports_dirty_rectangles` |
| 大画布落笔 undo 不是整帧 | PASS | `undo_step_covers_only_the_stroke_rectangle`、`large_canvas_brush_begin_and_undo` |

## 本期明确不做

| 项 | 结果 | 原因 |
|---|---|---|
| Dedicated Worker 持有 Session | ✅ 已做（2026-12-15） | `engine/paint-worker.ts` 持有 wasm Session，`paint-bridge.ts` 做单飞背压；主线程不再跑 `stroke_to` |
| 与重构前 `main` 的像素金标对照 | N/A | 阶段 1 之前没有拍基线 |
| libmypaint C 对照 | N/A | 计划写明不把 C 库链进 wasm / CI |
| 速度笔（`classic/speed`）回归 | 待补 | 见上表脚注 |

## 还要在页面上点

轨道文案已经写明吃什么输入（压力 / 速度 / 倾斜）。下面这些没有自动浏览器步骤，不能标 PASS：

- 填充、形状、渐变、取色器、选区、图层编组、混合模式、视图手势、图库打开旧 `.hcpcan`、延时摄影顺序
- 主线程长任务 < 16ms（没有性能采样）
- 跟笔延迟：默认笔、平滑 0，慢线 / 快线 / 急折时墨迹应尽快贴上笔尖；快画圆仍是曲线。平板上再对一次。

这些留在页面上核对。有一项和上表自动结果矛盾时，以页面为准并改测试。
