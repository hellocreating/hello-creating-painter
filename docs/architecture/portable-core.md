# HCP 跨平台代码复用规范

> **状态：** 执行规范。切片 1–2 已落地。完全复用还要切片 3–4。
> **上位文档：** [`docs/开发方针.md`](../开发方针.md) D6、D12。插件边界仍以 [`plugin-api.md`](plugin-api.md) 为准。
> **读者：** 主开发对话（改代码）、以后接各端壳的人。
> **复用的成品：** 同一份 Rust 库能编进并被链接到 **Web、Windows、macOS、Linux、iOS、Android、鸿蒙**。不是把现有 TypeScript 抽成共享包，也不是把 `apps/app-web` 拷到别的平台。
> **不复用的部分：** 平台单点适配器与壳容器（D6）。**原生端整个画布禁止依赖 Web**（输入、贴屏、笔刷全走原生 Surface + 原生 Rust 核心；仅 Web 站点走 Canvas + WASM）。非画布 UI（图库/设置/面板）可选复用 Web 或原生。**一切平台相关能力（文件系统、导入导出、贴屏、输入、生命周期）在 Rust 核心通过依赖倒置（DIP）单点适配**，鸿蒙独立出 `.hap`（不装 Android APK）。

---

## 0. 一页结论

1. **业务规则只有一份，放在 `crates/hcp-document`、`hcp-file`、`hcp-gallery`、`hcp-brush-api`、`hcp-input`。** 这些 crate 不引用 WASM、JNI、NAPI、DOM。七个平台编译的是同一份源码。
2. **对外只有两个薄入口，都只做转发：**
   - `hcp-ffi`：C ABI（`extern "C"`）。Windows、macOS、Linux、iOS、Android、鸿蒙链接它。
   - `hcp-wasm`：只给网页用的 wasm-bindgen。它调用领域 crate，不把 `#[wasm_bindgen]` 写进领域类型。
3. **完全复用的完成线：** 图库、文件字节、图层树、撤销、笔刷落笔和图层合成都在领域 crate 里。同一串指针在七个 target 上得到同一块 RGBA。壳只把这块缓冲贴上屏幕，并把系统指针送进核心。
4. **Inkmesh 已退出。** `packages/brush-engine-ink` 与 `vendor/` 已从仓库删除，`?engine=ink` 不再存在；笔刷只走纯 Rust（`hcp-brush` + hokusai `.myb`）。现有网页上的 ink 笔画格式不承诺能被新核心重放；旧包仍可按合成图打开。
5. **画布禁 Web + 平台能力依赖倒置（单点适配）。** 业务规则、图层、笔刷、格式、图库与**平台抽象端口（Trait）**全在 Rust 核心；非 Web 端画布禁止走 WebView/WASM，非画布 UI 可选复用 Web 或原生；新增平台只需在单一入口实现平台适配器，禁止到处散落 `if (isAndroid)` 式分散适配。

---

## 1. 什么算复用

| 算在这七个平台复用 | 不算 |
|--------------------|------|
| 领域 crate 在 §5 的每个 target 上 `cargo check` 通过，业务结果不因 target 改变 | 只在本机和 `wasm32` 上编过 |
| Win / Mac / Linux / iOS / Android / 鸿蒙链接同一个 `hcp-ffi` | 网页导出的 wasm-bindgen 类型被当成跨端 API |
| 鸿蒙链接 `*-linux-ohos` 的 `.so`，通过单一鸿蒙平台适配器接入，独立出 `.hap` | 把 Android APK 当成鸿蒙版 |
| 同一串 `PointerSample` 在七个 target 上得到同一块 RGBA | 像素仍由壳的 Canvas / WebView 合成，核心只存不透明 JSON |
| 原生端画布直连原生 Surface + Rust 核心；平台能力走 Rust 依赖倒置单点注入 | 在原生端用 WebView Canvas 画画，或在业务代码到处写 `if (isAndroid/isIOS)` 分散适配 |

---

## 2. 分层

