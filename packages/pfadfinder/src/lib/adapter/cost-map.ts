import { CostField } from '../core/cost-field.js';
import { Grid, type GridOptions } from '../graph/grid.js';
import { Sector } from '../graph/sector.js';
import { COST_IMPASSABLE } from '../../shared/constants.js';
import type { GridId, Size2s, TileDelta, Vector2s } from '../../shared/types.js';

/**
 * Helpers for apps that keep their map as one global cost array
 * (`costs[ne + se * width]`) and need the sector-based `Grid` from it.
 */

/**
 * Build a `Grid` with initialized portals from a global cost map.
 * `size` is in cells and must be a multiple of `sectorSize` on both axes.
 */
export function buildGrid(
  costs: Uint8Array,
  size: Size2s,
  sectorSize: number,
  gridId: GridId = 0,
  options: GridOptions = {},
): Grid {
  assertMapFitsSectors(costs, size, sectorSize);

  const sectorsX = size.width / sectorSize;
  const sectorsY = size.height / sectorSize;
  const grid = new Grid(gridId, { width: sectorsX, height: sectorsY }, sectorSize, options);

  let sectorId = 0;
  for (let sy = 0; sy < sectorsY; sy++) {
    for (let sx = 0; sx < sectorsX; sx++) {
      const position = { x: sx, y: sy };
      grid.addSector(new Sector(sectorId++, position, sectorCostField(costs, size.width, sectorSize, position)));
    }
  }

  grid.initPortals();
  grid.initPortalNodes();
  return grid;
}

function assertMapFitsSectors(costs: Uint8Array, size: Size2s, sectorSize: number): void {
  if (!Number.isInteger(sectorSize) || sectorSize <= 0) {
    throw new RangeError(`sector size must be a positive integer, got ${sectorSize}`);
  }
  if (size.width % sectorSize !== 0 || size.height % sectorSize !== 0) {
    throw new Error(`map size ${size.width}x${size.height} is not a multiple of sector size ${sectorSize}`);
  }
  if (costs.length !== size.width * size.height) {
    throw new Error(`cost map has ${costs.length} cells, expected ${size.width * size.height}`);
  }
}

function sectorCostField(costs: Uint8Array, mapWidth: number, sectorSize: number, position: Vector2s): CostField {
  const local = new Uint8Array(sectorSize * sectorSize);
  for (let y = 0; y < sectorSize; y++) {
    const row = (position.y * sectorSize + y) * mapWidth + position.x * sectorSize;
    local.set(costs.subarray(row, row + sectorSize), y * sectorSize);
  }
  const costField = new CostField(sectorSize);
  costField.setCosts(local);
  return costField;
}

/**
 * Cells reachable from `start` over passable cells (4-connected flood fill).
 * Returns a mask with 1 for every reachable cell; all zero if `start` is
 * impassable or out of bounds.
 */
export function reachableFrom(costs: Uint8Array, size: Size2s, start: TileDelta): Uint8Array {
  const { width, height } = size;
  const seen = new Uint8Array(width * height);
  if (!isPassable(costs, size, start)) {
    return seen;
  }
  const startIdx = start.ne + start.se * width;

  const queue = new Int32Array(width * height);
  let head = 0;
  let tail = 0;
  queue[tail++] = startIdx;
  seen[startIdx] = 1;

  while (head < tail) {
    const idx = queue[head++]!;
    for (const n of neighborsWithinRowEnds(idx, width)) {
      if (n >= 0 && n < seen.length && !seen[n] && costs[n] !== COST_IMPASSABLE) {
        seen[n] = 1;
        queue[tail++] = n;
      }
    }
  }

  return seen;
}

function neighborsWithinRowEnds(idx: number, width: number): number[] {
  const x = idx % width;
  return [x > 0 ? idx - 1 : -1, x < width - 1 ? idx + 1 : -1, idx - width, idx + width];
}

function isPassable(costs: Uint8Array, size: Size2s, cell: TileDelta): boolean {
  return isInsideMap(size, cell) && costs[cell.ne + cell.se * size.width] !== COST_IMPASSABLE;
}

function isInsideMap(size: Size2s, cell: TileDelta): boolean {
  return cell.ne >= 0 && cell.se >= 0 && cell.ne < size.width && cell.se < size.height;
}

/**
 * The cell reachable from `from` that is closest (Euclidean) to `target`;
 * `target` itself when it is reachable, `null` when nothing is. Ties go to
 * the cell closer to `from`. Scans the whole map, O(width × height).
 */
export function nearestReachable(
  costs: Uint8Array,
  size: Size2s,
  from: TileDelta,
  target: TileDelta,
): TileDelta | null {
  const reachable = reachableFrom(costs, size, from);
  const { width } = size;
  if (isInsideMap(size, target) && reachable[target.ne + target.se * width]) {
    return { ne: target.ne, se: target.se };
  }

  let best: TileDelta | null = null;
  let bestDist = Infinity;
  let bestFromDist = Infinity;
  for (let idx = 0; idx < reachable.length; idx++) {
    if (!reachable[idx]) {
      continue;
    }
    const ne = idx % width;
    const se = (idx - ne) / width;
    const dist = (ne - target.ne) ** 2 + (se - target.se) ** 2;
    const fromDist = (ne - from.ne) ** 2 + (se - from.se) ** 2;
    if (dist < bestDist || (dist === bestDist && fromDist < bestFromDist)) {
      best = { ne, se };
      bestDist = dist;
      bestFromDist = fromDist;
    }
  }
  return best;
}
