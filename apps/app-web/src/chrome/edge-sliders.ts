// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Size and opacity chrome for the board.
 *
 * Dock shows a compact horizontal bar in the top strip. Float chrome uses two
 * buttons at the foot of the left rail: drag up/down to change the value, tap
 * to open a precise slider.
 * Both skins write the same brush size and opacity the host already owns.
 */

import {
  SO_LABEL_CLASS,
  SO_MENU_BTN_CLASS,
  SO_MENU_CLASS,
  SO_MENU_ITEM_CLASS,
  SO_MENU_POP_CLASS,
  SO_NUM_CLASS,
  SO_RANGE_CLASS,
  SO_ROW_CLASS,
} from "../board/so-bar-tw";
import {
  BRUSH_PREVIEW_CARD_CLASS,
  BRUSH_PREVIEW_DOT_CLASS,
  BRUSH_PREVIEW_LABEL_CLASS,
} from "../tools/brush-chrome-tw";
import { shellScale } from "../shell-scale";
import { mountUiSwitch } from "../ui/ui-switch";
import {
  clampSo,
  readSoSlots,
  sizeToT,
  SO_MAX_SIZE,
  SO_MIN_SIZE,
  SO_TAP_PX,
  SO_VIRTUAL_TRAVEL_PX,
  tToSize,
  writeSoSlots,
  type SoSlot,
} from "./so-bars";

import {
  addMark,
  findMatchingMark,
  findSnappedMark,
  markToT,
  readMarks,
  removeMark,
} from "./so-marks";
import { SO_RAIL_MARK_CLASS } from "../board/so-rail-tw";

export type EdgeSliderOptions = {
  /** Current brush diameter in pixels. */
  getSize: () => number;
  /** Writes the shared brush diameter. */
  setSize: (size: number) => void;
  /** Stroke opacity in 0..1. Missing value means fully opaque. */
  getOpacity: () => number;
  /** Stores stroke opacity on the active brush params. */
  setOpacity: (opacity: number) => void;
  /** False for tools that do not use diameter (fill, eyedropper, hand, zoom). */
  enabled?: () => boolean;
  /** Returns the active brush id so saved tick marks stay per-brush. */
  getActiveBrushId?: () => string;
};

export type EdgeSliderHandle = {
  /** Rebuilds the dock bar after chrome changes. Does not stretch the tool rail. */
  place(): void;
  /** Moves controls to the current size and opacity without rebuilding the bar. */
  sync(): void;
  /** True while a size or opacity control is mid-drag (autosave should wait). */
  isDragging(): boolean;
  /** Drops the preview and the listeners when the board host is torn down. */
  close(): void;
};

/** Preview dot grows linearly up to this diameter, then log-compressed. */
const PREVIEW_LINEAR_PX = 72;

