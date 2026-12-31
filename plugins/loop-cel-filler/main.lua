-- SPDX-FileCopyrightText: 2026 baitang_bt
--
-- SPDX-License-Identifier: MPL-2.0

-- Tiles `[src_start, src_end]` across `[dst_start, dst_end]` using linked cels.
local function fill_loop(opts)
  opts = opts or {}
  local layer_index = (tonumber(opts.layer_index) or 0) // 1
  if layer_index < 0 then layer_index = 0 end
  local src_start = (tonumber(opts.src_start) or 0) // 1
  if src_start < 0 then src_start = 0 end
  local src_end = (tonumber(opts.src_end) or src_start) // 1
  if src_end < src_start then src_end = src_start end
  local dst_start = (tonumber(opts.dst_start) or (src_end + 1)) // 1
  if dst_start < 0 then dst_start = 0 end
  local dst_end = (tonumber(opts.dst_end) or dst_start) // 1
  if dst_end < dst_start then dst_end = dst_start end
  local cycle_len = src_end - src_start + 1

  local linked = 0
  for target = dst_start, dst_end do
    local offset = (target - dst_start) % cycle_len
    local source = src_start + offset
    app.document.animation.link_cel(layer_index, source, target)
    linked = linked + 1
  end
  return linked
end

function activate(plugin)
  plugin.commands.register(Command({
    id = "org.hellocreating.loop-cel-filler.fill",
    title = "Fill Range With Linked Cels",
    run = function(args)
      local count = fill_loop(args)
      app.notify("已通过引用帧铺满 " .. tostring(count) .. " 帧", "info")
      return count
    end,
  }))
end
