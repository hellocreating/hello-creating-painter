<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

# 编写 HCP 插件

> **更新时间：** 2026-12-23 23:40 +0800  
> **读者：** 想给 Hello Creating! Painter 写插件的人。  
> **完整约定：** 字段、权限和对象以 [`docs/architecture/plugin-api.md`](../architecture/plugin-api.md) 为准。本文说明插件是什么，以及怎样写出第一个能安装的包。

插件是可安装的包。它给画板增加命令、面板、工具、导入导出格式或笔刷预设。用户在图库设置里安装，并自己决定开不开。

插件用 [Pyawa](https://github.com/pyawa-lang/pyawa) 运行。写法接近 Python。不要假设完整的 CPython 标准库，也不要 `import` 本机模块。宿主注入 `app`，并在启用时把 `plugin` 交给你的 `activate`。

当前宿主 API 是 `1.5.0`。下面这些已经能用：

- 菜单命令、左侧栏按钮、快捷键
- 对话框、面板、提示、全屏弹窗、独立页面、按钮小弹窗、数字键盘
- 读改当前作品的图层和选区
- 知道用户当前选中的笔刷、橡皮、图层、选区工具或其它画布操作
- 用当前笔刷画一笔
- 插件自己的偏好，以及跟作品走的数据
- 用户当场选中的文件
- 笔刷预设包
- 导入、导出格式
- 图库只读、限定域名的 HTTPS 请求、音频
- 循环播放，以及播放中的增益、速度和纸面粗糙度
- 已授权时读取正在绘制的笔画采样
- 面板滑条和下拉改动即回传，打开中的面板可以刷新读数

现在还不能做的：

- 直接读写像素。滤镜要等以后的 `Layer.pixels`
- 动画帧、色板、剪贴板
- 改图库里的文件夹和作品
- 往界面上贴 HTML，或自己画控件
- 替换笔刷引擎，或读写任意磁盘路径

## 一个包里有什么

分发文件是 zip，后缀 `.hcp-plugin`。`plugin.json` 必须在压缩包根上。

```text
plugin.json
main.py
i18n/zh-CN.json
brushes/*.abcbru
```

当前宿主要求清单写出 `entry`，包里也要有对应的入口文件。只增加笔刷时，入口里的 `activate` 可以什么都不注册。

| 文件 | 作用 |
|------|------|
| `plugin.json` | 名称、版本、权限，以及这个包会增加什么 |
| `main.py` | 启用时注册命令、面板、工具和格式 |
| `i18n/zh-CN.json` | 可选文案。用 `app.i18n.t("key")` 读取 |
| `brushes/*.abcbru` | 笔刷预设 |

## 先写一个 Hello 插件

建一个文件夹，放入下面两个文件。

`plugin.json`：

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
  "permissions": ["document.read", "document.write"],
  "author": "你的名字",
  "license": "MPL-2.0",
  "description": "加一条命令，确认后新建一个图层。",
  "contributes": {
    "commands": [{ "id": "org.example.hello.run", "title": "Hello" }],
    "railButtons": [{ "id": "org.example.hello.rail", "title": "Hello", "command": "org.example.hello.run" }]
  }
}
```

`main.py`：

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
        plugin.rail.add(RailButton(
            id="org.example.hello.rail",
            title="Hello",
            icon="extension",
            command=plugin.commands.get("org.example.hello.run"),
        ))

    def run(self):
        self.plugin.preferences["count"] += 1
        if not app.ui.confirm("新建一个 Hello 图层？"):
            return
        app.document.layers.add("Hello")
        app.ui.notify("已经加上图层")

    def enabled(self):
        return True

    def deactivate(self, plugin):
        pass
```

`id` 用反向域名，并且全局唯一。命令 ID 也要唯一。清单里的 `contributes` 必须和 `activate` 里真正注册的内容对上，否则启用失败。

`activate` 只做注册。真正改作品的代码放在命令的 `run` 里。宿主会在 `run` 外包一层事务，这一次命令里的修改可以一次撤销。