```text
壳（原生端画布禁 Web；非画布 UI 可选 Web 或原生；每端仅一个单点平台适配器）
  Web（不变）  apps/app-web：Vue + TypeScript + DOM + IndexedDB + Canvas（唯一 Web 画布）
  Android      原生 SurfaceView/GLES/Vulkan 画布 + 单点 Android 适配器；非画布 UI 可选 Web 浮层或原生
  iOS          原生 CAMetalLayer 画布 + 单点 iOS 适配器；非画布 UI 可选 Web 浮层或原生
  鸿蒙         原生 XComponent 画布 + 单点鸿蒙适配器（独立 .hap，链接 *-unknown-linux-ohos .so）
  桌面三端     原生 DirectX/Metal/GL 画布 + 单点桌面适配器；非画布 UI 可选 Web 或原生
        │
        ▼
平台依赖倒置端口（hcp-platform-api：核心定义 Trait，平台单点注入实现）
  ByteStore         文件系统/字节存储（核心统一键编码，避免如 draft/{id} 与 draft/{id}/view 路径前缀碰撞）
  FileDialogPort    系统打开/另存为/分享
  SurfacePresenter  RGBA 脏区与视口矩阵贴屏
  InputSource       归一化高频指针/压感/倾斜事件流
  AppLifecyclePort  前后台草稿落盘、系统返回路由、安全区 insets
        │
        ▼
入口（不含业务规则）
  hcp-wasm     仅 wasm32。把字节和结构体转给领域 crate
  hcp-ffi      C ABI。cdylib + staticlib。不依赖 napi / jni / wasm-bindgen
        │
        ▼
领域（七端同一份）
  hcp-gallery    库索引
  hcp-file       .hcpcan / .psd（互通）/ .abcbru；.abccan 只读迁移
  hcp-document   图层树、RGBA 缓冲、撤销
  hcp-brush      纯 Rust 笔刷（hokusai + `.myb` dab → 图层 RGBA；形状/填充仍在本 crate）
  hcp-brush-api  笔刷契约
  hcp-input      指针与视图数学
```

领域 crate **禁止**：`std::fs`、`wasm-bindgen`、`web-sys`、`js-sys`、`jni`、`napi-ohos`、openssl、系统 zlib、DOM、`#[cfg(...)]` 改变业务结果。压缩用纯 Rust 后端（例如 flate2 的 `rust_backend`）。

`hcp-ffi` 只传递指针、长度、状态码和调用方提供的缓冲区。不把 Rust 的 `String`、`Vec` 或 trait 对象露出 C 边界。网页不走这层，避免 WASM 再包一层 C。

---

## 3. 所有权

| 今天在哪 | 迁完后谁拥有 | 壳留下什么 |
|----------|----------------|------------|
| `library.ts` 的夹、回收站、最近、封面是否失效 | `hcp-gallery` | 按相对路径读写字节 |
| `abcbru.ts` 的目录布局、gzip、字段（`.abccan` 只剩迁移读取） | `hcp-file` | 把编好的字节写入存储；PNG 预览由壳画好再交进去 |
| 图层树、蒙版、混合、撤销、笔画记录 | `hcp-document` | 无 |
| dab、橡皮、填充、形状、吸管、合成 | `hcp-brush`（hokusai + `.myb`，输出图层 RGBA） | 把核心返回的缓冲贴到窗口；Web 不再走 Emscripten libmypaint |
| `apps/app-web` 的面板、对话框、手势、主题 | 不进核心 | 各端自己的界面 |
| `brush-engine-ink` 与 vendor | **已删除**（2026-12-14）。笔刷只走 `hcp-brush` + hokusai | 仓库里不再有第二套图层或像素规则 |

`ALLOW_CROSS_FOLDER_COVER` 仍是产品上的唯一开关，默认 `false`，只放在 `packages/gallery/src/features.ts`。Rust 函数接收这个布尔值。

---

## 4. 书写规范

### 必须

1. 新业务规则写进领域 crate，并带不依赖浏览器和 SDK 的单元测试。
2. 领域 crate 能在 §5 的全部 target 上 `cargo check`。某个 target 上要用的 API，其它 target 也必须能编过。
3. 桌面与移动壳只链接 `hcp-ffi`。禁止在 Dart、Kotlin、Swift、C#、ArkTS 等壳代码里重写封面、回收站、图层合成或包格式。
4. 网页只通过 `hcp-wasm` 调用领域函数。`packages/gallery` 只保留字节存储（IndexedDB）与文件对话。
5. 一个域迁入 Rust 的同时删掉 TS 里的规则。
6. 笔画用核心自己的记录，并写进 `.hcpcan`。禁止再把外部 strokes JSON 当作跨端格式。

