/**
 * Size and opacity controls that stick out of the tool rail as two small tabs.
 * Dragging a tab up or down changes the value and shows a square preview:
 * the number sits in the corner and a circle shows the diameter or the opacity.
 */

export type EdgeSliderOptions = {
  /** Current brush diameter in pixels. */
  getSize: () => number;
  /** Writes the shared brush diameter. Dock sliders stay in sync through the host. */
  setSize: (size: number) => void;
  /** Stroke opacity in 0..1. Missing dynamics mean fully opaque. */
  getOpacity: () => number;
  /** Stores stroke opacity on the active brush dynamics. */
  setOpacity: (opacity: number) => void;
};

export type EdgeSliderHandle = {
  /** Moves the tabs next to the brush button after the dock changes size. */
  place(): void;
  /** Drops the preview and the listeners when the board host is torn down. */
  close(): void;
};

type EdgeKind = "size" | "opacity";

/** Clamps a finite number into an inclusive range. */
function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Builds the two tabs and the preview card they share while dragging. */
export function createEdgeSliders(options: EdgeSliderOptions): EdgeSliderHandle {
  const root = document.createElement("div");
  root.className = "edge-sliders";
  root.innerHTML = `
    <button type="button" class="edge-nub" data-edge="size" aria-label="粗细"><span class="edge-nub-tab"></span></button>
    <button type="button" class="edge-nub" data-edge="opacity" aria-label="可见度"><span class="edge-nub-tab"></span></button>
  `;
  document.body.appendChild(root);

  let card: HTMLDivElement | null = null;

  /** Puts the tabs on the right edge of the brush button, or the screen edge when the rail is hidden. */
  function place(): void {
    const dock = document.getElementById("dockLeft");
    const brush = dock?.querySelector<HTMLElement>(".tool-rail-btn");
    const rect = brush?.getBoundingClientRect();
    const dockOpen = Boolean(dock && getComputedStyle(dock).display !== "none" && rect && rect.width > 8);
    if (dockOpen && rect) {
      root.style.left = `${Math.round(rect.right - 2)}px`;
      root.style.top = `${Math.round(rect.top + 6)}px`;
      return;
    }
    root.style.left = "2px";
    root.style.top = "96px";
  }

  /** Shows the square preview beside the tab that is being dragged. */
  function showCard(kind: EdgeKind, anchor: HTMLElement): void {
    if (!card) {
      card = document.createElement("div");
      card.className = "brush-preview-card";
      card.innerHTML = `<span class="brush-preview-label" data-preview-label></span><span class="brush-preview-dot" data-preview-dot></span>`;
      document.body.appendChild(card);
    }
    const rect = anchor.getBoundingClientRect();
    card.style.left = `${Math.round(rect.right + 10)}px`;
    card.style.top = `${Math.round(rect.top + rect.height / 2 - 60)}px`;
    paintCard(kind);
  }

  /** Paints the corner label and the circle for the value under the pointer. */
  function paintCard(kind: EdgeKind): void {
    if (!card) return;
    const label = card.querySelector("[data-preview-label]");
    const dot = card.querySelector<HTMLElement>("[data-preview-dot]");
    if (!label || !dot) return;
    if (kind === "size") {
      const px = Math.max(1, Math.round(options.getSize()));
      label.textContent = `${px}px`;
      const diameter = clamp(px, 4, 72);
      dot.style.width = `${diameter}px`;
      dot.style.height = `${diameter}px`;
      dot.style.opacity = "1";
      return;
    }
    const percent = Math.round(clamp(options.getOpacity(), 0, 1) * 100);
    label.textContent = `${percent}%`;
    dot.style.width = "36px";
    dot.style.height = "36px";
    dot.style.opacity = String(percent / 100);
  }

  /** Removes the preview card. */
  function hideCard(): void {
    card?.remove();
    card = null;
    root.querySelectorAll(".edge-nub.is-active").forEach((node) => node.classList.remove("is-active"));
  }

  /** Dragging up increases size or opacity. The card stays up until the pointer lifts. */
  function onPointerDown(event: PointerEvent): void {
    if (document.documentElement.dataset.layoutEdit === "1") return;
    const nub = (event.target as HTMLElement | null)?.closest<HTMLElement>(".edge-nub");
    const kind = nub?.dataset.edge;
    if (!nub || (kind !== "size" && kind !== "opacity")) return;
    event.preventDefault();
    nub.classList.add("is-active");
    try {
      nub.setPointerCapture(event.pointerId);
    } catch {
      // A cancelled pointer still updates the value through the move listener.
    }
    const startY = event.clientY;
    const startSize = options.getSize();
    const startOpacity = options.getOpacity();
    showCard(kind, nub);

    /** Applies the vertical drag to the value the tab owns. */
    const onMove = (move: PointerEvent): void => {
      const dy = startY - move.clientY;
      if (kind === "size") {
        options.setSize(clamp(startSize * Math.exp(dy * 0.012), 1, 128));
      } else {
        options.setOpacity(clamp(startOpacity + dy / 160, 0, 1));
      }
      paintCard(kind);
    };
    /** Ends the drag and hides the preview. */
    const onUp = (): void => {
      nub.removeEventListener("pointermove", onMove);
      nub.removeEventListener("pointerup", onUp);
      nub.removeEventListener("pointercancel", onUp);
      hideCard();
    };
    nub.addEventListener("pointermove", onMove);
    nub.addEventListener("pointerup", onUp);
    nub.addEventListener("pointercancel", onUp);
  }

  root.addEventListener("pointerdown", onPointerDown);
  window.addEventListener("resize", place);
  place();

  return {
    place,
    /** Removes the tabs, the preview, and the resize listener. */
    close(): void {
      hideCard();
      root.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("resize", place);
      root.remove();
    },
  };
}
