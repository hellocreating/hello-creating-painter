/**
 * Mobile layer drawer: a right-edge button that opens the layer panel.
 *
 * - Single tap opens the drawer transiently: picking a layer closes it.
 * - Double tap opens it pinned: the button shows a lock badge and selecting
 *   layers keeps the drawer open until the button is tapped again.
 *
 * Double taps are detected from `click` events with our own timer instead of
 * `dblclick`, because mobile browsers do not reliably fire `dblclick`.
 */

export type LayerDrawerOptions = {
  /** Wrapper carrying the button and the sheet. */
  dock: HTMLElement;
  trigger: HTMLButtonElement;
  sheet: HTMLElement;
  /** Notified whenever the drawer expands or collapses. */
  onOpenChange?(open: boolean): void;
};

export type LayerDrawerHandle = {
  /** Shows the drawer; `pinned` keeps it open after a selection. */
  open(pinned: boolean): void;
  close(): void;
  isOpen(): boolean;
  isPinned(): boolean;
  /** Called after a layer is picked; closes only when not pinned. */
  notifySelection(): void;
  destroy(): void;
};

/** Window that separates a single tap from a double tap. */
const DOUBLE_TAP_MS = 260;

/** Wires the trigger, outside taps and Esc for the mobile layer drawer. */
export function createLayerDrawer(options: LayerDrawerOptions): LayerDrawerHandle {
  const { dock, trigger, sheet } = options;
  let open = false;
  let pinned = false;
  let tapTimer = 0;
  let tapCount = 0;

  function render(): void {
    dock.classList.toggle("is-open", open);
    dock.classList.toggle("is-pinned", pinned);
    trigger.setAttribute("aria-expanded", open ? "true" : "false");
    sheet.setAttribute("aria-hidden", open ? "false" : "true");
  }

  function openDrawer(nextPinned: boolean): void {
    open = true;
    pinned = nextPinned;
    render();
    options.onOpenChange?.(true);
  }

  function closeDrawer(): void {
    if (!open) return;
    open = false;
    pinned = false;
    render();
    options.onOpenChange?.(false);
  }

  /** One tap: plain toggle. */
  function singleTap(): void {
    if (open) closeDrawer();
    else openDrawer(false);
  }

  /** Two taps: pin an open drawer, open it pinned, or close a pinned one. */
  function doubleTap(): void {
    if (open && pinned) closeDrawer();
    else openDrawer(true);
  }

  /**
   * Fires the single-tap action after DOUBLE_TAP_MS unless a second tap lands
   * first, which cancels the timer and runs the double-tap action instead.
   */
  const onTriggerClick = (event: MouseEvent): void => {
    event.preventDefault();
    event.stopPropagation();
    if (tapTimer) {
      window.clearTimeout(tapTimer);
      tapTimer = 0;
    }
    tapCount += 1;
    if (tapCount >= 2) {
      tapCount = 0;
      doubleTap();
      return;
    }
    tapTimer = window.setTimeout(() => {
      tapTimer = 0;
      tapCount = 0;
      singleTap();
    }, DOUBLE_TAP_MS);
  };

  /** Keeps sheet taps inside the sheet and honours its close button. */
  const onSheetClick = (event: MouseEvent): void => {
    const closer = (event.target as HTMLElement | null)?.closest("[data-mobile-layers-close]");
    if (closer) {
      event.preventDefault();
      closeDrawer();
      return;
    }
    event.stopPropagation();
  };

  /** Taps outside close a transient drawer; a pinned one stays put. */
  const onDocPointerDown = (event: PointerEvent): void => {
    if (!open || pinned) return;
    const target = event.target as Node | null;
    if (target && (sheet.contains(target) || trigger.contains(target))) return;
    closeDrawer();
  };

  /** Esc always closes, independent of the pin. */
  const onDocKey = (event: KeyboardEvent): void => {
    if (event.key !== "Escape" || !open) return;
    event.preventDefault();
    event.stopPropagation();
    closeDrawer();
    trigger.focus();
  };

  // The drawer only exists for the mobile breakpoint; drop the state when the
  // layout goes back to desktop so it does not reappear open.
  const onResize = (): void => {
    if (window.innerWidth > 900) closeDrawer();
  };

  trigger.addEventListener("click", onTriggerClick);
  sheet.addEventListener("click", onSheetClick);
  document.addEventListener("pointerdown", onDocPointerDown, true);
  document.addEventListener("keydown", onDocKey, true);
  window.addEventListener("resize", onResize);
  render();

  return {
    open: openDrawer,
    close: closeDrawer,
    isOpen: () => open,
    isPinned: () => pinned,
    /** Selection closes a transient drawer, leaving a pinned one alone. */
    notifySelection(): void {
      if (!pinned) closeDrawer();
    },
    destroy(): void {
      if (tapTimer) window.clearTimeout(tapTimer);
      trigger.removeEventListener("click", onTriggerClick);
      sheet.removeEventListener("click", onSheetClick);
      document.removeEventListener("pointerdown", onDocPointerDown, true);
      document.removeEventListener("keydown", onDocKey, true);
      window.removeEventListener("resize", onResize);
    },
  };
}
