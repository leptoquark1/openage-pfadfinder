import { describe, expect, it } from 'vitest';
import type { Portal } from '../../../src/lib/graph/portal.js';
import type { Sector } from '../../../src/lib/graph/sector.js';
import { COST_IMPASSABLE, COST_MIN } from '../../../src/shared/constants.js';
import { buildGrid } from '../../../src/lib/adapter/cost-map.js';
import { PathResult } from '../../../src/shared/types.js';
import { columnOf, floodFill, makeRandom, openGridWithWalls, pathfinderWith } from '../../helpers.js';

/** Passable entry cells of `portal` on `sector`'s side, as cell indices. */
function entryCells(sector: Sector, portal: Portal): number[] {
  const field = sector.getCostField();
  const start = portal.getEntryStart(sector.getId());
  const end = portal.getEntryEnd(sector.getId());
  const cells: number[] = [];
  for (let se = start.se; se <= end.se; se++) {
    for (let ne = start.ne; ne <= end.ne; ne++) {
      if (field.getCost(ne, se) !== COST_IMPASSABLE) {
        cells.push(ne + se * field.getSize());
      }
    }
  }
  return cells;
}

/** The sector's other portals a flood fill from `portal`'s entry cells reaches, in the sector's order. */
function reachableExits(sector: Sector, portal: Portal): Portal[] {
  const field = sector.getCostField();
  const reached = floodFill(field.getCosts(), field.getSize(), entryCells(sector, portal));
  return sector.getPortals().filter(p => p !== portal && entryCells(sector, p).some(cell => reached.has(cell)));
}

describe('Sector.connectExits flood-fill connectivity', () => {
  it.each([
    ['does not connect portals separated by a wall', columnOf(7, 0, 4), false],
    ['connects portals through a gap in the wall', columnOf(7, 0, 3), true],
  ])('%s', (_name, wall, isConnected) => {
    const middle = openGridWithWalls(5, 3, 1, wall).getSector(1)!;
    const [west, east] = middle.getPortals() as [Portal, Portal];

    expect(middle.getPortals()).toHaveLength(2);
    expect(west.getConnected(1)).toEqual(isConnected ? [east] : []);
    expect(east.getConnected(1)).toEqual(isConnected ? [west] : []);
  });

  it('leads a path through the neighbor sector when a wall splits a sector', () => {
    const pathfinder = pathfinderWith(openGridWithWalls(5, 2, 2, columnOf(2, 0, 4)));
    const start = { ne: 0, se: 0 };
    const sameSide = pathfinder.getPath({ gridId: 0, start, target: { ne: 1, se: 4 } });
    const otherSide = pathfinder.getPath({ gridId: 0, start, target: { ne: 4, se: 0 } });

    expect(sameSide.result).toBe(PathResult.FOUND);
    expect(Math.max(...sameSide.waypoints.map(w => w.se))).toBeLessThan(5);
    expect(otherSide.result).toBe(PathResult.FOUND);
    expect(Math.max(...otherSide.waypoints.map(w => w.se))).toBeGreaterThanOrEqual(5);
  });

  it('connects exactly the portals a flood fill from each portal reaches', () => {
    const sectorSize = 8;
    const cells = 3 * sectorSize;
    const rand = makeRandom(77);
    let checked = 0;
    for (let map = 0; map < 40; map++) {
      // from open land to sectors cut into many small areas
      const density = 0.05 + (map % 10) * 0.05;
      const costs = new Uint8Array(cells * cells).map(() => (rand() < density ? COST_IMPASSABLE : COST_MIN));
      const grid = buildGrid(costs, { width: cells, height: cells }, sectorSize, 0);
      for (const sector of grid.getSectors()) {
        for (const portal of sector.getPortals()) {
          expect(portal.getConnected(sector.getId()), `map ${map} portal ${portal.getId()}`).toEqual(
            reachableExits(sector, portal),
          );
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(500);
  });
});
