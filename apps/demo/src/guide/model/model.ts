import {
  CostField,
  Grid,
  Pathfinder,
  PathResult,
  type Portal,
  type PortalId,
  Sector,
} from '@leptoquark1/openage-pfadfinder';
import { observeAStar } from '../observe.js';
import { type Cell, type Scenario, SECTOR_SIZE, SECTORS_X, SECTORS_Y } from '../scenarios.js';
import { spawnUnits } from './crowd.js';
import { buildFields } from './fields.js';
import { floodRanks, graphEdges, portalsReachableFrom, portalView, scanEdges, sliceSector } from './grid-views.js';
import type { GuideModel, PortalView, SearchTrace, SectorView } from './types.js';

interface Located {
  readonly sector: Sector;
  readonly cell: Cell;
  readonly area: number;
}

function buildGrid(costs: Uint8Array): Grid {
  const grid = new Grid(0, { width: SECTORS_X, height: SECTORS_Y }, SECTOR_SIZE);
  for (let y = 0, id = 0; y < SECTORS_Y; y++) {
    for (let x = 0; x < SECTORS_X; x++, id++) {
      const field = new CostField(SECTOR_SIZE);
      field.setCosts(sliceSector(costs, x, y));
      grid.addSector(new Sector(id, { x, y }, field));
    }
  }
  grid.initPortals();
  grid.initPortalNodes();
  return grid;
}

function sectorView(sector: Sector): SectorView {
  const { x, y } = sector.getPosition();
  const areas = sector.getAreas();
  const flood = floodRanks(areas);
  return {
    id: sector.getId(),
    x,
    y,
    ne: x * SECTOR_SIZE,
    se: y * SECTOR_SIZE,
    areas,
    areaCount: flood.count,
    floodRank: flood.ranks,
    floodMax: flood.max,
    portalIds: sector.getPortals().map(p => p.getId()),
  };
}

function portalViews(grid: Grid): Map<PortalId, PortalView> {
  const portals = new Map<PortalId, PortalView>();
  for (const sector of grid.getSectors()) {
    for (const portal of sector.getPortals()) {
      if (!portals.has(portal.getId())) {
        portals.set(portal.getId(), portalView(grid, portal));
      }
    }
  }
  return portals;
}

function locate(grid: Grid, cell: Cell): Located {
  const sector = grid.getSectorAt(cell.ne, cell.se)!;
  const local = grid.globalToLocal(cell.ne, cell.se);
  const localCell = { ne: local.localNe, se: local.localSe };
  const areas = sector.getAreas();
  return { sector, cell: localCell, area: areas[localCell.ne + localCell.se * SECTOR_SIZE]! };
}

function traceSearch(
  grid: Grid,
  startPortals: Portal[],
  targetPortals: Portal[],
  target: Cell,
  startSector: Sector,
  start: Cell,
): { chain: Portal[]; search: SearchTrace | null } {
  if (startPortals.length === 0 || targetPortals.length === 0) {
    return { chain: [], search: null };
  }
  const observed = observeAStar(grid, startPortals, targetPortals, target, startSector.getId(), start);
  const chain = observed.result.portals;
  return {
    chain,
    search: {
      events: observed.events,
      found: observed.result.found,
      partial: observed.result.partial,
      chain: chain.map(p => p.getId()),
    },
  };
}

/**
 * Build the real grid and run the real pathfinder for a scenario, recording
 * everything the guide needs to replay it.
 */
export function buildModel(scenario: Scenario): GuideModel {
  const { costs, start, target } = scenario;

  const grid = buildGrid(costs);
  const sectors = grid.getSectors().map(sectorView);
  const portals = portalViews(grid);

  const pathfinder = new Pathfinder();
  pathfinder.addGrid(grid);
  const request = { gridId: 0, start, target };
  const route = pathfinder.getFlowRoute(request);
  const path = pathfinder.getPath(request);

  const startLoc = locate(grid, start);
  const targetLoc = locate(grid, target);
  const sameArea = startLoc.sector === targetLoc.sector && startLoc.area === targetLoc.area;

  const startPortals = sameArea ? [] : portalsReachableFrom(startLoc.sector, startLoc.cell);
  const targetPortals = sameArea ? [] : portalsReachableFrom(targetLoc.sector, targetLoc.cell);

  const { chain, search } = traceSearch(grid, startPortals, targetPortals, target, startLoc.sector, start);

  const fields = route ? buildFields(grid, scenario, route, chain) : [];

  return {
    scenario,
    grid,
    sectors,
    portals,
    edges: scanEdges(grid, costs),
    graphEdges: graphEdges(grid),
    startSector: startLoc.sector.getId(),
    targetSector: targetLoc.sector.getId(),
    sameArea,
    startPortals: startPortals.map(p => p.getId()),
    targetPortals: targetPortals.map(p => p.getId()),
    search,
    route,
    routeSectors: route?.getSectorIds() ?? [],
    fields,
    path,
    waypoints: path.result === PathResult.FOUND ? path.waypoints : [],
    units: route ? spawnUnits(scenario, route, grid) : [],
  };
}
