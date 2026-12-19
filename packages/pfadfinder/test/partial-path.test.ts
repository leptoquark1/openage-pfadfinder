import { describe, expect, it } from 'vitest';
import { portalAStar } from '../src/lib/pathfinding/portal-graph.js';
import { columnOf, openGridWithWalls } from './helpers.js';

describe('portalAStar partial-path fallback', () => {
  it('returns no portals when sectors are completely disconnected', () => {
    const grid = openGridWithWalls(5, 2, 1, [...columnOf(4, 0, 4), ...columnOf(5, 0, 4)]);

    // No portals should exist between the sectors
    const s0 = grid.getSector(0)!;
    const s1 = grid.getSector(1)!;
    expect(s0.getPortals().length).toBe(0);
    expect(s1.getPortals().length).toBe(0);
  });

  it('portalAStar returns partial flag when no full path exists', () => {
    // Block edge between sector 1 and 2
    const grid = openGridWithWalls(5, 3, 1, [...columnOf(9, 0, 4), ...columnOf(10, 0, 4)]);

    // Portal A* from sector 0 to sector 2 should not find a full path
    const s0 = grid.getSector(0)!;
    const s2 = grid.getSector(2)!;
    // target position as global tile coords: sector 2 starts at ne=10, local (2,2) → global (12,2)
    const result = portalAStar(
      grid,
      s0.getPortals(),
      s2.getPortals(),
      grid.getPortalMap(),
      { ne: 12, se: 2 },
      s0.getId(),
    );

    // Either found is false (no path through blocked portal)
    expect(result.found).toBe(false);
  });
});
