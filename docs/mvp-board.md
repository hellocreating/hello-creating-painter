<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

# Web 静图画板 + 图库 MVP — 跑法与验收

对应方针阶段：**P0 → P1**（画板）与 **P2 / P2.5**（图库最小→完整）。当前 Web 画板/图库已迁到**同一 Rust 核心（WASM）**：文档、图库索引、`.hcpcan` 编解码都在 Rust；壳只负责界面与系统对话。插件（Pyawa 宿主）尚未接。本阶段不做动图、桌面壳、Pyawa 闭环。

存盘口径（2026-12-14 起）：默认保存/导出是 **`.hcpcan`**（`manifest.json` + `ops.jsonl` + `document.hcpd`）；`.abccan` 只读旧文件、迁移后删除；`.psd` 仅导入导出互通。

## 启动

```bash
npm install
npm run dev
```

打开 `http://127.0.0.1:5173/`。

- 默认先进入 **图库页**（IndexedDB 库根；旧 OPFS 库在首次启动时一次性迁入）
- 画板引擎默认 **core**（`hcp-brush` + hokusai）；Stub：`?engine=stub`（或顶栏下拉；会保留 `?doc=`）
- 深链打开作品：`?doc=<documentId>`

Rust 骨架检查（可选）：`npm run check:rust` / `cargo check --workspace`。

回退点（图库实现前存档）：`git switch --detach pre-gallery`

## 验收清单

### 画板（P1）

1. 空白画布可用鼠标绘制；有压感笔时 Pointer Events 压感透传。
2. 工具轨：画笔组（圆头笔 / 铅笔 / 马克笔 / 毛笔 / 速度笔 / 倾斜笔，按钮底部小三角展开）、橡皮（硬 / 软）、填充组（油漆桶 / 线性渐变）、吸管、直线、形状组（矩形 / 圆形）；调色盘（HSV/色轮/RGB/HSL、前景/背景、最近色、右键轮盘按组当前笔刷显示）。每支画笔对应一支引擎 `.myb` 预设（`presetId`），换笔即换引擎预设，不再有 UI 侧 shaping 假参数。标签会写明「吃压力 / 吃速度 / 吃倾斜」，与 `crates/hcp-brush/src/presets.rs` 的 `preset_eats()` 一致。喷笔 / 光晕暂缺对应 `.myb`，等预设文件落地后再上轨。
   - 前景/背景是一枚**叠放圆角色块**（`color/ColorPairSwatches.vue`，右栏与移动卡共用）：前块＝当前编辑槽，后块错位露出；点后块把该色换到前面并选中；「模式」下拉与色块同排。
   - 笔刷库顶栏参数按钮（叉号左侧）的第一版范围：[`architecture/brush-params-panel.md`](./architecture/brush-params-panel.md)。
   - 油漆桶和魔棒共用容差条。电脑端这条在画布中线上方居中，折叠按钮单独留在画布右上角；窄窗口仍贴在调色浮窗旁。数值右侧的图标在**当前图层采样**（水滴下一层）和**全部图层采样**（水滴下两层）之间切换，默认当前图层。
   - 矩形 / 圆形的「矩形 / 圆形填充」和选区条放在画布右上角，不放在右侧调色栏。
   - 选区工具：框选 / 套索 / 魔棒生成 A8 mask；套索是真实多边形与自由手形，不退回包围盒。蚂蚁轮廓从 mask 派生，所以魔棒、反选、Alpha 选区、组合选区和重开工程后也显示真实形状。选区工具条提供新选区 / 加选 / 减选 / 交集与全选；`Shift` / `Alt` / `Shift+Alt` 临时覆盖模式；`⌘/Ctrl+A` 全选、`⌘/Ctrl+D` 取消、`⌘/Ctrl+Shift+I` 反选、`Esc` 取消。选区变化可撤销 / 重做并随工程保存；移动选区内容、复制剪切粘贴、羽化 / 扩展 / 收缩不在本阶段。
   - 粗细行左侧是**直径预览**（`ui/brush-size-preview.ts`，移植 inkmesh）：白纸条内空心圆随粗细缩放，橡皮转虚线；填充/渐变/吸管不显示该条。
   - 粗细和不透明度：桌面 dock 在顶栏下方有一条横条，默认显示粗细和不透明度，末端菜单可改成 0、1 或 2 条，选择记在本机（`hcp-so-bars`）。手机和平板用两颗按钮：按住上下拖实时改值，轻点弹出精确滑条。`[` `]` 仍改粗细。填充、渐变、吸管、抓手、缩放和选区时这两项不可用；画笔、橡皮和形状仍可调。
   - 手机、平板，以及窄于等于 900px 的电脑窗口（`data-chrome="float"`）右栏隐藏，改用画布右上角合集下方的 Sketchbook 式浮窗：调色按钮（前景/背景分色块、圆角）默认折叠，点开向下弹出调色卡（前景/背景、取色模式、取色盘、粗细预览、最近色）；点画布或 Esc 收起。调色卡与图层抽屉都是半透明玻璃底（`backdrop-filter: blur(12px)`），高度不超过屏幕 55%。
