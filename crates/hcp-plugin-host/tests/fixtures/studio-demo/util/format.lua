-- SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
--
-- SPDX-License-Identifier: MPL-2.0

local M = {}

function M.clamp01(v)
  if type(v) ~= "number" then return 0 end
  if v < 0 then return 0 end
  if v > 1 then return 1 end
  return v
end

function M.percent(v)
  return string.format("%d%%", math.floor(M.clamp01(v) * 100 + 0.5))
end

return M
