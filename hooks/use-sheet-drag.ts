"use client";

import { useEffect, useRef, useState } from "react";
import type { CSSProperties, MouseEvent, PointerEvent } from "react";

const SHEET_TOP_GAP = 8;
const DRAG_THRESHOLD = 8;
const SNAP_THRESHOLD = 24;
const INTERACTIVE_ELEMENTS = "button, a, input, select, textarea, label, summary, [role='button'], [role='combobox'], [contenteditable]";

type SheetGesture = {
  pointerId: number;
  startX: number;
  startY: number;
  startedAt: number;
  startHeight: number;
  maxHeight: number;
  dragging: boolean;
};

type SheetPreview = { offset: number; height?: number };

type Options = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mediaQuery: string;
  enabled?: boolean;
  maxHeight?: number;
};

export function useSheetDrag({ open, onOpenChange, mediaQuery, enabled = true, maxHeight }: Options) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const gestureRef = useRef<SheetGesture | null>(null);
  const suppressClickRef = useRef(false);
  const [expanded, setExpanded] = useState(false);
  const [preview, setPreview] = useState<SheetPreview | null>(null);

  useEffect(() => {
    if (open && enabled) return;
    gestureRef.current = null;
    setPreview(null);
    if (!open) setExpanded(false);
  }, [open, enabled]);

  const startDrag = (event: PointerEvent<HTMLElement>) => {
    suppressClickRef.current = false;
    const sheet = sheetRef.current;
    const target = event.target;
    if (!sheet || !open || !enabled || gestureRef.current || !event.isPrimary || event.button !== 0
      || !window.matchMedia(mediaQuery).matches
      || !(target instanceof Element) || !event.currentTarget.contains(target)) return;

    const control = target.closest(INTERACTIVE_ELEMENTS);
    if (control && control !== event.currentTarget && event.currentTarget.contains(control)) return;

    const visibleHeight = window.visualViewport?.height ?? window.innerHeight;
    gestureRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startedAt: event.timeStamp,
      startHeight: sheet.offsetHeight,
      maxHeight: Math.max(sheet.offsetHeight, maxHeight ?? visibleHeight - SHEET_TOP_GAP),
      dragging: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const updateDrag = (event: PointerEvent<HTMLElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;

    const dy = event.clientY - gesture.startY;
    if (!gesture.dragging) {
      const dx = Math.abs(event.clientX - gesture.startX);
      if (dx >= DRAG_THRESHOLD && dx > Math.abs(dy)) {
        gestureRef.current = null;
        suppressClickRef.current = true;
        event.currentTarget.releasePointerCapture(event.pointerId);
        return;
      }
      if (Math.abs(dy) < DRAG_THRESHOLD) return;
      gesture.dragging = true;
      suppressClickRef.current = true;
    }

    setPreview(dy < 0
      ? { offset: 0, height: Math.min(gesture.maxHeight, gesture.startHeight - dy) }
      : { offset: dy });
  };

  const finishDrag = (event: PointerEvent<HTMLElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;

    gestureRef.current = null;
    setPreview(null);
    if (event.type !== "pointerup" || !gesture.dragging || !enabled
      || !window.matchMedia(mediaQuery).matches) return;

    const dy = event.clientY - gesture.startY;
    const velocity = dy / Math.max(event.timeStamp - gesture.startedAt, 1);
    if (dy > gesture.startHeight * 0.35 || (dy > 60 && velocity > 0.5)) {
      onOpenChange(false);
    } else if (dy <= -SNAP_THRESHOLD) {
      setExpanded(true);
    } else if (dy >= SNAP_THRESHOLD && expanded) {
      setExpanded(false);
    }
  };

  const suppressDragClick = (event: MouseEvent<HTMLElement>) => {
    if (!suppressClickRef.current || event.detail === 0) return;
    suppressClickRef.current = false;
    event.preventDefault();
    event.stopPropagation();
  };

  return {
    sheetRef,
    preview,
    expanded,
    dragStyle: {
      "--responsive-modal-offset": preview ? `${preview.offset}px` : undefined,
      "--responsive-modal-height": preview?.height !== undefined ? `${preview.height}px` : undefined,
    } as CSSProperties,
    dragRegionProps: {
      onPointerDown: startDrag,
      onPointerMove: updateDrag,
      onPointerUp: finishDrag,
      onPointerCancel: finishDrag,
      onLostPointerCapture: finishDrag,
      onClickCapture: suppressDragClick,
    },
  };
}