3. 图层（Sketchbook 式两级）：列表行只放**概览**（实时缩略图）、显隐眼睛、锁定角标、名称与不透明度百分比；绘画层在属性齿轮左边有**锁定透明度**按钮（棋盘图标，按下后只改已有像素的颜色，透明处仍保持透明）。点行＝选中该层，再次点当前层的概览＝弹出浮动**次级菜单**（重命名、上移／下移、向下合并、多选时的合并选中图层、清空、删除、锁定、显隐、不透明度滑杆）；Esc／点外部／再点概览收起。桌面端这次级菜单贴在右侧栏左侧并留一点空隙，上边对齐该图层；若底边会超出窗口，则上移到整窗可见并贴近底边。缩略图由引擎 `layerThumbnail()` 提供（core 从 wasm 取图层像素降采样，stub 直接按草图重绘）。
   - 图层组：列表「新建组」，次级菜单「移入新组 / 移出组 / 解散组」；组行带折叠箭头，子层按 `--layer-depth` 缩进；组显隐沿父链继承（组隐藏＝子层不画）。组只做整理，不单独合成，故组行不显示不透明度、不参与向下合并。
   - 混合模式：次级菜单下拉，16 种混合模式（正常 / 正片叠底 / 滤色 / 叠加 / 变暗 / 变亮 / 颜色减淡 / 加深 / 强光 / 柔光 / 差值 / 排除 / 色相 / 饱和度 / 颜色 / 明度）；行上显示非「正常」的标签。合成在 `hcp-document`。
   - 图层蒙版：「加蒙版」建全白蒙版（全显），「画蒙版」把新笔画写进蒙版通道：画笔颜色固定为黑＝隐藏，橡皮＝显白恢复；编辑时画布右上出现「蒙版」角标、纸面描边变强调色，点角标退出；切到油漆桶 / 渐变会自动退出蒙版模式。缩略图仍显示图层像素（未乘蒙版）。
   - 引擎能力降级：`BrushCapabilities.groups / blend / masks` 为 false 时（stub），隐藏「新建组」、混合下拉与蒙版按钮，行仍正常显示。
   - 拖拽排序（桌面，鼠标 / 笔）：按住行上下拖动，可跨组移入 / 移出；蓝线＝落到该行上 / 下方，组行中段整行高亮＝落进组内（折叠的组也能收）；拖到列表空白下方＝回根层最底，拖到最上方＝根层最顶；拖近列表上下边缘自动滚动；Esc 取消。触屏不参与拖拽（保留抽屉滚动），仍用菜单的上移 / 下移。Shift+点击加减选中，拖动任一选中行时把「祖先未被选中的那些层」当成一块移动（`moveLayers`，一步撤销）；stub 没有该方法时不启用多选拖。删除仍只作用于当前活动层。「向下合并」也只合当前层；多选且选中的是同一组里连续的绘画层时，属性菜单在「向下合并」后提供「合并选中的图层」，一次撤销。
   - 右键菜单（桌面）：在任意图层行右键，直接在该行位置打开与「再次点概览」相同的浮动次级菜单，但定位在光标处（贴边自动翻转），右键同时选中该层；「向下合并」在下方是组或没有下层时置灰（引擎确实合不了）。
   - 手机和平板从右侧「图层」按钮打开抽屉：单击＝临时展开，点行选中后立即收起；点**概览**只切换当前层、不收起抽屉，便于再点一次展开次级菜单。双击按钮＝锁定常开（按钮右下角出现锁标），选中图层不再收起，直到再次单击/双击按钮关闭。
   - 图层抽屉与调色浮窗互斥，同一时间只展开一个；抽屉收起时浮动次级菜单一并关闭。
   - 顶部浮动的状态提示（`#statusText`，形如「引擎 core · 画笔 · 毛笔 · 压感 开」）**仅调试可见**：只在 dev server 且显式带 `?debug=1` 时生成；`vite build` 产物里该判断编译为 `false`，弹窗永远不出现。调试结束用 `?debug=0` 关掉。
