<!-- SPDX-FileCopyrightText: 2026 baitang_bt -->
<!-- SPDX-License-Identifier: MPL-2.0 -->

# 编写 HCP Lua 插件

HCP 插件运行在 `crates/hcp-plugin-host` 提供的沙箱化 **Lua 5.4** 运行时（`mlua` + vendored 官方 Lua 5.4）中，原生端与 Web（WASM）端共用同一套宿主与权限模型。

> 旧版 `runtime: "pyawa"` 已废弃，仅作历史参考。

## 最小插件结构

```text
my-plugin.hcp-plugin (ZIP)
├── plugin.json
└── main.lua
```

### `plugin.json`

```json
{
  "schemaVersion": 1,
  "id": "org.example.hello-lua",
  "name": "Hello Lua",
  "version": "1.0.0",
  "api": ">=1.0 <2",
  "runtime": "lua",
  "entry": "main.lua",
  "permissions": ["document.read", "document.write"],
  "contributes": {
    "commands": [
      { "id": "hello.addLayer", "title": "新建测试图层" }
    ]
  }
}
```

### `main.lua`

```lua
function activate(plugin)
  plugin.commands.register(Command({
    id = "hello.addLayer",
    title = "新建测试图层",
    run = function()
      app.document.add_layer("来自 Lua")
      app.notify("已创建图层", "info")
    end,
    enabled = function()
      return true
    end,
  }))
end
```

## 窗口与面板（参考 Aseprite `Dialog` 模型）

需要声明 `"ui.panel"` 权限。`location` 支持以下模式：

- `"window"`（默认，兼容 `"side"` / `"bottom"`）：可拖拽、可缩放、记住位置与尺寸的非阻塞浮窗。
- `"page"`（兼容 `"fullscreen"`）：切页后的全屏整页窗口，带返回栏并复用 `SettingsDialog` 导航风格。顶层控件为 `tabs` 时会自动提升为左侧/顶部页签导航。
- `"popup"`：紧贴触发按钮（左侧栏、画布角、更多菜单）弹出的小浮层，自动避让视口边缘并支持再次点击切换关闭。
- `"modal"`：居中模态对话框，直接复用主应用 `openDialog`。

`plugin.panels.register` 与 `app.panels.open(id, opts)` 均支持可选窗口参数：`width`、`height`、`min_width`、`min_height`、`resizable`、`remember_bounds`。可用 `app.panels.close(id)` 主动关闭。

控件树支持：`label`、`button`（`tone`: `primary` / `danger` / `ghost`）、`input`、`number`、`slider`（附带实时读数）、`checkbox`、`radio`、`select`、`color`、`separator`、`row`、`column`、`tabs`。

```lua
plugin.panels.register({
  id = "tools.panel",
  title = "工具参数",
  location = "window", -- 或 "page" / "popup" / "modal"
  width = 300,
  height = 360,
  resizable = true,
  remember_bounds = true,
  on_event = function(ev)
    app.log(ev.id)
  end,
})
```

## 沙箱与安全限制

- 禁用 `io`、`os`、`debug`、`package`、`require`、`loadfile`、`dofile`。
- 所有写文档、网络、文件、面板与音频操作均通过清单权限声明与宿主能力代理校验。
- 每次回调均有指令预算（fuel limit）；死循环将触发 `BudgetExceeded` 并自动停用插件。
