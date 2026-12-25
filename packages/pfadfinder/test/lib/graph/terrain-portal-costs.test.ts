import { describe, expect, it } from 'vitest';
import type { Grid } from '../../../src/lib/graph/grid.js';
import { COST_IMPASSABLE, COST_MIN } from '../../../src/shared/constants.js';
import { buildGrid } from '../../../src/lib/adapter/cost-map.js';
import type { PortalCosts, SectorId, TileDelta } from '../../../src/shared/types.js';
import { floodFill, followRoute, makeRandom, pathfinderWith, portalLayoutOf } from '../../helpers.js';
import { makeSeededMap } from '../../route-quality.js';

const SECTOR = 8;
const WIDTH = 32;
const SIZE = { width: WIDTH, height: WIDTH };
const TERRAIN_AND_WALLS = { wallShare: 0.2, terrainPatch: 5 };

const terrainGrid = (costs: Uint8Array): Grid => buildGrid(costs, SIZE, SECTOR, 0, { portalCosts: 'terrain' });

function exitCostsOf(grid: Grid): [SectorId, number[]][] {
  return grid.getSectors().map(sector => {
    const id = sector.getId();
    return [
      id,
      sector.getPortals().flatMap(portal => [...grid.getPortalMap().get(portal.getId())!.getExits(id).values()]),
    ];
  });
}

function sectorsCrossed(grid: Grid, start: TileDelta, target: TileDelta): Set<SectorId | undefined> {
  const route = pathfinderWith(grid).getFlowRoute({ gridId: 0, start, target })!;
  return new Set(followRoute(route, start, WIDTH * WIDTH).map(({ ne, se }) => grid.getSectorAt(ne, se)?.getId()));
}

function costsWithSwampInMiddleSector(): Uint8Array {
  return new Uint8Array(24 * 24).map((_, idx) => {
    const ne = idx % 24;
    const se = Math.floor(idx / 24);
    return ne >= 8 && ne < 16 && se < 16 ? 50 : COST_MIN;
  });
}

