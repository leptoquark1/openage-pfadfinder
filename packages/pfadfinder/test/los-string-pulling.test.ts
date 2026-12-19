import { describe, expect, it } from 'vitest';
import { PathResult } from '../src/shared/types.js';
import { openGridWithWalls, pathfinderWith } from './helpers.js';

describe('LOS string-pulling waypoint extraction', () => {
  it('single-sector path on open grid produces few waypoints', () => {
    const pf = pathfinderWith(openGridWithWalls(8, 1, 1));

    const path = pf.getPath({
      gridId: 0,
      start: { ne: 0, se: 0 },
      target: { ne: 7, se: 7 },
    });

    expect(path.result).toBe(PathResult.FOUND);
    // On an open grid with LOS, string-pulling should produce very few waypoints
    // (start, possibly one intermediate if LOS detected, and target)
    expect(path.waypoints.length).toBeLessThanOrEqual(4);
  });

  it('steps along the flow instead of jumping to the target in straight sight on request', () => {
    const pf = pathfinderWith(openGridWithWalls(8, 1, 1));
    const route = pf.getFlowRoute({ gridId: 0, start: { ne: 0, se: 0 }, target: { ne: 7, se: 7 } })!;

    expect(route.next(0, 0)).toEqual({ ne: 7, se: 7 });
    expect(route.nextAlongFlow(0, 0)).toEqual({ ne: 1, se: 1 });
    expect(route.nextAlongFlow(7, 7)).toBeNull();
  });
});
