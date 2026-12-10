# Agent 笔记 — hello_create_painter

> 这是 **Agent 的笔记本**，不是项目说明书。
> 只写**从代码里看不出来**的：为什么这么做、试过什么不行、坑在哪、下一步谁接。
> 由旧 `agent-collab.md` 升级于 2026-12-08 22:41 +0800。
> 最后更新：2026-12-10 21:45 +0800

## 上手（每次接手必读，≤40 行）

- **现在**：画板宿主已拆出工作区标记（`board/workspace-markup.ts`）和画布指针（`canvas/pointer-session.ts`）。行为未改：拖框缩放、折叠栏、手动浅色，以及视图保存、短捏合、长按吸管、多选拖图层。方针 v0.6：网页端正式站点 **https://hcp.potatoblock.top**（D13）
- **下一步**：D12：Web/桌面/移动同一 Rust 核心（Web=WASM）+ 同一 Pyawa 宿主
- **卡住**：inkmesh vendor 许可未澄清（见 brush-engine-ink/ATTRIBUTION.md）
- **别碰**：调试弹窗开关（2026-12-08）：顶部浮动的状态提示 `#statusText` 默认不显示。`util/debug.ts` 的 `isStatusDebugEnabled()` 以 `import.meta.env.DEV` 硬闸——**release 构建里编译成 `return !1`，弹窗不可能出现**；dev 下还需 `?debug=1`（记进 localStorage `hcp-status-debug`，`?debug=0` 清除）。**规矩：提交/推送前不要留 `?debug=1` 的调试态，也不要把调试弹窗改成常显**；**笔刷研究（2026-12-07）**：MyPaint **应用** GPL-2+ 勿抄；**libmypaint** ISC 可学/可嵌。与当前 ink（perfect-freehand 路径笔）范式不同（dab/压感映射）。日后第三引擎优先 [reearth/hokusai](https://github.com/reearth/hokusai)（Rust+WASM、`.myb`、MIT/Apache-2.0），**现在不集成**（避挡 P2）。
- **先看**：UI 一律读 `apps/app-web/src/vendor/ink-ui/ui-tokens.css`（v1.2 P0 已收敛，hex 只许在该文件）

## 活跃泳道

动手前扫表；路径被别的 `active` 泳道占着就先在表里协调，别静默覆盖。

| lane | 对话 / owner | owns | 状态 |
|------|---------------|------|------|
| docs | 本场 | docs/** | idle |
| gallery | 本场 | packages/gallery/**, apps/app-web/src/gallery-host.ts, crates/hcp-gallery, crates/hcp-file | active |
| board-web | 本场 | apps/app-web/**, packages/brush-*/** | active |
| research-brush | MyPaint笔刷引擎评估 | docs/agent/**（只记研究结论） | active |
| research-competitor | 竞品研究（本场） | `docs/agent/Competitor analysis/**` | active |

## 笔记

新的写最上面。一条 ≤6 行，只写这次**学到 / 决定 / 踩到**的。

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

### 2026-12-09 · audience · 无问卷条件下的取证

- **决定**：短期不发问卷（无分发条件）→ 改用行为痕迹（价目表/导出格式/界面截图/标签）+ 二手访谈语料；比例类结论一律不下。方案见 `docs/target-audience/08-validation-without-survey.md`。
- **坑**：问卷最不可靠的是「你属于哪类用户」——身份认同会污染答案；「小画师」自述也不能当年龄代理（见 07）。
- **补证**：动画从业者社区（r/ClipStudio）明确「工作流是 PS 或 CSP，不是 Procreate」，进一步支持「专业 ≠ iPad」。

### 2026-12-09 · audience · 动作 2+5 实测：平台机制就是人群筛子

- **学到**：约稿平台的分层是**写进规则**的，不是推测的——B站工房 **0 手续费 + 14 岁可入驻**（可见 ¥1–150）→ 画加 **个人 0% / 商业 4%+6%税 / 大额 25 元封顶**（首页橱窗中位 ≈¥300）→ 米画师 **5% 无上限 + 橱窗 ≥50 元下限**，且把「恶意低价」列为不正当竞争。**「5 元小画师」在米画师根本不存在，在小红书遍地都是。**
- **修正**：07 说「静动一体是唯一结构性差异」表述不准。**画世界Pro 已支持逐帧动画导出 GIF/MP4/序列帧 + PSD 读写**。差异必须缩到「**同一文档、同一套图层的时间轴编辑**」，而非「能不能导出动图」。
- **学到**：三款 App 的第一痛点全是**丢稿 / 打不开 / 黑屏 / 闪退**（画世界最高赞差评），不是笔刷不够；「云端草稿要会员」引发「学生党父母不可能给充会员」的原话。天生会画靠华为系统兜底但 **`.GOPAINT` 专有格式锁死 + 缺 CMYK + 无动画**。
- **机会位**：平台规则已在合同层管「商用/买断/修改轮次/过程节点」，但**画布文件本身不携带这些信息**（「买断」还有两种法律含义）。若 `.abccan` 内嵌授权 + 修改轮次 + 过程节点，对 C 格是差异。
- **落盘**：`docs/target-audience/09-platform-mechanics-and-app-reviews.md`；README 判断 5、07 §7/§8 已回链并修正。

### 2026-12-09 · audience · 绘圈「两群论」验证

- **学到**：B站/小红书/LOFTER/抖音 的样本会系统性高估「低龄 + 女性 + 学生 + 免费」；「小画师」是身份/价格词，不是年龄词，拿它当年龄代理会错。
- **修正**：iPad+Procreate 不是「专业/学院派」锚点。中国专业默认工具是 **PC + 数位板 + CSP/SAI/PS**；高中美术集训反而收手机、平板刷机、以纸面为主。
- **修正**：画世界Pro 有接稿用户（B站工房 30 天 82 单），不是玩具；天生会画是硬件捆绑的免费 app，人群由设备定义，不由水平定义。
- **结论**：不要「低端/高端」两级，改「产出目的 × 付费主体」四格：手机指绘 / 平板入门 / PC 数位板 / 专业工作室。首发主战场是 C 格。
- **落盘**：`docs/target-audience/07-huaquan-two-tier-verification.md`；README 判断 3 与 02 分层已回链。

### 2026-12-08 · ui · 调色板对齐 Krita + 粗细预览

- **改**：右栏与移动调色卡的前景/背景从「两方块 + 中间交换键」改为**叠放色块**（`color/color-pair-control.ts`，一份组件两处挂）；「模式」标签 + 下拉移到色块右侧同排，省掉一整行。
- **加**：`ui/brush-size-preview.ts` 移植 inkmesh `BrushSizeDockPreview`——白纸条里的空心圆随粗细变大（1–128 → 4–32px，sqrt 让细笔分得开），橡皮转虚线 + 红。右栏与移动卡各挂一份。
- **坑**：预览条对 fill / 渐变 / 吸管没意义，`hidden` 必须 `display:none`；`visibility:hidden` 会留下 48px 白条空位，滑块左边出现一截空槽。
- **坑**：白纸上画环要用新 token `--ui-ink`。`--ui-text` 在暗色是浅灰（#e8e8e8），白底上等于消失。
- **决定**：前后两层的分离环用 `outline: 2px var(--ui-panel)`，不要 `box-shadow: 0 0 0 2px`——P0 规则只允许三档阴影 token 与 accent 内描边。

### 2026-12-08 · audience · 受众分析落盘

- **决定**：受众/需求分析统一放 `docs/target-audience/`（README + 5 篇），与竞品分析（供给侧）分开；根 README 与本文件「专题」已链。
- **修正**：对话里的「业余 61% 销量」「91% 用平板」「Statcounter 65% iOS」是口径放大/错误；按出货量、销售额、用户比例、Web 流量四类分开。
- **结论**：首发 ICP = 独立动画/动态插画 + Krita/Aseprite/CSP 迁移者 + 教学/小工作室；绘圈最大盘不作首发。

### 2026-12-08 · ui · UI 规范 v1.2 的 P0 收敛

- **决定**：色值/字号/阴影/层级**只能**来自 `apps/app-web/src/vendor/ink-ui/ui-tokens.css`；其它 CSS 出现 hex 视为 bug（`rg '#[0-9a-fA-F]{3,8}' --glob '*.css'` 只应命中该文件）。旧 `--ws-*` 是指向 `--ui-*` 的别名，vendor 里还能读，但新代码别再用。
- **决定**：`--ui-panel` 从 #2b2b2b 降到 #232323、`--ui-panel-2` 从 #313131 降到 #2b2b2b；原来靠「面板/卡片」色差分层的地方于是更暗，靠 1px `--ui-line` 分隔，别再加大阴影补层次。
- **坑**：`.tool-rail-group-cell` 是「主按钮 + 13px 展开条」两层，总高 44 不等于命中区 44；改 `.tool-rail-group-main { min-height: var(--ui-hit-pointer) }`（触控上升 44）才是真的够点。
- **坑**：`document.addEventListener('keydown', onDocKey, true)` 是**捕获**阶段，输入框里 `stopPropagation` 拦不住；Escape 想「先取消重命名、不关菜单」必须在该监听里判断 `event.target instanceof HTMLInputElement`。
- **弃用**：`window.alert/confirm/prompt` 一律不再用 → `ui/feedback.ts`（toast）、`ui/confirm.ts`（alertdialog）、`ui/inline-edit.ts`（行内改名）。图库「新建文件夹 / 移动到…」两处已于 2026-12-10 改为 `ui/text-dialog.ts` + `ui/folder-dialog.ts`（共用 `ui/dialog.ts` 模态壳）。
- **验收**：`npm run build` + 桌面/390×844/图库三处截图；实测弹出层 z=5000、toast z=4000、图层次级菜单 z=2600（唯一例外：它要压在抽屉 2400 之上）。
- **决定**：本轮主题**锁暗色**。规范 §2.1 允许跟随系统，但浅色只是没上真机验过的结构块，`resolveTheme()` 因此只认「手动存过的选择」、否则一律 dark；P4 验完浅色再放回跟随系统。别看见 `[data-theme="light"]` 就以为浅色已可用。
- **坑**：vendor CSS 里还剩一堆 `z-index: 1..40`（色块叠放、画布内覆盖层）——那是**局部**层叠上下文，套页面级 `--ui-z-*` 会让小部件盖住整个 UI，别「顺手统一」。

### 2026-12-08 · migrate · 旧 Handoff

- **学到**：
  - 存档：`git show pre-gallery` / `git switch --detach pre-gallery`
  - 图库 SoT 方针：`docs/开发方针.md` §6；实现：`packages/gallery`、`gallery-host.ts`
  - 手测：`npm run dev` → 图库 → 新建/保存/回收站/最近
  - 图层面板（2026-12-07）：`brush-api` 扩 `deleteLayer/renameLayer/setLayerOpacity/setLayerLocked/moveLayer/mergeLayerDown/clearLayer`；ink 与 stub 均已实现；面板支持锁定、双击重命名、不透明度、上下移、向下合并（半透明层 alpha 折入笔画）、清空、删除
  - 画笔二级菜单（2026-12-07）：`apps/app-web/src/tools/`（`tool-set.ts` 分组+预设注册表、`tool-rail.ts` flyout、`tool-store.ts` localStorage `hcp-tool-variants-v1`）；`brush-api` 加 `BrushDynamics`/`BrushPreset`，ink 把 dynamics 写进 segment，stub 只吃 opacity；新增笔刷 = 往 `BRUSH_PRESETS` 或 `registerBrushPresets()` 加一条
  - 移动端图层抽屉（2026-12-07）：`layers/layer-panel.ts` 把图层面板抽成可多实例挂载的视图（桌面右栏 `#layerPanelPane` + 移动 `#mobileLayerPanelMount`，共享引擎快照）；`layers/layer-drawer.ts` 管单击临时展开 / 双击锁定（按钮右下锁标，`is-pinned`），选中图层时 `notifySelection()` 仅在未锁定时收起；两个移动浮窗（调色/图层）通过 `onOpenChange` 互斥；超 900px 自动重置状态
  - 图层二级菜单（2026-12-08，Sketchbook 式）：列表行只留概览缩略图 + 眼睛 + 锁定角标 + 名称/不透明度；再次点当前层概览弹出浮动次级菜单（重命名 / 上移 / 下移 / 向下合并 / 清空 / 删除 / 锁定 / 显隐 / 不透明度滑杆），Esc、点外部、再点概览、抽屉或调色浮窗打开时收起。缩略图走 `BrushEngine.layerThumbnail?(id,maxSize)`：ink 复用 `DrawingBoard.getLayerCacheCanvas()` 下采样，stub 把该层笔画按 doc→缩略图变换重绘（填充以纯色平涂近似）。手机端（<480px）菜单居中，桌面贴在面板左侧 10px；菜单节点挂在 `body`，故 `layer-drawer` 收起 / 面板隐藏时会主动 `closeDetail()`
  - 移动端调色浮窗（2026-12-07）：`color/mobile-palette.ts` 只管开合（点外部/Esc 收起）；板面在 `board-host.ts` 渲染 `#mobilePalette`（puck + sheet），含前景/背景、粗细（与右栏 `#brushSize` 双向同步）、取色模式、取色盘、最近色；`ColorPicker` 加 `compact` 选项，桌面右栏与浮窗共用 `ColorPairState`（`pickers[]` 同步颜色/模式）；样式仅 `@media (max-width:900px)` 生效，desktop 右栏不变
  - 下一场：完整 `.abccan`；或桌面壳 / 动图 P3
  - **UI 路线图（2026-12-08）**：`docs/ui-roadmap.md`——P0 token/三态/图标收敛 → P1 移动端拇指热区+手势+全屏 → P2 右栏上下文化/命令面板/径向盘 → P3 动图时间轴。未开工，按编号逐项做并回填本节。
  - **设计语言规范（2026-12-08，v1.2）**：`docs/web-ui-design-language.md`（原 `ui-design-language.md`，因只适配 Web 改名）——一套语义 token + Canvas/Gallery 两种表达密度；长按只作加速通道、秒数不作验收（改步数/层级/命中区）；Krita 式问题=样式不统一。改样式前先查它。§2.6 动效按 Apple WWDC18/23 补：连续性=位置+速度、可打断、可重定向、高频不加动效。v1.2 补：§2.1 浅色模式整套 token（accent 加深到 `#0a6ae0`、`--ui-line-control` 保 3:1）、§1.2 平台原生优先 + §2.8 Apple/Material/HM 映射表。硬结论：**SF Symbols 许可禁止用于网页**，图标只能三端统一 Material Symbols。
  - **apple-design-skill（2026-12-08）**：dickwu/apple-design-skill（MIT，6.9k★）只作**评审清单**参考，不整仓安装。取其 motion / feedback / undo-and-redo / going-full-screen / drag-and-drop 条目；其 Apple 平台惯例（tab bar、sheet、Liquid Glass）不适用于跨端绘画按密度设计的 HCP。
  - **竞品分析（2026-12-08）**：统一放 `docs/agent/Competitor analysis/`，规范见该目录 `README.md`（开头须有项目名/仓库/官网，长文须带目录）。共 8 份：`00-overview.md`（全景/四条规律/90 天表/监控）、`procraft.md`（**最强对手**，1435★/296 issue/近 5 版约 12 万下载）、`tooncraft.md`（动画向，82★ 但首 beta 2.3 万下载）、`darkly.md`（架构最同构，**AGPL 勿抄码**）、`lapiz.md`（`.lazuli` SQLite 增量格式可参考，GPL）、`lumina-drift.md`（能力警钟，9★）、`legacy-tools.md`（存量+协作+商业 24 项）。
  - **竞品核心发现（2026-12-08）**：ProCraft 与 ToonCraft 同属 `bearcraft-studios`，**同一 Rust 引擎 + wgpu + Kotlin Compose/egui 双壳**，即 HCP 方针 D12 的现成实现，但他们把**静图与动图拆成两个 App**——HCP 唯一结构性差异就是「同一份文档」。另：Rust 绘画圈已全部收敛到 **wgpu**（ProCraft/ToonCraft/Darkly/Lapiz），HCP 渲染栈选型应据此定案。

### 2026-12-08 · migrate · 迁移：项目背景（旧「当前焦点」余项）

- **学到**：
  - Web 图库 P2.5（OPFS TS 过渡）仍可用；回退 tag `pre-gallery`

### 2026-12-08 · migrate · 迁移：遗留问题（旧「阻塞 / 未决」余项）

- **坑**：
  - `.abccan` v0 仅合成图，未恢复笔画/图层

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
