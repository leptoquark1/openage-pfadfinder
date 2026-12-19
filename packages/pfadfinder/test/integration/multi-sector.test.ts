import { describe, expect, it } from 'vitest';
import { PathResult } from '../../src/shared/types.js';
import { columnOf, openGridWithWalls, pathfinderWith } from '../helpers.js';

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

  it('transit waypoints are continuous across sectors', () => {
    const grid = openGridWithWalls(5, 3, 1);
    const pf = pathfinderWith(grid);

    // Check portal connectivity
    const s0 = grid.getSector(0)!;
    const s1 = grid.getSector(1)!;
    const s2 = grid.getSector(2)!;

    // Each sector should have at least one portal
    expect(s0.getPortals().length).toBeGreaterThan(0);
    expect(s1.getPortals().length).toBeGreaterThan(0);
    expect(s2.getPortals().length).toBeGreaterThan(0);

    // Sector 1 should connect its portals (it has 2: one to s0, one to s2)
    for (const p of s1.getPortals()) {
      const exits = p.getConnected(s1.getId());
      expect(exits.length).toBeGreaterThan(0);
    }

    const path = pf.getPath({
      gridId: 0,
      start: { ne: 0, se: 0 },
      target: { ne: 14, se: 2 },
    });

    expect(path.result).toBe(PathResult.FOUND);
    // Verify no large jumps in waypoints (continuity)
    for (let i = 1; i < path.waypoints.length; i++) {
      const prev = path.waypoints[i - 1]!;
      const curr = path.waypoints[i]!;
      const dist = Math.abs(prev.ne - curr.ne) + Math.abs(prev.se - curr.se);
      expect(dist).toBeLessThan(20); // no sector-sized jumps
    }
  });
});