describe('terrain portal costs', () => {
  it('count the cells of the cheapest way between two portal centers', () => {
    const costs = new Uint8Array(12 * 4).fill(COST_MIN);
    for (let se = 0; se < 4; se++) {
      costs[6 + se * 12] = se === 3 ? 2 : 20;
    }
    const grid = buildGrid(costs, { width: 12, height: 4 }, 4, 0, { portalCosts: 'terrain' });
    const [west, east] = grid.getSector(1)!.getPortals();
    const exits = (portal: typeof west) => [...grid.getPortalMap().get(portal!.getId())!.getExits(1).values()];

    expect(exits(west)).toEqual([90]);
    expect(exits(east)).toEqual([90]);
  });

  it('lead around expensive sectors that distance costs lead through', () => {
    const size = { width: 24, height: 24 };
    const start = { ne: 2, se: 4 };
    const target = { ne: 21, se: 4 };
    const costs = costsWithSwampInMiddleSector();

    expect(sectorsCrossed(buildGrid(costs, size, SECTOR), start, target)).toContain(1);
    const crossed = sectorsCrossed(buildGrid(costs, size, SECTOR, 0, { portalCosts: 'terrain' }), start, target);
    expect(crossed).not.toContain(1);
    expect(crossed).toContain(7);
  });

  describe('for the walk to the first and from the last portal', () => {
    const size = { width: 24, height: 24 };
    const swampSouthInSector = (sectorX: number) =>
      new Uint8Array(24 * 24).map((_, idx) => {
        const ne = idx % 24;
        const se = Math.floor(idx / 24);
        const isWallBesideMiddleSector = (ne === 8 || ne === 15) && se >= 8 && se < 16;
        const isSwamp = Math.floor(ne / 8) === sectorX && se === 14;
        return isWallBesideMiddleSector ? COST_IMPASSABLE : isSwamp ? 60 : COST_MIN;
      });
    const start = { ne: 3, se: 13 };
    const target = { ne: 20, se: 13 };
    const crossesNorth = (costs: Uint8Array, portalCosts: PortalCosts, firstLegCosts?: PortalCosts): boolean => {
      const grid = buildGrid(costs, size, SECTOR, 0, { portalCosts });
      const request = { gridId: 0, start, target, ...(firstLegCosts && { firstLegCosts }) };
      const route = pathfinderWith(grid).getFlowRoute(request)!;
      const cells = followRoute(route, start, 24 * 24);
      expect(cells.at(-1)).toEqual(target);
      return cells.some(({ se }) => se < 8);
    };

    it.each([
      ['first', 0],
      ['last', 2],
    ])('lead away from a swamp on the %s leg', (_, sectorX) => {
      const costs = swampSouthInSector(sectorX);
      expect(crossesNorth(costs, 'distance')).toBe(false);
      expect(crossesNorth(costs, 'terrain')).toBe(true);
    });

    it('count the first leg as distance on request', () => {
      expect(crossesNorth(swampSouthInSector(0), 'terrain', 'distance')).toBe(false);
      expect(crossesNorth(swampSouthInSector(2), 'terrain', 'distance')).toBe(true);
    });
  });

  it('are the same after incremental updates as in a fresh grid', () => {
    const random = makeRandom(11);
    const { costs } = makeSeededMap(WIDTH, 3, TERRAIN_AND_WALLS);
    const grid = terrainGrid(costs);
    for (let round = 0; round < 25; round++) {
      const changes = Array.from({ length: 6 }, () => ({
        ne: Math.floor(random() * WIDTH),
        se: Math.floor(random() * WIDTH),
        cost: random() < 0.3 ? COST_IMPASSABLE : 1 + Math.floor(random() * 40),
      }));
      for (const { ne, se, cost } of changes) {
        costs[ne + se * WIDTH] = cost;
      }
      grid.updateCosts(changes);
      const fresh = terrainGrid(costs);
      expect(portalLayoutOf(grid)).toEqual(portalLayoutOf(fresh));
      expect(exitCostsOf(grid)).toEqual(exitCostsOf(fresh));
    }
  });

  it('never change which cells are reachable', () => {
    const map = makeSeededMap(WIDTH, 7, { wallShare: 0.35, terrainPatch: 5 });
    const pathfinder = pathfinderWith(terrainGrid(map.costs));
    const startIdx = map.costs.findIndex(cost => cost !== COST_IMPASSABLE);
    const start = { ne: startIdx % WIDTH, se: Math.floor(startIdx / WIDTH) };
    const reachable = floodFill(map.costs, WIDTH, [startIdx]);
    for (let idx = 0; idx < map.costs.length; idx++) {
      const target = { ne: idx % WIDTH, se: Math.floor(idx / WIDTH) };
      expect(pathfinder.getFlowRoute({ gridId: 0, start, target }) !== null, `${idx}`).toBe(reachable.has(idx));
    }
  });

  it('follow cost fields written directly once they are refreshed', () => {
    const { costs } = makeSeededMap(WIDTH, 5, TERRAIN_AND_WALLS);
    const raised = costs.map(cost => (cost === COST_IMPASSABLE ? cost : cost + 50));
    const distanceGrid = buildGrid(costs, SIZE, SECTOR);
    const distanceCosts = exitCostsOf(distanceGrid);
    const grid = terrainGrid(costs);
    const raisedGrid = terrainGrid(raised);

    for (const [i, sector] of grid.getSectors().entries()) {
      const raisedCosts = raisedGrid.getSectors()[i]!.getCostField().getCosts();
      sector.getCostField().setCosts(raisedCosts);
      distanceGrid.getSectors()[i]!.getCostField().setCosts(raisedCosts);
    }
    expect(exitCostsOf(grid)).not.toEqual(exitCostsOf(raisedGrid));

    grid.refreshPortalCosts(grid.getSectors().map(sector => sector.getId()));
    distanceGrid.refreshPortalCosts(distanceGrid.getSectors().map(sector => sector.getId()));
    expect(exitCostsOf(grid)).toEqual(exitCostsOf(raisedGrid));
    expect(exitCostsOf(distanceGrid)).toEqual(distanceCosts);
  });
});
