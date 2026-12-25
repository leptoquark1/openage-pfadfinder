import { describe, expect, it } from 'vitest';
import { FlowField } from '../../../src/lib/core/flow-field.js';
import type { Grid } from '../../../src/lib/graph/grid.js';
import { FlowRoute, isLineWalkable } from '../../../src/lib/pathfinding/flow-route.js';
import { COST_IMPASSABLE, COST_MIN, FLOW_PATHABLE_MASK } from '../../../src/shared/constants.js';
import { buildGrid } from '../../../src/lib/adapter/cost-map.js';
import { FlowDir, PathResult } from '../../../src/shared/types.js';

const SECTOR = 4;
const NOT_FOUND = { result: PathResult.NOT_FOUND, waypoints: [] };

function gridOf(sectorsWide: number, blocked: readonly (readonly [number, number])[] = []): Grid {
  const width = SECTOR * sectorsWide;
  const costs = new Uint8Array(width * SECTOR).fill(COST_MIN);
  for (const [ne, se] of blocked) {
    costs[ne + se * width] = COST_IMPASSABLE;
  }
  return buildGrid(costs, { width, height: SECTOR }, SECTOR);
}

function fieldFlowing(dirOfCell: (ne: number, se: number) => FlowDir): FlowField {
  const field = new FlowField(SECTOR);
  field.getCells().forEach((_, idx, cells) => {
    cells[idx] = FLOW_PATHABLE_MASK | dirOfCell(idx % SECTOR, Math.floor(idx / SECTOR));
  });
  return field;
}

function routeThrough(grid: Grid, sectorIds: readonly number[], flowField: FlowField): FlowRoute {
  const steps = sectorIds.map(id => ({ sector: grid.getSector(id)!, flowField }));
  return new FlowRoute(grid, steps, { ne: 3, se: 3 });
}

describe('FlowRoute', () => {
  it('names the target it leads to', () => {
    const route = routeThrough(gridOf(1), [0], new FlowField(SECTOR));

    expect(route.getTarget()).toEqual({ ne: 3, se: 3 });
  });

  it('has no next cell outside the grid or in a sector off the route', () => {
    const route = routeThrough(
      gridOf(2),
      [0],
      fieldFlowing(() => FlowDir.EAST),
    );

    expect(route.next(-1, 0)).toBeNull();
    expect(route.next(0, SECTOR)).toBeNull();
    expect(route.next(SECTOR, 0)).toBeNull();
  });
});

describe('FlowRoute.walk', () => {
  it.each([
    ['north', FlowDir.NORTH],
    ['east', FlowDir.EAST],
    ['south', FlowDir.SOUTH],
    ['west', FlowDir.WEST],
  ])('finds no path when the flow leaves the grid to the %s', (_, dir) => {
    const route = routeThrough(
      gridOf(1),
      [0],
      fieldFlowing(() => dir),
    );

    expect(route.walk({ ne: 1, se: 1 })).toEqual(NOT_FOUND);
  });

  it('finds no path when the flow enters a sector off the route', () => {
    const flowEast = fieldFlowing(() => FlowDir.EAST);

    expect(routeThrough(gridOf(2), [0], flowEast).walk({ ne: 1, se: 1 })).toEqual(NOT_FOUND);
    expect(routeThrough(gridOf(3), [0, 2], flowEast).walk({ ne: 1, se: 1 })).toEqual(NOT_FOUND);
  });

  it('gives up when the flow runs in a circle', () => {
    const backAndForth = fieldFlowing(ne => (ne % 2 === 0 ? FlowDir.EAST : FlowDir.WEST));

    expect(routeThrough(gridOf(1), [0], backAndForth).walk({ ne: 0, se: 0 })).toEqual(NOT_FOUND);
  });
});

describe('isLineWalkable', () => {
  it('is true along free straight and diagonal lines and for a single cell', () => {
    const grid = gridOf(2);

    expect(isLineWalkable(grid, 0, 1, 7, 1)).toBe(true);
    expect(isLineWalkable(grid, 2, 3, 2, 0)).toBe(true);
    expect(isLineWalkable(grid, 3, 3, 0, 0)).toBe(true);
    expect(isLineWalkable(grid, 1, 1, 1, 1)).toBe(true);
  });

  it('is false when the line crosses an impassable cell', () => {
    const grid = gridOf(2, [[4, 1]]);

    expect(isLineWalkable(grid, 0, 1, 7, 1)).toBe(false);
    expect(isLineWalkable(grid, 4, 0, 4, 3)).toBe(false);
    expect(isLineWalkable(grid, 0, 0, 7, 2)).toBe(false);
  });

  it.each([[[1, 0]], [[0, 1]]] as const)(
    'is false when a diagonal touches the corner of the impassable cell %j',
    blocked => {
      expect(isLineWalkable(gridOf(1, [blocked]), 0, 0, 1, 1)).toBe(false);
    },
  );

  it('is false when the line leaves the grid', () => {
    const grid = gridOf(1);

    expect(isLineWalkable(grid, 0, 0, -2, 0)).toBe(false);
    expect(isLineWalkable(grid, 3, 3, 3, 5)).toBe(false);
  });
});