### 禁止

1. 在 `hcp-gallery` / `hcp-file` / `hcp-document` 上写 `#[wasm_bindgen]` 或 NAPI / JNI 宏。
2. 在原生端（桌面/iOS/Android/鸿蒙）让**画布**依赖 WebView Canvas 或 WASM（仅非画布 UI 允许按需复用 Web）。
3. 把平台相关适配（文件系统、导出、返回键、安全区、手写笔）散落到前端业务组件或各端多处代码里——必须收敛到 Rust 核心依赖倒置的单点适配器中。
4. 用 Android 目标或 APK 代替鸿蒙目标。
5. 把 vendor JS 翻译进 Rust。许可未清，而且新笔刷不必像素级复刻旧实现。
6. 把 wgpu、Canvas2D 或任何 UI 框架的绘布当成像素权威。GPU 与原生 Surface 只负责把核心的 RGBA 贴上屏幕。
7. 在切片 2–4 完成前新建桌面/移动壳。壳接上时必须已经能画，而不是再抄一套旧引擎。

错误用状态码或领域错误枚举表达。时间由调用方传入，核心不读系统时钟。

---

## 5. 七个平台的链接方式

切片 1 对每一行的「检查 target」执行 `cargo check -p hcp-gallery -p hcp-file -p hcp-ffi --target <triple>`。`hcp-wasm` 只检查 `wasm32-unknown-unknown`。`cargo check` 不链接 SDK；打出 `.dll` / `.so` / `.a` 是各壳切片的事。核心若在检查 target 上失败，这一刀不算完成。

| 平台 | 壳（Web 现有；移动优先且安卓首发） | 链接的产物 | 切片 1 必须 check 的 target |
|------|------------------------------------|------------|------------------------------|
| Web | 现有 `app-web`（不变） | `hcp-wasm` 的 WASM | `wasm32-unknown-unknown`（领域 + `hcp-wasm`，不含 `hcp-ffi`） |
| Windows | 桌面共用非 Web 壳（`app-desktop`，具体栈待定） | `hcp-ffi` → `.dll` | `x86_64-pc-windows-msvc` |
| macOS | 同上（桌面共用壳） | `hcp-ffi` → `.a` / `.dylib` | `aarch64-apple-darwin` |
| Linux | 同上（桌面共用壳） | `hcp-ffi` → `.so` | `x86_64-unknown-linux-gnu` |
| iOS | 原生 `CAMetalLayer` 画布 + 单点适配器（非画布 UI 可选 Web/原生） | `hcp-ffi` → `.a`（staticlib） | `aarch64-apple-ios` |
| Android（**移动首发**） | 原生 `SurfaceView`/GLES/Vulkan 画布 + 单点适配器（非画布 UI 可选 Web/原生） | `hcp-ffi` → `.so` | `aarch64-linux-android` |
| 鸿蒙 | 原生 `XComponent` 画布 + 单点适配器（独立 `.hap`，不复用 Android APK） | `hcp-ffi` → `.so` | `aarch64-unknown-linux-ohos` |

