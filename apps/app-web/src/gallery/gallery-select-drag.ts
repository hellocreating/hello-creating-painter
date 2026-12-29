// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

import type { Ref } from "vue";

type SelectDrag = {
  pointerId: number;
  adding: boolean;
  moved: boolean;
  gesture: "pending" | "select" | "scroll";
  startId: string;
  originX: number;
  originY: number;
  lastX: number;
  lastY: number;
};

const SELECT_DRAG_SLOP = 10;
const SELECT_EDGE = 44;

/** Manages slide-to-select and edge auto-scroll gestures for gallery document cards. */
export function createGallerySelectDrag(options: {
  selectMode: Ref<boolean>;
  selectedIds: Ref<string[]>;
  onAnchor: (id: string) => void;
  onSuppressClick: (suppress: boolean) => void;
}) {
  let selectDrag: SelectDrag | null = null;
  let selectScrollRaf = 0;

  /** The one vertical scroller under the gallery top bar. */
  function galleryScroller(): HTMLElement | null {
    const scroller = document.querySelector(".gallery-scroll");
    return scroller instanceof HTMLElement ? scroller : null;
  }

  /** True when the gallery list has more content than the viewport. */
  function galleryCanScroll(): boolean {
    const scroller = galleryScroller();
    return !!scroller && scroller.scrollHeight > scroller.clientHeight + 1;
  }

  /** Document id of the card under a viewport point, if the pointer is on one. */
  function docIdAt(x: number, y: number): string | null {
    const stack = document.elementsFromPoint(x, y);
    for (const node of stack) {
      if (!(node instanceof Element)) continue;
      const id = node.closest(".gallery-doc-card")?.getAttribute("data-doc-id");
      if (id) return id;
    }
    return null;
  }

  /** Applies the slide's add-or-remove action to every card the segment crosses. */
  function paintSelectDrag(x0: number, y0: number, x1: number, y1: number): void {
    const drag = selectDrag;
    if (!drag) return;
    const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 10));
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps;
      const id = docIdAt(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t);
      if (!id) continue;
      const index = options.selectedIds.value.indexOf(id);
      if (drag.adding && index < 0) options.selectedIds.value.push(id);
      if (!drag.adding && index >= 0) options.selectedIds.value.splice(index, 1);
      options.onAnchor(id);
    }
  }

  /** Scrolls the gallery when a 划选 pointer sits on the top or bottom edge. */
  function kickSelectScroll(): void {
    if (selectScrollRaf) return;
    const step = (): void => {
      selectScrollRaf = 0;
      const drag = selectDrag;
      if (drag?.gesture !== "select") return;
      const scroller = galleryScroller();
      if (!scroller) return;
      const rect = scroller.getBoundingClientRect();
      let delta = 0;
      if (drag.lastY < rect.top + SELECT_EDGE) delta = -18;
      else if (drag.lastY > rect.bottom - SELECT_EDGE) delta = 18;
      if (!delta) return;
      scroller.scrollTop += delta;
      paintSelectDrag(drag.lastX, drag.lastY, drag.lastX, drag.lastY);
      selectScrollRaf = requestAnimationFrame(step);
    };
    selectScrollRaf = requestAnimationFrame(step);
  }

  /** Drops slide-select listeners. A finished slide also swallows the trailing click. */
  function endSelectDrag(swallowClick: boolean): void {
    window.removeEventListener("pointermove", onSelectPointerMove);
    window.removeEventListener("pointerup", onSelectPointerUp);
    window.removeEventListener("pointercancel", onSelectPointerUp);
    if (selectScrollRaf) cancelAnimationFrame(selectScrollRaf);
    selectScrollRaf = 0;
    const moved = selectDrag?.moved ?? false;
    selectDrag = null;
    if (swallowClick && moved) {
      options.onSuppressClick(true);
      window.setTimeout(() => {
        options.onSuppressClick(false);
      }, 0);
    }
  }

  /** Locks the gesture once it leaves the slop and returns the choice. */
  function lockSelectGesture(drag: SelectDrag, x: number, y: number): "select" | "scroll" {
    const dx = x - drag.originX;
    const dy = y - drag.originY;
    const under = docIdAt(x, y);
    const stillOnStart = under === null || under === drag.startId;
    const vertical = Math.abs(dy) > Math.abs(dx);
    const gesture = galleryCanScroll() && vertical && stillOnStart ? "scroll" : "select";
    drag.gesture = gesture;
    drag.moved = true;
    if (gesture === "select") paintSelectDrag(drag.originX, drag.originY, x, y);
    return gesture;
  }

  /** Tracks the pointer. Scroll gestures move the list; 划选 paints the cards it crosses. */
  function onSelectPointerMove(event: PointerEvent): void {
    const drag = selectDrag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    const x = event.clientX;
    const y = event.clientY;
    if (drag.gesture === "pending") {
      if (Math.hypot(x - drag.originX, y - drag.originY) < SELECT_DRAG_SLOP) return;
      const gesture = lockSelectGesture(drag, x, y);
      if (gesture === "scroll" && event.pointerType === "mouse") {
        const scroller = galleryScroller();
        if (scroller) scroller.scrollTop += drag.originY - y;
      }
    } else if (drag.gesture === "select") {
      paintSelectDrag(drag.lastX, drag.lastY, x, y);
    } else if (event.pointerType === "mouse") {
      const scroller = galleryScroller();
      if (scroller) scroller.scrollTop += drag.lastY - y;
    }
    drag.lastX = x;
    drag.lastY = y;
    if (drag.gesture === "select") kickSelectScroll();
  }

  /** Ends the slide. The click that follows a drag must not flip the last card. */
  function onSelectPointerUp(event: PointerEvent): void {
    if (!selectDrag || event.pointerId !== selectDrag.pointerId) return;
    endSelectDrag(true);
  }

  /** Starts a press on a card. The first real move chooses 划选 or list scrolling. */
  function onDocPointerDown(event: PointerEvent, docId: string): void {
    if (!options.selectMode.value || event.button !== 0) return;
    endSelectDrag(false);
    selectDrag = {
      pointerId: event.pointerId,
      adding: !options.selectedIds.value.includes(docId),
      moved: false,
      gesture: "pending",
      startId: docId,
      originX: event.clientX,
      originY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
    };
    window.addEventListener("pointermove", onSelectPointerMove);
    window.addEventListener("pointerup", onSelectPointerUp);
    window.addEventListener("pointercancel", onSelectPointerUp);
  }

  return { endSelectDrag, onDocPointerDown };
}
