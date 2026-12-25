import { describe, expect, it } from 'vitest';
import { COST_IMPASSABLE } from '../../src/shared/constants.js';
import { buildGrid } from '../../src/lib/adapter/cost-map.js';
import type { PortalCosts } from '../../src/shared/types.js';
import { followRoute, makeRandom, pathfinderWith } from '../helpers.js';
import { cheapestCostsWithoutCuttingCorners, costOfWalk, type MapRecipe, makeSeededMap } from '../route-quality.js';

const WIDTH = 96;
const MAPS = 6;
const STARTS_PER_MAP = 4;
const TARGETS_PER_START = 12;

const OPEN: MapRecipe = { wallShare: 0, terrainPatch: 0 };
const WALLS: MapRecipe = { wallShare: 0.15, terrainPatch: 0 };
const TERRAIN: MapRecipe = { wallShare: 0, terrainPatch: 6 };
const TERRAIN_AND_WALLS: MapRecipe = { wallShare: 0.1, terrainPatch: 6 };

function meanCostFactor(recipe: MapRecipe, sectorSize: number, portalCosts: PortalCosts): number {
  const factors: number[] = [];
  for (let seed = 1; seed <= MAPS; seed++) {
    const map = makeSeededMap(WIDTH, seed, recipe);
    const pathfinder = pathfinderWith(
      buildGrid(map.costs, { width: WIDTH, height: WIDTH }, sectorSize, 0, { portalCosts }),
    );
    const random = makeRandom(seed + 1000);
    const passableCells = [...map.costs.keys()].filter(idx => map.costs[idx] !== COST_IMPASSABLE);
    const randomCell = () => {
      const idx = passableCells[Math.floor(random() * passableCells.length)]!;
      return { ne: idx % WIDTH, se: Math.floor(idx / WIDTH) };
    };
    for (let s = 0; s < STARTS_PER_MAP; s++) {
      const start = randomCell();
      const cheapest = cheapestCostsWithoutCuttingCorners(map, start);
      for (let t = 0; t < TARGETS_PER_START; t++) {
        const target = randomCell();
        const optimum = cheapest[target.ne + target.se * WIDTH]!;
        const route = pathfinder.getFlowRoute({ gridId: 0, start, target });
        if (!route || optimum === 0 || !Number.isFinite(optimum)) {
          continue;
        }
        const cells = followRoute(route, start, WIDTH * WIDTH);
        expect(cells.at(-1)).toEqual(target);
        factors.push(costOfWalk(map, cells) / optimum);
      }
    }
  }
  return factors.reduce((sum, factor) => sum + factor, 0) / factors.length;
}

describe('route cost relative to an optimal search', () => {
  it.each<[string, MapRecipe, number, number, number]>([
    ['open, sector size 16', OPEN, 16, 1.13, 1.13],
    ['walls, sector size 8', WALLS, 8, 1.1, 1.1],
    ['walls, sector size 16', WALLS, 16, 1.07, 1.08],
    ['terrain, sector size 8', TERRAIN, 8, 3.11, 1.91],
    ['terrain, sector size 16', TERRAIN, 16, 1.98, 1.79],
    ['terrain and walls, sector size 16', TERRAIN_AND_WALLS, 16, 2.39, 1.35],
  ])('stays at its mean factor: %s', (_, recipe, sectorSize, withDistanceCosts, withTerrainCosts) => {
    expect.soft(meanCostFactor(recipe, sectorSize, 'distance')).toBeCloseTo(withDistanceCosts, 2);
    expect.soft(meanCostFactor(recipe, sectorSize, 'terrain')).toBeCloseTo(withTerrainCosts, 2);
  });
});
