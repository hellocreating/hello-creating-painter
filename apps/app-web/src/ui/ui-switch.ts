// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Wraps an existing checkbox in the shared switch track.
 * The input node stays in place so callers can keep reading `.checked`.
 */
import { UI_SWITCH_CLASS, UI_SWITCH_INPUT_CLASS, UI_SWITCH_TRACK_CLASS } from "./ui-tw";

export function mountUiSwitch(input: HTMLInputElement): void {
  if (input.closest(".ui-switch")) return;
  const wrap = document.createElement("span");
  wrap.className = UI_SWITCH_CLASS;
  const track = document.createElement("span");
  track.className = UI_SWITCH_TRACK_CLASS;
  track.setAttribute("aria-hidden", "true");
  input.setAttribute("role", "switch");
  input.classList.add(...UI_SWITCH_INPUT_CLASS.split(" "));
  input.replaceWith(wrap);
  wrap.append(input, track);
}
