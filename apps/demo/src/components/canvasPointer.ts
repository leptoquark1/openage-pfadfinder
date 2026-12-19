export interface CanvasPoint {
  readonly x: number;
  readonly y: number;
}

export interface CanvasSize {
  readonly width: number;
  readonly height: number;
}

export interface HintPreference {
  readonly above: boolean;
  readonly left: boolean;
}

export interface HintPlacement {
  readonly vertical: 'above' | 'below';
  readonly horizontal: 'left' | 'right';
  readonly transform: string;
}

const PREVIEW_GLIDE_MS = 35;
const HINT_GAP = 20;
const HINT_TAIL_INSET = 15;

/** Moves the preview towards the cell under the pointer; a fresh preview starts right on it. */
export function glidePreview(
  from: CanvasPoint | null,
  cell: CanvasPoint,
  elapsedMs: number,
  reducedMotion: boolean,
): CanvasPoint {
  if (!from) {
    return cell;
  }
  const follow = reducedMotion ? 1 : 1 - Math.exp(-elapsedMs / PREVIEW_GLIDE_MS);
  return { x: from.x + (cell.x - from.x) * follow, y: from.y + (cell.y - from.y) * follow };
}

const takesFirstSide = (preferred: boolean, firstFits: boolean, secondFits: boolean): boolean =>
  preferred ? firstFits || !secondFits : !secondFits && firstFits;

/** Puts the hint on its preferred side of the pointer, or on the other side when only that one has room. */
export function placeHint(
  pointer: CanvasPoint,
  hint: CanvasSize,
  canvas: CanvasSize,
  preference: HintPreference,
): HintPlacement {
  const above = takesFirstSide(
    preference.above,
    pointer.y - HINT_GAP - hint.height > 0,
    pointer.y + HINT_GAP + hint.height < canvas.height,
  );
  const left = takesFirstSide(
    preference.left,
    pointer.x + HINT_TAIL_INSET - hint.width > 0,
    pointer.x - HINT_TAIL_INSET + hint.width < canvas.width,
  );
  const x = left ? `calc(${pointer.x + HINT_TAIL_INSET}px - 100%)` : `${pointer.x - HINT_TAIL_INSET}px`;
  const y = above ? `calc(${pointer.y - HINT_GAP}px - 100%)` : `${pointer.y + HINT_GAP}px`;
  return {
    vertical: above ? 'above' : 'below',
    horizontal: left ? 'left' : 'right',
    transform: `translate(${x}, ${y})`,
  };
}
