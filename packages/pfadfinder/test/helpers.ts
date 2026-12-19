import { CostField } from '../src/lib/core/cost-field.js';
import { Grid } from '../src/lib/graph/grid.js';
import type { Portal } from '../src/lib/graph/portal.js';
import { Sector } from '../src/lib/graph/sector.js';
import type { FlowRoute } from '../src/lib/pathfinding/flow-route.js';
import { Pathfinder } from '../src/lib/pathfinding/pathfinder.js';
import { PortalNode, portalAStar } from '../src/lib/pathfinding/portal-graph.js';
import { COST_IMPASSABLE, COST_MIN } from '../src/shared/constants.js';
import { buildGrid } from '../src/shared/cost-map/cost-map.js';
import type { PortalId, SectorId, TileDelta, Waypoint } from '../src/shared/types.js';

/** Deterministic LCG so failures are reproducible. */
export function makeRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

export type Cell = readonly [ne: number, se: number];

export function columnOf(ne: number, fromSe: number, toSe: number): Cell[] {
  return Array.from({ length: toSe - fromSe + 1 }, (_, i) => [ne, fromSe + i]);
}

export function openGridWithWalls(
  sectorSize: number,
  sectorsX: number,
  sectorsY: number,
  walls: readonly Cell[] = [],
): Grid {
  const size = { width: sectorsX * sectorSize, height: sectorsY * sectorSize };
  const costs = new Uint8Array(size.width * size.height).fill(COST_MIN);
  for (const [ne, se] of walls) {
    costs[ne + se * size.width] = COST_IMPASSABLE;
  }
  return buildGrid(costs, size, sectorSize);
}

export function gridWithoutPortalGraph(sectorSize: number, sectorsInRow: number): Grid {
  const grid = new Grid(0, { width: sectorsInRow, height: 1 }, sectorSize);
  for (let x = 0; x < sectorsInRow; x++) {
    grid.addSector(new Sector(x, { x, y: 0 }, new CostField(sectorSize)));
  }
  grid.initPortals();
  return grid;
}

export function pathfinderWith(grid: Grid): Pathfinder {
  const pathfinder = new Pathfinder();
  pathfinder.addGrid(grid);
  return pathfinder;
}

export function searchPortalsBetween(
  startSector: Sector,
  targetSector: Sector,
  grid: Grid,
  globalTarget: TileDelta,
): ReturnType<typeof portalAStar> {
  return portalAStar(
    grid,
    startSector.getPortals(),
    targetSector.getPortals(),
    grid.getPortalMap(),
    globalTarget,
    startSector.getId(),
  );
}

export function floodFill(costs: Uint8Array, width: number, starts: Iterable<number>): Set<number> {
  const reached = new Set(starts);
  for (const idx of reached) {
    const x = idx % width;
    for (const next of [idx - width, x > 0 ? idx - 1 : -1, idx + width, x < width - 1 ? idx + 1 : -1]) {
      if (costs[next] !== undefined && costs[next] !== COST_IMPASSABLE) {
        reached.add(next);
      }
    }
  }
  return reached;
}

/**
 * Follow `FlowRoute.next()` from `from` for at most `maxSteps` steps; the
 * visited cells including `from`, ending where `next()` returns null or
 * stops moving.
 */
export function followRoute(route: FlowRoute, from: Waypoint, maxSteps: number): Waypoint[] {
  const cells = [from];
  let cell = from;
  for (let n = 0; n < maxSteps; n++) {
    const next = route.next(cell.ne, cell.se);
    if (!next || (next.ne === cell.ne && next.se === cell.se)) {
      break;
    }
    cells.push(next);
    cell = next;
  }
  return cells;
}

/** Each portal node's exit costs per side, by portal id; exits keep their order (A* visits them in it). */
export function portalGraphOf(
  nodes: ReadonlyMap<PortalId, PortalNode>,
): [PortalId, [SectorId, [PortalId, number][]][]][] {
  return [...nodes]
    .sort(([a], [b]) => a - b)
    .map(([id, node]) => [id, [...node.exits].map(([sector, costs]) => [sector, [...costs]])]);
}

/** The portal graph a full build makes from the grid's portals as they are now. */
export function freshPortalGraphOf(grid: Grid): ReturnType<typeof portalGraphOf> {
  const nodes = new Map<PortalId, PortalNode>();
  for (const portal of grid.getSectors().flatMap(s => s.getPortals())) {
    nodes.set(portal.getId(), new PortalNode(portal));
  }
  for (const node of nodes.values()) {
    node.initExits(nodes);
  }
  return portalGraphOf(nodes);
}

/**
 * Every sector's portals in list order, each with its exits in order, named
 * by the sectors and cells they span instead of by id. Two grids with the
 * same layout hand A* the same portals in the same order, so they plan the
 * same routes.
 */
export function portalLayoutOf(grid: Grid): [SectorId, [string, string[]][]][] {
  const name = (portal: Portal): string => {
    const start = portal.getEntryStart(portal.getSector0());
    const end = portal.getEntryEnd(portal.getSector0());
    return `${portal.getSector0()}>${portal.getSector1()} ${start.ne},${start.se}..${end.ne},${end.se}`;
  };
  return grid
    .getSectors()
    .map(sector => [
      sector.getId(),
      sector.getPortals().map(portal => [name(portal), portal.getConnected(sector.getId()).map(name)]),
    ]);
}
