-- SPDX-FileCopyrightText: 2026 baitang_bt
--
-- SPDX-License-Identifier: MPL-2.0

-- Parses standard `[mm:ss.xx]` / `[mm:ss.xxx]` LRC text and writes timeline markers.
-- Pure Lua char-scanning LRC parser compatible with minimal Lua 5.4 VMs (including piccolo).
local function parse_lrc(text)
  local entries = {}
  local input = tostring(text or "")
  local len = #input
  local pos = 1
  while pos <= len do
    local line_end = len
    for i = pos, len do
      if string.sub(input, i, i) == "\n" then
        line_end = i - 1
        break
      end
    end
    local next_pos = (line_end < len) and (line_end + 2) or (len + 1)
    if line_end >= pos and string.sub(input, line_end, line_end) == "\r" then
      line_end = line_end - 1
    end
    local line = string.sub(input, pos, line_end)
    pos = next_pos

    local l_len = #line
    local times = {}
    local idx = 1
    while idx <= l_len do
      if string.sub(line, idx, idx) == "[" then
        local close = nil
        for j = idx + 1, l_len do
          if string.sub(line, j, j) == "]" then
            close = j
            break
          end
        end
        if close then
          local tag = string.sub(line, idx + 1, close - 1)
          local colon = nil
          local dot = nil
          for k = 1, #tag do
            local ch = string.sub(tag, k, k)
            if ch == ":" and not colon then colon = k end
            if ch == "." and not dot then dot = k end
          end
          if colon then
            local mm = tonumber(string.sub(tag, 1, colon - 1))
            local ss_end = dot and (dot - 1) or #tag
            local ss = tonumber(string.sub(tag, colon + 1, ss_end))
            local frac = dot and string.sub(tag, dot + 1) or ""
            if mm and ss then
              local ms = mm * 60000 + ss * 1000
              if #frac == 1 then
                ms = ms + (tonumber(frac) or 0) * 100
              elseif #frac == 2 then
                ms = ms + (tonumber(frac) or 0) * 10
              elseif #frac >= 3 then
                ms = ms + (tonumber(string.sub(frac, 1, 3)) or 0)
              end
              times[#times + 1] = ms
            end
          end
          idx = close + 1
        else
          break
        end
      else
        break
      end
    end

    local body = string.sub(line, idx)
    local b_start = 1
    local b_end = #body
    while b_start <= b_end and string.sub(body, b_start, b_start) == " " do b_start = b_start + 1 end
    while b_end >= b_start and string.sub(body, b_end, b_end) == " " do b_end = b_end - 1 end
    body = string.sub(body, b_start, b_end)

    if body ~= "" then
      for i = 1, #times do
        entries[#entries + 1] = { ms = times[i], text = body }
      end
    end
  end
  return entries
end

-- Imports LRC entries onto the animation timeline as colored markers.
local function import_lrc(text)
  local entries = parse_lrc(text)
  local count = 0
  for i = 1, #entries do
    local entry = entries[i]
    local frame = app.document.animation.frame_for_ms(entry.ms)
    app.document.animation.set_marker(frame, entry.text, "#3b82f6")
    count = count + 1
  end
  return count
end

function activate(plugin)
  plugin.commands.register(Command({
    id = "org.hellocreating.lrc-markers.import",
    title = "Import LRC Markers",
    run = function(args)
      local sample = (type(args) == "table" and args.text) or "[00:00.00]Intro\n[00:01.00]Verse 1"
      local count = import_lrc(sample)
      app.notify("已导入 " .. tostring(count) .. " 条歌词标记", "info")
      return count
    end,
  }))
end
