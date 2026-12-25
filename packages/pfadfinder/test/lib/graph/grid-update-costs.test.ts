import { describe, expect, it, vi } from 'vitest';
import { Grid } from '../../../src/lib/graph/grid.js';
import type { FlowRoute } from '../../../src/lib/pathfinding/flow-route.js';
import { Pathfinder } from '../../../src/lib/pathfinding/pathfinder.js';
import { PortalNode } from '../../../src/lib/pathfinding/portal-graph.js';
import { COST_IMPASSABLE, COST_MIN } from '../../../src/shared/constants.js';
import { buildGrid } from '../../../src/lib/adapter/cost-map.js';
import { type PathRequest, PathResult, type Waypoint } from '../../../src/shared/types.js';
import {
  columnOf,
  followRoute,
  freshPortalGraphOf,
  makeRandom,
  pathfinderWith,
  portalGraphOf,
  portalLayoutOf,
} from '../../helpers.js';

const SECTOR = 8;
const SIZE = SECTOR * 2;

function setup() {
  const grid = buildGrid(new Uint8Array(SIZE * SIZE).fill(COST_MIN), { width: SIZE, height: SIZE }, SECTOR, 0);
  const pf = new Pathfinder();
  pf.addGrid(grid);
  return { grid, pf };
}

/** Whether the polyline through the waypoint cell centers touches cell (ne, se). */
function crosses(waypoints: readonly Waypoint[], ne: number, se: number): boolean {
  for (let i = 1; i < waypoints.length; i++) {
    const a = waypoints[i - 1]!;
    const b = waypoints[i]!;
    const steps = Math.ceil(Math.hypot(b.ne - a.ne, b.se - a.se) * 20);
    for (let k = 0; k <= steps; k++) {
      const t = steps === 0 ? 0 : k / steps;
      if (Math.floor(a.ne + 0.5 + (b.ne - a.ne) * t) === ne && Math.floor(a.se + 0.5 + (b.se - a.se) * t) === se) {
        return true;
      }
    }
  }
  return false;
}

function expectConsistentPortalGraph(grid: Grid, label: string): void {
  const portals = new Set(grid.getSectors().flatMap(s => s.getPortals()));
  const ids = new Set([...portals].map(p => p.getId()));
  expect(ids.size, label).toBe(portals.size);
  expect(grid.getPortalMap().size, label).toBe(portals.size);
  // Only the changed sectors' nodes were refreshed; the rest must still be right.
  expect(portalGraphOf(grid.getPortalMap()), label).toEqual(freshPortalGraphOf(grid));
}

/** The route must actually lead to the target, over passable cells only. */
function expectWalkToTarget(
  route: FlowRoute,
  { start, target }: PathRequest,
  costs: Uint8Array,
  cells: number,
  label: string,
): void {
  const walked = followRoute(route, start, cells * cells);
  expect(walked.at(-1), label).toEqual(target);
  for (const { ne, se } of walked) {
    expect(costs[ne + se * cells], `${label} at ${ne},${se}`).not.toBe(COST_IMPASSABLE);
  }
}

