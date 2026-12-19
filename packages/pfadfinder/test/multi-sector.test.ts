import { describe, expect, it } from 'vitest';
import { PathResult } from '../src/shared/types.js';
import { columnOf, openGridWithWalls, pathfinderWith } from './helpers.js';

describe('Multi-sector pathfinding', () => {
  const start = { ne: 0, se: 0 };

  it.each([
    { sectorSize: 5, sectorsX: 2, sectorsY: 1, target: { ne: 7, se: 3 } },
    { sectorSize: 5, sectorsX: 1, sectorsY: 2, target: { ne: 3, se: 7 } },
    { sectorSize: 5, sectorsX: 2, sectorsY: 2, target: { ne: 7, se: 7 } },
    { sectorSize: 4, sectorsX: 3, sectorsY: 3, target: { ne: 11, se: 11 } },
  ])('finds path across $sectorsX x $sectorsY sectors', ({ sectorSize, sectorsX, sectorsY, target }) => {
    const path = pathfinderWith(openGridWithWalls(sectorSize, sectorsX, sectorsY)).getPath({
      gridId: 0,
      start,
      target,
    });

    expect(path.result).toBe(PathResult.FOUND);
    expect(path.waypoints.length).toBeGreaterThan(1);
    expect(path.waypoints[0]).toEqual(start);
    expect(path.waypoints.at(-1)).toEqual(target);
  });

  it('finds path navigating around walls across sectors', () => {
    const grid = openGridWithWalls(5, 2, 1, columnOf(3, 0, 3));
    const path = pathfinderWith(grid).getPath({ gridId: 0, start, target: { ne: 7, se: 2 } });

    expect(path.result).toBe(PathResult.FOUND);
    expect(Math.max(...path.waypoints.map(w => w.se))).toBe(4);
  });
});
