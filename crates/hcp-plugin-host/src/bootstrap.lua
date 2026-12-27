-- SPDX-FileCopyrightText: 2026 baitang_bt
-- SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
--
-- SPDX-License-Identifier: MPL-2.0

-- HCP Lua plugin API bootstrap.
-- Provides the exact same logical surface as the legacy bootstrap.py:
--   plugin, app, Command, RailButton, Tool, Importer, Exporter, PointerSample

local _commands = {}
local _rails = {}
local _tools = {}
local _importers = {}
local _exporters = {}
local _panels = {}
local _events = {}
local _sample_handlers = {}
local _task_items = {}
local _preferences = {}
local _plugin_data = {}

if type(tonumber) ~= "function" then
  local _digits = { ["0"]=0,["1"]=1,["2"]=2,["3"]=3,["4"]=4,["5"]=5,["6"]=6,["7"]=7,["8"]=8,["9"]=9 }
  function tonumber(v)
    if type(v) == "number" then return v end
    if type(v) ~= "string" then return nil end
    local neg = false
    local i = 1
    local len = #v
    if i <= len and string.sub(v, i, i) == "-" then
      neg = true
      i = i + 1
    end
    local n = 0
    local seen = false
    while i <= len do
      local d = _digits[string.sub(v, i, i)]
      if d ~= nil then
        n = n * 10 + d
        seen = true
        i = i + 1
      else
        break
      end
    end
    if not seen then return nil end
    return neg and -n or n
  end
end

local function _shell(payload)
  local raw = _hcp_shell(_json_dumps(payload))
  local result = _json_loads(raw)
  if type(result) ~= "table" or not result.ok then
    local msg = (type(result) == "table" and result.error) or "宿主调用失败"
    error(msg, 2)
  end
  return result
end

function Command(spec)
  return {
    id = spec.id,
    title = spec.title or spec.id,
    group = spec.group or "plugin",
    run = spec.run,
    enabled = spec.enabled,
    checked = spec.checked,
    shortcut = spec.shortcut,
  }
end

function RailButton(spec)
  return {
    id = spec.id,
    title = spec.title or spec.id,
    icon = spec.icon or "",
    command = spec.command or "",
  }
end

function Tool(spec)
  return {
    id = spec.id,
    title = spec.title or spec.id,
    icon = spec.icon or "",
    on_pointer = spec.on_pointer,
  }
end

function Importer(spec)
  return {
    id = spec.id,
    extensions = spec.extensions or {},
    probe = spec.probe,
    load = spec.load,
  }
end

function Exporter(spec)
  return {
    id = spec.id,
    extensions = spec.extensions or {},
    save = spec.save,
  }
end

function PointerSample(data)
  data = data or {}
  local pressure = data.pressure
  if pressure == nil then pressure = 0.5 end
  return {
    phase = data.phase or "move",
    x = data.x or 0,
    y = data.y or 0,
    pressure = pressure,
    speed = data.speed or 0,
    tilt_x = data.tilt_x or 0,
    tilt_y = data.tilt_y or 0,
    time = data.time or 0,
    pointer_type = data.pointer_type or "mouse",
    eraser = data.eraser and true or false,
  }
end

