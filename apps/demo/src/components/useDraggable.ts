import { type PointerEvent, useCallback, useRef, useState } from 'react';

/**
 * Drag a panel by a handle within its positioned parent. Until the first
 * drag the panel keeps its CSS position; then it sits at the dragged
 * place, kept inside the parent.
 */
export function useDraggable() {
  const panelRef = useRef<HTMLElement>(null);
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);

  const onDragStart = useCallback((e: PointerEvent<HTMLElement>) => {
    const panel = panelRef.current;
    const parent = panel?.offsetParent;
    if (!panel || !(parent instanceof HTMLElement) || e.button !== 0) {
      return;
    }
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const panelRect = panel.getBoundingClientRect();
    const parentRect = parent.getBoundingClientRect();
    const grabX = e.clientX - panelRect.left;
    const grabY = e.clientY - panelRect.top;
    const move = (ev: globalThis.PointerEvent) => {
      const maxX = parentRect.width - panelRect.width;
      const maxY = parentRect.height - panelRect.height;
      setPosition({
        x: Math.min(Math.max(0, ev.clientX - parentRect.left - grabX), Math.max(0, maxX)),
        y: Math.min(Math.max(0, ev.clientY - parentRect.top - grabY), Math.max(0, maxY)),
      });
    };
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  }, []);

  return { panelRef, position, onDragStart };
}