有 `mainClass` 时，宿主只建这一个实例。命令、面板和工具的回调可以是这个实例上的方法，状态放在 `self` 上。不写 `mainClass` 时，入口模块提供 `activate(plugin)` 和 `deactivate(plugin)` 函数。

仓库里的完整样例在 `crates/hcp-plugin-host/tests/fixtures/hello/`。

## 打包和安装

在插件文件夹里执行：

```bash
zip -r hello.hcp-plugin plugin.json main.py
```

如果还有 `i18n` 或 `brushes`，把这些目录一并打进去。打开压缩包时，应直接看到 `plugin.json`，而不是外面再套一层文件夹。

安装：

1. 回到图库，打开设置，进入 **插件**。
2. 点 **安装插件**，选中 `.hcp-plugin`。
3. 若已装同一插件且版本更低，先问是否替换。确认后才进入确认页；取消则保留原来的包。
4. 确认页只读清单，不先运行代码。看清它会增加什么、需要哪些权限。
5. 选 **安装并启用**，或只安装、稍后再打开。

启用后，画板 **更多** 菜单在 **返回图库** 上方出现 **插件**。点开后是已启用的插件。没有已启用插件时，这颗按钮不出现。声明了左侧栏按钮的，左侧栏也会多出这颗按钮。用户还可以在自定义布局里，把这条命令放到画布角上的槽位。

停用后，命令和按钮消失。卸载前会再确认一次：可以保留本机文件，或把插件和本机文件一起删除。

画板里的设置不管理插件。要开关或卸载，回到图库设置。

## 清单里要写清的字段

| 字段 | 怎么写 |
|------|--------|
| `schemaVersion` | `1` |
| `id` | 反向域名 |
| `name` / `version` | 展示名，以及插件自己的版本 |
| `api` | 只用当前接口时写 `">=1.0 <2"` |
| `runtime` | `pyawa` |
| `entry` | 包内相对路径，例如 `main.py` |
| `mainClass` | 可选。入口文件里的主 class 名 |
| `permissions` | 需要的权限。没写的能力，调用时失败 |
| `contributes` | 命令、面板、左侧栏按钮、工具、格式、笔刷。安装页按这份清单展示 |
| `platforms` | 可选。不写则七端都能装 |

以后如果用到更新的接口，把 `api` 的下限写成引入那项接口的版本。旧宿主会拒绝启用，并说明版本不合。

## 权限

默认没有额外能力。每次调用都检查当前授权。用户在插件详情里关掉一项后，下一次调用立即失败。

| 权限 | 用户看到的说法 |
|------|----------------|
| `document.read` | 查看当前作品的图层和选区 |
| `document.write` | 修改作品。修改可以撤销 |
| `document.export` | 导出图片或工程副本 |
| `files.read:user-selected` / `files.write:user-selected` | 读或写用户当场选中的文件 |
| `network:<域名>` | 访问列出的网站 |
| `ui.panel` | 在界面上增加面板 |
| `audio.output` / `audio.input` | 播放声音，或使用麦克风 |
| `input.stroke` | 查看正在绘制的笔画 |

读自己的包、读写自己的 `plugin-data`，安装时就会授予。确认页用一句「可以使用自己的插件数据」带过。

没有权限时抛出 `PermissionDenied`。这一端或这一版没有这项能力时抛出 `Unsupported`。

像素、动画帧、剪贴板和图库写入的权限已经留在规范里，当前宿主还不能用。

## 命令出现在哪里

用户只从这些入口使用插件功能：

- 画板 **更多** 菜单里的 **插件**
- 左侧栏按钮，或收纳里的同一颗按钮
- 命令自己的快捷键
- 打开后的插件面板
- 先选中的插件工具
- 用户放进画布角槽位的命令

插件不能往顶栏、右侧栏、图库，或画布上另外的位置加按钮。