describe('Grid.updateCosts', () => {
  it('does not reuse portal ids of sectors handed to the constructor', () => {
    const size = 3 * SECTOR;
    const source = buildGrid(new Uint8Array(size * size).fill(COST_MIN), { width: size, height: size }, SECTOR, 0);
    const grid = new Grid(1, { width: 3, height: 3 }, source.getSectors());
    grid.initPortalNodes();
    grid.updateCosts([
      { ne: 23, se: 7, cost: COST_IMPASSABLE },
      { ne: 20, se: 7, cost: COST_IMPASSABLE },
    ]);

    const portals = new Set(grid.getSectors().flatMap(s => s.getPortals()));
    const ids = new Set([...portals].map(p => p.getId()));
    expect(ids.size).toBe(portals.size);
    expect(grid.getPortalMap().size).toBe(portals.size);
  });

  it('routes around a cell blocked after the grid was built', () => {
    const { grid, pf } = setup();
    const request = { gridId: 0, start: { ne: 2, se: 4 }, target: { ne: 13, se: 4 } };
    expect(crosses(pf.getPath(request).waypoints, 8, 4)).toBe(true);

    // a "unit" stops right on the straight line across the sector border
    grid.updateCosts([{ ne: 8, se: 4, cost: COST_IMPASSABLE }]);
    const path = pf.getPath(request);
    expect(path.result).toBe(PathResult.FOUND);
    expect(crosses(path.waypoints, 8, 4)).toBe(false);
  });

  it('cuts and restores the connection through a sector border', () => {
    const { grid, pf } = setup();
    const request = { gridId: 0, start: { ne: 2, se: 4 }, target: { ne: 13, se: 4 } };
    const wall = Array.from({ length: SIZE }, (_, se) => ({ ne: 8, se, cost: COST_IMPASSABLE }));

    const changed = grid.updateCosts(wall);
    expect(changed.size).toBeGreaterThan(0);
    expect(pf.getPath(request).result).toBe(PathResult.NOT_FOUND);

    grid.updateCosts(wall.map(c => ({ ...c, cost: COST_MIN })));
    expect(pf.getPath(request).result).toBe(PathResult.FOUND);
  });

  it('refreshes only the portal nodes of the sectors whose portals changed', () => {
    const sectors = 4;
    const cells = SECTOR * sectors;
    const grid = buildGrid(new Uint8Array(cells * cells).fill(COST_MIN), { width: cells, height: cells }, SECTOR, 0);
    const initExits = vi.spyOn(PortalNode.prototype, 'initExits');
    // a unit stops inside sector (1, 1), away from its borders
    const changed = grid.updateCosts([{ ne: SECTOR + 3, se: SECTOR + 3, cost: COST_IMPASSABLE }]);
    const refreshed = initExits.mock.contexts.map(node => (node as PortalNode).portal);
    initExits.mockRestore();

    expect(changed).toEqual(new Set([1 + sectors]));
    const portals = grid.getSector(1 + sectors)!.getPortals();
    expect(portals).toHaveLength(4);
    expect(refreshed).toHaveLength(portals.length);
    expect(new Set(refreshed)).toEqual(new Set(portals));
    expect(portalGraphOf(grid.getPortalMap())).toEqual(freshPortalGraphOf(grid));
  });

  it('builds the whole portal graph on the first update of a grid that has none', () => {
    const size = 3 * SECTOR;
    const source = buildGrid(new Uint8Array(size * size).fill(COST_MIN), { width: size, height: size }, SECTOR, 0);
    // sectors with portals, but the new grid never ran initPortalNodes()
    const grid = new Grid(1, { width: 3, height: 3 }, source.getSectors());
    const pf = new Pathfinder();
    pf.addGrid(grid);

    // a change in the top left sector; the other sectors need their nodes too
    grid.updateCosts([{ ne: 3, se: 3, cost: COST_IMPASSABLE }]);
    expect(portalGraphOf(grid.getPortalMap())).toEqual(freshPortalGraphOf(grid));
    expect(pf.getFlowRoute({ gridId: 1, start: { ne: 20, se: 1 }, target: { ne: 20, se: 22 } })).not.toBeNull();

    // from then on, only the changed sectors are refreshed
    const initExits = vi.spyOn(PortalNode.prototype, 'initExits');
    grid.updateCosts([{ ne: 3, se: 3, cost: COST_MIN }]);
    const refreshed = initExits.mock.calls.length;
    initExits.mockRestore();
    expect(refreshed).toBe(grid.getSector(0)!.getPortals().length);
  });

  it('ignores unchanged and out-of-grid cells', () => {
    const { grid } = setup();
    expect(
      grid.updateCosts([
        { ne: 3, se: 3, cost: COST_MIN },
        { ne: -1, se: 2, cost: COST_IMPASSABLE },
        { ne: SIZE, se: 0, cost: COST_IMPASSABLE },
      ]).size,
    ).toBe(0);
  });

  it('still finds a route after border portals were split and shrunk', () => {
    const sectors = 3;
    const cells = SECTOR * sectors;
    const costs = new Uint8Array(cells * cells).fill(COST_MIN);
    const grid = buildGrid(costs.slice(), { width: cells, height: cells }, SECTOR, 0);
    const pf = new Pathfinder();
    pf.addGrid(grid);
    const block = (...cells2: [number, number][]) => {
      const changes = cells2.map(([ne, se]) => ({ ne, se, cost: COST_IMPASSABLE }));
      for (const { ne, se } of changes) {
        costs[ne + se * cells] = COST_IMPASSABLE;
      }
      grid.updateCosts(changes);
    };
    const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

    // Only the top sector row stays connected: wall along its lower border.
    block(...range(0, cells - 1).map(ne => [ne, SECTOR] as [number, number]));
    // Border ne=7|8: split into se 0..4 and 6..7, then shrink the lower run
    // to se 7, so a surviving portal precedes a new one.
    block([7, 5]);
    block([7, 6]);
    // Border ne=15|16: split, which hands out fresh ids.
    block([15, 3]);
    // Leave a single way through each border: se 7 and se 0..2.
    block(...range(0, 4).map(se => [7, se] as [number, number]));
    block(...range(4, 7).map(se => [15, se] as [number, number]));

    const fresh = new Pathfinder();
    fresh.addGrid(buildGrid(costs, { width: cells, height: cells }, SECTOR, 0));
    for (const [start, target] of [
      [
        { ne: 1, se: 1 },
        { ne: 20, se: 1 },
      ],
      [
        { ne: 20, se: 6 },
        { ne: 2, se: 3 },
      ],
    ] as const) {
      const request = { gridId: 0, start, target };
      expect(fresh.getFlowRoute(request)).not.toBeNull();
      expect(pf.getFlowRoute(request)).not.toBeNull();
    }
  });

  it('matches a freshly built grid after hundreds of random updates', () => {
    const sectors = 4;
    const cells = SECTOR * sectors;
    const size = { width: cells, height: cells };
    const rand = makeRandom(4242);
    const pick = (n: number) => Math.floor(rand() * n);

    const costs = new Uint8Array(cells * cells).fill(COST_MIN);
    const grid = buildGrid(costs.slice(), size, SECTOR, 0);
    const pf = pathfinderWith(grid);

    const changeWallOnSectorBorder = () => {
      const vertical = rand() < 0.5;
      const border = (1 + pick(sectors - 1)) * SECTOR - pick(2);
      const from = pick(cells);
      const to = Math.min(cells - 1, from + pick(3));
      const cost = rand() < 0.55 ? COST_IMPASSABLE : COST_MIN;
      return columnOf(border, from, to).map(([across, along]) => {
        const [ne, se] = vertical ? [across, along] : [along, across];
        costs[ne + se * cells] = cost;
        return { ne, se, cost };
      });
    };

    for (let step = 0; step < 300; step++) {
      grid.updateCosts(changeWallOnSectorBorder());
      expectConsistentPortalGraph(grid, `step ${step}`);

      const freshGrid = buildGrid(costs, size, SECTOR, 0);
      // Same portals in the same order: routes must not depend on the edits that led here.
      expect(portalLayoutOf(grid), `step ${step}`).toEqual(portalLayoutOf(freshGrid));

      const fresh = pathfinderWith(freshGrid);
      for (let k = 0; k < 4; k++) {
        const request = {
          gridId: 0,
          start: { ne: pick(cells), se: pick(cells) },
          target: { ne: pick(cells), se: pick(cells) },
        };
        const label = `step ${step} ${JSON.stringify(request)}`;
        const route = pf.getFlowRoute(request);
        expect(route !== null, label).toBe(fresh.getFlowRoute(request) !== null);
        expect(pf.getPath(request), label).toEqual(fresh.getPath(request));
        // A start on a wall has nowhere to walk from.
        if (route && costs[request.start.ne + request.start.se * cells] !== COST_IMPASSABLE) {
          expectWalkToTarget(route, request, costs, cells, label);
        }
      }
    }
  });
});
