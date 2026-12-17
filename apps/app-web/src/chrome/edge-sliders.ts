// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Size and opacity sliders for the board chrome.
 *
 * Two skins share the same value mapping:
 * - 画世界 Pro: S / O capsule tracks under the left tool rail (desktop dock, and
 *   float chrome when leftover under the tools is tall enough).
 * - Sketchbook: thin edge tabs — float/handset fallback only when Pro won’t fit.
 */

import { shellScale } from "../shell-scale";

export type EdgeSliderOptions = {
  /** Current brush diameter in pixels. */
  getSize: () => number;
  /** Writes the shared brush diameter. Dock sliders stay in sync through the host. */
  setSize: (size: number) => void;
  /** Stroke opacity in 0..1. Missing value means fully opaque. */
  getOpacity: () => number;
  /** Stores stroke opacity on the active brush params. */
  setOpacity: (opacity: number) => void;
};

export type EdgeSliderHandle = {
  /** Re-anchors the tracks and picks Sketchbook vs Pro from available space. */
  place(): void;
  /** Moves thumbs to the current size/opacity without re-measuring the dock. */
  sync(): void;
  /** True while a size/opacity thumb is mid-drag (autosave should wait). */
  isDragging(): boolean;
  /** Drops the preview and the listeners when the board host is torn down. */
  close(): void;
};

type EdgeKind = "size" | "opacity";
type SliderSkin = "edge" | "pro";

/** Brush diameter bounds; mapped exponentially so small sizes stay precise. */
const MIN_SIZE = 1;
const MAX_SIZE = 128;
/** Sketchbook thumb height in px; kept in sync with .edge-nub in styles.css. */
const EDGE_THUMB_H = 26;
/** Pro capsule thumb diameter; kept in sync with .pro-rail-thumb. */
const PRO_THUMB_H = 28;
/** Mid-track corner radius (almost square). */
const PRO_THUMB_MID_R = 2;
/** End radius when flush with the pill track (half the thumb). */
const PRO_THUMB_END_R = PRO_THUMB_H / 2;
/** Fraction of travel used to morph into the pill caps. */
const PRO_THUMB_MORPH = 0.18;
/** Preview dot grows linearly up to this diameter, then log-compressed. */
const PREVIEW_LINEAR_PX = 72;
/**
 * Minimum leftover under the float tool stack (after tools) before the Pro
 * S/O capsules replace the Sketchbook edge tabs.
 */
const PRO_MIN_LEFTOVER_PX = 128;

/** Clamps a finite number into an inclusive range. */
function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Maps a diameter to the 0..1 thumb fraction (bottom = MIN_SIZE). */
function sizeToT(size: number): number {
  return clamp(
    Math.log(clamp(size, MIN_SIZE, MAX_SIZE) / MIN_SIZE) / Math.log(MAX_SIZE / MIN_SIZE),
    0,
    1,
  );
}

/** Maps a 0..1 thumb fraction back to a diameter in whole pixels. */
function tToSize(t: number): number {
  return clamp(Math.round(MIN_SIZE * Math.pow(MAX_SIZE / MIN_SIZE, clamp(t, 0, 1))), MIN_SIZE, MAX_SIZE);
}

/** True when the shell is using the floating left rail (phone / tablet). */
function isFloatChrome(): boolean {
  const root = document.documentElement;
  return root.dataset.chrome === "float" || root.dataset.handset === "1";
}

