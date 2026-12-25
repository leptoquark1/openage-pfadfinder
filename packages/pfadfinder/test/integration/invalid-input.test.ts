import { describe, expect, it } from 'vitest';
import { CostField } from '../../src/lib/core/cost-field.js';
import { Grid } from '../../src/lib/graph/grid.js';
import { Sector } from '../../src/lib/graph/sector.js';
import { COST_IMPASSABLE, COST_MIN } from '../../src/shared/constants.js';
import { buildGrid } from '../../src/lib/adapter/cost-map.js';
import { PathResult } from '../../src/shared/types.js';
import { makeRandom, pathfinderWith } from '../helpers.js';

const SECTOR_SIZE = 8;
const SECTORS = 4;
const CELLS = SECTOR_SIZE * SECTORS;
const CELL = { ne: 1, se: 1 };

function openGrid(): Grid {
  return buildGrid(new Uint8Array(CELLS * CELLS).fill(COST_MIN), { width: CELLS, height: CELLS }, SECTOR_SIZE);
}

function costsOf(grid: Grid): number[][] {
  return grid.getSectors().map(sector => [...sector.getCostField().getCosts()]);
}

describe('Grid.updateCosts() input', () => {
  for (const change of [
    { ...CELL, cost: 300 },
    { ...CELL, cost: -1 },
    { ...CELL, cost: 1.5 },
    { ...CELL, cost: Number.NaN },
    { ne: 1.5, se: 1, cost: 2 },
    { ne: 1, se: Number.NaN, cost: 2 },
  ]) {
    it(`rejects ${change.ne},${change.se} with cost ${change.cost} and changes no cell`, () => {
      const grid = openGrid();
      const before = costsOf(grid);
      expect(() => grid.updateCosts([{ ne: 9, se: 9, cost: COST_IMPASSABLE }, change])).toThrow(RangeError);
      expect(costsOf(grid)).toEqual(before);
    });
  }

  it('accepts the lowest and highest cost and ignores cells outside the grid', () => {
    const grid = openGrid();
    grid.updateCosts([
      { ne: 0, se: 0, cost: 0 },
      { ne: 1, se: 0, cost: COST_IMPASSABLE },
      { ne: -1, se: CELLS, cost: 5 },
    ]);
    const field = grid.getSector(0)!.getCostField();
    expect([field.getCost(0, 0), field.getCost(1, 0)]).toEqual([0, COST_IMPASSABLE]);
  });
});

describe('route request input', () => {
  const pathfinder = pathfinderWith(openGrid());

  for (const [start, target] of [
    [{ ne: 1.5, se: 1 }, CELL],
    [CELL, { ne: 1, se: 20.25 }],
  ] as const) {
    it(`rejects the request from ${start.ne},${start.se} to ${target.ne},${target.se}`, () => {
      expect(() => pathfinder.getPath({ gridId: 0, start, target })).toThrow(RangeError);
      expect(() => pathfinder.getFlowRoute({ gridId: 0, start, target })).toThrow(RangeError);
    });
  }

  it('reports coordinates that are not finite as out of bounds', () => {
    for (const ne of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const path = pathfinder.getPath({ gridId: 0, start: { ne, se: 1 }, target: CELL });
      expect(path.result).toBe(PathResult.OUT_OF_BOUNDS);
    }
  });
});

describe('grid layout input', () => {
  const sectorAt = (id: number, x: number, y: number) => new Sector(id, { x, y }, new CostField(SECTOR_SIZE));

  it('rejects sector sizes that are not positive integers', () => {
    for (const sectorSize of [0, -8, 0.5, Number.NaN]) {
      expect(() => buildGrid(new Uint8Array(64), { width: 8, height: 8 }, sectorSize)).toThrow(RangeError);
    }
  });

  it('rejects sectors that do not come row by row', () => {
    const size = { width: 2, height: 2 };
    expect(() => new Grid(0, size, [sectorAt(0, 0, 0), sectorAt(1, 0, 1)])).toThrow(RangeError);
    const grid = new Grid(0, size, SECTOR_SIZE);
    grid.addSector(sectorAt(0, 0, 0));
    expect(() => grid.addSector(sectorAt(1, 0, 1))).toThrow(/expected position 1,0, got 0,1/);
    expect(grid.getSectors()).toHaveLength(1);
  });

  it('plans the same routes whatever ids the sectors have', () => {
    const rand = makeRandom(3);
    const randomCell = () => ({ ne: Math.floor(rand() * CELLS), se: Math.floor(rand() * CELLS) });
    for (let map = 0; map < 10; map++) {
      const costs = Uint8Array.from({ length: CELLS * CELLS }, () => (rand() < 0.2 ? COST_IMPASSABLE : COST_MIN));
      const numbered = buildGrid(costs, { width: CELLS, height: CELLS }, SECTOR_SIZE);
      const reversed = new Grid(0, { width: SECTORS, height: SECTORS }, SECTOR_SIZE);
      for (const sector of numbered.getSectors()) {
        const id = SECTORS * SECTORS - 1 - sector.getId();
        reversed.addSector(new Sector(id, sector.getPosition(), sector.getCostField()));
      }
      reversed.initPortals();
      reversed.initPortalNodes();

      for (let request = 0; request < 20; request++) {
        const [start, target] = [randomCell(), randomCell()];
        expect(pathfinderWith(reversed).getPath({ gridId: 0, start, target })).toEqual(
          pathfinderWith(numbered).getPath({ gridId: 0, start, target }),
        );
      }
    }
  });
});
