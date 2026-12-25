import { BinaryHeap } from '../src/lib/internal/binary-heap.js';
import { COST_IMPASSABLE, COST_MIN } from '../src/shared/constants.js';
import type { TileDelta, Waypoint } from '../src/shared/types.js';
import { makeRandom } from './helpers.js';

const DIAGONAL_LENGTH = Math.SQRT2;
const TERRAIN_COSTS = [1, 1, 4, 12, 30];

export interface SeededMap {
  readonly width: number;
  readonly costs: Uint8Array;
}

export interface MapRecipe {
  readonly wallShare: number;
  readonly terrainPatch: number;
}

export function makeSeededMap(width: number, seed: number, { wallShare, terrainPatch }: MapRecipe): SeededMap {
  const random = makeRandom(seed);
  const patchesPerRow = terrainPatch > 0 ? Math.ceil(width / terrainPatch) : 0;
  const patches = Array.from(
    { length: patchesPerRow * patchesPerRow },
    () => TERRAIN_COSTS[Math.floor(random() * TERRAIN_COSTS.length)]!,
  );
  const costs = new Uint8Array(width * width).map((_, idx) => {
    if (random() < wallShare) {
      return COST_IMPASSABLE;
    }
    const patchX = Math.floor((idx % width) / terrainPatch);
    const patchY = Math.floor(idx / width / terrainPatch);
    return terrainPatch > 0 ? patches[patchX + patchY * patchesPerRow]! : COST_MIN;
  });
  return { width, costs };
}

export function cheapestCostsWithoutCuttingCorners({ width, costs }: SeededMap, start: TileDelta): Float64Array {
  const best = new Float64Array(costs.length).fill(Infinity);
  const open = new BinaryHeap<number>();
  const passable = (x: number, y: number): boolean =>
    x >= 0 && y >= 0 && x < width && y < width && costs[x + y * width] !== COST_IMPASSABLE;

  best[start.ne + start.se * width] = 0;
  open.push(start.ne + start.se * width, 0);
  for (let current = open.pop(); current !== undefined; current = open.pop()) {
    const x = current % width;
    const y = Math.floor(current / width);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if ((dx === 0 && dy === 0) || !passable(x + dx, y + dy) || !passable(x + dx, y) || !passable(x, y + dy)) {
          continue;
        }
        const idx = x + dx + (y + dy) * width;
        const cost = best[current]! + costs[idx]! * (dx !== 0 && dy !== 0 ? DIAGONAL_LENGTH : 1);
        if (cost < best[idx]!) {
          best[idx] = cost;
          if (!open.updatePriority(idx, cost)) {
            open.push(idx, cost);
          }
        }
      }
    }
  }
  return best;
}

export function costOfWalk({ width, costs }: SeededMap, cells: readonly Waypoint[]): number {
  let total = 0;
  for (let i = 1; i < cells.length; i++) {
    const { ne, se } = cells[i]!;
    const previous = cells[i - 1]!;
    const length = Math.hypot(ne - previous.ne, se - previous.se);
    const lastStepLength = Math.min(length, DIAGONAL_LENGTH);
    const lengthInSightOfTarget = length - lastStepLength;
    total += lengthInSightOfTarget * COST_MIN + lastStepLength * costs[ne + se * width]!;
  }
  return total;
}
