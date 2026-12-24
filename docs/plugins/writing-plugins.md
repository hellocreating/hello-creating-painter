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

## 沙箱与安全限制

- 禁用 `io`、`os`、`debug`、`package`、`require`、`loadfile`、`dofile`。
- 所有写文档、网络、文件、面板与音频操作均通过清单权限声明与宿主能力代理校验。
- 每次回调均有指令预算（fuel limit）；死循环将触发 `BudgetExceeded` 并自动停用插件。
