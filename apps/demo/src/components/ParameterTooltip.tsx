import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const TOOLTIP_WIDTH = 224;
const TOOLTIP_DISTANCE_TO_ANCHOR = 20;
const TOOLTIP_HALF_HEIGHT = 90;

function ParameterTooltip({ id, anchor, children }: { id: string; anchor: HTMLElement; children: ReactNode }) {
  const bounds = anchor.getBoundingClientRect();
  const leftOfAnchor = bounds.left - TOOLTIP_DISTANCE_TO_ANCHOR - TOOLTIP_WIDTH;
  const left = leftOfAnchor >= 0 ? leftOfAnchor : bounds.right + TOOLTIP_DISTANCE_TO_ANCHOR;
  const top = Math.min(
    Math.max(bounds.top + bounds.height / 2, TOOLTIP_HALF_HEIGHT),
    window.innerHeight - TOOLTIP_HALF_HEIGHT,
  );
  return createPortal(
    <div
      id={id}
      role="tooltip"
      className="pointer-events-none fixed z-50 flex -translate-y-1/2 flex-col gap-1.5 rounded-lg border border-border bg-panel/95 p-2 font-mono text-[11px] text-muted shadow-lg backdrop-blur-sm"
      style={{ left, top, width: TOOLTIP_WIDTH }}
    >
      {children}
    </div>,
    document.body,
  );
}

export function useParameterTooltip(description: string, illustration?: ReactNode) {
  const tooltipId = useId();
  const rowRef = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState(false);
  const [adjusting, setAdjusting] = useState(false);
  const shown = hovered || adjusting;

  useEffect(() => {
    if (!adjusting) {
      return;
    }
    const stopAdjusting = () => setAdjusting(false);
    window.addEventListener('pointerup', stopAdjusting);
    return () => window.removeEventListener('pointerup', stopAdjusting);
  }, [adjusting]);

  return {
    rowProps: {
      ref: rowRef,
      onPointerEnter: () => setHovered(true),
      onPointerLeave: () => setHovered(false),
    },
    inputProps: {
      'aria-describedby': shown ? tooltipId : undefined,
      onPointerDown: () => setAdjusting(true),
      onKeyDown: () => setAdjusting(true),
      onBlur: () => setAdjusting(false),
    },
    tooltip: shown && rowRef.current && (
      <ParameterTooltip id={tooltipId} anchor={rowRef.current}>
        <p className="text-fg leading-snug">{description}</p>
        {illustration}
      </ParameterTooltip>
    ),
  };
}