/** Builds the dock bar and the float virtual sliders for one board session. */
export function createEdgeSliders(options: EdgeSliderOptions): EdgeSliderHandle {
  const toolbar = document.getElementById("soToolbar");
  const floatRoot = document.getElementById("soFloat");
  const railRoot = document.getElementById("soRailSliders");
  const markPop = document.getElementById("soMarkPop");
  const precise = document.getElementById("soPrecise");
  let activeMarkKind: SoSlot | null = null;
  let activeMarkAnchor: HTMLElement | null = null;
  let markPopTimer = 0;
  let card: HTMLDivElement | null = null;
  let dragging = false;
  let preciseKind: SoSlot | null = null;
  let menuOpen = false;

  /** Marks a drag so autosave waits, and drops CSS transitions on the controls. */
  function setDragging(on: boolean): void {
    dragging = on;
    toolbar?.classList.toggle("is-dragging", on);
    floatRoot?.classList.toggle("is-dragging", on);
    precise?.classList.toggle("is-dragging", on);
  }

  /** True when the active tool can change diameter or stroke opacity. */
  function enabled(): boolean {
    return options.enabled ? options.enabled() : true;
  }

  /** Reads the live value a slot edits. */
  function readSlot(kind: SoSlot): number {
    if (kind === "size") return options.getSize();
    return clampSo(options.getOpacity(), 0.01, 1);
  }

  /** Writes a slot and keeps the other controls in step. */
  function writeSlot(kind: SoSlot, value: number): void {
    if (kind === "size") options.setSize(tToSize(sizeToT(value)));
    else options.setOpacity(clampSo(value, 0.01, 1));
  }

  /** Short label shown on a bar, a button, and the precise panel. */
  function slotLabel(kind: SoSlot): string {
    return kind === "size" ? "粗细" : "不透明度";
  }

  /** Text for a button or number field. */
  function formatSlot(kind: SoSlot): string {
    if (kind === "size") return String(Math.max(1, Math.round(readSlot("size"))));
    return String(Math.round(readSlot("opacity") * 100));
  }

  /** Shows the square preview beside the control being dragged. */
  function showCard(kind: SoSlot, anchor: HTMLElement): void {
    if (!card) {
      card = document.createElement("div");
      card.className = BRUSH_PREVIEW_CARD_CLASS;
      card.innerHTML =
        `<span class="${BRUSH_PREVIEW_LABEL_CLASS}" data-preview-label></span><span class="${BRUSH_PREVIEW_DOT_CLASS}" data-preview-dot></span>`;
      document.body.appendChild(card);
    }
    const rect = anchor.getBoundingClientRect();
    const inv = 1 / shellScale();
    card.style.left = `${Math.round(rect.right * inv + 10)}px`;
    card.style.top = `${Math.round((rect.top + rect.height / 2) * inv - 60)}px`;
    paintCard(kind);
  }

  /** Paints the corner label and the circle for the value under the pointer. */
  function paintCard(kind: SoSlot): void {
    if (!card) return;
    const label = card.querySelector("[data-preview-label]");
    const dot = card.querySelector<HTMLElement>("[data-preview-dot]");
    if (!label || !dot) return;
    if (kind === "size") {
      const px = Math.max(1, Math.round(options.getSize()));
      label.textContent = `${px}px`;
      const diameter =
        px <= PREVIEW_LINEAR_PX
          ? clampSo(px, 4, PREVIEW_LINEAR_PX)
          : PREVIEW_LINEAR_PX + 24 * Math.log2(px / PREVIEW_LINEAR_PX);
      dot.style.width = `${diameter}px`;
      dot.style.height = `${diameter}px`;
      dot.style.opacity = "1";
      return;
    }
    const percent = Math.round(clampSo(options.getOpacity(), 0, 1) * 100);
    label.textContent = `${percent}%`;
    dot.style.width = "36px";
    dot.style.height = "36px";
    dot.style.opacity = String(percent / 100);
  }

  /** Removes the preview card. */
  function hideCard(): void {
    card?.remove();
    card = null;
  }

  /** Steps diameter by the same ratio as the bracket keys, then clamps. */
  function stepSize(current: number, larger: boolean): number {
    const next = larger ? current * 1.18 : current / 1.18;
    return clampSo(Math.round(next), SO_MIN_SIZE, SO_MAX_SIZE);
  }

  /** Fills one dock row: label, log or linear range, and an editable number. */
  function buildRow(kind: SoSlot): HTMLElement {
    const row = document.createElement("div");
    row.className = SO_ROW_CLASS;
    row.dataset.so = kind;
    const label = document.createElement("span");
    label.className = SO_LABEL_CLASS;
    label.textContent = slotLabel(kind);
    const range = document.createElement("input");
    range.type = "range";
    range.className = SO_RANGE_CLASS;
    range.dataset.soRange = kind;
    if (kind === "size") {
      range.min = "0";
      range.max = "1000";
      range.step = "1";
      range.setAttribute("aria-label", "粗细");
    } else {
      range.min = "1";
      range.max = "100";
      range.step = "1";
      range.setAttribute("aria-label", "不透明度");
    }
    const num = document.createElement("input");
    num.type = "number";
    num.className = SO_NUM_CLASS;
    num.dataset.soNum = kind;
    num.setAttribute("aria-label", kind === "size" ? "粗细像素" : "不透明度百分比");
    if (kind === "size") {
      num.min = "1";
      num.max = "128";
      num.step = "1";
    } else {
      num.min = "1";
      num.max = "100";
      num.step = "1";
    }
    row.append(label, range, num);
    return row;
  }

  /** Updates the CSS fill percentage variable on a horizontal pill range input. */
  function syncRangeFill(range: HTMLInputElement): void {
    const min = Number(range.min || 0);
    const max = Number(range.max || 100);
    const val = Number(range.value || 0);
    const pct = max > min ? clampSo(((val - min) / (max - min)) * 100, 0, 100) : 0;
    range.style.setProperty("--slider-pct", `${pct.toFixed(1)}%`);
  }

  /** Writes the current values into ranges, numbers, and float buttons. */
  function paintValues(): void {
    toolbar?.querySelectorAll<HTMLInputElement>("[data-so-range]").forEach((range) => {
      const kind = range.dataset.soRange === "opacity" ? "opacity" : "size";
      if (document.activeElement !== range) {
        range.value = kind === "size" ? String(Math.round(sizeToT(readSlot("size")) * 1000)) : formatSlot("opacity");
      }
      syncRangeFill(range);
    });
    toolbar?.querySelectorAll<HTMLInputElement>("[data-so-num]").forEach((num) => {
      const kind = num.dataset.soNum === "opacity" ? "opacity" : "size";
      if (document.activeElement === num) return;
      num.value = formatSlot(kind);
    });
    floatRoot?.querySelectorAll<HTMLElement>("[data-so-value]").forEach((node) => {
      const kind = node.closest<HTMLElement>("[data-so]")?.dataset.so === "opacity" ? "opacity" : "size";
      node.textContent = formatSlot(kind);
    });
    railRoot?.querySelectorAll<HTMLElement>("[data-so-rail]").forEach((slider) => {
      const kind: SoSlot = slider.dataset.soRail === "opacity" ? "opacity" : "size";
      const curVal = readSlot(kind);
      const t = kind === "size" ? sizeToT(curVal) : curVal;
      const clamped = clampSo(t, 0, 1);
      const pct = `${(clamped * 100).toFixed(1)}%`;
      const fill = slider.querySelector<HTMLElement>("[data-so-rail-fill]");
      const thumb = slider.querySelector<HTMLElement>("[data-so-rail-thumb]");
      const val = slider.querySelector<HTMLElement>("[data-so-rail-value]");
      const marksEl = slider.querySelector<HTMLElement>("[data-so-rail-marks]");
      const brushId = options.getActiveBrushId?.() || "__default__";
      const matched = findMatchingMark(brushId, kind, curVal);
      slider.classList.toggle("is-snapped", matched !== null);
      if (marksEl) {
        const marks = readMarks(brushId, kind);
        const marksKey = `${brushId}|${kind}|${marks.join(",")}|${matched ?? ""}`;
        if (marksEl.dataset.marksKey !== marksKey) {
          marksEl.dataset.marksKey = marksKey;
          marksEl.replaceChildren(
            ...marks.map((markVal) => {
              const tick = document.createElement("span");
              tick.className = SO_RAIL_MARK_CLASS;
              if (matched !== null && (kind === "size" ? markVal === matched : Math.abs(markVal - matched) < 0.01)) {
                tick.classList.add("is-active");
              }
              tick.style.bottom = `${(markToT(kind, markVal) * 100).toFixed(1)}%`;
              return tick;
            }),
          );
        }
      }
      if (fill) fill.style.height = pct;
      if (thumb) thumb.style.bottom = pct;
      if (val) val.textContent = kind === "size" ? formatSlot("size") : `${formatSlot("opacity")}%`;
      slider.setAttribute("aria-valuenow", formatSlot(kind));
    });
    if (markPop && activeMarkKind && !markPop.hidden) {
      updateMarkPopContent();
    }
    if (precise && preciseKind && !precise.hidden) {
      const range = precise.querySelector<HTMLInputElement>("[data-so-precise-range]");
      const num = precise.querySelector<HTMLInputElement>("[data-so-precise-num]");
      const label = precise.querySelector("[data-so-precise-label]");
      if (label) label.textContent = slotLabel(preciseKind);
      if (range) {
        if (document.activeElement !== range) {
          range.value = preciseKind === "size"
            ? String(Math.round(sizeToT(readSlot("size")) * 1000))
            : formatSlot("opacity");
        }
        syncRangeFill(range);
      }
      if (num && document.activeElement !== num) num.value = formatSlot(preciseKind);
    }
  }

  /** Marks S/O unavailable for the current tool without removing the controls. */
  function paintEnabled(): void {
    const on = enabled();
    toolbar?.classList.toggle("is-disabled", !on);
    floatRoot?.classList.toggle("is-disabled", !on);
    railRoot?.classList.toggle("is-disabled", !on);
    toolbar?.querySelectorAll<HTMLInputElement>("input").forEach((el) => {
      el.disabled = !on;
    });
    floatRoot?.querySelectorAll<HTMLButtonElement>(".so-virtual").forEach((el) => {
      el.disabled = !on;
    });
    railRoot?.querySelectorAll<HTMLElement>("[data-so-rail]").forEach((el) => {
      el.setAttribute("aria-disabled", on ? "false" : "true");
      el.tabIndex = on ? 0 : -1;
    });
    if (!on) hideMarkPop();
  }

  /** Rebuilds the dock rows from the saved slot list. */
  function renderToolbar(): void {
    if (!toolbar) return;
    const slots = readSoSlots();
    toolbar.replaceChildren();
    for (const kind of slots) toolbar.append(buildRow(kind));
    const menu = document.createElement("div");
    menu.className = SO_MENU_CLASS;
    menu.innerHTML = `
      <button type="button" class="${SO_MENU_BTN_CLASS}" aria-haspopup="true" aria-expanded="false" aria-label="显示哪些滑条">···</button>
      <div class="${SO_MENU_POP_CLASS}" hidden>
        <label class="${SO_MENU_ITEM_CLASS}"><input type="checkbox" data-so-toggle="size" />粗细</label>
        <label class="${SO_MENU_ITEM_CLASS}"><input type="checkbox" data-so-toggle="opacity" />不透明度</label>
      </div>
    `;
    toolbar.append(menu);
    const pop = menu.querySelector<HTMLElement>(".so-menu-pop");
    const btn = menu.querySelector<HTMLButtonElement>(".so-menu-btn");
    menu.querySelectorAll<HTMLInputElement>("[data-so-toggle]").forEach((box) => {
      const kind = box.dataset.soToggle === "opacity" ? "opacity" : "size";
      box.checked = slots.includes(kind);
      mountUiSwitch(box);
    });
    btn?.addEventListener("click", (event) => {
      event.stopPropagation();
      menuOpen = !menuOpen;
      if (pop) pop.hidden = !menuOpen;
      btn.setAttribute("aria-expanded", menuOpen ? "true" : "false");
    });
    menu.querySelectorAll<HTMLInputElement>("[data-so-toggle]").forEach((box) => {
      box.addEventListener("change", () => {
        const kind = box.dataset.soToggle === "opacity" ? "opacity" : "size";
        const current = readSoSlots().filter((slot) => slot !== kind);
        if (box.checked) current.push(kind);
        const ordered = (["size", "opacity"] as SoSlot[]).filter((slot) => current.includes(slot));
        writeSoSlots(ordered);
        renderToolbar();
        paintValues();
        paintEnabled();
      });
    });
    wireDockRows();
    paintValues();
    paintEnabled();
  }

  /** Applies a range position to the slot it belongs to. */
  function applyRange(kind: SoSlot, raw: string): void {
    const n = Number(raw);
    if (!Number.isFinite(n)) return;
    if (kind === "size") writeSlot("size", tToSize(n / 1000));
    else writeSlot("opacity", n / 100);
  }

  /** Listens on the dock ranges and number fields. */
  function wireDockRows(): void {
    toolbar?.querySelectorAll<HTMLInputElement>("[data-so-range]").forEach((range) => {
      const kind = range.dataset.soRange === "opacity" ? "opacity" : "size";
      range.addEventListener("pointerdown", () => {
        if (document.documentElement.dataset.layoutEdit === "1") return;
        setDragging(true);
        showCard(kind, range);
      });
      range.addEventListener("pointerup", () => {
        setDragging(false);
        hideCard();
        paintValues();
      });
      range.addEventListener("pointercancel", () => {
        setDragging(false);
        hideCard();
        paintValues();
      });
      range.addEventListener("input", () => {
        applyRange(kind, range.value);
        syncRangeFill(range);
        paintCard(kind);
      });
      range.addEventListener("change", () => {
        setDragging(false);
        hideCard();
        applyRange(kind, range.value);
        paintValues();
      });
      range.addEventListener("keydown", (event) => {
        if (kind !== "size") return;
        if (event.key !== "ArrowUp" && event.key !== "ArrowRight" && event.key !== "ArrowDown" && event.key !== "ArrowLeft") return;
        event.preventDefault();
        const larger = event.key === "ArrowUp" || event.key === "ArrowRight";
        writeSlot("size", stepSize(readSlot("size"), larger));
        paintValues();
      });
    });
    toolbar?.querySelectorAll<HTMLInputElement>("[data-so-num]").forEach((num) => {
      const kind = num.dataset.soNum === "opacity" ? "opacity" : "size";
      num.addEventListener("change", () => {
        const n = Number(num.value);
        if (!Number.isFinite(n)) return;
        if (kind === "size") writeSlot("size", n);
        else writeSlot("opacity", n / 100);
        paintValues();
      });
    });
  }

  /** Closes the float precise slider. */
  function closePrecise(): void {
    preciseKind = null;
    if (precise) precise.hidden = true;
  }

  /** Opens the precise slider for one float button. */
  function openPrecise(kind: SoSlot, anchor: HTMLElement): void {
    if (!precise || !enabled()) return;
    preciseKind = kind;
    precise.hidden = false;
    const range = precise.querySelector<HTMLInputElement>("[data-so-precise-range]");
    const num = precise.querySelector<HTMLInputElement>("[data-so-precise-num]");
    if (range) {
      if (kind === "size") {
        range.min = "0";
        range.max = "1000";
        range.step = "1";
        range.setAttribute("aria-label", "粗细");
      } else {
        range.min = "1";
        range.max = "100";
        range.step = "1";
        range.setAttribute("aria-label", "不透明度");
      }
    }
    if (num) {
      num.min = kind === "size" ? "1" : "1";
      num.max = kind === "size" ? "128" : "100";
    }
    const rect = anchor.getBoundingClientRect();
    const inv = 1 / shellScale();
    precise.style.left = `${Math.round(rect.right * inv + 8)}px`;
    precise.style.top = `${Math.round(rect.top * inv)}px`;
    paintValues();
  }

  /** Wires the precise panel once; later opens only change which slot it edits. */
  function wirePrecise(): void {
    const range = precise?.querySelector<HTMLInputElement>("[data-so-precise-range]");
    const num = precise?.querySelector<HTMLInputElement>("[data-so-precise-num]");
    range?.addEventListener("pointerdown", () => {
      setDragging(true);
      if (preciseKind && range) showCard(preciseKind, range);
    });
    range?.addEventListener("pointerup", () => {
      setDragging(false);
      hideCard();
      paintValues();
    });
    range?.addEventListener("pointercancel", () => {
      setDragging(false);
      hideCard();
      paintValues();
    });
    range?.addEventListener("input", () => {
      if (!preciseKind) return;
      applyRange(preciseKind, range.value);
      syncRangeFill(range);
      paintCard(preciseKind);
    });
    range?.addEventListener("change", () => {
      setDragging(false);
      hideCard();
      if (preciseKind) applyRange(preciseKind, range.value);
      paintValues();
    });
    num?.addEventListener("change", () => {
      if (!preciseKind) return;
      const n = Number(num.value);
      if (!Number.isFinite(n)) return;
      if (preciseKind === "size") writeSlot("size", n);
      else writeSlot("opacity", n / 100);
      paintValues();
    });
  }

  /**
   * Float button: a small move changes the value with the finger.
   * A press that stays inside the tap threshold opens the precise slider.
   */
  function onVirtualDown(event: PointerEvent): void {
    if (!enabled() || document.documentElement.dataset.layoutEdit === "1") return;
    const button = (event.target as HTMLElement | null)?.closest<HTMLElement>(".so-virtual");
    const kind = button?.dataset.so;
    if (!button || (kind !== "size" && kind !== "opacity")) return;
    event.preventDefault();
    const startY = event.clientY;
    const startX = event.clientX;
    const startT = kind === "size" ? sizeToT(readSlot("size")) : readSlot("opacity");
    let moved = false;
    setDragging(true);
    try {
      button.setPointerCapture(event.pointerId);
    } catch {
      // Move events still arrive on the button when capture is refused.
    }
    showCard(kind, button);

    /** Adds the finger's vertical travel to the value captured at press. */
    const onMove = (move: PointerEvent): void => {
      const dx = move.clientX - startX;
      const dy = move.clientY - startY;
      if (Math.hypot(dx, dy) >= SO_TAP_PX) moved = true;
      if (!moved) return;
      const delta = -dy / SO_VIRTUAL_TRAVEL_PX;
      if (kind === "size") writeSlot("size", tToSize(startT + delta));
      else writeSlot("opacity", startT + delta);
      paintCard(kind);
      const value = button.querySelector("[data-so-value]");
      if (value) value.textContent = formatSlot(kind);
    };
    /** Ends the drag, or opens the precise slider when the finger barely moved. */
    const onUp = (): void => {
      button.removeEventListener("pointermove", onMove);
      button.removeEventListener("pointerup", onUp);
      button.removeEventListener("pointercancel", onUp);
      setDragging(false);
      hideCard();
      paintValues();
      if (!moved) openPrecise(kind, button);
    };
    button.addEventListener("pointermove", onMove);
    button.addEventListener("pointerup", onUp);
    button.addEventListener("pointercancel", onUp);
  }

  /** Closes the menu and the precise panel when the pointer lands outside them. */
  function onDocPointerDown(event: PointerEvent): void {
    const target = event.target as Node | null;
    if (!target) return;
    if (menuOpen && toolbar && !toolbar.querySelector(".so-menu")?.contains(target)) {
      menuOpen = false;
      const pop = toolbar.querySelector<HTMLElement>(".so-menu-pop");
      const btn = toolbar.querySelector(".so-menu-btn");
      if (pop) pop.hidden = true;
      btn?.setAttribute("aria-expanded", "false");
    }
    if (preciseKind && precise && !precise.contains(target) && !(target instanceof Element && target.closest(".so-virtual"))) {
      closePrecise();
    }
    if (markPop && !markPop.hidden && !markPop.contains(target) && !(target instanceof Element && target.closest("[data-so-rail]"))) {
      hideMarkPop();
    }
  }

  /** Escape dismisses the precise slider and the slot menu. */
  function onKey(event: KeyboardEvent): void {
    if (event.key !== "Escape") return;
    if (menuOpen && toolbar) {
      menuOpen = false;
      const pop = toolbar.querySelector<HTMLElement>(".so-menu-pop");
      if (pop) pop.hidden = true;
    }
    if (preciseKind) closePrecise();
  }

  /** Refreshes enabled state. The dock bar does not depend on rail height. */
  function place(): void {
    paintEnabled();
    paintValues();
  }

  /** Hides the saved-mark add/remove popover. */
  function hideMarkPop(): void {
    if (markPopTimer) {
      window.clearTimeout(markPopTimer);
      markPopTimer = 0;
    }
    activeMarkKind = null;
    activeMarkAnchor = null;
    if (markPop) markPop.hidden = true;
  }

  /** Updates the floating saved-mark popover text and +/- state. */
  function updateMarkPopContent(): void {
    if (!markPop || !activeMarkKind) return;
    const brushId = options.getActiveBrushId?.() || "__default__";
    const curVal = readSlot(activeMarkKind);
    const matched = findMatchingMark(brushId, activeMarkKind, curVal);
    const valEl = markPop.querySelector<HTMLElement>("[data-so-mark-val]");
    const btnEl = markPop.querySelector<HTMLButtonElement>("[data-so-mark-btn]");
    if (valEl) {
      valEl.textContent =
        activeMarkKind === "size" ? `${formatSlot("size")}px` : `${formatSlot("opacity")}%`;
    }
    if (btnEl) {
      btnEl.textContent = matched !== null ? "−" : "+";
      btnEl.setAttribute("aria-label", matched !== null ? "删除当前刻度" : "保存当前刻度");
      btnEl.dataset.soMarkAction = matched !== null ? "remove" : "add";
    }
  }

  /** Shows and positions the +/- saved-mark popover beside the active rail slider. */
  function showMarkPop(kind: SoSlot, slider: HTMLElement): void {
    if (!markPop) return;
    if (markPopTimer) window.clearTimeout(markPopTimer);
    activeMarkKind = kind;
    activeMarkAnchor = slider;
    updateMarkPopContent();
    const rect = slider.getBoundingClientRect();
    markPop.hidden = false;
    markPop.style.left = `${Math.round(rect.right + 10)}px`;
    markPop.style.top = `${Math.round(rect.top + rect.height / 2)}px`;
    markPopTimer = window.setTimeout(() => {
      hideMarkPop();
    }, 3000);
  }

  /** Procreate-style vertical big slider: tap thumb to toggle mark, drag vertically with snap. */
  function onRailSliderDown(event: PointerEvent): void {
    if (!enabled() || document.documentElement.dataset.layoutEdit === "1") return;
    const rawTarget = event.target as HTMLElement | null;
    const slider = rawTarget?.closest<HTMLElement>("[data-so-rail]");
    const kind = slider?.dataset.soRail;
    if (!slider || (kind !== "size" && kind !== "opacity")) return;
    const track = slider.querySelector<HTMLElement>(".so-rail-track") ?? slider;
    const thumb = slider.querySelector<HTMLElement>("[data-so-rail-thumb]");
    const thumbRect = thumb?.getBoundingClientRect();
    const nearThumb =
      thumbRect != null &&
      thumbRect.height > 0 &&
      Math.abs(event.clientY - (thumbRect.top + thumbRect.height * 0.5)) <= 18;
    const startedOnThumb = Boolean(rawTarget?.closest("[data-so-rail-thumb]")) || nearThumb;
    const startX = event.clientX;
    const startY = event.clientY;
    let moved = false;
    event.preventDefault();
    event.stopPropagation();
    setDragging(true);
    try {
      slider.setPointerCapture(event.pointerId);
    } catch {
      // Window listeners are not needed when capture falls back on the element.
    }

    const trackRect = track.getBoundingClientRect();
    let moveRaf = 0;
    let pendingClientY: number | null = null;

    /** Maps a pointer clientY to normalized 0..1 from bottom to top, snapping to saved marks. */
    const applyClientY = (clientY: number): void => {
      if (!trackRect.height) return;
      const t = clampSo((trackRect.bottom - clientY) / trackRect.height, 0, 1);
      const brushId = options.getActiveBrushId?.() || "__default__";
      const snapped = findSnappedMark(brushId, kind, t);
      if (snapped !== null) {
        writeSlot(kind, snapped);
      } else if (kind === "size") {
        writeSlot("size", tToSize(t));
      } else {
        writeSlot("opacity", t);
      }
      paintValues();
      paintCard(kind);
    };

    const flushQueuedMove = (): void => {
      moveRaf = 0;
      if (pendingClientY === null) return;
      const y = pendingClientY;
      pendingClientY = null;
      applyClientY(y);
    };

    showCard(kind, slider);
    if (!startedOnThumb) {
      applyClientY(event.clientY);
    }

    const onMove = (move: PointerEvent): void => {
      if (Math.hypot(move.clientX - startX, move.clientY - startY) >= SO_TAP_PX) {
        moved = true;
      }
      if (!startedOnThumb || moved) {
        pendingClientY = move.clientY;
        if (!moveRaf) moveRaf = requestAnimationFrame(flushQueuedMove);
      }
    };
    const onUp = (): void => {
      if (moveRaf) {
        cancelAnimationFrame(moveRaf);
        moveRaf = 0;
      }
      if (pendingClientY !== null) {
        const y = pendingClientY;
        pendingClientY = null;
        applyClientY(y);
      }
      slider.removeEventListener("pointermove", onMove);
      slider.removeEventListener("pointerup", onUp);
      slider.removeEventListener("pointercancel", onUp);
      setDragging(false);
      hideCard();
      if (startedOnThumb && !moved) {
        const brushId = options.getActiveBrushId?.() || "__default__";
        const curVal = readSlot(kind);
        if (findMatchingMark(brushId, kind, curVal) !== null) {
          removeMark(brushId, kind, curVal);
        } else {
          addMark(brushId, kind, curVal);
        }
        showMarkPop(kind, slider);
      } else {
        showMarkPop(kind, slider);
      }
      paintValues();
    };
    slider.addEventListener("pointermove", onMove);
    slider.addEventListener("pointerup", onUp);
    slider.addEventListener("pointercancel", onUp);
  }

  /** Handles clicking + / - inside the saved-mark popover. */
  function onMarkPopClick(event: MouseEvent): void {
    const btn = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>("[data-so-mark-btn]");
    if (!btn || !activeMarkKind) return;
    event.stopPropagation();
    const brushId = options.getActiveBrushId?.() || "__default__";
    const curVal = readSlot(activeMarkKind);
    if (btn.dataset.soMarkAction === "remove") {
      removeMark(brushId, activeMarkKind, curVal);
    } else {
      addMark(brushId, activeMarkKind, curVal);
    }
    paintValues();
    if (activeMarkAnchor) showMarkPop(activeMarkKind, activeMarkAnchor);
  }

  renderToolbar();
  wirePrecise();
  floatRoot?.addEventListener("pointerdown", onVirtualDown);
  railRoot?.addEventListener("pointerdown", onRailSliderDown);
  markPop?.addEventListener("click", onMarkPopClick);
  document.addEventListener("pointerdown", onDocPointerDown);
  window.addEventListener("keydown", onKey);
  place();

  return {
    place,
    sync(): void {
      paintEnabled();
      if (!dragging) paintValues();
    },
    isDragging(): boolean {
      return dragging;
    },
    /** Removes listeners and the preview. The markup stays in the board shell. */
    close(): void {
      setDragging(false);
      hideCard();
      hideMarkPop();
      closePrecise();
      floatRoot?.removeEventListener("pointerdown", onVirtualDown);
      railRoot?.removeEventListener("pointerdown", onRailSliderDown);
      markPop?.removeEventListener("click", onMarkPopClick);
      document.removeEventListener("pointerdown", onDocPointerDown);
      window.removeEventListener("keydown", onKey);
      delete document.documentElement.dataset.sliderSkin;
      document.getElementById("dockLeft")?.classList.remove("is-pro-sliders");
    },
  };
}