4. 撤销 / 重做（按钮或 ⌘/Ctrl+Z、⇧⌘Z / Ctrl+Y）。
   - 笔画与图层结构共用一条时间轴，按发生顺序回退：结构操作（新建 / 删除 / 改名 / 排序 / 入组出组 / 不透明度 / 混合 / 锁定 / 显隐 / 蒙版开关 / 清空 / 合并）在改动前拍快照，撤销整份恢复，删除的层连同笔画原样回来；重做对称。
   - 拖拽落点与当前位置相同不记撤销步；结构撤销后重做栈清空（与笔画一致）。
   - 桌面快捷键在画板设置的「快捷键」页里改。每个操作两组，可绑单键、组合键、滚轮或鼠标左右键；每行可重置，页顶可全部重置，并能导入导出 JSON（`hcp-shortcuts`）。默认键位沿用原先的画板键，并与 Krita 对齐：`B` 画笔 / `E` 橡皮 / `G` 填充 / `I` 吸管 / `L` 直线 / `R` 矩形 / `O` 圆形 / `M` 矩形选区 / `V` 抓手 / `Z` 缩放；`[` `]` 缩 / 放笔刷；`X` 交换前景色与背景色；`⌘/Ctrl+S` 保存；`⇧⌘N` 新建图层、`⇧⌘E` 向下合并、`⇧⌘⌫` 删除图层；空格按住平移；右键呼出轮盘。输入框聚焦时不抢键（撤销 / 重做除外）。手机和平板没有这一页。
5. core ↔ stub 可切换（`?engine=stub`）。stub 仅用于验证换引擎：没有组 / 混合 / 蒙版（能力位为 false），且它的快照是扁平近似，切换后在 stub 下保存会把组结构压平。ink 引擎已于 2026-12-14 删除。
6. 无联网、无房间 UI。
7. 画布视图：滚轮 / 触控板以指针为锚缩放；空格按住或中键拖拽平移；工具轨「视图」组可切抓手 / 缩放。缩放工具左键拖出矩形后松手，把该区域适配进舞台（保留当前旋转）；拖得小于约 8px 仍按点击放大。Alt 或右键仍是点击缩小。缩放徽标显示百分比（双击适配）；画笔光标环直径随缩放与粗细变化。缩放、平移、旋转结束时写入作品与自动保存草稿（`view: { scale, panX, panY, rotation }`），再次打开按该视图恢复；旧包没有该字段则仍先适配。窗口尺寸变化不改已保存的绝对缩放。右栏可收成一条，选择记在本机（`hcp-studio-still`），收起后画布按新舞台尺寸重算适配。左侧工具轨保持展开。顶栏可在深色与浅色之间切换（`hcp-theme`），不跟随系统。
   - 触控：双指捏合缩放 + 拖动平移 + 扭转旋转（>3° 才转）；第二指落下时取消第一指笔画，不留残缺线。两指间距变化超过约 10px 且整段 <280ms 的捏合回到适配（覆盖这段里已经加上的缩放）；只平移不改间距则保留视图。位移 <10px 且 <300ms 仍是点按，不触发适配。
   - 画笔 / 橡皮 / 光晕 / 喷笔 / 直线 / 形状下，在画布上按住约 **1.5s** 且几乎不动会临时吸管取色（放大镜 + 十字准心 + 新旧色环），松手吸色并回到原工具、不留笔画；移动超过约 8px 按正常起笔。短点仍落一个点。左侧栏选中吸管时无需长按，按下即出放大镜、拖动预览、松手确认。填充、渐变、抓手、缩放不进入长按模式。
   - 缩放到 8x / 2% 时画布不会丢出舞台（pan 钳制），`0` 键恢复适配；保存 / 导出仍为完整文档尺寸。
   - 放大到 **400%** 及以上时，画布按文档像素画出分割线（参考 Krita 的像素网格）。线宽保持约 1 屏幕像素，只影响显示，不写进保存和导出。本画布最高 800%，所以起点低于 Krita 默认的 2400%。
