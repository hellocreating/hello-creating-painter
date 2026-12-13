/**
 * Size and opacity sliders pinned to the left dock's outer edge. Each slider
 * owns half of the dock height; the tab thumb sits at the height that matches
 * its value and follows the pointer while dragging. During a drag a square
 * preview shows the number in the corner and a circle for diameter/opacity.
 */

import { shellScale } from "../shell-scale";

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
  /** Re-anchors the tracks to the dock edge and refreshes the thumb positions. */
  place(): void;
  /** Drops the preview and the listeners when the board host is torn down. */
  close(): void;
};

type EdgeKind = "size" | "opacity";

/** Brush diameter bounds; mapped exponentially so small sizes stay precise. */
const MIN_SIZE = 1;
const MAX_SIZE = 128;
/** Thumb height in px; kept in sync with .edge-nub in styles.css. */
const THUMB_H = 26;
/** Preview dot grows linearly up to this diameter, then log-compressed. */
const PREVIEW_LINEAR_PX = 72;

/** Clamps a finite number into an inclusive range. */
function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Maps a diameter to the 0..1 thumb fraction (bottom = MIN_SIZE). */
function sizeToT(size: number): number {
  return clamp(Math.log(clamp(size, MIN_SIZE, MAX_SIZE) / MIN_SIZE) / Math.log(MAX_SIZE / MIN_SIZE), 0, 1);
}

/** Maps a 0..1 thumb fraction back to a diameter in whole pixels. */
function tToSize(t: number): number {
  return clamp(Math.round(MIN_SIZE * Math.pow(MAX_SIZE / MIN_SIZE, clamp(t, 0, 1))), MIN_SIZE, MAX_SIZE);
}

/** Builds the two half-height tracks, their thumbs, and the shared preview card. */
export function createEdgeSliders(options: EdgeSliderOptions): EdgeSliderHandle {
  // Singleton UI pinned to the viewport: a leaked earlier instance (e.g. a
  // board session whose dispose was lost in a re-open race) would overlap the
  // new tracks and show stale thumbs that never move. Drop orphans first.
  document.querySelectorAll(".edge-sliders").forEach((node) => node.remove());
  const root = document.createElement("div");
  root.className = "edge-sliders";
  root.innerHTML = `
    <div class="edge-track" data-edge="size"><button type="button" class="edge-nub" data-edge="size" aria-label="粗细"><span class="edge-nub-tab"></span></button></div>
    <div class="edge-track" data-edge="opacity"><button type="button" class="edge-nub" data-edge="opacity" aria-label="可见度"><span class="edge-nub-tab"></span></button></div>
  `;
  document.body.appendChild(root);

  let card: HTMLDivElement | null = null;

  /** Reads the 0..1 fraction a thumb should sit at for its current value. */
  function valueT(kind: EdgeKind): number {
    if (kind === "size") return sizeToT(options.getSize());
    return clamp(options.getOpacity(), 0, 1);
  }

  /** Writes the value a 0..1 thumb fraction stands for. */
  function applyT(kind: EdgeKind, t: number): void {
    if (kind === "size") options.setSize(tToSize(t));
    else options.setOpacity(clamp(t, 0, 1));
  }

  /** Moves every thumb to the height its value maps to. */
  function syncThumbs(): void {
    root.querySelectorAll<HTMLElement>(".edge-nub").forEach((nub) => {
      const kind = nub.dataset.edge === "opacity" ? "opacity" : "size";
      nub.style.bottom = `calc((100% - ${THUMB_H}px) * ${valueT(kind)})`;
    });
  }

  /** Stretches the two tracks over the dock edge (screen edge when the rail is hidden). */
  function place(): void {
    const dock = document.getElementById("dockLeft");
    const rect = dock?.getBoundingClientRect();
    const dockOpen = Boolean(dock && getComputedStyle(dock).display !== "none" && rect && rect.width > 8);
    // The root is fixed on <body> (pre-scale CSS px); rects are visual, so
    // positions divide by the shell scale while pixel offsets stay local.
    const inv = 1 / shellScale();
    if (dockOpen && rect) {
      // Sit just outside the dock — overlapping by 2px stole taps from the
      // shelf / tool buttons on the rail's right edge (narrow float chrome).
      root.style.left = `${Math.round(rect.right * inv + 2)}px`;
      root.style.top = `${Math.round(rect.top * inv)}px`;
      root.style.height = `${Math.round(rect.height * inv)}px`;
    } else {
      root.style.left = "2px";
      root.style.top = "8px";
      root.style.height = `${Math.max(120, window.innerHeight * inv - 16)}px`;
    }
    syncThumbs();
  }

  /** Shows the square preview beside the thumb that is being dragged. */
  function showCard(kind: EdgeKind, anchor: HTMLElement): void {
    if (!card) {
      card = document.createElement("div");
      card.className = "brush-preview-card";
      card.innerHTML = `<span class="brush-preview-label" data-preview-label></span><span class="brush-preview-dot" data-preview-dot></span>`;
      document.body.appendChild(card);
    }
    const rect = anchor.getBoundingClientRect();
    // The card is fixed on <body>; the anchor rect is visual (see place()).
    const inv = 1 / shellScale();
    card.style.left = `${Math.round(rect.right * inv + 10)}px`;
    card.style.top = `${Math.round((rect.top + rect.height / 2) * inv - 60)}px`;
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
      // Linear up to the card size, then log compression: past 72px the dot
      // used to clamp and stop moving, so big brushes had no visual feedback.
      // Monotonic growth keeps "bigger looks bigger"; the label stays exact.
      const diameter = px <= PREVIEW_LINEAR_PX
        ? clamp(px, 4, PREVIEW_LINEAR_PX)
        : PREVIEW_LINEAR_PX + 24 * Math.log2(px / PREVIEW_LINEAR_PX);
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

  /** Converts a pointer Y into the 0..1 fraction of the track that owns the thumb. */
  function tFromPointer(track: HTMLElement, clientY: number): number {
    const rect = track.getBoundingClientRect();
    if (rect.height <= 0) return 0;
    return clamp((rect.bottom - clientY) / rect.height, 0, 1);
  }

  /** Dragging a thumb moves it with the pointer and writes the value it passes. */
  function onPointerDown(event: PointerEvent): void {
    if (document.documentElement.dataset.layoutEdit === "1") return;
    const nub = (event.target as HTMLElement | null)?.closest<HTMLElement>(".edge-nub");
    const kind = nub?.dataset.edge;
    const track = nub?.closest<HTMLElement>(".edge-track");
    if (!nub || !track || (kind !== "size" && kind !== "opacity")) return;
    event.preventDefault();
    nub.classList.add("is-active");
    try {
      nub.setPointerCapture(event.pointerId);
    } catch {
      // A cancelled pointer still updates the value through the move listener.
    }
    applyT(kind, tFromPointer(track, event.clientY));
    syncThumbs();
    showCard(kind, nub);

    /** Applies the pointer height to the value the thumb owns. */
    const onMove = (move: PointerEvent): void => {
      applyT(kind, tFromPointer(track, move.clientY));
      syncThumbs();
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
    /** Removes the tracks, the preview, and the resize listener. */
    close(): void {
      hideCard();
      root.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("resize", place);
      root.remove();
    },
  };
}
