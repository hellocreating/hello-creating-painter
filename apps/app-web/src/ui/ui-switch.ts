// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Wraps an existing checkbox in the shared switch track.
 * The input node stays in place so callers can keep reading `.checked`.
 */
export function mountUiSwitch(input: HTMLInputElement): void {
  if (input.closest(".ui-switch")) return;
  const wrap = document.createElement("span");
  wrap.className = "ui-switch";
  const track = document.createElement("span");
  track.className = "ui-switch-track";
  track.setAttribute("aria-hidden", "true");
  input.setAttribute("role", "switch");
  input.replaceWith(wrap);
  wrap.append(input, track);
}
