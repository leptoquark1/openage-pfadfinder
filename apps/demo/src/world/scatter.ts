import { COST_IMPASSABLE, COST_MIN, type Waypoint } from '@leptoquark1/openage-pfadfinder';
import { type CellRange, cellsIn, intersect, neighborsOf, rangeContains } from './geometry.js';

/** Radius in cells around the target that `scatterWalls` rewrites. */
export const SCATTER_RADIUS = 12;
/** Share of the scatter area's cells that end up as wall. */
const SCATTER_WALL_DENSITY = 0.22;
/** Cell-count range of one scattered wall segment. */
const SCATTER_SEGMENT_MIN = 2;
const SCATTER_SEGMENT_MAX = 5;

export interface ScatterArea {
  readonly costs: Uint8Array;
  readonly cols: number;
  readonly view: CellRange;
}

export interface ScatterKeeps {
  readonly target: Waypoint;
  readonly mobCells: readonly Waypoint[];
  readonly obstacleCells: readonly Waypoint[];
}

/**
 * Scatter random wall segments around the target: no closed maze, just loose
 * obstacles. Everything within `SCATTER_RADIUS` cells of the target is
 * rewritten — walls cleared first, then short straight segments stamped until
 * roughly `SCATTER_WALL_DENSITY` of the area is wall.
 *
 * The target, mobs and moving obstacles keep their cells plus the four
 * neighbours free (no object buried, every pocket open), and a straight
 * corridor is carved from the target to every mob inside the area — so a
 * route to the target always exists, whatever the dice rolled.
 *
 * Returns the rewritten cells.
 */
export function scatterWalls({ costs, cols, view }: ScatterArea, keeps: ScatterKeeps): CellRange {
  const { target, mobCells, obstacleCells } = keeps;
  const around = {
    minNe: target.ne - SCATTER_RADIUS,
    maxNe: target.ne + SCATTER_RADIUS,
    minSe: target.se - SCATTER_RADIUS,
    maxSe: target.se + SCATTER_RADIUS,
  };
  const bounds = intersect(view, around);
  for (const { ne, se } of cellsIn(bounds)) {
    costs[ne + se * cols] = COST_MIN;
  }

  const keptFree = new Set<number>();
  for (const cell of [target, ...mobCells, ...obstacleCells]) {
    for (const { ne, se } of [cell, ...neighborsOf(cell)]) {
      if (rangeContains(view, ne, se)) {
        keptFree.add(ne + se * cols);
      }
    }
  }
  stampSegments({ costs, cols, view }, bounds, keptFree);

  for (const cell of mobCells) {
    if (rangeContains(around, cell.ne, cell.se)) {
      carveCorridor(costs, cols, target, cell);
    }
  }
  return bounds;
}

function stampSegments({ costs, cols }: ScatterArea, bounds: CellRange, keptFree: ReadonlySet<number>): void {
  const width = bounds.maxNe - bounds.minNe + 1;
  const height = bounds.maxSe - bounds.minSe + 1;
  const wallBudget = Math.floor(width * height * SCATTER_WALL_DENSITY);
  let stamped = 0;
  for (let attempt = 0; stamped < wallBudget && attempt < wallBudget * 20; attempt++) {
    const horizontal = Math.random() < 0.5;
    const length = SCATTER_SEGMENT_MIN + randomBelow(SCATTER_SEGMENT_MAX - SCATTER_SEGMENT_MIN + 1);
    const start = { ne: bounds.minNe + randomBelow(width), se: bounds.minSe + randomBelow(height) };
    for (let i = 0; i < length; i++) {
      const ne = horizontal ? start.ne + i : start.ne;
      const se = horizontal ? start.se : start.se + i;
      if (!rangeContains(bounds, ne, se)) {
        break;
      }
      const idx = ne + se * cols;
      if (costs[idx] !== COST_IMPASSABLE && !keptFree.has(idx)) {
        costs[idx] = COST_IMPASSABLE;
        stamped++;
      }
    }
  }
}

function randomBelow(limit: number): number {
  return Math.floor(Math.random() * limit);
}

/** Clear the cells along the straight line between two cells (Bresenham). */
function carveCorridor(costs: Uint8Array, cols: number, from: Waypoint, to: Waypoint): void {
  let { ne, se } = from;
  const dNe = Math.abs(to.ne - ne);
  const dSe = Math.abs(to.se - se);
  const stepNe = ne < to.ne ? 1 : -1;
  const stepSe = se < to.se ? 1 : -1;
  let err = dNe - dSe;

  for (;;) {
    costs[ne + se * cols] = COST_MIN;
    if (ne === to.ne && se === to.se) {
      break;
    }
    const e2 = 2 * err;
    if (e2 > -dSe) {
      err -= dSe;
      ne += stepNe;
    }
    if (e2 < dNe) {
      err += dNe;
      se += stepSe;
    }
  }
}