```python
plugin.commands.add(Command(
    id="org.example.hello.run",
    title="Hello",
    group="document",
    run=self.run,
    shortcut="Ctrl+Alt+H",
    enabled=self.enabled,
))
```

`group` 用 `document`、`layer`、`selection`、`gallery` 或 `plugin`。`enabled` 必须快，并且不要在里面改作品。快捷键只是默认值，和已有按键冲突时让位。

左侧栏按钮必须指向本插件已经声明的命令。点按钮等于执行这条命令。

```python
plugin.rail.add(RailButton(
    id="org.example.hello.rail",
    title="Hello",
    icon="extension",
    command=plugin.commands.get("org.example.hello.run"),
))
```

`app.commands.run` 可以调用宿主公开的命令，例如 `document.undo`、`layer.new`、`selection.all`。

## 改当前作品

读作品要有 `document.read`，改作品要有 `document.write`。

```python
doc = app.document
layer = doc.layers.active
doc.layers.add("上色")
layer.opacity = 0.4
doc.selection.rect(10, 10, 64, 64)
```

常用读取：`doc.width`、`doc.height`、`doc.title`、`layer.name`、`layer.visible`、`layer.locked`、`layer.opacity`、`doc.selection.bounds`、`doc.selection.empty`、`doc.selection.mode`。

当前选中的操作读 `app.tool`。画板打开后就能读，不必再要一项权限：

```python
app.tool.id             # brush、eraser、selectRect、plugin …
app.tool.kind           # paint、erase、select、view、plugin …
app.tool.plugin         # 插件工具的插件 ID，宿主工具为空
app.tool.plugin_tool
app.tool.selection_mode
```

长按取色不会改 `app.tool`。切换工具时订阅 `tool.changed`，切换图层时订阅 `layer.activated`，选区变化时订阅 `selection.changed`。

多步修改要收成一次撤销时：

```python
with doc.transaction("降低透明度"):
    doc.layers.active.opacity = 0.4
```

事务里抛错，这一笔会回滚。插件不能自己写 `.hcpcan`。保存和关闭由宿主执行。

跟这张作品走、并且只属于本插件的数据，放在 `doc.plugin_data`。它会随工程文件保存。

## 对话框和面板

界面是一棵控件树，由宿主来画。控件类型：`label`、`button`、`input`、`number`、`slider`、`checkbox`、`radio`、`select`、`color`、`separator`、`row`、`column`。

```python
result = app.ui.dialog({
    "type": "column",
    "children": [
        {"type": "input", "id": "name", "label": "名称", "value": "Hello"},
        {"type": "button", "id": "ok", "text": "确定", "tone": "primary"},
    ],
})
```

短提示用 `app.ui.notify("已经完成")`。需要用户点一下的说明用 `app.ui.alert("完成")`。

手机和平板上，对话框和面板里的 `number` 框会使用宿主数字键盘。插件也可以自己打开这套键盘：

```python
count = app.ui.keypad(value=4, min=1, max=20, integer=True)
if count is None:
    return
```

确认后得到数字，取消得到空。先看 `app.capabilities` 里有没有 `ui.keypad`。

面板要有 `ui.panel`，并且写进 `contributes.panels`。面板由一条命令打开。

```python
plugin.panels.add(Panel(
    id="org.example.hello.panel",
    title="Hello",
    location="side",
    build=self.build,
    on_event=self.on_event,
))

def build(self):
    return {
        "type": "column",
        "children": [{"type": "button", "id": "ok", "text": "确定"}],
    }

def on_event(self, event):
    app.ui.notify("点了面板")

def open_panel(self):
    self.plugin.panels.open("org.example.hello.panel")
```

`location` 可以是 `side`、`bottom`、`modal`、`fullscreen`、`page` 或 `popup`。`side` 和 `bottom` 是可拖动、可改大小的浮窗。`fullscreen` 和应用设置用同一套居中卡片：标题、关闭、左侧分类和右侧内容，适合设置页。`page` 铺满画板，左上角固定返回，点了回到画板。`popup` 是贴在左侧栏按钮或画布角按钮旁的小弹窗，外观跟调色弹出盘一样浮出，里面仍是普通控件。不要假设面板的宽高。