8. 手机和平板拇指区与手势：顶栏不再放撤销 / 重做，改到画布左下（让开工具轨）的两颗 46px 按钮；两指点按＝撤销、三指点按＝重做、四指点按＝隐藏 / 显示界面；点按判定为首指到末指 <300ms 且各指位移 <10px，与捏合互斥。
   - 全屏（设置菜单里的「全屏」）：进入浏览器全屏，顶栏、左右栏和浮窗保持可见。再点「退出全屏」、Esc 或系统退出回到窗口。Chrome、Edge、Safari（含 iPad）、华为浏览器走 Fullscreen API，旧 Safari 走 webkit 前缀。iPhone 上的 Safari 不提供页面全屏，按钮不改变当前界面。四指点按只收起界面，不请求浏览器全屏；收起后左下角留「显示界面」角标。
   - 双指撤销后三指重做仍有效：取消的笔画不再清空重做栈。

### 图库（P2.5 Web）

1. 冷启动 → 图库页；IndexedDB 中有 `library.json`。
2. 新建文件夹（顶栏「新建文件夹」或文件夹条末尾「新建」）→ 应用内对话框输名 → `+` 新建画布先选尺寸（左侧分类、右侧方阵；自定义 / 动画等分类先留着）→ 绘制 → **保存** → 返回图库可见缩略图。
3. 再打开同一项 → **图层与笔画栈都在**（`.hcpcan`：`manifest.json` + `ops.jsonl` + `document.hcpd`，可继续逐层撤销）；旧 `.abccan` v0/v1 作品打开时提示并迁移。
4. 不点保存直接关标签 / 刷新 → 重开同一项 → 出现「发现未保存的修改」→ 恢复后内容完整；选择丢弃则草稿删除。
5. 多选 → 移入回收站 → 回收站可见 → 恢复（工程字节随键整体搬迁，不丢失）；可永久删除 / 清空回收站。
6. 最近打开有记录 → **清除最近** → 列表空但文件仍在。
7. 多选 → 移动到…（应用内文件夹列表；列表里可直接「新建文件夹…」再自动移入）；可「导入图片」另存入馆。
    - 长按文件夹胶囊（桌面右键亦可）→ 从该夹作品里选封面；封面缩略图显示在胶囊左侧，「移除封面」可清掉。封面作品被移出该夹 / 移入回收站 / 永久删除时，封面自动清空（`library.json` 的 `coverDocId` 随之删除）。跨夹取封面已内置但默认关闭：把 `packages/gallery/src/features.ts` 的 `ALLOW_CROSS_FOLDER_COVER` 改成 `true` 即可启用（列表变全库 + 文件夹小字；移动作品不再清封面，仅进回收站/永久删除才清）。
8. 右栏「导入笔刷 / 导出笔刷」：导出 `.abcbru` → 清 localStorage → 导入 → 预设出现在画笔 flyout 且刷新后仍在。
9. `npm run build -w @hcp/app-web` 与 `cargo check --workspace` 通过。

## UI

静图壳沿用 inkmesh 工作区视觉；图库为 Sketchbook 式文件夹条 + 网格 + 回收站，最近区参考 Krita 启动页。取色：`apps/app-web/src/color/`（`ColorPicker` 桌面右栏 + 移动浮窗共用 `ColorPairState`，浮窗开关在 `color/mobile-palette.ts`）。图层：`apps/app-web/src/layers/`（`layer-panel.ts` 视图：概览行 + 浮动次级菜单，桌面右栏与移动抽屉各挂一个实例；`layer-drawer.ts` 管单击/双击与锁定态；缩略图接口 `BrushEngine.layerThumbnail()` 在 `packages/brush-api`）。图库逻辑：`packages/gallery`（`@hcp/gallery`）。

**设计语言（v1.2 / P0，2026-12-08）**：唯一色值来源 `apps/app-web/src/vendor/ink-ui/ui-tokens.css`（`--ui-*`，含字号/图标/圆角/阴影/z/动效；`--ws-*` 只是别名）。主题与平台由 `src/platform.ts` 写到 `<html data-theme data-platform>`，`index.html` 静态声明防止首帧闪色。系统对话框已全部替换：`ui/feedback.ts`（toast，L1 自动消失 / L2 带原因）、`ui/dialog.ts`（模态壳：backdrop / 焦点陷阱 / Esc）、`ui/confirm.ts`（`alertdialog` 确认）、`ui/inline-edit.ts`（图层名与作品标题行内编辑）、`ui/text-dialog.ts`（新建文件夹）、`ui/folder-dialog.ts`（移动到…）。规范见 `docs/web-ui-design-language.md`。

