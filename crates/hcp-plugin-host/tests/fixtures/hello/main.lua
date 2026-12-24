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
