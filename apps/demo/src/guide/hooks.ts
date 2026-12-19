import { type RefObject, useEffect, useLayoutEffect, useState } from 'react';
import type { Player } from './player.js';

/** Follows a measurement of an element; `measure` must keep its identity between renders. */
export function useMeasured<T>(
  ref: RefObject<HTMLElement | null>,
  measure: (element: HTMLElement) => T,
  initial: T,
): T {
  const [measured, setMeasured] = useState(initial);
  useLayoutEffect(() => {
    const element = ref.current!;
    const update = () => setMeasured(measure(element));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, measure]);
  return measured;
}

/** The action of a key in the guide, or null when the guide leaves the key alone. */
export function shortcutAction(
  { key, shiftKey }: Pick<KeyboardEvent, 'key' | 'shiftKey'>,
  player: Player,
  seekChapter: (direction: 1 | -1) => void,
): (() => void) | null {
  switch (key) {
    case ' ':
      return () => player.stepForward();
    case 'ArrowRight':
      return shiftKey ? () => seekChapter(1) : () => player.stepForward();
    case 'ArrowLeft':
      return shiftKey ? () => seekChapter(-1) : () => player.stepBack();
    case 'Home':
      return () => player.seek(0);
    case 'End':
      return () => player.seek(player.last);
    default:
      return null;
  }
}

const hasSystemModifier = (e: KeyboardEvent) => e.ctrlKey || e.metaKey || e.altKey;

/** A focused button handles Space itself. */
const pressesButton = (e: KeyboardEvent) =>
  e.key === ' ' && e.target instanceof Element && e.target.closest('button') !== null;

export function useGuideShortcuts(
  player: Player,
  seekChapter: (direction: 1 | -1) => void,
  tourRef: RefObject<unknown>,
): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (hasSystemModifier(e) || tourRef.current || pressesButton(e)) {
        return;
      }
      const action = shortcutAction(e, player, seekChapter);
      if (action) {
        action();
        e.preventDefault();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [player, seekChapter, tourRef]);
}
