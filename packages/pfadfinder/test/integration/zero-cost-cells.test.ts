import { describe, expect, it } from 'vitest';
import { COST_IMPASSABLE, COST_INIT, COST_MIN } from '../../src/shared/constants.js';
import { buildGrid } from '../../src/lib/adapter/cost-map.js';
import type { TileDelta } from '../../src/shared/types.js';
import { floodFill, followRoute, makeRandom, pathfinderWith } from '../helpers.js';

const SECTOR_SIZE = 8;
const CELLS = 32;
const MAPS_PER_SHARE = 10;
const REQUESTS_PER_MAP = 20;

function randomCosts(rand: () => number, zeroShare: number, wallShare: number): Uint8Array {
  return Uint8Array.from({ length: CELLS * CELLS }, () => {
    if (rand() < wallShare) {
      return COST_IMPASSABLE;
    }
    return rand() < zeroShare ? COST_INIT : COST_MIN + Math.floor(rand() * 4);
  });
}

function pathfinderOn(costs: Uint8Array) {
  return pathfinderWith(buildGrid(costs, { width: CELLS, height: CELLS }, SECTOR_SIZE));
}

function randomPassableCell(costs: Uint8Array, rand: () => number): TileDelta {
  for (;;) {
    const idx = Math.floor(rand() * costs.length);
    if (costs[idx] !== COST_IMPASSABLE) {
      return { ne: idx % CELLS, se: Math.floor(idx / CELLS) };
    }
  }
}

describe('zero-cost cells', () => {
  for (const [zeroShare, wallShare] of [
    [1, 0],
    [0.5, 0.2],
    [0.2, 0.1],
  ] as const) {
    it(`routes like on minimum-cost cells with ${zeroShare * 100} % zeros and ${wallShare * 100} % walls`, () => {
      const rand = makeRandom(7);
      for (let map = 0; map < MAPS_PER_SHARE; map++) {
        const costs = randomCosts(rand, zeroShare, wallShare);
        const withZeros = pathfinderOn(costs);
        const withMinimum = pathfinderOn(costs.map(cost => Math.max(cost, COST_MIN)));

        for (let request = 0; request < REQUESTS_PER_MAP; request++) {
          const start = randomPassableCell(costs, rand);
          const target = randomPassableCell(costs, rand);
          const label = `map ${map}: ${start.ne},${start.se} to ${target.ne},${target.se}`;
          const path = withZeros.getPath({ gridId: 0, start, target });
          expect(path, label).toEqual(withMinimum.getPath({ gridId: 0, start, target }));

          const isReachable = floodFill(costs, CELLS, [start.ne + start.se * CELLS]).has(target.ne + target.se * CELLS);
          const route = withZeros.getFlowRoute({ gridId: 0, start, target });
          expect(route !== null, label).toBe(isReachable);
          if (route) {
            expect(followRoute(route, start, CELLS * CELLS).at(-1), label).toEqual(target);
          }
        }
      }
    });
  }
});
