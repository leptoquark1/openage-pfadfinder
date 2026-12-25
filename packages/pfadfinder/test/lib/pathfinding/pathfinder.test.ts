import { describe, expect, it } from 'vitest';
import { CostField } from '../../../src/lib/core/cost-field.js';
import { Grid } from '../../../src/lib/graph/grid.js';
import { Portal } from '../../../src/lib/graph/portal.js';
import { Sector } from '../../../src/lib/graph/sector.js';
import { Pathfinder } from '../../../src/lib/pathfinding/pathfinder.js';
import { COST_IMPASSABLE } from '../../../src/shared/constants.js';
import { buildGrid } from '../../../src/lib/adapter/cost-map.js';
import { PathResult, PortalDirection } from '../../../src/shared/types.js';
import { columnOf, openGridWithWalls, pathfinderWith } from '../../helpers.js';

describe('Grid and Sector', () => {
  it('creates a grid with sectors', () => {
    const grid = new Grid(0, { width: 2, height: 2 }, 4);
    expect(grid.getId()).toBe(0);
    expect(grid.getSize()).toEqual({ width: 2, height: 2 });
    expect(grid.getSectorSize()).toBe(4);
  });

  it('globalToLocal converts correctly', () => {
    const grid = new Grid(0, { width: 3, height: 3 }, 5);
    const result = grid.globalToLocal(7, 3);
    expect(result.sectorX).toBe(1);
    expect(result.sectorY).toBe(0);
    expect(result.localNe).toBe(2);
    expect(result.localSe).toBe(3);
  });

  it('getSectorAt returns correct sector', () => {
    const grid = new Grid(0, { width: 2, height: 2 }, 5);
    const cf1 = new CostField(5);
    cf1.setCosts(new Uint8Array(25).fill(1));
    const sector0 = new Sector(0, { x: 0, y: 0 }, cf1);
    grid.addSector(sector0);

    const s = grid.getSectorAt(3, 2);
    expect(s).toBe(sector0);
  });

  it('initPortals finds portals between adjacent open sectors', () => {
    const grid = openGridWithWalls(5, 2, 1);

    expect(grid.getSector(0)!.getPortals().length).toBeGreaterThan(0);
    expect(grid.getSector(1)!.getPortals().length).toBeGreaterThan(0);
  });

  it('initPortals skips blocked edges', () => {
    const grid = openGridWithWalls(3, 2, 1, [...columnOf(2, 0, 2), ...columnOf(3, 0, 2)]);

    expect(grid.getSector(0)!.getPortals().length).toBe(0);
    expect(grid.getSector(1)!.getPortals().length).toBe(0);
  });
});

describe('Pathfinder', () => {
  const start = { ne: 0, se: 0 };

  it('getPath returns OUT_OF_BOUNDS for out-of-bounds target', () => {
    const path = pathfinderWith(openGridWithWalls(5, 1, 1)).getPath({ gridId: 0, start, target: { ne: 100, se: 100 } });

    expect(path.result).toBe(PathResult.OUT_OF_BOUNDS);
  });

  it('getPath returns NOT_FOUND for impassable target', () => {
    const grid = openGridWithWalls(5, 1, 1, [[4, 4]]);
    const path = pathfinderWith(grid).getPath({ gridId: 0, start, target: { ne: 4, se: 4 } });

    expect(path.result).toBe(PathResult.NOT_FOUND);
  });

  it('getPath finds path in a single sector', () => {
    const target = { ne: 4, se: 4 };
    const path = pathfinderWith(openGridWithWalls(5, 1, 1)).getPath({ gridId: 0, start, target });

    expect(path.result).toBe(PathResult.FOUND);
    expect(path.waypoints[0]).toEqual(start);
    expect(path.waypoints.at(-1)).toEqual(target);
  });

  it('getPath leads through the gap in a wall', () => {
    const grid = openGridWithWalls(5, 1, 1, [...columnOf(2, 0, 1), ...columnOf(2, 3, 4)]);
    const path = pathfinderWith(grid).getPath({ gridId: 0, start, target: { ne: 4, se: 0 } });

    expect(path.result).toBe(PathResult.FOUND);
    expect(path.waypoints).toEqual(
      expect.arrayContaining([
        { ne: 1, se: 2 },
        { ne: 3, se: 2 },
      ]),
    );
  });
});

