import { describe, expect, it } from 'vitest';
import { COST_IMPASSABLE } from '../../../src/shared/constants.js';
import { columnOf, openGridWithWalls, pathfinderWith } from '../../helpers.js';

describe('CostField dirty tracking', () => {
  it('Integrator evicts stale cache on dirty cost field', () => {
    const wall = columnOf(2, 0, 3);
    const grid = openGridWithWalls(5, 2, 1);
    const pathfinder = pathfinderWith(grid);
    const request = { gridId: 0, start: { ne: 0, se: 0 }, target: { ne: 7, se: 2 } };
    const pathBeforeWall = pathfinder.getPath(request);

    for (const [ne, se] of wall) {
      grid.getSector(0)!.getCostField().setCost(ne, se, COST_IMPASSABLE);
    }
    const pathAroundWall = pathfinder.getPath(request);

    expect(pathAroundWall).not.toEqual(pathBeforeWall);
    expect(pathAroundWall).toEqual(pathfinderWith(openGridWithWalls(5, 2, 1, wall)).getPath(request));
  });
});
