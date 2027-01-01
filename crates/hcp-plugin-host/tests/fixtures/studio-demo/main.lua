-- SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
--
-- SPDX-License-Identifier: MPL-2.0

local fmt = require("util.format")

local state = {
  gain = 0.65,
  live = true,
  last_sample_at = 0,
  stroke_count = 0,
}

local function build_tree()
  return {
    type = "tabs",
    id = "studio.tabs",
    children = {
      {
        type = "column",
        id = "tab.monitor",
        label = "监控",
        children = {
          { type = "label", id = "lbl.status", text = "落笔即可实时驱动电平条" },
          { type = "meter", id = "meter.pressure", label = "压感", value = 0 },
          { type = "slider", id = "slider.gain", label = "灵敏度", min = 0.1, max = 2.0, step = 0.05, value = state.gain },
          { type = "checkbox", id = "chk.live", label = "实时反馈", value = state.live },
          { type = "separator" },
          {
            type = "row",
            id = "row.actions",
            children = {
              { type = "button", id = "btn.layer", label = "新建图层", tone = "primary" },
              { type = "button", id = "btn.save", label = "保存偏好", tone = "ghost" },
            },
          },
        },
      },
      {
        type = "column",
        id = "tab.about",
        label = "关于",
        children = {
          { type = "label", id = "lbl.count", text = "已采样笔划: " .. tostring(state.stroke_count) },
          { type = "label", id = "lbl.clock", text = string.format("运行时间: %.2fs", os.clock()) },
          { type = "label", id = "lbl.gain", text = "当前灵敏度: " .. fmt.percent(state.gain / 2.0) },
        },
      },
    },
  }
end

function activate(plugin)
  local saved = plugin.preferences.get()
  if type(saved) == "table" then
    if type(saved.gain) == "number" then state.gain = saved.gain end
    if type(saved.live) == "boolean" then state.live = saved.live end
  end

  plugin.panels.register({
    id = "studio.panel",
    title = "Studio Demo",
    location = "window",
    width = 300,
    height = 320,
    resizable = true,
    remember_bounds = true,
    tree = build_tree(),
    on_event = function(ev)
      local num = tonumber(ev.value)
      if ev.id == "slider.gain" and num ~= nil then
        state.gain = num
        plugin.preferences.set({ gain = state.gain, live = state.live })
        app.panels.patch("studio.panel", {
          ["lbl.gain"] = "当前灵敏度: " .. fmt.percent(state.gain / 2.0),
        })
      elseif ev.id == "chk.live" and type(ev.value) == "boolean" then
        state.live = ev.value
        plugin.preferences.set({ gain = state.gain, live = state.live })
      elseif ev.id == "studio.tabs" and ev.value == "tab.about" then
        app.panels.patch("studio.panel", {
          ["lbl.count"] = "已采样笔划: " .. tostring(state.stroke_count),
          ["lbl.clock"] = string.format("运行时间: %.2fs", os.clock()),
          ["lbl.gain"] = "当前灵敏度: " .. fmt.percent(state.gain / 2.0),
        })
      elseif ev.id == "btn.layer" then
        app.document.add_layer("Demo " .. tostring(os.time()))
        app.notify("已新建演示图层", "info")
      elseif ev.id == "btn.save" then
        plugin.preferences.set({ gain = state.gain, live = state.live })
        app.notify("偏好已保存", "info")
      end
    end,
  })

  plugin.commands.register(Command({
    id = "studio.open",
    title = "打开演示面板",
    run = function()
      app.panels.open("studio.panel", {
        title = "Studio Demo",
        location = "window",
        width = 300,
        height = 320,
        tree = build_tree(),
      })
    end,
  }))

  plugin.commands.register(Command({
    id = "studio.addLayer",
    title = "新建时间戳图层",
    run = function()
      app.document.add_layer("Demo " .. tostring(os.time()))
      app.notify("已创建时间戳图层", "info")
    end,
  }))

  plugin.on_stroke_samples(function(samples)
    if not state.live or type(samples) ~= "table" then return end
    local last = samples[#samples]
    if not last then return end
    if last.phase == "down" then
      state.stroke_count = state.stroke_count + 1
    end
    local now = os.clock()
    if now - state.last_sample_at < 0.03 and last.phase == "move" then
      return
    end
    state.last_sample_at = now
    local level = fmt.clamp01((last.pressure or 0) * state.gain)
    app.panels.patch("studio.panel", {
      ["meter.pressure"] = level,
    })
  end)
end