## 目录

| 路径 | 职责 |
|------|------|
| `apps/app-web` | Vite 壳：图库 ↔ 画板 |
| `apps/app-web/src/gallery-host.ts` | 图库 UI |
| `apps/app-web/src/platform.ts` | `data-theme` / `data-platform` / `color-scheme` 引导 |
| `apps/app-web/src/ui/` | 自绘反馈层：toast、确认弹窗、行内编辑 |
| `apps/app-web/src/vendor/ink-ui/ui-tokens.css` | 语义 token（唯一色值来源） |
| `apps/app-web/src/tools/` | 工具轨分组 / 笔刷预设注册表 / flyout 控制器 / 选中持久化 |
| `packages/gallery` | IndexedDB 库根、索引、`.hcpcan` 读写（经 wasm）、`.abcbru` 笔刷包 |
| `packages/brush-api` | 笔刷接口（含 export/import composite 与可选的 document snapshot） |
| `packages/brush-engine-stub` | 调试用引擎实现（验证换引擎；无组/混合/蒙版） |
| `crates/hcp-brush` + `third_party/hokusai` | **产品笔刷**：`.myb` 预设、纯 Rust，wasm/FFI 共用 |
| `crates/hcp-gallery` / `hcp-file` | Rust 图库索引与格式编解码（`.hcpcan` / `.psd` / `.abcbru`），wasm 与 FFI 共用 |

## `.hcpcan` 格式

**当前口径（`crates/hcp-file/src/hcpcan.rs`）**：一个 zip，三份内容。

```text
{id}.hcpcan
  manifest.json     # format/version/documentId/canvas{width,height,background}/head/saved{rev,docSha256}
  ops.jsonl         # 只追加的操作日志；每行 {rev,parent,kind,timelapse,payload}
  document.hcpd     # 当前文档快照：HCPD v6 二进制（尺寸/纸色/稀疏图层 + 完整撤销/重做栈与版本游标）
```

- `document.hcpd` 由 `hcp-document` 的 `persist.rs` 编解码（魔数 `HCPD`）；PSD 导入导出也走这份快照来回转。保存和自动保存草稿都写完整撤销/重做栈，重开后可以一直撤回到打开时的画面。读入仍兼容 HCPD v1–v5。

- `ops.jsonl` 只追加：撤销/重做只改 `manifest.head`，已有行永不变。延时摄影按 `head` 回溯撤销栈，不另存帧。
- `kind` 目前是 `stroke` / `layer` / `checkpoint`；`checkpoint` 表示此刻 `document.hcpd` 有效，并记 `docSha256`。
- 存盘入口在 `packages/gallery/src/library.ts`：默认保存写 `.hcpcan`，并把 `document.hcpd` 换成核心快照；缩略图与视图元数据用独立键，不塞进 zip。
- **草稿**同样写 `.hcpcan`（只带 `document.hcpd`，无缩略图），放在独立键下，避免坏写入污染已保存文件。

**旧 `.abccan`**：只读。打开时迁移成 `.hcpcan` 后删除原件（代码里标了 `RELEASE: remove abccan auto-purge`，正式发布前摘掉这段清理逻辑）。

**`.psd`**：仅导入/导出互通；8 位 RGB，通道压缩 raw / RLE / ZIP，图层分开还原；不读 PSB、16 位、CMYK。

## 许可注意

`apps/app-web/src/vendor/ink-ui`（设计令牌与工作区视觉）来自 [baitang-bt/inkmesh](https://github.com/baitang-bt/inkmesh)；inkmesh 同为 baitang_bt 作品，相关文件随本仓按 MPL-2.0 发布。笔刷引擎包 `packages/brush-engine-ink` 已于 2026-12-14 删除，产品笔刷只走 `crates/hcp-brush`（hokusai，MIT/Apache-2.0）。

## 下一步

桌面/移动库根；动图 P3。`.hcpcan` 读写已在 `hcp-file`；下一步是把 `.abcbru` 升到 v2（带笔尖/纹理位图与 `.myb` 曲线），见文档仓格式规范。