滑条和下拉一改就会进 `on_event`。读数变了就调用 `plugin.panels.refresh("org.example.hello.panel")`，不要为了刷新再等一颗按钮。面板没打开时，这次刷新不会把它打开。

## 偏好和文件

`plugin.preferences` 在关闭应用后仍然保留。每个插件的偏好、作品外数据和 `plugin-data` 合计不超过 1 MiB。

```python
plugin.preferences["count"] = plugin.preferences.get("count", 0) + 1
app.fs.plugin_data.file("note.txt").write_text("ok")
text = app.fs.plugin_data.file("note.txt").read_text()
```

路径相对授权目录，不能写 `..`，也不能写绝对路径。单次读取不超过 8 MiB。

要读用户的文件时，先声明 `files.read:user-selected`，再让用户选：

```python
picked = app.ui.choose_file(mode="open", extensions=["png"])
name = picked.name
data = picked.read_text()
```

插件拿到的是文件名和内容，不是磁盘路径。用户取消时，这次选择失败。

读自己包里的文件：

```python
raw = app.fs.package.file("i18n/zh-CN.json").read_text()
pcm = app.fs.package.file("sounds/pencil.wav").read()
data = bytes(pcm)
```

包内 `read()` 返回 `bytearray`。`bytes(...)` 得到可以切片、按下标取整数、并和 `b"RIFF"` 比较的字节序列。切片结果仍可按下标取整数。

## 工具和笔画

工具要写进 `contributes.tools`。用户不会在笔刷列表里直接看到它。先提供一条命令，由这条命令选中工具，之后画布上的指针交给 `on_pointer`。

```python
plugin.tools.add(Tool(
    id="org.example.stamp",
    title="Stamp",
    icon="star",
    on_pointer=self.on_pointer,
))

def run(self):
    self.plugin.tools.select("org.example.stamp")

def on_pointer(self, sample):
    if sample.phase == "down":
        self.stroke = app.document.layers.active.stroke()
        self.stroke.add(sample)
    elif sample.phase == "move" and self.stroke is not None:
        self.stroke.add(sample)
    elif sample.phase == "up" and self.stroke is not None:
        self.stroke.add(sample)
        self.stroke.end()
        self.stroke = None
    elif sample.phase == "cancel":
        self.stroke = None
```

`sample` 的坐标是文档像素。`phase` 是 `down`、`move`、`up` 或 `cancel`。还可以读 `pressure`、`speed`、`tilt_x`、`tilt_y`。

插件交出点列，由当前笔刷来画。从按下到抬起是一条撤销记录。不要在指针回调里改像素。

只想旁观用户正在画的笔画时，声明 `input.stroke`，再订阅：

```python
app.document.events.on("stroke.samples", self.on_samples)
```

这条流是只读的。插件来不及时，宿主丢掉中间的采样，当前这一笔继续画。订阅可以写在 `activate` 里。图库里启用时还没有打开画板，这时碰 `app.document` 只会拿到事件订阅，不会去读作品数据。

连续书写音不要在采样回调里 `write` 音频。先在用户点过的命令里 `open`，笔画按下时 `session.loop(...)`，移动时只 `session.set(gain=..., rate=..., roughness=...)`，抬笔 `session.stop()`。示例在 [`docs/plugins/examples/stroke-sound/`](examples/stroke-sound/)。

## 笔刷包

只增加笔刷预设时，清单写出路径，并保留一个空的入口。启用后这些预设出现在笔刷列表里，停用后消失。

```json
{
  "schemaVersion": 1,
  "id": "org.example.brushes",
  "name": "Brushes",
  "version": "1.0.0",
  "api": ">=1.0 <2",
  "runtime": "pyawa",
  "entry": "main.py",
  "permissions": [],
  "contributes": {
    "brushes": [{ "id": "org.example.brushes.pack", "title": "Pack", "path": "brushes/pack.abcbru" }]
  }
}
```

