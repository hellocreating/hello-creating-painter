/**
 * Sketchbook-style mobile palette floater: a small colour puck over the canvas
 * that expands into a floating palette card. Purely a visibility controller -
 * the palette itself is built by board-host; this only owns open/close,
 * outside-tap and Esc handling. Visibility per breakpoint lives in styles.css.
 */

export type MobilePaletteOptions = {
  /** Wrapper holding the puck and the sheet. */
  dock: HTMLElement;
  /** Small trigger chip floating over the canvas. */
  puck: HTMLButtonElement;
  /** Card that holds the actual palette controls. */
  sheet: HTMLElement;
  /** Notified whenever the card expands or collapses. */
  onOpenChange?(open: boolean): void;
};

export type MobilePaletteHandle = {
  /** Expands the palette card. */
  open(): void;
  /** Collapses the palette card. */
  close(): void;
  toggle(): void;
  isOpen(): boolean;
  /** Paints the puck colour chip from the current fg/bg pair. */
  setColors(foreground: string, background: string): void;
  destroy(): void;
};

/** Wires the puck toggle, outside taps and Esc for the mobile palette card. */
export function createMobilePalette(options: MobilePaletteOptions): MobilePaletteHandle {
  const { dock, puck, sheet } = options;
  let open = false;

  /** Applies the open state to the dock class and both buttons' aria state. */
  function render(): void {
    dock.classList.toggle("is-open", open);
    puck.setAttribute("aria-expanded", open ? "true" : "false");
    sheet.setAttribute("aria-hidden", open ? "false" : "true");
  }

  /** Opens the card without stealing focus from the canvas. */
  function openSheet(): void {
    if (open) return;
    open = true;
    render();
    options.onOpenChange?.(true);
  }

  /** Collapses the card. */
  function closeSheet(): void {
    if (!open) return;
    open = false;
    render();
    options.onOpenChange?.(false);
  }

  /** Puck tap toggles the card and never bubbles into the canvas gestures. */
  const onPuckClick = (event: MouseEvent): void => {
    event.preventDefault();
    event.stopPropagation();
    if (open) closeSheet();
    else openSheet();
  };

  /** Keeps card taps inside the card; the head button collapses it. */
  const onSheetClick = (event: MouseEvent): void => {
    // The head close button collapses; other taps stay inside the card.
    const closer = (event.target as HTMLElement | null)?.closest("[data-mobile-palette-close]");
    if (closer) {
      event.preventDefault();
      closeSheet();
      return;
    }
    event.stopPropagation();
  };

  /** Any tap outside the card (canvas, tool rail) collapses it. */
  const onDocPointerDown = (event: PointerEvent): void => {
    if (!open) return;
    const target = event.target as Node | null;
    if (target && (sheet.contains(target) || puck.contains(target))) return;
    closeSheet();
  };

  /** Esc collapses the card before the popup palette / other Esc handlers run. */
  const onDocKey = (event: KeyboardEvent): void => {
    if (event.key !== "Escape" || !open) return;
    event.preventDefault();
    event.stopPropagation();
    closeSheet();
    puck.focus();
  };

  // A resize past the mobile breakpoint hides the card via CSS; drop the state
  // so it does not reappear open when the window narrows again.
  const onResize = (): void => {
    if (window.innerWidth > 900) closeSheet();
  };

  puck.addEventListener("click", onPuckClick);
  sheet.addEventListener("click", onSheetClick);
  document.addEventListener("pointerdown", onDocPointerDown, true);
  document.addEventListener("keydown", onDocKey, true);
  window.addEventListener("resize", onResize);
  render();

  return {
    open: openSheet,
    close: closeSheet,
    /** Flips the card between collapsed and expanded. */
    toggle(): void {
      if (open) closeSheet();
      else openSheet();
    },
    /** Current expanded state, used by callers that mirror the puck. */
    isOpen: () => open,
    /** Paints the puck chip's fg triangle and bg fill. */
    setColors(foreground: string, background: string): void {
      puck.style.setProperty("--chip-fg", foreground);
      puck.style.setProperty("--chip-bg", background);
    },
    /** Removes every listener installed by the controller. */
    destroy(): void {
      puck.removeEventListener("click", onPuckClick);
      sheet.removeEventListener("click", onSheetClick);
      document.removeEventListener("pointerdown", onDocPointerDown, true);
      document.removeEventListener("keydown", onDocKey, true);
      window.removeEventListener("resize", onResize);
    },
  };
}
