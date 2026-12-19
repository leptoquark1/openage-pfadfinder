import type { TileDelta } from '../../shared/types.js';

/**
 * Modified Bresenham's line algorithm.
 * Traces cells from a corner point to the field edge,
 * away from the target. Used for LOS shadowcasting
 * to mark cells blocked by obstacle corners.
 *
 * Port of openage's IntegrationField::bresenhams_line().
 */
export function bresenhamLine(target: TileDelta, cornerX: number, cornerY: number, size: number): number[] {
  const cells: number[] = [];

  // Target center (offset by 0.5 for cell center)
  const tx = target.ne + 0.5;
  const ty = target.se + 0.5;

  const stepX = cornerX < tx ? -1 : 1;
  const stepY = cornerY < ty ? -1 : 1;
  const slope = Math.abs(ty - cornerY) / Math.abs(tx - cornerX);

  let cellX = firstCellBeyondCorner(cornerX, stepX);
  let cellY = firstCellBeyondCorner(cornerY, stepY);
  let error = slope;

  while (isBeforeEdge(cellX, stepX, size) && isBeforeEdge(cellY, stepY, size)) {
    cells.push(cellX + cellY * size);
    if (error > 1.0) {
      cellY += stepY;
      error -= 1.0;
    } else {
      cellX += stepX;
      error += slope;
    }
  }

  return cells;
}

function firstCellBeyondCorner(corner: number, step: number): number {
  return step < 0 ? corner - 1 : corner;
}

function isBeforeEdge(cell: number, step: number, size: number): boolean {
  return step < 0 ? cell >= 0 : cell < size;
}
