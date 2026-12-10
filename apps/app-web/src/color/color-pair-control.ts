/**
 * Krita-style foreground / background swatch stack.
 *
 * The two colours overlap so the pair reads as one control instead of two loose
 * squares; the front square is the slot the picker edits, the back one is the
 * other slot. Clicking either square switches the edit target, the small arrow
 * swaps them. Shared by the right dock and the mobile palette card so both
 * surfaces cannot drift apart (spec §3.4 "双层用切角区分").
 */

import { iconHtml } from "../icons";
import type { ColorPairSnapshot, ColorSlot } from "./color-pair-state";

export type ColorPairControlOptions = {
  /** Host node; the control replaces its children. */
  mount: HTMLElement;
  /** Reads the current pair so a repaint never needs a cached copy. */
  getSnapshot: () => ColorPairSnapshot;
  /** Switches which slot the pickers edit. */
  onSelectSlot: (slot: ColorSlot) => void;
  /** Exchanges foreground and background. */
  onSwap: () => void;
};

export type ColorPairControlHandle = {
  /** Repaints both swatches and the active outlines from the pair state. */
  sync(): void;
  /** Removes the control's DOM. */
  destroy(): void;
};

/** Builds the stacked swatches + swap arrow inside `mount`. */
export function createColorPairControl(options: ColorPairControlOptions): ColorPairControlHandle {
  const { mount } = options;
  mount.innerHTML = `
    <div class="color-pair">
      <button type="button" class="color-pair-slot is-bg" data-slot="bg" title="背景色" aria-label="背景色">
        <span class="color-pair-fill" data-fill="bg" aria-hidden="true"></span>
      </button>
      <button type="button" class="color-pair-slot is-fg" data-slot="fg" title="前景色" aria-label="前景色">
        <span class="color-pair-fill" data-fill="fg" aria-hidden="true"></span>
      </button>
      <button type="button" class="color-pair-swap" data-action="swap" title="交换前景 / 背景" aria-label="交换前景 / 背景">
        ${iconHtml("swap_horiz", "color-pair-swap-icon")}
      </button>
    </div>`;

  const fgSlot = must(mount.querySelector<HTMLElement>('[data-slot="fg"]'), "color pair fg slot");
  const bgSlot = must(mount.querySelector<HTMLElement>('[data-slot="bg"]'), "color pair bg slot");
  const fgFill = must(mount.querySelector<HTMLElement>('[data-fill="fg"]'), "color pair fg fill");
  const bgFill = must(mount.querySelector<HTMLElement>('[data-fill="bg"]'), "color pair bg fill");
  const swapBtn = must(mount.querySelector<HTMLElement>("[data-action=\"swap\"]"), "color pair swap");

  /** Paints both squares and marks the slot the picker currently edits. */
  function sync(): void {
    const snap = options.getSnapshot();
    fgFill.style.background = snap.foreground;
    bgFill.style.background = snap.background;
    fgSlot.classList.toggle("is-active", snap.activeSlot === "fg");
    bgSlot.classList.toggle("is-active", snap.activeSlot === "bg");
    fgSlot.setAttribute("aria-pressed", String(snap.activeSlot === "fg"));
    bgSlot.setAttribute("aria-pressed", String(snap.activeSlot === "bg"));
  }

  const onFgClick = (): void => options.onSelectSlot("fg");
  const onBgClick = (): void => options.onSelectSlot("bg");
  const onSwapClick = (): void => options.onSwap();

  fgSlot.addEventListener("click", onFgClick);
  bgSlot.addEventListener("click", onBgClick);
  swapBtn.addEventListener("click", onSwapClick);
  sync();

  return {
    sync,
    /** Drops the listeners; the host decides when to clear the markup. */
    destroy(): void {
      fgSlot.removeEventListener("click", onFgClick);
      bgSlot.removeEventListener("click", onBgClick);
      swapBtn.removeEventListener("click", onSwapClick);
      mount.innerHTML = "";
    },
  };
}

/** Narrows a required child lookup; the markup above is static, so `null` is a bug. */
function must<T>(value: T | null, what: string): T {
  if (!value) throw new Error(`color pair control missing ${what}`);
  return value;
}