```python
def activate(plugin):
    pass

def deactivate(plugin):
    pass
```

预设文件的格式与宿主自己的 `.abcbru` 相同。插件不能替换笔刷引擎。

## 导入和导出

格式要写进 `contributes.formats`。扩展名不能占用宿主已有的 `hcpcan`、`psd`、`png`、`jpeg`、`jpg`、`webp`。

```python
def probe(header):
    data = header.get("bytes") or []
    if len(data) >= 4 and data[0] == 76 and data[1] == 73 and data[2] == 84 and data[3] == 69:
        return 100
    return 0

def load(stream):
    stream.read()
    app.documents.create(8, 8, "Lite")

def save(doc, stream):
    stream.write([76, 73, 84, 69])

def activate(plugin):
    plugin.formats.add_importer(Importer(
        id="org.example.lite",
        extensions=["lite"],
        probe=probe,
        load=load,
    ))
    plugin.formats.add_exporter(Exporter(
        id="org.example.lite",
        extensions=["lite"],
        save=save,
    ))
```

导入时，插件根据文件头打分，再新建文档。导出时，插件把当前作品写入宿主给的流。文件选择和保存位置由宿主处理。仓库样例在 `crates/hcp-plugin-host/tests/fixtures/lite/`。

## 事件

```python
app.events.on("document.changed", self.on_changed)
app.events.on("command.before", self.on_before)
```

| 事件 | 什么时候到 |
|------|------------|
| `document.changed` | 作品被改过。载荷里有是否来自撤销 |
| `document.activated` | 当前作品切换 |
| `layer.activated` | 当前图层切换 |
| `selection.changed` | 选区变化 |
| `tool.changed` | 当前画布操作切换。载荷有 `id`、`kind`、`plugin`、`pluginTool` |
| `color.foreground` / `color.background` | 前景色或背景色变化 |
| `command.before` | 命令执行前。处理函数返回 `cancel` 可以取消这一次 |
| `command.after` | 命令执行后 |

事件处理里不要做很慢的事。笔画不等待插件。

## 其它已经能用的能力

- `app.color.foreground`、`app.color.background`：只读，分量 0 到 255
- `app.brush`：只读的当前笔刷
- `app.tool`：只读的当前选中操作
- `app.gallery.folders`、`app.gallery.documents()`、`app.gallery.thumbnail(id)`：只读图库
- `app.net.fetch(url)`：只允许清单里的域名，并且只用 HTTPS
- `app.audio.open(output=True)`：插件自己播放或采集。网页在浏览器还不允许出声时，打开会失败，用户再点一次命令后可以重试
- `session.loop(pcm)` / `session.loop()` / `session.stop()` / `session.set(gain=, rate=, roughness=)`：循环播放和只改参数。省略 `pcm` 时宿主播放一小段纸面摩擦声
- `app.tasks.map(items, fn, title="导出")`：长任务。用户取消后，下一项收到取消
- `app.platform`、`app.locale`、`app.api_version`、`app.capabilities`：判断当前宿主
- `app.log("...")`：写一条宿主日志

## 出错时先看这些

- 安装页提示清单损坏、API 不合或命令 ID 重复：先改 `plugin.json`，再重新选择文件。
- 列表里显示出错：打开详情看摘要。常见原因是 `contributes` 和 `activate` 对不上，或 `mainClass` 名字写错。
- 命令执行失败：检查权限是否声明，以及当前有没有打开的作品。
- 命令超时：宿主会关掉这个插件，其它插件继续可用。把耗时工作拆短，长任务交给 `app.tasks`。
- 用户关掉某项权限后，对应调用会失败。这是预期行为。

同一主版本里，已经公开的名字不会改含义。插件可以用 `app.capabilities` 判断某项能力在不在，不要按某一个壳的内部名字来写。

字段、事件载荷和以后新增的接口，继续看 [`docs/architecture/plugin-api.md`](../architecture/plugin-api.md)。