describe('Pathfinder requests without a route', () => {
  const SIZE = 8;
  const inside = { ne: 1, se: 1 };

  function openPathfinder(): Pathfinder {
    const pf = new Pathfinder();
    pf.addGrid(buildGrid(new Uint8Array(SIZE * SIZE).fill(1), { width: SIZE, height: SIZE }, 4));
    return pf;
  }

  it('finds no route in a grid it does not know', () => {
    const pf = openPathfinder();
    const request = { gridId: 7, start: inside, target: { ne: 2, se: 2 } };

    expect(pf.getGrid(0)?.getId()).toBe(0);
    expect(pf.getGrid(7)).toBeUndefined();
    expect(pf.getPath(request)).toEqual({ result: PathResult.NOT_FOUND, waypoints: [] });
    expect(pf.getFlowRoute(request)).toBeNull();
  });

  it.each([
    { ne: -1, se: 1 },
    { ne: SIZE, se: 1 },
    { ne: 1, se: -1 },
    { ne: 1, se: SIZE },
  ])('reports a start or target at $ne,$se as out of bounds', outside => {
    const pf = openPathfinder();
    const outOfBounds = { result: PathResult.OUT_OF_BOUNDS, waypoints: [] };

    expect(pf.getPath({ gridId: 0, start: outside, target: inside })).toEqual(outOfBounds);
    expect(pf.getPath({ gridId: 0, start: inside, target: outside })).toEqual(outOfBounds);
    expect(pf.getFlowRoute({ gridId: 0, start: outside, target: inside })).toBeNull();
  });

  it('reports a point in a sector the grid does not have as out of bounds', () => {
    const grid = new Grid(0, { width: 2, height: 1 }, 4);
    const costField = new CostField(4);
    costField.setCosts(new Uint8Array(16).fill(1));
    grid.addSector(new Sector(0, { x: 0, y: 0 }, costField));
    const pf = new Pathfinder();
    pf.addGrid(grid);

    expect(pf.getPath({ gridId: 0, start: inside, target: { ne: 5, se: 1 } }).result).toBe(PathResult.OUT_OF_BOUNDS);
  });

  it('finds no route through a portal into a sector the grid does not have', () => {
    const grid = new Grid(0, { width: 2, height: 1 }, 4);
    const costField = new CostField(4);
    costField.setCosts(new Uint8Array(16).fill(1));
    for (let ne = 0; ne < 4; ne++) {
      costField.setCost(ne, 2, COST_IMPASSABLE);
    }
    const sector = new Sector(0, { x: 0, y: 0 }, costField);
    sector.addPortal(new Portal(0, 0, 1, PortalDirection.EAST_WEST, { ne: 3, se: 0 }, { ne: 3, se: 3 }));
    grid.addSector(sector);
    grid.initPortalNodes();
    const pf = new Pathfinder();
    pf.addGrid(grid);

    expect(pf.getPath({ gridId: 0, start: inside, target: { ne: 1, se: 3 } }).result).toBe(PathResult.NOT_FOUND);
  });

  it('checks the bounds of the start before the target cell', () => {
    const costs = new Uint8Array(SIZE * SIZE).fill(1);
    costs[0] = COST_IMPASSABLE;
    const pf = new Pathfinder();
    pf.addGrid(buildGrid(costs, { width: SIZE, height: SIZE }, 4));
    const target = { ne: 0, se: 0 };

    expect(pf.getPath({ gridId: 0, start: { ne: -1, se: 0 }, target }).result).toBe(PathResult.OUT_OF_BOUNDS);
    expect(pf.getPath({ gridId: 0, start: inside, target }).result).toBe(PathResult.NOT_FOUND);
  });
});

describe('route fields for inspection', () => {
  it('hands out the flow field of every route sector and counts the cached portal fields', () => {
    const costs = new Uint8Array(32 * 32).fill(1);
    const pf = new Pathfinder();
    pf.addGrid(buildGrid(costs, { width: 32, height: 32 }, 16, 0));
    expect(pf.getCachedFieldCount()).toBe(0);
    const route = pf.getFlowRoute({
      gridId: 0,
      start: { ne: 2, se: 2 },
      target: { ne: 29, se: 2 },
    })!;
    const steps = route.getSteps();
    expect(steps.map(s => s.sector.getId())).toEqual(route.getSectorIds());
    expect(steps.length).toBe(2);
    expect(steps[0]!.flowField.getSize()).toBe(16);
    expect(pf.getCachedFieldCount()).toBeGreaterThan(0);
  });
});