/** Builds Sketchbook edge tabs plus optional Pro capsules under the float rail. */
export function createEdgeSliders(options: EdgeSliderOptions): EdgeSliderHandle {
  // Singleton UI pinned to the viewport: a leaked earlier instance (e.g. a
  // board session whose dispose was lost in a re-open race) would overlap the
  // new tracks and show stale thumbs that never move. Drop orphans first.
  document.querySelectorAll(".edge-sliders").forEach((node) => node.remove());

  const edgeRoot = document.createElement("div");
  edgeRoot.className = "edge-sliders";
  edgeRoot.innerHTML = `
    <div class="edge-track" data-edge="size"><button type="button" class="edge-nub" data-edge="size" aria-label="粗细"><span class="edge-nub-tab"></span></button></div>
    <div class="edge-track" data-edge="opacity"><button type="button" class="edge-nub" data-edge="opacity" aria-label="可见度"><span class="edge-nub-tab"></span></button></div>
  `;
  document.body.appendChild(edgeRoot);

  const proRoot = document.getElementById("proRailSliders");
  let skin: SliderSkin = "edge";
  let card: HTMLDivElement | null = null;
  let dragging = false;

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

  /**
   * Border-radius for a Pro thumb at travel `t` (0 = bottom, 1 = top).
   * Mid-track stays nearly square; near either end the facing corners open to
   * the pill cap so the thumb nests into the track.
   */
  function proThumbRadius(t: number): string {
    const topBlend = clamp((t - (1 - PRO_THUMB_MORPH)) / PRO_THUMB_MORPH, 0, 1);
    const botBlend = clamp((PRO_THUMB_MORPH - t) / PRO_THUMB_MORPH, 0, 1);
    const rTop = PRO_THUMB_MID_R + (PRO_THUMB_END_R - PRO_THUMB_MID_R) * topBlend;
    const rBot = PRO_THUMB_MID_R + (PRO_THUMB_END_R - PRO_THUMB_MID_R) * botBlend;
    return `${rTop}px ${rTop}px ${rBot}px ${rBot}px`;
  }

  /** Positions a Pro thumb and morphs its corners for the current travel. */
  function paintProThumb(nub: HTMLElement, t: number): void {
    const travel = clamp(t, 0, 1);
    nub.style.bottom = `calc((100% - ${PRO_THUMB_H}px) * ${travel})`;
    nub.style.borderRadius = proThumbRadius(travel);
  }

  /** Moves Sketchbook nubs and Pro thumbs to the height each value maps to. */
  function syncThumbs(): void {
    const thumbH = skin === "pro" ? PRO_THUMB_H : EDGE_THUMB_H;
    const root = skin === "pro" ? proRoot : edgeRoot;
    root?.querySelectorAll<HTMLElement>(skin === "pro" ? ".pro-rail-thumb" : ".edge-nub").forEach((nub) => {
      const kind = nub.dataset.edge === "opacity" ? "opacity" : "size";
      const t = valueT(kind);
      if (skin === "pro") paintProThumb(nub, t);
      else nub.style.bottom = `calc((100% - ${thumbH}px) * ${t})`;
    });
  }

  /** Applies the active skin to the DOM and the html data attribute. */
  function applySkin(next: SliderSkin): void {
    skin = next;
    document.documentElement.dataset.sliderSkin = next;
    const dock = document.getElementById("dockLeft");
    dock?.classList.toggle("is-pro-sliders", next === "pro");
    if (proRoot) {
      proRoot.hidden = next !== "pro";
      proRoot.setAttribute("aria-hidden", next === "pro" ? "false" : "true");
    }
    edgeRoot.style.display = next === "pro" ? "none" : "";
  }

  /**
   * Desktop dock always uses Pro S/O. Float chrome uses Pro when leftover under
   * the tool stack is tall enough; otherwise Sketchbook edge tabs.
   */
  function place(): void {
    const dock = document.getElementById("dockLeft");
    const rect = dock?.getBoundingClientRect();
    const dockOpen = Boolean(dock && getComputedStyle(dock).display !== "none" && rect && rect.width > 8);
    const inv = 1 / shellScale();

    let next: SliderSkin = "edge";
    if (dock && dockOpen && rect) {
      if (!isFloatChrome()) {
        // Dock chrome: full-height left column — always host S/O under the tools.
        next = "pro";
      } else {
        // Measure tools only (Pro slot excluded) so leftover is honest.
        const wasPro = dock.classList.contains("is-pro-sliders");
        if (wasPro) dock.classList.remove("is-pro-sliders");
        if (proRoot) proRoot.hidden = true;
        const toolsBottom = Math.max(
          document.getElementById("toolRailMount")?.getBoundingClientRect().bottom ?? rect.top,
          document.getElementById("chromeShelfMount")?.getBoundingClientRect().bottom ?? rect.top,
        );
        const maxBottom = window.innerHeight - 8;
        const leftover = (maxBottom - toolsBottom) * inv;
        next = leftover >= PRO_MIN_LEFTOVER_PX ? "pro" : "edge";
      }
    }

    applySkin(next);

    if (next === "edge") {
      if (dockOpen && rect) {
        edgeRoot.style.left = `${Math.round(rect.right * inv + 2)}px`;
        edgeRoot.style.top = `${Math.round(rect.top * inv)}px`;
        edgeRoot.style.height = `${Math.round(rect.height * inv)}px`;
      } else {
        edgeRoot.style.left = "2px";
        edgeRoot.style.top = "8px";
        edgeRoot.style.height = `${Math.max(120, window.innerHeight * inv - 16)}px`;
      }
    }

    syncThumbs();
  }

  /** Shows the square preview beside the thumb that is being dragged. */
  function showCard(kind: EdgeKind, anchor: HTMLElement): void {
    if (!card) {
      card = document.createElement("div");
      card.className = "brush-preview-card";
      card.innerHTML =
        `<span class="brush-preview-label" data-preview-label></span><span class="brush-preview-dot" data-preview-dot></span>`;
      document.body.appendChild(card);
    }
    const rect = anchor.getBoundingClientRect();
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
      const diameter =
        px <= PREVIEW_LINEAR_PX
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

  /** Removes the preview card and active marks. */
  function hideCard(): void {
    card?.remove();
    card = null;
    edgeRoot.querySelectorAll(".edge-nub.is-active").forEach((node) => node.classList.remove("is-active"));
    proRoot?.querySelectorAll(".pro-rail-thumb.is-active").forEach((node) => node.classList.remove("is-active"));
  }

  /** Converts a pointer Y into the 0..1 fraction of the track that owns the thumb. */
  function tFromPointer(track: HTMLElement, clientY: number): number {
    const rect = track.getBoundingClientRect();
    if (rect.height <= 0) return 0;
    return clamp((rect.bottom - clientY) / rect.height, 0, 1);
  }

  /** Starts a drag on either skin's thumb. */
  function onPointerDown(event: PointerEvent): void {
    if (document.documentElement.dataset.layoutEdit === "1") return;
    const target = event.target as HTMLElement | null;
    const nub =
      target?.closest<HTMLElement>(".edge-nub") ||
      target?.closest<HTMLElement>(".pro-rail-thumb");
    const kind = nub?.dataset.edge;
    const track =
      nub?.closest<HTMLElement>(".edge-track") ||
      nub?.closest<HTMLElement>(".pro-rail-track");
    if (!nub || !track || (kind !== "size" && kind !== "opacity")) return;
    event.preventDefault();
    event.stopPropagation();
    dragging = true;
    nub.classList.add("is-active");
    try {
      nub.setPointerCapture(event.pointerId);
    } catch {
      // A cancelled pointer still updates through the move listener.
    }
    applyT(kind, tFromPointer(track, event.clientY));
    syncThumbs();
    showCard(kind, nub);
    let lastClientY = event.clientY;

    /** Applies the pointer height to the value the thumb owns. */
    const onMove = (move: PointerEvent): void => {
      lastClientY = move.clientY;
      // Skip redundant engine writes when the thumb is still in the same discrete
      // slot (size is integer; opacity is compared at percent resolution).
      const nextT = tFromPointer(track, move.clientY);
      const prev = valueT(kind);
      if (kind === "size" && tToSize(nextT) === tToSize(prev)) {
        // Same size: keep the thumb under the finger without re-entering the engine.
        if (skin === "pro") paintProThumb(nub, nextT);
        else nub.style.bottom = `calc((100% - ${EDGE_THUMB_H}px) * ${nextT})`;
        paintCard(kind);
        return;
      }
      if (kind === "opacity" && Math.round(nextT * 100) === Math.round(prev * 100)) {
        if (skin === "pro") paintProThumb(nub, nextT);
        else nub.style.bottom = `calc((100% - ${EDGE_THUMB_H}px) * ${nextT})`;
        paintCard(kind);
        return;
      }
      applyT(kind, nextT);
      syncThumbs();
      paintCard(kind);
    };
    /** Ends the drag and hides the preview. */
    const onUp = (up: PointerEvent): void => {
      nub.removeEventListener("pointermove", onMove);
      nub.removeEventListener("pointerup", onUp);
      nub.removeEventListener("pointercancel", onUp);
      lastClientY = up.clientY || lastClientY;
      // Final write so coalesced size UI flushes even if the last move was a no-op.
      applyT(kind, tFromPointer(track, lastClientY));
      dragging = false;
      hideCard();
    };
    nub.addEventListener("pointermove", onMove);
    nub.addEventListener("pointerup", onUp);
    nub.addEventListener("pointercancel", onUp);
  }

  edgeRoot.addEventListener("pointerdown", onPointerDown);
  proRoot?.addEventListener("pointerdown", onPointerDown);
  window.addEventListener("resize", place);
  place();

  return {
    place,
    sync: syncThumbs,
    isDragging(): boolean {
      return dragging;
    },
    /** Removes the tracks, the preview, and the resize listener. */
    close(): void {
      dragging = false;
      hideCard();
      edgeRoot.removeEventListener("pointerdown", onPointerDown);
      proRoot?.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("resize", place);
      edgeRoot.remove();
      delete document.documentElement.dataset.sliderSkin;
      document.getElementById("dockLeft")?.classList.remove("is-pro-sliders");
      if (proRoot) {
        proRoot.hidden = true;
        proRoot.setAttribute("aria-hidden", "true");
      }
    },
  };
}
