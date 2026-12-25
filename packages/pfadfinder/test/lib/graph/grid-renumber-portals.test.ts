import { describe, expect, it } from 'vitest';
import type { Grid } from '../../../src/lib/graph/grid.js';
import { Portal } from '../../../src/lib/graph/portal.js';
import { COST_IMPASSABLE, COST_MIN } from '../../../src/shared/constants.js';
import { buildGrid } from '../../../src/lib/adapter/cost-map.js';
import { PortalDirection } from '../../../src/shared/types.js';
import {
  type Cell,
  gridWithoutPortalGraph,
  makeRandom,
  pathfinderWith,
  portalGraphOf,
  portalLayoutOf,
} from '../../helpers.js';

const SECTOR = 8;

/** Every sector's portals in list order, by the cells they span and their id. */
function portalIdsOf(grid: Grid): [string, number][][] {
  return portalLayoutOf(grid).map(([, portals], i) =>
    portals.map(([name], j) => [name, grid.getSectors()[i]!.getPortals()[j]!.getId()]),
  );
}

function cellsInCircle(cells: number, centerNe: number, centerSe: number, radius: number): Cell[] {
  const inside: Cell[] = [];
  for (let se = Math.max(0, centerSe - radius); se <= Math.min(cells - 1, centerSe + radius); se++) {
    for (let ne = Math.max(0, centerNe - radius); ne <= Math.min(cells - 1, centerNe + radius); ne++) {
      if ((ne - centerNe) ** 2 + (se - centerSe) ** 2 <= radius * radius) {
        inside.push([ne, se]);
      }
    }
  }
  return inside;
}

/** Walls in clumps and scattered, with costlier terrain. */
function costsWithWallClumps(cells: number, rand: () => number): Uint8Array {
  const pick = (n: number) => Math.floor(rand() * n);
  const costs = new Uint8Array(cells * cells).map(() => (rand() < 0.08 ? COST_IMPASSABLE : COST_MIN));
  for (let n = 0; n < 25; n++) {
    for (const [ne, se] of cellsInCircle(cells, pick(cells), pick(cells), 1 + pick(4))) {
      costs[ne + se * cells] = rand() < 0.2 ? 3 : COST_IMPASSABLE;
    }
  }
  return costs;
}

function expectSamePortalsAndIds(grid: Grid, freshGrid: Grid, label: string): void {
  expect(portalIdsOf(grid), label).toEqual(portalIdsOf(freshGrid));
  expect([...grid.getPortalMap().keys()], label).toEqual([...freshGrid.getPortalMap().keys()]);
  expect(portalGraphOf(grid.getPortalMap()), label).toEqual(portalGraphOf(freshGrid.getPortalMap()));
  for (const [id, node] of grid.getPortalMap()) {
    expect(node.portal.getId(), label).toBe(id);
  }
}

describe('Grid.renumberPortals', () => {
  it('matches a fresh build in portals, ids and routes along fog-like reveals', () => {
    const cells = SECTOR * 5;
    const rand = makeRandom(3434);
    const pick = (n: number) => Math.floor(rand() * n);
    const truth = costsWithWallClumps(cells, rand);

    // What the player knows: unexplored cells cost COST_MIN.
    const known = new Uint8Array(cells * cells).fill(COST_MIN);
    const size = { width: cells, height: cells };
    const grid = buildGrid(known.slice(), size, SECTOR, 0);
    const pf = pathfinderWith(grid);

    // a unit stops on a cell and moves on later: costs also go back down
    const toggleUnit = ([ne, se]: Cell) => {
      const idx = ne + se * cells;
      known[idx] = known[idx] === COST_IMPASSABLE ? truth[idx]! : COST_IMPASSABLE;
      return [{ ne, se, cost: known[idx]! }];
    };
    // a sight radius reveals the true costs, across sector borders too
    const reveal = (revealed: Cell[]) =>
      revealed.map(([ne, se]) => {
        known[ne + se * cells] = truth[ne + se * cells]!;
        return { ne, se, cost: truth[ne + se * cells]! };
      });

    for (let step = 0; step < 120; step++) {
      grid.updateCosts(
        step % 7 === 6
          ? toggleUnit([pick(cells), pick(cells)])
          : reveal(cellsInCircle(cells, pick(cells), pick(cells), 2 + pick(6))),
      );

      const freshGrid = buildGrid(known.slice(), size, SECTOR, 0);
      const fresh = pathfinderWith(freshGrid);
      const label = `step ${step}`;
      // Without renumbering, only the ids may differ.
      expect(portalLayoutOf(grid), label).toEqual(portalLayoutOf(freshGrid));

      grid.renumberPortals();
      expectSamePortalsAndIds(grid, freshGrid, label);

      for (let k = 0; k < 4; k++) {
        const request = {
          gridId: 0,
          start: { ne: pick(cells), se: pick(cells) },
          target: { ne: pick(cells), se: pick(cells) },
        };
        expect(pf.getPath(request), `${label} ${JSON.stringify(request)}`).toEqual(fresh.getPath(request));
      }
    }
  });

  it('returns the changed ids and keeps the nodes under their new ids', () => {
    const cells = 3 * SECTOR;
    const grid = buildGrid(new Uint8Array(cells * cells).fill(COST_MIN), { width: cells, height: cells }, SECTOR, 0);
    const nodes = [...grid.getPortalMap().values()];
    const map = grid.getPortalMap();

    // Splitting the first portal (sector 0 to 1) shifts the ids of all later ones.
    grid.updateCosts([{ ne: SECTOR - 1, se: 3, cost: COST_IMPASSABLE }]);
    const before = new Map([...grid.getPortalMap()].map(([id, node]) => [node, id]));
    const changed = grid.renumberPortals();

    expect(grid.getPortalMap()).toBe(map);
    expect(changed.size).toBeGreaterThan(0);
    for (const [node, oldId] of before) {
      const id = node.portal.getId();
      expect(changed.get(oldId) ?? oldId).toBe(id);
      expect(grid.getPortalMap().get(id)).toBe(node);
    }
    // survivors are the same node objects as before the update
    const survivors = nodes.filter(node => before.has(node));
    expect(survivors.length).toBeGreaterThan(0);
    expect(grid.renumberPortals()).toEqual(new Map());

    // later portals continue after the last id
    const count = grid.getPortalMap().size;
    grid.updateCosts([{ ne: SECTOR - 1, se: 3, cost: COST_MIN }]);
    const ids = grid
      .getSectors()
      .flatMap(s => s.getPortals())
      .map(p => p.getId());
    expect(Math.max(...ids)).toBeGreaterThanOrEqual(count);
    expect(new Set(ids).size).toBe(grid.getPortalMap().size);
  });

  it('numbers portals a full build would not make after all others', () => {
    const grid = gridWithoutPortalGraph(SECTOR, 2);
    const stray = new Portal(77, 9, 0, PortalDirection.EAST_WEST, { ne: 0, se: 0 }, { ne: 0, se: 1 });
    grid.getSector(0)!.addPortal(stray);
    const [border] = grid.getSector(1)!.getPortals();

    expect(grid.renumberPortals()).toEqual(new Map([[77, 1]]));
    expect(border!.getId()).toBe(0);
    expect(stray.getId()).toBe(1);
    // without a portal graph there are no nodes to keep
    expect(grid.getPortalMap().size).toBe(0);
  });
});