鸿蒙的 rustc 目标是 Tier 2 的 `*-unknown-linux-ohos`（`aarch64`、`armv7`、`x86_64`）。见 [rustc 平台说明](https://doc.rust-lang.org/rustc/platform-support/openharmony.html)。手机/平板真机用 `aarch64-unknown-linux-ohos`。这不是 `aarch64-linux-android`。

单点平台适配硬约束（依赖倒置）：
- **文件系统**：由核心统一规定逻辑键到物理存储的映射（如固定后缀或扁平编码，避免 `draft/{id}` 与 `draft/{id}/view` 在 POSIX 文件系统下触发 `EEXIST / os error 17`），平台只注入最小 `ByteStore` 后端；
- **画布零 Web 依赖**：非 Web 端画布必须直接对接原生 Surface 与原生 Rust `Session` 后台线程，禁止绕行 WebView 事件循环或 WASM；
- **非画布 UI 与画布解耦**：若非画布面板复用 Web 浮层，触摸事件必须在原生层做干净穿透——画布区直进原生输入，仅控件区交由 WebView 消费。

各壳真正开工前再补的 ABI（切片 1 不要求全部打出安装包）：Windows ARM、macOS Intel、iOS 模拟器、Android `armeabi-v7a` / `x86_64`、鸿蒙 `armv7` 与 `x86_64`（模拟器）。补 ABI 时仍然链接同一个 `hcp-ffi`，不新写规则。

---

## 6. 切片

| 切片 | 进入领域 crate 的内容 | 这一刀不做 | 完成标准 |
|------|------------------------|------------|----------|
| **1（已完成）** | 图库状态机；`.abcbru` 内存编解码（`.abccan` 现为只读迁移） | 笔刷、七个壳 | §7 |
| **2（已完成）** | `hcp-document` 的图层 RGBA、撤销；`hcp-brush` 的圆头笔与橡皮；视图数学。网页默认改画核心帧缓冲 | 填充、形状、组、蒙版、删 ink 包、新壳 | §8 |
| **3（已完成）** | 填充、渐变、直线、矩形、椭圆、吸管、组、蒙版、混合模式。仍是同一份 CPU 合成 | 新壳 | 这些工具的结果测试不依赖 Canvas；七个 target 仍 check 通过 |
| **4（进行中）** | 不再写 `.abccan`。默认保存/导出是 `.hcpcan`（含 `document.hcpd` + ops）。`.psd` 仅导入/导出：8 位 RGB，通道压缩 raw / RLE / ZIP，图层分开还原。不读 PSB、16 位、CMYK。见文档仓 `docs/formats/psd-hcpcan-abcbru.md`。内部若仍有 abccan → 迁成 hcpcan 后删除（`RELEASE: remove abccan auto-purge`） | 六个壳；完整 PS 兼容 | 渐变/FFI 对齐/PSD 编解码/hcpcan 默认存取已落地；发布前删 purge |
| **5** | 先建 Rust 平台依赖倒置端口（`hcp-platform-api`），再接各端原生画布壳（Android 优先 → iOS / 鸿蒙 / 桌面；非画布 UI 可选复用 Web 或原生） | 原生端画布走 WebView/WASM；业务层散落平台特判 | 同一夹具在七端的图层与像素一致；新增平台仅实现单点适配器 |
| **P5** | Lua 宿主 | — | 宿主在领域层，七个 target 都能 check |

完全复用指切片 4 做完：七端能链接的库里已经包含笔刷和图层，不依赖任何 JS 笔刷实现。切片 5 只是把这同一份库接到各系统的窗口上。

**RELEASE: remove abccan auto-purge** — 正式发布前删掉图库里「检测到旧 `doc/{id}/psd` abccan → 迁成 `.hcpcan` 后删除」的逻辑（见 `packages/gallery` 内同名注释）。

---

## 6.1 StrokeRuntime / 移动 Web 流畅 / 原生复用

产品门槛：

1. **Web 手机/平板浏览器**中速拖笔跟手（主线程不被同步 dab 占满）。
2. **桌面/移动原生壳**只链 `hcp-ffi`，零第二套笔刷；笔中不得在 UI 线程跑 `stroke_to`。
3. **原生可更快**：后台线程、平台贴屏/GPU blit；下限是不复现 Web 主线程同步笔刷坑。

共享契约（`hcp-wasm` 与 `hcp-ffi` 同形）：

- `Session::stroke` / `stroke_many`（批量采样）
- 笔中 **延迟 tile→层 flush**：脏瓦片在 `take_dirty_rect` / 抬笔时再写入图层
- 壳侧背压：最多一帧一批 move、未发送指针被覆盖合并、历史/autosave/缩略图禁止进笔中队列
- Web：`core_stroke_batch` + Dedicated Worker 脚手架（`paint-worker` / `paint-bridge`）；Session 权威仍在领域 crate
- 弃用：Web 专用假笔刷；JS 侧再拆 N 次 `stroke_to`（hokusai 已沿段布 dab）；无背压的盲目 Worker 队列

壳接入验收（`verify-native-reuse-perf`）：调用栈只进 `hcp-ffi`；同一像素夹具与 wasm 一致；UI 线程无同步 dab；跟手 ≥ Web 门槛并尽量更好。

---

## 7. 切片 1 验收

1. `cargo test --workspace` 覆盖：建夹、重名、移入回收站时封面被清掉、跨夹开关关闭时移动清封面、打开时保留、脏 `coverDocId` 读出来为空、最近列表上限、v0 与 v1 往返且 `strokes` 原样保留。
2. §5 表格里每个检查 target 都 `cargo check` 通过。`hcp-gallery` 与 `hcp-file` 的依赖树里没有 wasm-bindgen、JNI、NAPI。
3. `hcp-ffi` 至少导出图库索引操作和包编解码，入参是指针与长度。`hcp-wasm` 调用同一批 Rust 函数。
4. `packages/gallery` 不再判断封面、回收站、最近。存储层只按键读写字节，再调用 WASM。
5. `DocumentSnapshot`、`LayerSnapshot`、`PointerSample`、图层命令不再引用 `HTMLCanvasElement`、`HTMLElement`、`Blob`。画布方法留在 Web 专用类型上。stub 的绘画行为不变。
6. `npm run build` 通过。图库的新建、保存、打开、回收站、封面、最近与改前一致。`ALLOW_CROSS_FOLDER_COVER` 默认仍是 `false`。
7. 回复列出删掉的 TS 函数和对应的 Rust 函数，并写明 §5 里七个 target 的 check 结果。

---

## 8. 切片 2 验收

1. 圆头笔和橡皮在 Rust 里把 dab 写入图层 RGBA。单元测试给定指针序列，断言若干像素，不创建 Canvas。
2. 撤销能回退这一笔和一次图层结构改动。图层命令（增删、显隐、锁定、不透明度、顺序）在 `hcp-document`。
3. `hcp-wasm` 与 `hcp-ffi` 转发同一批函数：落笔、撤销、取合成后的 RGBA。领域 crate 上没有 `#[wasm_bindgen]`。
4. 网页默认引擎改用这帧缓冲显示。画一笔时不再调用任何 JS 笔刷。ink 包已从仓库删除。
5. §5 的七个 target 对 `hcp-document`、`hcp-brush`、`hcp-ffi`（外加 wasm 上的 `hcp-wasm`）`cargo check` 通过。
6. 不翻译 `vendor/`。不引入 wgpu。不新建六个壳。

---

## 9. 交给主对话的提示词

> 历史记录：下面这段是切片 3 当时的派发文案，**已完成**，仅留作范例。新任务按当前阶段重写，不要直接复用。

```text
按 docs/architecture/portable-core.md 做切片 3。切片 2 已经完成：默认引擎是 core，圆头笔和橡皮在 hcp-brush / hcp-document。不要做切片 4（不要把笔画写进 .abccan，不要删 ink 包），不要新建六个壳，不要翻译 vendor。

本轮把这些工具做进同一份 Rust，网页默认引擎能用，结果不依赖 Canvas：
填充、直线、矩形、椭圆、吸管、图层组、蒙版、混合模式。
渐变若做不完可以留到下一轮，但不要为了渐变去改 ink。

先读文档仓 `docs/agent/agent-collab.md` 的「上手」和「活跃泳道」。只改：
- crates/hcp-document/**
- crates/hcp-brush/**
- crates/hcp-ffi/**
- crates/hcp-wasm/**
- apps/app-web 里 core 引擎能点到这些工具
不要改图库规则、UI token、调试弹窗。不要提交、不要推送。

要求：
1. 新像素仍写入图层 RGBA，合成在 Rust 里完成。混合模式不要调用 Canvas 的 globalCompositeOperation。
2. hcp-wasm 与 hcp-ffi 转发同一批函数。领域 crate 不写 wasm-bindgen。
3. 默认画板（engine=core）使用这些工具时不加载任何 JS 笔刷实现（ink 包已删除）。
4. cargo test 用固定像素断言填充、直线和一种非 source-over 的混合。七个 target cargo check 仍通过：
   wasm32 上是 hcp-document、hcp-brush、hcp-wasm；
   x86_64-pc-windows-msvc、aarch64-apple-darwin、x86_64-unknown-linux-gnu、aarch64-apple-ios、aarch64-linux-android、aarch64-unknown-linux-ohos 上是 hcp-document、hcp-brush、hcp-ffi。
5. npm run build 通过。回复里写明哪些工具已进核心，哪些留到切片 4。
```