app = {
  notify = function(message, level)
    _shell({ op = "ui.notify", message = tostring(message or ""), level = level or "info" })
  end,
  log = function(message)
    _hcp_log(tostring(message or ""))
  end,
  document = {
    info = function()
      _hcp_require("document.read")
      return _shell({ op = "document.snapshot" })
    end,
    add_layer = function(name)
      _hcp_require("document.write")
      return _shell({ op = "layer.new", name = name or "Layer" })
    end,
    undo = function()
      _hcp_require("document.write")
      return _shell({ op = "document.undo" })
    end,
    redo = function()
      _hcp_require("document.write")
      return _shell({ op = "document.redo" })
    end,
    create = function(width, height)
      _hcp_require("document.write")
      return _shell({ op = "documents.create", width = width or 1024, height = height or 1024 })
    end,
    animation = {
      -- Returns the document animation state snapshot (fps, frame_count, current, audio, markers, tags).
      info = function()
        _hcp_require("document.read")
        return _shell({ op = "animation.info" })
      end,
      -- Lists all timeline markers sorted by frame index.
      list_markers = function()
        _hcp_require("document.read")
        local res = _shell({ op = "animation.info" })
        return res.markers or {}
      end,
      -- Creates or updates a timeline marker at `frame` with optional `label` and hex `color`.
      set_marker = function(frame, label, color)
        _hcp_require("document.write")
        return _shell({
          op = "animation.marker.set",
          frame = (tonumber(frame) or 0) // 1,
          label = tostring(label or ""),
          color = color and tostring(color) or nil,
        })
      end,
      -- Deletes the timeline marker at `frame`, if present.
      delete_marker = function(frame)
        _hcp_require("document.write")
        return _shell({
          op = "animation.marker.delete",
          frame = (tonumber(frame) or 0) // 1,
        })
      end,
      -- Creates or updates a named frame tag covering `[start, end_frame]`.
      set_tag = function(spec)
        _hcp_require("document.write")
        spec = spec or {}
        return _shell({
          op = "animation.tag.set",
          id = spec.id and tostring(spec.id) or nil,
          name = tostring(spec.name or ""),
          start = (tonumber(spec.start) or 0) // 1,
          end_frame = (tonumber(spec.end_frame or spec["end"]) or 0) // 1,
          color = spec.color and tostring(spec.color) or nil,
        })
      end,
      -- Deletes a frame tag by `id`.
      delete_tag = function(id)
        _hcp_require("document.write")
        return _shell({ op = "animation.tag.delete", id = tostring(id or "") })
      end,
      -- Links `target_frame` to share the pixel buffer of `source_frame` on `layer_index`.
      link_cel = function(layer_index, source_frame, target_frame)
        _hcp_require("document.write")
        return _shell({
          op = "animation.cel.link",
          layer_index = (tonumber(layer_index) or 0) // 1,
          source_frame = (tonumber(source_frame) or 0) // 1,
          target_frame = (tonumber(target_frame) or 0) // 1,
        })
      end,
      -- Converts a timestamp in milliseconds to a clamped frame index using current fps and audio offset.
      frame_for_ms = function(ms)
        _hcp_require("document.read")
        local info = _shell({ op = "animation.info" })
        local fps = tonumber(info.fps) or 12
        local count = tonumber(info.frame_count) or 1
        local offset = 0
        if type(info.audio) == "table" and info.audio.offset_ms ~= nil then
          offset = tonumber(info.audio.offset_ms) or 0
        end
        local frame = (((tonumber(ms) or 0) - offset) * fps / 1000.0 + 0.5) // 1
        if frame < 0 then return 0 end
        if frame >= count then return count - 1 end
        return frame
      end,
    },
  },
  tools = {
    select = function(id)
      return _shell({ op = "tool.select", id = tostring(id or "") })
    end,
  },
  panels = {
    open = function(id, opts)
      _hcp_require("ui.panel")
      local payload = { op = "panel.open", id = tostring(id or "") }
      if type(opts) == "table" then
        if opts.title ~= nil then payload.title = tostring(opts.title) end
        if opts.location ~= nil then payload.location = tostring(opts.location) end
        if opts.tree ~= nil then payload.tree = opts.tree end
        if opts.width ~= nil then payload.width = opts.width end
        if opts.height ~= nil then payload.height = opts.height end
        if opts.min_width ~= nil then payload.minWidth = opts.min_width end
        if opts.min_height ~= nil then payload.minHeight = opts.min_height end
        if opts.resizable ~= nil then payload.resizable = opts.resizable and true or false end
        if opts.remember_bounds ~= nil then payload.rememberBounds = opts.remember_bounds and true or false end
      end
      return _shell(payload)
    end,
    close = function(id)
      _hcp_require("ui.panel")
      return _shell({ op = "panel.close", id = tostring(id or "") })
    end,
    patch = function(id, values)
      _hcp_require("ui.panel")
      return _shell({ op = "panel.patch", id = tostring(id or ""), values = values or {} })
    end,
  },
  ui = {
    keypad = function(opts)
      opts = opts or {}
      local payload = { op = "ui.keypad", integer = opts.integer and true or false }
      if opts.value ~= nil then payload.value = opts.value end
      if opts.min ~= nil then payload.min = opts.min end
      if opts.max ~= nil then payload.max = opts.max end
      return _shell(payload).value
    end,
  },
  audio = {
    open = function(opts)
      opts = opts or {}
      local output = opts.output ~= false
      local input = opts.input and true or false
      if output then _hcp_require("audio.output") end
      if input then _hcp_require("audio.input") end
      return _shell({ op = "audio.open", output = output, input = input })
    end,
    loop = function(id, pcm, opts)
      _hcp_require("audio.output")
      local payload = { op = "audio.loop", id = tostring(id or "") }
      if pcm ~= nil then payload.pcm = pcm end
      if type(opts) == "table" and opts.buffer_key ~= nil then
        payload.bufferKey = tostring(opts.buffer_key)
      end
      return _shell(payload)
    end,
    write = function(id, pcm, opts)
      _hcp_require("audio.output")
      local payload = { op = "audio.write", id = tostring(id or "") }
      if pcm ~= nil then payload.pcm = pcm end
      if type(opts) == "table" and opts.buffer_key ~= nil then
        payload.bufferKey = tostring(opts.buffer_key)
      end
      return _shell(payload)
    end,
    set = function(id, params)
      _hcp_require("audio.output")
      params = params or {}
      local payload = { op = "audio.set", id = tostring(id or "") }
      if params.gain ~= nil then payload.gain = params.gain end
      if params.rate ~= nil then payload.rate = params.rate end
      if params.roughness ~= nil then payload.roughness = params.roughness end
      if params.fade_ms ~= nil then payload.fadeMs = params.fade_ms end
      return _shell(payload)
    end,
    stop = function(id, opts)
      _hcp_require("audio.output")
      opts = opts or {}
      local payload = { op = "audio.stop", id = tostring(id or "") }
      if opts.fade_ms ~= nil then payload.fadeMs = opts.fade_ms end
      return _shell(payload)
    end,
    read = function(id)
      _hcp_require("audio.input")
      return _shell({ op = "audio.read", id = tostring(id or "") })
    end,
    close = function(id)
      return _shell({ op = "audio.close", id = tostring(id or "") })
    end,
    load_package = function(id, path, key)
      _hcp_require("audio.output")
      _hcp_require("files.read:package")
      local bytes = _hcp_package_read(tostring(path or ""))
      return _shell({
        op = "audio.load_package",
        id = tostring(id or ""),
        path = tostring(path or ""),
        bufferKey = tostring(key or path or ""),
        bytes = bytes,
      })
    end,
  },
  net = {
    fetch = function(url, options)
      local host = tostring(url or ""):match("^https?://([^/:]+)") or ""
      _hcp_require("network:" .. host)
      return _shell({ op = "net.fetch", url = url, options = options or {} })
    end,
  },
  tasks = {
    map = function(items, fn)
      _task_items = {}
      for i = 1, #items do
        local item = items[i]
        _task_items[i - 1] = function() return fn(item, i - 1) end
      end
      return _shell({ op = "tasks.map", count = #items })
    end,
  },
  files = {
    read_package = function(path)
      _hcp_require("files.read:package")
      return _hcp_package_read(tostring(path or ""))
    end,
  },
}

function _hcp_make_plugin(id, version)
  plugin = {
    id = id,
    version = version,
    preferences = {
    get = function()
      local res = _shell({ op = "preferences.get" })
      if type(res.data) == "table" then return res.data end
      return {}
    end,
    set = function(data)
      return _shell({ op = "preferences.set", data = data or {} })
    end,
  },
    plugin_data = _plugin_data,
    commands = {
      register = function(cmd)
        _commands[cmd.id] = cmd
        _hcp_command_add(_json_dumps({
          id = cmd.id,
          title = cmd.title or cmd.id,
          group = cmd.group or "plugin",
          shortcut = cmd.shortcut,
        }))
      end,
    },
    rails = {
      register = function(btn)
        _rails[btn.id] = btn
        _hcp_rail_add(_json_dumps({
          id = btn.id,
          title = btn.title or btn.id,
          icon = btn.icon or "",
          command = btn.command or "",
        }))
      end,
    },
    tools = {
      register = function(tool)
        _tools[tool.id] = tool
        _hcp_tool_add(_json_dumps({
          id = tool.id,
          title = tool.title or tool.id,
          icon = tool.icon or "",
        }))
      end,
    },
    formats = {
      register_importer = function(imp)
        _importers[imp.id] = imp
        _hcp_format_add(_json_dumps({
          id = imp.id,
          kind = "import",
          extensions = imp.extensions or {},
        }))
      end,
      register_exporter = function(exp)
        _exporters[exp.id] = exp
        _hcp_format_add(_json_dumps({
          id = exp.id,
          kind = "export",
          extensions = exp.extensions or {},
        }))
      end,
    },
    panels = {
      register = function(panel)
        _hcp_require("ui.panel")
        _panels[panel.id] = panel
        _hcp_panel_add(_json_dumps({
          id = panel.id,
          title = panel.title or panel.id,
          location = panel.location or "window",
          width = panel.width,
          height = panel.height,
          minWidth = panel.min_width,
          minHeight = panel.min_height,
          resizable = panel.resizable,
          rememberBounds = panel.remember_bounds,
        }))
      end,
      patch = function(id, values)
        _hcp_require("ui.panel")
        return _shell({ op = "panel.patch", id = tostring(id or ""), values = values or {} })
      end,
    },
    events = {
      on = function(name, handler)
        if not _events[name] then _events[name] = {} end
        local list = _events[name]
        list[#list + 1] = handler
      end,
    },
    on_stroke_samples = function(handler)
      _hcp_require("input.stroke")
      _sample_handlers[#_sample_handlers + 1] = handler
    end,
  }
end

function _hcp_enabled(command_id)
  local cmd = _commands[command_id]
  if not cmd then return false end
  if type(cmd.enabled) == "function" then
    return cmd.enabled() and true or false
  end
  return true
end

function _hcp_run(command_id)
  local cmd = _commands[command_id]
  if not cmd then error("command not found: " .. tostring(command_id)) end
  if type(cmd.run) == "function" then
    cmd.run()
  end
end

function _hcp_pointer(tool_id, sample_json)
  local tool = _tools[tool_id]
  if not tool then return end
  if type(tool.on_pointer) == "function" then
    tool.on_pointer(PointerSample(_json_loads(sample_json)))
  end
end

function _hcp_probe(importer_id, header_json)
  local imp = _importers[importer_id]
  if not imp or type(imp.probe) ~= "function" then
    _hcp_store("0")
    return
  end
  local score = imp.probe(_json_loads(header_json))
  _hcp_store(tostring(score or 0))
end

function _hcp_import(importer_id)
  local imp = _importers[importer_id]
  if not imp or type(imp.load) ~= "function" then return end
  local raw = _shell({ op = "format.bytes" })
  imp.load(raw.bytes or {})
end

function _hcp_export(exporter_id)
  local exp = _exporters[exporter_id]
  if not exp or type(exp.save) ~= "function" then
    _hcp_store("[]")
    return
  end
  local out = exp.save()
  _hcp_store(_json_dumps(out or {}))
end

function _hcp_samples(batch_json)
  local batch = _json_loads(batch_json)
  for i = 1, #_sample_handlers do
    _sample_handlers[i](batch)
  end
end

function _hcp_panel_event(panel_id, event_json)
  local panel = _panels[panel_id]
  if not panel or type(panel.on_event) ~= "function" then return end
  panel.on_event(_json_loads(event_json))
end

function _hcp_event(name, payload_json)
  local list = _events[name]
  if not list then return end
  local payload = _json_loads(payload_json)
  for i = 1, #list do
    local res = list[i](payload)
    if name == "command.before" and res == "cancel" then
      _hcp_store("cancel")
      return
    end
  end
end

function _hcp_task_item(index)
  local fn = _task_items[index]
  if type(fn) == "function" then fn() end
end
