-- SPDX-FileCopyrightText: 2026 baitang_bt
--
-- SPDX-License-Identifier: MPL-2.0

-- Generates beat markers across the current animation timeline for a given BPM.
local function generate_beats(opts)
  opts = opts or {}
  local info = app.document.animation.info()
  local bpm = tonumber(opts.bpm) or 120
  if bpm <= 0 then error("BPM 必须大于 0") end
  local beats_per_bar = (tonumber(opts.beats_per_bar) or 4) // 1
  if beats_per_bar < 1 then beats_per_bar = 1 end
  local offset_ms = tonumber(opts.offset_ms) or 0
  local frame_count = tonumber(info.frame_count) or 1
  local fps = tonumber(info.fps) or 12
  local beat_ms = 60000.0 / bpm
  local total_ms = frame_count * 1000.0 / fps

  local beat_idx = 0
  local created = 0
  while true do
    local t_ms = offset_ms + beat_idx * beat_ms
    if t_ms >= total_ms then break end
    if t_ms >= 0 then
      local frame = app.document.animation.frame_for_ms(t_ms)
      local is_downbeat = (beat_idx % beats_per_bar) == 0
      local bar = (beat_idx // beats_per_bar) + 1
      local beat = (beat_idx % beats_per_bar) + 1
      local label = is_downbeat and ("Bar " .. bar) or (bar .. "." .. beat)
      local color = is_downbeat and "#ef4444" or "#f59e0b"
      app.document.animation.set_marker(frame, label, color)
      created = created + 1
    end
    beat_idx = beat_idx + 1
  end
  return created
end

function activate(plugin)
  plugin.commands.register(Command({
    id = "org.hellocreating.bpm-markers.generate",
    title = "Generate BPM Beat Markers",
    run = function(args)
      local count = generate_beats(args)
      app.notify("已生成 " .. tostring(count) .. " 个节拍标记", "info")
      return count
    end,
  }))
end
