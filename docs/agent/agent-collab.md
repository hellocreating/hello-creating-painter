# Agent 笔记 — hello_create_painter

> 这是 **Agent 的笔记本**，不是项目说明书。
> 只写**从代码里看不出来**的：为什么这么做、试过什么不行、坑在哪、下一步谁接。
> 由旧 `agent-collab.md` 升级于 2026-12-08 22:41 +0800。
> 最后更新：2026-12-11 18:15 +0800

## 上手（每次接手必读，≤40 行）

- **现在**：切片 3 在分支 `cursor/rust-core-brush-and-tools`，未推送。视图的缩放、平移、旋转，以及画布适配舞台的框尺寸，都在 `hcp-document`；网页只写入宽高和 CSS transform。渐变还没做。跨夹封面仍默认 `false`。站点 **https://hcp.potatoblock.top**
- **下一步**：切片 4 才把核心笔画写进 `.abccan`，并让 ink 退出产品路径。渐变可另开一轮。不要建六个壳，不要翻译 vendor
- **卡住**：inkmesh vendor 许可未澄清（见 brush-engine-ink/ATTRIBUTION.md）
- **别碰**：调试弹窗开关（2026-12-08）：顶部浮动的状态提示 `#statusText` 默认不显示。`util/debug.ts` 的 `isStatusDebugEnabled()` 以 `import.meta.env.DEV` 硬闸——**release 构建里编译成 `return !1`，弹窗不可能出现**；dev 下还需 `?debug=1`（记进 localStorage `hcp-status-debug`，`?debug=0` 清除）。**规矩：提交/推送前不要留 `?debug=1` 的调试态，也不要把调试弹窗改成常显**；**笔刷研究（2026-12-07）**：MyPaint **应用** GPL-2+ 勿抄；**libmypaint** ISC 可学/可嵌。与当前 ink（perfect-freehand 路径笔）范式不同（dab/压感映射）。日后第三引擎优先 [reearth/hokusai](https://github.com/reearth/hokusai)（Rust+WASM、`.myb`、MIT/Apache-2.0），**现在不集成**（避挡 P2）。
- **先看**：UI 一律读 `apps/app-web/src/vendor/ink-ui/ui-tokens.css`（v1.2 P0 已收敛，hex 只许在该文件）。跨端复用先读 `docs/architecture/portable-core.md`

## 活跃泳道

动手前扫表；路径被别的 `active` 泳道占着就先在表里协调，别静默覆盖。

| lane | 对话 / owner | owns | 状态 |
|------|---------------|------|------|
| docs | 本场 | docs/** | idle |
| plan | HCP跨平台复用规范 | `docs/architecture/portable-core.md` | active |
| gallery | 本场 | packages/gallery/**, apps/app-web/src/gallery-host.ts, crates/hcp-gallery, crates/hcp-file | active |
| board-web | 本场 | apps/app-web/**, packages/brush-*/** | active |
| research-brush | MyPaint笔刷引擎评估 | docs/agent/**（只记研究结论） | active |
| research-competitor | 竞品研究（本场） | `docs/agent/Competitor analysis/**` | active |

## 笔记

新的写最上面。一条 ≤6 行，只写这次**学到 / 决定 / 踩到**的。

### 2026-12-11 · board-web · 切片 3 工具进 Rust

- **决定**：填充、直线、矩形、椭圆、吸管、组、蒙版、混合模式都写图层 RGBA，CPU 合成。渐变留着不做，也不去改 ink。
- **弃用**：用 Canvas `globalCompositeOperation` 当混合权威。
- **坑**：保存仍是整张合成图。分层笔画进 `.abccan` 仍是切片 4。

### 2026-12-11 · board-web · 切片 2 默认不再进 vendor

- **决定**：默认引擎 `core`。落笔、橡皮、图层和撤销只在 `hcp-document` / `hcp-brush`。壳贴合成帧。
- **弃用**：默认路径调用 DrawingBoard。ink 包留着，仅 `?engine=ink` 动态 import。
- **坑**：保存仍是整张合成图。旧 ink 笔画 JSON 不是这刀的跨端格式，重开不会还原分层笔画。

### 2026-12-11 · plan · 完全复用要脱离 Inkmesh

- **决定**：完全复用包含笔刷落笔和图层合成，输出 RGBA，七端同一份 Rust。壳只贴这块缓冲。
- **弃用**：把 ink vendor 译成 Rust，或让 Canvas 继续当像素权威。旧 ink 笔画不作为跨端格式。
- **下一步**：主对话只做切片 2（圆头笔、橡皮、撤销、网页改贴核心帧）。

### 2026-12-11 · gallery · 切片 1 规则进 Rust

- **决定**：索引命令和包字节表只在 `hcp-gallery` / `hcp-file`。`hcp-wasm` 与 `hcp-ffi` 转发同一批函数。时间、id、OPFS 复制仍在网页。`makeThumbBlob` 留在 `apps/app-web`，因为要用 canvas。
- **坑**：`npm run dev` / `build` 要先编 `wasm32` 再跑 `wasm-bindgen`（本机没有 wasm-pack）。产物在 `packages/gallery/src/wasm/`，不进 git。
- **弃用**：在领域类型上写 `#[wasm_bindgen]`，或用 Android target 代替 `aarch64-unknown-linux-ohos`。

### 2026-12-11 · plan · 七端链接同一份库

- **决定**：复用的是领域 crate。网页只走 `hcp-wasm`；Win / macOS / Linux / iOS / Android / 鸿蒙只走 `hcp-ffi` 的 C ABI。鸿蒙目标是 `aarch64-unknown-linux-ohos`，不是 Android。
- **弃用**：把 wasm-bindgen 写在领域类型上，或只在 wasm32 上 check 就算能跨端。
- **改了**：`docs/architecture/portable-core.md` §5 与文末提示词

### 2026-12-10 · board · 宿主拆标记与指针

- **决定**：只从 `board-host.ts` 搬两块。标记在 `board/workspace-markup.ts`，不持有状态。指针（拖框、平移、长按吸管、起笔）在 `canvas/pointer-session.ts`，经一次依赖告诉宿主「视图结束 / 笔画结束」。
- **不做**：快捷键、图层、取色、ink 引擎、图层条继续留在原处。再拆只会变成一串回调。

### 2026-12-10 · board · 拖框缩放 / 折叠栏 / 浅色

- **决定**：缩放拖框走 `fitRect`，保留当前旋转，按旋转后的外接框适配并居中。小于约 8px 仍是原来的点击放大。Alt / 右键不进入拖框。
- **决定**：折叠只记静图（`hcp-studio-still`）。窄屏（≤900px）右栏继续由媒体查询隐藏。窄屏的列规则必须和桌面三列规则同特异性，否则收起左栏时隐藏的右栏仍占 280px。收起后走已有的 `resizeToStage` + `refreshBase`。
- **决定**：浅色是手动开关（`hcp-theme`），不跟随系统。token 本来就有；白纸边缘在浅色下加 `1px --ui-line-strong`，否则会融进灰舞台。

### 2026-12-10 · board · 视图 / 短捏合 / 长按吸管 / 多选拖

- **决定**：视图是壳的状态，引擎只原样带过 `DocumentSnapshot.view`；打开时先 `fit()` 再 `restore`，否则 fitScale 还是 0。手势结束才 `autosave.schedule()`，初次 fit 不记脏。
- **坑**：`setPointerCapture` 在合成指针上会抛，必须吞掉，否则长按分支根本走不到。松手若不回到画布，窗口上还要收一次 pointerup，不然引擎会停在吸管。`discard()` 要作废进行中的 draft 写入，不然手动保存后草稿会复活并挡住打开。短于 280ms 的双指平移不能当捏合，否则会把刚平移的视图 fit 掉。
- **决定**：多选拖只移动「祖先没被选中」的层，序号按移走之后的兄弟计；一次 `recordStructure()`。落回原位不产生撤销步。

### 2026-12-10 · gallery · 跨夹封面（内置，默认关）

- **决定**：跨夹取封面用单一开关 `ALLOW_CROSS_FOLDER_COVER`（`packages/gallery/src/features.ts`，默认 `false`）。库的 `setFolderCover` / `folderCover` / `listCoverCandidates` / `moveDocuments` 与图库 `openCoverFlow` 都读它——翻 true 即全库可选 + 移动不清封面；别再加第二处开关。
- **决定**：关着时 `folderCover()` 仍校验「文档必须在本夹」，防止曾经开过跨夹留下的脏 id 继续画在芯片上。
- **启用清单**：只改那一个 `false → true`，重建 web；UI 文案 / 文件夹小字 / toast 会跟着分支走。

### 2026-12-10 · gallery · 文件夹封面（Sketchbook 式）

- **决定**：封面只是索引字段 `GalleryFolder.coverDocId`（指向一个活文档），不复制像素——缩略图已随 `.abccan` 存在；`library.folderCover()` 读时自校验。
- **决定**：封面必须自动失效，否则会出现「指向已删作品」的脏引用。`moveToTrash` / `deleteForever` 一律 `forgetCover`；`moveDocuments` 仅在同夹模式下 forget（跨夹开着时移动要保留封面）。
- **坑**：长按后浏览器仍会补发一次 click，等于「设封面时顺便切换了文件夹」。`suppressFolderClick` 吞掉那一次，并加 1.5s 兜底复位（否则无 click 时下一次点夹子被误吞）。
- **坑**：封面缩略图 URL 属于 chip 自身，`refresh()` 的缩略图 map 不含它；单独 `coverUrls` 并在每次 `renderFolders()` 开头 revoke，否则反复刷新会漏 object URL。
- **坑**：封面弹窗的缩略图由 host 现取现 revoke（`finally`），不能塞进 `thumbUrls`，否则弹窗关闭后仍被 map 持有。
- **决定**：封面选择网格用 `role=listbox` + 隐藏 radio 的语义，方向键可移选中、Enter 确认；视觉选中靠 `is-selected` 类（不依赖 `:has`，本仓 CSS 未用）。

### 2026-12-10 · gallery · 新建文件夹改用应用内对话框

- **决定**：`window.prompt` 在部分环境会被拦（webview / 连续弹窗被浏览器静音），点了等于没反应。图库两条 prompt 改走 `ui/dialog.ts`（统一 backdrop + 焦点陷阱 + Esc）→ `ui/text-dialog.ts`（新建文件夹，行内查重）与 `ui/folder-dialog.ts`（移动到…，单选列表 +「新建文件夹…」串联后自动移动）。
- **决定**：文件夹条末尾加「新建」胶囊（虚线描边），顶栏按钮保留；新建后自动选中新夹，避免「建了却看不见」。
- **坑**：错误提示 `<p role=alert>` 不能放进 `<label>`，否则会并入输入框的可访问名（快照里 textbox 从「文件夹名称」变成「请输入名称」）；label 只包字段名。
- **决定**：`confirm.ts` 同步改成 `openDialog()` 的薄封装，三处对话框共用一套焦点/关闭逻辑；改后回归了删层确认、草稿恢复提示与 Esc 取消。

### 2026-12-09 · board · 图层结构进撤销栈

- **决定**：撤销不再只认笔画。`ink-engine.ts` 用一条 `HistoryEntry[]`（stroke | structure）按时间排序；结构改动前 `recordStructure()` 拍 `StructuralSnapshot`（图层深拷贝、strokes 浅拷贝 + 并行 active 标记），撤销整份 `restoreStructure()`——删层/清空/合并都靠恢复快照，不写反向操作。
- **坑**：`mergeLayerDown` 原本**就地改**上层笔画的 `layer_id` / `segment.opacity`，而快照只存 stroke 引用 → 撤销后旧笔画已被污染。改成复制出新 stroke 对象，旧引用保持原样；以后任何会改 stroke 字段的操作都必须改成「复制」。
- **坑（测试）**：工具选择会持久化（`rememberEntry`）；用自动化点画布前先点「圆头笔」，否则上次停在油漆桶时一次 pointerdown 就整张填满前景色，看起来像渲染坏了。
- **坑（测试）**：`setPointerCapture` 对合成 PointerEvent 会抛；派发前先临时替换成空函数，否则 `beginStroke` 根本执行不到。
- **决定**：拖回原位不算撤销步（`layer-panel.ts` 的 `isCurrentSlot` 在提交前比较父级 + 兄弟序号），避免出现「点一次撤销什么也没变」。
- **边界**：结构快照重放后重做栈清空；`importSnapshot()`（打开作品 / 恢复草稿）仍整体清空历史。

### 2026-12-09 · board · 图层拖拽 / 右键菜单 / 桌面快捷键

- **决定**：拖拽不组合「reparent + 多次 moveLayer」，新增 `insertLayer(id, parentId, index)` 一次给绝对坐标（index 自下往上、按**去掉被拖层后**的兄弟列表算）。组合调用会在跨组时半途越界或翻序。
- **决定**：右键不另做一套菜单 DOM，直接复用「再次点概览」的浮动次级菜单，只把锚点换成光标（越界翻转）——命令增删永远只有一处，不会两边漂移。
- **坑**：`detailActions` 原来用**全局** index 判断「上移 / 向下合并」是否可用。嵌套层全局索引永远不是末位，且组在下方时合并按钮仍可点、点了引擎返回 false 像坏了。改按同父兄弟判断（组下方 → 合并置灰）。
- **坑**：拖拽只认 `pointerType === "mouse" | "pen"`。若让 touch 也能起拖，移动端图层抽屉就没法上下滚动（行占满宽度）。
- **坑**：落点不能取「指针下的行」——`view.id === 被拖层` 必须判空，否则拖到自己上方会出现「插到自己里面」的错觉；同理 `ancestorIds(parent)` 要拦组拖进自己子树。
- **坑**：`setPointerCapture` 在指针已结束/合成事件下会抛；包 try/catch，失败只丢「拖出面板仍跟踪」，不该中断拖拽。取消后的合成 click 用时间戳（300ms）屏蔽，别用布尔，否则拖到面板外松手会吞掉下一次正常点击。

### 2026-12-09 · board · 图层深度（组 / 混合 / 蒙版）

- **决定**：不改 `vendor/core/layer-compositor.js`（上游无 LICENSE，保持逐字节可对照）。混合模式在 `packages/brush-engine-ink/src/layer-blend.ts` 包一层 `_compositePaintLayer`，用 Proxy 把 vendor 硬写的 `source-over` 换成 `layer.blend`；蒙版 / 剪贴 / save-restore 仍走 vendor 原码。
- **坑**：`setActiveLayer` 原先只接受 paint 层，组永远选不中 → 「解散组 / 移入新组」全哑。组也必须可选中，绘制目标由 `drawLayerId` 落到组内顶层。
- **坑**：vendor 合成只按 `order` 排序、不认组边界，所以 `normalizeOrders()` 必须按树遍历发全局递增 order（组子层 < 组行），否则面板层级和画布叠放会错位。
- **坑**：`layer-panel` 的 `revealActive` 只能在选中 id 变化时跑；每次 render 都跑会让「含当前层的组」永远折不上。
- **决定**：蒙版通道靠 vendor 的 alpha 语义——画笔颜色强制黑＝隐藏，橡皮显白＝恢复；油漆桶 / 渐变没有蒙版语义，选它们时 host 主动退出蒙版模式（`applyEntry` 里判断）。
- **决定**：stub 能力位 `groups/blend/masks=false`，UI 自动隐藏对应控件；它仍是扁平近似快照，在 stub 下保存会把组结构压平（只是换引擎验证用，不承诺保真）。

### 2026-12-09 · ui · 移动端 P1（左下撤销 / 手势 / 全屏）

- **决定**：触摸手势抽成 `canvas/touch-gestures.ts`（捕获相、先于笔刷），board-host 只绑语义：两指撤销、三指重做、四指点按隐 UI。点按＝首指到末指 <300ms 且各指位移 <10px；捏合/拖动/扭转原样保留（3° 才转）。
- **坑**：`beginStroke` 原来立刻清 `redoStack`，导致「两指撤销 → 三指重做」必失败——手势第一根手指总会先起一笔再被取消。已改为 `endStroke`（真提交）与 `commitInstantSegment` 时清空；ink / stub 同改。别把清空挪回 begin。
- **坑**：`data-ui-hidden` 只做淡出不够，`#collabWorkspace` 必须把网格列压到 0，画布才拿到整宽；切换后要 `resizeToStage + refreshBase`，否则仍按旧 fit 居中。
- **环境**：本机 Vite 不监视文件改动（改了代码仍出旧模块），每次改完必须**重启 dev server**；且 sandbox 内 `lsof`/`kill` 看不到宿主端口，需 `required_permissions:["all"]` 才能杀干净。

### 2026-12-09 · persist · `.abccan` v1 + 自动保存草稿 + `.abcbru`

- **决定**：文档序列化契约放 `brush-api`（`DocumentSnapshot`，`strokes` 故意是 `unknown[]`，引擎自解），文件格式放 `packages/gallery/src/abccan-v1.ts`；gallery 不 import 引擎，只做结构兼容。
- **决定**：v1 的 `layers/{id}.png` 是 **≤768px 预览**，不是真相来源（笔画才是）；导出全尺寸会随层数翻倍包体，图库缩略图也用不上。
- **决定**：自动保存草稿写 `drafts/{docId}/`，**绝不**写进作品包——quota 失败也不能弄坏用户已保存的文件；`isDrawing` 只认进行中的笔画，别把 `stage.dataset.tool`（抓手/缩放）算进去，否则永远不保存。
- **坑**：旧 `relocatePackage()` 用 v0 读再写，会把 v1 的 `layers/` 丢光；已改成目录递归复制（`FileSystemDirectoryHandle.entries()` 需局部声明异步迭代类型，DOM lib 默认没有）。
- **坑**：`CompressionStream` 浏览器原生可用，无需依赖；读端按 manifest 的 `documentFile` 决定是否 gunzip，旧明文包仍能读。
- **坑**：`.abcbru` 导入后 `tool-rail` 不会自动重排；`ToolRailHandle.refresh()` 重建 innerHTML，再 `syncActive()` 恢复高亮。

### 2026-12-09 · ui · 画布视图（缩放 / 平移 / 旋转 + 笔刷光标）

- **决定**：视口独立成层 `apps/app-web/src/canvas/viewport.ts`；`scale` 是**绝对** CSS px / 文档 px（100% = 1）。只写 `#canvasStageSurface` 的 CSS transform，背存储、图层缓存、导出都不动；放大是位图上采样（已确认接受）。
- **决定**：指针逆映射 =「舞台中心 → 减 pan → 逆旋转 → 除 scale」，不用 `getBoundingClientRect()` 归一化；实测旋转 20° + 122% 时落笔点与浏览器矩阵算出的位置差 < 0.001 归一化（≈1px）。
- **坑**：transform 的 scale 必须写 `scale / fitScale`（`surface.offsetWidth / canvas.width`），直接写绝对 `scale` 会把引擎的适配尺寸再乘一遍。
- **坑**：缩放徽标原样式是 `pointer-events: none`，双击适配收不到事件；已改 `auto`（只占左上角一小块）。
- **决定**：旋转只给双指，且累计扭转 > 3° 才启用——否则双指平移会被角度抖动慢慢转歪；桌面暂不提供旋转快捷键。
- **坑**：`setPointerCapture()` 遇到合成指针会抛 `NotFoundError`；自动化测试先把它换成空函数再派发 PointerEvent。

### 2026-12-09 · audience · 受众结论已落盘

- **决定**：不发问卷；比例类结论不下。差异是「同一文档、同一套图层的时间轴」，不是「能不能导出动图」（画世界 Pro 已能导出 GIF/MP4）。
- **决定**：不要低端/高端两级。首发是 PC + 数位板那一格，不是 iPad。细节在 `docs/target-audience/`。

### 2026-12-08 · ui · 调色板对齐 Krita + 粗细预览

- **改**：右栏与移动调色卡的前景/背景从「两方块 + 中间交换键」改为**叠放色块**（`color/color-pair-control.ts`，一份组件两处挂）；「模式」标签 + 下拉移到色块右侧同排，省掉一整行。
- **加**：`ui/brush-size-preview.ts` 移植 inkmesh `BrushSizeDockPreview`——白纸条里的空心圆随粗细变大（1–128 → 4–32px，sqrt 让细笔分得开），橡皮转虚线 + 红。右栏与移动卡各挂一份。
- **坑**：预览条对 fill / 渐变 / 吸管没意义，`hidden` 必须 `display:none`；`visibility:hidden` 会留下 48px 白条空位，滑块左边出现一截空槽。
- **坑**：白纸上画环要用新 token `--ui-ink`。`--ui-text` 在暗色是浅灰（#e8e8e8），白底上等于消失。
- **决定**：前后两层的分离环用 `outline: 2px var(--ui-panel)`，不要 `box-shadow: 0 0 0 2px`——P0 规则只允许三档阴影 token 与 accent 内描边。

### 2026-12-08 · ui · UI 规范 v1.2 的 P0 收敛

- **决定**：色值/字号/阴影/层级**只能**来自 `apps/app-web/src/vendor/ink-ui/ui-tokens.css`；其它 CSS 出现 hex 视为 bug（`rg '#[0-9a-fA-F]{3,8}' --glob '*.css'` 只应命中该文件）。旧 `--ws-*` 是指向 `--ui-*` 的别名，vendor 里还能读，但新代码别再用。
- **决定**：`--ui-panel` 从 #2b2b2b 降到 #232323、`--ui-panel-2` 从 #313131 降到 #2b2b2b；原来靠「面板/卡片」色差分层的地方于是更暗，靠 1px `--ui-line` 分隔，别再加大阴影补层次。
- **坑**：`.tool-rail-group-cell` 是「主按钮 + 13px 展开条」两层，总高 44 不等于命中区 44；改 `.tool-rail-group-main { min-height: var(--ui-hit-pointer) }`（触控上升 44）才是真的够点。
- **坑**：`document.addEventListener('keydown', onDocKey, true)` 是**捕获**阶段，输入框里 `stopPropagation` 拦不住；Escape 想「先取消重命名、不关菜单」必须在该监听里判断 `event.target instanceof HTMLInputElement`。
- **弃用**：`window.alert/confirm/prompt` 一律不再用 → `ui/feedback.ts`（toast）、`ui/confirm.ts`（alertdialog）、`ui/inline-edit.ts`（行内改名）。图库「新建文件夹 / 移动到…」两处已于 2026-12-10 改为 `ui/text-dialog.ts` + `ui/folder-dialog.ts`（共用 `ui/dialog.ts` 模态壳）。
- **验收**：`npm run build` + 桌面/390×844/图库三处截图；实测弹出层 z=5000、toast z=4000、图层次级菜单 z=2600（唯一例外：它要压在抽屉 2400 之上）。
- **决定**：本轮主题**锁暗色**。规范 §2.1 允许跟随系统，但浅色只是没上真机验过的结构块，`resolveTheme()` 因此只认「手动存过的选择」、否则一律 dark；P4 验完浅色再放回跟随系统。别看见 `[data-theme="light"]` 就以为浅色已可用。
- **坑**：vendor CSS 里还剩一堆 `z-index: 1..40`（色块叠放、画布内覆盖层）——那是**局部**层叠上下文，套页面级 `--ui-z-*` 会让小部件盖住整个 UI，别「顺手统一」。

### 2026-12-08 · migrate · 旧 handoff 只留会改决定的

- **回退**：图库实现前是 tag `pre-gallery`。
- **坑**：`.abccan` v0 只有合成图，打开后没有笔画和图层。
- **弃用**：不要把 dickwu/apple-design-skill 整仓装进来；只拿它当评审清单。图标禁止用 SF Symbols。
- **已在文档里**：UI 路线与 token 见 `docs/ui-roadmap.md`、`docs/web-ui-design-language.md`；竞品结论见 `## 已定结论` C1–C5。

## 踩坑清单

跨笔记沉淀。同一个坑踩第二次，就该进这张表。

| 坑 | 为什么 | 正确做法 |
|----|--------|----------|

## 别再试

- （暂无记录）

## 已定结论

仍生效、反复验证过的才写（≤8 行）。更长历史 → `docs/agent/decisions.md`。

| ID | 日期 | 结论 | 相关文件 |
|----|------|------|----------|
| D12 | 2026-12-07 | Web/桌面/移动同一 Rust 核心（Web=WASM）+ 同一 Pyawa 宿主 | `docs/开发方针.md` §3.1/§8.0 |
| D10/D11 | 2026-12-07 | 图库以 Library Root 为主；移动沙箱 / 桌面可换根 | `docs/开发方针.md` §6 |
| C1 | 2026-12-08 | 竞品判断：Lumina 非当前威胁；主对手 ProCraft/ToonCraft/Krita；不打功能清单战 | `docs/agent/Competitor analysis/00-overview.md` |
| C2 | 2026-12-08 | 竞品分析统一落 `docs/agent/Competitor analysis/`；每份须含项目名/仓库/官网表头，长文须带目录 | `docs/agent/Competitor analysis/README.md` |
| C3 | 2026-12-08 | 竞品赛道已定：像素画/生产动画/协作/Android-Procreate 四个赛道不要碰；HCP 切「静动一体 + 跨端同核 + 离线开放 + 中文友好」交集 | `docs/agent/Competitor analysis/00-overview.md` §4 |
| C4 | 2026-12-08 | 渲染栈以 **wgpu** 为默认候选（ProCraft/ToonCraft/Darkly/Lapiz 四家同选）；`.abccan` v1 必须做增量保存+崩溃恢复（参考 Lapiz `.lazuli`） | `docs/agent/Competitor analysis/lapiz.md` §3.1 |
| C5 | 2026-12-08 | HCP 核心许可证选 **MIT / Apache-2.0**，避开 AGPL/GPL 传染（Darkly AGPL、Lapiz/Drawpile GPL 已限制其生态） | `docs/agent/Competitor analysis/darkly.md` §5 |

## 专题

| 文档 | 用途 |
|------|------|
| `docs/target-audience/README.md` | 受众分层、需求/痛点、画像与验证计划（2026-12-08） |

## 决策索引

- `docs/开发方针.md` §12（D1–D13）
- 画板+图库验收：`docs/mvp-board.md`
- 竞品判断与 90 天优先项：`docs/agent/Competitor analysis/00-overview.md` §4/§5
