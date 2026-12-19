import { COST_IMPASSABLE, COST_MIN } from '@leptoquark1/openage-pfadfinder';
import { describe, expect, it } from 'vitest';
import { fitsLabyrinth, generateLabyrinth, type LabyrinthCell } from '../src/world/labyrinth.js';
import { World } from '../src/world/world.js';

const COLS = 16;
const ROWS = 16;

function carve(viewCols: number, viewRows: number, keptCells: readonly LabyrinthCell[] = []): Uint8Array {
  const costs = new Uint8Array(COLS * ROWS).fill(COST_IMPASSABLE);
  generateLabyrinth({ costs, cols: COLS, viewCols, viewRows }, keptCells);
  return costs;
}

function freeCellsInView(costs: Uint8Array, viewCols: number, viewRows: number): number[] {
  return Array.from(costs.keys()).filter(
    idx => idx % COLS < viewCols && Math.floor(idx / COLS) < viewRows && costs[idx] === COST_MIN,
  );
}

function reachableCount(free: readonly number[]): number {
  const open = new Set(free);
  const queue = [free[0]!];
  open.delete(free[0]!);
  for (const idx of queue) {
    const ne = idx % COLS;
    const neighbors = [idx - COLS, idx + COLS, ...(ne > 0 ? [idx - 1] : []), ...(ne < COLS - 1 ? [idx + 1] : [])];
    for (const next of neighbors) {
      if (open.delete(next)) {
        queue.push(next);
      }
    }
  }
  return queue.length;
}

describe('labyrinth carving', () => {
  it('needs at least three cells in both directions', () => {
    expect(fitsLabyrinth(3, 3)).toBe(true);
    expect(fitsLabyrinth(2, 3)).toBe(false);
    expect(fitsLabyrinth(3, 2)).toBe(false);
    expect(fitsLabyrinth(0, 0)).toBe(false);
  });

  it('leaves a world that is too small untouched', () => {
    const world = new World();
    world.resize(2, 10);
    world.addMovingObstacle(32, 160);
    world.generateLabyrinth();
    expect(world.hasLabyrinth()).toBe(false);
    expect(world.getObstacles()).toHaveLength(1);
  });

  it('connects every free cell in view, down to a single corridor', () => {
    for (let viewCols = 3; viewCols <= COLS; viewCols++) {
      for (let viewRows = 3; viewRows <= ROWS; viewRows++) {
        const corners = [
          { ne: 0, se: 0 },
          { ne: viewCols - 1, se: viewRows - 1 },
        ];
        const costs = carve(viewCols, viewRows, corners);
        const free = freeCellsInView(costs, viewCols, viewRows);
        expect(reachableCount(free)).toBe(free.length);
        for (const { ne, se } of corners) {
          expect(costs[ne + se * COLS]).toBe(COST_MIN);
        }
      }
    }
  });

  it('ignores kept cells outside the view', () => {
    const costs = carve(3, 3, [{ ne: 3, se: 1 }]);
    expect(freeCellsInView(costs, 3, 3)).toEqual([1 + COLS]);
  });
});
