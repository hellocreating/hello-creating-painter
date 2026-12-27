<!--
SPDX-FileCopyrightText: 2026 baitang_bt
SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>

SPDX-License-Identifier: MPL-2.0
-->

# HCP 插件接口

> **更新时间：** 2026-12-23 00:20 +0800  
> **状态：** v0 已接，像素、帧、色板、剪贴板和图库写入未接。接口按第 12 节往后加。  
> **上位：** [`docs/开发方针.md`](../开发方针.md) §8。嵌入与网页 JIT 见文档仓 `docs/plugins/pyawa-host.md`。  
> **读者：** 宿主、壳、插件作者。第一次写插件先看 [`docs/plugins/writing-plugins.md`](../plugins/writing-plugins.md)。本文是完整约定。先看目录，只读需要的小节。  
> **对照：** [Aseprite API](https://www.aseprite.org/api/) 与 [Extensions](https://www.aseprite.org/docs/extensions/)。学它的包、贡献点和对象，不抄 Lua 名字，不抄无权限磁盘路径，不抄无预算的逐像素脚本。

---

## 目录

- [0. 结论](#0-结论)
- [1. 从 Aseprite 对照：该开发哪些接口](#1-从-aseprite-对照该开发哪些接口)
- [2. 边界](#2-边界)
- [3. 包与清单](#3-包与清单)
- [4. 生命周期](#4-生命周期)
- [5. 权限](#5-权限)
- [6. 插件 API](#6-插件-api)
- [7. 插件功能在哪调用](#7-插件功能在哪调用)
- [8. 声明式界面](#8-声明式界面)
- [9. 用户怎样安装](#9-用户怎样安装)
- [10. 管理界面](#10-管理界面)
- [11. 跨端](#11-跨端)
- [12. 版本、预算与故障](#12-版本预算与故障)
- [13. 实施顺序](#13-实施顺序)
- [14. 不做](#14-不做)

---

## 0. 结论

1. 插件是可安装的包。清单声明贡献和权限。P5 用 Pyawa。Lua 后置，共用本文 API，一包一种 `runtime`。
2. 核心只提供通用小接口。滤镜、批导出、联机由插件组装，宿主不为某个产品功能单开 API。
3. 文档写入走命令和事务，可撤销。v0 不把像素缓冲交给脚本。像素读写是 v1，必须单独授权。
4. 界面是声明式控件树，壳负责画。插件不能注入 HTML。
5. 安装是用户选一个 `.hcp-plugin`，看清权限后确认。安装和管理放在图库设置页新增的「插件」里。管理界面学 Minecraft 启动器管模组：列表、开关、搜索、筛选、详情、更新、卸载。没有商店。
6. 七端同一套包、同一套 API、同一套管理语义。网页和移动把包装进应用库，不把系统路径当安装位置。
7. 插件功能只从第 7 节列出的入口调用。插件可以在左侧栏加按钮。用户也可以把插件功能选进画布上 `CanvasCorners` 的三个自定义槽位，再点这个角上的按钮来执行。
8. 插件作者用对象调用能力。文档、图层、命令、界面都是对象上的属性和方法。宿主内部可以仍是函数。插件自己的代码可以放在一个主 class 上。
9. 插件经 `app.audio` 自己打开音频。网页由壳接到 WebAudio，其它端接到系统音频。笔画进行中，已授权的插件可以收只读采样流。
10. 插件可以有一个主 class。清单写 `mainClass` 后，宿主只建这一个实例，命令、面板和工具的回调可以是这个实例上的方法，状态放在 `self` 上。不写 `mainClass` 时，仍可用入口模块里的 `activate` / `deactivate` 函数。
11. 后面还会加接口。新接口挂到现有对象上，不另起一套 API。兼容规则见第 12 节。

---

## 1. 从 Aseprite 对照：该开发哪些接口

Aseprite 扩展是 zip，至少含 `package.json`。脚本在 `init(plugin)` 里 `plugin:newCommand`，命令进菜单组，可绑快捷键。对话框用 `Dialog`。文档对象是 `Sprite` / `Layer` / `Cel` / `Image` / `Selection`。`app.transaction` 把多次修改收成一次撤销。安装入口是 Edit > Preferences > Extensions > Add Extension，或双击 `.aseprite-extension`。

HCP 按用途重排。名字跟自己的文档模型。

| Aseprite | 用户要做的事 | HCP 接口 | 阶段 |
|----------|--------------|----------|------|
| `package.json`、`.aseprite-extension` | 打包、安装 | `plugin.json`、`.hcp-plugin` | v0 |
| `init` / `exit` | 注册、收尾 | 主 class 或模块上的 `activate` / `deactivate` | v0 |
| `plugin:newCommand`、`newMenuGroup`、`newMenuSeparator` | 菜单命令、分组、分隔 | `plugin.commands` | v0 |
| 没有对应物 | 在左侧栏放一颗按钮，点了就启用插件功能 | `plugin.rail.add` | v0 |
| `onenabled` / `onchecked` | 命令何时可用、是否勾选 | `Command.enabled` / `Command.checked` | v0 |
| 快捷键 | 用户改键 | 命令只给默认键，用户绑定优先 | v0 |
| `app.command.*` | 调用已有命令 | `app.commands.run`，只认公开命令 ID | v0 |
| `Dialog`、`app.alert`、`app.tip` | 对话框、提示 | `app.ui` | v0 |
| `plugin.preferences` | 插件自己的设置 | `plugin.preferences` | v0 |
| `app.sprite`、`app.layer`、`app.sprites` | 当前文档、图层、已打开文档 | `app.document`、`app.documents` | v0 |
| `Sprite:newLayer`、删层、图层属性 | 改图层结构 | `Document.layers`、`Layer` | v0 |
| `sprite.selection` | 选区 | `Document.selection`。v0 给范围和是否为空；v1 给掩码 | v0 / v1 |
| `app.fgColor`、`app.bgColor`、`Color` | 前景、背景色 | `app.color` | v0 |
| `app.brush`、`app.tool`、`app.useTool` | 当前笔刷、当前操作、模拟一笔 | `app.brush`、`app.tool`、`Layer.stroke`。插件工具只提交宿主笔画 | v0 / `1.2` |
| `app.transaction`、`undo`、`redo` | 一次撤销 | `Document.transaction` | v0 |
| `app.open`、`saveAs`、`saveCopyAs` | 打开、保存、另存副本 | 打开走图库或用户选中的文件；保存由宿主执行 | v0 |
| `app.fs` | 读写文件 | `app.fs`，只有授权作用域 | v0 |
| `app.events`、`sprite.events` | 听文档和颜色变化 | `app.events`、`Document.events` | v0 |
| 没有对应物 | 插件自己拿音频 | `app.audio`。网页接到 WebAudio，其它端接到系统音频 | v0 |
| 没有对应物 | 笔画进行中的采样 | `Document.events` 的 `stroke.samples`，只读 | v0 |
| `Plugin:newFileFormat` | 新格式 | `plugin.formats` | v0 |
| 纯资源扩展：色板、主题、语言 | 不写代码也能装 | `contributes` 资源。v0 先做笔刷预设 | v0 笔刷；主题和语言后置 |
| `Image` 像素、`pixels()`、`drawPixel` | 读写像素 | `Layer.pixels` | v1 |
| `Sprite.frames`、`Tag` | 帧与时间轴 | `Document.frames`，与静图同一命令模型 | v1 |
| `Palette` | 色板 | `app.color` 读当前色板 | v1 |
| `app.clipboard` | 剪贴板 | `app.clipboard` | v1 |
| `Timer` | 定时 | `app.tasks`，不给插件事件循环 | v0 |
| `WebSocket` | 自己连网 | 只给 `app.net.fetch` 白名单 | v0，不做原始 socket |
| `Dialog:canvas`、`GraphicsContext` | 插件自己画控件 | 不做。预览用宿主覆盖层 | 不做 |
| `app.exit`、改主题、改用户偏好 | 控制整个应用 | 不提供退出。主题只读。用户偏好不给插件改 | 不做 |
| 切片、瓦片、tilemap | Aseprite 像素动画专用 | 不单独立项。产品有对应对象后再加通用文档接口 | 不做专用 API |
| `Sprite.data` / `properties` | 跟文档走的自定义数据 | `plugin_data[plugin_id]`，宿主原样保留 | v0 |

v0 必须能写出三类包：一条菜单命令、一个要参数的对话框、一个只带笔刷预设的资源包。像素滤镜不是 v0 出口，那是 v1 的 `Layer.pixels`。

---

## 2. 边界

插件 API 不是笔刷引擎 API。插件不能实现或替换 `BrushEngine`。扩展笔刷在 v0 只允许数据型预设（`.abcbru`）。

| 层 | 负责 | 禁止 |
|----|------|------|
| 插件 | 业务、面板内容、命令、格式、预设 | 直接改像素、直接写任意文件、注入 UI、起线程或进程 |
| `hcp-plugin-host` | 加载、授权、注册、调度、预算、隔离 | 依赖某个壳的控件；把权限判断交给壳 |
| 核心 | 文档、像素、撤销、格式、图库权威 | 依赖某个插件 |
| 壳 | 画声明式 UI、系统文件选择、插件管理页 | 自己实现另一套插件 API |

插件看到的入口是宿主注入的对象：`app` 和 `activate` 收到的 `plugin`。它们不是 pip 包。跨边界只传数字、字符串、列表、字典、字节和不透明句柄。`Document`、`Layer` 是代理对象，内部是句柄加代际号。句柄不能写入存储。文档关闭或图层删除后，旧对象的方法调用失败。

宿主和 Pyawa 之间仍可以注册底层函数。那一层只给宿主实现用。插件代码调用对象，不调用这些函数，也不 `import hcp` 后再调模块函数。

每个插件一个 Pyawa 实例。宿主用 `pa_create` / `pa_register` / `pa_interrupt`。不注册 `proc`、`tty`、`ipc`、原始 `net`。

---

## 3. 包与清单

分发文件是 zip，后缀 `.hcp-plugin`。开发期可以加载同一结构的目录。普通用户的安装流程不加载目录。

```text
plugin.json
main.py              # 纯资源插件可省略
i18n/zh-CN.json
assets/
brushes/*.abcbru
```

| 字段 | 要求 |
|------|------|
| `schemaVersion` | `1` |
| `id` | 反向域名，全局唯一 |
| `name` / `version` | 展示名；插件自己的 semver |
| `api` | 需要的宿主 API 范围，例如 `">=1.0 <2"` |
| `runtime` | `pyawa`。预留 `lua`。v0 遇到则拒绝并说明 |
| `entry` | 包内相对路径，解析后仍在包内 |
| `mainClass` | 可选。入口模块里的主 class 名。有它时，宿主实例化这个 class，再调用实例上的 `activate` / `deactivate` |
| `permissions` | 第 5 节的权限。未知权限拒绝安装 |
| `contributes` | 命令、菜单组、面板、左侧栏按钮、工具、格式、笔刷预设。安装页只读这份，不先跑代码 |
| `platforms` | 可选。缺省为全部平台 |
| `author` / `license` / `description` / `icon` | 管理列表要显示 |

`contributes` 和 `activate` 里的注册必须对得上。多注册或 ID 不一致，激活失败。v0 不做插件依赖另一个插件。

清单里宿主还不认识的字段，以及 `contributes` 里还不认识的种类，当前宿主忽略，不因此拒绝安装。需要新权限、新贡献种类或新方法的插件，必须把 `api` 的下限写成引入它的那一版。旧宿主会因版本不合拒绝启用，而不是装上以后再缺一块。未知权限仍然拒绝安装。

```json
{
  "schemaVersion": 1,
  "id": "org.example.hello",
  "name": "Hello",
  "version": "1.0.0",
  "api": ">=1.0 <2",
  "runtime": "pyawa",
  "entry": "main.py",
  "mainClass": "HelloPlugin",
  "permissions": ["document.read", "document.write", "ui.panel"],
  "contributes": {
    "commands": [{ "id": "org.example.hello.run", "title": "Hello" }],
    "panels": [{ "id": "org.example.hello.panel", "title": "Hello" }]
  }
}
```

---

## 4. 生命周期

```text
未安装 → 已安装且关闭 → 已启用 → 运行中
                ↑            │
                └─ 出错后关闭，保留插件数据
```

- 安装确认后才启用。用户也可以只安装不启用。
- 关闭的插件不执行代码，菜单里不出现它的命令。
- 有 `mainClass` 时，宿主对这个 class 只构造一次，再调用实例的 `activate(plugin)`。没有 `mainClass` 时，调用入口模块的 `activate(plugin)`。两者都只做注册。
- `plugin` 是这个插件自己的对象：`id`、`version`、`preferences`、`commands`、`rail`、`panels`、`tools`、`formats`。`preferences` 会话间保留。
- 主 class 上的方法可以当作命令、面板、工具的回调。插件自己的状态放在这个实例上，不必靠模块全局变量或闭包传来传去。
- 注册结束后宿主冻结这次的注册表。停用时调用同一个实例或同一个模块上的 `deactivate`。
- 卸载先停用，再删包。卸载确认里可以保留本机文件，或连同本机文件一起删除。
- 更新走同一安装流程。权限变多时必须重新确认。

```python
class HelloPlugin:
    def activate(self, plugin):
        self.plugin = plugin
        plugin.preferences.setdefault("count", 0)
        plugin.commands.add(Command(
            id="org.example.hello.run",
            title="Hello",
            group="document",
            run=self.run,
            enabled=self.enabled,
        ))

    def run(self):
        self.plugin.preferences["count"] += 1

    def enabled(self):
        return app.document is not None

    def deactivate(self, plugin):
        pass
```

`mainClass` 必须是入口模块里的 class 名，只能含字母、数字和下划线，且不能以数字开头。宿主用无参数构造。找不到这个 class、构造失败，或实例上没有 `activate`，激活失败。纯资源插件仍然可以不提供 `main.py`。

---

## 5. 权限

默认什么额外能力都没有。每次调用都查当前授权。用户关掉一项后，下一次调用立即失败。

安装确认页用下面的人话，不直接甩权限 ID。

| 权限 | 确认页上的说法 |
|------|----------------|
| `document.read` | 查看当前作品的图层和选区 |
| `document.write` | 修改作品。修改可以撤销 |
| `document.export` | 导出图片或工程副本 |
| `document.pixels.read` / `document.pixels.write` | 读取或改写像素。v1 |
| `gallery.read` / `gallery.write` | 查看或整理图库。写图库 v1 |
| `animation.read` / `animation.write` | 查看或修改动画帧。v1 |
| `files.read:<scope>` / `files.write:<scope>` | 读或写插件自己的数据、导出位置，或你当场选的文件 |
| `network:<hosts>` | 访问列出的网站 |
| `clipboard.read` / `clipboard.write` | 读取或写入剪贴板。v1 |
| `ui.panel` | 在界面上增加面板 |
| `audio.output` | 播放声音 |
| `audio.input` | 使用麦克风或录音。系统还会再问一次 |
| `input.stroke` | 查看正在绘制的笔画 |

`package/**` 只读、`plugin-data/**` 可写，安装时自动授予，确认页用一句「可以使用自己的插件数据」带过。`user-selected` 只能由系统文件选择产生一次性句柄。插件拿不到绝对路径。

没有权限返回 `PermissionDenied`。本端没有这项能力返回 `Unsupported`。

本地安装的插件在管理页标「未验证」。这只影响文案，不绕过权限。

---

## 6. 插件 API

### 6.1 对象

插件 API 是面向对象的。能力挂在对象上，不做成一组模块函数。

| 对象 | 做什么 | 阶段 |
|------|--------|------|
| `app` | 版本、平台、当前文档、颜色、笔刷、界面、图库、文件、网络、音频、事件 | v0 |
| `plugin` | 这个插件的命令、左侧栏按钮、面板、工具、格式、偏好 | v0 |
| `Document` | 图层、选区、事务、撤销、导出 | v0 |
| `Layer` | 名称、可见、锁定、透明度、混合 | v0 |
| `Selection` | 范围、全选、取消、反选、矩形 | v0 |
| `Stroke` | 一笔宿主笔画 | v0 |
| `PointerSample` | 一个指针采样：坐标、压感、速度、倾斜等 | v0 |
| `Command` | 一条可执行的命令 | v0 |
| `Folder` / `File` | 授权作用域里的文件 | v0 |
| `Gallery` | 文件夹、作品、缩略图 | v0 只读 |
| `Task` | 长任务 | v0 |
| `Layer.pixels` | 按矩形读、写 RGBA | v1 |
| `app.clipboard` | 剪贴板 | v1 |
| `Document.frames` | 帧 | v1 |
| `app.audio` | 插件自己打开的音频会话 | v0 |

`app`、`Document`、`Layer` 由宿主给出。`Command`、`Tool`、`Panel`、`RailButton` 由插件构造，再交给 `plugin`。插件不拿宿主指针，只调用这些对象。

### 6.2 `app`

`app` 是应用对象。插件直接读它的属性，并调用它下面的子对象。

| 成员 | 含义 |
|------|------|
| `app.version` / `app.api_version` | 宿主版本、插件 API 版本。两者分开 |
| `app.capabilities` | 本宿主已经实现的能力名。没有的名字表示这项还不能调用 |
| `app.platform` | `web` / `windows` / `macos` / `linux` / `ios` / `android` / `harmony` |
| `app.locale` | 当前语言 |
| `app.ui_available` | 能否开对话框。无界面的测试宿主为假 |
| `app.documents` | 已打开文档的只读集合 |
| `app.document` | 当前 `Document`，没有则空 |
| `app.color` | 前景色、背景色 |
| `app.brush` | 当前笔刷 |
| `app.tool` | 当前选中的画布操作。见 6.5 |
| `app.ui` | 对话框、提示、选文件 |
| `app.commands` | 执行已公开的命令 |
| `app.gallery` | 图库 |
| `app.fs` | 授权文件 |
| `app.net` | 网络 |
| `app.events` | 应用级事件 |
| `app.audio` | 插件自己打开的音频。见 6.13 |
| `app.tasks` | 长任务 |
| `app.log` / `app.i18n` | 日志、文案 |

不提供退出应用、读系统环境变量、读任意偏好。

### 6.3 `plugin` 与 `Command`

对应 Aseprite 的 `Plugin:newCommand`、`newMenuGroup`、`newMenuSeparator`。命令是对象，由 `plugin.commands` 收下。

```python
plugin.commands.add(Command(
    id="org.example.hello.run",
    title="Hello",
    group="document",
    run=run,
    shortcut="Ctrl+Alt+H",
    enabled=enabled,
    checked=checked,
))
plugin.commands.add_group(id="org.example.hello.menu", title="Hello", group="document")
plugin.commands.add_separator(group="org.example.hello.menu")
app.commands.run("document.undo")
```

`run`、`enabled`、`checked` 可以是普通函数，也可以是主 class 上的方法。面板的 `build`、`on_event` 和工具的 `on_pointer` 同样可以绑到这个实例上。

| 项 | 约定 |
|----|------|
| `group` | 稳定组 ID：`document`、`layer`、`selection`、`gallery`、`plugin`。壳映射到自己的菜单。左侧栏按钮不靠这个字段，见第 7 节 |
| `shortcut` | 只是默认值。被用户或系统占用时让位 |
| `enabled` | 必须快、无副作用 |
| 事务 | 宿主在 `run` 外包一层隐式事务 |
| `app.commands.run` | 只能跑宿主公开命令和已启用插件的命令。失败返回原因，不抛到半个文档状态 |
| `plugin.commands.get` | 按 ID 取回本插件刚加上的 `Command`，给左侧栏按钮用 |

v0 公开给插件调用的宿主命令：

`document.undo`、`document.redo`、`document.save`、`document.export`、`layer.new`、`layer.delete`、`layer.duplicate`、`layer.merge_down`、`selection.all`、`selection.none`、`selection.invert`、`edit.cut`、`edit.copy`、`edit.paste`。

界面专用命令，例如打开某个设置页、缩放视图，v0 不给插件调用。

### 6.4 `Document`、`Layer`、`Selection`

对应 Aseprite 的 `Sprite`、`Layer` 和选区。当前文档是 `app.document`。

```python
doc = app.document
doc.id, doc.title, doc.width, doc.height, doc.revision
doc.modified
layer = doc.layers.active
doc.layers
doc.layers.add(name)
doc.layers.add_group(name)
doc.layers.duplicate(layer)
doc.layers.delete(layer)
doc.layers.move(layer, index)
doc.layers.merge_down(layer)
layer.name, layer.visible, layer.locked, layer.opacity, layer.blend_mode
doc.selection.bounds      # 空选区返回空
doc.selection.empty
doc.selection.mode        # replace / add / subtract / intersect
doc.selection.all()
doc.selection.none()
doc.selection.invert()
doc.selection.rect(x, y, w, h)
with doc.transaction("Tint"):
    layer.opacity = 0.4
doc.undo()
doc.redo()
doc.export(format, target)
doc.close()
app.documents.create(width, height, title=None)
app.documents.open(document_id)
```

| 规则 | 含义 |
|------|------|
| 读 | 需要 `document.read` |
| 写 | 需要 `document.write`。每次写都是命令 |
| 透明度 | `opacity` 用 0 到 1 |
| 保存 | 插件不能自己写 `.hcpcan`。`save` 由宿主做 |
| 打开 | `open` 只接受图库里的文档 ID，或用户刚选中的文件句柄 |
| 关闭 | 有未保存修改时，由壳询问用户。插件不能静默丢掉修改 |
| 数据 | `doc.plugin_data` 读写本插件在该文档里的数据。随 `.hcpcan` 往返。取得 `app.document` 或订阅 `doc.events` 时不读这份数据，图库里启用插件也可以先订阅笔画采样 |

动画文档在 v1 增加 `doc.frames`：列表、当前帧、新建、删除、帧时长。没有帧的文档访问帧对象时返回 `Unsupported`。不另做「动画插件」类型。

### 6.5 `app.color`、`app.brush`、`app.tool`、`Stroke`

```python
app.color.foreground          # Color，分量 0 到 255
app.color.background
app.brush                     # 当前笔刷
app.tool                      # 当前选中的操作
stroke = layer.stroke()
stroke.add(sample)            # sample 是 PointerSample，或至少带 x、y
stroke.end()
```

`app.brush` 只读。插件能读到当前预设、名称、粗细、不透明度、引擎当前是笔还是橡皮，以及这支笔吃不吃压感、速度、倾斜。插件不能改这些值，也不能换笔刷引擎。用户选中的是橡皮、选区还是抓手，读 `app.tool`。

`app.tool` 只读，报告用户当前选中的画布操作。不另要权限。画板没打开时调用失败。长按取色是临时吸管，不改这里的选中项。

| 属性 | 含义 |
|------|------|
| `app.tool.id` | 宿主工具：`brush`、`eraser`、`fill`、`gradient`、`line`、`rect`、`ellipse`、`eyedropper`、`selectRect`、`selectLasso`、`selectWand`、`hand`、`zoom`。插件工具选中时为 `plugin` |
| `app.tool.kind` | 粗类：`paint`、`erase`、`fill`、`pick`、`shape`、`select`、`view`、`plugin` |
| `app.tool.plugin` | 选中插件工具时的插件 ID。宿主工具为空串 |
| `app.tool.plugin_tool` | 选中插件工具时的工具 ID。宿主工具为空串 |
| `app.tool.selection_mode` | 下一次选区手势的组合方式，与 `doc.selection.mode` 相同 |

当前图层仍读 `doc.layers.active`，选区范围和是否为空仍读 `doc.selection.bounds`、`doc.selection.empty`。这两项要 `document.read`。

`Layer.stroke` 是 Aseprite `useTool` 的收窄版：插件交出点列，笔刷引擎在宿主里画。坐标用文档像素。`begin` 到 `end` 是一条撤销记录。图层锁定或选区外的像素由宿主裁掉。

`stroke.add` 吃的是和指针相同的 `PointerSample`。插件只给 `x`、`y` 时，压感、速度、倾斜用宿主对鼠标的同一套默认值。插件给出的压感和速度会交给当前笔刷，由引擎按这支笔是否吃这些参数来用。

v0 不允许插件在指针回调里逐点改像素。

### 6.6 工具对象

```python
plugin.tools.add(Tool(
    id="org.example.stamp",
    title="Stamp",
    icon="star",
    on_pointer=on_pointer,
))
```

`on_pointer` 收到一个 `PointerSample`。当前工具是用户自己启用的，这份采样不另要 `input.stroke`。

| 字段 | 含义 |
|------|------|
| `phase` | `down` / `move` / `up` / `cancel` |
| `x` / `y` | 文档像素坐标 |
| `pressure` | 压感，0 到 1。已经过用户的压感曲线，和交给笔刷引擎的是同一个值。抬笔时笔的压感可以是 0 |
| `speed` | 笔刷速度，文档像素/秒。由宿主按相邻采样的位置和时间算出。一笔的第一个点是 0。插件使用宿主给出的这个值 |
| `tilt_x` / `tilt_y` | 倾斜，-1 到 1。设备没有倾斜时为 0 |
| `time` | 采样时间，毫秒 |
| `pointer_type` | `mouse` / `pen` / `touch` |
| `eraser` | 当前这一笔是不是橡皮 |

没有压感的鼠标和手指，`pressure` 用宿主画这一笔时的同一个值，不另造一套。某一端暂时给不出速度或倾斜时，对应字段仍在，速度按位置和时间计算，倾斜为 0。

v0 工具可以：

- 用 `layer.stroke()` 画一笔
- 读当前颜色、笔刷、图层元数据
- 画不进文档的临时预览，抬笔后清除

`cancel`、停用工具、关闭文档时，宿主回滚本笔。一次按下到抬起是一条命令。

### 6.7 格式对象

对应 Aseprite 的 `newFileFormat`。宿主持有文件选择和目标，插件只拿流对象。

```python
plugin.formats.add_importer(Importer(
    id="org.example.lite",
    extensions=["lite"],
    probe=probe,     # 文件头，返回 0 到 100
    load=load,       # (stream) -> 用 app.documents.create 建文档
))
plugin.formats.add_exporter(Exporter(
    id="org.example.lite",
    extensions=["lite"],
    save=save,       # (doc, stream) -> None
))
```

扩展名不能覆盖宿主已有格式。需要旁边的关联文件时，再让用户选一次。

### 6.8 事件

应用事件在 `app.events` 上订阅。文档自己的变化在 `doc.events` 上订阅。订阅用 `on(name, handler)`。

| 事件 | 对应 Aseprite | 载荷 |
|------|----------------|------|
| `document.changed` | `sprite` 的 `change` | 文档 ID、是否来自撤销 |
| `document.activated` | `sitechange` | 文档 ID |
| `layer.activated` | `sitechange` | 图层 ID |
| `selection.changed` | 选区变化 | 文档 ID |
| `tool.changed` | 当前操作切换 | `id`、`kind`、`plugin`、`pluginTool` |
| `color.foreground` / `color.background` | `fgcolorchange` / `bgcolorchange` | 颜色 |
| `command.before` / `command.after` | `beforecommand` / `aftercommand` | 命令 ID、参数 |

`command.before` 的处理函数可以返回 `cancel`，取消这一次命令。

笔画进行中另有一条只读采样流，订在当前文档的 `doc.events` 上：

| 事件 | 载荷 |
|------|------|
| `stroke.samples` | 一批 `PointerSample`。字段与工具回调相同，含压感、速度、倾斜 |

```python
def on_samples(batch):
    for sample in batch.samples:
        sample.pressure, sample.speed

doc.events.on("stroke.samples", on_samples)
```

- 订阅要有 `input.stroke`。没有权限时，订阅失败。
- 宿主自己的笔画和插件工具的笔画都进入这条流。当前工具自己的 `on_pointer` 仍然照发，二者不互相替代。
- 流是只读的。处理函数不能改这一笔，也不能取消宿主笔画。
- 宿主把采样合成批再交给插件，不按每一个硬件点回调。插件来不及时，丢掉中间批，保留起笔、最新一批和抬笔。当前笔画不等插件。
- 采样回调的时间预算比普通命令更短。超时只停这个插件本笔剩下的采样，笔画继续。
- 用户关掉 `input.stroke` 后，下一批不再送达。
- 抬笔或取消之后，仍按原规则派发 `document.changed`。

### 6.9 文件、网络、图库、任务、偏好

```python
root = app.fs.plugin_data
root.file("note.txt").write_text("ok")
picked = app.ui.choose_file(mode="open", extensions=["png"])
app.net.fetch("https://api.example.com/v1/item")
plugin.preferences["count"] = plugin.preferences.get("count", 0)
app.gallery.folders
app.gallery.documents(folder=None)
app.gallery.thumbnail(document_id, max_size=96)
app.tasks.map(items, fn, title="Export")
```

- 路径相对授权根，不能有 `..` 或绝对路径。
- `fetch` 只允许清单里的域名，只允许 HTTPS。网页端仍受浏览器跨域限制；被浏览器拦住时返回 `Unsupported`。
- 图库写入 v1：建文件夹、移动、删除。删除进回收站规则，与图库规范一致。
- 长任务由宿主驱动。插件不创建线程。用户取消后，下一次回调收到 `Cancelled`。

### 6.10 事务

每个命令、工具一笔、格式保存，宿主先开隐式事务。需要把多步收成一次撤销时：

```python
with doc.transaction("Resize layers"):
    ...
```

事务里抛错则整笔回滚。嵌套事务并进最外层。撤销标题用最外层的名字。这对应 Aseprite 的 `app.transaction`。

### 6.11 `Layer.pixels`（v1）

Aseprite 脚本大量直接改 `Image`。HCP 在 v1 把像素放在图层对象上，规则更严：

| 规则 | 含义 |
|------|------|
| 权限 | 读要 `document.pixels.read`，写要 `document.pixels.write` |
| 读取 | `layer.pixels.read(rect)` 返回 RGBA 字节。超过上限则拒绝，插件分块读 |
| 写入 | 先读到自己的缓冲，改完后 `layer.pixels.write(rect, bytes)`。写入必须在事务里 |
| 撤销 | 宿主保存被改区域的旧像素。插件不直接拿图层的活缓冲 |
| 热路径 | 指针移动中的工具回调仍然禁止像素读写 |
| 选区与锁定 | 宿主按选区和图层锁定裁剪写入 |

单独的内存图是 `Image` 对象，对应 Aseprite 的独立 `Image`，v1 可以做。它不进入撤销，直到写回某一层。

### 6.12 错误

| 错误 | 何时 |
|------|------|
| `PermissionDenied` | 未授权或已被关掉 |
| `Unsupported` | 本端或本版本没有这项能力 |
| `Cancelled` | 用户取消任务或选择 |
| `DocumentClosed` | 文档已关 |
| `InvalidHandle` | 图层等对象已删 |
| `BudgetExceeded` | 回调超时 |

### 6.13 `app.audio`

插件自己拿音频，宿主不代为播放固定音效。插件代码只调用 `app.audio`。宿主登记这项能力时用名 `hcp.audio`，插件不直接调用这个名字。

| 端 | 壳接到哪里 |
|----|------------|
| 网页 | WebAudio |
| Windows、macOS、Linux、iOS、Android、鸿蒙 | 该端的系统音频 |

同一插件包七端都走这一套对象。插件拿不到浏览器的 `AudioContext`，也拿不到某一端的系统音频句柄。

```python
session = app.audio.open(output=True, input=False)
session.sample_rate
session.channels
session.write(pcm)   # 交错的 float32，长度按声道对齐
session.loop(pcm)    # 循环播放一小段。省略 pcm 时由宿主播纸面摩擦声
session.set(gain=0.25, rate=1.0, roughness=0.4)
session.stop()       # 停止循环。已经开始的短音继续播完
session.close()
```

采集时 `open(output=False, input=True)`，再用 `session.read()` 取当前已到的采样。没有新采样时返回空，不阻塞。

- 播放要有 `audio.output`。采集要有 `audio.input`。两项分开授予。
- 采集在插件授权之外，还要过该端的系统询问。用户拒绝时返回 `PermissionDenied`。
- 网页在浏览器还不允许出声时，`open` 返回 `Unsupported`。用户再从第 7 节的入口点一次后可以重试。
- 采样率由会话给出。插件按这个采样率读写，不按端各写一套。
- 本端没有扬声器或没有麦克风时，对应的 `open` 返回 `Unsupported`。
- 插件停用、卸载或文档关闭时，宿主关闭它还开着的会话。
- 音频回调不进入笔画热路径。插件不能在采样回调里等待 `read` 或 `write`。
- `loop`、`stop`、`set` 从 `1.1` 起可用。`gain` 是 0 到 1，`rate` 是播放速度，`roughness` 是纸面粗糙度 0 到 1。采样回调里只改这些参数，不要等音频读写。
- 浏览器要先有一次用户点击才能出声。在命令或面板里打开会话，笔画进行中再 `loop` / `set` / `stop`。

---

## 7. 插件功能在哪调用

用户只从下面这些入口启用插件功能。插件不能自己往界面上贴控件。

| 入口 | 用户怎么用 | 阶段 |
|------|------------|------|
| 左侧栏按钮 | 点左侧栏上的插件按钮 | v0 |
| 左侧栏收纳 | 按钮被收进收纳后，打开收纳再点 | v0 |
| 菜单 | 从命令所在的菜单组执行 | v0 |
| 快捷键 | 使用命令的快捷键 | v0 |
| 插件面板 | 打开面板后，点面板里的按钮 | v0 |
| 插件工具 | 先启用该工具，再在画布上使用 | v0 |
| 画布三角槽位 | 用户把功能选进 `CanvasCorners` 的一个槽位后，点这个角上的按钮 | v0 |
| 图库设置里的插件页 | 只安装、开关、更新、卸载。这里不执行绘画功能 | v0 |

没有写进上表的位置，插件不能放入口。包括顶栏、右侧栏、图库，以及画布上除这三个槽位以外的地方。插件不能自己往画布角加第四颗按钮。

### 7.1 左侧栏按钮

插件可以在左侧栏添加按钮，用来启用自己的功能。按钮和填充、吸管、形状在同一段。笔刷、橡皮保持在上方。粗细、不透明度、锁定保持在原位。

```python
plugin.rail.add(RailButton(
    id="org.example.hello.rail",
    title="Hello",
    icon="extension",
    command=plugin.commands.get("org.example.hello.run"),
))
```

| 项 | 约定 |
|----|------|
| 清单 | `contributes.railButtons` 声明按钮。安装确认页据此列出，不先跑代码 |
| `command` | 必须是本插件已声明的 `Command`。点按钮等于执行这条命令 |
| 工具 | 命令可以激活本插件的工具。激活后按钮显示当前工具的选中条 |
| 面板 | 命令可以打开本插件的面板 |
| `icon` | 宿主图标名，或包内图片。壳按左侧栏的尺寸来画，插件不提交 HTML |
| `title` | 收纳格子和提示里显示的名字 |
| 默认位置 | 新按钮加在左侧栏这一段的末尾，默认露在栏上，不先藏进收纳 |
| 用户布局 | 用户可以像其它左侧栏按钮一样拖动排序，或收进收纳。插件不能锁住位置 |
| 停用 | 插件关闭或出错后，按钮从左侧栏和收纳里消失 |
| 不可用 | 命令的 `enabled` 为假时按钮变灰，仍占原来的位置 |
| 多个按钮 | 一个插件可以加多颗。栏上放不下时，多出来的进收纳 |

左侧栏按钮的点击只走已注册命令。按钮本身不直接改文档。

### 7.2 各端

桌面、网页、手机都把这颗按钮放在左侧栏。某一端如果暂时没有左侧栏，同一颗按钮出现在该端的工具入口里，命令 ID 不变。插件不按端写两套按钮。

画布三角槽位七端都有。某一端如果暂时不能改布局，已经选好的槽位仍可点击执行，命令 ID 不变。

### 7.3 画布三角槽位

画布上有三个可自定义按钮，对应 `CanvasCorners`：左上、左下、右下。用户从设置里的「自定义布局」进入调整，点一个角，在功能列表里选一项。选好之后，绘画时点这个角上的按钮，就执行这项功能。没选功能的角，绘画时不显示。

功能列表里除了撤销、重做、切换橡皮/笔，还列出已启用插件的命令。每条显示插件名和命令标题。

| 项 | 约定 |
|----|------|
| 选的是什么 | 一条已注册的插件 `Command`。点按钮等于执行这条命令 |
| 谁来选 | 只有用户能把功能放进槽位。插件不能指定自己占哪个角，也不能改用户已经选好的槽位 |
| 和左侧栏 | 同一条命令可以同时出现在左侧栏和某个角上。角上的按钮不要求插件先加左侧栏按钮 |
| 工具和面板 | 命令若会激活工具或打开面板，从角上点下去的效果与从菜单执行相同 |
| 不可用 | 命令的 `enabled` 为假时，这个角上的按钮变灰，点了不执行 |
| 停用 | 插件关闭或出错后，绑着它的角在绘画时隐藏。重新启用后，原来的选择恢复 |
| 记住 | 槽位记住命令 ID。命令已经不存在时，这个角按空槽处理 |
| 调整布局时 | 点角只打开功能列表，不执行命令 |

图库设置里的「插件」页仍然只做安装和管理。把功能放进画布角，走画板的自定义布局。

---

## 8. 声明式界面

Aseprite 的 `Dialog` 由脚本逐个加控件。HCP 改成一次交出控件树，壳来画。不提供 `Dialog:canvas`，不提供插件自绘。

v0 控件：`label`、`button`、`input`、`number`、`slider`、`checkbox`、`radio`、`select`、`color`、`separator`、`row`、`column`。

```python
plugin.panels.add(Panel(
    id="org.example.hello.panel",
    title="Hello",
    location="side",
    build=build,
    on_event=on_event,
))

def build():
    return {
        "type": "column",
        "children": [
            {"type": "input", "id": "name", "label": "Name", "value": "HCP"},
            {"type": "button", "id": "ok", "text": "OK", "tone": "primary"},
        ],
    }
```

| 入口 | 对应 |
|------|------|
| `app.ui.dialog(tree)` | `Dialog` |
| `app.ui.alert(text, buttons)` | `app.alert` |
| `app.ui.notify(text)` | `app.tip` |
| `app.ui.confirm(text)` | 确认框，由壳画 |
| `app.ui.choose_file(...)` | `Dialog:file`，返回文件对象 |

面板位置是 `side`、`bottom`、`modal`、`fullscreen`、`page`、`popup`。`side` 和 `bottom` 都画成可拖动、可改大小的浮窗，窗口始终留在屏幕内。`fullscreen` 用和应用设置相同的居中卡片：遮罩、标题栏、关闭按钮、左侧分类和右侧内容区。它从 `1.3` 起可用，能力名是 `ui.fullscreen`。`page` 是独立页面，铺满画板，画布和绘画工具栏都看不见。左上角始终是壳画的返回，插件不能去掉或改位置。点返回回到原来的画板，作品不关。它从 `1.4` 起可用，能力名是 `ui.page`。`popup` 是贴在按钮旁的小弹窗，外观跟右键调色盘同一套浮出：透明遮罩、深色底、描边和阴影。里面仍是插件控件，不是圆形色轮。左侧栏按钮、收纳里的同一颗按钮，以及用户放进画布角的同一条命令，都会把弹窗锚在刚点的按钮旁。再点一次同一入口，或点弹窗外面，弹窗关掉。它从 `1.4` 起可用，能力名是 `ui.popup`。插件不能假设宽高。面板标题带插件名。危险按钮用 `tone="danger"`，壳再确认一次。

面板里的滑条和下拉在改动时就把 `on_event` 送回插件，不必再等按钮。`on_event` 收到的 `id` 是改动的控件，`values` 是当前全部字段。打开中的面板用 `plugin.panels.refresh(panel_id)` 重画读数。面板没打开时，刷新不会把它打开。用户正在拖的滑条会保住当前值和焦点。这两项从 `1.1` 起可用。

---

## 9. 用户怎样安装

不会写插件的人也要能装上、看懂权限、随时关掉。

安装和管理都放在**图库设置页**。图库设置左侧现有「外观」「应用」，再新增一项「插件」。点「插件」后，右侧就是安装入口和插件列表。

画板里的设置不放插件项。要装插件或管理插件，回到图库，打开设置，再进「插件」。

### 9.1 入口

| 端 | 入口 |
|----|------|
| 全部 | 图库 → 设置 → **插件** → **安装插件**。选 `.hcp-plugin` 或 `.zip` |
| 桌面 | 把文件拖进图库设置的插件页。系统已关联后缀时，双击文件打开 HCP，并进入图库设置的插件页和同一确认页 |
| 网页 | 同一按钮，走浏览器文件选择。包装进应用自己的库 |
| 移动 | 同一入口，用系统文件选择，或从别的应用分享到 HCP。分享进来后仍打开图库设置的插件确认页 |

不提供「把文件夹丢进某个隐藏目录就会自动加载」。

### 9.2 确认页

选中文件后，先只读清单，不运行代码。确认页从上到下：

1. 图标、名称、版本、作者、说明
2. 它会增加什么：命令、面板、左侧栏按钮、工具、格式、笔刷。没有可显示的功能就写明
3. 权限列表，每项一句人话
4. 同 ID 且已装版本更低，先问是否替换。命令 ID 与别的插件重复则拒绝
5. 主按钮 **安装并启用**，次按钮 **安装**，再一个 **取消**

清单损坏、API 版本不合、平台不符，停在这一页并说明原因。不留下半安装状态。

安装成功后回到图库设置的插件列表。若选择了启用，提示它的命令出现在哪个菜单组，以及左侧栏有没有新按钮。

### 9.3 更新

用户再通过 **安装插件** 选一个同 ID、更高版本的包。已装版本更低时，先问「要替换已安装的插件吗？」。确认后才进入确认页，标题改为更新。取消则保留已装副本。权限没有增加时，仍显示权限摘要。权限增加时，新增项要重新确认。更新失败则旧版本继续可用。选中的包版本没有更高时，不替换。

v0 不从网络检查更新，也不另做「检查更新」。网页不能自行读取磁盘。更新就是再选一个文件。

---

## 10. 管理界面

学 Prism Launcher、Modrinth App 这类启动器管模组的方式：一个列表决定启用，用户不用自己找安装目录。

HCP 的插件是整个应用一份。不为每张作品建一套插件配置。以后若要按作品停用，再单独立项。

管理界面就是图库设置页里的「插件」。左侧仍是设置分类：外观、应用、插件。插件的列表和详情画在设置页右侧的内容区，不另开一个设置窗口。

### 10.1 插件页

宽屏：内容区左边是插件列表，右边是详情。窄屏：内容区先显示列表，点一项进入详情。设置页自己的分类栏保持在左侧，或在更窄的屏幕上收成顶部分类。

列表每一行：

- 图标、名称、版本、作者
- 启用开关
- 状态：已启用、已关闭、出错、与当前版本不兼容

列表上方：

- 搜索名称或作者
- 筛选：全部、已启用、已关闭、出错
- 排序：名称、最近安装
- **安装插件**

没有插件时，只显示「还没有插件」和安装按钮。

### 10.2 详情

- 说明、许可证、主页。主页用系统浏览器打开前再确认一次
- 它贡献的命令、面板和左侧栏按钮
- 已授予的权限，每项可单独关掉
- 激活失败时：错误摘要，按钮 **重试**
- **更新**、**卸载**
- 桌面另有 **打开插件文件夹**，打开的是宿主管理的目录，方便备份

卸载要确认。可选「保留本机文件」，或「连同本机文件删除」。本机文件是这个插件的数据和设置。

### 10.3 和启动器同类、HCP 要守的差别

| 启动器里常见 | HCP |
|--------------|-----|
| 开关立即生效 | 开关立即停用或启用。停用后命令从菜单消失，左侧栏按钮也消失 |
| 按游戏版本过滤 | 按 HCP API 版本过滤。不兼容的保持关闭并写明原因 |
| 打开 mods 文件夹 | 仅桌面。网页和移动不暴露这个目录 |
| 依赖缺失标红 | v0 没有插件依赖，不做依赖解析 |
| 一键更新全部 | v0 不做 |
| 模组排序决定加载顺序 | v0 按安装顺序启用。命令冲突在安装时拒绝 |

图库设置里的「插件」就是管理界面。画板设置和画板本身都不另做插件管理或商店入口。

---

## 11. 跨端

| | 桌面 | 网页 | 移动 |
|--|------|------|------|
| 安装 | 选文件、拖入、双击关联 | 选文件 | 选文件或分享 |
| 存放 | 应用数据目录 | IndexedDB | 应用沙箱 |
| 管理页 | 图库设置 → 插件，同一套列表和详情 | 同左 | 同左，详情用整页 |
| 执行 | 核心内 Pyawa | 同一宿主，放在 Worker | 同原生 |
| 音频 | `app.audio` 接到系统音频 | `app.audio` 接到 WebAudio | `app.audio` 接到系统音频 |

缺的能力返回 `Unsupported`。七端都能从图库设置打开「插件」。某一端暂时不能安装时，安装按钮不可用并说明原因，插件页本身仍在。

网页执行仍走核心里的 Pyawa，不在页面另起一套 JS 插件 API。接法见文档仓 `pyawa-host.md`。

---

## 12. 版本、预算与故障

当前宿主 API 是 `1.4.0`。`1.0` 包含命令、面板、文件、任务、事件、笔刷包、工具、格式、图库只读、网络、音频和笔画采样。`1.1` 增加循环播放、播放参数、面板即时回传和打开中刷新。`1.2` 增加当前操作 `app.tool`、选区组合方式，以及 `tool.changed`。`1.3` 增加全屏弹窗 `location="fullscreen"`，并把 `side` / `bottom` 面板画成可移动、可缩放的浮窗。`1.4` 增加独立页面 `location="page"` 和按钮小弹窗 `location="popup"`。当前图层和选区范围仍用原来的 `document.read` 接口。以后每加一块接口，小版本加一。

- API 版本独立于 HCP 版本。`app.version` 是宿主版本，`app.api_version` 是插件 API 版本。
- 同一主版本里只增加对象、方法、字段、权限、贡献种类、事件名和能力名。已经公开的名字不改含义，也不删。改语义或删名字就升主版本。
- 新名字先写进本文，再让宿主实现。插件用 `app.api_version` 和 `app.capabilities` 判断当前宿主有没有这项。
- 插件清单的 `api` 不合当前宿主时，拒绝启用。只使用 `1.0` 的插件写 `">=1.0 <2"`，在以后的 `1.x` 宿主上继续能装。
- 需要更新接口的插件把下限写成那一版，例如 `">=1.1 <2"`。旧宿主拒绝它，并说明版本不合。
- 本版本或本端没有的方法、事件和壳操作返回 `Unsupported`。未授权仍是 `PermissionDenied`。
- 清单和 `contributes` 里多出来的字段，旧宿主忽略。`schemaVersion` 在只做加法时保持 `1`。清单结构本身不兼容时才升 `schemaVersion`。
- 壳内部的操作名不是插件 API。加一个壳操作，只有插件对象上出现了新方法时，才算 API 增加。
- 命令回调有时间预算。超时由宿主 `pa_interrupt`，该插件进入出错并关闭，其它插件继续。仓库里还没有 `pa_interrupt` 时，等当前调用返回后把该插件标为出错并关闭。
- 笔画采样回调超时只停止该插件本笔后续采样，不打断正在画的一笔。
- 每实例有内存上限和存储配额。Pyawa 实例内存上限是 512 MiB。每个插件的偏好、文档外数据和 `plugin-data` 合计不超过 1 MiB。单次文件读取不超过 8 MiB。超过时这次写入或读取失败，插件和宿主都继续可用。
- 当前仍无 `pa_interrupt`。命令超时后，等当前调用返回再关闭该插件。
- 插件抛错时，当前事务回滚，管理页记下错误摘要。
- 插件不能关闭自动保存。文档只能经命令和导出 API 改写，保存仍由核心执行。

---

## 13. 实施顺序

1. 清单校验，不跑代码。
2. 原生能装包，Hello 命令能注册，未授权调用失败。
3. 图库设置页新增「插件」。这一页做安装确认和插件列表：安装、开关、搜索、卸载。
4. 命令、对话框、图层命令、事务、存储。左侧栏按钮和画布三角槽位随命令一起做。
5. 工具、格式、图库只读、网络、音频、笔画采样流。
6. 网页 Worker 对等，管理页同一套。
7. 像素、帧、色板、剪贴板放在上面这些稳定之后。
8. 再往后的接口仍按第 12 节加小版本。不为某一个产品功能单开一套 API，也不把第 7 步当成接口的终点。

确认页必须在对普通用户开放安装之前完成。最小列表可以和 Hello 宿主同一阶段做。

---

## 14. 不做

- 不把 Aseprite 的 Lua API 逐函数翻译过来。
- 不给插件任意路径、原始 socket、进程、退出应用。
- 不做插件商店、账号购买、自动更新。
- 不做 HTML 对话框，不做插件自绘画布控件。
- 不让插件替换笔刷引擎。
- 不为联机、批处理单开接口。
- v0 不开放像素。
- 不做按作品切换的插件配置档。
- 不让插件在顶栏、右侧栏、画布角或图库里自己加按钮。用户把插件命令选进画布上已有的三个槽位，不在此列。
- 不把插件 API 做成一组面向过程的模块函数。插件自己的代码可以放在一个主 class 上。
- 不把 WebAudio 的 `AudioContext` 或系统音频句柄交给插件。
- 不让笔画采样回调挡住当前笔画。

---

## 15. `app.document.animation.*`（Lua 5.4 通用动画接口）

供插件读写文档动画元数据的通用接口，复用 `document.read` / `document.write` 权限，不包含垂直业务命名：

- `app.document.animation.info()`（`document.read`）：返回 `{ enabled, fps, frame_count, current, audio, markers, tags }`。
- `app.document.animation.list_markers()`（`document.read`）：返回按帧号排序的时间轴标记列表。
- `app.document.animation.frame_for_ms(ms)`（`document.read`）：按当前 `fps` 与 `audio.offset_ms` 将毫秒时间戳换算为钳位后的帧索引。
- `app.document.animation.set_marker(frame, label, color)`（`document.write`）：创建或更新指定帧的时间轴标记。
- `app.document.animation.delete_marker(frame)`（`document.write`）：删除指定帧的时间轴标记。
- `app.document.animation.set_tag(spec)`（`document.write`）：创建或更新命名帧段 Tag（`{ id?, name, start, end_frame, color? }`）。
- `app.document.animation.delete_tag(id)`（`document.write`）：删除指定 `id` 的帧段 Tag。
- `app.document.animation.link_cel(layer_index, source_frame, target_frame)`（`document.write`）：将 `target_frame` 链接至 `source_frame` 的像素缓冲（引用赛璐璐）。

示例插件位于仓库根目录 `plugins/`：`lrc-markers`（LRC 歌词打点）、`bpm-markers`（BPM 节拍打点）、`loop-cel-filler`（循环引用铺帧）。

---

**文档版本：** 1.6  
**日期：** 2026-12-22
