import { describe, expect, it } from 'vitest';
import { PortalNode, portalAStar } from '../../../src/lib/pathfinding/portal-graph.js';
import { COST_IMPASSABLE, COST_MIN } from '../../../src/shared/constants.js';
import { buildGrid } from '../../../src/lib/adapter/cost-map.js';
import type { PortalId } from '../../../src/shared/types.js';

const SECTOR = 8;

function sectorGrid(columns: number, rows: number, walls: readonly (readonly [ne: number, se: number])[] = []) {
  const width = SECTOR * columns;
  const height = SECTOR * rows;
  const costs = new Uint8Array(width * height).fill(COST_MIN);
  for (const [ne, se] of walls) {
    costs[ne + se * width] = COST_IMPASSABLE;
  }
  const grid = buildGrid(costs, { width, height }, SECTOR);
  return { grid, nodes: grid.getPortalMap(), portalsOf: (sector: number) => grid.getSector(sector)!.getPortals() };
}

const wallColumn = (ne: number) => Array.from({ length: SECTOR }, (_, se) => [ne, se] as const);

describe('portalAStar search', () => {
  it('returns the portals up to the closest one when the target is unreachable', () => {
    const { grid, nodes, portalsOf } = sectorGrid(4, 1, wallColumn(SECTOR * 2 + 4));
    const result = portalAStar(grid, portalsOf(0), portalsOf(3), nodes, { ne: SECTOR * 3 + 4, se: 4 }, 0);

    expect(result).toEqual({ found: false, partial: true, portals: [portalsOf(0)[0], portalsOf(2)[0]] });
  });

  it('ignores start portals without a node', () => {
    const { grid, portalsOf } = sectorGrid(3, 1);
    const result = portalAStar(grid, portalsOf(0), portalsOf(2), new Map(), { ne: SECTOR * 2 + 4, se: 4 }, 0);

    expect(result).toEqual({ found: false, partial: false, portals: [] });
  });

  it('ignores exits without a node in the searched map', () => {
    const { grid, nodes, portalsOf } = sectorGrid(3, 1);
    const [start] = portalsOf(0);
    const onlyStart = new Map<PortalId, PortalNode>([[start!.getId(), nodes.get(start!.getId())!]]);
    const result = portalAStar(grid, [start!], portalsOf(2), onlyStart, { ne: SECTOR * 2 + 4, se: 4 }, 0);

    expect(result).toEqual({ found: false, partial: false, portals: [] });
  });

  it('crosses a start portal back into the start sector when only that side leads on', () => {
    const splitStartSector = Array.from({ length: SECTOR }, (_, ne) => [ne, 3] as const);
    const closedBottomBorder = Array.from({ length: SECTOR }, (_, i) => [SECTOR, SECTOR + i] as const);
    const { grid, nodes, portalsOf } = sectorGrid(2, 2, [...splitStartSector, ...closedBottomBorder]);
    const [north, south] = portalsOf(0).filter(portal => portal.getExitSector(0) === 1);
    const [goal] = portalsOf(2);
    const result = portalAStar(grid, [north!, south!], [goal!], nodes, { ne: 0, se: SECTOR }, 0, { ne: 7, se: 0 });

    expect(result).toEqual({ found: true, partial: false, portals: [north, south, goal] });
  });
});

describe('PortalNode', () => {
  const { grid, nodes, portalsOf } = sectorGrid(3, 1);
  const [first, second] = portalsOf(1);

  it('has no exits in a sector it does not connect', () => {
    expect(nodes.get(first!.getId())!.getExits(2)).toEqual(new Map());
  });

  it('adds up its costs and traces back to the first node', () => {
    const start = new PortalNode(first!, 1, undefined, 0, 80);
    const end = new PortalNode(second!, 2, start, 70, 10);

    expect(end.futureCost).toBe(80);
    expect(end.generateBacktrace()).toEqual([first, second]);
  });

  it('estimates ten times the rounded global distance', () => {
    const from = PortalNode.localToGlobal(grid, 1, 0, 0);

    expect(PortalNode.heuristicCost(from, { ne: SECTOR + 3, se: 4 })).toBe(50);
  });
});
