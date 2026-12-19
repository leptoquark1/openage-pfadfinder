import { describe, expect, it } from 'vitest';
import { makePath, pathFound, pathNotFound, pathOutOfBounds } from '../../../src/lib/pathfinding/path-result.js';
import { PathResult } from '../../../src/shared/types.js';

const waypoints = [
  { ne: 1, se: 2 },
  { ne: 3, se: 4 },
];

describe('path result factories', () => {
  it('builds a path with any result and the given waypoints', () => {
    expect(makePath(PathResult.NOT_FOUND, waypoints)).toEqual({ result: PathResult.NOT_FOUND, waypoints });
  });

  it('defaults to a fresh empty waypoint list', () => {
    const first = makePath(PathResult.OUT_OF_BOUNDS);
    expect(first).toEqual({ result: PathResult.OUT_OF_BOUNDS, waypoints: [] });
    expect(makePath(PathResult.OUT_OF_BOUNDS).waypoints).not.toBe(first.waypoints);
  });

  it('builds the found, not-found and out-of-bounds results', () => {
    expect(pathFound(waypoints)).toEqual({ result: PathResult.FOUND, waypoints });
    expect(pathNotFound()).toEqual({ result: PathResult.NOT_FOUND, waypoints: [] });
    expect(pathOutOfBounds()).toEqual({ result: PathResult.OUT_OF_BOUNDS, waypoints: [] });
  });
});
